//! Single source of truth for SFGN Animator primitive, parameter, easing, and builtin metadata.
//!
//! Used by [`crate::intel`] for context-aware autocomplete and hover docs so editor help
//! stays aligned with `engine::decode` and `engine::eval`.

/// Metadata describing one SFGN node property.
#[derive(Debug, Clone, Copy)]
pub struct ParamDoc {
    pub name: &'static str,
    pub aliases: &'static str,
    pub ty: &'static str,
    pub default_val: &'static str,
    pub anim_props: &'static str,
    pub summary: &'static str,
}

/// Metadata describing one Core IR primitive kind.
#[derive(Debug, Clone, Copy)]
pub struct PrimitiveDoc {
    pub name: &'static str,
    pub aliases: &'static str,
    pub summary: &'static str,
    pub params: &'static [ParamDoc],
}

/// Metadata describing an easing curve or expression builtin.
#[derive(Debug, Clone, Copy)]
pub struct ItemDoc {
    pub name: &'static str,
    pub signature: &'static str,
    pub summary: &'static str,
}

pub const COMMON_PARAMS: &[ParamDoc] = &[
    ParamDoc {
        name: "at",
        aliases: "",
        ty: "[x, y]",
        default_val: "[0, 0]",
        anim_props: "at, x, y",
        summary: "Position in world px (or local to parent group). Unused by line/path geometry.",
    },
    ParamDoc {
        name: "scale",
        aliases: "",
        ty: "f32 | [sx, sy]",
        default_val: "[1, 1]",
        anim_props: "scale, sx, sy",
        summary: "Uniform scale multiplier or [sx, sy] pair.",
    },
    ParamDoc {
        name: "rotate",
        aliases: "rot",
        ty: "f32 (deg)",
        default_val: "0",
        anim_props: "rotate, rot",
        summary: "Clockwise rotation in degrees around `at`.",
    },
    ParamDoc {
        name: "alpha",
        aliases: "",
        ty: "0.0..1.0",
        default_val: "1.0",
        anim_props: "alpha",
        summary: "Opacity; multiplies down nested groups. Values <= 0.001 are skipped.",
    },
    ParamDoc {
        name: "visible",
        aliases: "",
        ty: "bool",
        default_val: "true",
        anim_props: "visible (> 0.5)",
        summary: "Hides this node and all descendants when false.",
    },
];

const SCENE_PARAMS: &[ParamDoc] = &[
    ParamDoc { name: "kind", aliases: "", ty: "string", default_val: "\"scene\"", anim_props: "", summary: "Root node kind." },
    ParamDoc { name: "title", aliases: "", ty: "string", default_val: "\"Untitled Scene\"", anim_props: "", summary: "Display title in metadata and CLI output." },
    ParamDoc { name: "size", aliases: "", ty: "[w, h]", default_val: "[1920, 1080]", anim_props: "", summary: "Logical canvas size in px (min 64 per axis)." },
    ParamDoc { name: "fps", aliases: "", ty: "f32", default_val: "60", anim_props: "", summary: "Frame rate clamped to 1..240." },
    ParamDoc { name: "bg", aliases: "", ty: "hex color", default_val: "\"#0f172a\"", anim_props: "", summary: "Canvas background (#rgb, #rrggbb, #rrggbbaa, or none)." },
    ParamDoc { name: "duration", aliases: "", ty: "f32 (sec)", default_val: "auto", anim_props: "", summary: "Explicit length >= 0.1s; defaults to (max_end + 0.5).max(1.0)." },
];

const GROUP_PARAMS: &[ParamDoc] = &[];

const CIRCLE_PARAMS: &[ParamDoc] = &[
    ParamDoc { name: "r", aliases: "", ty: "f32 (px)", default_val: "40", anim_props: "r", summary: "Circle radius (clamped >= 0 on emit)." },
    ParamDoc { name: "fill", aliases: "", ty: "hex color", default_val: "none", anim_props: "fill", summary: "Interior fill color." },
    ParamDoc { name: "stroke", aliases: "", ty: "hex color", default_val: "none", anim_props: "stroke", summary: "Outline ring color." },
    ParamDoc { name: "width", aliases: "", ty: "f32 (px)", default_val: "2", anim_props: "width", summary: "Stroke ring thickness." },
    ParamDoc { name: "dash", aliases: "dashed", ty: "bool", default_val: "false", anim_props: "", summary: "Render stroke ring dashed." },
    ParamDoc { name: "draw", aliases: "", ty: "0.0..1.0", default_val: "1.0", anim_props: "draw", summary: "Fraction of stroke ring revealed (starts at -90 deg)." },
];

