//! Domain-agnostic Core Intermediate Representation (IR) for `anim-core`.
//!
//! Format adapters (`csv`, `anim`, `expr`, or custom domain modules) lower their
//! opaque SFGN blocks into these pure types. The core evaluator never parses any
//! DSL, CSV, or expression syntax during `eval(t)`.

use std::collections::BTreeMap;
use std::sync::Arc;

use crate::commands::{Color, Cue, Vec2};
use crate::easing::Ease;

/// Generic deterministic value carried inside a [`SignalTable`].
#[derive(Debug, Clone, PartialEq)]
pub enum SignalVal {
    Num(f64),
    Str(String),
}

impl SignalVal {
    pub fn as_f64(&self) -> f64 {
        match self {
            Self::Num(n) => *n,
            Self::Str(s) => parse_num_literal(s).unwrap_or(0.0),
        }
    }

    pub fn as_text(&self) -> String {
        match self {
            Self::Str(s) => s.clone(),
            Self::Num(n) => {
                if (n - n.round()).abs() < 1e-6 {
                    format!("{}", n.round() as i64)
                } else {
                    format!("{:.2}", n)
                }
            }
        }
    }
}

/// Named, deterministic row/column signal table (produced by data adapters such as `csv`).
#[derive(Debug, Clone, PartialEq)]
pub struct SignalTable {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<SignalVal>>,
}

impl SignalTable {
    pub fn row_at(&self, index: usize) -> Option<&[SignalVal]> {
        if self.rows.is_empty() {
            return None;
        }
        Some(&self.rows[index.min(self.rows.len() - 1)])
    }
}

/// Generic animatable property value.
#[derive(Debug, Clone, PartialEq)]
pub enum PropVal {
    Num(f32),
    Vec2(f32, f32),
    Color(Color),
    Str(String),
}

/// Pure core scene primitive kind (strictly domain-agnostic).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NodeKind {
    Scene,
    Group,
    Circle,
    Rect,
    Line,
    Path,
    Arc,
    Text,
    /// Non-visual container node (e.g. hosts opaque `"""anim`, `"""csv`, or custom blocks).
    Data,
}

impl NodeKind {
    pub fn parse_primitive(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "scene" => Some(Self::Scene),
            "group" => Some(Self::Group),
            "circle" => Some(Self::Circle),
            "rect" | "box" => Some(Self::Rect),
            "line" => Some(Self::Line),
            "path" | "bezier" | "cubic" => Some(Self::Path),
            "arc" => Some(Self::Arc),
            "text" | "label" => Some(Self::Text),
            "data" | "trace" | "timeline" => Some(Self::Data),
            _ => None,
        }
    }
}

/// Declarative core node specification emitted by structural adapters (e.g. chart generators).
#[derive(Debug, Clone)]
pub struct NodeSpec {
    pub name: String,
    pub parent: String,
    pub kind: NodeKind,
    pub at: Vec2,
    pub size: Vec2,
    pub r: f32,
    pub radius: f32,
    pub anchor_center: bool,
    pub from: Vec2,
    pub to: Vec2,
    pub c1: Option<Vec2>,
    pub c2: Option<Vec2>,
    pub start_deg: f32,
    pub sweep_deg: f32,
    pub draw: f32,
    pub sx: f32,
    pub sy: f32,
    pub rot_deg: f32,
    pub alpha: f32,
    pub visible: bool,
    pub fill: Option<Color>,
    pub stroke: Option<Color>,
    pub width: f32,
    pub dashed: bool,
    pub text: String,
    pub font_size: f32,
    pub mono: bool,
    pub bold: bool,
    pub align: crate::commands::TextAlign,
}

impl NodeSpec {
    pub fn new(name: impl Into<String>, parent: impl Into<String>, kind: NodeKind) -> Self {
        Self {
            name: name.into(),
            parent: parent.into(),
            kind,
            at: Vec2::new(0.0, 0.0),
            size: Vec2::new(100.0, 60.0),
            r: 40.0,
            radius: 0.0,
            anchor_center: true,
            from: Vec2::new(0.0, 0.0),
            to: Vec2::new(100.0, 0.0),
            c1: None,
            c2: None,
            start_deg: -90.0,
            sweep_deg: 90.0,
            draw: 1.0,
            sx: 1.0,
            sy: 1.0,
            rot_deg: 0.0,
            alpha: 1.0,
            visible: true,
            fill: None,
            stroke: None,
            width: 2.0,
            dashed: false,
            text: String::new(),
            font_size: 28.0,
            mono: false,
            bold: false,
            align: crate::commands::TextAlign::Center,
        }
    }
}

