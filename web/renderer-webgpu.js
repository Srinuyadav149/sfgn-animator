// Backend-agnostic WebGPU instanced SDF renderer consuming the exact same DrawCmd
// buffer from anim-core as Canvas2DRenderer:
//   { resize(logicalW, logicalH, cssW, cssH, dpr), render(frameData), dispose() }
//
// Geometry (circle, rounded rect, line, cubic bezier, arc) runs on the GPU in a single
// instanced WGSL SDF draw call; text renders on a crisp transparent 2D overlay canvas.

const FLOATS_PER_INSTANCE = 28; // 7 x vec4<f32> = 112 bytes (16-byte aligned)
const BYTES_PER_INSTANCE = FLOATS_PER_INSTANCE * 4;
const INITIAL_CAPACITY = 1024;
const PI = Math.PI;
const TAU = Math.PI * 2;

export const SDF_WGSL = /* wgsl */ `
struct Uniforms {
  // canvasW, canvasH, logicalW, logicalH
  dims: vec4<f32>,
  // scale, offsetX, offsetY, pad
  view: vec4<f32>,
};

struct Primitive {
  // Circle/Arc: (cx, cy, 0, 0)
  // Rect:       (x, y, w, h)
  // Segment:    (x1, y1, x2, y2)
  p0: vec4<f32>,
  // (r_or_corner, stroke_w, start_rad, sweep_rad)
  p1: vec4<f32>,
  fill: vec4<f32>,
  stroke: vec4<f32>,
  // (kind, dash_flag, anchor_center, pad)
  flags: vec4<f32>,
  // 2x2 affine linear part (m00, m01, m10, m11)
  xform0: vec4<f32>,
  // (tx, ty, avg_scale, alpha)
  xform1: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var<storage, read> prims: array<Primitive>;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) local: vec2<f32>,
  @location(1) @interpolate(flat) idx: u32,
};

fn corner_uv(vid: u32) -> vec2<f32> {
  // 2 triangles covering [0..1] x [0..1]
  switch vid {
    case 0u: { return vec2<f32>(0.0, 0.0); }
    case 1u: { return vec2<f32>(1.0, 0.0); }
    case 2u: { return vec2<f32>(0.0, 1.0); }
    case 3u: { return vec2<f32>(0.0, 1.0); }
    case 4u: { return vec2<f32>(1.0, 0.0); }
    default: { return vec2<f32>(1.0, 1.0); }
  }
}

@vertex
fn vs_main(
  @builtin(vertex_index) vid: u32,
  @builtin(instance_index) iid: u32,
) -> VsOut {
  let pr = prims[iid];
  let kind = u32(pr.flags.x + 0.5);
  let pad = pr.p1.y * 0.5 + 3.0 / max(u.view.x * pr.xform1.z, 0.001);

  var bmin = vec2<f32>(0.0, 0.0);
  var bmax = vec2<f32>(0.0, 0.0);

  if (kind == 0u || kind == 3u) {
    let c = pr.p0.xy;
    let r = pr.p1.x + pad;
    bmin = c - vec2<f32>(r, r);
    bmax = c + vec2<f32>(r, r);
  } else if (kind == 1u) {
    let half_sz = pr.p0.zw * 0.5;
    let c = select(pr.p0.xy + half_sz, pr.p0.xy, pr.flags.z > 0.5);
    bmin = c - half_sz - vec2<f32>(pad, pad);
    bmax = c + half_sz + vec2<f32>(pad, pad);
  } else {
    bmin = min(pr.p0.xy, pr.p0.zw) - vec2<f32>(pad, pad);
    bmax = max(pr.p0.xy, pr.p0.zw) + vec2<f32>(pad, pad);
  }

  let uv = corner_uv(vid);
  let lp = mix(bmin, bmax, uv);

  // Local -> World (affine 2x3)
  let wp = vec2<f32>(
    pr.xform0.x * lp.x + pr.xform0.z * lp.y + pr.xform1.x,
    pr.xform0.y * lp.x + pr.xform0.w * lp.y + pr.xform1.y,
  );

  // World -> Canvas backing pixels -> NDC
  let px = wp * u.view.x + u.view.yz;
  let ndc_x = (px.x / u.dims.x) * 2.0 - 1.0;
  let ndc_y = 1.0 - (px.y / u.dims.y) * 2.0;

  var out: VsOut;
  out.pos = vec4<f32>(ndc_x, ndc_y, 0.0, 1.0);
  out.local = lp;
  out.idx = iid;
  return out;
}

fn sd_round_box(p: vec2<f32>, b: vec2<f32>, r_in: f32) -> f32 {
  let r = min(r_in, min(b.x, b.y));
  let q = abs(p) - b + vec2<f32>(r, r);
  return length(max(q, vec2<f32>(0.0, 0.0))) + min(max(q.x, q.y), 0.0) - r;
}

fn sd_segment(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  // Returns (distance, projection_along_segment_in_px)
  let pa = p - a;
  let ba = b - a;
  let len_sq = max(dot(ba, ba), 1e-6);
  let h = clamp(dot(pa, ba) / len_sq, 0.0, 1.0);
  return vec2<f32>(length(pa - ba * h), h * sqrt(len_sq));
}

fn angle_in_arc(theta: f32, start: f32, sweep: f32) -> bool {
  let tau = 6.283185307;
  if (abs(sweep) >= tau - 0.001) {
    return true;
  }
  var rel = theta - start;
  if (sweep >= 0.0) {
    rel = rel - floor(rel / tau) * tau;
    return rel <= sweep;
  }
  rel = start - theta;
  rel = rel - floor(rel / tau) * tau;
  return rel <= -sweep;
}

fn sd_arc_stroke(p: vec2<f32>, r: f32, half_w: f32, start: f32, sweep: f32) -> f32 {
  let theta = atan2(p.y, p.x);
  if (angle_in_arc(theta, start, sweep)) {
    return abs(length(p) - r) - half_w;
  }
  let p_start = vec2<f32>(cos(start), sin(start)) * r;
  let p_end = vec2<f32>(cos(start + sweep), sin(start + sweep)) * r;
  return min(length(p - p_start), length(p - p_end)) - half_w;
}

fn over(src_pm: vec4<f32>, dst_pm: vec4<f32>) -> vec4<f32> {
  return src_pm + dst_pm * (1.0 - src_pm.a);
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  let pr = prims[in.idx];
  let kind = u32(pr.flags.x + 0.5);
  let dashed = pr.flags.y > 0.5;
  let aa = max(1.0 / max(u.view.x * pr.xform1.z, 0.001), 0.25);
  let half_w = pr.p1.y * 0.5;
  let alpha = pr.xform1.w;

  var col_pm = vec4<f32>(0.0, 0.0, 0.0, 0.0);

  if (kind == 0u) {
    // Circle (optional fill + optional partial draw stroke)
    let p = in.local - pr.p0.xy;
    let r = pr.p1.x;
    let d_fill = length(p) - r;
    if (pr.fill.a > 0.001 && r > 0.0) {
      let cov = clamp(0.5 - d_fill / aa, 0.0, 1.0);
      let a = pr.fill.a * cov * alpha;
      col_pm = over(vec4<f32>(pr.fill.rgb * a, a), col_pm);
    }
    if (pr.stroke.a > 0.001 && pr.p1.y > 0.0 && abs(pr.p1.w) > 0.0005 && r > 0.0) {
      var d_st = sd_arc_stroke(p, r, half_w, pr.p1.z, pr.p1.w);
      if (dashed) {
        let arc_len = atan2(p.y, p.x) * r;
        let cycle = (arc_len - floor(arc_len / 18.0) * 18.0);
        if (cycle > 10.0) {
          d_st = max(d_st, min(cycle - 10.0, 18.0 - cycle));
        }
      }
      let cov = clamp(0.5 - d_st / aa, 0.0, 1.0);
      let a = pr.stroke.a * cov * alpha;
      col_pm = over(vec4<f32>(pr.stroke.rgb * a, a), col_pm);
    }
  } else if (kind == 1u) {
    // Rounded Rectangle
    let half_sz = pr.p0.zw * 0.5;
    let c = select(pr.p0.xy + half_sz, pr.p0.xy, pr.flags.z > 0.5);
    let d = sd_round_box(in.local - c, half_sz, pr.p1.x);
    if (pr.fill.a > 0.001) {
      let cov = clamp(0.5 - d / aa, 0.0, 1.0);
      let a = pr.fill.a * cov * alpha;
      col_pm = over(vec4<f32>(pr.fill.rgb * a, a), col_pm);
    }
    if (pr.stroke.a > 0.001 && pr.p1.y > 0.0) {
      let d_st = abs(d) - half_w;
      let cov = clamp(0.5 - d_st / aa, 0.0, 1.0);
      let a = pr.stroke.a * cov * alpha;
      col_pm = over(vec4<f32>(pr.stroke.rgb * a, a), col_pm);
    }
  } else if (kind == 2u) {
    // Line / Capsule segment
    if (pr.stroke.a > 0.001 && pr.p1.y > 0.0) {
      let seg = sd_segment(in.local, pr.p0.xy, pr.p0.zw);
      var d_st = seg.x - half_w;
      if (dashed) {
        let cycle = seg.y - floor(seg.y / 18.0) * 18.0;
        if (cycle > 10.0) {
          d_st = max(d_st, min(cycle - 10.0, 18.0 - cycle));
        }
      }
      let cov = clamp(0.5 - d_st / aa, 0.0, 1.0);
      let a = pr.stroke.a * cov * alpha;
      col_pm = vec4<f32>(pr.stroke.rgb * a, a);
    }
  } else if (kind == 3u) {
    // Arc stroke with round end-caps
    let r = pr.p1.x;
    if (pr.stroke.a > 0.001 && pr.p1.y > 0.0 && abs(pr.p1.w) > 0.0005 && r > 0.0) {
      let d_st = sd_arc_stroke(in.local - pr.p0.xy, r, half_w, pr.p1.z, pr.p1.w);
      let cov = clamp(0.5 - d_st / aa, 0.0, 1.0);
      let a = pr.stroke.a * cov * alpha;
      col_pm = vec4<f32>(pr.stroke.rgb * a, a);
    }
  }

  if (col_pm.a <= 0.001) {
    discard;
  }
  return col_pm;
}
`;