const RECT_PARAMS: &[ParamDoc] = &[
    ParamDoc { name: "size", aliases: "", ty: "[w, h]", default_val: "[100, 60]", anim_props: "size, w, h", summary: "Rectangle width and height in px." },
    ParamDoc { name: "radius", aliases: "", ty: "f32 (px)", default_val: "0", anim_props: "radius", summary: "Corner radius in px." },
    ParamDoc { name: "anchor", aliases: "", ty: "string", default_val: "\"center\"", anim_props: "", summary: "\"center\" or \"tl\" / \"top_left\" / \"corner\"." },
    ParamDoc { name: "fill", aliases: "", ty: "hex color", default_val: "none", anim_props: "fill", summary: "Interior fill color." },
    ParamDoc { name: "stroke", aliases: "", ty: "hex color", default_val: "none", anim_props: "stroke", summary: "Outline color." },
    ParamDoc { name: "width", aliases: "", ty: "f32 (px)", default_val: "2", anim_props: "width", summary: "Outline thickness." },
    ParamDoc { name: "dash", aliases: "dashed", ty: "bool", default_val: "false", anim_props: "", summary: "Render outline dashed." },
];

const LINE_PARAMS: &[ParamDoc] = &[
    ParamDoc { name: "from", aliases: "", ty: "[x, y]", default_val: "[0, 0]", anim_props: "from", summary: "Start endpoint." },
    ParamDoc { name: "to", aliases: "", ty: "[x, y]", default_val: "[100, 0]", anim_props: "to", summary: "End endpoint." },
    ParamDoc { name: "stroke", aliases: "", ty: "hex color", default_val: "none", anim_props: "stroke", summary: "Required to emit a draw command." },
    ParamDoc { name: "width", aliases: "", ty: "f32 (px)", default_val: "2", anim_props: "width", summary: "Line width in px." },
    ParamDoc { name: "dash", aliases: "dashed", ty: "bool", default_val: "false", anim_props: "", summary: "Dashed segment." },
    ParamDoc { name: "draw", aliases: "", ty: "0.0..1.0", default_val: "1.0", anim_props: "draw", summary: "Progressive reveal from `from` to `to`." },
];

const PATH_PARAMS: &[ParamDoc] = &[
    ParamDoc { name: "from", aliases: "", ty: "[x, y]", default_val: "[0, 0]", anim_props: "from", summary: "Start point p0." },
    ParamDoc { name: "c1", aliases: "", ty: "[x, y]", default_val: "from", anim_props: "", summary: "First cubic Bezier control point." },
    ParamDoc { name: "c2", aliases: "", ty: "[x, y]", default_val: "to", anim_props: "", summary: "Second cubic Bezier control point." },
    ParamDoc { name: "to", aliases: "", ty: "[x, y]", default_val: "[100, 0]", anim_props: "to", summary: "End point p1." },
    ParamDoc { name: "stroke", aliases: "", ty: "hex color", default_val: "none", anim_props: "stroke", summary: "Required to emit a draw command." },
    ParamDoc { name: "width", aliases: "", ty: "f32 (px)", default_val: "2", anim_props: "width", summary: "Stroke width in px." },
    ParamDoc { name: "dash", aliases: "dashed", ty: "bool", default_val: "false", anim_props: "", summary: "Dashed stroke." },
    ParamDoc { name: "draw", aliases: "", ty: "0.0..1.0", default_val: "1.0", anim_props: "draw", summary: "Progressive reveal along curve u=0..draw." },
];

const ARC_PARAMS: &[ParamDoc] = &[
    ParamDoc { name: "r", aliases: "", ty: "f32 (px)", default_val: "40", anim_props: "r", summary: "Arc radius in px." },
    ParamDoc { name: "start", aliases: "", ty: "f32 (deg)", default_val: "-90", anim_props: "start", summary: "Start angle in degrees (-90 = top)." },
    ParamDoc { name: "sweep", aliases: "", ty: "f32 (deg)", default_val: "90", anim_props: "sweep", summary: "Signed sweep span in degrees (360 = full ring)." },
    ParamDoc { name: "stroke", aliases: "", ty: "hex color", default_val: "none", anim_props: "stroke", summary: "Required to emit a draw command." },
    ParamDoc { name: "width", aliases: "", ty: "f32 (px)", default_val: "2", anim_props: "width", summary: "Arc stroke width in px." },
    ParamDoc { name: "dash", aliases: "dashed", ty: "bool", default_val: "false", anim_props: "", summary: "Dashed arc (Canvas 2D)." },
];

