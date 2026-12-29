# Tutorials

Four short, hands-on tutorials taking you from a blank `.sfgn` file to extending the Rust engine with your own custom opaque format.

---

## Tutorial 1: Your First Scene from Scratch

Create `scenes/my_first.sfgn`:

```sfgn
>:
  "kind": "scene"
  "title": "My First Scene"
  "size": [1920, 1080]
  "fps": 60
  "bg": "#0b1120"
  "duration": 3.0
  > ["ball", "title", "timeline"]

"ball":
  "kind": "circle"
  "at": [520, 540]
  "r": 64
  "fill": "#38bdf8"

"title":
  "kind": "text"
  "at": [960, 140]
  "value": "Hello Deterministic Video"
  "font": "sans bold 48"
  "fill": "#f8fafc"
  "align": "center"

"timeline":
  "kind": "data"
  "body": """anim
seq:
  cue "slide"
  par:
    at +0.0..+1.2  ball.at: [520, 540] -> [1400, 540] @ in_out
    at +0.0..+1.2  ball.fill: #38bdf8 -> #34d399 @ linear
  pause 0.3
  cue "pop"
  at +0.0..+0.6    ball.r: 64 -> 110 @ spring
"""
```

Validate and inspect it headlessly:
```bash
cargo run --release -p anim-cli -- check scenes/my_first.sfgn
cargo run --release -p anim-cli -- cues scenes/my_first.sfgn --chapters
cargo run --release -p anim-cli -- mermaid scenes/my_first.sfgn
```

**Tip:** Try changing `ball.at` to use `step` easing or opening the file in the Studio UI (`cargo run --release -p anim-server -- 127.0.0.1:8080`) and scrubbing backward/forward — every frame evaluates independently from `t`.

---

## Tutorial 2: Drive Visuals from Integer/Math Signals (`csv` + `expr`)

When showcasing algorithms, counters, or integer math models (like your 64-byte neuron core), put the deterministic trace in a `"""csv` block and bind visuals to its columns.

```sfgn
>:
  "kind": "scene"
  "title": "Signal Counter"
  "size": [1920, 1080]
  "fps": 60
  "bg": "#0b1120"
  "duration": 4.0
  > ["trace", "meter_bg", "meter_fill", "readout", "timeline"]

"trace":
  "kind": "data"
  "body": """csv
val,mask
0,0x00
25,0x03
60,0x0f
100,0xff
"""

"meter_bg":
  "kind": "rect"
  "at": [660, 540]
  "size": [600, 44]
  "radius": 22
  "anchor": "tl"
  "fill": "#1e293b"

"meter_fill":
  "kind": "rect"
  "at": [660, 540]
  "size": [0, 44]
  "radius": 22
  "anchor": "tl"
  "fill": "#34d399"
  "bind_w": "val * 6"

"readout":
  "kind": "text"
  "at": [960, 440]
  "font": "mono bold 34"
  "fill": "#f8fafc"
  "expr": "tick={tick:d}  val={val:d}%  mask=0x{mask:02x} ({mask:08b})"

"timeline":
  "kind": "data"
  "body": """anim
seq:
  cue "count"
  bind trace tick 0..3 during +0.0..+3.0 @ step
"""
```

Notice three details:
1. At `t = 0.0`, row 0 (`val=0, mask=0`) is already seeded — no raw `{val}` leaks.
2. `@ step` holds each row cleanly so integer counters never interpolate through fake values.
3. `bind_w` drives `meter_fill`'s width directly from the `val` column using `ExprAdapter`.

---

## Tutorial 3: Reuse Components with External Portals

Instead of duplicating rectangles and labels across every scene, import components from `lib/` using `<"lib/...">"<component>"`:

