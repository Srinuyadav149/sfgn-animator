//! Tests proving the core engine is genuinely decoupled from opaque format adapters.

use anim_core::{
    AdapterCtx, AdapterRegistry, AnimAdapter, Color, CorePatch, CsvAdapter, DiagError, DrawCmd,
    Ease, FormatAdapter, NodeKind, NodeSpec, OpaqueBlock, PropTrack, PropVal, Vec2, compile_with,
    default_registry,
};

#[test]
fn pure_core_runs_with_empty_adapter_registry() {
    let src = r##">:
  "kind": "scene"
  "size": [800, 600]
  > ["dot"]

"dot":
  "kind": "circle"
  "at": [400, 300]
  "r": 50
  "fill": "#38bdf8"
"##;
    let empty = AdapterRegistry::new();
    let scene = compile_with(src, &empty).expect("pure core compiles with zero adapters");
    let frame = scene.eval(0.0);
    assert!(matches!(frame.cmds.as_slice(), [DrawCmd::Circle { r: 50.0, .. }]));
}

#[test]
fn unknown_opaque_block_tag_fails_fast_with_c001() {
    let src = r#">:
  "kind": "scene"
  > ["box"]

"box":
  "kind": "data"
  "payload": """mystery
hello world
"""
"#;
    let errs = compile_with(src, &default_registry()).unwrap_err();
    assert_eq!(errs.len(), 1);
    assert_eq!(errs[0].stage, "core");
    assert_eq!(errs[0].code, "C001");
    assert_eq!(errs[0].line, 7);
}

#[test]
fn csv_adapter_works_in_isolation_without_anim_or_expr() {
    let src = r#">:
  "kind": "scene"
  > ["metrics"]

"metrics":
  "kind": "data"
  "data": """csv
step,temp,ok
0,22,1
1,25,1
"""
"#;
    let reg = AdapterRegistry::new().with(CsvAdapter);
    let scene = compile_with(src, &reg).expect("csv-only registry compiles");
    assert_eq!(scene.metadata().node_count, 2);
}

// --- Custom non-neural external adapter proving zero core edits are needed ---

struct BarChartAdapter;

impl FormatAdapter for BarChartAdapter {
    fn name(&self) -> &'static str {
        "bars"
    }

    fn phase(&self) -> u8 {
        0 // Runs before phase-1 `anim` so generated nodes can be animated too!
    }

    fn lower_block(
        &self,
        _ctx: &AdapterCtx,
        block: &OpaqueBlock<'_>,
    ) -> Option<Result<CorePatch, Vec<DiagError>>> {
        if block.tag != "bars" {
            return None;
        }
        let mut patch = CorePatch::default();
        let mut entries = Vec::new();
        for (i, line) in block.raw.lines().enumerate() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let Some((label, val_s)) = trimmed.split_once(':') else {
                return Some(Err(vec![DiagError::new(
                    "bars",
                    "B001",
                    block.line + i + 1,
                    1,
                    format!("expected 'LABEL: VALUE', got '{trimmed}'"),
                )]));
            };
            let val: f32 = match val_s.trim().parse() {
                Ok(v) => v,
                Err(_) => {
                    return Some(Err(vec![DiagError::new(
                        "bars",
                        "B002",
                        block.line + i + 1,
                        1,
                        format!("invalid bar value '{}'", val_s.trim()),
                    )]));
                }
            };
            entries.push((label.trim().to_string(), val));
        }

        let spacing = 180.0f32;
        let start_x = -((entries.len().saturating_sub(1)) as f32) * spacing * 0.5;
        for (i, (label, val)) in entries.into_iter().enumerate() {
            let x = start_x + (i as f32) * spacing;
            let bar_name = format!("{}>bar#{}", block.node_name, i);
            let target_h = val * 4.0;

            let mut rect = NodeSpec::new(bar_name.clone(), block.node_name, NodeKind::Rect);
            rect.at = Vec2::new(x, -target_h * 0.5);
            rect.size = Vec2::new(100.0, 0.0);
            rect.radius = 8.0;
            rect.fill = Some(Color::rgba(52, 211, 153, 255));
            patch.nodes.push(rect);

            let mut txt = NodeSpec::new(format!("{}>lbl#{}", block.node_name, i), block.node_name, NodeKind::Text);
            txt.at = Vec2::new(x, 32.0);
            txt.text = label;
            txt.font_size = 24.0;
            txt.mono = true;
            txt.fill = Some(Color::rgba(248, 250, 252, 255));
            patch.nodes.push(txt);

            patch.prop_tracks.push(PropTrack {
                start: 0.0,
                end: 1.0,
                target: bar_name,
                prop: "h".to_string(),
                from: Some(PropVal::Num(0.0)),
                to: PropVal::Num(target_h),
                ease: Ease::Spring,
                line: block.line + i + 1,
            });
            patch.duration_hint = patch.duration_hint.max(1.0);
        }

        Some(Ok(patch))
    }
}

#[test]
fn custom_non_neural_bars_adapter_composes_with_anim_without_core_changes() {
    let src = r#">:
  "kind": "scene"
  "title": "Server Telemetry"
  "size": [1920, 1080]
  > ["chart", "tl"]

"chart":
  "kind": "group"
  "at": [960, 720]
  "spec": """bars
CPU: 42
MEM: 78
IO: 25
"""

"tl":
  "kind": "timeline"
  "body": """anim
seq:
  cue "grow"
  at +0.5..+1.0  chart>bar#1.fill: #34d399 -> #fbbf24 @ linear
"""
"#;
    let reg = AdapterRegistry::new()
        .with(BarChartAdapter)
        .with(AnimAdapter);
    let scene = compile_with(src, &reg).expect("custom bars + anim compile cleanly");
    assert_eq!(scene.metadata().node_count, 9); // root + chart + tl + 3*(bar + lbl)

    let frame_end = scene.eval(1.0);
    let rect_heights: Vec<f32> = frame_end
        .cmds
        .iter()
        .filter_map(|c| match c {
            DrawCmd::Rect { h, .. } => Some(*h),
            _ => None,
        })
        .collect();
    assert_eq!(rect_heights.len(), 3);
    assert!((rect_heights[0] - 168.0).abs() < 1.0);
    assert!((rect_heights[1] - 312.0).abs() < 1.0);
    assert!((rect_heights[2] - 100.0).abs() < 1.0);

    let bar_labels: Vec<&str> = frame_end
        .cmds
        .iter()
        .filter_map(|c| match c {
            DrawCmd::Text { text, .. } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(bar_labels, vec!["CPU", "MEM", "IO"]);
}
