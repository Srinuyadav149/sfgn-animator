//! Pure SFGN scene loader and deterministic Core IR evaluator.
//!
//! IMPORTANT: This module never imports any concrete format adapter (`csv`, `anim`, `expr`,
//! etc.). All opaque multiline blocks (`"""<tag>`) and node-level bindings are lowered
//! through the supplied [`AdapterRegistry`].
//!
//! Module layout:
//! - `mod.rs`    — compilation pipeline (`compile_with_loader`) and shared [`BuildState`].
//! - `decode.rs` — SFGN property decoding, path canonicalization, and node/table lookups.
//! - `portal.rs` — recursive external `<"file.sfgn">"subpath"` expansion (`P001`–`P003`).
//! - `eval.rs`   — stateless `CompiledScene::eval(t)` emitting flat [`DrawCmd`] buffers.

mod decode;
mod eval;
mod portal;

use std::collections::{BTreeMap, HashMap};

use sfgn_core::{Document, MermaidDirection, NodeId, render_mermaid_with_direction};

use crate::adapter::{AdapterCtx, AdapterRegistry, NodeInfo, OpaqueBlock};
use crate::commands::{Color, Cue, DiagError, SceneMeta, TextAlign, Vec2};
use crate::ir::{
    CorePatch, DynamicProp, DynamicText, NodeKind, NodeSpec, PropTrack, SignalDrive, SignalTable,
    TravelTrack,
};

use decode::{
    canonical_lookup_key, get_color_prop, get_f32_prop, get_str_prop, get_vec2_prop, populate_node,
    register_aliases, resolve_node_id, resolve_table_key,
};
use portal::resolve_external_portal;

/// Internal runtime representation of a single Core IR node.
#[derive(Debug, Clone)]
pub(super) struct SceneNode {
    pub(super) kind: NodeKind,
    pub(super) children: Vec<usize>,
    pub(super) at: Vec2,
    pub(super) sx: f32,
    pub(super) sy: f32,
    pub(super) rot_deg: f32,
    pub(super) alpha: f32,
    pub(super) visible: bool,
    pub(super) r: f32,
    pub(super) size: Vec2,
    pub(super) radius: f32,
    pub(super) anchor_center: bool,
    pub(super) from: Vec2,
    pub(super) to: Vec2,
    pub(super) c1: Option<Vec2>,
    pub(super) c2: Option<Vec2>,
    pub(super) start_deg: f32,
    pub(super) sweep_deg: f32,
    pub(super) draw: f32,
    pub(super) fill: Option<Color>,
    pub(super) stroke: Option<Color>,
    pub(super) width: f32,
    pub(super) dashed: bool,
    pub(super) text: String,
    pub(super) font_size: f32,
    pub(super) mono: bool,
    pub(super) bold: bool,
    pub(super) align: TextAlign,
}

impl SceneNode {
    pub(super) fn from_kind(kind: NodeKind) -> Self {
        Self {
            kind,
            children: Vec::new(),
            at: Vec2::new(0.0, 0.0),
            sx: 1.0,
            sy: 1.0,
            rot_deg: 0.0,
            alpha: 1.0,
            visible: true,
            r: 40.0,
            size: Vec2::new(100.0, 60.0),
            radius: 0.0,
            anchor_center: true,
            from: Vec2::new(0.0, 0.0),
            to: Vec2::new(100.0, 0.0),
            c1: None,
            c2: None,
            start_deg: -90.0,
            sweep_deg: 90.0,
            draw: 1.0,
            fill: None,
            stroke: None,
            width: 2.0,
            dashed: false,
            text: String::new(),
            font_size: 28.0,
            mono: false,
            bold: false,
            align: TextAlign::Center,
        }
    }

