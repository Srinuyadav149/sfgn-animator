//! Stateless deterministic frame evaluator emitting backend-agnostic [`DrawCmd`] buffers.

use std::collections::BTreeMap;

use crate::commands::{Color, DrawCmd, FrameData, Stroke, Vec2};
use crate::easing::Ease;
use crate::ir::{NodeKind, PropVal, SignalVal};

use super::decode::{resolve_node_id, resolve_table_key};
use super::{CompiledScene, SceneNode};

impl CompiledScene {
    /// Evaluates the scene at `time_sec` (clamped to `[0, duration]`).
    ///
    /// Strictly pure and stateless: evaluating frame `120` before frame `0` produces the exact
    /// same [`FrameData`] as stepping sequentially from `0` to `120`.
    ///
    /// Evaluation order:
    /// 1. Clone base nodes.
    /// 2. Seed `t`, `tick = 0`, and row 0 of each `SignalTable`, then apply active `SignalDrive`s.
    /// 3. Apply interpolated `PropTrack` keyframes.
    /// 4. Apply path-following `TravelTrack`s.
    /// 5. Evaluate adapter-lowered dynamic property & text closures.
    /// 6. Traverse the containment tree from `root_id` and emit flat [`DrawCmd`]s.
    pub fn eval(&self, time_sec: f32) -> FrameData {
        let t = time_sec.clamp(0.0, self.meta.duration);
        let mut live = self.nodes.clone();

        // Seed initial deterministic values from row 0 so templates never leak `{var}` before a drive starts.
        let mut signals: BTreeMap<String, SignalVal> = BTreeMap::new();
        signals.insert("t".to_string(), SignalVal::Num(t as f64));
        if !self.tables.is_empty() {
            signals.insert("tick".to_string(), SignalVal::Num(0.0));
            let mut keys: Vec<&String> = self.tables.keys().collect();
            keys.sort();
            for key in keys {
                if let Some(row) = self.tables[key].row_at(0) {
                    for (col, val) in self.tables[key].columns.iter().zip(row.iter()) {
                        signals.insert(col.clone(), val.clone());
                    }
                }
            }
        }
        for dr in &self.drives {
            if t < dr.start {
                continue;
            }
            if let Some(key) = resolve_table_key(&self.tables, &dr.table_name) {
                let table = &self.tables[&key];
                let raw_u = norm_progress(t, dr.start, dr.end);
                let eased = if dr.ease == Ease::Step {
                    raw_u
                } else {
                    dr.ease.apply(raw_u)
                };
                let idx_f = dr.idx_start + (dr.idx_end - dr.idx_start) * eased;
                let row_idx = idx_f.floor().max(0.0) as usize;
                signals.insert("tick".to_string(), SignalVal::Num(row_idx as f64));
                if let Some(row) = table.row_at(row_idx) {
                    for (col, val) in table.columns.iter().zip(row.iter()) {
                        signals.insert(col.clone(), val.clone());
                    }
                }
            }
        }

        for kf in &self.prop_tracks {
            if t < kf.start {
                continue;
            }
            let Some(nid) = resolve_node_id(&self.name_to_id, &kf.target) else {
                continue;
            };
            let e = kf.ease.apply(norm_progress(t, kf.start, kf.end));
            apply_prop_track(&mut live[nid], &kf.prop, kf.from.as_ref(), &kf.to, e);
        }

        for tr in &self.travels {
            if t < tr.start {
                continue;
            }
            let Some(nid) = resolve_node_id(&self.name_to_id, &tr.target) else {
                continue;
            };
            let Some(pid) = resolve_node_id(&self.name_to_id, &tr.path) else {
                continue;
            };
            let e = tr.ease.apply(norm_progress(t, tr.start, tr.end)).clamp(0.0, 1.0);
            let pnode = &live[pid];
            live[nid].at = match pnode.kind {
                NodeKind::Path => sample_cubic(
                    pnode.from,
                    pnode.c1.unwrap_or(pnode.from),
                    pnode.c2.unwrap_or(pnode.to),
                    pnode.to,
                    e,
                ),
                NodeKind::Line => Vec2::new(
                    pnode.from.x + (pnode.to.x - pnode.from.x) * e,
                    pnode.from.y + (pnode.to.y - pnode.from.y) * e,
                ),
                _ => pnode.at,
            };
        }

        for dp in &self.dynamic_props {
            if let Some(nid) = resolve_node_id(&self.name_to_id, &dp.target) {
                if let Some(val) = (dp.eval)(&signals) {
                    apply_prop_track(&mut live[nid], &dp.prop, None, &val, 1.0);
                }
            }
        }
        for dt in &self.dynamic_texts {
            if let Some(nid) = resolve_node_id(&self.name_to_id, &dt.target) {
                live[nid].text = (dt.eval)(&signals);
            }
        }

        let mut cmds = Vec::with_capacity(live.len() * 2);
        emit_node(&live, self.root_id, &mut cmds);

        FrameData {
            time: t,
            width: self.meta.width,
            height: self.meta.height,
            bg: self.meta.bg,
            cmds,
        }
    }
}

