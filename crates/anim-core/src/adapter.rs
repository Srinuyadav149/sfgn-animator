//! Pluggable opaque-format adapter contract and registry.
//!
//! Each SFGN multiline block (`"""<tag>`) or node-level expression/attribute is
//! lowered independently by a [`FormatAdapter`] into a pure [`CorePatch`].
//! Adding a new domain format never requires modifying the core engine.

use std::collections::BTreeMap;

use crate::commands::DiagError;
use crate::ir::CorePatch;

/// An opaque SFGN multiline block extracted by the core loader.
#[derive(Debug, Clone)]
pub struct OpaqueBlock<'a> {
    pub node_name: &'a str,
    pub prop_key: &'a str,
    pub tag: &'a str,
    pub raw: &'a str,
    /// 1-based line number of the opening `"""<tag>` line in the `.sfgn` file.
    pub line: usize,
    pub col: usize,
}

/// Read-only view of a single SFGN node's string properties passed to node adapters.
#[derive(Debug, Clone)]
pub struct NodePropInfo {
    pub key: String,
    pub value: String,
    pub line: usize,
    pub col: usize,
}

/// Metadata snapshot of an SFGN node passed to [`FormatAdapter::lower_node`].
#[derive(Debug, Clone)]
pub struct NodeInfo {
    pub name: String,
    pub kind_hint: String,
    pub props: Vec<NodePropInfo>,
}

/// Read-only compilation context visible to adapters.
#[derive(Debug, Clone)]
pub struct AdapterCtx {
    pub width: f32,
    pub height: f32,
    pub fps: f32,
    /// Known node names (including nodes synthesized by earlier-phase adapters).
    pub node_names: Vec<String>,
    /// Known named signal tables produced by phase-0 data adapters.
    pub table_names: Vec<String>,
    /// Optional numeric properties attached to the owning node (e.g. `at`, `bar_w`).
    pub node_scalars: BTreeMap<String, f32>,
}

/// Contract implemented by independent opaque-format compiler modules.
pub trait FormatAdapter: Send + Sync {
    /// Human-readable adapter identifier (e.g. `"csv"`, `"anim"`, `"expr"`).
    fn name(&self) -> &'static str;

    /// Execution phase: `0` for data/node producers, `1` for timelines/bindings.
    fn phase(&self) -> u8 {
        1
    }

    /// Attempts to lower an opaque `"""<tag>` block. Return `None` if unhandled.
    fn lower_block(
        &self,
        _ctx: &AdapterCtx,
        _block: &OpaqueBlock<'_>,
    ) -> Option<Result<CorePatch, Vec<DiagError>>> {
        None
    }

    /// Optional hook for adapters that lower node-level properties (e.g. `expr`, `bind_*`).
    fn lower_node(
        &self,
        _ctx: &AdapterCtx,
        _node: &NodeInfo,
    ) -> Option<Result<CorePatch, Vec<DiagError>>> {
        None
    }
}

/// Ordered collection of registered [`FormatAdapter`] modules.
#[derive(Default)]
pub struct AdapterRegistry {
    adapters: Vec<Box<dyn FormatAdapter>>,
}

impl AdapterRegistry {
    pub fn new() -> Self {
        Self {
            adapters: Vec::new(),
        }
    }

    pub fn register<A: FormatAdapter + 'static>(&mut self, adapter: A) {
        self.adapters.push(Box::new(adapter));
    }

    pub fn with<A: FormatAdapter + 'static>(mut self, adapter: A) -> Self {
        self.register(adapter);
        self
    }

    pub fn lower_block_for_phase(
        &self,
        phase: u8,
        ctx: &AdapterCtx,
        block: &OpaqueBlock<'_>,
    ) -> Option<Result<CorePatch, Vec<DiagError>>> {
        for adapter in &self.adapters {
            if adapter.phase() != phase {
                continue;
            }
            if let Some(res) = adapter.lower_block(ctx, block) {
                return Some(res);
            }
        }
        None
    }

    pub fn run_node_adapters(
        &self,
        phase: u8,
        ctx: &AdapterCtx,
        node: &NodeInfo,
    ) -> (CorePatch, Vec<DiagError>) {
        let mut patch = CorePatch::default();
        let mut errors = Vec::new();
        for adapter in &self.adapters {
            if adapter.phase() != phase {
                continue;
            }
            if let Some(res) = adapter.lower_node(ctx, node) {
                match res {
                    Ok(p) => patch.merge(p),
                    Err(e) => errors.extend(e),
                }
            }
        }
        (patch, errors)
    }

    pub fn phases(&self) -> Vec<u8> {
        let mut ps: Vec<u8> = self.adapters.iter().map(|a| a.phase()).collect();
        ps.sort_unstable();
        ps.dedup();
        ps
    }
}