    pub(super) fn from_spec(spec: &NodeSpec) -> Self {
        Self {
            kind: spec.kind,
            children: Vec::new(),
            at: spec.at,
            sx: spec.sx,
            sy: spec.sy,
            rot_deg: spec.rot_deg,
            alpha: spec.alpha,
            visible: spec.visible,
            r: spec.r,
            size: spec.size,
            radius: spec.radius,
            anchor_center: spec.anchor_center,
            from: spec.from,
            to: spec.to,
            c1: spec.c1,
            c2: spec.c2,
            start_deg: spec.start_deg,
            sweep_deg: spec.sweep_deg,
            draw: spec.draw,
            fill: spec.fill,
            stroke: spec.stroke,
            width: spec.width,
            dashed: spec.dashed,
            text: spec.text.clone(),
            font_size: spec.font_size,
            mono: spec.mono,
            bold: spec.bold,
            align: spec.align,
        }
    }
}

/// Deferred opaque `"""<tag>` block gathered during SFGN parsing and handed to adapters.
pub(super) struct PendingBlock {
    pub(super) node_name: String,
    pub(super) prop_key: String,
    pub(super) tag: String,
    pub(super) raw: String,
    pub(super) line: usize,
    pub(super) col: usize,
    pub(super) node_scalars: BTreeMap<String, f32>,
}

/// Mutable accumulator shared across node loading and recursive portal expansion.
#[derive(Default)]
pub(super) struct BuildState {
    pub(super) nodes: Vec<SceneNode>,
    pub(super) name_to_id: HashMap<String, usize>,
    pub(super) node_names: Vec<String>,
    pub(super) node_infos: Vec<NodeInfo>,
    pub(super) pending_blocks: Vec<PendingBlock>,
    pub(super) errors: Vec<DiagError>,
}

/// Pure compiled scene containing only Core IR primitives and tracks.
///
/// Safe to share across threads (`Arc<CompiledScene>`): [`CompiledScene::eval`] clones
/// base nodes per call and holds zero mutable state between frames.
#[derive(Debug, Clone)]
pub struct CompiledScene {
    pub(super) meta: SceneMeta,
    pub(super) root_id: usize,
    pub(super) nodes: Vec<SceneNode>,
    pub(super) name_to_id: HashMap<String, usize>,
    pub(super) tables: HashMap<String, SignalTable>,
    pub(super) drives: Vec<SignalDrive>,
    pub(super) prop_tracks: Vec<PropTrack>,
    pub(super) travels: Vec<TravelTrack>,
    pub(super) dynamic_props: Vec<DynamicProp>,
    pub(super) dynamic_texts: Vec<DynamicText>,
}

impl CompiledScene {
    /// Returns static scene metadata (dimensions, fps, duration, cues, Mermaid graph).
    pub fn metadata(&self) -> &SceneMeta {
        &self.meta
    }
}

/// Optional loader returning UTF-8 SFGN source text for an external portal path (`<"path.sfgn">`).
pub type PortalLoader<'a> = dyn Fn(&str) -> Option<String> + 'a;

/// Compiles an SFGN document using an explicit [`AdapterRegistry`] (no external portal loader).
pub fn compile_with(source: &str, registry: &AdapterRegistry) -> Result<CompiledScene, Vec<DiagError>> {
    compile_with_loader(source, registry, None)
}

