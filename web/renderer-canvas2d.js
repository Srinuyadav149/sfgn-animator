// Backend-agnostic Canvas 2D renderer consuming the flat DrawCmd buffer from anim-core.
// A future WebGPU renderer (`renderer-webgpu.js`) implements the exact same interface:
//   { resize(logicalW, logicalH, cssW, cssH, dpr), render(frameData) }

export class Canvas2DRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.logicalW = 1920;
    this.logicalH = 1080;
  }

  resize(logicalW, logicalH, cssW, cssH, dpr = window.devicePixelRatio || 1) {
    this.logicalW = logicalW;
    this.logicalH = logicalH;
    this.canvas.width = Math.max(1, Math.round(cssW * dpr));
    this.canvas.height = Math.max(1, Math.round(cssH * dpr));
  }

  render(frameData) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const lw = frameData.width || this.logicalW;
    const lh = frameData.height || this.logicalH;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = frameData.bg || "#0f172a";
    ctx.fillRect(0, 0, w, h);

    // Fit logical scene coordinates cleanly inside the backing canvas.
    const scale = Math.min(w / lw, h / lh);
    const ox = (w - lw * scale) * 0.5;
    const oy = (h - lh * scale) * 0.5;
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    for (const cmd of frameData.cmds || []) {
      switch (cmd.t) {
        case "push":
          ctx.save();
          ctx.translate(cmd.tx, cmd.ty);
          if (cmd.rot) ctx.rotate((cmd.rot * Math.PI) / 180);
          ctx.scale(cmd.sx, cmd.sy);
          ctx.globalAlpha *= cmd.a;
          break;

        case "pop":
          ctx.restore();
          break;

        case "circle":
          this._drawCircle(ctx, cmd);
          break;

        case "rect":
          this._drawRect(ctx, cmd);
          break;

        case "line":
          this._drawLine(ctx, cmd);
          break;

        case "cubic":
          this._drawCubic(ctx, cmd);
          break;

        case "arc":
          this._drawArc(ctx, cmd);
          break;

        case "text":
          this._drawText(ctx, cmd);
          break;
      }
    }

    ctx.restore();
  }

  _applyStroke(ctx, stroke) {
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.setLineDash(stroke.dashed ? [10, 8] : []);
  }

  _drawCircle(ctx, c) {
    if (c.r <= 0) return;
    if (c.fill) {
      ctx.beginPath();
      ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
      ctx.fillStyle = c.fill;
      ctx.fill();
    }
    if (c.stroke && c.draw > 0) {
      const endAngle = -Math.PI / 2 + Math.PI * 2 * Math.min(1, c.draw);
      ctx.beginPath();
      ctx.arc(c.x, c.y, c.r, -Math.PI / 2, endAngle);
      this._applyStroke(ctx, c.stroke);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  _drawRect(ctx, r) {
    const x = r.center ? r.x - r.w / 2 : r.x;
    const y = r.center ? r.y - r.h / 2 : r.y;
    const rad = Math.min(r.rad || 0, r.w / 2, r.h / 2);

    ctx.beginPath();
    if (rad > 0 && ctx.roundRect) {
      ctx.roundRect(x, y, r.w, r.h, rad);
    } else {
      ctx.rect(x, y, r.w, r.h);
    }
    if (r.fill) {
      ctx.fillStyle = r.fill;
      ctx.fill();
    }
    if (r.stroke) {
      this._applyStroke(ctx, r.stroke);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  _drawLine(ctx, l) {
    if (!l.stroke || l.draw <= 0) return;
    const u = Math.min(1, l.draw);
    const x2 = l.x1 + (l.x2 - l.x1) * u;
    const y2 = l.y1 + (l.y2 - l.y1) * u;
    ctx.beginPath();
    ctx.moveTo(l.x1, l.y1);
    ctx.lineTo(x2, y2);
    this._applyStroke(ctx, l.stroke);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  _drawCubic(ctx, p) {
    if (!p.stroke || p.draw <= 0) return;
    ctx.beginPath();
    if (p.draw >= 0.999) {
      ctx.moveTo(p.x0, p.y0);
      ctx.bezierCurveTo(p.cx1, p.cy1, p.cx2, p.cy2, p.x1, p.y1);
    } else {
      const steps = 40;
      const limit = Math.max(1, Math.round(steps * p.draw));
      for (let i = 0; i <= limit; i++) {
        const u = (i / steps) * (p.draw / (limit / steps));
        const inv = 1 - u;
        const x =
          inv * inv * inv * p.x0 +
          3 * inv * inv * u * p.cx1 +
          3 * inv * u * u * p.cx2 +
          u * u * u * p.x1;
        const y =
          inv * inv * inv * p.y0 +
          3 * inv * inv * u * p.cy1 +
          3 * inv * u * u * p.cy2 +
          u * u * u * p.y1;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    }
    this._applyStroke(ctx, p.stroke);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  _drawArc(ctx, a) {
    if (!a.stroke || a.r <= 0 || Math.abs(a.sweep) < 0.01) return;
    const startRad = (a.start * Math.PI) / 180;
    const endRad = ((a.start + a.sweep) * Math.PI) / 180;
    ctx.beginPath();
    ctx.arc(a.x, a.y, a.r, startRad, endRad, a.sweep < 0);
    this._applyStroke(ctx, a.stroke);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  _drawText(ctx, t) {
    const family = t.mono
      ? '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace'
      : 'system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.font = `${t.bold ? "700" : "500"} ${t.size}px ${family}`;
    ctx.fillStyle = t.color;
    ctx.textAlign = t.align || "center";
    ctx.textBaseline = "middle";
    ctx.fillText(t.text, t.x, t.y);
  }
}
