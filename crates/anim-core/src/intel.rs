//! Zero-dependency in-process editor intelligence (`complete`, `hover`, `definition`, `symbols`).
//!
//! Designed for both WASM Web Worker execution inside the PWA and HTTP fallback via
//! `anim-server`. Tolerates incomplete/invalid SFGN text while the user is actively typing.
//! All positions use **1-based** `(line, col)` matching [`crate::commands::DiagError`].

use std::collections::{BTreeSet, HashMap};

use sfgn_core::Document;

use crate::commands::push_json_str;
use crate::engine::PortalLoader;
use crate::schema::{
    ANIM_STATEMENTS, BLOCK_TAGS, COMMON_PARAMS, EASINGS, EXPR_BUILTINS, KNOWN_LIB_FILES,
    PRIMITIVES, ParamDoc, anim_props_for_kind, find_param, find_primitive,
};

#[derive(Debug, Clone)]
struct NodeSummary {
    name: String,
    kind: String,
    line: usize,
    col: usize,
    props: usize,
    children: usize,
    relatives: usize,
    portals: usize,
}

#[derive(Debug, Clone)]
struct Context {
    nodes: Vec<NodeSummary>,
    node_kind: HashMap<String, String>,
    portal_children: Vec<(String, String)>, // (prefixed_path, kind)
    csv_tables: Vec<String>,
    csv_cols: Vec<String>,
    current_node: Option<String>,
    current_kind: Option<String>,
    block_tag: Option<String>,
}