fn norm_progress(t: f32, start: f32, end: f32) -> f32 {
    if end <= start {
        1.0
    } else {
        ((t - start) / (end - start)).clamp(0.0, 1.0)
    }
}

fn emit_node(nodes: &[SceneNode], id: usize, cmds: &mut Vec<DrawCmd>) {
    let n = &nodes[id];
    if !n.visible || n.alpha <= 0.001 || n.kind == NodeKind::Data {
        return;
    }

    let push_needed = n.kind == NodeKind::Group
        || n.alpha < 0.999
        || n.rot_deg.abs() > 0.001
        || (n.sx - 1.0).abs() > 0.001
        || (n.sy - 1.0).abs() > 0.001;

    if push_needed && n.kind != NodeKind::Scene {
        cmds.push(DrawCmd::PushTransform {
            tx: n.at.x,
            ty: n.at.y,
            sx: n.sx,
            sy: n.sy,
            rot_deg: n.rot_deg,
            alpha: n.alpha.clamp(0.0, 1.0),
        });
    }

    let (lx, ly) = if push_needed && n.kind != NodeKind::Scene {
        (0.0, 0.0)
    } else {
        (n.at.x, n.at.y)
    };

    let stroke = n.stroke.map(|color| Stroke {
        color,
        width: n.width,
        dashed: n.dashed,
    });

    match n.kind {
        NodeKind::Circle => cmds.push(DrawCmd::Circle {
            x: lx,
            y: ly,
            r: n.r.max(0.0),
            fill: n.fill,
            stroke,
            draw: n.draw.clamp(0.0, 1.0),
        }),
        NodeKind::Rect => cmds.push(DrawCmd::Rect {
            x: lx,
            y: ly,
            w: n.size.x.max(0.0),
            h: n.size.y.max(0.0),
            radius: n.radius.max(0.0),
            fill: n.fill,
            stroke,
            anchor_center: n.anchor_center,
        }),
        NodeKind::Line => {
            if let Some(st) = stroke {
                cmds.push(DrawCmd::Line {
                    x1: n.from.x,
                    y1: n.from.y,
                    x2: n.to.x,
                    y2: n.to.y,
                    stroke: st,
                    draw: n.draw.clamp(0.0, 1.0),
                });
            }
        }
        NodeKind::Path => {
            if let Some(st) = stroke {
                cmds.push(DrawCmd::CubicPath {
                    p0: n.from,
                    c1: n.c1.unwrap_or(n.from),
                    c2: n.c2.unwrap_or(n.to),
                    p1: n.to,
                    stroke: st,
                    draw: n.draw.clamp(0.0, 1.0),
                });
            }
        }
        NodeKind::Arc => {
            if let Some(st) = stroke {
                cmds.push(DrawCmd::Arc {
                    x: lx,
                    y: ly,
                    r: n.r.max(0.0),
                    start_deg: n.start_deg,
                    sweep_deg: n.sweep_deg,
                    stroke: st,
                });
            }
        }
        NodeKind::Text => cmds.push(DrawCmd::Text {
            x: lx,
            y: ly,
            text: n.text.clone(),
            font_size: n.font_size.max(6.0),
            mono: n.mono,
            bold: n.bold,
            color: n.fill.unwrap_or(Color::rgba(248, 250, 252, 255)),
            align: n.align,
        }),
        NodeKind::Scene | NodeKind::Group => {
            for &cid in &n.children {
                emit_node(nodes, cid, cmds);
            }
        }
        NodeKind::Data => {}
    }

    if push_needed && n.kind != NodeKind::Scene {
        cmds.push(DrawCmd::PopTransform);
    }
}

