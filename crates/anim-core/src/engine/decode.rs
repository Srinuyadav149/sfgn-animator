//! SFGN node property decoding, canonical path naming, and target lookup helpers.

use std::collections::{BTreeMap, HashMap};

use sfgn_core::{NodeView, Scalar, Value};

use crate::adapter::NodePropInfo;
use crate::commands::{Color, DiagError, TextAlign, Vec2};
use crate::ir::{SignalTable, parse_num_literal};

use super::{PendingBlock, SceneNode};

/// Decodes all SFGN properties on `view` into Core IR fields on `node`, queuing any
/// multiline `"""<tag>` blocks into `pending_blocks` for registered adapters.
pub(super) fn populate_node(
    view: &NodeView<'_, '_>,
    node_name: &str,
    node: &mut SceneNode,
    scalars: &mut BTreeMap<String, f32>,
    prop_infos: &mut Vec<NodePropInfo>,
    pending_blocks: &mut Vec<PendingBlock>,
    errors: &mut Vec<DiagError>,
) {
    for prop in view.properties() {
        let key = prop.key_name();
        let loc = prop.loc();
        let val = match prop.decode() {
            Ok(v) => v,
            Err(d) => {
                errors.push(DiagError::new("sfgn", d.code.code(), d.loc.line, d.loc.col, d.message));
                continue;
            }
        };

        if let Value::Multiline(ml) = &val {
            let tag = prop.format_tag().unwrap_or("text").to_string();
            let raw = ml.decode_text().into_owned();
            pending_blocks.push(PendingBlock {
                node_name: node_name.to_string(),
                prop_key: key.to_string(),
                tag,
                raw,
                line: loc.line,
                col: loc.col,
                node_scalars: scalars.clone(),
            });
            continue;
        }

        if let Some(s) = as_str(&val) {
            prop_infos.push(NodePropInfo {
                key: key.to_string(),
                value: s.to_string(),
                line: loc.line,
                col: loc.col,
            });
        }
        if let Some(n) = as_f32(&val) {
            scalars.insert(key.to_string(), n);
        }

        apply_static_prop(key.as_ref(), val, node, scalars);
    }
}

fn apply_static_prop(key: &str, val: Value<'_>, node: &mut SceneNode, scalars: &mut BTreeMap<String, f32>) {
    match key {
        "at" => {
            if let Some(v) = as_vec2(&val) {
                node.at = v;
                scalars.insert("x".into(), v.x);
                scalars.insert("y".into(), v.y);
            }
        }
        "scale" => {
            if let Some(v) = as_vec2(&val) {
                node.sx = v.x;
                node.sy = v.y;
            } else if let Some(s) = as_f32(&val) {
                node.sx = s;
                node.sy = s;
            }
        }
        "rotate" | "rot" => {
            if let Some(v) = as_f32(&val) {
                node.rot_deg = v;
            }
        }
        "alpha" => {
            if let Some(v) = as_f32(&val) {
                node.alpha = v.clamp(0.0, 1.0);
            }
        }
        "visible" => {
            if let Value::Scalar(Scalar::Bool(b)) = val {
                node.visible = b;
            }
        }
        "r" => {
            if let Some(v) = as_f32(&val) {
                node.r = v;
            }
        }
        "size" => {
            if let Some(v) = as_vec2(&val) {
                node.size = v;
            }
        }
        "radius" => {
            if let Some(v) = as_f32(&val) {
                node.radius = v;
            }
        }
        "anchor" => {
            if let Some(s) = as_str(&val) {
                node.anchor_center = !matches!(s, "tl" | "top_left" | "corner");
            }
        }
        "from" => {
            if let Some(v) = as_vec2(&val) {
                node.from = v;
            }
        }
        "to" => {
            if let Some(v) = as_vec2(&val) {
                node.to = v;
            }
        }
        "c1" => {
            if let Some(v) = as_vec2(&val) {
                node.c1 = Some(v);
            }
        }
        "c2" => {
            if let Some(v) = as_vec2(&val) {
                node.c2 = Some(v);
            }
        }
        "start" => {
            if let Some(v) = as_f32(&val) {
                node.start_deg = v;
            }
        }
        "sweep" => {
            if let Some(v) = as_f32(&val) {
                node.sweep_deg = v;
            }
        }
        "draw" => {
            if let Some(v) = as_f32(&val) {
                node.draw = v.clamp(0.0, 1.0);
            }
        }
        "fill" => {
            if let Some(s) = as_str(&val) {
                node.fill = Color::parse_hex(s);
            }
        }
        "stroke" => {
            if let Some(s) = as_str(&val) {
                node.stroke = Color::parse_hex(s);
            }
        }
        "width" => {
            if let Some(v) = as_f32(&val) {
                node.width = v;
            }
        }
        "dash" | "dashed" => {
            if let Value::Scalar(Scalar::Bool(b)) = val {
                node.dashed = b;
            }
        }
        "value" | "text" => {
            if let Some(s) = as_str(&val) {
                node.text = s.to_string();
            }
        }
        "font" => {
            if let Some(s) = as_str(&val) {
                for tok in s.split_whitespace() {
                    match tok.to_ascii_lowercase().as_str() {
                        "mono" => node.mono = true,
                        "sans" => node.mono = false,
                        "bold" => node.bold = true,
                        other => {
                            if let Ok(sz) = other.parse::<f32>() {
                                node.font_size = sz;
                            }
                        }
                    }
                }
            }
        }
        "align" => {
            if let Some(s) = as_str(&val) {
                if let Some(a) = TextAlign::parse(s) {
                    node.align = a;
                }
            }
        }
        _ => {}
    }
}