/// Returns context-aware autocomplete items as a JSON array:
/// `[{"label":"...","kind":"param|primitive|easing|builtin|node|prop|stmt|tag|portal","insert":"...","detail":"..."}]`.
pub fn complete_json(
    source: &str,
    line: usize,
    col: usize,
    loader: Option<&PortalLoader<'_>>,
) -> String {
    let ctx = analyze(source, line, loader);
    let line_text = source.lines().nth(line.saturating_sub(1)).unwrap_or("");
    let prefix = slice_to_col(line_text, col);
    let trimmed = prefix.trim_start();
    let mut items: Vec<(String, &'static str, String, String)> = Vec::new();
    let mut seen = BTreeSet::new();
    let mut push = |label: String, kind: &'static str, insert: String, detail: String| {
        if seen.insert(label.clone()) {
            items.push((label, kind, insert, detail));
        }
    };

    // 1. Inside `"""<tag>` block tag fence
    if let Some(pos) = prefix.find("\"\"\"") {
        let after = &prefix[pos + 3..];
        if !after.contains(' ') && !after.contains('"') && ctx.block_tag.is_none() {
            let word = after.trim().to_ascii_lowercase();
            for t in BLOCK_TAGS {
                if t.name.starts_with(&word) {
                    push(t.name.into(), "tag", t.name.into(), t.summary.into());
                }
            }
            return encode_completions(&items);
        }
    }

    // 2. Inside `<"file.sfgn">"subpath"` portal syntax
    if let Some(portal_pos) = prefix.rfind("<\"") {
        let after = &prefix[portal_pos + 2..];
        if let Some(close_q) = after.find("\">\"") {
            let file = after[..close_q].trim();
            let sub_prefix = &after[close_q + 3..];
            if let Some(load_fn) = loader {
                if let Some(lib_src) = load_fn(file) {
                    for comp in extract_portal_components(&lib_src) {
                        if comp.to_ascii_lowercase().starts_with(&sub_prefix.to_ascii_lowercase()) {
                            push(comp.clone(), "portal", comp, format!("component in {file}"));
                        }
                    }
                }
            }
            return encode_completions(&items);
        }
        if !after.contains('"') {
            for lib in KNOWN_LIB_FILES {
                if lib.starts_with(after) {
                    push((*lib).into(), "portal", (*lib).into(), "library file".into());
                }
            }
            return encode_completions(&items);
        }
    }

    // 3. Inside `"""anim` block
    if ctx.block_tag.as_deref() == Some("anim") {
        let word = trailing_word(prefix, |c| c.is_ascii_alphanumeric() || matches!(c, '_' | '>' | '.'));
        if let Some(at_pos) = prefix.rfind('@') {
            let after_at = prefix[at_pos + 1..].trim_start();
            if !after_at.contains(' ') {
                let ep = after_at.to_ascii_lowercase();
                for e in EASINGS {
                    if e.name.starts_with(&ep) {
                        push(e.name.into(), "easing", e.name.into(), e.summary.into());
                    }
                }
                return encode_completions(&items);
            }
        }
        if let Some((target_raw, prop_prefix)) = word.rsplit_once('.') {
            let t_kind = resolve_kind(&ctx, target_raw);
            let pl = prop_prefix.to_ascii_lowercase();
            for p in anim_props_for_kind(t_kind) {
                if p.starts_with(&pl) {
                    let detail = find_param(t_kind, p)
                        .map(|d| format!("{} (default {})", d.ty, d.default_val))
                        .unwrap_or_else(|| "animatable property".into());
                    push(p.into(), "prop", p.into(), detail);
                }
            }
            return encode_completions(&items);
        }
        if trimmed.starts_with("bind ") && !trimmed.contains(" tick ") {
            let wl = word.to_ascii_lowercase();
            for tbl in &ctx.csv_tables {
                if tbl.to_ascii_lowercase().starts_with(&wl) {
                    push(tbl.clone(), "node", tbl.clone(), "csv signal table".into());
                }
            }
            return encode_completions(&items);
        }
        if trimmed.starts_with("travel ") && trimmed.contains(" along ") && !trimmed.contains(" during ") {
            let wl = word.to_ascii_lowercase();
            for n in &ctx.nodes {
                if (n.kind == "line" || n.kind == "path" || n.kind == "bezier" || n.kind == "cubic")
                    && n.name.to_ascii_lowercase().starts_with(&wl)
                {
                    push(n.name.clone(), "node", n.name.clone(), format!("{} path", n.kind));
                }
            }
            return encode_completions(&items);
        }
        let wl = word.to_ascii_lowercase();
        if !trimmed.contains(' ') {
            for st in ANIM_STATEMENTS {
                if st.name.to_ascii_lowercase().starts_with(&wl) {
                    push(st.name.into(), "stmt", st.name.into(), st.summary.into());
                }
            }
        }
        for n in &ctx.nodes {
            if n.kind != "scene" && n.kind != "data" && n.kind != "timeline" && n.name.to_ascii_lowercase().starts_with(&wl) {
                push(n.name.clone(), "node", n.name.clone(), n.kind.clone());
            }
        }
        for (p_name, p_kind) in &ctx.portal_children {
            if p_name.to_ascii_lowercase().starts_with(&wl) {
                push(p_name.clone(), "node", p_name.clone(), format!("{p_kind} (portal)"));
            }
        }
        return encode_completions(&items);
    }

    // 4. Inside `"""expr`, `"expr":`, `"bind_*":`, or `{...}` template
    let in_expr = ctx.block_tag.as_deref() == Some("expr")
        || trimmed.starts_with("\"expr\":")
        || trimmed.starts_with("\"bind_")
        || has_open_brace(prefix);
    if in_expr {
        let word = trailing_word(prefix, |c| c.is_ascii_alphanumeric() || c == '_');
        let wl = word.to_ascii_lowercase();
        for (sym, detail) in [("t", "scene time (sec)"), ("tick", "active CSV row index")] {
            if sym.starts_with(&wl) {
                push(sym.into(), "builtin", sym.into(), detail.into());
            }
        }
        for col_name in &ctx.csv_cols {
            if col_name.to_ascii_lowercase().starts_with(&wl) {
                push(col_name.clone(), "prop", col_name.clone(), "CSV column".into());
            }
        }
        for b in EXPR_BUILTINS {
            if b.name.starts_with(&wl) {
                push(b.signature.into(), "builtin", format!("{}(", b.name), b.summary.into());
            }
        }
        return encode_completions(&items);
    }

    // 5. Inside `"kind": "..."` value
    if trimmed.starts_with("\"kind\"") && trimmed.contains(':') {
        let word = trailing_word(prefix, |c| c.is_ascii_alphanumeric() || c == '_').to_ascii_lowercase();
        for p in PRIMITIVES {
            if p.name.starts_with(&word) {
                push(p.name.into(), "primitive", p.name.into(), p.summary.into());
            }
        }
        return encode_completions(&items);
    }

    // 6. Node property key position (inside a node block, indented)
    if ctx.current_node.is_some() && !trimmed.contains(':') {
        let word = trailing_word(prefix, |c| c.is_ascii_alphanumeric() || c == '_').to_ascii_lowercase();
        let params: &[ParamDoc] = ctx
            .current_kind
            .as_deref()
            .and_then(find_primitive)
            .map(|p| p.params)
            .unwrap_or(&[]);
        for p in params.iter().chain(COMMON_PARAMS.iter()) {
            if ctx.current_kind.as_deref() == Some("scene") && p.name != "bg" && COMMON_PARAMS.iter().any(|c| c.name == p.name) {
                continue;
            }
            if p.name.starts_with(&word) {
                let insert = if trimmed.starts_with('"') {
                    p.name.to_string()
                } else {
                    format!("\"{}\": ", p.name)
                };
                push(
                    p.name.into(),
                    "param",
                    insert,
                    format!("{} · default {}", p.ty, p.default_val),
                );
            }
        }
        return encode_completions(&items);
    }

    encode_completions(&items)
}