/// Compiles an SFGN document using an explicit [`AdapterRegistry`] and optional external portal loader.
///
/// Compilation runs in four deterministic phases:
/// 1. Parse SFGN nodes into pure Core IR primitives and collect opaque `"""<tag>` blocks.
/// 2. Mirror the `>` containment tree and recursively expand external `<"file.sfgn">` portals.
/// 3. Execute registered [`FormatAdapter`](crate::adapter::FormatAdapter) modules in ascending phase order
///    (phase 0 data/node producers run before phase 1 timelines/expressions).
/// 4. Validate all track, travel, and signal-table target references (`C001`, `C002`, `C010`–`C013`).
pub fn compile_with_loader(
    source: &str,
    registry: &AdapterRegistry,
    loader: Option<&PortalLoader<'_>>,
) -> Result<CompiledScene, Vec<DiagError>> {
    let doc = Document::parse(source).map_err(|diag| {
        vec![DiagError::new(
            "sfgn",
            diag.code.code(),
            diag.loc.line,
            diag.loc.col,
            diag.message,
        )]
    })?;

    let mut build = BuildState::default();
    let mut sfgn_to_scene: HashMap<NodeId, usize> = HashMap::new();

    let mut title = String::from("Untitled Scene");
    let mut width = 1920.0f32;
    let mut height = 1080.0f32;
    let mut fps = 60.0f32;
    let mut bg = Color::rgba(15, 23, 42, 255);
    let mut explicit_duration: Option<f32> = None;

    // Step 1: Load SFGN vertices as pure Core IR nodes + gather opaque blocks & properties.
    for view in doc.nodes() {
        let idx = build.nodes.len();
        let canonical = canonical_lookup_key(&view);
        let kind_str = get_str_prop(&view, "kind").unwrap_or_else(|| {
            if view.is_root() {
                "scene".to_string()
            } else {
                "group".to_string()
            }
        });
        let kind = match NodeKind::parse_primitive(&kind_str) {
            Some(k) => k,
            None => {
                let loc = view.header_loc();
                build.errors.push(DiagError::new(
                    "scene",
                    "S001",
                    loc.line,
                    loc.col,
                    format!("unknown core node kind '{kind_str}'"),
                ));
                NodeKind::Group
            }
        };

        let mut node = SceneNode::from_kind(kind);
        let mut scalars = BTreeMap::new();
        let mut prop_infos = Vec::new();
        populate_node(
            &view,
            &canonical,
            &mut node,
            &mut scalars,
            &mut prop_infos,
            &mut build.pending_blocks,
            &mut build.errors,
        );

        if view.is_root() {
            if let Some(t) = get_str_prop(&view, "title") {
                title = t;
            }
            if let Some(sz) = get_vec2_prop(&view, "size") {
                width = sz.x.max(64.0);
                height = sz.y.max(64.0);
            }
            if let Some(f) = get_f32_prop(&view, "fps") {
                fps = f.clamp(1.0, 240.0);
            }
            if let Some(c) = get_color_prop(&view, "bg") {
                bg = c;
            }
            explicit_duration = get_f32_prop(&view, "duration").map(|d| d.max(0.1));
        }

        register_aliases(&mut build.name_to_id, &canonical, idx);
        build.node_names.push(canonical.clone());
        build.node_infos.push(NodeInfo {
            name: canonical,
            kind_hint: kind_str,
            props: prop_infos,
        });
        sfgn_to_scene.insert(view.id(), idx);
        build.nodes.push(node);
    }

    // Step 2: Mirror SFGN `>` containment tree and resolve external `<"file.sfgn">` portals.
    for view in doc.nodes() {
        let pid = sfgn_to_scene[&view.id()];
        let parent_name = build.node_names[pid].clone();
        for child in view.children() {
            if let Some(&cid) = sfgn_to_scene.get(&child.id()) {
                build.nodes[pid].children.push(cid);
            }
        }
        let mut portal_stack = Vec::new();
        for portal in view.external_portals() {
            if portal.axis != sfgn_core::RelationAxis::Child {
                continue;
            }
            let loc = view.header_loc();
            resolve_external_portal(
                portal.file_path,
                portal.sub_path,
                pid,
                &parent_name,
                loc.line,
                loc.col,
                loader,
                &mut portal_stack,
                &mut build,
            );
        }
    }

    // Step 3: Run registered FormatAdapters in ascending phase order.
    let mut patch = CorePatch::default();
    let mut tables: HashMap<String, SignalTable> = HashMap::new();
    let mut handled = vec![false; build.pending_blocks.len()];

    for phase in registry.phases() {
        let mut ctx = AdapterCtx {
            width,
            height,
            fps,
            node_names: build.node_names.clone(),
            table_names: tables.keys().cloned().collect(),
            node_scalars: BTreeMap::new(),
        };

        let mut phase_patch = CorePatch::default();

        for (i, pb) in build.pending_blocks.iter().enumerate() {
            if handled[i] {
                continue;
            }
            ctx.node_scalars = pb.node_scalars.clone();
            let block = OpaqueBlock {
                node_name: &pb.node_name,
                prop_key: &pb.prop_key,
                tag: &pb.tag,
                raw: &pb.raw,
                line: pb.line,
                col: pb.col,
            };
            if let Some(res) = registry.lower_block_for_phase(phase, &ctx, &block) {
                handled[i] = true;
                match res {
                    Ok(p) => phase_patch.merge(p),
                    Err(e) => build.errors.extend(e),
                }
            }
        }

        ctx.node_scalars.clear();
        for info in &build.node_infos {
            let (p, errs) = registry.run_node_adapters(phase, &ctx, info);
            phase_patch.merge(p);
            build.errors.extend(errs);
        }

        // Materialize newly synthesized core nodes & signal tables before the next phase runs.
        for spec in &phase_patch.nodes {
            let idx = build.nodes.len();
            build.nodes.push(SceneNode::from_spec(spec));
            register_aliases(&mut build.name_to_id, &spec.name, idx);
            build.node_names.push(spec.name.clone());
            if let Some(pid) = resolve_node_id(&build.name_to_id, &spec.parent) {
                build.nodes[pid].children.push(idx);
            } else if !spec.parent.is_empty() {
                build.errors.push(DiagError::new(
                    "core",
                    "C002",
                    1,
                    1,
                    format!(
                        "adapter-generated node '{}' references unknown parent '{}'",
                        spec.name, spec.parent
                    ),
                ));
            }
        }
        for (tbl_name, tbl) in phase_patch.tables.drain(..) {
            tables.insert(tbl_name, tbl);
        }

        patch.merge(phase_patch);
    }

    // Fail fast if any opaque `"""tag` block had no matching FormatAdapter.
    for (i, pb) in build.pending_blocks.iter().enumerate() {
        if !handled[i] {
            build.errors.push(DiagError::new(
                "core",
                "C001",
                pb.line,
                pb.col,
                format!("no FormatAdapter registered for opaque block tag '{}'", pb.tag),
            ));
        }
    }

    // Step 4: Validate all lowered Core IR target references.
    validate_targets(&patch, &build.name_to_id, &tables, &mut build.errors);

    if !build.errors.is_empty() {
        return Err(build.errors);
    }

    let duration = explicit_duration.unwrap_or_else(|| (patch.duration_hint + 0.5).max(1.0));
    let mut cues: Vec<Cue> = patch.cues;
    cues.sort_by(|a, b| a.time.total_cmp(&b.time));
    let mermaid = render_mermaid_with_direction(&doc, MermaidDirection::LeftRight);

    let meta = SceneMeta {
        title,
        width,
        height,
        fps,
        duration,
        bg,
        node_count: build.nodes.len(),
        cues,
        mermaid,
    };

    Ok(CompiledScene {
        meta,
        root_id: 0,
        nodes: build.nodes,
        name_to_id: build.name_to_id,
        tables,
        drives: patch.drives,
        prop_tracks: patch.prop_tracks,
        travels: patch.travels,
        dynamic_props: patch.dynamic_props,
        dynamic_texts: patch.dynamic_texts,
    })
}

fn validate_targets(
    patch: &CorePatch,
    name_to_id: &HashMap<String, usize>,
    tables: &HashMap<String, SignalTable>,
    errors: &mut Vec<DiagError>,
) {
    for kf in &patch.prop_tracks {
        if resolve_node_id(name_to_id, &kf.target).is_none() {
            errors.push(DiagError::new(
                "core",
                "C010",
                kf.line,
                1,
                format!("unknown animation target node '{}'", kf.target),
            ));
        }
    }
    for tr in &patch.travels {
        if resolve_node_id(name_to_id, &tr.target).is_none() {
            errors.push(DiagError::new(
                "core",
                "C011",
                tr.line,
                1,
                format!("unknown travel target node '{}'", tr.target),
            ));
        }
        if resolve_node_id(name_to_id, &tr.path).is_none() {
            errors.push(DiagError::new(
                "core",
                "C012",
                tr.line,
                1,
                format!("unknown travel path node '{}'", tr.path),
            ));
        }
    }
    for dr in &patch.drives {
        if resolve_table_key(tables, &dr.table_name).is_none() {
            errors.push(DiagError::new(
                "core",
                "C013",
                dr.line,
                1,
                format!("unknown signal table '{}'", dr.table_name),
            ));
        }
    }
}
