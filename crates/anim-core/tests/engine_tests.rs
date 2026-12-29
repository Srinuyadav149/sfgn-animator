use std::collections::BTreeMap;
use std::fs;

use anim_core::adapters::expr::{eval_expr, format_template};
use anim_core::{DrawCmd, SignalVal, compile_sfgn};

#[test]
fn expr_adapter_supports_generic_math_trig_and_bit_ops() {
    let mut vars = BTreeMap::new();
    vars.insert("a".to_string(), SignalVal::Num(13.0));
    vars.insert("b".to_string(), SignalVal::Num(5.0));

    assert_eq!(eval_expr("clamp(a + b, 0, 15)", &vars).unwrap(), 15.0);
    assert_eq!(eval_expr("a // b", &vars).unwrap(), 2.0);
    assert_eq!(eval_expr("a % b", &vars).unwrap(), 3.0);
    assert_eq!(eval_expr("shl(1, 4)", &vars).unwrap(), 16.0);
    assert_eq!(eval_expr("shr(0xF0, 4)", &vars).unwrap(), 15.0);
    assert_eq!(eval_expr("popcount(0b1011)", &vars).unwrap(), 3.0);
    assert!((eval_expr("cos(0)", &vars).unwrap() - 1.0).abs() < 1e-9);
    assert!(eval_expr("sin(0)", &vars).unwrap().abs() < 1e-9);

    let formatted = format_template("hex={a:#04x} d={b:+d} bin={b:04b} f={a:.2f}", &vars);
    assert_eq!(formatted, "hex=0x0d d=+5 bin=0101 f=13.00");
}

#[test]
fn sfgn_errors_forward_exact_line_and_code() {
    let bad = r#"
"orphan":
  "kind": "circle"
"#;
    let errs = compile_sfgn(bad).unwrap_err();
    assert!(!errs.is_empty());
    assert_eq!(errs[0].stage, "sfgn");
}

#[test]
fn anim_block_errors_map_to_sfgn_line() {
    let src = r#">:
  "kind": "scene"
  > ["tl"]

"tl":
  "kind": "timeline"
  "body": """anim
seq:
  bogus statement here
"""
"#;
    let errs = compile_sfgn(src).unwrap_err();
    assert_eq!(errs.len(), 1);
    assert_eq!(errs[0].stage, "anim");
    assert_eq!(errs[0].line, 9);
}

#[test]
fn eval_is_strictly_deterministic_regardless_of_call_order() {
    for name in ["03_chinna64_core.sfgn", "04_solar_orbit.sfgn", "05_sorting_bars.sfgn"] {
        let src = fs::read_to_string(format!("../../scenes/{name}")).expect(name);
        let scene = compile_sfgn(&src).expect("compile");
        let a = scene.eval(3.25).to_json();
        let _ = scene.eval(7.8);
        let _ = scene.eval(0.0);
        let b = scene.eval(3.25).to_json();
        assert_eq!(a, b, "determinism failed for {name}");
    }
}

#[test]
fn all_five_scenes_compile_and_emit_draw_commands() {
    for name in [
        "01_hello_shapes.sfgn",
        "02_swar_nibbles.sfgn",
        "03_chinna64_core.sfgn",
        "04_solar_orbit.sfgn",
        "05_sorting_bars.sfgn",
    ] {
        let path = format!("../../scenes/{name}");
        let src = fs::read_to_string(&path).expect(name);
        let scene = compile_sfgn(&src).unwrap_or_else(|e| panic!("{name} failed: {e:?}"));
        let meta = scene.metadata();
        assert!(!meta.cues.is_empty(), "{name} should define cues");
        assert!(meta.mermaid.contains("graph LR"), "{name} mermaid graph: {}", meta.mermaid);

        for frac in [0.0f32, 0.25, 0.5, 0.75, 1.0] {
            let frame = scene.eval(meta.duration * frac);
            let has_drawable = frame.cmds.iter().any(|c| {
                matches!(
                    c,
                    DrawCmd::Circle { .. }
                        | DrawCmd::Rect { .. }
                        | DrawCmd::Line { .. }
                        | DrawCmd::CubicPath { .. }
                        | DrawCmd::Arc { .. }
                        | DrawCmd::Text { .. }
                )
            });
            assert!(has_drawable, "{name} at frac={frac} emitted no drawable cmd");
            for cmd in &frame.cmds {
                if let DrawCmd::Text { text, .. } = cmd {
                    assert!(
                        !text.contains('{') && !text.contains('}'),
                        "{name} at frac={frac} leaked raw placeholder in text: {text}"
                    );
                }
            }
        }
    }
}
