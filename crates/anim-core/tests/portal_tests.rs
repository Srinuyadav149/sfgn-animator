use std::collections::HashMap;
use std::fs;

use anim_core::{DrawCmd, compile_with_loader, default_registry};

#[test]
fn portal_imports_multiple_independent_instances_and_animates_them() {
    let lib_src = fs::read_to_string("../../lib/ui.sfgn").expect("read lib/ui.sfgn");
    let scene_src = fs::read_to_string("../../scenes/06_portal_demo.sfgn").expect("read scene 06");

    let mut files = HashMap::new();
    files.insert("lib/ui.sfgn".to_string(), lib_src);
    let loader = |path: &str| files.get(path).cloned();

    let scene = compile_with_loader(&scene_src, &default_registry(), Some(&loader))
        .expect("scene 06 with portals compiles");

    let frame = scene.eval(3.5);
    let texts: Vec<&str> = frame
        .cmds
        .iter()
        .filter_map(|c| match c {
            DrawCmd::Text { text, .. } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert!(texts.contains(&"NODE A"), "missing NODE A in {texts:?}");
    assert!(texts.contains(&"NODE B"), "missing NODE B in {texts:?}");
    assert!(texts.contains(&"85%"), "missing 85% gauge readout in {texts:?}");
    assert!(texts.contains(&"From lib/ui.sfgn"), "missing card text in {texts:?}");
}

#[test]
fn missing_portal_file_fails_fast_with_p001() {
    let src = r#">:
  "kind": "scene"
  > ["slot"]

"slot":
  "kind": "group"
  > <"lib/does_not_exist.sfgn">"chip"
"#;
    let loader = |_path: &str| None;
    let errs = compile_with_loader(src, &default_registry(), Some(&loader)).unwrap_err();
    assert_eq!(errs[0].stage, "portal");
    assert_eq!(errs[0].code, "P001");
}

#[test]
fn missing_portal_subpath_fails_fast_with_p003() {
    let src = r#">:
  "kind": "scene"
  > ["slot"]

"slot":
  "kind": "group"
  > <"lib/min.sfgn">"nonexistent"
"#;
    let min_lib = ">:\n  \"kind\": \"scene\"\n";
    let loader = |path: &str| (path == "lib/min.sfgn").then(|| min_lib.to_string());
    let errs = compile_with_loader(src, &default_registry(), Some(&loader)).unwrap_err();
    assert_eq!(errs[0].stage, "portal");
    assert_eq!(errs[0].code, "P003");
}

#[test]
fn circular_portal_reference_fails_fast_with_p002() {
    let a = ">:\n  \"kind\": \"scene\"\n  > <\"b.sfgn\">\n";
    let b = ">:\n  \"kind\": \"scene\"\n  > <\"a.sfgn\">\n";
    let loader = |path: &str| match path {
        "a.sfgn" => Some(a.to_string()),
        "b.sfgn" => Some(b.to_string()),
        _ => None,
    };
    let errs = compile_with_loader(a, &default_registry(), Some(&loader)).unwrap_err();
    assert_eq!(errs[0].stage, "portal");
    assert_eq!(errs[0].code, "P002");
}

#[test]
fn all_libraries_parse_and_showcase_composes_four_libs() {
    let mut files = HashMap::new();
    for name in ["lib/ui.sfgn", "lib/math.sfgn", "lib/bits.sfgn", "lib/charts.sfgn"] {
        let src = fs::read_to_string(format!("../../{name}")).expect(name);
        let _ = anim_core::compile_sfgn(&src).unwrap_or_else(|e| panic!("{name} failed: {e:?}"));
        files.insert(name.to_string(), src);
    }

    let scene_src = fs::read_to_string("../../scenes/07_lib_showcase.sfgn").expect("read scene 07");
    let loader = |path: &str| files.get(path).cloned();
    let scene = compile_with_loader(&scene_src, &default_registry(), Some(&loader))
        .expect("07_lib_showcase.sfgn compiles with all 4 libraries");

    let frame = scene.eval(4.5);
    let texts: Vec<&str> = frame
        .cmds
        .iter()
        .filter_map(|c| match c {
            DrawCmd::Text { text, .. } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert!(texts.contains(&"SATURATING RULE"), "missing math card text");
    assert!(texts.contains(&"1111"), "missing bits nibble update");
    assert!(texts.contains(&"60 fps"), "missing charts kpi metric");
    assert!(texts.contains(&"90%"), "missing ui ring readout");
    for t in texts {
        assert!(!t.contains('{') && !t.contains('}'), "leaked placeholder: {t}");
    }
}