const TEXT_PARAMS: &[ParamDoc] = &[
    ParamDoc { name: "value", aliases: "text", ty: "string", default_val: "\"\"", anim_props: "value, text", summary: "Static text, or live template if containing {...}." },
    ParamDoc { name: "expr", aliases: "", ty: "string", default_val: "none", anim_props: "", summary: "Dynamic template evaluated every frame by ExprAdapter." },
    ParamDoc { name: "font", aliases: "", ty: "string", default_val: "\"sans 28\"", anim_props: "font_size", summary: "Tokens: mono|sans, bold, px size (min 6)." },
    ParamDoc { name: "fill", aliases: "", ty: "hex color", default_val: "\"#f8fafc\"", anim_props: "fill", summary: "Text color." },
    ParamDoc { name: "align", aliases: "", ty: "string", default_val: "\"center\"", anim_props: "", summary: "left/start, center/middle, or right/end." },
];

const DATA_PARAMS: &[ParamDoc] = &[
    ParamDoc { name: "body", aliases: "", ty: "\"\"\"<tag>", default_val: "", anim_props: "", summary: "Opaque multiline block (csv, anim, expr, or custom adapter tag)." },
];

pub const PRIMITIVES: &[PrimitiveDoc] = &[
    PrimitiveDoc { name: "scene", aliases: "", summary: "Root canvas configuration & top-level container (>:).", params: SCENE_PARAMS },
    PrimitiveDoc { name: "group", aliases: "", summary: "Local transform, rotation, scale, and alpha container.", params: GROUP_PARAMS },
    PrimitiveDoc { name: "circle", aliases: "", summary: "Filled and/or stroked circle with optional partial draw.", params: CIRCLE_PARAMS },
    PrimitiveDoc { name: "rect", aliases: "box", summary: "Rounded rectangle (center or top-left anchored).", params: RECT_PARAMS },
    PrimitiveDoc { name: "line", aliases: "", summary: "Straight stroked segment; valid `travel` path.", params: LINE_PARAMS },
    PrimitiveDoc { name: "path", aliases: "bezier, cubic", summary: "Cubic Bezier stroked curve; valid `travel` path.", params: PATH_PARAMS },
    PrimitiveDoc { name: "arc", aliases: "", summary: "Circular stroked arc in degrees.", params: ARC_PARAMS },
    PrimitiveDoc { name: "text", aliases: "label", summary: "Static or {expr:fmt} formatted text.", params: TEXT_PARAMS },
    PrimitiveDoc { name: "data", aliases: "trace, timeline", summary: "Non-visual host for csv/anim/expr blocks.", params: DATA_PARAMS },
];

pub const BLOCK_TAGS: &[ItemDoc] = &[
    ItemDoc { name: "anim", signature: "\"\"\"anim", summary: "Timeline DSL: seq, par, cue, pause, at, travel, bind." },
    ItemDoc { name: "csv", signature: "\"\"\"csv", summary: "Phase-0 tabular signal trace bound via `bind <table> tick A..B`." },
    ItemDoc { name: "expr", signature: "\"\"\"expr", summary: "Dynamic template or bind_<prop> numeric expression." },
];

pub const ANIM_STATEMENTS: &[ItemDoc] = &[
    ItemDoc { name: "seq:", signature: "seq:", summary: "Sequential block; each child advances the cursor." },
    ItemDoc { name: "par:", signature: "par:", summary: "Parallel block; all direct children start together." },
    ItemDoc { name: "cue", signature: "cue \"label\"", summary: "Named timeline marker at the current cursor." },
    ItemDoc { name: "pause", signature: "pause <secs>", summary: "Advance cursor by <secs> in a seq: block." },
    ItemDoc { name: "at", signature: "at S..E  node.prop: from -> to @ ease", summary: "Interpolated property keyframe track." },
    ItemDoc { name: "travel", signature: "travel node along path during S..E @ ease", summary: "Move node along a `line` or cubic `path`." },
    ItemDoc { name: "bind", signature: "bind table tick A..B during S..E @ ease", summary: "Drive CSV signal table row index across time." },
];

pub const EASINGS: &[ItemDoc] = &[
    ItemDoc { name: "linear", signature: "@ linear", summary: "Constant rate." },
    ItemDoc { name: "in_out", signature: "@ in_out (default)", summary: "Cubic ease-in-out. Aliases: inout, ease." },
    ItemDoc { name: "out_cubic", signature: "@ out_cubic", summary: "Fast start, smooth settle. Alias: out." },
    ItemDoc { name: "in_cubic", signature: "@ in_cubic", summary: "Slow start, fast finish. Alias: in." },
    ItemDoc { name: "spring", signature: "@ spring", summary: "Damped overshoot spring. Alias: bounce." },
    ItemDoc { name: "step", signature: "@ step", summary: "Holds start value until end (ideal for integer ticks). Alias: hold." },
];

