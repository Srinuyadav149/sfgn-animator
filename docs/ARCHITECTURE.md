# Architecture

This document explains how SFGN Animator is structured so one person can read, modify, and extend any layer without guessing how the rest works.

## Core Design Principles

1. **Zero external dependencies**: Every Rust crate uses only `std` + workspace crates (`sfgn-core`, `anim-core`). The frontend uses plain native ES modules with no build step, no `npm`, and no framework.
2. **Domain-agnostic core**: `anim-core` only knows generic 2D vector primitives (`circle`, `rect`, `line`, `path`, `arc`, `text`, `group`, `data`), signal tables, interpolation tracks, and pure `eval(t)`. It never imports `csv`, `anim`, `expr`, or any domain concept.
3. **Pluggable opaque formats**: Any multiline block (`"""<tag>`) or node attribute (`expr`, `bind_*`) is lowered by an independent `FormatAdapter` into a pure `CorePatch`. You can add a new syntax or domain adapter without modifying the engine.
4. **Pure determinism**: `CompiledScene::eval(t)` clones the base node array on every call and holds zero mutable state. Evaluating frame `180` before frame `0` yields byte-for-byte identical `FrameData`.
5. **UI is optional**: The entire compile + evaluate pipeline works headless via `anim-cli`, in-browser via `anim-wasm`, or over HTTP via `anim-server`.

## Data Flow

```mermaid
flowchart LR
    SFGN[".sfgn scene + lib/*.sfgn portals"] --> SFGNCore["sfgn-core (Document::parse)"]
    SFGNCore --> Engine["anim-core/engine (mod, decode, portal)"]
    Engine --> Phase0["Adapter Phase 0 (e.g. CsvAdapter)"]
    Phase0 --> Phase1["Adapter Phase 1 (AnimAdapter, ExprAdapter)"]
    Phase1 --> IR["CompiledScene (pure Core IR)"]
    IR --> Eval["eval(t) -> FrameData (DrawCmd list)"]
    Eval --> CLI["anim-cli (ndjson)"]
    Eval --> WASM["anim-wasm (C ABI)"]
    Eval --> Server["anim-server (HTTP bridge)"]
    WASM --> Renderers["Canvas2D / WebGPU SDF"]
    Server --> Renderers
```

## Crate & Module Boundaries

### `crates/sfgn-core`
Vendored SFGN v1.0 parser and topology layer. Owns:
- Syntax parsing, strict indentation, comments (`#` at column 0), mandatory `>:` root
- Containment edges (`>`) and links (`>>`)
- External portal syntax (`<"file.sfgn">"subpath"`)
- Mermaid topology output (`render_mermaid_with_direction`)

### `crates/anim-core`
The heart of the project. Organized so every file fits comfortably in one sitting:

| Module | Responsibility |
| --- | --- |
| `src/ir.rs` | Pure Core IR types: `NodeKind`, `NodeSpec`, `SignalTable`, `PropVal`, `PropTrack`, `TravelTrack`, `SignalDrive`, `DynamicProp`, `DynamicText`, `CorePatch`, `parse_num_literal` |
| `src/adapter.rs` | `FormatAdapter` trait (`name`, `phase`, `lower_block`, `lower_node`) + `AdapterRegistry` |
| `src/easing.rs` | Pure easing functions (`Linear`, `InOut`, `OutCubic`, `InCubic`, `Spring`, `Step`) |
| `src/commands.rs` | Backend-agnostic `DrawCmd`, `FrameData`, `Color`, `Stroke`, `SceneMeta`, `DiagError`, zero-dep JSON encoders |
| `src/engine/mod.rs` | `CompiledScene`, `PortalLoader`, `BuildState`, 4-step `compile_with_loader`, target validation |
| `src/engine/decode.rs` | SFGN `NodeView` decoding into `SceneNode` fields, canonical paths, alias registration |
| `src/engine/portal.rs` | Recursive external `<"file.sfgn">"subpath"` expansion with cycle detection (`P001`–`P003`) |
| `src/engine/eval.rs` | Stateless `CompiledScene::eval(t)`, `emit_node`, cubic Bezier sampling, property lerping |
| `src/adapters/csv.rs` | Phase 0: lowers `"""csv` blocks into named `SignalTable`s |
| `src/adapters/anim.rs` | Phase 1: lowers `"""anim` scripts into `PropTrack`, `TravelTrack`, `SignalDrive`, and `Cue`s |
| `src/adapters/expr.rs` | Phase 1: lowers `"""expr`, `expr`, `bind_*`, and `{var:fmt}` templates into `Send + Sync` closures |

### Compilation Pipeline (`compile_with_loader`)
1. **Load SFGN vertices**: Parse into `SceneNode`s, collect `PendingBlock`s (`"""<tag>`) and string properties (`NodeInfo`).
2. **Mirror tree & expand portals**: Copy `>` parent/child links and recursively expand `<"file.sfgn">"subpath"`. Portal children mount under `<parent>><leaf>` using **full canonical paths only** (no bare leaf aliases) so importing a component twice never collides.
3. **Run adapters by phase**:
   - **Phase 0** producers run first (e.g. `csv` creates `SignalTable`s; structural adapters can emit `NodeSpec`s). Synthesized nodes and tables are materialized into `BuildState` / `tables` before phase 1 starts.
   - **Phase 1** consumers run next (e.g. `anim` references tables & nodes; `expr` builds `DynamicProp`/`DynamicText` closures).