/// Interpolated property track on a target node.
#[derive(Debug, Clone)]
pub struct PropTrack {
    pub start: f32,
    pub end: f32,
    pub target: String,
    pub prop: String,
    pub from: Option<PropVal>,
    pub to: PropVal,
    pub ease: Ease,
    pub line: usize,
}

/// Path-following motion track (`target.at` sampled along a `line` or `path` node).
#[derive(Debug, Clone)]
pub struct TravelTrack {
    pub start: f32,
    pub end: f32,
    pub target: String,
    pub path: String,
    pub ease: Ease,
    pub line: usize,
}

/// Drives the active row index of a named [`SignalTable`] across a time range.
#[derive(Debug, Clone)]
pub struct SignalDrive {
    pub start: f32,
    pub end: f32,
    pub table_name: String,
    pub idx_start: f32,
    pub idx_end: f32,
    pub ease: Ease,
    pub line: usize,
}

/// Closure type for adapter-lowered dynamic property evaluators.
pub type PropEvalFn = Arc<dyn Fn(&BTreeMap<String, SignalVal>) -> Option<PropVal> + Send + Sync>;

/// Closure type for adapter-lowered dynamic text formatters.
pub type TextEvalFn = Arc<dyn Fn(&BTreeMap<String, SignalVal>) -> String + Send + Sync>;

/// Compiled dynamic property binding produced by an adapter (e.g. `expr`).
#[derive(Clone)]
pub struct DynamicProp {
    pub target: String,
    pub prop: String,
    pub eval: PropEvalFn,
    pub line: usize,
}

impl std::fmt::Debug for DynamicProp {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DynamicProp")
            .field("target", &self.target)
            .field("prop", &self.prop)
            .field("line", &self.line)
            .finish()
    }
}

/// Compiled dynamic text binding produced by an adapter (e.g. `expr`).
#[derive(Clone)]
pub struct DynamicText {
    pub target: String,
    pub eval: TextEvalFn,
    pub line: usize,
}

impl std::fmt::Debug for DynamicText {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DynamicText")
            .field("target", &self.target)
            .field("line", &self.line)
            .finish()
    }
}

/// Output emitted by any [`crate::adapter::FormatAdapter`] and merged into the core scene.
#[derive(Debug, Clone, Default)]
pub struct CorePatch {
    pub nodes: Vec<NodeSpec>,
    pub tables: Vec<(String, SignalTable)>,
    pub drives: Vec<SignalDrive>,
    pub prop_tracks: Vec<PropTrack>,
    pub travels: Vec<TravelTrack>,
    pub dynamic_props: Vec<DynamicProp>,
    pub dynamic_texts: Vec<DynamicText>,
    pub cues: Vec<Cue>,
    pub duration_hint: f32,
}

impl CorePatch {
    pub fn merge(&mut self, other: Self) {
        self.nodes.extend(other.nodes);
        self.tables.extend(other.tables);
        self.drives.extend(other.drives);
        self.prop_tracks.extend(other.prop_tracks);
        self.travels.extend(other.travels);
        self.dynamic_props.extend(other.dynamic_props);
        self.dynamic_texts.extend(other.dynamic_texts);
        self.cues.extend(other.cues);
        self.duration_hint = self.duration_hint.max(other.duration_hint);
    }
}

/// Shared numeric literal parser supporting decimal, `0x` hex, and `0b` binary integers.
pub fn parse_num_literal(raw: &str) -> Option<f64> {
    let s = raw.trim().replace('_', "");
    if s.is_empty() {
        return None;
    }
    if let Some(neg) = s.strip_prefix('-') {
        return parse_unsigned_literal(neg).map(|v| -v);
    }
    if let Some(pos) = s.strip_prefix('+') {
        return parse_unsigned_literal(pos);
    }
    parse_unsigned_literal(&s)
}

fn parse_unsigned_literal(s: &str) -> Option<f64> {
    if let Some(h) = s.strip_prefix("0x").or_else(|| s.strip_prefix("0X")) {
        u64::from_str_radix(h, 16).ok().map(|v| v as f64)
    } else if let Some(b) = s.strip_prefix("0b").or_else(|| s.strip_prefix("0B")) {
        u64::from_str_radix(b, 2).ok().map(|v| v as f64)
    } else {
        s.parse::<f64>().ok()
    }
}
