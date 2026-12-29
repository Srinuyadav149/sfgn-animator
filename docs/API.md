# API & Primitive Reference

Complete reference for **SFGN Animator**: every scene primitive and its exact parameters, timeline/expression APIs, `anim-core` Rust API, `anim-wasm` C ABI, `anim-server` HTTP API, `FrameData` wire format, renderer contract, and `anim-cli`.

All types and defaults below are taken directly from [`crates/anim-core/src/engine/mod.rs`](../crates/anim-core/src/engine/mod.rs), [`decode.rs`](../crates/anim-core/src/engine/decode.rs), [`eval.rs`](../crates/anim-core/src/engine/eval.rs), and [`adapters/`](../crates/anim-core/src/adapters/).

---

## 1. Primitive Types & Parameters (`.sfgn`)

### Common Transform & Visibility Properties (all visual nodes)

| Param | Alias | Type | Default | Animatable (`at` / `bind_*`) | Notes |
| --- | --- | --- | --- | --- | --- |
| `at` | — | `[x, y]` | `[0, 0]` | `at` (`[x,y]`), `x`, `y` | World position (or local to parent `group`). Not used by `line` / `path` geometry. |
| `scale` | — | `n` or `[sx, sy]` | `[1, 1]` | `scale`, `sx`, `sy` | Uniform number or `[sx, sy]` pair |
| `rotate` | `rot` | `f32` (deg) | `0` | `rotate`, `rot` | Clockwise rotation around `at` |
| `alpha` | — | `0.0..1.0` | `1.0` | `alpha` | Clamped; multiplies down nested `group`s. Nodes with `alpha <= 0.001` are skipped. |
| `visible` | — | `bool` | `true` | `visible` (`> 0.5`) | Hides node and all descendants when `false` |

---

### `scene` *(root `>:` node)*
Canvas configuration and top-level container.

| Param | Type | Default | Constraints / Notes |
| --- | --- | --- | --- |
| `kind` | string | `"scene"` | Optional on `>:` root |
| `title` | string | `"Untitled Scene"` | Returned in `SceneMeta.title` and `anim-cli check` |
| `size` | `[w, h]` | `[1920, 1080]` | Each axis clamped to `>= 64` |
| `fps` | `f32` | `60` | Clamped to `1..240` |
| `bg` | hex color | `"#0f172a"` | `#rgb`, `#rrggbb`, `#rrggbbaa`, or `"none"` |
| `duration` | `f32` (sec) | auto | Optional, clamped `>= 0.1`. Default: `(max_track_end + 0.5).max(1.0)` |

---

### `group`
Local coordinate, scale, rotation, and opacity container for child nodes (`>`). Emits a `push`/`pop` transform scope.

| Param | Type | Default | Notes |
| --- | --- | --- | --- |
| `at`, `scale`, `rotate`, `alpha`, `visible` | common | see above | Applied to every child node |

```sfgn
"planet":
  "kind": "group"
  "at": [960, 540]
  "rotate": 30
  > ["body", "ring"]
```

---

### `circle`
Filled and/or stroked circle. Supports progressive stroke reveal via `draw`.

| Param | Type | Default | Animatable | Notes |
| --- | --- | --- | --- | --- |
| `at` | `[x, y]` | `[0, 0]` | `at`, `x`, `y` | Center position |
| `r` | `f32` (px) | `40` | `r` | Radius (clamped `>= 0` on emit) |
| `fill` | hex color | `none` | `fill` | Interior fill color |
| `stroke` | hex color | `none` | `stroke` | Outline ring color |
| `width` | `f32` (px) | `2` | `width` | Stroke width |
| `dash` | `bool` | `false` | — | Alias: `dashed` |
| `draw` | `0.0..1.0` | `1.0` | `draw` | Fraction of stroke ring drawn (starts at `-90°` / top) |

```sfgn
"dot":
  "kind": "circle"
  "at": [960, 540]
  "r": 64
  "fill": "#38bdf8"
  "stroke": "#e0f2fe"
  "width": 4
  "draw": 1.0
```

---

