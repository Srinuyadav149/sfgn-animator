/**
 * Engine transport layer for SFGN Animator Studio.
 *
 * Prefers the zero-dependency WebAssembly build (`pkg/anim_wasm.wasm`) so compiling
 * and frame evaluation run synchronously in browser memory. Automatically falls back
 * to the local `anim-server` HTTP bridge when WASM hasn't been built yet.
 *
 * Both backends expose the same minimal contract:
 * - `mode`: `"WASM"` | `"Rust Bridge"`
 * - `compile(source) -> Promise<{ ok, meta?, errors?, gen?, aborted? }>`
 * - `getCachedFrame(timeSec, fps) -> FrameData | null` (sync fast path for playback)
 * - `renderFrame(timeSec, fps) -> Promise<FrameData | null>`
 */

/** Synchronous in-browser backend backed by `anim-wasm`. */
export class WasmBackend {
  constructor(exports) {
    this.e = exports;
    this.enc = new TextEncoder();
    this.dec = new TextDecoder();
    this.mode = "WASM";
    this.portalCache = new Map();
    this.localSources = {};
  }

  /** Registers browser-local libraries and projects so they resolve as `<"file.sfgn">` portals. */
  setLocalSources(map) {
    this.localSources = map || {};
  }

  _resolveLocal(rawPath) {
    const clean = rawPath
      .split("/")
      .filter((seg) => seg && seg !== "." && seg !== ".." && !seg.includes("\\"))
      .join("/");
    if (!clean) return undefined;
    const base = clean.split("/").pop();
    for (const key of [clean, `lib/${base}`, `scenes/${base}`, base]) {
      if (Object.prototype.hasOwnProperty.call(this.localSources, key)) {
        return this.localSources[key];
      }
    }
    return undefined;
  }

  _readResult() {
    const ptr = this.e.result_ptr();
    const len = this.e.result_len();
    const bytes = new Uint8Array(this.e.memory.buffer, ptr, len);
    return JSON.parse(this.dec.decode(bytes));
  }

  _registerSource(path, text) {
    const pathBytes = this.enc.encode(path);
    const srcBytes = this.enc.encode(text);
    const pathPtr = this.e.alloc(pathBytes.length);
    const srcPtr = this.e.alloc(srcBytes.length);
    // Re-read memory.buffer after both allocations in case WASM memory grew.
    new Uint8Array(this.e.memory.buffer, pathPtr, pathBytes.length).set(pathBytes);
    new Uint8Array(this.e.memory.buffer, srcPtr, srcBytes.length).set(srcBytes);
    this.e.register_source(pathPtr, pathBytes.length, srcPtr, srcBytes.length);
    this.e.dealloc(srcPtr, srcBytes.length);
    this.e.dealloc(pathPtr, pathBytes.length);
  }

  async _ensurePortals(rootSource) {
    if (typeof this.e.register_source !== "function") return;
    const queue = [rootSource];
    const visited = new Set();
    const resolved = new Map();
    const portalRe = /<"([^"]+\.sfgn)">/g;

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

        // Local libraries & local projects always take precedence over static server files.
        let text = this._resolveLocal(rawPath);
        if (text === undefined) {
          text = this.portalCache.get(rawPath);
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
                this.portalCache.set(rawPath, text);
                break;
              }
            } catch {
              // Let anim-core report P001 with exact line/col if fetch fails.
            }
          }
        }
        if (text !== undefined) {
          resolved.set(rawPath, text);
          queue.push(text);
        }
      }
    }

    if (typeof this.e.clear_sources === "function") {
      this.e.clear_sources();
    }
    for (const [path, text] of resolved.entries()) {
      this._registerSource(path, text);
    }
  }

  async compile(source) {
    await this._ensurePortals(source);
    const bytes = this.enc.encode(source);
    const ptr = this.e.alloc(bytes.length);
    new Uint8Array(this.e.memory.buffer, ptr, bytes.length).set(bytes);
    this.e.compile(ptr, bytes.length);
    this.e.dealloc(ptr, bytes.length);
    return this._readResult();
  }

  getCachedFrame(timeSec) {
    this.e.render_frame(timeSec);
    return this._readResult();
  }

  async renderFrame(timeSec) {
    this.e.render_frame(timeSec);
    return this._readResult();
  }
}