/// Returns hover documentation for the token at `(line, col)` as JSON:
/// `{"found":true,"title":"...","detail":"...","body":"...","line":1}` or `{"found":false}`.
pub fn hover_json(
    source: &str,
    line: usize,
    col: usize,
    loader: Option<&PortalLoader<'_>>,
) -> String {
    let ctx = analyze(source, line, loader);
    let line_text = source.lines().nth(line.saturating_sub(1)).unwrap_or("");
    let tok = token_at(line_text, col);
    if tok.is_empty() {
        return "{\"found\":false}".to_string();
    }
    let clean = tok.trim_matches(|c| c == '"' || c == ':' || c == '@');

    // Easing curve
    if let Some(e) = EASINGS.iter().find(|e| e.name.eq_ignore_ascii_case(clean)) {
        return encode_hover(e.name, e.signature, e.summary, line);
    }
    // Builtin expression function
    if let Some(b) = EXPR_BUILTINS.iter().find(|b| b.name == clean) {
        return encode_hover(b.name, b.signature, b.summary, line);
    }
    // Block tag (`"""anim`, `"""csv`, `"""expr`)
    if line_text.contains("\"\"\"") {
        if let Some(t) = BLOCK_TAGS.iter().find(|t| t.name.eq_ignore_ascii_case(clean)) {
            return encode_hover(t.name, t.signature, t.summary, line);
        }
    }
    // Primitive kind
    if let Some(p) = find_primitive(clean) {
        let mut names: Vec<&str> = p.params.iter().map(|d| d.name).collect();
        if p.name != "scene" && p.name != "data" {
            for c in COMMON_PARAMS {
                names.push(c.name);
            }
        }
        let body = format!("{} Params: {}", p.summary, names.join(", "));
        let detail = if p.aliases.is_empty() {
            "primitive".to_string()
        } else {
            format!("primitive (aliases: {})", p.aliases)
        };
        return encode_hover(p.name, &detail, &body, line);
    }
    // Node vertex hover (like sfgn-lsp)
    if let Some(ns) = ctx.nodes.iter().find(|n| n.name == clean) {
        let detail = format!("{} node · line {}", ns.kind, ns.line);
        let body = format!(
            "props: {} · children: {} · relatives: {} · portals: {}",
            ns.props, ns.children, ns.relatives, ns.portals
        );
        return encode_hover(&ns.name, &detail, &body, ns.line);
    }
    // Parameter doc (scoped to owning node's kind, or `node.prop` inside `"""anim`)
    let (lookup_kind, lookup_key) = if let Some((node_raw, prop)) = clean.rsplit_once('.') {
        (resolve_kind(&ctx, node_raw), prop)
    } else {
        (ctx.current_kind.as_deref(), clean)
    };
    if let Some(param) = find_param(lookup_kind, lookup_key) {
        let mut detail = format!("{} · default {}", param.ty, param.default_val);
        if !param.anim_props.is_empty() {
            detail.push_str(&format!(" · anim: {}", param.anim_props));
        }
        return encode_hover(param.name, &detail, param.summary, line);
    }

    "{\"found\":false}".to_string()
}