4. **Validate references**: Check that every opaque block was handled (`C001`), every adapter-generated node parent exists (`C002`), and every track/travel/drive target exists (`C010`–`C013`).

### Frame Evaluation (`CompiledScene::eval(t)`)
Strictly ordered on every call:
1. Clone `self.nodes` into a fresh `live` buffer.
2. Seed `signals` with `t`, `tick = 0`, and **row 0** of every `SignalTable` (prevents raw `{var}` leaks before drives start), then apply active `SignalDrive`s (`t >= dr.start`).
3. Apply active `PropTrack`s (`t >= kf.start`).
4. Apply active `TravelTrack`s (`t >= tr.start`) along `line` or cubic `path` nodes.
5. Execute `DynamicProp` and `DynamicText` closures against `signals` (zero string parsing of syntax trees here except the lightweight expression evaluator).
6. Traverse containment tree from `root_id` and emit a flat `Vec<DrawCmd>`.

## Draw Command Contract (`DrawCmd`)

Renderers only depend on `FrameData` JSON (`{ time, width, height, bg, cmds }`), never on SFGN or Rust internals:

| JSON `t` | Fields |
| --- | --- |
| `"push"` | `tx, ty, sx, sy, rot, a` (transform + alpha scope) |
| `"pop"` | *(none)* |
| `"circle"` | `x, y, r, fill, stroke, draw` |
| `"rect"` | `x, y, w, h, rad, center, fill, stroke` |
| `"line"` | `x1, y1, x2, y2, draw, stroke` |
| `"cubic"` | `x0, y0, cx1, cy1, cx2, cy2, x1, y1, draw, stroke` |
| `"arc"` | `x, y, r, start, sweep, stroke` |
| `"text"` | `x, y, size, mono, bold, align, color, text` |

Where `stroke` is either `null` or `{"color", "width", "dashed"}`, and `fill` is either `null` or a CSS color string.

In `web/`, Canvas 2D (`renderer-canvas2d.js`) is the default renderer. WebGPU (`renderer-webgpu.js`) renders SDF shapes onto a separate `<canvas>` and draws crisp text onto a transparent 2D overlay `<canvas>` (a single `<canvas>` cannot hold both `"2d"` and `"webgpu"` contexts).

## Transports: `anim-wasm` vs `anim-server`

- **`anim-wasm`** (preferred local mode): Exposes a minimal C ABI (`alloc`, `dealloc`, `register_source`, `clear_sources`, `compile`, `render_frame`, `cues_json`, `result_ptr`, `result_len`). Calls run synchronously in browser RAM in ~1 ms.
- **`anim-server`** (fallback when WASM isn't built): Zero-dependency multi-threaded HTTP server serving `web/`, `scenes/`, and `/api/*`.
  - **Lock-free stale abort**: `AppState` holds `slot: Mutex<SceneSlot>`, `scene_gen: AtomicU64`, and `compile_seq: AtomicU64`.
  - `POST /api/compile` increments `compile_seq` immediately before parsing outside the lock.
  - `GET /api/frames` clones `Arc<CompiledScene>` and drops the lock before looping; on **every frame** it checks `scene_gen` and `compile_seq` and immediately returns `409 Conflict {"stale":true}` if superseded.
  - In `web/backend.js`, `ServerBackend` deduplicates in-flight 60-frame chunk fetches via `inflight: Map<key, Promise>`, tags every request with `gen`, and warms remaining chunks using at most 2 background workers.
  - In `web/app.js`, `tick()` pauses the virtual clock (`isBuffering`) when waiting on an uncached frame so playback resumes cleanly without jumping forward.

## Diagnostic Error Codes

| Prefix | Stage | Meaning |
| --- | --- | --- |
| `E***` | `sfgn` | SFGN syntax/topology errors (e.g. `E003` comment syntax, `E016` duplicate canonical node name, `E017` orphan node) |
| `S001` | `scene` / `portal` | Unknown core node `kind` |
| `P001` | `portal` | Missing portal loader or target `.sfgn` file not found |
| `P002` | `portal` | Circular external portal reference |
| `P003` | `portal` | Requested subpath not found inside target `.sfgn` |
| `C001` | `core` | No `FormatAdapter` registered for an opaque `"""<tag>` block |
| `C002` | `core` | Adapter-generated `NodeSpec` references unknown parent |
| `C010`–`C013` | `core` | Invalid target node (`prop_track`, `travel.target`, `travel.path`) or signal table (`bind`) |
| `T001` | `csv` | Empty CSV, blank header column, or mismatched column count |
| `A000`–`A005` | `anim` | Unrecognized statement (`A000`), bad cue (`A001`), pause (`A002`), `at` (`A003`), `travel` (`A004`), or `bind` (`A005`) |
| `W001` | `wasm` | Input bytes passed to `compile()` are not valid UTF-8 |
