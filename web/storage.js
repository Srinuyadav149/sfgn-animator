/**
 * Unified local workspace storage for SFGN Animator Studio.
 *
 * Keeps local projects (`scenes/`) and local libraries (`lib/`) synced across:
 * 1. `localStorage` (instant synchronous reads, works in every browser)
 * 2. OPFS — Origin Private File System (browser's private app folder, zero prompts)
 * 3. Optional connected device folder via File System Access API (`showDirectoryPicker`)
 *
 * Also provides portal lookup helpers so local libraries AND local projects can be
 * referenced via `<"lib/my_lib.sfgn">`, `<"my_lib.sfgn">`, or `<"my_scene.sfgn">`
 * identically under `WasmBackend`, `intel-worker.js`, and `ServerBackend`.
 */

export const SCENE_PREFIX = "sfgn_local_scene:";
export const LIB_PREFIX = "sfgn_local_lib:";
const OPFS_ROOT_DIR = "sfgn-studio";

export function normalizeRel(raw) {
  return String(raw || "")
    .split("/")
    .filter((seg) => seg && seg !== "." && seg !== ".." && !seg.includes("\\"))
    .join("/");
}

export function sanitizeSfgnName(raw, fallback = "sketch.sfgn") {
  let clean = (raw || "").trim().replace(/[^A-Za-z0-9._-]/g, "_");
  if (!clean) clean = fallback;
  if (!clean.endsWith(".sfgn")) clean += ".sfgn";
  return clean;
}

export function supportsOpfs() {
  return typeof navigator !== "undefined" && typeof navigator.storage?.getDirectory === "function";
}

export function supportsFolderPicker() {
  return typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";
}

export class WorkspaceStorage {
  constructor() {
    this.opfsReady = false;
    this.opfsRoot = null;
    this.folderHandle = null;
    this.folderName = "";
  }

  storageModeLabel() {
    if (this.folderHandle) return `Folder: ${this.folderName}`;
    if (this.opfsReady) return "Private App Folder (OPFS)";
    return "Browser Storage";
  }