/// Resolves go-to-definition for the token at `(line, col)` as JSON:
/// local: `{"found":true,"target":"dot","line":10,"col":1}`
/// portal: `{"found":true,"external":"lib/ui.sfgn","subpath":"pill_badge","line":12,"col":1}`
pub fn definition_json(
    source: &str,
    line: usize,
    col: usize,
    loader: Option<&PortalLoader<'_>>,
) -> String {
    let ctx = analyze(source, line, loader);
    let line_text = source.lines().nth(line.saturating_sub(1)).unwrap_or("");

    // External portal `<"lib/ui.sfgn">"pill_badge"`
    if let Some(p_start) = line_text.find("<\"") {
        let after = &line_text[p_start + 2..];
        if let Some(q_end) = after.find('"') {
            let file = &after[..q_end];
            let sub = after[q_end + 1..]
                .strip_prefix(">\"")
                .and_then(|s| s.split('"').next());
            let mut target_line = 1usize;
            if let (Some(load_fn), Some(comp)) = (loader, sub) {
                if let Some(lib_src) = load_fn(file) {
                    if let Some(l) = find_node_line(&lib_src, comp) {
                        target_line = l;
                    }
                }
            }
            let mut out = String::from("{\"found\":true,\"external\":");
            push_json_str(&mut out, file);
            out.push_str(",\"subpath\":");
            match sub {
                Some(s) => push_json_str(&mut out, s),
                None => out.push_str("null"),
            }
            out.push_str(&format!(",\"line\":{target_line},\"col\":1}}"));
            return out;
        }
    }

    let tok = token_at(line_text, col);
    let clean = tok.trim_matches(|c| c == '"' || c == ':' || c == ',');
    let base_name = clean.split('.').next().unwrap_or(clean);
    if let Some(ns) = ctx.nodes.iter().find(|n| n.name == base_name) {
        let mut out = String::from("{\"found\":true,\"target\":");
        push_json_str(&mut out, &ns.name);
        out.push_str(&format!(",\"line\":{},\"col\":{}}}", ns.line, ns.col));
        return out;
    }

    "{\"found\":false}".to_string()
}

/// Returns all SFGN node headers as a JSON outline: `[{"name":"...","kind":"...","line":1,"col":1}]`.
pub fn symbols_json(source: &str) -> String {
    let ctx = analyze(source, usize::MAX, None);
    let mut out = String::from("[");
    for (i, n) in ctx.nodes.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"name\":");
        push_json_str(&mut out, &n.name);
        out.push_str(",\"kind\":");
        push_json_str(&mut out, &n.kind);
        out.push_str(&format!(",\"line\":{},\"col\":{}}}", n.line, n.col));
    }
    out.push(']');
    out
}