pub const EXPR_BUILTINS: &[ItemDoc] = &[
    ItemDoc { name: "clamp", signature: "clamp(x, lo, hi)", summary: "Clamp x into [lo, hi]." },
    ItemDoc { name: "min", signature: "min(a, b)", summary: "Minimum of a and b." },
    ItemDoc { name: "max", signature: "max(a, b)", summary: "Maximum of a and b." },
    ItemDoc { name: "abs", signature: "abs(x)", summary: "Absolute value." },
    ItemDoc { name: "floor", signature: "floor(x)", summary: "Floor integer value." },
    ItemDoc { name: "round", signature: "round(x)", summary: "Nearest integer." },
    ItemDoc { name: "sin", signature: "sin(rad)", summary: "Sine (radians)." },
    ItemDoc { name: "cos", signature: "cos(rad)", summary: "Cosine (radians)." },
    ItemDoc { name: "lerp", signature: "lerp(a, b, u)", summary: "Linear interpolation a + (b - a) * u." },
    ItemDoc { name: "if", signature: "if(cond, a, b)", summary: "Returns a if |cond| >= 1e-6 else b." },
    ItemDoc { name: "shl", signature: "shl(x, n)", summary: "Logical 64-bit left shift (n & 63)." },
    ItemDoc { name: "shr", signature: "shr(x, n)", summary: "Logical 64-bit right shift (n & 63)." },
    ItemDoc { name: "and", signature: "and(a, b)", summary: "Bitwise AND (i64)." },
    ItemDoc { name: "or", signature: "or(a, b)", summary: "Bitwise OR (i64)." },
    ItemDoc { name: "xor", signature: "xor(a, b)", summary: "Bitwise XOR (i64)." },
    ItemDoc { name: "bit", signature: "bit(x, n)", summary: "Single bit (x >> (n & 63)) & 1." },
    ItemDoc { name: "popcount", signature: "popcount(x)", summary: "Count set bits in 64-bit integer." },
];

pub const KNOWN_LIB_FILES: &[&str] = &[
    "lib/ui.sfgn",
    "lib/math.sfgn",
    "lib/bits.sfgn",
    "lib/charts.sfgn",
];

/// Finds primitive metadata by primary name or alias (e.g. `"box"` -> `rect`).
pub fn find_primitive(name: &str) -> Option<&'static PrimitiveDoc> {
    let low = name.trim().to_ascii_lowercase();
    PRIMITIVES.iter().find(|p| {
        p.name == low
            || p.aliases
                .split(',')
                .map(str::trim)
                .any(|a| !a.is_empty() && a == low)
    })
}

/// Finds parameter metadata for a given primitive kind, falling back to `COMMON_PARAMS`.
pub fn find_param(kind: Option<&str>, key: &str) -> Option<&'static ParamDoc> {
    let clean = key.trim().strip_prefix("bind_").unwrap_or(key.trim());
    if let Some(k) = kind.and_then(find_primitive) {
        if let Some(p) = k.params.iter().find(|p| matches_param(p, clean)) {
            return Some(p);
        }
    }
    if let Some(p) = COMMON_PARAMS.iter().find(|p| matches_param(p, clean)) {
        return Some(p);
    }
    for prim in PRIMITIVES {
        if let Some(p) = prim.params.iter().find(|p| matches_param(p, clean)) {
            return Some(p);
        }
    }
    None
}

/// Returns all animatable property names for a primitive kind (`at`, `x`, `y`, `r`, ...).
pub fn anim_props_for_kind(kind: Option<&str>) -> Vec<&'static str> {
    let mut out = Vec::new();
    let push_list = |s: &'static str, dst: &mut Vec<&'static str>| {
        for raw in s.split(',') {
            let tok = raw.split('(').next().unwrap_or("").trim();
            if !tok.is_empty() && !dst.contains(&tok) {
                dst.push(tok);
            }
        }
    };
    for p in COMMON_PARAMS {
        if !p.anim_props.is_empty() {
            push_list(p.anim_props, &mut out);
        }
    }
    if let Some(prim) = kind.and_then(find_primitive) {
        for p in prim.params {
            if !p.anim_props.is_empty() {
                push_list(p.anim_props, &mut out);
            }
        }
    } else {
        for prim in PRIMITIVES {
            for p in prim.params {
                if !p.anim_props.is_empty() {
                    push_list(p.anim_props, &mut out);
                }
            }
        }
    }
    out
}

fn matches_param(p: &ParamDoc, key: &str) -> bool {
    p.name == key
        || p.aliases
            .split(',')
            .map(str::trim)
            .any(|a| !a.is_empty() && a == key)
}
