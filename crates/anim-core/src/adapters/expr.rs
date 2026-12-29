//! Independent `"""expr` / `bind_*` / template expression adapter.
//!
//! Lowers generic math/bitwise expressions and `{var:fmt}` templates into Core IR
//! [`DynamicProp`] and [`DynamicText`] closures.

use std::collections::BTreeMap;
use std::sync::Arc;

use crate::adapter::{AdapterCtx, FormatAdapter, NodeInfo, OpaqueBlock};
use crate::commands::DiagError;
use crate::ir::{CorePatch, DynamicProp, DynamicText, PropVal, SignalVal, parse_num_literal};

#[derive(Debug, Default, Clone, Copy)]
pub struct ExprAdapter;

impl FormatAdapter for ExprAdapter {
    fn name(&self) -> &'static str {
        "expr"
    }

    fn phase(&self) -> u8 {
        1
    }

    fn lower_block(
        &self,
        _ctx: &AdapterCtx,
        block: &OpaqueBlock<'_>,
    ) -> Option<Result<CorePatch, Vec<DiagError>>> {
        if !block.tag.eq_ignore_ascii_case("expr") {
            return None;
        }
        let mut patch = CorePatch::default();
        if let Some(prop) = block.prop_key.strip_prefix("bind_") {
            let src = block.raw.trim().to_string();
            let prop_name = prop.to_string();
            patch.dynamic_props.push(DynamicProp {
                target: block.node_name.to_string(),
                prop: prop_name,
                eval: Arc::new(move |vars| eval_expr(&src, vars).ok().map(|v| PropVal::Num(v as f32))),
                line: block.line,
            });
        } else {
            let tmpl = block.raw.trim().to_string();
            patch.dynamic_texts.push(DynamicText {
                target: block.node_name.to_string(),
                eval: Arc::new(move |vars| format_template(&tmpl, vars)),
                line: block.line,
            });
        }
        Some(Ok(patch))
    }

    fn lower_node(
        &self,
        _ctx: &AdapterCtx,
        node: &NodeInfo,
    ) -> Option<Result<CorePatch, Vec<DiagError>>> {
        let mut patch = CorePatch::default();
        for prop in &node.props {
            if let Some(target_prop) = prop.key.strip_prefix("bind_") {
                let src = prop.value.clone();
                patch.dynamic_props.push(DynamicProp {
                    target: node.name.clone(),
                    prop: target_prop.to_string(),
                    eval: Arc::new(move |vars| {
                        eval_expr(&src, vars).ok().map(|v| PropVal::Num(v as f32))
                    }),
                    line: prop.line,
                });
            } else if prop.key == "expr"
                || ((prop.key == "value" || prop.key == "text") && prop.value.contains('{'))
            {
                let tmpl = prop.value.clone();
                patch.dynamic_texts.push(DynamicText {
                    target: node.name.clone(),
                    eval: Arc::new(move |vars| format_template(&tmpl, vars)),
                    line: prop.line,
                });
            }
        }
        if patch.dynamic_props.is_empty() && patch.dynamic_texts.is_empty() {
            None
        } else {
            Some(Ok(patch))
        }
    }
}

/// Evaluates a generic math/integer expression against a deterministic signal map.
pub fn eval_expr(source: &str, vars: &BTreeMap<String, SignalVal>) -> Result<f64, String> {
    let mut p = ExprParser::new(source, vars);
    let val = p.parse_cmp()?;
    p.skip_ws();
    if !p.is_eof() {
        return Err(format!("unexpected token near '{}'", &p.src[p.pos..]));
    }
    Ok(val)
}