/**
 * HTTP bridge backend talking to `anim-server`.
 *
 * Fetches frames in 60-frame chunks, deduplicates concurrent requests via an `inflight` Map,
 * tags every request with `gen` so stale scene batches return `409 Conflict`, and preloads
 * upcoming chunks in the background so playback stays smooth after frame 0.
 */
export class ServerBackend {
  constructor() {
    this.mode = "Rust Bridge";
    this.cache = new Map();
    this.inflight = new Map();
    this.fps = 60;
    this.duration = 0;
    this.chunkSize = 60;
    this.generation = 0;
    this.serverGen = 0;
    this.localSources = {};
    this.sourcesDirty = true;
    this.abortController = new AbortController();
  }

  /** Stores browser-local libraries and projects to sync to `anim-server` before compiling. */
  setLocalSources(map) {
    this.localSources = map || {};
    this.sourcesDirty = true;
  }

  async _syncSourcesIfNeeded() {
    if (!this.sourcesDirty) return;
    this.sourcesDirty = false;
    try {
      await fetch("/api/sources/clear", { method: "POST" });
      const entries = Object.entries(this.localSources);
      await Promise.all(
        entries.map(([path, text]) =>
          fetch(`/api/sources?path=${encodeURIComponent(path)}`, {
            method: "POST",
            body: text,
          }),
        ),
      );
    } catch {
      // Static server (no anim-server) — let /api/compile report bridgeMissing.
    }
  }

  /** Cancels all pending fetches and discards cached frames for the previous scene. */
  cancelInFlight() {
    this.generation += 1;
    this.abortController.abort();
    this.abortController = new AbortController();
    this.cache.clear();
    this.inflight.clear();
  }

  async compile(source) {
    this.cancelInFlight();
    const myGen = this.generation;
    const signal = this.abortController.signal;
    await this._syncSourcesIfNeeded();
    if (myGen !== this.generation) return { ok: false, aborted: true, errors: [] };
    try {
      const res = await fetch("/api/compile", { method: "POST", body: source, signal });
      if (res.status === 409) return { ok: false, aborted: true, errors: [] };
      if (!res.ok) {
        return { ok: false, bridgeMissing: true, status: res.status, errors: [] };
      }
      const data = await res.json();
      if (myGen !== this.generation) return { ok: false, aborted: true, errors: [] };
      if (data.ok) {
        this.serverGen = typeof data.gen === "number" ? data.gen : this.serverGen + 1;
        if (data.meta && data.meta.fps) this.fps = data.meta.fps;
        if (data.meta && typeof data.meta.duration === "number") this.duration = data.meta.duration;
      }
      return data;
    } catch (err) {
      if (err && err.name === "AbortError") {
        return { ok: false, aborted: true, errors: [] };
      }
      return { ok: false, bridgeMissing: true, status: 0, errors: [] };
    }
  }

  _frameIdx(timeSec, fps) {
    const f = fps || this.fps || 60;
    return Math.max(0, Math.round(timeSec * f));
  }

  _cacheKey(f, idx) {
    return `${this.serverGen}:${f}:${idx}`;
  }

