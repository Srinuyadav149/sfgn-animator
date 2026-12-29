/**
 * In-process SFGN code-intelligence Web Worker.
 *
 * Runs `anim-wasm`'s `complete`, `hover`, `definition`, and `symbols` exports
 * off the main UI thread so typing and scrubbing stay jank-free. When
 * `pkg/anim_wasm.wasm` isn't built yet (or predates the intel exports), falls
 * back transparently to the local `anim-server` `/api/intel/*` endpoints.
 *
 * Message in:  `{ id, type, src?, line?, col? }`
 * Message out: `{ id, type, mode: "wasm" | "bridge", data }`
 */

const enc = new TextEncoder();
const dec = new TextDecoder();
const portalCache = new Map();

let wasmExports = null;
let mode = "bridge";
let initPromise = null;
let lastPortalsKey = "";
let localSources = {};

function resolveLocal(rawPath) {
  const clean = rawPath
    .split("/")
    .filter((seg) => seg && seg !== "." && seg !== ".." && !seg.includes("\\"))
    .join("/");
  if (!clean) return undefined;
  const base = clean.split("/").pop();
  for (const key of [clean, `lib/${base}`, `scenes/${base}`, base]) {
    if (Object.prototype.hasOwnProperty.call(localSources, key)) {
      return localSources[key];
    }
  }
  return undefined;
}

function mergeLocalPortalCompletions(src, line, col, items) {
  const lineText = src.split("\n")[Math.max(0, line - 1)] || "";
  const prefix = lineText.slice(0, Math.max(0, col - 1));
  const openIdx = prefix.lastIndexOf('<"');
  if (openIdx === -1) return items;
  const after = prefix.slice(openIdx + 2);
  if (after.includes('"')) return items;
  const q = after.toLowerCase();
  const seen = new Set((items || []).map((it) => it.label));
  const merged = Array.isArray(items) ? [...items] : [];
  const keys = Object.keys(localSources)
    .filter((k) => k.includes("/"))
    .sort();
  for (const key of keys) {
    if (seen.has(key)) continue;
    if (!q || key.toLowerCase().includes(q)) {
      seen.add(key);
      const isLib = key.startsWith("lib/");
      merged.push({
        label: key,
        kind: "portal",
        insert: key,
        detail: isLib ? "local library" : "local project",
      });
    }
  }
  return merged;
}

async function init() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      const resp = await fetch("./pkg/anim_wasm.wasm", { cache: "no-store" });
      if (!resp.ok) throw new Error("wasm missing");
      const bytes = await resp.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes, {});
      const e = instance.exports;
      if (
        typeof e.complete === "function" &&
        typeof e.hover === "function" &&
        typeof e.definition === "function" &&
        typeof e.symbols === "function" &&
        typeof e.alloc === "function" &&
        typeof e.dealloc === "function" &&
        typeof e.result_ptr === "function" &&
        typeof e.result_len === "function" &&
        e.memory
      ) {
        wasmExports = e;
        mode = "wasm";
      }
    } catch {
      wasmExports = null;
      mode = "bridge";
    }
    return mode;
  })();
  return initPromise;
}

function readResult(e) {
  const ptr = e.result_ptr();
  const len = e.result_len();
  const bytes = new Uint8Array(e.memory.buffer, ptr, len);
  return JSON.parse(dec.decode(bytes));
}

function registerSource(e, path, text) {
  const pathBytes = enc.encode(path);
  const srcBytes = enc.encode(text);
  const pathPtr = e.alloc(pathBytes.length);
  const srcPtr = e.alloc(srcBytes.length);
  // Re-read memory.buffer after both allocations in case linear memory grew.
  new Uint8Array(e.memory.buffer, pathPtr, pathBytes.length).set(pathBytes);
  new Uint8Array(e.memory.buffer, srcPtr, srcBytes.length).set(srcBytes);
  e.register_source(pathPtr, pathBytes.length, srcPtr, srcBytes.length);
  e.dealloc(srcPtr, srcBytes.length);
  e.dealloc(pathPtr, pathBytes.length);
}