### `rect` *(alias: `box`)*
Filled and/or stroked rectangle with optional rounded corners.

| Param | Alias | Type | Default | Animatable | Notes |
| --- | --- | --- | --- | --- | --- |
| `at` | — | `[x, y]` | `[0, 0]` | `at`, `x`, `y` | Center (default) or top-left depending on `anchor` |
| `size` | — | `[w, h]` | `[100, 60]` | `size`, `w`, `h` | Width and height (clamped `>= 0` on emit) |
| `radius` | — | `f32` (px) | `0` | `radius` | Corner radius (clamped `>= 0` on emit) |
| `anchor` | — | string | `"center"` | — | `"tl"`, `"top_left"`, or `"corner"` anchors at top-left |
| `fill` | — | hex color | `none` | `fill` | Interior fill color |
| `stroke` | — | hex color | `none` | `stroke` | Outline color |
| `width` | — | `f32` (px) | `2` | `width` | Stroke width |
| `dash` | `dashed` | `bool` | `false` | — | Dashed outline |

> **Note:** `rect` does **not** use `draw`.

```sfgn
"card":
  "kind": "rect"
  "at": [960, 540]
  "size": [320, 120]
  "radius": 16
  "anchor": "center"
  "fill": "#141922"
  "stroke": "#38bdf8"
  "width": 2
```

---

### `line`
Straight stroked segment between two endpoints. Can be used as a `travel` path.

| Param | Alias | Type | Default | Animatable | Notes |
| --- | --- | --- | --- | --- | --- |
| `from` | — | `[x, y]` | `[0, 0]` | `from` | Start endpoint |
| `to` | — | `[x, y]` | `[100, 0]` | `to` | End endpoint |
| `stroke` | — | hex color | `none` | `stroke` | **Required** to emit a draw command |
| `width` | — | `f32` (px) | `2` | `width` | Line thickness |
| `dash` | `dashed` | `bool` | `false` | — | Dashed line |
| `draw` | — | `0.0..1.0` | `1.0` | `draw` | Progressive reveal from `from` → `to` |

```sfgn
"wire":
  "kind": "line"
  "from": [300, 540]
  "to": [900, 540]
  "stroke": "#64748b"
  "width": 3
  "dash": true
  "draw": 1.0
```

---

### `path` *(aliases: `bezier`, `cubic`)*
Cubic Bezier stroked curve defined by endpoints and two control points. Can be used as a `travel` path.

| Param | Alias | Type | Default | Animatable | Notes |
| --- | --- | --- | --- | --- | --- |
| `from` | — | `[x, y]` | `[0, 0]` | `from` | Start point `p0` |
| `c1` | — | `[x, y]` | `from` | — | First control point (defaults to `from`) |
| `c2` | — | `[x, y]` | `to` | — | Second control point (defaults to `to`) |
| `to` | — | `[x, y]` | `[100, 0]` | `to` | End point `p1` |
| `stroke` | — | hex color | `none` | `stroke` | **Required** to emit a draw command |
| `width` | — | `f32` (px) | `2` | `width` | Stroke thickness |
| `dash` | `dashed` | `bool` | `false` | — | Dashed stroke |
| `draw` | — | `0.0..1.0` | `1.0` | `draw` | Progressive reveal from `u = 0` → `draw` |

```sfgn
"axon":
  "kind": "path"
  "from": [300, 400]
  "c1": [520, 400]
  "c2": [680, 680]
  "to": [900, 680]
  "stroke": "#34d399"
  "width": 4
  "draw": 1.0
```

---

### `arc`
Circular stroked arc defined by start angle and sweep angle (degrees).

