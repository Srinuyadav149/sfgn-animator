// Zero-dependency deterministic export utilities for SFGN Animator Studio:
//   - Cues JSON manifest + YouTube chapter timestamps
//   - Deterministic PNG frame sequence packaged into a single uncompressed STORE ZIP
//   - Optional WebM clip export via Canvas captureStream + MediaRecorder

import { Canvas2DRenderer } from "./renderer-canvas2d.js";

// --- Tiny CRC32 + uncompressed ZIP writer (no external deps) ---
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildStoreZip(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = enc.encode(file.name);
    const data = file.bytes;
    const crc = crc32(data);

    const local = new ArrayBuffer(30 + nameBytes.length);
    const lv = new DataView(local);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true);         // Version needed
    lv.setUint16(6, 0, true);          // Flags
    lv.setUint16(8, 0, true);          // Method: 0 (STORE)
    lv.setUint16(10, 0, true);         // Time
    lv.setUint16(12, 0, true);         // Date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);         // Extra len
    new Uint8Array(local, 30).set(nameBytes);

    parts.push(new Uint8Array(local), data);

    const ch = new ArrayBuffer(46 + nameBytes.length);
    const cv = new DataView(ch);
    cv.setUint32(0, 0x02014b50, true); // Central dir signature
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    new Uint8Array(ch, 46).set(nameBytes);
    central.push(new Uint8Array(ch));

    offset += local.byteLength + data.length;
  }

  let cdSize = 0;
  for (const c of central) cdSize += c.length;

  const end = new ArrayBuffer(22);
  const ev = new DataView(end);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...parts, ...central, new Uint8Array(end)], { type: "application/zip" });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function formatTimestamp(sec) {
  const s = Math.max(0, Math.round(sec));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}

export function exportCuesManifest(meta, baseName, dims) {
  const cues = (meta.cues || []).map((c) => ({
    label: c.label,
    time: Number(c.time.toFixed(4)),
    frame: Math.round(c.time * dims.fps),
    chapter: `${formatTimestamp(c.time)} ${c.label}`,
  }));
  const manifest = {
    title: meta.title || baseName,
    width: dims.w,
    height: dims.h,
    fps: dims.fps,
    duration: Number((meta.duration || 0).toFixed(4)),
    cues,
    youtubeChapters: ["00:00 Intro", ...cues.map((c) => c.chapter)].join("\n"),
  };
  const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" });
  downloadBlob(blob, `${baseName}.cues.json`);
}

export async function exportFramesZip({ backend, meta, dims, baseName, onProgress, isCancelled }) {
  const totalFrames = Math.max(1, Math.round((meta.duration || 1) * dims.fps));
  const off = document.createElement("canvas");
  off.width = dims.w;
  off.height = dims.h;
  const r = new Canvas2DRenderer(off);
  r.resize(dims.w, dims.h, dims.w, dims.h, 1);

  const files = [];
  for (let i = 0; i < totalFrames; i++) {
    if (isCancelled && isCancelled()) return false;
    const t = i / dims.fps;
    const frame =
      (typeof backend.getCachedFrame === "function" && backend.getCachedFrame(t, dims.fps)) ||
      (await backend.renderFrame(t, dims.fps));
    r.render(frame);
    const pngBlob = await new Promise((resolve) => off.toBlob(resolve, "image/png"));
    const bytes = new Uint8Array(await pngBlob.arrayBuffer());
    files.push({
      name: `frame_${String(i).padStart(6, "0")}.png`,
      bytes,
    });
    if (onProgress) onProgress(i + 1, totalFrames);
  }

  const zipBlob = buildStoreZip(files);
  downloadBlob(zipBlob, `${baseName}_frames.zip`);
  return true;
}

export async function exportWebmClip({ backend, meta, dims, baseName, onProgress, isCancelled }) {
  if (!("MediaRecorder" in window)) {
    throw new Error("MediaRecorder is not supported in this browser.");
  }
  const off = document.createElement("canvas");
  off.width = dims.w;
  off.height = dims.h;
  const r = new Canvas2DRenderer(off);
  r.resize(dims.w, dims.h, dims.w, dims.h, 1);

  const stream = off.captureStream(0);
  const track = stream.getVideoTracks()[0];
  const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
    ? "video/webm;codecs=vp9"
    : "video/webm";
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
  const chunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const done = new Promise((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mime }));
  });

  recorder.start();
  const totalFrames = Math.max(1, Math.round((meta.duration || 1) * dims.fps));
  const frameMs = Math.max(4, Math.round(1000 / dims.fps));

  for (let i = 0; i < totalFrames; i++) {
    if (isCancelled && isCancelled()) {
      recorder.stop();
      return false;
    }
    const t = i / dims.fps;
    const frame =
      (typeof backend.getCachedFrame === "function" && backend.getCachedFrame(t, dims.fps)) ||
      (await backend.renderFrame(t, dims.fps));
    r.render(frame);
    if (track && typeof track.requestFrame === "function") track.requestFrame();
    if (onProgress) onProgress(i + 1, totalFrames);
    await new Promise((res) => setTimeout(res, frameMs));
  }

  recorder.stop();
  const blob = await done;
  downloadBlob(blob, `${baseName}.webm`);
  return true;
}