fn sample_cubic(p0: Vec2, c1: Vec2, c2: Vec2, p1: Vec2, u: f32) -> Vec2 {
    let inv = 1.0 - u;
    let b0 = inv * inv * inv;
    let b1 = 3.0 * inv * inv * u;
    let b2 = 3.0 * inv * u * u;
    let b3 = u * u * u;
    Vec2::new(
        b0 * p0.x + b1 * c1.x + b2 * c2.x + b3 * p1.x,
        b0 * p0.y + b1 * c1.y + b2 * c2.y + b3 * p1.y,
    )
}

fn apply_numeric_prop(node: &mut SceneNode, prop: &str, v: f32) {
    match prop {
        "x" => node.at.x = v,
        "y" => node.at.y = v,
        "r" => node.r = v,
        "w" => node.size.x = v,
        "h" => node.size.y = v,
        "radius" => node.radius = v,
        "width" => node.width = v,
        "alpha" => node.alpha = v.clamp(0.0, 1.0),
        "visible" => node.visible = v > 0.5,
        "scale" => {
            node.sx = v;
            node.sy = v;
        }
        "sx" => node.sx = v,
        "sy" => node.sy = v,
        "rotate" | "rot" => node.rot_deg = v,
        "draw" => node.draw = v.clamp(0.0, 1.0),
        "start" => node.start_deg = v,
        "sweep" => node.sweep_deg = v,
        "font_size" => node.font_size = v,
        _ => {}
    }
}

fn current_numeric_prop(node: &SceneNode, prop: &str) -> f32 {
    match prop {
        "x" => node.at.x,
        "y" => node.at.y,
        "r" => node.r,
        "w" => node.size.x,
        "h" => node.size.y,
        "radius" => node.radius,
        "width" => node.width,
        "alpha" => node.alpha,
        "visible" => if node.visible { 1.0 } else { 0.0 },
        "scale" | "sx" => node.sx,
        "sy" => node.sy,
        "rotate" | "rot" => node.rot_deg,
        "draw" => node.draw,
        "start" => node.start_deg,
        "sweep" => node.sweep_deg,
        "font_size" => node.font_size,
        _ => 0.0,
    }
}

fn apply_prop_track(node: &mut SceneNode, prop: &str, from: Option<&PropVal>, to: &PropVal, e: f32) {
    match to {
        PropVal::Num(b) => {
            let a = match from {
                Some(PropVal::Num(v)) => *v,
                _ => current_numeric_prop(node, prop),
            };
            apply_numeric_prop(node, prop, a + (b - a) * e);
        }
        PropVal::Vec2(bx, by) => {
            let (ax, ay) = match from {
                Some(PropVal::Vec2(vx, vy)) => (*vx, *vy),
                _ => match prop {
                    "at" => (node.at.x, node.at.y),
                    "size" => (node.size.x, node.size.y),
                    "scale" => (node.sx, node.sy),
                    "from" => (node.from.x, node.from.y),
                    "to" => (node.to.x, node.to.y),
                    _ => (0.0, 0.0),
                },
            };
            let nx = ax + (bx - ax) * e;
            let ny = ay + (by - ay) * e;
            match prop {
                "at" => node.at = Vec2::new(nx, ny),
                "size" => node.size = Vec2::new(nx, ny),
                "scale" => {
                    node.sx = nx;
                    node.sy = ny;
                }
                "from" => node.from = Vec2::new(nx, ny),
                "to" => node.to = Vec2::new(nx, ny),
                _ => {}
            }
        }
        PropVal::Color(bc) => {
            let ac = match from {
                Some(PropVal::Color(c)) => *c,
                _ => match prop {
                    "fill" => node.fill.unwrap_or(*bc),
                    "stroke" => node.stroke.unwrap_or(*bc),
                    _ => *bc,
                },
            };
            let lerped = ac.lerp(*bc, e);
            match prop {
                "fill" => node.fill = Some(lerped),
                "stroke" => node.stroke = Some(lerped),
                _ => {}
            }
        }
        PropVal::Str(s) => {
            let pick = if e >= 1.0 {
                s.as_str()
            } else if let Some(PropVal::Str(fs)) = from {
                fs.as_str()
            } else {
                return;
            };
            if prop == "value" || prop == "text" {
                node.text = pick.to_string();
            } else if prop == "fill" {
                if let Some(c) = Color::parse_hex(pick) {
                    node.fill = Some(c);
                }
            } else if prop == "stroke" {
                if let Some(c) = Color::parse_hex(pick) {
                    node.stroke = Some(c);
                }
            }
        }
    }
}
