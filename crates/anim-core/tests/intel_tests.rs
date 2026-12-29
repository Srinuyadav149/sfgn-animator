use anim_core::intel::{complete_json, definition_json, hover_json, symbols_json};

const SAMPLE: &str = r##">:
  "kind": "scene"
  "title": "Intel Test"
  "size": [1920, 1080]
  > ["dot", "badge", "wire", "trace", "tl"]

"dot":
  "kind": "circle"
  "at": [960, 540]
  "r": 40
  "fill": "#38bdf8"

"badge":
  "kind": "group"
  "at": [400, 300]
  > <"lib/ui.sfgn">"pill_badge"

"wire":
  "kind": "line"
  "from": [100, 100]
  "to": [400, 100]
  "stroke": "#64748b"

"trace":
  "kind": "data"
  "body": """csv
step,soma,mask
0,10,0x0f
"""

"tl":
  "kind": "data"
  "body": """anim
seq:
  at +0.0..+0.8  dot.r: 40 -> 90 @ sp
  at +0.0..+0.4  badge>lbl.value: "OK" @ step
  travel dot along w
"""
"##;

const UI_LIB: &str = r##">:
  "kind": "scene"
  > ["pill_badge"]

"pill_badge":
  "kind": "group"
  > ["pill_badge>bg", "pill_badge>lbl"]

"pill_badge>bg":
  "kind": "rect"
  "size": [200, 60]

"pill_badge>lbl":
  "kind": "text"
  "value": "BADGE"
"##;

fn lib_loader(path: &str) -> Option<String> {
    if path == "lib/ui.sfgn" {
        Some(UI_LIB.to_string())
    } else {
        None
    }
}

#[test]
fn completes_primitive_params_easings_and_portals() {
    // Line 10 is `"r": 40` -> test key completion on partial line
    let partial = SAMPLE.replace("\"r\": 40", "  dr");
    let c_param = complete_json(&partial, 10, 7, Some(&lib_loader));
    assert!(c_param.contains("\"label\":\"draw\""), "got: {c_param}");

    // Inside anim block after `@ sp` -> suggests `spring`
    let c_ease = complete_json(SAMPLE, 35, 37, Some(&lib_loader));
    assert!(c_ease.contains("\"label\":\"spring\""), "got: {c_ease}");

    // After `dot.` -> suggests circle animatable props (`r`, `draw`, ...)
    let dot_src = SAMPLE.replace("dot.r: 40 -> 90 @ sp", "dot.");
    let c_prop = complete_json(&dot_src, 35, 22, Some(&lib_loader));
    assert!(c_prop.contains("\"label\":\"draw\""), "got: {c_prop}");
    assert!(c_prop.contains("\"label\":\"r\""), "got: {c_prop}");

    // After `travel dot along w` -> suggests `wire`
    let c_path = complete_json(SAMPLE, 37, 21, Some(&lib_loader));
    assert!(c_path.contains("\"label\":\"wire\""), "got: {c_path}");
}

#[test]
fn completes_csv_cols_and_builtins_in_expr() {
    let src = SAMPLE.replace("\"fill\": \"#38bdf8\"", "\"expr\": \"so");
    let c_col = complete_json(&src, 11, 13, Some(&lib_loader));
    assert!(c_col.contains("\"label\":\"soma\""), "got: {c_col}");

    let src2 = SAMPLE.replace("\"fill\": \"#38bdf8\"", "\"bind_r\": \"cl");
    let c_fn = complete_json(&src2, 11, 15, Some(&lib_loader));
    assert!(c_fn.contains("\"label\":\"clamp(x, lo, hi)\""), "got: {c_fn}");
}

#[test]
fn hover_and_definition_resolve_params_nodes_and_portals() {
    let hov_r = hover_json(SAMPLE, 10, 4, Some(&lib_loader));
    assert!(hov_r.contains("\"title\":\"r\""), "got: {hov_r}");
    assert!(hov_r.contains("default 40"), "got: {hov_r}");

    let hov_node = hover_json(SAMPLE, 7, 3, Some(&lib_loader));
    assert!(hov_node.contains("\"title\":\"dot\""), "got: {hov_node}");
    assert!(hov_node.contains("circle node"), "got: {hov_node}");

    let def_local = definition_json(SAMPLE, 35, 19, Some(&lib_loader));
    assert!(def_local.contains("\"target\":\"dot\""), "got: {def_local}");
    assert!(def_local.contains("\"line\":7"), "got: {def_local}");

    let def_portal = definition_json(SAMPLE, 16, 12, Some(&lib_loader));
    assert!(def_portal.contains("\"external\":\"lib/ui.sfgn\""), "got: {def_portal}");
    assert!(def_portal.contains("\"subpath\":\"pill_badge\""), "got: {def_portal}");
    assert!(def_portal.contains("\"line\":5"), "got: {def_portal}");

    let syms = symbols_json(SAMPLE);
    assert!(syms.contains("\"name\":\"dot\""), "got: {syms}");
    assert!(syms.contains("\"name\":\"tl\""), "got: {syms}");
}
