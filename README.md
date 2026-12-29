# SFGN Animator

A **zero-dependency**, **domain-agnostic**, **deterministic** 2D vector animation engine and mobile-first Studio UI built in Rust + vanilla HTML/CSS/JS.

Write scenes using **SFGN v1.0** graphs (`>` containment, `<"file.sfgn">"subpath"` portals), attach opaque payload blocks (`"""csv`, `"""anim`, `"""expr`, or your own custom Rust `FormatAdapter`), and evaluate any frame `eval(t)` deterministically at arbitrary timestamps.

## Quick Start

### 1. Run tests & check starter scenes
```bash
cargo test --workspace
cargo run --release -p anim-cli -- check scenes/03_chinna64_core.sfgn
```

### 2. Preview in the browser (zero setup)
If you haven't built WebAssembly yet, run the built-in zero-dependency preview server:
```bash
cargo run --release -p anim-server -- 127.0.0.1:8080
```
Open `http://127.0.0.1:8080` in your browser. The Studio UI automatically uses `Rust Bridge` (`anim-server`) when `web/pkg/anim_wasm.wasm` is absent.

### 3. Run fully in-browser with WebAssembly (fastest)
```bash
rustup target add wasm32-unknown-unknown   # one-time setup
./scripts/build-wasm.sh                   # outputs web/pkg/anim_wasm.wasm
```
Reload the Studio UI (or serve `web/` + `scenes/` from any static host) — it automatically switches to `WASM`, compiling and rendering in-memory in ~1 ms with zero HTTP round-trips.

### 4. Install as a PWA (Desktop & Mobile)
- Serve over `http://localhost:8080` (via `anim-server`) or any **HTTPS** static host.
- On Chrome/Edge/Android, click the **Install** button in the top toolbar (or **Tools → Install App** on mobile) once prompted.
- On iOS Safari, tap **Share → Add to Home Screen**.
- With `web/pkg/anim_wasm.wasm` built, `sw.js` caches the app shell, WASM binary, starter scenes, and `lib/*.sfgn` so the studio launches and works offline.

### 5. Export a YouTube-ready MP4
1. In the Studio UI, open **Export ▾ → Frames ZIP** (saves `frame_000000.png`, ...).
2. Encode with `ffmpeg`:
   ```bash
   unzip 03_chinna64_core_frames.zip -d /tmp/frames
   ./scripts/export-mp4.sh /tmp/frames out.mp4 60 narration.wav
   ```
3. Generate YouTube chapter timestamps from timeline cues:
   ```bash
   cargo run --release -p anim-cli -- cues scenes/03_chinna64_core.sfgn --chapters
   ```

## Headless CLI (`anim-cli`)

| Command | Purpose |
| --- | --- |
| `anim-cli check <scene.sfgn>` | Validate SFGN syntax, portals, adapters, and target nodes |
| `anim-cli cues <scene.sfgn> [--chapters]` | Emit cue markers as JSON or YouTube chapter lines (`MM:SS Label`) |
| `anim-cli mermaid <scene.sfgn>` | Print the SFGN containment graph as Mermaid (`graph LR`) |
| `anim-cli dump <scene.sfgn> [--fps N] [--out file.ndjson]` | Emit one `FrameData` JSON object per line for every frame |

## Repository Map

```text
Cargo.toml                 Zero-dependency Rust workspace
crates/
  sfgn-core/               Vendored SFGN v1.0 parser, topology, Mermaid viz
  anim-core/               Pure deterministic animation engine (no UI/DOM)
    src/ir.rs              Core IR types (NodeKind, PropTrack, SignalTable, ...)
    src/adapter.rs         Pluggable FormatAdapter trait & phased AdapterRegistry
    src/easing.rs          Pure easing curves (linear, in_out, spring, step, ...)
    src/commands.rs        Renderer-agnostic DrawCmd buffer + JSON encoders
    src/schema.rs          Single-source-of-truth primitive, param & easing schema
    src/intel.rs           Pure code intelligence (complete, hover, def, symbols)
    src/engine/            4 small focused files: mod, decode, portal, eval
    src/adapters/          Independent built-ins: csv, anim, expr
    tests/                 Unit & integration tests (engine, adapters, portals, intel)
  anim-wasm/               Minimal extern "C" WASM bridge (engine + code intel)
  anim-server/             Local preview HTTP server (atomic stale-batch abort)
  anim-cli/                Headless CLI (check, cues, mermaid, dump)
lib/                       Reusable SFGN component libraries (ui, math, bits, charts)
scenes/                    7 starter scenes (01..07)
web/                       Plain ES-module Studio UI (no bundler / no npm)
  manifest.webmanifest     Installable PWA manifest
  sw.js                    Offline-capable service worker (network-first app shell)
  icons/                   SVG + SDF PNG icons (192, 512, maskable 512)
  docs-data.js             Offline-ready in-app Docs reference data
  backend.js               WasmBackend / ServerBackend transport + chunk preloader
  storage.js               Unified localStorage + OPFS + optional folder store
  intel-worker.js          Web Worker running WASM intel (server fallback)
  app.js                   Editor, playback clock, scene switching, controls
  highlight.js             Zero-dep syntax highlighter (SFGN + anim + csv)
  renderer-canvas2d.js     Default Canvas 2D renderer
  renderer-webgpu.js       Opt-in WebGPU SDF renderer + 2D text overlay
  exporter.js              Cues JSON, STORE-mode Frames ZIP, WebM clip export
  audio-sync.js            Web Audio waveform preview & play/pause/seek sync
scripts/
  build-wasm.sh            Build anim-wasm -> web/pkg/anim_wasm.wasm
  export-mp4.sh            Encode PNG frame sequence to H.264 MP4 via ffmpeg
docs/
  API.md                   Complete API docs (anim-core, WASM ABI, HTTP API, DrawCmd)
  ARCHITECTURE.md          System design, module boundaries, invariants, error codes
  SFGN_ANIM_GUIDE.md       Complete syntax reference for SFGN + csv + anim + expr
  TUTORIAL.md              Step-by-step tutorials (scenes, signals, portals, adapters)
```

## Documentation

- **[API Reference](docs/API.md)** — `anim-core` Rust API, `anim-wasm` C ABI, `anim-server` HTTP endpoints, `FrameData`/`DrawCmd` JSON schema, renderer contract, and `anim-cli`.
- **[Architecture](docs/ARCHITECTURE.md)** — how the crates fit together, why `anim-core` knows zero DSLs, concurrency model, and error codes.
- **[SFGN & Animation Reference](docs/SFGN_ANIM_GUIDE.md)** — every primitive, property, easing curve, expression builtin, and format specifier.
- **[Tutorials](docs/TUTORIAL.md)** — build a scene from scratch, drive visuals from CSV signals, compose reusable portal libraries, and write your own custom `FormatAdapter` in Rust.
- **[Library Catalog](lib/README.md)** — reusable components inside `lib/*.sfgn`.