async function ensurePortals(e, rootSource) {
  if (typeof e.register_source !== "function") return;
  const portalRe = /<"([^"]+\.sfgn)">/g;
  const refs = [];
  for (const m of rootSource.matchAll(portalRe)) {
    const raw = m[1].trim();
    if (raw && !refs.includes(raw)) refs.push(raw);
  }
  const key = refs.join("\0");
  if (key === lastPortalsKey) return;
  lastPortalsKey = key;

  const queue = [rootSource];
  const visited = new Set();
  const resolved = new Map();

  while (queue.length > 0) {
    const src = queue.shift();
    for (const m of src.matchAll(portalRe)) {
      const rawPath = m[1].trim();
      const clean = rawPath
        .split("/")
        .filter((seg) => seg && seg !== "." && seg !== ".." && !seg.includes("\\"))
        .join("/");
      if (!clean || visited.has(rawPath)) continue;
      visited.add(rawPath);

      let text = resolveLocal(rawPath);
      if (text === undefined) {
        text = portalCache.get(rawPath);
      }
      if (text === undefined) {
        const base = clean.split("/").pop();
        const candidates = clean.includes("/")
          ? [`/${clean}`]
          : [`/lib/${base}`, `/scenes/${base}`, `/${clean}`];
        for (const url of candidates) {
          try {
            const resp = await fetch(url, { cache: "no-store" });
            if (resp.ok) {
              text = await resp.text();
              portalCache.set(rawPath, text);
              break;
            }
          } catch {
            // Offline or missing portal file: let intel return partial results gracefully.
          }
        }
      }
      if (text !== undefined) {
        resolved.set(rawPath, text);
        queue.push(text);
      }
    }
  }

  if (typeof e.clear_sources === "function") e.clear_sources();
  for (const [path, text] of resolved.entries()) {
    registerSource(e, path, text);
  }
}

async function runWasm(type, src, line, col) {
  const e = wasmExports;
  if (type !== "symbols") {
    await ensurePortals(e, src);
  }
  const bytes = enc.encode(src);
  const ptr = e.alloc(bytes.length);
  new Uint8Array(e.memory.buffer, ptr, bytes.length).set(bytes);
  try {
    if (type === "complete") e.complete(ptr, bytes.length, line, col);
    else if (type === "hover") e.hover(ptr, bytes.length, line, col);
    else if (type === "definition") e.definition(ptr, bytes.length, line, col);
    else if (type === "symbols") e.symbols(ptr, bytes.length);
  } finally {
    e.dealloc(ptr, bytes.length);
  }
  return readResult(e);
}

async function runBridge(type, src, line, col) {
  const qs = type === "symbols" ? "" : `?line=${encodeURIComponent(line)}&col=${encodeURIComponent(col)}`;
  const resp = await fetch(`/api/intel/${type}${qs}`, {
    method: "POST",
    body: src,
  });
  if (!resp.ok) throw new Error(`intel HTTP ${resp.status}`);
  return resp.json();
}

self.addEventListener("message", async (event) => {
  const msg = event.data || {};
  const { id, type, src = "", line = 1, col = 1 } = msg;
  try {
    if (type === "sync_sources") {
      localSources = msg.sources || {};
      lastPortalsKey = "";
      return;
    }
    await init();
    if (type === "init") {
      self.postMessage({ id, type, mode, data: { ready: true, mode } });
      return;
    }
    if (!["complete", "hover", "definition", "symbols"].includes(type)) {
      self.postMessage({ id, type, mode, data: null });
      return;
    }
    let data = wasmExports
      ? await runWasm(type, src, line, col)
      : await runBridge(type, src, line, col);
    if (type === "complete") {
      data = mergeLocalPortalCompletions(src, line, col, data);
    }
    self.postMessage({ id, type, mode, data });
  } catch (err) {
    self.postMessage({
      id,
      type,
      mode,
      data: type === "complete" || type === "symbols" ? [] : { found: false },
      error: err?.message || String(err),
    });
  }
});