export function parseCssColor(css) {
  if (!css || css === "null" || css === "transparent") return [0, 0, 0, 0];
  const s = css.trim();
  if (s.startsWith("#")) {
    const h = s.slice(1);
    if (h.length === 3) {
      return [
        parseInt(h[0] + h[0], 16) / 255,
        parseInt(h[1] + h[1], 16) / 255,
        parseInt(h[2] + h[2], 16) / 255,
        1,
      ];
    }
    if (h.length === 6) {
      return [
        parseInt(h.slice(0, 2), 16) / 255,
        parseInt(h.slice(2, 4), 16) / 255,
        parseInt(h.slice(4, 6), 16) / 255,
        1,
      ];
    }
    if (h.length === 8) {
      return [
        parseInt(h.slice(0, 2), 16) / 255,
        parseInt(h.slice(2, 4), 16) / 255,
        parseInt(h.slice(4, 6), 16) / 255,
        parseInt(h.slice(6, 8), 16) / 255,
      ];
    }
  }
  const m = s.match(/^rgba?\(([^)]+)\)$/i);
  if (m) {
    const p = m[1].split(",").map((x) => parseFloat(x.trim()));
    return [
      Math.max(0, Math.min(1, (p[0] || 0) / 255)),
      Math.max(0, Math.min(1, (p[1] || 0) / 255)),
      Math.max(0, Math.min(1, (p[2] || 0) / 255)),
      p.length >= 4 ? Math.max(0, Math.min(1, p[3])) : 1,
    ];
  }
  return [1, 1, 1, 1];
}