/// Formats a template string like `"x={x} ({mask:08x})"` using `eval_expr`.
pub fn format_template(template: &str, vars: &BTreeMap<String, SignalVal>) -> String {
    let mut out = String::with_capacity(template.len() + 16);
    let chars: Vec<char> = template.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '{' {
            if i + 1 < chars.len() && chars[i + 1] == '{' {
                out.push('{');
                i += 2;
                continue;
            }
            if let Some(end_rel) = chars[i + 1..].iter().position(|&c| c == '}') {
                let inner: String = chars[i + 1..i + 1 + end_rel].iter().collect();
                i = i + 2 + end_rel;
                let (expr_part, fmt_spec) = match inner.rsplit_once(':') {
                    Some((e, f)) => (e.trim(), Some(f.trim())),
                    None => (inner.trim(), None),
                };
                if let Some(SignalVal::Str(s)) = vars.get(expr_part) {
                    if fmt_spec.is_none() {
                        out.push_str(s);
                        continue;
                    }
                }
                match eval_expr(expr_part, vars) {
                    Ok(v) => push_formatted(&mut out, v, fmt_spec),
                    Err(_) => {
                        out.push('{');
                        out.push_str(&inner);
                        out.push('}');
                    }
                }
                continue;
            }
        } else if chars[i] == '}' && i + 1 < chars.len() && chars[i + 1] == '}' {
            out.push('}');
            i += 2;
            continue;
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn push_formatted(out: &mut String, v: f64, spec: Option<&str>) {
    let Some(spec) = spec else {
        if (v - v.round()).abs() < 1e-6 {
            out.push_str(&(v.round() as i64).to_string());
        } else {
            out.push_str(&format!("{:.2}", v));
        }
        return;
    };
    let iv = v.round() as i64;
    match spec {
        "d" => out.push_str(&format!("{}", iv)),
        "+d" => out.push_str(&format!("{:+}", iv)),
        "02x" | "x" => out.push_str(&format!("{:02x}", (iv as u64) & 0xFF)),
        "02X" | "X" => out.push_str(&format!("{:02X}", (iv as u64) & 0xFF)),
        "04x" => out.push_str(&format!("{:04x}", (iv as u64) & 0xFFFF)),
        "#04x" => out.push_str(&format!("0x{:02x}", (iv as u64) & 0xFF)),
        "08x" => out.push_str(&format!("{:08x}", (iv as u64) & 0xFFFF_FFFF)),
        "04b" | "b" => out.push_str(&format!("{:04b}", (iv as u64) & 0xF)),
        "08b" => out.push_str(&format!("{:08b}", (iv as u64) & 0xFF)),
        ".0f" => out.push_str(&format!("{:.0}", v)),
        ".1f" => out.push_str(&format!("{:.1}", v)),
        ".2f" => out.push_str(&format!("{:.2}", v)),
        _ => {
            if let Some(width_str) = spec.strip_prefix('0').and_then(|s| s.strip_suffix('b')) {
                if let Ok(w) = width_str.parse::<usize>() {
                    let mask = if w >= 64 { u64::MAX } else { (1u64 << w) - 1 };
                    out.push_str(&format!("{:0width$b}", (iv as u64) & mask, width = w));
                    return;
                }
            }
            if let Some(width_str) = spec.strip_prefix('0').and_then(|s| s.strip_suffix('x')) {
                if let Ok(w) = width_str.parse::<usize>() {
                    out.push_str(&format!("{:0width$x}", iv as u64, width = w));
                    return;
                }
            }
            out.push_str(&format!("{}", iv));
        }
    }
}

struct ExprParser<'a> {
    src: &'a str,
    bytes: &'a [u8],
    pos: usize,
    vars: &'a BTreeMap<String, SignalVal>,
}

impl<'a> ExprParser<'a> {
    fn new(src: &'a str, vars: &'a BTreeMap<String, SignalVal>) -> Self {
        Self { src, bytes: src.as_bytes(), pos: 0, vars }
    }

    fn is_eof(&self) -> bool { self.pos >= self.bytes.len() }

    fn skip_ws(&mut self) {
        while !self.is_eof() && self.bytes[self.pos].is_ascii_whitespace() {
            self.pos += 1;
        }
    }

    fn starts_with(&self, s: &str) -> bool { self.src[self.pos..].starts_with(s) }

    fn parse_cmp(&mut self) -> Result<f64, String> {
        let mut lhs = self.parse_add()?;
        loop {
            self.skip_ws();
            if self.starts_with("==") {
                self.pos += 2;
                let rhs = self.parse_add()?;
                lhs = if (lhs - rhs).abs() < 1e-6 { 1.0 } else { 0.0 };
            } else if self.starts_with("!=") {
                self.pos += 2;
                let rhs = self.parse_add()?;
                lhs = if (lhs - rhs).abs() >= 1e-6 { 1.0 } else { 0.0 };
            } else if self.starts_with("<=") {
                self.pos += 2;
                let rhs = self.parse_add()?;
                lhs = if lhs <= rhs { 1.0 } else { 0.0 };
            } else if self.starts_with(">=") {
                self.pos += 2;
                let rhs = self.parse_add()?;
                lhs = if lhs >= rhs { 1.0 } else { 0.0 };
            } else if self.starts_with("<") {
                self.pos += 1;
                let rhs = self.parse_add()?;
                lhs = if lhs < rhs { 1.0 } else { 0.0 };
            } else if self.starts_with(">") {
                self.pos += 1;
                let rhs = self.parse_add()?;
                lhs = if lhs > rhs { 1.0 } else { 0.0 };
            } else {
                break;
            }
        }
        Ok(lhs)
    }

    fn parse_add(&mut self) -> Result<f64, String> {
        let mut lhs = self.parse_mul()?;
        loop {
            self.skip_ws();
            if self.starts_with("+") {
                self.pos += 1;
                lhs += self.parse_mul()?;
            } else if self.starts_with("-") {
                self.pos += 1;
                lhs -= self.parse_mul()?;
            } else {
                break;
            }
        }
        Ok(lhs)
    }

    fn parse_mul(&mut self) -> Result<f64, String> {
        let mut lhs = self.parse_unary()?;
        loop {
            self.skip_ws();
            if self.starts_with("//") {
                self.pos += 2;
                let rhs = self.parse_unary()?;
                let ri = rhs.round() as i64;
                lhs = if ri == 0 { 0.0 } else { (lhs.round() as i64).div_euclid(ri) as f64 };
            } else if self.starts_with("*") {
                self.pos += 1;
                lhs *= self.parse_unary()?;
            } else if self.starts_with("/") {
                self.pos += 1;
                let rhs = self.parse_unary()?;
                lhs = if rhs.abs() < 1e-12 { 0.0 } else { lhs / rhs };
            } else if self.starts_with("%") {
                self.pos += 1;
                let rhs = self.parse_unary()?;
                let ri = rhs.round() as i64;
                lhs = if ri == 0 { 0.0 } else { (lhs.round() as i64).rem_euclid(ri) as f64 };
            } else {
                break;
            }
        }
        Ok(lhs)
    }

    fn parse_unary(&mut self) -> Result<f64, String> {
        self.skip_ws();
        if self.starts_with("-") { self.pos += 1; return Ok(-self.parse_unary()?); }
        if self.starts_with("+") { self.pos += 1; return self.parse_unary(); }
        if self.starts_with("!") {
            self.pos += 1;
            let v = self.parse_unary()?;
            return Ok(if v.abs() < 1e-6 { 1.0 } else { 0.0 });
        }
        self.parse_primary()
    }

    fn parse_primary(&mut self) -> Result<f64, String> {
        self.skip_ws();
        if self.is_eof() { return Err("unexpected end of expression".into()); }
        if self.starts_with("(") {
            self.pos += 1;
            let v = self.parse_cmp()?;
            self.skip_ws();
            if !self.starts_with(")") { return Err("missing closing ')'".into()); }
            self.pos += 1;
            return Ok(v);
        }
        let ch = self.bytes[self.pos];
        if ch.is_ascii_digit() || ch == b'.' {
            let start = self.pos;
            while !self.is_eof() && (self.bytes[self.pos].is_ascii_alphanumeric() || self.bytes[self.pos] == b'.' || self.bytes[self.pos] == b'_') {
                self.pos += 1;
            }
            let tok = &self.src[start..self.pos];
            return parse_num_literal(tok).ok_or_else(|| format!("invalid number '{}'", tok));
        }
        if ch.is_ascii_alphabetic() || ch == b'_' {
            let start = self.pos;
            while !self.is_eof() && (self.bytes[self.pos].is_ascii_alphanumeric() || self.bytes[self.pos] == b'_') {
                self.pos += 1;
            }
            let ident = &self.src[start..self.pos];
            self.skip_ws();
            if self.starts_with("(") {
                self.pos += 1;
                let mut args = Vec::new();
                self.skip_ws();
                if !self.starts_with(")") {
                    loop {
                        args.push(self.parse_cmp()?);
                        self.skip_ws();
                        if self.starts_with(",") { self.pos += 1; } else { break; }
                    }
                }
                if !self.starts_with(")") {
                    return Err(format!("missing ')' after call to '{}'", ident));
                }
                self.pos += 1;
                return eval_builtin(ident, &args);
            }
            return self
                .vars
                .get(ident)
                .map(|v| v.as_f64())
                .ok_or_else(|| format!("unknown variable '{}'", ident));
        }
        Err(format!("unexpected character '{}'", self.src[self.pos..].chars().next().unwrap_or('?')))
    }
}

fn eval_builtin(name: &str, args: &[f64]) -> Result<f64, String> {
    let a = |i: usize| args.get(i).copied().unwrap_or(0.0);
    let ai = |i: usize| a(i).round() as i64;
    let val = match name {
        "clamp" => a(0).clamp(a(1), a(2)),
        "min" => a(0).min(a(1)),
        "max" => a(0).max(a(1)),
        "abs" => a(0).abs(),
        "floor" => a(0).floor(),
        "round" => a(0).round(),
        "sin" => a(0).sin(),
        "cos" => a(0).cos(),
        "lerp" => a(0) + (a(1) - a(0)) * a(2),
        "if" => if a(0).abs() >= 1e-6 { a(1) } else { a(2) },
        "shl" => ((ai(0) as u64).wrapping_shl((ai(1).max(0) as u32) & 63)) as i64 as f64,
        "shr" => ((ai(0) as u64).wrapping_shr((ai(1).max(0) as u32) & 63)) as f64,
        "and" => (ai(0) & ai(1)) as f64,
        "or" => (ai(0) | ai(1)) as f64,
        "xor" => (ai(0) ^ ai(1)) as f64,
        "bit" => ((ai(0) as u64 >> (ai(1).max(0) as u32 & 63)) & 1) as f64,
        "popcount" => (ai(0) as u64).count_ones() as f64,
        _ => return Err(format!("unknown function '{}'", name)),
    };
    Ok(val)
}