/// Returns the canonical lookup key (`"root"`, or `"parent>child#0"`).
pub(super) fn canonical_lookup_key(view: &NodeView<'_, '_>) -> String {
    if view.is_root() {
        return "root".to_string();
    }
    if let Some(cp) = view.canonical_path() {
        let mut parts = Vec::new();
        for seg in cp.segments() {
            let mut s = seg.name.clone();
            for idx in &seg.indices {
                s.push('#');
                s.push_str(&idx.to_string());
            }
            parts.push(s);
        }
        return parts.join(">");
    }
    view.raw_header_path().trim_matches('"').to_string()
}

/// Registers both the full canonical path and the bare leaf name (first writer wins for leaves).
pub(super) fn register_aliases(map: &mut HashMap<String, usize>, canonical: &str, id: usize) {
    map.insert(canonical.to_string(), id);
    if let Some(leaf) = canonical.rsplit('>').next() {
        map.entry(leaf.to_string()).or_insert(id);
    }
}

/// Resolves a node name or `parent>child` path, tolerating quotes and spaces around `>`.
pub(super) fn resolve_node_id(map: &HashMap<String, usize>, raw: &str) -> Option<usize> {
    let cleaned = raw.trim().replace('"', "");
    map.get(&cleaned).copied().or_else(|| {
        let norm = cleaned.split('>').map(str::trim).collect::<Vec<_>>().join(">");
        map.get(&norm).copied()
    })
}

/// Resolves a [`SignalTable`] by full path or matching bare leaf name.
pub(super) fn resolve_table_key(tables: &HashMap<String, SignalTable>, raw: &str) -> Option<String> {
    let cleaned = raw.trim().replace('"', "");
    if tables.contains_key(&cleaned) {
        return Some(cleaned);
    }
    tables
        .keys()
        .find(|k| k.rsplit('>').next() == Some(cleaned.as_str()))
        .cloned()
}

pub(super) fn get_str_prop(view: &NodeView<'_, '_>, key: &str) -> Option<String> {
    match view.property(key)?.decode().ok()? {
        Value::Scalar(Scalar::String(s)) => Some(s.into_owned()),
        _ => None,
    }
}

pub(super) fn get_f32_prop(view: &NodeView<'_, '_>, key: &str) -> Option<f32> {
    as_f32(&view.property(key)?.decode().ok()?)
}

pub(super) fn get_vec2_prop(view: &NodeView<'_, '_>, key: &str) -> Option<Vec2> {
    as_vec2(&view.property(key)?.decode().ok()?)
}

pub(super) fn get_color_prop(view: &NodeView<'_, '_>, key: &str) -> Option<Color> {
    Color::parse_hex(&get_str_prop(view, key)?)
}

fn as_str<'a>(v: &'a Value<'a>) -> Option<&'a str> {
    match v {
        Value::Scalar(Scalar::String(s)) => Some(s.as_ref()),
        _ => None,
    }
}

fn as_f32(v: &Value<'_>) -> Option<f32> {
    match v {
        Value::Scalar(Scalar::Number(n)) => n.as_f64().or_else(|| parse_num_literal(n.raw())).map(|x| x as f32),
        Value::Scalar(Scalar::String(s)) => parse_num_literal(s).map(|x| x as f32),
        _ => None,
    }
}

fn as_vec2(v: &Value<'_>) -> Option<Vec2> {
    match v {
        Value::FlatCollection(items) if items.len() >= 2 => {
            Some(Vec2::new(scalar_f32(&items[0])?, scalar_f32(&items[1])?))
        }
        _ => None,
    }
}

fn scalar_f32(s: &Scalar<'_>) -> Option<f32> {
    match s {
        Scalar::Number(n) => n.as_f64().or_else(|| parse_num_literal(n.raw())).map(|x| x as f32),
        Scalar::String(st) => parse_num_literal(st).map(|x| x as f32),
        _ => None,
    }
}
