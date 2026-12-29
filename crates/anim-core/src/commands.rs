//! Backend-agnostic draw command buffer, metadata, diagnostics, and minimal JSON emitters.

use std::fmt::Write as _;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Color {
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub a: u8,
}

impl Color {
    pub const fn rgba(r: u8, g: u8, b: u8, a: u8) -> Self {
        Self { r, g, b, a }
    }

    /// Parses `#rgb`, `#rrggbb`, `#rrggbbaa`, or `none`/`transparent`.
    pub fn parse_hex(s: &str) -> Option<Self> {
        let s = s.trim();
        if s.eq_ignore_ascii_case("none") || s.eq_ignore_ascii_case("transparent") {
            return Some(Self::rgba(0, 0, 0, 0));
        }
        let hex = s.strip_prefix('#')?;
        match hex.len() {
            3 => {
                let r = u8::from_str_radix(&hex[0..1], 16).ok()? * 17;
                let g = u8::from_str_radix(&hex[1..2], 16).ok()? * 17;
                let b = u8::from_str_radix(&hex[2..3], 16).ok()? * 17;
                Some(Self::rgba(r, g, b, 255))
            }
            6 => {
                let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
                let g = u8::from_str_radix(&hex[2..4], 16).ok()?;
                let b = u8::from_str_radix(&hex[4..6], 16).ok()?;
                Some(Self::rgba(r, g, b, 255))
            }
            8 => {
                let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
                let g = u8::from_str_radix(&hex[2..4], 16).ok()?;
                let b = u8::from_str_radix(&hex[4..6], 16).ok()?;
                let a = u8::from_str_radix(&hex[6..8], 16).ok()?;
                Some(Self::rgba(r, g, b, a))
            }
            _ => None,
        }
    }

    pub fn lerp(self, other: Self, t: f32) -> Self {
        let u = t.clamp(0.0, 1.0);
        let ch = |a: u8, b: u8| ((a as f32) + (b as f32 - a as f32) * u).round().clamp(0.0, 255.0) as u8;
        Self {
            r: ch(self.r, other.r),
            g: ch(self.g, other.g),
            b: ch(self.b, other.b),
            a: ch(self.a, other.a),
        }
    }