| Param | Alias | Type | Default | Animatable | Notes |
| --- | --- | --- | --- | --- | --- |
| `at` | — | `[x, y]` | `[0, 0]` | `at`, `x`, `y` | Center position |
| `r` | — | `f32` (px) | `40` | `r` | Arc radius (clamped `>= 0`) |
| `start` | — | `f32` (deg) | `-90` | `start` | Start angle (`-90` = top / 12 o'clock) |
| `sweep` | — | `f32` (deg) | `90` | `sweep` | Signed angle span (`360` = full circle) |
| `stroke` | — | hex color | `none` | `stroke` | **Required** to emit a draw command |
| `width` | — | `f32` (px) | `2` | `width` | Stroke width |
| `dash` | `dashed` | `bool` | `false` | — | Dashed arc (Canvas 2D) |

```sfgn
"progress":
  "kind": "arc"
  "at": [960, 540]
  "r": 88
  "start": -90
  "sweep": 270
  "stroke": "#38bdf8"
  "width": 10
```

---

### `text` *(alias: `label`)*
Static or expression-formatted vector text.

| Param | Alias | Type | Default | Animatable | Notes |
| --- | --- | --- | --- | --- | --- |
| `at` | — | `[x, y]` | `[0, 0]` | `at`, `x`, `y` | Anchor point (vertical baseline = middle) |
| `value` | `text` | string | `""` | `value`, `text` | If it contains `{...}`, `ExprAdapter` compiles it as a live template |
| `expr` | — | string | — | — | Explicit template string evaluated every frame by `ExprAdapter` |
| `font` | — | string | size `28`, sans | `font_size` (num) | Space-separated tokens: `mono` \| `sans`, `bold`, pixel size (min `6`) |
| `fill` | — | hex color | `"#f8fafc"` | `fill` | Text color |
| `align` | — | string | `"center"` | — | `"left"`/`"start"`, `"center"`/`"middle"`, `"right"`/`"end"` |

```sfgn
"hud":
  "kind": "text"
  "at": [960, 960]
  "expr": "t = {t:.2f}s · val = {val:d}"
  "font": "mono bold 28"
  "fill": "#f8fafc"
  "align": "center"
```

---

### `data` *(aliases: `trace`, `timeline`)*
Non-visual host node for opaque multiline blocks (`"""csv`, `"""anim`, `"""expr`, or custom `FormatAdapter` tags). Never emits draw commands.

| Param | Type | Notes |
| --- | --- | --- |
| `body` (or any key) | `"""<tag>` multiline | Dispatched by `<tag>` to registered `FormatAdapter`s |

---

## 2. `anim` / `expr` / `csv` Quick Signatures

### `"""anim` Statements
| Statement | Syntax |
| --- | --- |
| Sequential block | `seq:` (each child advances cursor to its end) |
| Parallel block | `par:` (children share start cursor; block ends at max end) |
| Marker | `cue "<label>"` |
| Wait | `pause <secs>` |
| Property track | `at <start>..<end>  <node>.<prop>: [<from> ->] <to> [@ <ease>]` |
| Path motion | `travel <node> along <path_node> during <start>..<end> [@ <ease>]` |
| Signal driver | `bind <table> tick <idx0>..<idx1> during <start>..<end> [@ <ease>]` |

- Time tokens: relative `+0.5` or absolute `1.2` (optional `s` suffix).
- Easing `<ease>`: `linear`, `in_out` (`inout`, `ease`, default), `out_cubic` (`out`), `in_cubic` (`in`), `spring` (`bounce`), `step` (`hold`).

### `"""expr` / `bind_*` Builtin Functions
| Function | Args | Behavior |
| --- | --- | --- |
| `clamp(x, lo, hi)` | 3 | Clamp `x` into `[lo, hi]` |
| `min(a, b)` / `max(a, b)` | 2 | Minimum / maximum |
| `abs(x)` / `floor(x)` / `round(x)` | 1 | Standard float operations |
| `sin(x)` / `cos(x)` | 1 | Trig in radians |
| `lerp(a, b, u)` | 3 | Linear interpolation `a + (b - a) * u` |
| `if(cond, a, b)` | 3 | Returns `a` if `abs(cond) >= 1e-6`, else `b` |
| `shl(x, n)` / `shr(x, n)` | 2 | Logical 64-bit shift (`n & 63`) |
| `and(a, b)` / `or(a, b)` / `xor(a, b)` | 2 | Bitwise integer ops |
| `bit(x, n)` | 2 | Extract single bit `(x >> (n & 63)) & 1` |
| `popcount(x)` | 1 | Count set bits in 64-bit integer |

Format specs inside `{expr:spec}`: `d`, `+d`, `.0f`, `.1f`, `.2f`, `x`/`02x`/`04x`/`08x`/`0<N>x`, `X`/`02X`, `#04x`, `b`/`04b`/`08b`/`0<N>b`.

---

## 3. `anim-core` Rust API

Zero external dependencies beyond `sfgn-core`. Works headless with no DOM, GPU, or audio.

```rust
use anim_core::{
    compile_sfgn, compile_with, compile_with_loader, default_registry,
    AdapterRegistry, CompiledScene, DiagError, FrameData, PortalLoader,
};

let scene: CompiledScene = compile_sfgn(sfgn_source)?;

let registry: AdapterRegistry = default_registry();
let loader = |rel_path: &str| std::fs::read_to_string(rel_path).ok();
let scene = compile_with_loader(sfgn_source, &registry, Some(&loader))?;
let frame: FrameData = scene.eval(1.25);
```

- `CompiledScene::metadata(&self) -> &SceneMeta` — `title`, `width`, `height`, `fps`, `duration`, `bg`, `node_count`, `cues`, `mermaid`.
- `CompiledScene::eval(&self, time_sec: f32) -> FrameData` — pure, stateless, thread-safe (`Arc<CompiledScene>`).
- `FormatAdapter` trait — `name(&self)`, `phase(&self) -> u8` (`0` = data/node producers, `1` = timelines/expressions), `lower_block(&self, ctx, block)`, `lower_node(&self, ctx, node)`.
- JSON helpers: `meta.to_ok_json()`, `frame.to_json()`, `cues_to_json(&[Cue])`, `errors_to_json(&[DiagError])`.

---

## 4. `anim-wasm` C ABI

Compiled via `./scripts/build-wasm.sh` into `web/pkg/anim_wasm.wasm`. Zero imports required (`WebAssembly.instantiate(bytes, {})`).

| Export | Signature | Return | Notes |
| --- | --- | --- | --- |
| `memory` | `WebAssembly.Memory` | — | Linear memory shared with host |
| `alloc` | `(len: usize) -> *mut u8` | pointer | Allocate scratch buffer |
| `dealloc` | `(ptr: *mut u8, len: usize)` | void | Free buffer from `alloc(len)` |
| `register_source` | `(path_ptr, path_len, src_ptr, src_len) -> u32` | `1` ok, `0` err | Register `<"lib/...">` portal source |
| `clear_sources` | `()` | void | Clear registered portal sources |
| `compile` | `(ptr, len) -> u32` | `1` ok, `0` err | Compile UTF-8 SFGN bytes |
| `render_frame` | `(time_sec: f32) -> u32` | `1` ok, `0` no scene | Evaluate frame at `time_sec` |
| `cues_json` | `() -> u32` | `1` ok, `0` no scene | Encode active cues JSON array |
| `complete` | `(ptr, len, line: u32, col: u32) -> u32` | `1` ok, `0` utf8 err | Context-aware autocomplete items (1-based `line`/`col`) |
| `hover` | `(ptr, len, line: u32, col: u32) -> u32` | `1` ok, `0` utf8 err | Parameter / node / easing / portal hover doc JSON |
| `definition` | `(ptr, len, line: u32, col: u32) -> u32` | `1` ok, `0` utf8 err | Go-to-definition target (local line or external portal) |
| `symbols` | `(ptr, len) -> u32` | `1` ok, `0` utf8 err | Document outline symbol array |
| `result_ptr` / `result_len` | `() -> *const u8` / `usize` | slice | Latest UTF-8 JSON output |

> Always re-read `exports.memory.buffer` **after** each `alloc()` call because memory growth detaches older `Uint8Array` views. `web/intel-worker.js` runs `complete`, `hover`, `definition`, and `symbols` off the main thread in a Web Worker.

---

## 5. `anim-server` HTTP API

Default bind: `127.0.0.1:8080`. All `/api/*` responses include `Cache-Control: no-store`.

| Method & Path | Response | Notes |
| --- | --- | --- |
| `GET /` | `web/index.html` | `text/html` |
| `GET /scenes/<file>` | `scenes/<file>` | `text/plain` |
| `GET /lib/<file>` | `lib/<file>` | `text/plain` |
| `GET /<asset>` | `web/<asset>` | Static `.js`, `.css`, `.wasm`, `.webmanifest`, `.svg`, `.png`, `.json` |
| `GET /api/scenes` | `["01_hello_shapes.sfgn", ...]` | Sorted filenames in `scenes/` |
| `POST /api/compile` | `{ ok, gen, meta }` or `{ ok: false, errors }` | Raw SFGN body (max 2 MiB); bumps `compile_seq` immediately (`409` if superseded) |
| `GET /api/frame?t=S&gen=G` | `FrameData` JSON | `409 Conflict` `{"stale":true}` if stale |
| `GET /api/frames?start=N&count=M&fps=F&gen=G` | `[FrameData, ...]` | `count`/`fps` clamped `1..240`; aborts mid-loop with `409` on compile |
| `GET /api/cues` | `[{ label, time }, ...]` | Sorted cues (`[]` if no scene) |
| `POST /api/intel/complete?line=L&col=C` | `[{ label, kind, insert, detail }, ...]` | Fallback for `intel-worker.js` when WASM isn't built |
| `POST /api/intel/hover?line=L&col=C` | `{ found, title, detail, body, line }` | Hover doc for token at 1-based `(L, C)` |
| `POST /api/intel/definition?line=L&col=C` | `{ found, target, line, external?, subpath? }` | Local node or external portal jump target |
| `POST /api/intel/symbols` | `[{ name, kind, line }, ...]` | Outline symbols for the `Graph` tab |

---

## 6. `FrameData` / `DrawCmd` JSON Schema

Emitted identically by `anim-core`, `anim-wasm`, `anim-server`, and `anim-cli dump`:

```json
{
  "time": 1.000,
  "width": 1920.000,
  "height": 1080.000,
  "bg": "#0b1120",
  "cmds": [
    { "t": "push", "tx": 960.000, "ty": 540.000, "sx": 1.0000, "sy": 1.0000, "rot": 0.000, "a": 1.0000 },
    { "t": "circle", "x": 0.000, "y": 0.000, "r": 64.000, "fill": "#38bdf8", "stroke": null, "draw": 1.0000 },
    { "t": "pop" }
  ]
}
```

| `t` | Fields |
| --- | --- |
| `"push"` | `tx, ty, sx, sy, rot` (deg), `a` (`0..1`) |
| `"pop"` | *(none)* |
| `"circle"` | `x, y, r, fill, stroke, draw` |
| `"rect"` | `x, y, w, h, rad, center` (bool), `fill, stroke` |
| `"line"` | `x1, y1, x2, y2, draw, stroke` |
| `"cubic"` | `x0, y0, cx1, cy1, cx2, cy2, x1, y1, draw, stroke` |
| `"arc"` | `x, y, r, start` (deg), `sweep` (deg), `stroke` |
| `"text"` | `x, y, size, mono, bold, align, color, text` |

Where `stroke` is `null` or `{"color": "#...", "width": 2.000, "dashed": false}`, and `fill` is `null` or a CSS color string.

---

## 7. Renderer Contract (JS) & `anim-cli`

Custom JS renderers implement:
```js
class CustomRenderer {
  resize(logicalW, logicalH, cssW, cssH, dpr) {}
  render(frameData) {}
  dispose() {} // optional
}
```

`anim-cli` subcommands:
- `anim-cli check <scene.sfgn>` — validate syntax, portals, adapters, and targets
- `anim-cli cues <scene.sfgn> [--chapters]` — JSON cues or YouTube chapters (`MM:SS Label`)
- `anim-cli mermaid <scene.sfgn>` — Mermaid `graph LR` output
- `anim-cli dump <scene.sfgn> [--fps N] [--out path.ndjson]` — deterministic NDJSON frames
