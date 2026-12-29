# SFGN & Animation Syntax Reference

Quick reference for authoring `.sfgn` scenes, `"""csv` signal tables, `"""anim` timelines, and `"""expr` / `{template}` expressions.

## 1. SFGN Scene Rules

- Comments start with `#` at column 0 (not `//`).
- Every file has a single root node header `>:`.
- Indentation is strictly consistent (2 spaces recommended).
- Child containment uses `> ["child_a", "child_b"]` on the parent and `"child_a":` blocks below (or nested paths like `"group>child":`).
- **Node names must be unique** inside a single `.sfgn` file (SFGN `E016`), even across sibling groups.

### Minimal Scene Header (`>:`)
```sfgn
>:
  "kind": "scene"
  "title": "My Animation"
  "size": [1920, 1080]
  "fps": 60
  "bg": "#0b1120"
  "duration": 5.0
  > ["stage", "timeline"]
```
If `"duration"` is omitted, it defaults to `(max_track_end + 0.5).max(1.0)`.

## 2. Core Node Primitives (`kind`)

| `kind` | Aliases | Purpose |
| --- | --- | --- |
| `scene` | — | Root canvas container |
| `group` | — | Local transform / alpha scope for children |
| `circle` | — | Filled/stroked circle (supports partial `draw`) |
| `rect` | `box` | Rectangle with optional corner `radius` & `anchor` |
| `line` | — | Straight segment `from` → `to` (supports `draw` & `travel`) |
| `path` | `bezier`, `cubic` | Cubic Bezier `from`, `c1`, `c2`, `to` (supports `draw` & `travel`) |
| `arc` | — | Circular arc with `start` and `sweep` angles in degrees |
| `text` | `label` | Static or expression-driven text |
| `data` | `trace`, `timeline` | Non-visual container for `"""csv`, `"""anim`, or custom blocks |

### Static Properties

| Property | Type / Format | Notes |
| --- | --- | --- |
| `at` | `[x, y]` | Position in scene pixels (or relative to parent `group`) |
| `scale` | `n` or `[sx, sy]` | Scale multiplier (default `1`) |
| `rotate` / `rot` | degrees | Clockwise rotation around `at` |
| `alpha` | `0.0..1.0` | Opacity (multiplies nested groups) |
| `visible` | `true` / `false` | Hide node and descendants when `false` |
| `r` | pixels | Radius for `circle` and `arc` |
| `size` | `[w, h]` | Width & height for `rect` |
| `radius` | pixels | Corner radius for `rect` |
| `anchor` | `"center"` \| `"tl"` | Rect anchor (`top_left` / `corner` also accepted) |
| `from`, `to` | `[x, y]` | Endpoints for `line` / `path` |
| `c1`, `c2` | `[x, y]` | Cubic Bezier control points for `path` |
| `start`, `sweep` | degrees | `arc` start angle (`-90` = top) & sweep angle |
| `draw` | `0.0..1.0` | Progressive stroke reveal (`circle`, `line`, `path`) |
| `fill` | `#rgb` / `#rrggbb` / `#rrggbbaa` / `"none"` | Fill color |
| `stroke` | hex color | Stroke color |
| `width` | pixels | Stroke width |
| `dash` / `dashed` | `true` / `false` | Dashed stroke |
| `value` / `text` | string | Static text (or template if it contains `{...}`) |
| `font` | string | Space-separated tokens: `mono` \| `sans`, `bold`, pixel size (e.g. `"mono bold 34"`) |
| `align` | `"left"` \| `"center"` \| `"right"` | Horizontal text alignment |

### Animatable Single Properties (for `at` tracks & `bind_*`)
`x`, `y`, `at`, `r`, `w`, `h`, `size`, `radius`, `width`, `alpha`, `visible`, `scale`, `sx`, `sy`, `rotate` (`rot`), `draw`, `start`, `sweep`, `font_size`, `fill`, `stroke`, `value` (`text`).

## 3. `"""csv` Signal Tables (Phase 0)

Embed deterministic tabular data inside a `data` node. Comments starting with `#` and blank lines are ignored. Numeric literals support decimals, `0x` hex, `0b` binary, and `_` separators.

```sfgn
"trace":
  "kind": "data"
  "body": """csv
# Optional comment
step,soma,mask,label
0,0,0x00000000,idle
1,42,0x0f0f0f0f,active
2,96,0xffffffff,fired
"""
```
- The table name is the node's canonical name (`trace` here).
- Before any `bind` drive starts, **row 0** is automatically seeded into the signal map so templates never display raw `{var}` placeholders at `t = 0`.
- The built-in signal `t` (current scene time in seconds) and `tick` (current driven row index) are always available.

## 4. `"""anim` Timeline DSL (Phase 1)

Place inside a `data` / `timeline` node. Comments allow `#` or `//`. Indentation controls nesting.