```sfgn
>:
  "kind": "scene"
  "title": "Portal Reuse"
  "size": [1920, 1080]
  "fps": 60
  "bg": "#0b1120"
  "duration": 3.0
  > ["cell_a", "cell_b", "timeline"]

"cell_a":
  "kind": "group"
  "at": [760, 540]
  > <"lib/ui.sfgn">"pill_badge"

"cell_b":
  "kind": "group"
  "at": [1160, 540]
  > <"lib/ui.sfgn">"pill_badge"

"timeline":
  "kind": "data"
  "body": """anim
seq:
  at +0.0..+0.0  cell_a>lbl.value: "INPUT" @ step
  at +0.0..+0.0  cell_b>lbl.value: "OUTPUT" @ step
  at +0.2..+0.8  cell_b>bg.fill: #1e293b -> #0284c7 @ in_out
"""
```

Because each portal mounts its children under `<parent>><child>`, `cell_a>lbl` and `cell_b>lbl` are completely independent. Check `lib/README.md` for all built-in components and their child names.

---

## Tutorial 4: Write Your Own Custom `FormatAdapter` in Rust

Suppose you want a custom opaque block `"""bars` that generates a row of bar rectangles from a list of numbers — **without touching `anim-core/src/engine/`**.

Implement [`FormatAdapter`](../crates/anim-core/src/adapter.rs) in a new module (or test):

```rust
use anim_core::{
    AdapterCtx, Color, CorePatch, DiagError, FormatAdapter, NodeKind, NodeSpec, OpaqueBlock,
    Vec2, default_registry, compile_with,
};

struct BarsAdapter;

impl FormatAdapter for BarsAdapter {
    fn name(&self) -> &'static str {
        "bars"
    }

    // Phase 0 runs BEFORE Phase 1 (anim / expr), so timelines can animate the generated bars!
    fn phase(&self) -> u8 {
        0
    }

    fn lower_block(
        &self,
        _ctx: &AdapterCtx,
        block: &OpaqueBlock<'_>,
    ) -> Option<Result<CorePatch, Vec<DiagError>>> {
        if block.tag != "bars" {
            return None; // Let other adapters handle non-"""bars blocks
        }
        let mut patch = CorePatch::default();
        for (i, tok) in block.raw.split_whitespace().enumerate() {
            let Ok(h) = tok.parse::<f32>() else {
                return Some(Err(vec![DiagError::new(
                    "bars", "B001", block.line, block.col, format!("bad height '{tok}'"),
                )]));
            };
            let mut bar = NodeSpec::new(format!("{}>b{i}", block.node_name), block.node_name, NodeKind::Rect);
            bar.at = Vec2::new((i as f32) * 80.0, 0.0);
            bar.size = Vec2::new(56.0, h);
            bar.fill = Color::parse_hex("#38bdf8");
            patch.nodes.push(bar);
        }
        Some(Ok(patch))
    }
}

fn compile_custom(src: &str) -> Result<anim_core::CompiledScene, Vec<DiagError>> {
    let registry = default_registry().with(BarsAdapter);
    compile_with(src, &registry)
}
```

Now any scene can write:

```sfgn
"chart":
  "kind": "group"
  "at": [700, 700]
  "body": """bars
40 120 80 200
"""

"timeline":
  "kind": "data"
  "body": """anim
seq:
  at +0.0..+0.8  chart>b3.fill: #38bdf8 -> #f59e0b @ spring
"""
```

For a full working example, see `custom_non_neural_bars_adapter_composes_with_anim_without_core_changes` in [`crates/anim-core/tests/adapter_tests.rs`](../crates/anim-core/tests/adapter_tests.rs).

---

## Suggested Reading Order (to understand the whole repo in ~30 min)

1. `crates/anim-core/src/ir.rs` — the pure data types
2. `crates/anim-core/src/adapter.rs` — the plugin contract
3. `crates/anim-core/src/engine/mod.rs` + `eval.rs` — compile pipeline & deterministic `eval(t)`
4. `crates/anim-core/src/adapters/csv.rs` — smallest possible adapter (75 lines)
5. `crates/anim-core/src/adapters/anim.rs` — timeline DSL parser
6. `web/backend.js` + `web/renderer-canvas2d.js` — how frames reach the screen
