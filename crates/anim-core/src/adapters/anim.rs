//! Independent `"""anim` adapter lowering timeline scripts into pure Core IR tracks & cues.

use crate::adapter::{AdapterCtx, FormatAdapter, OpaqueBlock};
use crate::commands::{Color, Cue, DiagError};
use crate::easing::Ease;
use crate::ir::{CorePatch, PropTrack, PropVal, SignalDrive, TravelTrack, parse_num_literal};

#[derive(Debug, Default, Clone, Copy)]
pub struct AnimAdapter;

impl FormatAdapter for AnimAdapter {
    fn name(&self) -> &'static str {
        "anim"
    }

    fn phase(&self) -> u8 {
        1
    }

    fn lower_block(
        &self,
        _ctx: &AdapterCtx,
        block: &OpaqueBlock<'_>,
    ) -> Option<Result<CorePatch, Vec<DiagError>>> {
        if !block.tag.eq_ignore_ascii_case("anim") {
            return None;
        }
        Some(parse_anim_block(block.raw, block.line))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BlockMode {
    Seq,
    Par,
}

struct BlockFrame {
    indent: usize,
    mode: BlockMode,
    start: f32,
    cursor: f32,
    max_end: f32,
}

pub fn parse_anim_block(raw: &str, base_line: usize) -> Result<CorePatch, Vec<DiagError>> {
    let mut patch = CorePatch::default();
    let mut errors = Vec::new();
    let mut stack = vec![BlockFrame {
        indent: 0,
        mode: BlockMode::Seq,
        start: 0.0,
        cursor: 0.0,
        max_end: 0.0,
    }];

    for (idx, full_line) in raw.lines().enumerate() {
        let line_no = base_line + idx + 1;
        let trimmed = full_line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with("//") {
            continue;
        }
        let indent = full_line
            .chars()
            .take_while(|c| *c == ' ' || *c == '\t')
            .map(|c| if c == '\t' { 2 } else { 1 })
            .sum::<usize>();

        while stack.len() > 1 && indent <= stack.last().unwrap().indent {
            let popped = stack.pop().unwrap();
            let end = popped.max_end.max(popped.cursor);
            let parent = stack.last_mut().unwrap();
            parent.max_end = parent.max_end.max(end);
            if parent.mode == BlockMode::Seq {
                parent.cursor = parent.cursor.max(end);
            }
        }

        if trimmed == "seq:" || trimmed == "seq" {
            let cur = stack.last().unwrap().cursor;
            stack.push(BlockFrame {
                indent,
                mode: BlockMode::Seq,
                start: cur,
                cursor: cur,
                max_end: cur,
            });
            continue;
        }
        if trimmed == "par:" || trimmed == "par" {
            let cur = stack.last().unwrap().cursor;
            stack.push(BlockFrame {
                indent,
                mode: BlockMode::Par,
                start: cur,
                cursor: cur,
                max_end: cur,
            });
            continue;
        }

        let cur = stack.last().unwrap().cursor;

        if let Some(rest) = trimmed.strip_prefix("cue ") {
            let label = strip_quotes(rest.trim());
            if label.is_empty() {
                errors.push(DiagError::new("anim", "A001", line_no, indent + 1, "cue label cannot be empty"));
            } else {
                patch.cues.push(Cue {
                    label: label.to_string(),
                    time: cur,
                });
            }
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("pause ") {
            match parse_time_val(rest.trim()) {
                Some((dt, _)) => {
                    let frame = stack.last_mut().unwrap();
                    let next = cur + dt.max(0.0);
                    frame.max_end = frame.max_end.max(next);
                    if frame.mode == BlockMode::Seq {
                        frame.cursor = next;
                    }
                }
                None => errors.push(DiagError::new(
                    "anim",
                    "A002",
                    line_no,
                    indent + 1,
                    format!("invalid pause duration '{}'", rest.trim()),
                )),
            }
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("at ") {
            match parse_at_stmt(rest, cur, line_no) {
                Ok(kf) => {
                    let end = kf.end;
                    let frame = stack.last_mut().unwrap();
                    frame.max_end = frame.max_end.max(end);
                    if frame.mode == BlockMode::Seq {
                        frame.cursor = frame.cursor.max(end);
                    }
                    patch.duration_hint = patch.duration_hint.max(end);
                    patch.prop_tracks.push(kf);
                }
                Err(msg) => errors.push(DiagError::new("anim", "A003", line_no, indent + 1, msg)),
            }
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("travel ") {
            match parse_travel_stmt(rest, cur, line_no) {
                Ok(tr) => {
                    let end = tr.end;
                    let frame = stack.last_mut().unwrap();
                    frame.max_end = frame.max_end.max(end);
                    if frame.mode == BlockMode::Seq {
                        frame.cursor = frame.cursor.max(end);
                    }
                    patch.duration_hint = patch.duration_hint.max(end);
                    patch.travels.push(tr);
                }
                Err(msg) => errors.push(DiagError::new("anim", "A004", line_no, indent + 1, msg)),
            }
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("bind ") {
            match parse_bind_stmt(rest, cur, line_no) {
                Ok(dr) => {
                    let end = dr.end;
                    let frame = stack.last_mut().unwrap();
                    frame.max_end = frame.max_end.max(end);
                    if frame.mode == BlockMode::Seq {
                        frame.cursor = frame.cursor.max(end);
                    }
                    patch.duration_hint = patch.duration_hint.max(end);
                    patch.drives.push(dr);
                }
                Err(msg) => errors.push(DiagError::new("anim", "A005", line_no, indent + 1, msg)),
            }
            continue;
        }

        errors.push(DiagError::new(
            "anim",
            "A000",
            line_no,
            indent + 1,
            format!("unrecognized animation statement '{}'", trimmed),
        ));
    }

    while stack.len() > 1 {
        let popped = stack.pop().unwrap();
        let end = popped.max_end.max(popped.cursor);
        let parent = stack.last_mut().unwrap();
        parent.max_end = parent.max_end.max(end);
        if parent.mode == BlockMode::Seq {
            parent.cursor = parent.cursor.max(end);
        }
    }
    if let Some(root) = stack.first() {
        patch.duration_hint = patch.duration_hint.max(root.max_end).max(root.start);
    }

    if !errors.is_empty() {
        return Err(errors);
    }
    Ok(patch)
}

fn strip_quotes(s: &str) -> &str {
    let s = s.trim();
    if s.len() >= 2 && s.starts_with('"') && s.ends_with('"') {
        &s[1..s.len() - 1]
    } else {
        s
    }
}

fn parse_time_val(s: &str) -> Option<(f32, bool)> {
    let s = s.trim().trim_end_matches('s');
    if let Some(rel) = s.strip_prefix('+') {
        rel.parse::<f32>().ok().map(|v| (v, true))
    } else {
        s.parse::<f32>().ok().map(|v| (v, false))
    }
}

fn parse_time_range(s: &str, cursor: f32) -> Result<(f32, f32), String> {
    let (a, b) = s
        .split_once("..")
        .ok_or_else(|| format!("expected time range START..END, got '{}'", s))?;
    let (va, rel_a) = parse_time_val(a).ok_or_else(|| format!("invalid start time '{}'", a))?;
    let (vb, rel_b) = parse_time_val(b).ok_or_else(|| format!("invalid end time '{}'", b))?;
    let start = if rel_a { cursor + va } else { va };
    let end = if rel_b { cursor + vb } else { vb };
    if end < start {
        return Err(format!("time range end ({:.2}) precedes start ({:.2})", end, start));
    }
    Ok((start.max(0.0), end.max(0.0)))
}

fn parse_ease_suffix(s: &str) -> Result<(&str, Ease), String> {
    if let Some((left, right)) = s.rsplit_once('@') {
        let ease = Ease::parse(right).ok_or_else(|| format!("unknown easing '{}'", right.trim()))?;
        Ok((left.trim(), ease))
    } else {
        Ok((s.trim(), Ease::InOut))
    }
}

fn parse_prop_val(s: &str) -> PropVal {
    let s = s.trim();
    if s.starts_with('[') && s.ends_with(']') {
        let inner = &s[1..s.len() - 1];
        let mut parts = inner.split(',').map(str::trim);
        if let (Some(xs), Some(ys)) = (parts.next(), parts.next()) {
            if let (Some(x), Some(y)) = (parse_num_literal(xs), parse_num_literal(ys)) {
                return PropVal::Vec2(x as f32, y as f32);
            }
        }
    }
    if s.starts_with('#') {
        if let Some(c) = Color::parse_hex(s) {
            return PropVal::Color(c);
        }
    }
    if s.starts_with('"') && s.ends_with('"') && s.len() >= 2 {
        return PropVal::Str(s[1..s.len() - 1].to_string());
    }
    if let Some(n) = parse_num_literal(s) {
        return PropVal::Num(n as f32);
    }
    PropVal::Str(s.to_string())
}

fn parse_at_stmt(rest: &str, cursor: f32, line: usize) -> Result<PropTrack, String> {
    let rest = rest.trim();
    let split_idx = rest
        .find(|c: char| c.is_ascii_whitespace())
        .ok_or_else(|| format!("missing target property in 'at {}'", rest))?;
    let (range_tok, after_range) = rest.split_at(split_idx);
    let (start, end) = parse_time_range(range_tok, cursor)?;
    let (assign, ease) = parse_ease_suffix(after_range.trim())?;
    let (lhs, rhs) = assign
        .split_once(':')
        .ok_or_else(|| format!("expected 'target.prop: from -> to', got '{}'", assign))?;
    let (target, prop) = lhs
        .trim()
        .rsplit_once('.')
        .ok_or_else(|| format!("expected 'target.prop', got '{}'", lhs.trim()))?;
    let (from, to) = if let Some((f, t)) = rhs.split_once("->") {
        let f_trim = f.trim();
        let from_val = if f_trim.is_empty() {
            None
        } else {
            Some(parse_prop_val(f_trim))
        };
        (from_val, parse_prop_val(t))
    } else {
        (None, parse_prop_val(rhs))
    };

    Ok(PropTrack {
        start,
        end,
        target: target.trim().to_string(),
        prop: prop.trim().to_string(),
        from,
        to,
        ease,
        line,
    })
}

fn parse_travel_stmt(rest: &str, cursor: f32, line: usize) -> Result<TravelTrack, String> {
    let (body, ease) = parse_ease_suffix(rest)?;
    let (before_during, range_tok) = body
        .split_once(" during ")
        .ok_or_else(|| format!("expected 'travel <node> along <path> during S..E', got '{}'", body))?;
    let (target, path) = before_during
        .split_once(" along ")
        .ok_or_else(|| format!("expected 'travel <node> along <path>', got '{}'", before_during))?;
    let (start, end) = parse_time_range(range_tok.trim(), cursor)?;
    Ok(TravelTrack {
        start,
        end,
        target: target.trim().to_string(),
        path: path.trim().to_string(),
        ease,
        line,
    })
}

fn parse_bind_stmt(rest: &str, cursor: f32, line: usize) -> Result<SignalDrive, String> {
    let (body, ease) = parse_ease_suffix(rest)?;
    let (before_during, range_tok) = body
        .split_once(" during ")
        .ok_or_else(|| format!("expected 'bind <table_name> tick A..B during S..E', got '{}'", body))?;
    let (table_name, tick_range) = before_during
        .split_once(" tick ")
        .ok_or_else(|| format!("expected 'bind <table_name> tick A..B', got '{}'", before_during))?;
    let (ts, te) = tick_range
        .trim()
        .split_once("..")
        .ok_or_else(|| format!("expected tick range A..B, got '{}'", tick_range))?;
    let idx_start = parse_num_literal(ts).ok_or_else(|| format!("invalid tick start '{}'", ts))? as f32;
    let idx_end = parse_num_literal(te).ok_or_else(|| format!("invalid tick end '{}'", te))? as f32;
    let (start, end) = parse_time_range(range_tok.trim(), cursor)?;
    Ok(SignalDrive {
        start,
        end,
        table_name: table_name.trim().to_string(),
        idx_start,
        idx_end,
        ease,
        line,
    })
}