    pub fn to_css_rgba(self) -> String {
        if self.a == 255 {
            format!("#{:02x}{:02x}{:02x}", self.r, self.g, self.b)
        } else {
            format!(
                "rgba({},{},{},{:.3})",
                self.r,
                self.g,
                self.b,
                (self.a as f32) / 255.0
            )
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Vec2 {
    pub x: f32,
    pub y: f32,
}

impl Vec2 {
    pub const fn new(x: f32, y: f32) -> Self {
        Self { x, y }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Stroke {
    pub color: Color,
    pub width: f32,
    pub dashed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum TextAlign {
    Left,
    #[default]
    Center,
    Right,
}

impl TextAlign {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Left => "left",
            Self::Center => "center",
            Self::Right => "right",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "left" | "start" => Some(Self::Left),
            "center" | "middle" => Some(Self::Center),
            "right" | "end" => Some(Self::Right),
            _ => None,
        }
    }
}

/// Flat, renderer-agnostic draw command list emitted by `CompiledScene::eval(t)`.
#[derive(Debug, Clone, PartialEq)]
pub enum DrawCmd {
    PushTransform {
        tx: f32,
        ty: f32,
        sx: f32,
        sy: f32,
        rot_deg: f32,
        alpha: f32,
    },
    PopTransform,
    Circle {
        x: f32,
        y: f32,
        r: f32,
        fill: Option<Color>,
        stroke: Option<Stroke>,
        draw: f32,
    },
    Rect {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        radius: f32,
        fill: Option<Color>,
        stroke: Option<Stroke>,
        anchor_center: bool,
    },
    Line {
        x1: f32,
        y1: f32,
        x2: f32,
        y2: f32,
        stroke: Stroke,
        draw: f32,
    },
    CubicPath {
        p0: Vec2,
        c1: Vec2,
        c2: Vec2,
        p1: Vec2,
        stroke: Stroke,
        draw: f32,
    },
    Arc {
        x: f32,
        y: f32,
        r: f32,
        start_deg: f32,
        sweep_deg: f32,
        stroke: Stroke,
    },
    Text {
        x: f32,
        y: f32,
        text: String,
        font_size: f32,
        mono: bool,
        bold: bool,
        color: Color,
        align: TextAlign,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub struct FrameData {
    pub time: f32,
    pub width: f32,
    pub height: f32,
    pub bg: Color,
    pub cmds: Vec<DrawCmd>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Cue {
    pub label: String,
    pub time: f32,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SceneMeta {
    pub title: String,
    pub width: f32,
    pub height: f32,
    pub fps: f32,
    pub duration: f32,
    pub bg: Color,
    pub node_count: usize,
    pub cues: Vec<Cue>,
    pub mermaid: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiagError {
    pub stage: &'static str,
    pub code: String,
    pub line: usize,
    pub col: usize,
    pub message: String,
}

impl DiagError {
    pub fn new(
        stage: &'static str,
        code: impl Into<String>,
        line: usize,
        col: usize,
        message: impl Into<String>,
    ) -> Self {
        Self {
            stage,
            code: code.into(),
            line,
            col,
            message: message.into(),
        }
    }
}

// --- Zero-dependency JSON encoding helpers ---

pub fn push_json_str(out: &mut String, s: &str) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn push_opt_color(out: &mut String, c: Option<Color>) {
    match c {
        Some(col) if col.a > 0 => push_json_str(out, &col.to_css_rgba()),
        _ => out.push_str("null"),
    }
}

fn push_opt_stroke(out: &mut String, s: Option<Stroke>) {
    match s {
        Some(st) if st.color.a > 0 && st.width > 0.0 => {
            let _ = write!(
                out,
                "{{\"color\":\"{}\",\"width\":{:.3},\"dashed\":{}}}",
                st.color.to_css_rgba(),
                st.width,
                st.dashed
            );
        }
        _ => out.push_str("null"),
    }
}

fn push_num(out: &mut String, v: f32) {
    if v.is_finite() {
        let _ = write!(out, "{:.3}", v);
    } else {
        out.push('0');
    }
}

impl FrameData {
    pub fn to_json(&self) -> String {
        let mut out = String::with_capacity(self.cmds.len() * 96 + 128);
        out.push_str("{\"time\":");
        push_num(&mut out, self.time);
        out.push_str(",\"width\":");
        push_num(&mut out, self.width);
        out.push_str(",\"height\":");
        push_num(&mut out, self.height);
        out.push_str(",\"bg\":");
        push_json_str(&mut out, &self.bg.to_css_rgba());
        out.push_str(",\"cmds\":[");
        for (i, cmd) in self.cmds.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            match cmd {
                DrawCmd::PushTransform {
                    tx,
                    ty,
                    sx,
                    sy,
                    rot_deg,
                    alpha,
                } => {
                    let _ = write!(
                        out,
                        "{{\"t\":\"push\",\"tx\":{:.3},\"ty\":{:.3},\"sx\":{:.4},\"sy\":{:.4},\"rot\":{:.3},\"a\":{:.4}}}",
                        tx, ty, sx, sy, rot_deg, alpha
                    );
                }
                DrawCmd::PopTransform => {
                    out.push_str("{\"t\":\"pop\"}");
                }
                DrawCmd::Circle {
                    x,
                    y,
                    r,
                    fill,
                    stroke,
                    draw,
                } => {
                    let _ = write!(
                        out,
                        "{{\"t\":\"circle\",\"x\":{:.3},\"y\":{:.3},\"r\":{:.3},\"fill\":",
                        x, y, r
                    );
                    push_opt_color(&mut out, *fill);
                    out.push_str(",\"stroke\":");
                    push_opt_stroke(&mut out, *stroke);
                    let _ = write!(out, ",\"draw\":{:.4}}}", draw);
                }
                DrawCmd::Rect {
                    x,
                    y,
                    w,
                    h,
                    radius,
                    fill,
                    stroke,
                    anchor_center,
                } => {
                    let _ = write!(
                        out,
                        "{{\"t\":\"rect\",\"x\":{:.3},\"y\":{:.3},\"w\":{:.3},\"h\":{:.3},\"rad\":{:.3},\"center\":{},\"fill\":",
                        x, y, w, h, radius, anchor_center
                    );
                    push_opt_color(&mut out, *fill);
                    out.push_str(",\"stroke\":");
                    push_opt_stroke(&mut out, *stroke);
                    out.push('}');
                }
                DrawCmd::Line {
                    x1,
                    y1,
                    x2,
                    y2,
                    stroke,
                    draw,
                } => {
                    let _ = write!(
                        out,
                        "{{\"t\":\"line\",\"x1\":{:.3},\"y1\":{:.3},\"x2\":{:.3},\"y2\":{:.3},\"draw\":{:.4},\"stroke\":",
                        x1, y1, x2, y2, draw
                    );
                    push_opt_stroke(&mut out, Some(*stroke));
                    out.push('}');
                }
                DrawCmd::CubicPath {
                    p0,
                    c1,
                    c2,
                    p1,
                    stroke,
                    draw,
                } => {
                    let _ = write!(
                        out,
                        "{{\"t\":\"cubic\",\"x0\":{:.3},\"y0\":{:.3},\"cx1\":{:.3},\"cy1\":{:.3},\"cx2\":{:.3},\"cy2\":{:.3},\"x1\":{:.3},\"y1\":{:.3},\"draw\":{:.4},\"stroke\":",
                        p0.x, p0.y, c1.x, c1.y, c2.x, c2.y, p1.x, p1.y, draw
                    );
                    push_opt_stroke(&mut out, Some(*stroke));
                    out.push('}');
                }
                DrawCmd::Arc {
                    x,
                    y,
                    r,
                    start_deg,
                    sweep_deg,
                    stroke,
                } => {
                    let _ = write!(
                        out,
                        "{{\"t\":\"arc\",\"x\":{:.3},\"y\":{:.3},\"r\":{:.3},\"start\":{:.3},\"sweep\":{:.3},\"stroke\":",
                        x, y, r, start_deg, sweep_deg
                    );
                    push_opt_stroke(&mut out, Some(*stroke));
                    out.push('}');
                }
                DrawCmd::Text {
                    x,
                    y,
                    text,
                    font_size,
                    mono,
                    bold,
                    color,
                    align,
                } => {
                    let _ = write!(
                        out,
                        "{{\"t\":\"text\",\"x\":{:.3},\"y\":{:.3},\"size\":{:.2},\"mono\":{},\"bold\":{},\"align\":\"{}\",\"color\":\"{}\",\"text\":",
                        x,
                        y,
                        font_size,
                        mono,
                        bold,
                        align.as_str(),
                        color.to_css_rgba()
                    );
                    push_json_str(&mut out, text);
                    out.push('}');
                }
            }
        }
        out.push_str("]}");
        out
    }
}

impl SceneMeta {
    pub fn to_ok_json(&self) -> String {
        let mut out = String::with_capacity(self.mermaid.len() + 256);
        out.push_str("{\"ok\":true,\"meta\":{\"title\":");
        push_json_str(&mut out, &self.title);
        let _ = write!(
            out,
            ",\"width\":{:.1},\"height\":{:.1},\"fps\":{:.2},\"duration\":{:.4},\"nodeCount\":{},\"bg\":",
            self.width, self.height, self.fps, self.duration, self.node_count
        );
        push_json_str(&mut out, &self.bg.to_css_rgba());
        out.push_str(",\"cues\":[");
        for (i, cue) in self.cues.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str("{\"label\":");
            push_json_str(&mut out, &cue.label);
            let _ = write!(out, ",\"time\":{:.4}}}", cue.time);
        }
        out.push_str("],\"mermaid\":");
        push_json_str(&mut out, &self.mermaid);
        out.push_str("}}");
        out
    }
}

pub fn errors_to_json(errors: &[DiagError]) -> String {
    let mut out = String::from("{\"ok\":false,\"errors\":[");
    for (i, e) in errors.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"stage\":");
        push_json_str(&mut out, e.stage);
        out.push_str(",\"code\":");
        push_json_str(&mut out, &e.code);
        let _ = write!(out, ",\"line\":{},\"col\":{},\"message\":", e.line, e.col);
        push_json_str(&mut out, &e.message);
        out.push('}');
    }
    out.push_str("]}");
    out
}

pub fn cues_to_json(cues: &[Cue]) -> String {
    let mut out = String::from("[");
    for (i, cue) in cues.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"label\":");
        push_json_str(&mut out, &cue.label);
        let _ = write!(out, ",\"time\":{:.4}}}", cue.time);
    }
    out.push(']');
    out
}