  _prefetchChunk(chunkStart, fps) {
    const f = fps || this.fps || 60;
    const sGen = this.serverGen;
    const myGen = this.generation;
    if (this.cache.has(this._cacheKey(f, chunkStart))) {
      return Promise.resolve({ ok: true, stale: false });
    }
    const key = `${myGen}:${sGen}:${f}:${chunkStart}`;
    const existing = this.inflight.get(key);
    if (existing) return existing;

    const signal = this.abortController.signal;
    const p = fetch(
      `/api/frames?start=${chunkStart}&count=${this.chunkSize}&fps=${f}&gen=${sGen}`,
      { signal },
    )
      .then((r) => {
        if (r.status === 409) return { stale: true, frames: null };
        if (!r.ok) return { stale: false, frames: null };
        return r.json().then((frames) => ({ stale: false, frames }));
      })
      .then(({ stale, frames }) => {
        if (stale || myGen !== this.generation || sGen !== this.serverGen) {
          return { ok: false, stale: true };
        }
        if (!Array.isArray(frames)) {
          return { ok: false, stale: false };
        }
        for (let i = 0; i < frames.length; i++) {
          this.cache.set(this._cacheKey(f, chunkStart + i), frames[i]);
        }
        return { ok: true, stale: false };
      })
      .catch((err) => {
        if (err && err.name === "AbortError") {
          return { ok: false, stale: true };
        }
        return { ok: false, stale: false };
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  /** Eagerly warms remaining frame chunks using at most 2 background workers. */
  preloadAll(durationSec, fps) {
    const f = fps || this.fps || 60;
    const myGen = this.generation;
    const sGen = this.serverGen;
    const totalFrames = Math.max(1, Math.ceil((durationSec || 0) * f) + 1);
    const pendingStarts = [];
    for (let start = 0; start < totalFrames; start += this.chunkSize) {
      if (!this.cache.has(this._cacheKey(f, start))) {
        pendingStarts.push(start);
      }
    }
    if (pendingStarts.length === 0) return;

    let cursor = 0;
    const workers = Math.min(2, pendingStarts.length);
    const runWorker = async () => {
      while (cursor < pendingStarts.length) {
        if (myGen !== this.generation || sGen !== this.serverGen) return;
        const start = pendingStarts[cursor++];
        if (this.cache.has(this._cacheKey(f, start))) continue;
        const res = await this._prefetchChunk(start, f);
        if (!res || res.stale) return;
      }
    };
    for (let i = 0; i < workers; i++) {
      runWorker();
    }
  }

  getCachedFrame(timeSec, fps) {
    const f = fps || this.fps || 60;
    const idx = this._frameIdx(timeSec, f);
    const frame = this.cache.get(this._cacheKey(f, idx));
    const curChunk = Math.floor(idx / this.chunkSize) * this.chunkSize;
    if (!frame) {
      this._prefetchChunk(curChunk, f);
    }
    const totalFrames = this.duration > 0 ? Math.ceil(this.duration * f) + 1 : Infinity;
    for (let ahead = 1; ahead <= 2; ahead++) {
      const nextChunk = curChunk + ahead * this.chunkSize;
      if (nextChunk >= totalFrames) break;
      if (!this.cache.has(this._cacheKey(f, nextChunk))) {
        this._prefetchChunk(nextChunk, f);
      }
    }
    return frame || null;
  }

  async renderFrame(timeSec, fps) {
    const f = fps || this.fps || 60;
    const myGen = this.generation;
    const sGen = this.serverGen;
    const idx = this._frameIdx(timeSec, f);
    const hit = this.cache.get(this._cacheKey(f, idx));
    if (hit) return hit;

    const chunkStart = Math.floor(idx / this.chunkSize) * this.chunkSize;
    const chunkRes = await this._prefetchChunk(chunkStart, f);
    if (chunkRes.stale || myGen !== this.generation || sGen !== this.serverGen) return null;
    const filled = this.cache.get(this._cacheKey(f, idx));
    if (filled) return filled;

    try {
      const res = await fetch(`/api/frame?t=${timeSec.toFixed(4)}&gen=${sGen}`, {
        signal: this.abortController.signal,
      });
      if (res.status === 409 || !res.ok) return null;
      const frame = await res.json();
      if (myGen !== this.generation || sGen !== this.serverGen) return null;
      return frame;
    } catch (err) {
      if (err && err.name === "AbortError") return null;
      throw err;
    }
  }
}

/** Instantiates `WasmBackend` if `pkg/anim_wasm.wasm` is present, otherwise `ServerBackend`. */
export async function createBackend() {
  try {
    const resp = await fetch("pkg/anim_wasm.wasm", { cache: "no-store" });
    if (resp.ok) {
      const bytes = await resp.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes, {});
      return new WasmBackend(instance.exports);
    }
  } catch {
    // Fall back to anim-server HTTP bridge when WASM hasn't been built yet.
  }
  return new ServerBackend();
}