fn analyze(source: &str, cursor_line: usize, loader: Option<&PortalLoader<'_>>) -> Context {
    let mut nodes: Vec<NodeSummary> = Vec::new();
    let mut node_kind: HashMap<String, String> = HashMap::new();
    let mut portal_children: Vec<(String, String)> = Vec::new();
    let mut csv_tables: Vec<String> = Vec::new();
    let mut csv_cols_set: BTreeSet<String> = BTreeSet::new();

    let mut current_node: Option<String> = None;
    let mut current_kind: Option<String> = None;
    let mut in_multiline: Option<String> = None;
    let mut expect_csv_header = false;
    let mut cursor_node: Option<String> = None;
    let mut cursor_kind: Option<String> = None;
    let mut cursor_block: Option<String> = None;

    for (idx, line) in source.lines().enumerate() {
        let line_no = idx + 1;
        let trimmed = line.trim();

        if let Some(tag) = in_multiline.clone() {
            if trimmed == "\"\"\"" {
                in_multiline = None;
                expect_csv_header = false;
            } else if expect_csv_header && !trimmed.is_empty() && !trimmed.starts_with('#') {
                for col in trimmed.split(',').map(str::trim).filter(|c| !c.is_empty()) {
                    csv_cols_set.insert(col.to_string());
                }
                expect_csv_header = false;
            }
            if line_no == cursor_line {
                cursor_node = current_node.clone();
                cursor_kind = current_kind.clone();
                cursor_block = Some(tag);
            }
            continue;
        }

        // Opening multiline fence
        if let Some(pos) = line.find("\"\"\"") {
            let tag = line[pos + 3..].trim().to_ascii_lowercase();
            let tag_opt = if tag.is_empty() { "text".to_string() } else { tag };
            if tag_opt == "csv" {
                expect_csv_header = true;
                if let Some(n) = &current_node {
                    if !csv_tables.contains(n) {
                        csv_tables.push(n.clone());
                    }
                }
            }
            in_multiline = Some(tag_opt.clone());
            if line_no == cursor_line {
                cursor_node = current_node.clone();
                cursor_kind = current_kind.clone();
                cursor_block = Some(tag_opt);
            }
            continue;
        }

        // Column-0 node header (`>:` or `"name":`)
        let is_col0 = !line.starts_with(' ') && !line.starts_with('\t') && !trimmed.is_empty() && !trimmed.starts_with('#');
        if is_col0 && trimmed.ends_with(':') {
            let name = if trimmed == ">:" {
                "root".to_string()
            } else {
                trimmed[..trimmed.len() - 1].trim_matches('"').to_string()
            };
            let kind = if name == "root" { "scene" } else { "group" }.to_string();
            node_kind.insert(name.clone(), kind.clone());
            nodes.push(NodeSummary {
                name: name.clone(),
                kind: kind.clone(),
                line: line_no,
                col: 1,
                props: 0,
                children: 0,
                relatives: 0,
                portals: 0,
            });
            current_node = Some(name);
            current_kind = Some(kind);
        } else if let Some(cur_name) = &current_node {
            if let Some(last) = nodes.last_mut().filter(|n| n.name == *cur_name) {
                if trimmed.starts_with(">> ") {
                    last.relatives += 1;
                } else if trimmed.starts_with("> ") {
                    last.children += 1;
                } else if trimmed.contains(':') {
                    last.props += 1;
                }
            }
            if let Some(rest) = trimmed.strip_prefix("\"kind\"") {
                if let Some(val) = rest.trim_start().strip_prefix(':') {
                    let k = val.trim().trim_matches('"').to_string();
                    if !k.is_empty() {
                        current_kind = Some(k.clone());
                        node_kind.insert(cur_name.clone(), k.clone());
                        if let Some(last) = nodes.last_mut().filter(|n| n.name == *cur_name) {
                            last.kind = k;
                        }
                    }
                }
            }
            if let Some(p_start) = trimmed.find("<\"") {
                if let Some(last) = nodes.last_mut().filter(|n| n.name == *cur_name) {
                    last.portals += 1;
                }
                let after = &trimmed[p_start + 2..];
                if let Some(q_end) = after.find('"') {
                    let file = &after[..q_end];
                    let sub = after[q_end + 1..]
                        .strip_prefix(">\"")
                        .and_then(|s| s.split('"').next());
                    if let (Some(load_fn), Some(comp)) = (loader, sub) {
                        if let Some(lib_src) = load_fn(file) {
                            for (child, ck) in extract_component_children(&lib_src, comp) {
                                let full = format!("{cur_name}>{child}");
                                node_kind.insert(full.clone(), ck.clone());
                                portal_children.push((full, ck));
                            }
                        }
                    }
                }
            }
        }

        if line_no == cursor_line {
            cursor_node = current_node.clone();
            cursor_kind = current_kind.clone();
        }
    }

    // Opportunistically enrich vertex counts from canonical sfgn-core parse when valid.
    if let Ok(doc) = Document::parse(source) {
        for view in doc.nodes() {
            let name = if view.is_root() {
                "root".to_string()
            } else {
                view.raw_header_path().trim_matches('"').to_string()
            };
            if let Some(ns) = nodes.iter_mut().find(|n| n.name == name) {
                ns.props = view.properties().count();
                ns.children = view.children().count();
                ns.relatives = view.relatives().count();
                ns.portals = view.external_portals().count();
            }
        }
    }

    Context {
        nodes,
        node_kind,
        portal_children,
        csv_tables,
        csv_cols: csv_cols_set.into_iter().collect(),
        current_node: cursor_node.or(current_node),
        current_kind: cursor_kind.or(current_kind),
        block_tag: cursor_block,
    }
}

fn resolve_kind<'a>(ctx: &'a Context, target: &str) -> Option<&'a str> {
    ctx.node_kind.get(target).map(String::as_str).or_else(|| {
        let leaf = target.rsplit('>').next().unwrap_or(target);
        ctx.node_kind.get(leaf).map(String::as_str)
    })
}

fn extract_portal_components(lib_src: &str) -> Vec<String> {
    let mut out = Vec::new();
    for line in lib_src.lines() {
        let t = line.trim();
        if !line.starts_with(' ') && !line.starts_with('\t') && t.starts_with('"') && t.ends_with("\":") {
            let name = t[1..t.len() - 2].to_string();
            if !name.contains('>') && !out.contains(&name) {
                out.push(name);
            }
        }
    }
    out
}