// Multiply 2D affine matrices (column-vector convention: [m00, m01, m10, m11, tx, ty]).
export function mulAffine(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

export function packFrameInstances(frameData) {
  const out = [];
  const texts = [];
  const stack = [{ m: [1, 0, 0, 1, 0, 0], alpha: 1 }];

  const pushInst = (kind, p0x, p0y, p0z, p0w, r, sw, startRad, sweepRad, fill, stroke, dashed, center) => {
    const top = stack[stack.length - 1];
    const m = top.m;
    const avgScale = (Math.hypot(m[0], m[1]) + Math.hypot(m[2], m[3])) * 0.5;
    out.push(
      p0x, p0y, p0z, p0w,
      r, sw, startRad, sweepRad,
      fill[0], fill[1], fill[2], fill[3],
      stroke[0], stroke[1], stroke[2], stroke[3],
      kind, dashed ? 1 : 0, center ? 1 : 0, 0,
      m[0], m[1], m[2], m[3],
      m[4], m[5], avgScale, top.alpha,
    );
  };

  const zero = [0, 0, 0, 0];

  for (const cmd of frameData.cmds || []) {
    switch (cmd.t) {
      case "push": {
        const cur = stack[stack.length - 1];
        const rad = ((cmd.rot || 0) * PI) / 180;
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        const sx = cmd.sx ?? 1;
        const sy = cmd.sy ?? 1;
        const local = [c * sx, s * sx, -s * sy, c * sy, cmd.tx || 0, cmd.ty || 0];
        stack.push({ m: mulAffine(cur.m, local), alpha: cur.alpha * (cmd.a ?? 1) });
        break;
      }
      case "pop":
        if (stack.length > 1) stack.pop();
        break;

      case "circle": {
        if (cmd.r <= 0) break;
        const fill = cmd.fill ? parseCssColor(cmd.fill) : zero;
        const stroke = cmd.stroke && cmd.draw > 0 ? parseCssColor(cmd.stroke.color) : zero;
        const sw = cmd.stroke ? cmd.stroke.width : 0;
        const sweep = TAU * Math.min(1, Math.max(0, cmd.draw ?? 1));
        pushInst(0, cmd.x, cmd.y, 0, 0, cmd.r, sw, -PI / 2, sweep, fill, stroke, cmd.stroke?.dashed, true);
        break;
      }

      case "rect": {
        const fill = cmd.fill ? parseCssColor(cmd.fill) : zero;
        const stroke = cmd.stroke ? parseCssColor(cmd.stroke.color) : zero;
        const sw = cmd.stroke ? cmd.stroke.width : 0;
        pushInst(1, cmd.x, cmd.y, cmd.w, cmd.h, cmd.rad || 0, sw, 0, 0, fill, stroke, false, !!cmd.center);
        break;
      }

      case "line": {
        if (!cmd.stroke || cmd.draw <= 0) break;
        const u = Math.min(1, cmd.draw);
        const x2 = cmd.x1 + (cmd.x2 - cmd.x1) * u;
        const y2 = cmd.y1 + (cmd.y2 - cmd.y1) * u;
        const stroke = parseCssColor(cmd.stroke.color);
        pushInst(2, cmd.x1, cmd.y1, x2, y2, 0, cmd.stroke.width, 0, 0, zero, stroke, cmd.stroke.dashed, false);
        break;
      }

      case "cubic": {
        if (!cmd.stroke || cmd.draw <= 0) break;
        const stroke = parseCssColor(cmd.stroke.color);
        const maxU = Math.min(1, cmd.draw);
        const steps = 28;
        let px = cmd.x0;
        let py = cmd.y0;
        for (let i = 1; i <= steps; i++) {
          const u = (i / steps) * maxU;
          const inv = 1 - u;
          const nx =
            inv * inv * inv * cmd.x0 +
            3 * inv * inv * u * cmd.cx1 +
            3 * inv * u * u * cmd.cx2 +
            u * u * u * cmd.x1;
          const ny =
            inv * inv * inv * cmd.y0 +
            3 * inv * inv * u * cmd.cy1 +
            3 * inv * u * u * cmd.cy2 +
            u * u * u * cmd.y1;
          pushInst(2, px, py, nx, ny, 0, cmd.stroke.width, 0, 0, zero, stroke, cmd.stroke.dashed, false);
          px = nx;
          py = ny;
        }
        break;
      }

      case "arc": {
        if (!cmd.stroke || cmd.r <= 0 || Math.abs(cmd.sweep) < 0.01) break;
        const stroke = parseCssColor(cmd.stroke.color);
        const startRad = (cmd.start * PI) / 180;
        const sweepRad = (cmd.sweep * PI) / 180;
        pushInst(3, cmd.x, cmd.y, 0, 0, cmd.r, cmd.stroke.width, startRad, sweepRad, zero, stroke, cmd.stroke.dashed, true);
        break;
      }

      case "text": {
        const top = stack[stack.length - 1];
        texts.push({ cmd, m: top.m.slice(), alpha: top.alpha });
        break;
      }
    }
  }

  return {
    data: new Float32Array(out),
    instanceCount: out.length / FLOATS_PER_INSTANCE,
    texts,
  };
}

export function isWebGpuSupported() {
  return typeof navigator !== "undefined" && Boolean(navigator.gpu);
}

export class WebGPURenderer {
  constructor(gpuCanvas, textOverlayCanvas) {
    this.canvas = gpuCanvas;
    this.textCanvas = textOverlayCanvas;
    this.textCtx = textOverlayCanvas.getContext("2d");
    this.logicalW = 1920;
    this.logicalH = 1080;
    this.device = null;
    this.context = null;
    this.pipeline = null;
    this.uniformBuffer = null;
    this.instanceBuffer = null;
    this.instanceCapacity = INITIAL_CAPACITY;
    this.bindGroup = null;
    this.ready = false;
  }

  async init() {
    if (!isWebGpuSupported()) {
      throw new Error("WebGPU is not available in this browser.");
    }
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) {
      throw new Error("No compatible WebGPU adapter found.");
    }
    this.device = await adapter.requestDevice();
    this.device.addEventListener("uncapturederror", (ev) => {
      console.error("[WebGPU]", ev.error?.message || ev.error);
    });
    this.context = this.canvas.getContext("webgpu");
    const format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({
      device: this.device,
      format,
      alphaMode: "premultiplied",
    });

    const shader = this.device.createShaderModule({ code: SDF_WGSL });
    if (typeof shader.getCompilationInfo === "function") {
      const info = await shader.getCompilationInfo();
      const errs = info.messages.filter((m) => m.type === "error");
      if (errs.length > 0) {
        const msg = errs.map((m) => `L${m.lineNum}:${m.linePos} ${m.message}`).join("; ");
        throw new Error(`WGSL shader error: ${msg}`);
      }
    }
    this.uniformBuffer = this.device.createBuffer({
      size: 32, // 2 x vec4<f32>
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.instanceBuffer = this.device.createBuffer({
      size: this.instanceCapacity * BYTES_PER_INSTANCE,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    const bgl = this.device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "read-only-storage" } },
      ],
    });
    this._bgl = bgl;
    this._rebuildBindGroup();

    this.pipeline = this.device.createRenderPipeline({
      layout: this.device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
      vertex: { module: shader, entryPoint: "vs_main" },
      fragment: {
        module: shader,
        entryPoint: "fs_main",
        targets: [
          {
            format,
            blend: {
              color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
              alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
            },
          },
        ],
      },
      primitive: { topology: "triangle-list" },
    });
    this.ready = true;
  }

  _rebuildBindGroup() {
    this.bindGroup = this.device.createBindGroup({
      layout: this._bgl,
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuffer } },
        { binding: 1, resource: { buffer: this.instanceBuffer } },
      ],
    });
  }

  _ensureCapacity(count) {
    if (count <= this.instanceCapacity) return;
    while (this.instanceCapacity < count) this.instanceCapacity *= 2;
    this.instanceBuffer.destroy();
    this.instanceBuffer = this.device.createBuffer({
      size: this.instanceCapacity * BYTES_PER_INSTANCE,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this._rebuildBindGroup();
  }

  resize(logicalW, logicalH, cssW, cssH, dpr = window.devicePixelRatio || 1) {
    this.logicalW = logicalW;
    this.logicalH = logicalH;
    const pw = Math.max(1, Math.round(cssW * dpr));
    const ph = Math.max(1, Math.round(cssH * dpr));
    this.canvas.width = pw;
    this.canvas.height = ph;
    this.textCanvas.width = pw;
    this.textCanvas.height = ph;
  }

  render(frameData) {
    if (!this.ready) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const lw = frameData.width || this.logicalW;
    const lh = frameData.height || this.logicalH;
    const scale = Math.min(w / lw, h / lh);
    const ox = (w - lw * scale) * 0.5;
    const oy = (h - lh * scale) * 0.5;

    const bg = parseCssColor(frameData.bg || "#0f172a");
    const packed = packFrameInstances(frameData);

    const uniforms = new Float32Array([w, h, lw, lh, scale, ox, oy, 0]);
    this.device.queue.writeBuffer(this.uniformBuffer, 0, uniforms);

    if (packed.instanceCount > 0) {
      this._ensureCapacity(packed.instanceCount);
      this.device.queue.writeBuffer(this.instanceBuffer, 0, packed.data);
    }

    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          loadOp: "clear",
          storeOp: "store",
          clearValue: { r: bg[0], g: bg[1], b: bg[2], a: 1 },
        },
      ],
    });
    if (packed.instanceCount > 0) {
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, this.bindGroup);
      pass.draw(6, packed.instanceCount, 0, 0);
    }
    pass.end();
    this.device.queue.submit([encoder.finish()]);

    // Render crisp vector typography on the transparent 2D overlay canvas.
    const ctx = this.textCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    for (const item of packed.texts) {
      const { cmd: t, m, alpha } = item;
      ctx.save();
      ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
      ctx.globalAlpha = alpha;
      const family = t.mono
        ? '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace'
        : 'system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.font = `${t.bold ? "700" : "500"} ${t.size}px ${family}`;
      ctx.fillStyle = t.color;
      ctx.textAlign = t.align || "center";
      ctx.textBaseline = "middle";
      ctx.fillText(t.text, t.x, t.y);
      ctx.restore();
    }
  }

  dispose() {
    if (this.uniformBuffer) this.uniformBuffer.destroy();
    if (this.instanceBuffer) this.instanceBuffer.destroy();
    this.ready = false;
  }
}