### Blocks & Cursor
- `seq:` — sequential block; each statement advances the cursor to its end time.
- `par:` — parallel block; all direct children start at the same cursor; the block finishes at the latest child's end.
- `pause <dt>` — advance cursor in `seq:` (e.g. `pause 0.5`).
- `cue "<label>"` — record a named marker at the current cursor (used in Studio timeline and `anim-cli cues --chapters`).

### Time Ranges
- Relative to current cursor: `+0.0..+0.8` (optional `s` suffix: `+0.0s..+0.8s`).
- Absolute scene time: `1.5..3.0`.
- Instant jump: `2.0..2.0`.

### Statements
```anim
seq:
  cue "intro"
  # Property track: explicit from -> to, or implicit current value -> to
  at +0.0..+0.8  dot.r: 40 -> 90 @ spring
  at +0.0..+0.6  dot.fill: #38bdf8 -> #34d399 @ in_out
  at +0.2..+0.6  label.alpha: 1.0 @ linear

  par:
    # Follow a line or cubic Bezier path node
    travel packet along wire during +0.0..+1.0 @ out_cubic
    # Drive CSV row index from 0 to 2 across 1.0s (step = discrete integer hold)
    bind trace tick 0..2 during +0.0..+1.0 @ step

  pause 0.4
  cue "outro"
```

### Easing Curves (`@ <ease>`)

| Name | Aliases | Behavior |
| --- | --- | --- |
| `linear` | — | Constant rate |
| `in_out` | `inout`, `ease` | Default cubic ease-in-out |
| `out_cubic` | `out` | Fast start, smooth settle |
| `in_cubic` | `in` | Slow start, fast finish |
| `spring` | `bounce` | Damped overshoot spring |
| `step` | `hold` | Holds start value until `u >= 1.0` (ideal for integer/tick steps) |

## 5. `"""expr`, `expr`, `bind_*`, and Templates (Phase 1)

`ExprAdapter` binds any numeric property (`bind_<prop>`) or text value (`expr`, `"""expr`, or `value`/`text` containing `{...}`) to live signals (`t`, `tick`, CSV columns).

### Examples
```sfgn
# Drive position from scene time t
"earth":
  "kind": "circle"
  "r": 18
  "fill": "#38bdf8"
  "bind_x": "cos(t * 0.9) * 200"
  "bind_y": "sin(t * 0.9) * 200"

# Dynamic formatted text
"hud":
  "kind": "text"
  "at": [960, 960]
  "font": "mono 24"
  "fill": "#94a3b8"
  "expr": "t = {t:.2f}s · soma = {soma:d} · mask = 0x{mask:08x} · bits = {mask:08b}"
```
Escape literal braces with `{{` and `}}`.

### Operators & Builtins
- **Operators**: `+`, `-`, `*`, `/` (safe div-by-zero → `0`), `//` (Euclidean integer div), `%` (Euclidean mod), `==`, `!=`, `<`, `<=`, `>`, `>=`, unary `-`, `+`, `!`.
- **Math**: `clamp(x, lo, hi)`, `min(a, b)`, `max(a, b)`, `abs(x)`, `floor(x)`, `round(x)`, `sin(x)`, `cos(x)`, `lerp(a, b, u)`, `if(cond, a, b)`.
- **Bitwise**: `shl(x, n)`, `shr(x, n)`, `and(a, b)`, `or(a, b)`, `xor(a, b)`, `bit(x, n)`, `popcount(x)`.

### Format Specifiers (`{expr:spec}`)
| Spec | Output |
| --- | --- |
| *(none)* | Integer if exact, else 2 decimals |
| `d` / `+d` | Signed integer (`+d` includes `+`/`-` sign) |
| `.0f` / `.1f` / `.2f` | Fixed decimal places |
| `x` / `02x` / `04x` / `08x` / `0<N>x` | Zero-padded lowercase hex |
| `X` / `02X` | Zero-padded uppercase hex |
| `#04x` | `0x`-prefixed 2-digit hex |
| `b` / `04b` / `08b` / `0<N>b` | Zero-padded binary masked to `N` bits |

## 6. External Portals & Reusable Libraries

Import any node or component group from another `.sfgn` file using SFGN child portals:

```sfgn
"badge_left":
  "kind": "group"
  "at": [640, 360]
  > <"lib/ui.sfgn">"pill_badge"

"timeline":
  "kind": "timeline"
  "body": """anim
seq:
  at +0.0..+0.6  badge_left>lbl.value: "READY" @ step
  at +0.0..+0.6  badge_left>bg.fill: #1e293b -> #065f46 @ in_out
"""
```
- Each imported subtree mounts under `<parent>><child>` (e.g. `badge_left>bg`, `badge_left>lbl`).
- Importing the same library component twice under different parent groups never causes name clashes because portal children are registered by full prefixed path only.
- See [`lib/README.md`](../lib/README.md) for all built-in components (`ui.sfgn`, `math.sfgn`, `bits.sfgn`, `charts.sfgn`).
