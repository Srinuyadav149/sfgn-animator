/**
 * Offline rustdoc-style reference data for SFGN Animator (`sfgn_animator`).
 *
 * Organized into modules -> individually viewable items (primitives, timeline
 * statements, easings, expression functions, HTTP routes, WASM exports, CLI).
 */

export const DOC_MODULES = [
  {
    id: "primitives",
    name: "primitives",
    summary: "Core visual and structural SFGN node kinds.",
    description:
      "Every node in a `.sfgn` scene declares a `kind`. All visual nodes share transform properties (`at`, `scale`, `rotate`, `alpha`, `visible`). Geometry-only nodes like `line` and `path` use `from`/`to` instead of `at`.",
    items: [
      {
        id: "common",
        name: "CommonProps",
        kind: "struct",
        sig: "trait CommonProps (shared by visual nodes)",
        summary: "Shared transform and visibility properties inherited by visual nodes.",
        desc: "Applies to `group`, `circle`, `rect`, `line`, `path`, `arc`, and `text`. Values propagate down nested `group` hierarchies.",
        params: [
          ["at", "[x, y] · [0, 0]", "Position in world px (or local to parent group). Unused by line/path geometry."],
          ["scale", "f32 | [sx, sy] · [1, 1]", "Uniform scale multiplier or [sx, sy] pair. Anim: scale, sx, sy."],
          ["rotate / rot", "f32 (deg) · 0", "Clockwise rotation in degrees around `at`. Anim: rotate, rot."],
          ["alpha", "0.0..1.0 · 1.0", "Opacity; multiplies down nested groups. Values <= 0.001 are skipped."],
          ["visible", "bool · true", "Hides node and descendants when false. Anim: visible (> 0.5)."],
        ],
      },
      {
        id: "scene",
        name: "scene",
        kind: "struct",
        sig: "root >:  \"kind\": \"scene\"",
        summary: "Root canvas configuration at the top of every `.sfgn` file.",
        desc: "Every SFGN scene (and reusable library file) must declare a root `>:` block at column 0 before any other node block.",
        params: [
          ["title", "string · \"Untitled Scene\"", "Display title stored in scene metadata and CLI output."],
          ["size", "[w, h] · [1920, 1080]", "Logical canvas size in px (minimum 64 per axis)."],
          ["fps", "f32 · 60", "Frame rate clamped to 1..240."],
          ["bg", "hex · \"#0f172a\"", "Background color (#rgb, #rrggbb, #rrggbbaa, or none)."],
          ["duration", "f32 (sec) · auto", "Explicit length >= 0.1s; defaults to max_end + 0.5 (min 1.0)."],
        ],
        code: `>:
  "kind": "scene"
  "title": "Demo"
  "size": [1920, 1080]
  "fps": 60
  "bg": "#0b1120"
  "duration": 5.0
  > ["dot", "timeline"]`,
      },
      {
        id: "group",
        name: "group",
        kind: "struct",
        sig: "node \"kind\": \"group\"",
        summary: "Local transform, rotation, scale, and alpha container for children.",
        desc: "Emits a `push` / `pop` transform scope around all child nodes referenced via `> [...]` or external portals `> <\"file.sfgn\">\"node\"`.",
        diagram: "group",
        params: [
          ["at", "[x, y] · [0, 0]", "Local origin offset applied to all children."],
          ["scale", "f32 | [sx, sy] · [1, 1]", "Scales all descendants."],
          ["rotate", "f32 (deg) · 0", "Rotates subtree clockwise around `at`."],
          ["alpha", "0.0..1.0 · 1.0", "Multiplies opacity of every child."],
          ["visible", "bool · true", "Hides entire subtree when false."],
        ],
        code: `"planet":
  "kind": "group"
  "at": [960, 540]
  "rotate": 25
  > ["body", "ring"]`,
      },
      {
        id: "circle",
        name: "circle",
        kind: "struct",
        sig: "node \"kind\": \"circle\"",
        summary: "Filled and/or stroked circle with optional stroke reveal (`draw`).",
        desc: "Supports partial outline drawing starting from `-90°` (12 o'clock) using `draw` from `0.0` to `1.0`.",
        diagram: "circle",
        params: [
          ["at", "[x, y] · [0, 0]", "Center coordinate. Anim: at, x, y."],
          ["r", "f32 px · 40", "Circle radius (clamped >= 0). Anim: r."],
          ["fill", "hex · none", "Interior fill color. Anim: fill."],
          ["stroke", "hex · none", "Outline ring color. Anim: stroke."],
          ["width", "f32 px · 2", "Outline thickness. Anim: width."],
          ["dash / dashed", "bool · false", "Render stroke ring dashed."],
          ["draw", "0.0..1.0 · 1.0", "Fraction of stroke ring revealed from -90°. Anim: draw."],
        ],
        code: `"dot":
  "kind": "circle"
  "at": [960, 540]
  "r": 64
  "fill": "#38bdf8"
  "stroke": "#e0f2fe"
  "width": 4
  "draw": 1.0`,
      },
      {
        id: "rect",
        name: "rect",
        kind: "struct",
        sig: "node \"kind\": \"rect\"  (alias: \"box\")",
        summary: "Rounded rectangle with configurable center or top-left anchor.",
        desc: "Filled and/or stroked rectangle. Use `anchor: \"tl\"` when positioning cards or bars from the top-left corner.",
        diagram: "rect",
        params: [
          ["at", "[x, y] · [0, 0]", "Anchor position (center or top-left). Anim: at, x, y."],
          ["size", "[w, h] · [100, 60]", "Width and height in px. Anim: size, w, h."],
          ["radius", "f32 px · 0", "Corner radius in px. Anim: radius."],
          ["anchor", "string · \"center\"", "\"center\" | \"tl\" / \"top_left\" / \"corner\"."],
          ["fill", "hex · none", "Interior fill color. Anim: fill."],
          ["stroke", "hex · none", "Outline color. Anim: stroke."],
          ["width", "f32 px · 2", "Outline thickness. Anim: width."],
          ["dash / dashed", "bool · false", "Render outline dashed."],
        ],
        code: `"card":
  "kind": "rect"
  "at": [960, 540]
  "size": [320, 120]
  "radius": 16
  "anchor": "center"
  "fill": "#141922"
  "stroke": "#38bdf8"
  "width": 2`,
      },
      {
        id: "line",
        name: "line",
        kind: "struct",
        sig: "node \"kind\": \"line\"",
        summary: "Straight stroked segment that also doubles as a `travel` path.",
        desc: "Requires `stroke` to emit a draw command. Supports progressive drawing from `from` to `to` via `draw`.",
        diagram: "line",
        params: [
          ["from", "[x, y] · [0, 0]", "Start endpoint. Anim: from."],
          ["to", "[x, y] · [100, 0]", "End endpoint. Anim: to."],
          ["stroke", "hex · required", "Line stroke color. Anim: stroke."],
          ["width", "f32 px · 2", "Line thickness. Anim: width."],
          ["dash / dashed", "bool · false", "Render dashed segment."],
          ["draw", "0.0..1.0 · 1.0", "Progressive reveal along segment. Anim: draw."],
        ],
        code: `"wire":
  "kind": "line"
  "from": [300, 540]
  "to": [900, 540]
  "stroke": "#64748b"
  "width": 3
  "dash": true`,
      },
      {
        id: "path",
        name: "path",
        kind: "struct",
        sig: "node \"kind\": \"path\"  (aliases: \"bezier\", \"cubic\")",
        summary: "Cubic Bezier curve with two control points (`c1`, `c2`).",
        desc: "Smooth curve ideal for connectors, axons, and curved motion tracks. Can be targeted by `travel ... along <path>`.",
        diagram: "path",
        params: [
          ["from", "[x, y] · [0, 0]", "Start point p0. Anim: from."],
          ["c1", "[x, y] · from", "First cubic Bezier control point."],
          ["c2", "[x, y] · to", "Second cubic Bezier control point."],
          ["to", "[x, y] · [100, 0]", "End point p1. Anim: to."],
          ["stroke", "hex · required", "Curve stroke color. Anim: stroke."],
          ["width", "f32 px · 2", "Stroke thickness. Anim: width."],
          ["dash / dashed", "bool · false", "Render dashed curve."],
          ["draw", "0.0..1.0 · 1.0", "Progressive curve reveal. Anim: draw."],
        ],
        code: `"axon":
  "kind": "path"
  "from": [300, 400]
  "c1": [520, 400]
  "c2": [680, 680]
  "to": [900, 680]
  "stroke": "#34d399"
  "width": 4`,
      },
      {
        id: "arc",
        name: "arc",
        kind: "struct",
        sig: "node \"kind\": \"arc\"",
        summary: "Circular stroked arc defined by `start` and `sweep` angles in degrees.",
        desc: "Great for gauges, progress rings, and angle indicators. `start: -90` begins at the top; positive `sweep` moves clockwise.",
        diagram: "arc",
        params: [
          ["at", "[x, y] · [0, 0]", "Arc center. Anim: at, x, y."],
          ["r", "f32 px · 40", "Arc radius. Anim: r."],
          ["start", "deg · -90", "Starting angle in degrees (-90 = top). Anim: start."],
          ["sweep", "deg · 90", "Sweep angle in degrees (360 = full circle). Anim: sweep."],
          ["stroke", "hex · required", "Stroke color. Anim: stroke."],
          ["width", "f32 px · 2", "Stroke thickness. Anim: width."],
          ["dash / dashed", "bool · false", "Dashed arc (Canvas 2D)."],
        ],
        code: `"progress":
  "kind": "arc"
  "at": [960, 540]
  "r": 88
  "start": -90
  "sweep": 270
  "stroke": "#38bdf8"
  "width": 10`,
      },
      {
        id: "text",
        name: "text",
        kind: "struct",
        sig: "node \"kind\": \"text\"  (alias: \"label\")",
        summary: "Vector label with optional live `{expr:fmt}` formatting templates.",
        desc: "Vertical baseline is always centered on `at.y`. Any `{...}` inside `value` or `expr` is evaluated deterministically every frame.",
        diagram: "text",
        params: [
          ["at", "[x, y] · [0, 0]", "Text anchor point. Anim: at, x, y."],
          ["value / text", "string · \"\"", "Static text or template containing `{expr}`."],
          ["expr", "string · \"\"", "Live expression template evaluated per frame."],
          ["font", "tokens · \"sans 28\"", "Tokens: `mono`|`sans`, `bold`, px size (min 6). Anim: font_size."],
          ["fill", "hex · \"#f8fafc\"", "Text color. Anim: fill."],
          ["align", "string · \"center\"", "\"center\" | \"left\"/\"start\" | \"right\"/\"end\"."],
        ],
        code: `"hud":
  "kind": "text"
  "at": [960, 960]
  "expr": "t={t:.2f}s · val={val:d}"
  "font": "mono bold 28"
  "fill": "#f8fafc"
  "align": "center"`,
      },
      {
        id: "data",
        name: "data",
        kind: "struct",
        sig: "node \"kind\": \"data\"  (aliases: \"trace\", \"timeline\")",
        summary: "Non-visual host for opaque `\"\"\"<tag>` adapter blocks.",
        desc: "Hosts `\"\"\"csv` signal tables, `\"\"\"anim` timelines, `\"\"\"expr` scripts, or any custom registered `FormatAdapter` tag.",
        params: [
          ["body", "multiline string", "Starts with `\"\"\"<tag>` and ends with `\"\"\"` on its own line."],
        ],
        code: `"timeline":
  "kind": "data"
  "body": """anim
seq:
  at +0.0..+0.8  dot.r: 40 -> 90 @ spring
"""`,
      },
    ],
  },
  {
    id: "timeline",
    name: "timeline",
    summary: "Animation DSL statements (`\"\"\"anim`) and easing curves.",
    description:
      "Inside a `\"\"\"anim` block, comments start with `#` or `//`. Relative times use `+0.0..+0.8` from the current block cursor; absolute times use `1.0..2.5` (optional `s` suffix).",
    items: [
      {
        id: "seq",
        name: "seq:",
        kind: "kw",
        sig: "seq:\n  <stmt>...",
        summary: "Sequential block; each child advances the parent cursor.",
        desc: "Runs statements one after another. Nest `par:` inside `seq:` to run groups of animations together before moving on.",
        code: `seq:
  cue "intro"
  at +0.0..+0.6  dot.r: 40 -> 80 @ spring
  pause 0.3
  at +0.0..+0.4  dot.alpha: 1 -> 0 @ in_cubic`,
      },
      {
        id: "par",
        name: "par:",
        kind: "kw",
        sig: "par:\n  <stmt>...",
        summary: "Parallel block; all direct children start at the same cursor.",
        desc: "The block finishes at the maximum end time of its children.",
        code: `par:
  at +0.0..+0.8  dot.r: 40 -> 96 @ spring
  at +0.0..+0.6  dot.fill: #38bdf8 -> #34d399 @ in_out`,
      },
      {
        id: "at",
        name: "at",
        kind: "kw",
        sig: "at <S>..<E>  <node>.<prop>: [<from> ->] <to> [@ <ease>]",
        summary: "Interpolated property keyframe track on a node or portal child.",
        desc: "If `<from>` is omitted, the track animates from the property's current evaluated value at `<S>`. Supports nested portal targets like `badge_a>lbl.value`.",
        params: [
          ["<S>..<E>", "time span", "Relative (`+0.0..+0.8`) or absolute (`1.0..2.0`)."],
          ["<node>.<prop>", "target", "Any node name or canonical portal path (`parent>child`)."],
          ["<to>", "number | [x,y] | #hex | \"str\"", "Target value for the property."],
          ["@ <ease>", "easing (default: in_out)", "Optional easing curve name."],
        ],
        code: `at +0.0..+0.8  dot.r: 40 -> 96 @ spring
at +0.0..+0.4  badge_a>lbl.value: "READY" @ step`,
      },
      {
        id: "travel",
        name: "travel",
        kind: "kw",
        sig: "travel <node> along <line|path> during <S>..<E> [@ <ease>]",
        summary: "Moves a node along a `line` or cubic `path` geometry.",
        desc: "Samples the target segment or Bezier curve from `u=0` to `u=1` over `<S>..<E>`.",
        code: `travel pkt along wire during +0.0..+1.0 @ out_cubic`,
      },
      {
        id: "bind",
        name: "bind",
        kind: "kw",
        sig: "bind <table> tick <A>..<B> during <S>..<E> [@ <ease>]",
        summary: "Drives a CSV signal table's active row index over time.",
        desc: "Use `@ step` for crisp integer row transitions when animating registers, bitmasks, or discrete states.",
        code: `bind trace tick 0..7 during +0.0..+2.8 @ step`,
      },
      {
        id: "cue",
        name: "cue",
        kind: "kw",
        sig: "cue \"<label>\"",
        summary: "Places a named marker on the timeline scrubber and CLI chapter list.",
        desc: "Exportable via `anim-cli cues --chapters` or `Export -> Cues JSON` for YouTube timestamps.",
        code: `cue "soma_accumulation"`,
      },
      {
        id: "pause",
        name: "pause",
        kind: "kw",
        sig: "pause <secs>",
        summary: "Advances the current `seq:` cursor by `<secs>` seconds.",
        desc: "Creates breathing room between animation phases without adding dummy tracks.",
        code: `pause 0.5`,
      },
      {
        id: "easings",
        name: "easings",
        kind: "ease",
        sig: "@ linear | in_out | out_cubic | in_cubic | spring | step",
        summary: "All built-in interpolation curves for `at`, `travel`, and `bind`.",
        desc: "Attach any easing curve after `@` on a timeline statement. Default is `in_out`.",
        params: [
          ["linear", "u", "Constant speed from 0 to 1."],
          ["in_out", "aliases: inout, ease", "Smooth acceleration and deceleration (default)."],
          ["out_cubic", "alias: out", "Fast start, gentle settle."],
          ["in_cubic", "alias: in", "Slow start, sharp finish."],
          ["spring", "alias: bounce", "Damped elastic overshoot."],
          ["step", "alias: hold", "Jumps cleanly at u >= 1.0 (ideal for integers and strings)."],
        ],
      },
    ],
  },
  {
    id: "expr",
    name: "expr",
    summary: "Expression bindings, math/bitwise builtins, CSV tables, and formats.",
    description:
      "Bind numeric expressions with `\"bind_<prop>\": \"...\"` or format live text with `\"expr\": \"...{val:fmt}...\"`. Variables `t` (seconds) and `tick` (active row) are always in scope alongside CSV column names.",
    items: [
      {
        id: "templates",
        name: "bindings",
        kind: "guide",
        sig: "\"bind_<prop>\": \"<expr>\"  |  \"expr\": \"...{<expr>:<fmt>}...\"",
        summary: "Attach deterministic math expressions to properties or text templates.",
        desc: "Row 0 of each CSV table seeds automatically at `t = 0`. Format specifiers follow Rust/Python-style conventions.",
        params: [
          ["t", "f64", "Current scene time in seconds."],
          ["tick", "f64", "Current row index of bound CSV table."],
          ["d / +d", "int format", "Decimal integer (with optional sign)."],
          [".0f / .1f / .2f", "float format", "Fixed decimal precision."],
          ["x / 02x / 08x / #04x / X", "hex format", "Lower/uppercase hexadecimal (zero-padded)."],
          ["b / 04b / 08b", "binary format", "Zero-padded binary bits."],
        ],
        code: `"earth":
  "kind": "circle"
  "r": 18
  "bind_x": "cos(t * 0.9) * 200"
  "bind_y": "sin(t * 0.9) * 200"

"hud":
  "kind": "text"
  "expr": "t={t:.2f}s  mask=0x{mask:08x}  bits={mask:08b}"`,
      },
      {
        id: "clamp",
        name: "clamp",
        kind: "fn",
        sig: "fn clamp(x, lo, hi) -> f64",
        summary: "Clamps `x` to the inclusive range `[lo, hi]`.",
        desc: "Useful for keeping bound radii, coordinates, or opacity safely inside bounds.",
        code: `"bind_r": "clamp(soma * 0.8, 20, 120)"`,
      },
      {
        id: "minmax",
        name: "min / max / abs",
        kind: "fn",
        sig: "fn min(a, b) | max(a, b) | abs(x) -> f64",
        summary: "Basic magnitude and comparison helpers.",
        desc: "Also paired with `floor(x)` and `round(x)` for integer stepping.",
        params: [
          ["min(a, b)", "f64", "Returns smaller of a and b."],
          ["max(a, b)", "f64", "Returns larger of a and b."],
          ["abs(x)", "f64", "Absolute value of x."],
          ["floor(x) / round(x)", "f64", "Round down or to nearest integer."],
        ],
      },
      {
        id: "trig",
        name: "sin / cos",
        kind: "fn",
        sig: "fn sin(rad) -> f64  |  fn cos(rad) -> f64",
        summary: "Trigonometric sine and cosine in radians.",
        desc: "Ideal for circular orbits, wave motion, and harmonic oscillations driven by `t`.",
        code: `"bind_x": "960 + cos(t * 1.2) * 240"
"bind_y": "540 + sin(t * 1.2) * 240"`,
      },
      {
        id: "lerp_if",
        name: "lerp / if",
        kind: "fn",
        sig: "fn lerp(a, b, u) -> f64  |  fn if(cond, a, b) -> f64",
        summary: "Linear interpolation and conditional branching.",
        desc: "`if(cond, a, b)` returns `a` when `|cond| >= 1e-6`, otherwise `b`.",
        code: `"bind_r": "if(soma > 64, 96, 48)"`,
      },
      {
        id: "bitwise",
        name: "bitwise",
        kind: "fn",
        sig: "shl | shr | and | or | xor | bit | popcount",
        summary: "64-bit integer shift, mask, bit extraction, and popcount helpers.",
        desc: "Built for low-level integer math, SWAR lanes, and bitfield visualizations.",
        params: [
          ["shl(x, n) / shr(x, n)", "i64", "64-bit logical shift (n masked by & 63)."],
          ["and(a, b) / or(a, b) / xor(a, b)", "i64", "Bitwise integer operations."],
          ["bit(x, n)", "0 | 1", "Extract single bit `(x >> (n & 63)) & 1`."],
          ["popcount(x)", "0..64", "Count set bits in 64-bit integer."],
        ],
        code: `"expr": "b3={bit(mask, 3):d}  ones={popcount(mask):d}"`,
      },
      {
        id: "csv",
        name: "csv",
        kind: "guide",
        sig: "\"body\": \"\"\"csv\\ncol1,col2,...\\n\"\"\"",
        summary: "Deterministic CSV signal tables parsed with decimal and `0x` hex support.",
        desc: "Place CSV tables inside a `data` node. Bind their row index with `bind <table> tick A..B during S..E @ step`.",
        code: `"trace":
  "kind": "data"
  "body": """csv
step,soma,mask
0,0,0x00000000
1,42,0x0f0f0f0f
2,96,0xffffffff
"""`,
      },
    ],
  },
  {
    id: "syntax",
    name: "syntax",
    summary: "SFGN v1.0 structure, portals, and reusable libraries.",
    description:
      "SFGN defines deterministic document structure and composition while delegating domain logic to opaque multiline blocks (`\"\"\"anim`, `\"\"\"csv`, `\"\"\"expr`).",
    items: [
      {
        id: "portals",
        name: "portals",
        kind: "guide",
        sig: "> <\"lib/file.sfgn\">\"component\"",
        summary: "Import reusable components from built-in or local `.sfgn` files.",
        desc: "Each imported instance mounts under canonical `<parent>><child>` paths so multiple instances never collide. Both local libraries and local projects resolve automatically.",
        code: `"badge_a":
  "kind": "group"
  "at": [640, 360]
  > <"lib/ui.sfgn">"pill_badge"

# Animate imported child directly
# at +0.0..+0.4  badge_a>lbl.value: "READY" @ step`,
      },
      {
        id: "builtins",
        name: "libraries",
        kind: "guide",
        sig: "lib/{ui, math, bits, charts}.sfgn",
        summary: "Four built-in reusable component libraries included in the workspace.",
        desc: "Open the **Libraries** menu to inspect, preview, copy portal snippets, or fork any library into your local folder.",
        params: [
          ["lib/ui.sfgn", "3 components", "pill_badge, meter_ring, callout_card."],
          ["lib/math.sfgn", "5 components", "axis_xy, vector_arrow, value_chip, formula_card, threshold_meter."],
          ["lib/bits.sfgn", "5 components", "bit_cell, nibble_box, byte_strip_4, mask_gate, byte_field."],
          ["lib/charts.sfgn", "4 components", "bar_slot, kpi_tile, spark_frame, compare_split."],
        ],
      },
      {
        id: "errors",
        name: "error_codes",
        kind: "err",
        sig: "Diagnostic prefixes: E*** | S001 | P001-P003 | C*** | T001 | A*** | W001",
        summary: "Structured error codes reported with exact 1-based line and column.",
        desc: "Click any diagnostic line below the editor to jump directly to the error.",
        params: [
          ["E***", "SFGN parser", "Topology/syntax errors (e.g. E002 missing root, E016 duplicate name)."],
          ["S001", "IR decode", "Unknown Core IR node kind."],
          ["P001–P003", "Portal loader", "Missing file, circular portal reference, or missing subpath."],
          ["C001–C013", "Adapter / bind", "Unknown block tag or invalid track/table target."],
          ["T001", "CSV adapter", "Invalid header or column count mismatch."],
          ["A000–A005", "Anim adapter", "Invalid cue, pause, at, travel, or bind statement."],
          ["W001", "WASM bridge", "Non-UTF-8 input passed to compile()."],
        ],
      },
    ],
  },
  {
    id: "http",
    name: "http",
    summary: "`anim-server` local bridge REST endpoints and `DrawCmd` wire tags.",
    description:
      "Default bind: `127.0.0.1:8080`. All `/api/*` endpoints send `Cache-Control: no-store`. Stale generation requests abort immediately with `409 Conflict {\"stale\":true}`.",
    items: [
      {
        id: "scenes_libs",
        name: "GET /api/scenes & /api/libs",
        kind: "route",
        sig: "GET /api/scenes   |   GET /api/libs",
        summary: "List sorted `.sfgn` files inside `scenes/` and `lib/`.",
        desc: "Returns a JSON array of filenames used to populate the **Projects** and **Libraries** pages.",
        code: `curl -s http://127.0.0.1:8080/api/scenes
curl -s http://127.0.0.1:8080/api/libs`,
      },
      {
        id: "sources",
        name: "POST / DELETE /api/sources",
        kind: "route",
        sig: "POST /api/sources?path=<rel>  |  DELETE /api/sources?path=<rel>",
        summary: "Sync browser-local libraries and projects to `anim-server` for portal resolution.",
        desc: "Enables local projects and local libraries to import each other identically with or without WASM built. Call `POST /api/sources/clear` to reset.",
        code: `curl -s -X POST --data-binary @my_lib.sfgn \\
  "http://127.0.0.1:8080/api/sources?path=lib/my_lib.sfgn"`,
      },
      {
        id: "compile",
        name: "POST /api/compile",
        kind: "route",
        sig: "POST /api/compile  (raw SFGN body, max 2 MiB)",
        summary: "Compiles a scene atomically and returns `{ ok, gen, meta }`.",
        desc: "Bumps `compile_seq` lock-free before parsing so any in-flight `/api/frames` batch aborts mid-loop on its next frame.",
        code: `curl -s -X POST --data-binary @scenes/01_hello_shapes.sfgn \\
  http://127.0.0.1:8080/api/compile`,
      },
      {
        id: "frames",
        name: "GET /api/frame & /api/frames",
        kind: "route",
        sig: "GET /api/frame?t=S&gen=G  |  GET /api/frames?start=N&count=M&fps=F&gen=G",
        summary: "Evaluates a single frame or chunked batch (`count` clamped `1..240`).",
        desc: "Returns `409 Conflict {\"stale\":true}` immediately if `gen` does not match the active compiled scene.",
        code: `curl -s "http://127.0.0.1:8080/api/frames?start=0&count=60&fps=60&gen=1"`,
      },
      {
        id: "intel_api",
        name: "POST /api/intel/*",
        kind: "route",
        sig: "POST /api/intel/{complete,hover,definition,symbols}?line=L&col=C",
        summary: "Fallback code-intelligence endpoints used by `intel-worker.js` when WASM isn't built.",
        desc: "Shares the exact same `anim-core::intel` engine and `local_sources` resolver as `POST /api/compile`.",
      },
      {
        id: "drawcmd",
        name: "DrawCmd",
        kind: "struct",
        sig: "FrameData { time, width, height, bg, cmds: DrawCmd[] }",
        summary: "Renderer-agnostic draw command wire schema emitted by `anim-core`.",
        desc: "Consumed identically by Canvas 2D, WebGPU SDF, and headless CLI dumps.",
        params: [
          ["push / pop", "transform", "tx, ty, sx, sy, rot (deg), a (alpha)."],
          ["circle", "shape", "x, y, r, fill, stroke, draw."],
          ["rect", "shape", "x, y, w, h, rad, center, fill, stroke."],
          ["line", "shape", "x1, y1, x2, y2, draw, stroke."],
          ["cubic", "shape", "x0, y0, cx1, cy1, cx2, cy2, x1, y1, draw, stroke."],
          ["arc", "shape", "x, y, r, start, sweep, stroke."],
          ["text", "shape", "x, y, size, mono, bold, align, color, text."],
        ],
      },
    ],
  },
  {
    id: "wasm",
    name: "wasm",
    summary: "Zero-import `anim-wasm` C ABI exports and `anim-cli` commands.",
    description:
      "Compile `web/pkg/anim_wasm.wasm` with `./scripts/build-wasm.sh`. Always re-read `exports.memory.buffer` after calling `alloc()` because linear memory growth detaches old `Uint8Array` views.",
    items: [
      {
        id: "exports",
        name: "C ABI Exports",
        kind: "abi",
        sig: "anim_wasm.wasm (zero host imports)",
        summary: "Complete list of exported functions for engine and code intelligence.",
        desc: "`backend.js` uses the compiler/render exports synchronously; `intel-worker.js` runs `complete`, `hover`, `definition`, and `symbols` off the main thread.",
        params: [
          ["alloc(len) -> ptr", "memory", "Reserve scratch bytes in WASM linear memory."],
          ["dealloc(ptr, len)", "memory", "Free buffer returned by alloc()."],
          ["register_source(pp, pl, sp, sl)", "portals", "Register external portal source bytes."],
          ["clear_sources()", "portals", "Clear registered portal sources."],
          ["compile(ptr, len) -> 0|1", "engine", "Compile SFGN; read JSON via result_ptr/len."],
          ["render_frame(time_sec) -> 0|1", "engine", "Evaluate FrameData JSON at time_sec."],
          ["cues_json() -> 0|1", "engine", "Encode active scene cues as JSON array."],
          ["complete(p, l, line, col) -> 0|1", "intel", "Autocomplete items JSON array (1-based)."],
          ["hover(p, l, line, col) -> 0|1", "intel", "Hover doc JSON object."],
          ["definition(p, l, line, col) -> 0|1", "intel", "Go-to-definition target JSON."],
          ["symbols(ptr, len) -> 0|1", "intel", "Outline symbols JSON array."],
          ["result_ptr() / result_len()", "output", "Slice into latest UTF-8 JSON output."],
        ],
      },
      {
        id: "cli",
        name: "anim-cli",
        kind: "cmd",
        sig: "anim-cli <check | cues | mermaid | dump> <file.sfgn>",
        summary: "Headless validation, chapter export, Mermaid graphs, and frame dumps.",
        desc: "Runs with no browser required. Pair `Frames ZIP` with `./scripts/export-mp4.sh` to encode H.264 MP4 via ffmpeg.",
        code: `cargo run --release -p anim-cli -- check scenes/03_chinna64_core.sfgn
cargo run --release -p anim-cli -- cues scenes/03_chinna64_core.sfgn --chapters
cargo run --release -p anim-cli -- mermaid scenes/06_portal_demo.sfgn
cargo run --release -p anim-cli -- dump scenes/01_hello_shapes.sfgn --fps 60 --out frames.ndjson`,
      },
    ],
  },
];

// Backwards-compatible alias if anything imports DOC_SECTIONS.
export const DOC_SECTIONS = DOC_MODULES;
