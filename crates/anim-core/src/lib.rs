//! Domain-agnostic, deterministic SFGN-driven 2D vector animation engine.
//!
//! Architecture:
//! - `sfgn-core` owns graph structure, containment (`>`), links (`>>`), and portals.
//! - [`ir`] & [`engine`] define pure domain-agnostic primitives, tracks, and `eval(t)`.
//! - [`adapter`] defines the pluggable [`FormatAdapter`] boundary.
//! - [`adapters`] provides independent built-in adapters (`csv`, `anim`, `expr`) that lower
//!   opaque SFGN blocks into pure Core IR without coupling the engine to any domain syntax.

pub mod adapter;
pub mod adapters;
pub mod commands;
pub mod easing;
pub mod engine;
pub mod intel;
pub mod ir;
pub mod schema;

pub use adapter::{AdapterCtx, AdapterRegistry, FormatAdapter, NodeInfo, NodePropInfo, OpaqueBlock};
pub use adapters::{AnimAdapter, CsvAdapter, ExprAdapter, default_registry};
pub use commands::{
    Color, Cue, DiagError, DrawCmd, FrameData, SceneMeta, Stroke, TextAlign, Vec2, cues_to_json,
    errors_to_json,
};
pub use easing::Ease;
pub use engine::{CompiledScene, PortalLoader, compile_with, compile_with_loader};
pub use ir::{
    CorePatch, DynamicProp, DynamicText, NodeKind, NodeSpec, PropTrack, PropVal, SignalDrive,
    SignalTable, SignalVal, TravelTrack, parse_num_literal,
};

/// Convenience entry point compiling an SFGN scene using [`default_registry`].
pub fn compile_sfgn(source: &str) -> Result<CompiledScene, Vec<DiagError>> {
    compile_with(source, &default_registry())
}
