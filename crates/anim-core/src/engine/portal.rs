//! Recursive external portal expansion (`<"file.sfgn">"subpath"`).
//!
//! Each imported instance is mounted under `<parent>><leaf>` with full canonical paths only
//! (no bare leaf aliases), so importing the same library component multiple times never collides.
//!
//! Error codes:
//! - `P001`: missing portal loader or target file not found.
//! - `P002`: circular portal reference detected via `stack`.
//! - `P003`: requested subpath does not exist inside the target `.sfgn` file.

use std::collections::BTreeMap;

use sfgn_core::{CanonicalNodePath, Document, NodeView, RelationAxis};

use crate::adapter::NodeInfo;
use crate::commands::DiagError;
use crate::ir::NodeKind;

use super::decode::{canonical_lookup_key, get_str_prop, populate_node};
use super::{BuildState, PortalLoader, SceneNode};

#[allow(clippy::too_many_arguments)]
pub(super) fn resolve_external_portal(
    file_path: &str,
    sub_path: Option<&CanonicalNodePath>,
    parent_id: usize,
    parent_name: &str,
    line: usize,
    col: usize,
    loader: Option<&PortalLoader<'_>>,
    stack: &mut Vec<String>,
    build: &mut BuildState,
) {
    if stack.iter().any(|s| s == file_path) {
        build.errors.push(DiagError::new(
            "portal",
            "P002",
            line,
            col,
            format!("circular external portal reference to '{file_path}'"),
        ));
        return;
    }
    let Some(load_fn) = loader else {
        build.errors.push(DiagError::new(
            "portal",
            "P001",
            line,
            col,
            format!("cannot load external portal '{file_path}' (no source loader configured)"),
        ));
        return;
    };
    let Some(src) = load_fn(file_path) else {
        build.errors.push(DiagError::new(
            "portal",
            "P001",
            line,
            col,
            format!("external portal file '{file_path}' not found"),
        ));
        return;
    };
    let target_doc = match Document::parse(&src) {
        Ok(d) => d,
        Err(diag) => {
            build.errors.push(DiagError::new(
                "portal",
                diag.code.code(),
                diag.loc.line,
                diag.loc.col,
                format!("in '{file_path}': {}", diag.message),
            ));
            return;
        }
    };

    let entry = match sub_path {
        Some(cp) => match target_doc.node_by_canonical_path(cp) {
            Some(v) => v,
            None => {
                build.errors.push(DiagError::new(
                    "portal",
                    "P003",
                    line,
                    col,
                    format!("portal target {cp} not found in '{file_path}'"),
                ));
                return;
            }
        },
        None => target_doc.root(),
    };

    stack.push(file_path.to_string());
    let entry_kind = get_str_prop(&entry, "kind")
        .and_then(|k| NodeKind::parse_primitive(&k))
        .unwrap_or(if entry.is_root() {
            NodeKind::Scene
        } else {
            NodeKind::Group
        });

    if entry.is_root() || entry_kind == NodeKind::Group {
        // Mount the component's children directly under `parent_id` as `<parent>><child>`.
        for child in entry.children() {
            clone_portal_subtree(&child, parent_id, parent_name, loader, stack, build);
        }
        expand_nested_portals(&entry, parent_id, parent_name, loader, stack, build);
    } else {
        clone_portal_subtree(&entry, parent_id, parent_name, loader, stack, build);
    }
    stack.pop();
}

fn clone_portal_subtree(
    view: &NodeView<'_, '_>,
    parent_id: usize,
    prefix: &str,
    loader: Option<&PortalLoader<'_>>,
    stack: &mut Vec<String>,
    build: &mut BuildState,
) {
    let raw_key = canonical_lookup_key(view);
    let leaf = raw_key.rsplit('>').next().unwrap_or(&raw_key);
    let prefixed = format!("{prefix}>{leaf}");
    let kind_str = get_str_prop(view, "kind").unwrap_or_else(|| "group".to_string());
    let kind = match NodeKind::parse_primitive(&kind_str) {
        Some(k) => k,
        None => {
            let loc = view.header_loc();
            build.errors.push(DiagError::new(
                "portal",
                "S001",
                loc.line,
                loc.col,
                format!("unknown core node kind '{kind_str}'"),
            ));
            NodeKind::Group
        }
    };

    let idx = build.nodes.len();
    let mut node = SceneNode::from_kind(kind);
    let mut scalars = BTreeMap::new();
    let mut prop_infos = Vec::new();
    populate_node(
        view,
        &prefixed,
        &mut node,
        &mut scalars,
        &mut prop_infos,
        &mut build.pending_blocks,
        &mut build.errors,
    );

    build.nodes.push(node);
    build.nodes[parent_id].children.push(idx);
    // Register full prefixed path only so multiple instances never clash on bare leaf names.
    build.name_to_id.insert(prefixed.clone(), idx);
    build.node_names.push(prefixed.clone());
    build.node_infos.push(NodeInfo {
        name: prefixed.clone(),
        kind_hint: kind_str,
        props: prop_infos,
    });

    for child in view.children() {
        clone_portal_subtree(&child, idx, &prefixed, loader, stack, build);
    }
    expand_nested_portals(view, idx, &prefixed, loader, stack, build);
}

fn expand_nested_portals(
    view: &NodeView<'_, '_>,
    parent_id: usize,
    parent_name: &str,
    loader: Option<&PortalLoader<'_>>,
    stack: &mut Vec<String>,
    build: &mut BuildState,
) {
    for nested in view.external_portals() {
        if nested.axis == RelationAxis::Child {
            let nloc = view.header_loc();
            resolve_external_portal(
                nested.file_path,
                nested.sub_path,
                parent_id,
                parent_name,
                nloc.line,
                nloc.col,
                loader,
                stack,
                build,
            );
        }
    }
}