fn extract_component_children(lib_src: &str, comp: &str) -> Vec<(String, String)> {
    let prefix = format!("{comp}>");
    let mut out: Vec<(String, String)> = Vec::new();
    let mut cur_child: Option<String> = None;
    for line in lib_src.lines() {
        let t = line.trim();
        if !line.starts_with(' ') && !line.starts_with('\t') && t.ends_with(':') {
            let name = t[..t.len() - 1].trim_matches('"');
            if let Some(rest) = name.strip_prefix(&prefix) {
                cur_child = Some(rest.to_string());
                out.push((rest.to_string(), "group".to_string()));
            } else {
                cur_child = None;
            }
        } else if let Some(ch) = &cur_child {
            if let Some(rest) = t.strip_prefix("\"kind\"") {
                if let Some(val) = rest.trim_start().strip_prefix(':') {
                    let k = val.trim().trim_matches('"');
                    if let Some(entry) = out.iter_mut().find(|(n, _)| n == ch) {
                        entry.1 = k.to_string();
                    }
                }
            }
        }
    }
    out
}

fn find_node_line(src: &str, target: &str) -> Option<usize> {
    for (idx, line) in src.lines().enumerate() {
        let t = line.trim();
        if !line.starts_with(' ') && !line.starts_with('\t') && t.ends_with(':') {
            let name = t[..t.len() - 1].trim_matches('"');
            if name == target {
                return Some(idx + 1);
            }
        }
    }
    None
}

fn slice_to_col(line: &str, col: usize) -> &str {
    let char_count = col.saturating_sub(1);
    let byte_idx = line
        .char_indices()
        .nth(char_count)
        .map(|(i, _)| i)
        .unwrap_or(line.len());
    &line[..byte_idx]
}

fn trailing_word(prefix: &str, ok: impl Fn(char) -> bool) -> &str {
    let start = prefix
        .char_indices()
        .rev()
        .take_while(|(_, c)| ok(*c))
        .last()
        .map(|(i, _)| i)
        .unwrap_or(prefix.len());
    &prefix[start..]
}

fn token_at(line: &str, col: usize) -> &str {
    let is_tok = |c: char| c.is_ascii_alphanumeric() || matches!(c, '_' | '>' | '.');
    let chars: Vec<(usize, char)> = line.char_indices().collect();
    if chars.is_empty() {
        return "";
    }
    let idx = col.saturating_sub(1).min(chars.len() - 1);
    let mut center = idx;
    if !is_tok(chars[center].1) && center > 0 && is_tok(chars[center - 1].1) {
        center -= 1;
    }
    if !is_tok(chars[center].1) {
        return "";
    }
    let mut s = center;
    while s > 0 && is_tok(chars[s - 1].1) {
        s -= 1;
    }
    let mut e = center + 1;
    while e < chars.len() && is_tok(chars[e].1) {
        e += 1;
    }
    let start_b = chars[s].0;
    let end_b = if e < chars.len() { chars[e].0 } else { line.len() };
    &line[start_b..end_b]
}

fn has_open_brace(prefix: &str) -> bool {
    let mut depth = 0i32;
    for ch in prefix.chars() {
        match ch {
            '{' => depth += 1,
            '}' => depth = (depth - 1).max(0),
            _ => {}
        }
    }
    depth > 0
}

fn encode_completions(items: &[(String, &'static str, String, String)]) -> String {
    let mut out = String::from("[");
    for (i, (label, kind, insert, detail)) in items.iter().take(24).enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"label\":");
        push_json_str(&mut out, label);
        out.push_str(",\"kind\":");
        push_json_str(&mut out, kind);
        out.push_str(",\"insert\":");
        push_json_str(&mut out, insert);
        out.push_str(",\"detail\":");
        push_json_str(&mut out, detail);
        out.push('}');
    }
    out.push(']');
    out
}

fn encode_hover(title: &str, detail: &str, body: &str, line: usize) -> String {
    let mut out = String::from("{\"found\":true,\"title\":");
    push_json_str(&mut out, title);
    out.push_str(",\"detail\":");
    push_json_str(&mut out, detail);
    out.push_str(",\"body\":");
    push_json_str(&mut out, body);
    out.push_str(&format!(",\"line\":{line}}}"));
    out
}