  list(kind) {
    const prefix = kind === "lib" ? LIB_PREFIX : SCENE_PREFIX;
    const names = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) names.push(k.slice(prefix.length));
    }
    return names.sort();
  }

  get(kind, name) {
    const prefix = kind === "lib" ? LIB_PREFIX : SCENE_PREFIX;
    return localStorage.getItem(prefix + name);
  }

  set(kind, name, text) {
    const prefix = kind === "lib" ? LIB_PREFIX : SCENE_PREFIX;
    localStorage.setItem(prefix + name, text);
    this._writeMirrorFile(kind === "lib" ? "lib" : "scenes", name, text);
  }

  remove(kind, name) {
    const prefix = kind === "lib" ? LIB_PREFIX : SCENE_PREFIX;
    localStorage.removeItem(prefix + name);
    this._deleteMirrorFile(kind === "lib" ? "lib" : "scenes", name);
  }

  rename(kind, oldName, newName) {
    const data = this.get(kind, oldName);
    if (data === null) return false;
    this.set(kind, newName, data);
    this.remove(kind, oldName);
    return true;
  }

  /**
   * Returns a flat `{ [portalPath]: sourceText }` map containing every local library
   * and local project under both canonical (`lib/x.sfgn`, `scenes/x.sfgn`) and bare (`x.sfgn`) keys.
   * Local libraries take precedence over local projects on bare-name collisions.
   */
  getAllLocalSources() {
    const map = {};
    for (const name of this.list("scene")) {
      const src = this.get("scene", name);
      if (src !== null) {
        map[`scenes/${name}`] = src;
        map[name] = src;
      }
    }
    for (const name of this.list("lib")) {
      const src = this.get("lib", name);
      if (src !== null) {
        map[`lib/${name}`] = src;
        map[name] = src;
      }
    }
    return map;
  }

  /** Looks up a portal path against local libraries first, then local projects. */
  resolveLocalSource(rawPath) {
    const norm = normalizeRel(rawPath);
    if (!norm) return null;
    const base = norm.split("/").pop();
    const sources = this.getAllLocalSources();
    for (const key of [norm, `lib/${base}`, `scenes/${base}`, base]) {
      if (Object.prototype.hasOwnProperty.call(sources, key)) {
        return sources[key];
      }
    }
    return null;
  }

  /** Returns sorted portal paths for editor autocomplete after `<"`. */
  listPortalPaths(builtinLibs = [], builtinScenes = []) {
    const set = new Set();
    for (const f of builtinLibs) set.add(`lib/${f}`);
    for (const f of this.list("lib")) set.add(`lib/${f}`);
    for (const f of this.list("scene")) set.add(`scenes/${f}`);
    for (const f of builtinScenes) set.add(`scenes/${f}`);
    return [...set].sort();
  }

  /** Initializes OPFS (`sfgn-studio/{scenes,lib}`) and hydrates any files missing from localStorage. */
  async initOpfs() {
    if (!supportsOpfs()) return false;
    try {
      const root = await navigator.storage.getDirectory();
      this.opfsRoot = await root.getDirectoryHandle(OPFS_ROOT_DIR, { create: true });
      this.opfsReady = true;
      await this._hydrateFromDir(this.opfsRoot);
      // Mirror any existing localStorage files into OPFS on first run.
      for (const name of this.list("scene")) {
        const text = this.get("scene", name);
        if (text !== null) await this._writeDirFile(this.opfsRoot, "scenes", name, text);
      }
      for (const name of this.list("lib")) {
        const text = this.get("lib", name);
        if (text !== null) await this._writeDirFile(this.opfsRoot, "lib", name, text);
      }
      return true;
    } catch {
      this.opfsReady = false;
      this.opfsRoot = null;
      return false;
    }
  }

  /** Opens a device folder picker, imports `scenes/*.sfgn` & `lib/*.sfgn`, and syncs future edits. */
  async connectFolder() {
    if (!supportsFolderPicker()) {
      throw new Error("Folder picker is unavailable in this browser; using OPFS private folder.");
    }
    const handle = await window.showDirectoryPicker({ mode: "readwrite" });
    this.folderHandle = handle;
    this.folderName = handle.name || "Folder";
    const imported = await this._hydrateFromDir(handle);
    // Push current local scenes/libs into the connected folder so nothing is lost.
    for (const name of this.list("scene")) {
      const text = this.get("scene", name);
      if (text !== null) await this._writeDirFile(handle, "scenes", name, text);
    }
    for (const name of this.list("lib")) {
      const text = this.get("lib", name);
      if (text !== null) await this._writeDirFile(handle, "lib", name, text);
    }
    return { name: this.folderName, imported };
  }

  disconnectFolder() {
    this.folderHandle = null;
    this.folderName = "";
  }

  async _hydrateFromDir(baseHandle) {
    let count = 0;
    for (const sub of ["scenes", "lib"]) {
      let dir;
      try {
        dir = await baseHandle.getDirectoryHandle(sub, { create: true });
      } catch {
        continue;
      }
      try {
        for await (const [name, entry] of dir.entries()) {
          if (entry.kind !== "file" || !name.endsWith(".sfgn")) continue;
          const file = await entry.getFile();
          const text = await file.text();
          const kind = sub === "lib" ? "lib" : "scene";
          const prefix = kind === "lib" ? LIB_PREFIX : SCENE_PREFIX;
          if (localStorage.getItem(prefix + name) === null || baseHandle === this.folderHandle) {
            localStorage.setItem(prefix + name, text);
            count++;
          }
        }
      } catch {
        // Skip unreadable directory entries cleanly.
      }
    }
    return count;
  }

  async _writeMirrorFile(sub, name, text) {
    if (this.opfsRoot) {
      await this._writeDirFile(this.opfsRoot, sub, name, text);
    }
    if (this.folderHandle) {
      await this._writeDirFile(this.folderHandle, sub, name, text);
    }
  }

  async _deleteMirrorFile(sub, name) {
    if (this.opfsRoot) {
      await this._deleteDirFile(this.opfsRoot, sub, name);
    }
    if (this.folderHandle) {
      await this._deleteDirFile(this.folderHandle, sub, name);
    }
  }

  async _writeDirFile(baseHandle, sub, name, text) {
    try {
      const dir = await baseHandle.getDirectoryHandle(sub, { create: true });
      const fh = await dir.getFileHandle(name, { create: true });
      const writable = await fh.createWritable();
      await writable.write(text);
      await writable.close();
    } catch {
      // Non-fatal: localStorage copy remains authoritative if filesystem write fails.
    }
  }

  async _deleteDirFile(baseHandle, sub, name) {
    try {
      const dir = await baseHandle.getDirectoryHandle(sub, { create: false });
      await dir.removeEntry(name);
    } catch {
      // Ignore missing files.
    }
  }
}
