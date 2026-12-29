import { createBackend } from "./backend.js";
import { DOC_MODULES } from "./docs-data.js";
import { Canvas2DRenderer } from "./renderer-canvas2d.js";
import { WebGPURenderer, isWebGpuSupported } from "./renderer-webgpu.js";
import { highlightSfgn } from "./highlight.js";
import { exportCuesManifest, exportFramesZip, exportWebmClip } from "./exporter.js";
import { AudioSync } from "./audio-sync.js";
import { WorkspaceStorage, sanitizeSfgnName, supportsFolderPicker } from "./storage.js";

const store = new WorkspaceStorage();
const SETTINGS_KEY = "sfgn_settings_v1";
const STARTER_DEFAULTS = [
  "01_hello_shapes.sfgn",
  "02_swar_nibbles.sfgn",
  "03_chinna64_core.sfgn",
  "04_solar_orbit.sfgn",
  "05_sorting_bars.sfgn",
  "06_portal_demo.sfgn",
  "07_lib_showcase.sfgn",
];
const BUILTIN_LIB_DEFAULTS = ["ui.sfgn", "math.sfgn", "bits.sfgn", "charts.sfgn"];

const VIEW_TITLES = {
  home: "SFGN Animator",
  preview: "Preview",
  editor: "Animation Editor",
  projects: "Projects",
  libraries: "Libraries",
  graph: "Graph & Outline",
  docs: "Documentation",
  settings: "Settings",
};

const NEW_LIB_TEMPLATE = `>:
  "kind": "scene"
  "title": "Custom Library"
  > ["badge"]

"badge":
  "kind": "group"
  > ["badge>bg", "badge>lbl"]

"badge>bg":
  "kind": "rect"
  "size": [220, 64]
  "radius": 14
  "fill": "#1e293b"
  "stroke": "#38bdf8"
  "width": 2

"badge>lbl":
  "kind": "text"
  "value": "COMPONENT"
  "font": "mono bold 22"
  "fill": "#e2e8f0"
  "align": "center"
`;

const NEW_SCENE_TEMPLATE = `>:
  "kind": "scene"
  "title": "Untitled Scene"
  "size": [1920, 1080]
  "fps": 60
  "bg": "#0b1120"
  "duration": 3.0
  > ["dot", "label", "timeline"]

"dot":
  "kind": "circle"
  "at": [960, 480]
  "r": 80
  "fill": "#38bdf8"

"label":
  "kind": "text"
  "at": [960, 640]
  "value": "Hello SFGN"
  "font": "mono bold 38"
  "fill": "#f8fafc"
  "align": "center"

"timeline":
  "kind": "timeline"
  "body": """anim
seq:
  cue "pulse"
  at +0.0..+0.8  dot.r: 80 -> 140 @ spring
  at +0.0..+0.6  dot.fill: #38bdf8 -> #34d399 @ in_out
"""
`;

const PLAY_SVG =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="7 4 20 12 7 20 7 4"/></svg>';
const PAUSE_SVG =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';
const CODE_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>';
const FILE_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';

// --- Persistent settings ---
function loadSettings() {
  const defaults = {
    format: "scene",
    guides: false,
    loop: true,
    autoPlay: true,
    speed: "1",
    fontSize: "12.5",
    liveCompile: true,
    autoSuggest: true,
    desktopNavOpen: true,
  };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return defaults;
  }
}

const settings = loadSettings();
function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors.
  }
}

// --- DOM refs ---
const els = {
  btnNavToggle: document.getElementById("btn-nav-toggle"),
  btnNavClose: document.getElementById("btn-nav-close"),
  navScrim: document.getElementById("nav-scrim"),
  navDrawer: document.getElementById("nav-drawer"),
  viewTitle: document.getElementById("view-title"),
  viewSubtitle: document.getElementById("view-subtitle"),
  statusDot: document.getElementById("status-dot"),
  statusPill: document.getElementById("status-pill"),
  drawerStatusText: document.getElementById("drawer-status-text"),
  backendBadge: document.getElementById("backend-badge"),
  settingsBackendBadge: document.getElementById("settings-backend-badge"),
  settingsRuntimeDesc: document.getElementById("settings-runtime-desc"),
  drawerProjCount: document.getElementById("drawer-proj-count"),
  btnRun: document.getElementById("btn-run"),
  btnExportToggle: document.getElementById("btn-export-toggle"),
  exportPopover: document.getElementById("export-popover"),
  btnPrimarySwitch: document.getElementById("btn-primary-switch"),
  primarySwitchIcon: document.getElementById("primary-switch-icon"),
  primarySwitchLabel: document.getElementById("primary-switch-label"),
  btnInstall: document.getElementById("btn-install"),
  btnSettingsInstall: document.getElementById("btn-settings-install"),
  btnHomeProjects: document.getElementById("btn-home-projects"),
  btnHomeLibraries: document.getElementById("btn-home-libraries"),
  btnHomeNew: document.getElementById("btn-home-new"),
  studioShell: document.getElementById("studio-shell"),
  projectExplorer: document.getElementById("project-explorer"),
  btnExplorerToggle: document.getElementById("btn-explorer-toggle"),
  btnExplorerClose: document.getElementById("btn-explorer-close"),
  explorerBackWrap: document.getElementById("explorer-back-wrap"),
  btnExplorerBack: document.getElementById("btn-explorer-back"),
  explorerActiveFile: document.getElementById("explorer-active-file"),
  explorerLinkedList: document.getElementById("explorer-linked-list"),
  editorFileLabel: document.getElementById("editor-file-label"),
  nodeCount: document.getElementById("node-count"),
  btnFoldToggle: document.getElementById("btn-fold-toggle"),
  btnConvertLib: document.getElementById("btn-convert-lib"),
  btnSaveDesktop: document.getElementById("btn-save-desktop"),
  codeEditor: document.getElementById("code-editor"),
  highlightLayer: document.getElementById("highlight-layer"),
  highlightCode: document.getElementById("highlight-code"),
  lineNumbers: document.getElementById("line-numbers"),
  foldGutter: document.getElementById("fold-gutter"),
  cursorPos: document.getElementById("cursor-pos"),
  intelSuggest: document.getElementById("intel-suggest"),
  intelHint: document.getElementById("intel-hint"),
  intelHintText: document.getElementById("intel-hint-text"),
  btnGotoDef: document.getElementById("btn-goto-def"),
  intelModeLabel: document.getElementById("intel-mode-label"),
  diagPanel: document.getElementById("diag-panel"),
  diagList: document.getElementById("diag-list"),
  paneResizer: document.getElementById("pane-resizer"),
  canvasFrame: document.getElementById("canvas-frame"),
  canvas: document.getElementById("preview-canvas"),
  canvasGpu: document.getElementById("preview-canvas-gpu"),
  canvasTextOverlay: document.getElementById("preview-text-overlay"),
  sceneLoading: document.getElementById("scene-loading"),
  sceneLoadingText: document.getElementById("scene-loading-text"),
  safeGuides: document.getElementById("safe-guides"),
  btnGuidesInline: document.getElementById("btn-guides-inline"),
  waveformCanvas: document.getElementById("waveform-canvas"),
  cueTrack: document.getElementById("cue-track"),
  scrubber: document.getElementById("scrubber"),
  scrubProgress: document.getElementById("scrub-progress"),
  scrubThumb: document.getElementById("scrub-thumb"),
  btnReplay: document.getElementById("btn-replay"),
  btnRestart: document.getElementById("btn-restart"),
  btnPrev: document.getElementById("btn-prev"),
  btnPlay: document.getElementById("btn-play"),
  btnNext: document.getElementById("btn-next"),
  timeReadout: document.getElementById("time-readout"),
  projectsList: document.getElementById("projects-list"),
  btnImportSfgn: document.getElementById("btn-import-sfgn"),
  importSfgnInput: document.getElementById("import-sfgn-input"),
  btnNewProj: document.getElementById("btn-new-proj"),
  fabNewProject: document.getElementById("fab-new-project"),
  drawerLibCount: document.getElementById("drawer-lib-count"),
  librariesList: document.getElementById("libraries-list"),
  libStorageDesc: document.getElementById("lib-storage-desc"),
  btnLibConnectFolder: document.getElementById("btn-lib-connect-folder"),
  btnLibDisconnectFolder: document.getElementById("btn-lib-disconnect-folder"),
  btnImportLib: document.getElementById("btn-import-lib"),
  importLibInput: document.getElementById("import-lib-input"),
  btnNewLib: document.getElementById("btn-new-lib"),
  fabNewLib: document.getElementById("fab-new-lib"),
  settingsStorageDesc: document.getElementById("settings-storage-desc"),
  btnConnectFolder: document.getElementById("btn-connect-folder"),
  btnDisconnectFolder: document.getElementById("btn-disconnect-folder"),
  statSize: document.getElementById("stat-size"),
  statFps: document.getElementById("stat-fps"),
  statDur: document.getElementById("stat-dur"),
  statNodes: document.getElementById("stat-nodes"),
  cueCount: document.getElementById("cue-count"),
  cueChips: document.getElementById("cue-chips"),
  symbolCount: document.getElementById("symbol-count"),
  symbolChips: document.getElementById("symbol-chips"),
  mermaidOut: document.getElementById("mermaid-out"),
  btnCopyMermaid: document.getElementById("btn-copy-mermaid"),
  docsLayout: document.getElementById("docs-layout"),
  docsTree: document.getElementById("docs-tree"),
  docsBreadcrumb: document.getElementById("docs-breadcrumb"),
  btnDocsIndex: document.getElementById("btn-docs-index"),
  btnDocsClose: document.getElementById("btn-docs-close"),
  docsSearch: document.getElementById("docs-search"),
  docsBody: document.getElementById("docs-body"),
  formatSelect: document.getElementById("format-select"),
  chkGuides: document.getElementById("chk-guides"),
  chkLoop: document.getElementById("chk-loop"),
  chkAutoplay: document.getElementById("chk-autoplay"),
  speedSelect: document.getElementById("speed-select"),
  rendererSelect: document.getElementById("renderer-select"),
  editorFontSelect: document.getElementById("editor-font-select"),
  chkLiveCompile: document.getElementById("chk-live-compile"),
  chkAutosuggest: document.getElementById("chk-autosuggest"),
  btnAudioLoad: document.getElementById("btn-audio-load"),
  btnAudioClear: document.getElementById("btn-audio-clear"),
  audioFileInput: document.getElementById("audio-file-input"),
  audioStatus: document.getElementById("audio-status"),
  exportProgress: document.getElementById("export-progress"),
  progFill: document.getElementById("prog-fill"),
  progText: document.getElementById("prog-text"),
  exportPopProgress: document.getElementById("export-pop-progress"),
  progFillPop: document.getElementById("prog-fill-pop"),
  progTextPop: document.getElementById("prog-text-pop"),
  btnDownloadSfgn: document.getElementById("btn-download-sfgn"),
  btnClearLocal: document.getElementById("btn-clear-local"),
  bootOverlay: document.getElementById("boot-overlay"),
  bootStatus: document.getElementById("boot-status"),
  snackbar: document.getElementById("snackbar"),
};

// Fail fast with an actionable message if a stale cached index.html is paired with this app.js.
if (
  !els.btnNavToggle ||
  !els.btnPrimarySwitch ||
  !els.navDrawer ||
  !els.viewTitle ||
  !els.codeEditor ||
  !els.canvas
) {
  if (els.bootStatus) {
    els.bootStatus.textContent = "Cached HTML is outdated — tap Reset Cache & Reload (or clear site data).";
  }
  const resetBtn = document.getElementById("boot-reset");
  if (resetBtn) resetBtn.classList.remove("hidden");
  throw new Error("SFGN Studio DOM mismatch: stale index.html cached");
}

// --- Runtime state ---
const canvas2dRenderer = new Canvas2DRenderer(els.canvas);
let gpuRenderer = null;
let renderer = canvas2dRenderer;
let activeRendererMode = "canvas2d";
const audioSync = new AudioSync(els.waveformCanvas);
let backend = null;
let meta = { title: "", width: 1920, height: 1080, fps: 60, duration: 5, cues: [] };
let starterScenes = [...STARTER_DEFAULTS];
let builtinLibs = [...BUILTIN_LIB_DEFAULTS];
let projectFilter = "all";
let libFilter = "all";
let currentView = "home";
let currentSceneName = "";
let explorerHistory = [];
const foldedBlocks = new Map();
let foldCounter = 0;
let currentTime = 0;
let playing = true;
let lastRafTs = 0;
let renderBusy = false;
let pendingRender = false;
let compileTimer = null;
let exportCancelled = false;
let sceneEpoch = 0;
let isSwitching = false;
let isBuffering = false;
let statusText = "Ready";
let toastTimer = null;

// --- Utility helpers ---
function isMobile() {
  return window.innerWidth <= 860;
}

function isLibraryId(val = currentSceneName) {
  return val.startsWith("locallib:") || val.startsWith("builtinlib:");
}

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function showToast(msg) {
  if (!els.snackbar) return;
  els.snackbar.textContent = msg;
  els.snackbar.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.snackbar.classList.add("hidden"), 2400);
}

function displaySceneName(val = currentSceneName) {
  if (!val) return "No file";
  return val.replace(/^(local|locallib|builtinlib):/, "");
}

function updateAppBarSubtitle() {
  const hasFile = !!currentSceneName;
  if (els.viewSubtitle) {
    if (!hasFile) {
      els.viewSubtitle.textContent = "No project open";
    } else {
      let tag = "Starter";
      if (currentSceneName.startsWith("local:")) tag = "Local";
      else if (currentSceneName.startsWith("locallib:")) tag = "Local Lib";
      else if (currentSceneName.startsWith("builtinlib:")) tag = "Built-in Lib";
      els.viewSubtitle.textContent = `${displaySceneName()} · ${tag} · ${statusText}`;
    }
  }
  if (els.editorFileLabel) {
    els.editorFileLabel.textContent = displaySceneName();
  }
  if (els.btnPrimarySwitch) {
    els.btnPrimarySwitch.classList.toggle("hidden", !hasFile);
  }
  if (els.btnExportToggle) {
    els.btnExportToggle.classList.toggle("hidden", !hasFile || isLibraryId());
  }
  if (els.btnConvertLib) {
    els.btnConvertLib.classList.toggle("hidden", !hasFile || isLibraryId());
  }
}

function setStatus(ok, text) {
  statusText = text;
  if (els.statusPill) {
    els.statusPill.textContent = text;
    els.statusPill.className = `status ${ok ? "ok" : "err"} desktop-only`;
  }
  if (els.statusDot) {
    els.statusDot.className = `dot ${ok ? "ok" : "err"}`;
    els.statusDot.title = text;
  }
  if (els.drawerStatusText) {
    els.drawerStatusText.textContent = text;
    els.drawerStatusText.className = `drawer-status ${ok ? "ok" : "err"}`;
  }
  updateAppBarSubtitle();
}

function showSceneLoading(label) {
  els.sceneLoadingText.textContent = label || "Loading…";
  els.sceneLoading.classList.remove("hidden");
}

function hideSceneLoading() {
  els.sceneLoading.classList.add("hidden");
}

function hideBootOverlay() {
  if (els.bootOverlay) els.bootOverlay.classList.add("fade-out");
}

// --- Navigation Drawer & View Routing ---
function setNavOpen(open) {
  document.body.dataset.navOpen = open ? "true" : "false";
  els.btnNavToggle.setAttribute("aria-expanded", open ? "true" : "false");
  if (!isMobile()) {
    settings.desktopNavOpen = open;
    saveSettings();
    requestAnimationFrame(() => {
      if (currentView === "preview" || currentView === "editor") {
        layoutCanvas();
        audioSync.draw(meta.duration);
        requestFrameRender();
      }
    });
  }
}

function toggleNav() {
  setNavOpen(document.body.dataset.navOpen !== "true");
}

function setView(view) {
  if (!VIEW_TITLES[view]) view = "home";
  if ((view === "editor" || view === "preview") && !currentSceneName) {
    view = "home";
  }
  currentView = view;
  document.body.dataset.view = view;
  els.viewTitle.textContent = VIEW_TITLES[view];

  document.querySelectorAll(".drawer-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === view);
  });

  // Update top-bar primary action pill: Preview <-> Edit
  if (view === "preview") {
    els.primarySwitchIcon.innerHTML = CODE_SVG.replace(/<svg[^>]*>|<\/svg>/g, "");
    els.primarySwitchIcon.setAttribute("fill", "none");
    els.primarySwitchIcon.setAttribute("stroke", "currentColor");
    els.primarySwitchIcon.setAttribute("stroke-width", "2.1");
    els.primarySwitchIcon.setAttribute("stroke-linecap", "round");
    els.primarySwitchIcon.setAttribute("stroke-linejoin", "round");
    els.primarySwitchLabel.textContent = "Edit";
    els.btnPrimarySwitch.title = "Open Animation Editor";
  } else {
    els.primarySwitchIcon.innerHTML = '<polygon points="7 4 20 12 7 20 7 4"/>';
    els.primarySwitchIcon.setAttribute("fill", "currentColor");
    els.primarySwitchIcon.removeAttribute("stroke");
    els.primarySwitchLabel.textContent = "Preview";
    els.btnPrimarySwitch.title = "Open live Preview";
  }
  updateAppBarSubtitle();

  // Show manual compile button on editor when live compile is off
  els.btnRun.classList.toggle("hidden", !(view === "editor" && !settings.liveCompile && !isLibraryId()));

  if (view !== "editor") {
    hideSuggestions();
    hideIntelHint();
  } else {
    requestAnimationFrame(() => syncEditorScroll());
  }

  if (view === "graph") scheduleSymbols(0);
  if (view === "projects") renderProjects();
  if (view === "libraries") renderLibraries();
  if (view === "preview" && settings.autoPlay && !playing && meta.duration > 0) {
    playing = true;
    setPlayIcon(true);
    audioSync.play(currentTime, parseFloat(settings.speed) || 1);
  }

  if (isMobile()) setNavOpen(false);

  requestAnimationFrame(() => {
    if (view === "preview" || (view === "editor" && !isMobile())) {
      layoutCanvas();
      audioSync.draw(meta.duration);
      requestFrameRender();
    }
  });
}

// --- Settings application ---
function applySettings() {
  els.formatSelect.value = settings.format;
  els.chkGuides.checked = !!settings.guides;
  els.safeGuides.classList.toggle("hidden", !settings.guides);
  if (els.btnGuidesInline) els.btnGuidesInline.classList.toggle("active", !!settings.guides);
  els.chkLoop.checked = !!settings.loop;
  els.chkAutoplay.checked = !!settings.autoPlay;
  els.speedSelect.value = String(settings.speed || "1");
  els.editorFontSelect.value = String(settings.fontSize || "12.5");
  document.documentElement.style.setProperty("--ed-size", `${settings.fontSize || "12.5"}px`);
  els.chkLiveCompile.checked = !!settings.liveCompile;
  els.chkAutosuggest.checked = !!settings.autoSuggest;
  els.btnRun.classList.toggle("hidden", !(currentView === "editor" && !settings.liveCompile));
  if (!settings.autoSuggest) hideSuggestions();
}

// --- Dimensions & Canvas ---
function activeDimensions() {
  const val = settings.format || "scene";
  if (val === "scene") {
    return { w: meta.width || 1920, h: meta.height || 1080, fps: meta.fps || 60 };
  }
  const [w, h, fps] = val.split("x").map(Number);
  return { w, h, fps };
}

function layoutCanvas() {
  const pane = els.canvasFrame.parentElement;
  if (!pane) return;
  const availW = pane.clientWidth;
  const availH = pane.clientHeight;
  if (availW < 20 || availH < 20) return;
  const { w, h } = activeDimensions();
  const scale = Math.min(availW / w, availH / h);
  const cssW = Math.max(1, Math.floor(w * scale));
  const cssH = Math.max(1, Math.floor(h * scale));
  els.canvasFrame.style.width = `${cssW}px`;
  els.canvasFrame.style.height = `${cssH}px`;
  renderer.resize(w, h, cssW, cssH, window.devicePixelRatio || 1);
}

// --- Editor Sync, Code Folding & Diagnostics ---
const FOLD_MARKER_RE = /^([ \t]*)# … \d+ line(?:s)? \[f(\d+)\]$/;

function getFullSource(text = els.codeEditor.value) {
  if (foldedBlocks.size === 0) return text;
  let out = text;
  // Repeat up to 4 passes so nested folds (e.g. seq: inside node) expand completely.
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    const lines = out.split("\n");
    const next = [];
    for (const line of lines) {
      const m = line.match(FOLD_MARKER_RE);
      if (m && foldedBlocks.has(m[2])) {
        next.push(foldedBlocks.get(m[2]));
        changed = true;
      } else {
        next.push(line);
      }
    }
    out = next.join("\n");
    if (!changed) break;
  }
  return out;
}

function findFoldRange(lines, idx) {
  const line = lines[idx];
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  // Already folded marker right below this header
  if (idx + 1 < lines.length && FOLD_MARKER_RE.test(lines[idx + 1])) {
    return { start: idx, end: idx + 1, folded: true, foldId: lines[idx + 1].match(FOLD_MARKER_RE)[2] };
  }
  // 1. Triple-quoted fenced block opening (e.g. "body": """anim)
  if (trimmed.includes('"""') && !/""".+"""/.test(trimmed)) {
    const startIndent = (line.match(/^[ \t]*/) || [""])[0].length;
    if (trimmed.endsWith('"""') && idx > 0) {
      // Closing fence — not a start
    } else {
      for (let j = idx + 1; j < lines.length; j++) {
        if (lines[j].trim() === '"""') {
          if (j - idx >= 2) return { start: idx, end: j - 1, folded: false, indent: " ".repeat(startIndent + 2) };
          break;
        }
      }
    }
  }
  // 2. Top-level node header (`>:` or `"name":`)
  const indentLen = (line.match(/^[ \t]*/) || [""])[0].length;
  if (indentLen === 0 && (trimmed === ">:" || /^"[^"]+":$/.test(trimmed))) {
    let end = idx;
    for (let j = idx + 1; j < lines.length; j++) {
      const jt = lines[j].trim();
      if (!jt) continue;
      const ji = (lines[j].match(/^[ \t]*/) || [""])[0].length;
      if (ji === 0 && (jt === ">:" || /^"[^"]+":$/.test(jt))) break;
      end = j;
    }
    if (end > idx) return { start: idx, end, folded: false, indent: "  " };
  }
  // 3. Indented sub-block (`seq:` or `par:`)
  if (/^(seq|par):$/.test(trimmed)) {
    let end = idx;
    for (let j = idx + 1; j < lines.length; j++) {
      const jt = lines[j].trim();
      if (!jt) continue;
      if (jt === '"""') break;
      const ji = (lines[j].match(/^[ \t]*/) || [""])[0].length;
      if (ji <= indentLen) break;
      end = j;
    }
    if (end > idx) return { start: idx, end, folded: false, indent: " ".repeat(indentLen + 2) };
  }
  return null;
}

function toggleFoldAtLine(idx) {
  const ed = els.codeEditor;
  const lines = ed.value.split("\n");
  const range = findFoldRange(lines, idx);
  if (!range) return;

  if (range.folded) {
    const body = foldedBlocks.get(range.foldId);
    foldedBlocks.delete(range.foldId);
    if (body !== undefined) {
      lines.splice(idx + 1, 1, ...body.split("\n"));
    }
  } else {
    const id = String(++foldCounter);
    const hidden = lines.slice(range.start + 1, range.end + 1);
    foldedBlocks.set(id, hidden.join("\n"));
    const label = hidden.length === 1 ? "1 line" : `${hidden.length} lines`;
    lines.splice(range.start + 1, hidden.length, `${range.indent}# … ${label} [f${id}]`);
  }
  const prevScroll = ed.scrollTop;
  ed.value = lines.join("\n");
  ed.scrollTop = prevScroll;
  syncEditorView();
  updateFoldAllButton();
}

function updateFoldAllButton() {
  if (!els.btnFoldToggle) return;
  const hasFolded = foldedBlocks.size > 0;
  els.btnFoldToggle.textContent = hasFolded ? "Unfold" : "Fold";
  els.btnFoldToggle.title = hasFolded ? "Unfold all folded blocks" : "Fold all top-level nodes";
}

function toggleFoldAll() {
  const ed = els.codeEditor;
  if (foldedBlocks.size > 0) {
    const prevScroll = ed.scrollTop;
    ed.value = getFullSource(ed.value);
    foldedBlocks.clear();
    ed.scrollTop = prevScroll;
    syncEditorView();
    updateFoldAllButton();
    return;
  }
  const lines = ed.value.split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    const indentLen = (line.match(/^[ \t]*/) || [""])[0].length;
    if (indentLen === 0 && (trimmed === ">:" || /^"[^"]+":$/.test(trimmed))) {
      const range = findFoldRange(lines, i);
      if (range && !range.folded) {
        const id = String(++foldCounter);
        const hidden = lines.slice(range.start + 1, range.end + 1);
        foldedBlocks.set(id, hidden.join("\n"));
        const label = hidden.length === 1 ? "1 line" : `${hidden.length} lines`;
        out.push(line, `  # … ${label} [f${id}]`);
        i = range.end;
        continue;
      }
    }
    out.push(line);
  }
  ed.value = out.join("\n");
  syncEditorView();
  updateFoldAllButton();
}

function renderFoldGutter(lines) {
  if (!els.foldGutter) return;
  const frag = document.createDocumentFragment();
  for (let i = 0; i < lines.length; i++) {
    const row = document.createElement("div");
    row.className = "fold-row";
    const range = findFoldRange(lines, i);
    if (range) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `fold-btn${range.folded ? " folded" : ""}`;
      btn.textContent = range.folded ? "▸" : "▾";
      btn.title = range.folded ? "Unfold block" : "Fold block";
      btn.addEventListener("pointerdown", (ev) => ev.preventDefault());
      btn.addEventListener("click", () => toggleFoldAtLine(i));
      row.appendChild(btn);
    }
    frag.appendChild(row);
  }
  els.foldGutter.innerHTML = "";
  els.foldGutter.appendChild(frag);
}

function syncEditorView() {
  const src = els.codeEditor.value;
  const lines = src.split("\n");
  let nums = "";
  for (let i = 1; i <= lines.length; i++) nums += `${i}\n`;
  els.lineNumbers.textContent = nums;
  els.highlightCode.innerHTML = highlightSfgn(src);
  renderFoldGutter(lines);
  updateFoldAllButton();
  syncEditorScroll();
}

function syncEditorScroll() {
  els.lineNumbers.scrollTop = els.codeEditor.scrollTop;
  if (els.foldGutter) els.foldGutter.scrollTop = els.codeEditor.scrollTop;
  els.highlightLayer.scrollTop = els.codeEditor.scrollTop;
  els.highlightLayer.scrollLeft = els.codeEditor.scrollLeft;
  if (els.intelSuggest && !els.intelSuggest.classList.contains("hidden")) {
    positionSuggestPopup();
  }
}

function renderErrors(errors) {
  els.diagList.innerHTML = "";
  if (!errors || errors.length === 0) {
    els.diagPanel.classList.add("hidden");
    return;
  }
  for (const e of errors) {
    const li = document.createElement("li");
    li.textContent = `[${e.stage}:${e.code}] L${e.line}:${e.col} — ${e.message}`;
    li.addEventListener("click", () => {
      setView("editor");
      jumpToLine(e.line);
    });
    els.diagList.appendChild(li);
  }
  els.diagPanel.classList.remove("hidden");
}

function jumpToLine(lineNo) {
  const lines = els.codeEditor.value.split("\n");
  let pos = 0;
  for (let i = 0; i < Math.min(lineNo - 1, lines.length); i++) {
    pos += lines[i].length + 1;
  }
  els.codeEditor.focus();
  els.codeEditor.setSelectionRange(pos, pos + (lines[lineNo - 1]?.length || 0));
}

function getCursorLineCol() {
  const pos = els.codeEditor.selectionStart || 0;
  const before = els.codeEditor.value.slice(0, pos);
  const lines = before.split("\n");
  return { line: lines.length, col: lines[lines.length - 1].length + 1, pos };
}

function updateCursorPos() {
  const { line, col } = getCursorLineCol();
  if (els.cursorPos) els.cursorPos.textContent = `Ln ${line}, Col ${col}`;
}

// --- In-process WASM / Bridge Code Intelligence Web Worker ---
let intelWorker = null;
let intelMode = "init";
const intelSeq = { complete: 0, hover: 0, definition: 0, symbols: 0 };
let hoverTimer = null;
let completeTimer = null;
let symbolsTimer = null;
let suggestItems = [];
let suggestIndex = 0;
const measureCtx = document.createElement("canvas").getContext("2d");

function isSourceVisible() {
  return currentView === "editor";
}

function hideSuggestions() {
  suggestItems = [];
  suggestIndex = 0;
  if (els.intelSuggest) {
    els.intelSuggest.classList.add("hidden");
    els.intelSuggest.innerHTML = "";
  }
}

function getCaretViewportRect() {
  const ed = els.codeEditor;
  const style = window.getComputedStyle(ed);
  const edRect = ed.getBoundingClientRect();
  const padL = parseFloat(style.paddingLeft) || 16;
  const padT = parseFloat(style.paddingTop) || 14;
  const fontSize = parseFloat(style.fontSize) || 12.5;
  const lineHeight = parseFloat(style.lineHeight) || fontSize * 1.6;
  measureCtx.font = `${style.fontWeight || "400"} ${style.fontSize} ${style.fontFamily}`;
  const charW = measureCtx.measureText("M").width || fontSize * 0.6;

  const pos = ed.selectionStart || 0;
  const before = ed.value.slice(0, pos);
  const lines = before.split("\n");
  const row = lines.length - 1;
  const rawColText = lines[row] || "";
  // Expand tabs to 2 spaces to match CSS `tab-size: 2`.
  const expanded = rawColText.replace(/\t/g, "  ");

  const left = edRect.left + padL + expanded.length * charW - ed.scrollLeft;
  const top = edRect.top + padT + row * lineHeight - ed.scrollTop;
  return { left, top, bottom: top + lineHeight, lineHeight };
}

function positionSuggestPopup() {
  const popup = els.intelSuggest;
  if (!popup || popup.classList.contains("hidden")) return;
  const caret = getCaretViewportRect();
  const vv = window.visualViewport;
  const vTop = vv ? vv.offsetTop : 0;
  const vLeft = vv ? vv.offsetLeft : 0;
  const vW = vv ? vv.width : window.innerWidth;
  const vH = vv ? vv.height : window.innerHeight;
  const vBottom = vTop + vH;
  const margin = 8;

  // Measure natural height with an upper bound before choosing below vs above.
  const spaceBelow = vBottom - caret.bottom - margin;
  const spaceAbove = caret.top - vTop - margin;
  const maxAllowed = Math.max(96, Math.min(216, Math.max(spaceBelow, spaceAbove)));
  popup.style.maxHeight = `${Math.floor(maxAllowed)}px`;

  const pRect = popup.getBoundingClientRect();
  const pW = pRect.width || Math.min(320, vW - margin * 2);
  const pH = pRect.height || Math.min(180, maxAllowed);

  let top;
  if (spaceBelow >= pH + 4 || spaceBelow >= spaceAbove) {
    top = caret.bottom + 4;
  } else {
    top = caret.top - pH - 4;
  }
  top = Math.max(vTop + margin, Math.min(vBottom - pH - margin, top));

  let left = caret.left;
  left = Math.max(vLeft + margin, Math.min(vLeft + vW - pW - margin, left));

  popup.style.top = `${Math.round(top)}px`;
  popup.style.left = `${Math.round(left)}px`;
}

function moveSuggestSelection(delta) {
  if (!suggestItems.length || !els.intelSuggest) return;
  suggestIndex = (suggestIndex + delta + suggestItems.length) % suggestItems.length;
  const rows = els.intelSuggest.querySelectorAll(".intel-chip");
  rows.forEach((r, i) => r.classList.toggle("selected", i === suggestIndex));
  rows[suggestIndex]?.scrollIntoView({ block: "nearest" });
}

function hideIntelHint() {
  if (els.intelHint) els.intelHint.classList.add("hidden");
  if (els.btnGotoDef) els.btnGotoDef.classList.add("hidden");
}

function sendIntel(type, line = 1, col = 1) {
  if (!intelWorker) return 0;
  const id = ++intelSeq[type];
  const src = type === "symbols" ? getFullSource() : els.codeEditor.value;
  intelWorker.postMessage({ id, type, src, line, col });
  return id;
}

function scheduleHover(delay = 120) {
  clearTimeout(hoverTimer);
  if (!isSourceVisible()) return;
  hoverTimer = setTimeout(() => {
    const { line, col } = getCursorLineCol();
    sendIntel("hover", line, col);
  }, delay);
}

function scheduleComplete(delay = 130) {
  clearTimeout(completeTimer);
  if (!isSourceVisible() || !settings.autoSuggest) return;
  completeTimer = setTimeout(() => {
    const { line, col } = getCursorLineCol();
    sendIntel("complete", line, col);
  }, delay);
}

function scheduleSymbols(delay = 220) {
  clearTimeout(symbolsTimer);
  symbolsTimer = setTimeout(() => sendIntel("symbols"), delay);
}

function requestDefinition() {
  const { line, col } = getCursorLineCol();
  sendIntel("definition", line, col);
}

function insertCompletion(item) {
  const ed = els.codeEditor;
  const val = ed.value;
  const pos = ed.selectionStart || 0;
  const endPos = ed.selectionEnd || pos;
  const lineStart = val.lastIndexOf("\n", pos - 1) + 1;
  const prefix = val.slice(lineStart, pos);

  let replaceLen = 0;
  if (item.kind === "easing" || item.kind === "prop") {
    const m = prefix.match(/[A-Za-z0-9_]*$/);
    replaceLen = m ? m[0].length : 0;
  } else if (item.kind === "portal") {
    const m = prefix.match(/[A-Za-z0-9_./-]*$/);
    replaceLen = m ? m[0].length : 0;
  } else if (item.kind === "param") {
    const m = prefix.match(/"?[A-Za-z0-9_]*$/);
    replaceLen = m ? (m[0].startsWith('"') ? m[0].length - 1 : m[0].length) : 0;
  } else {
    const m = prefix.match(/[A-Za-z0-9_>]*$/);
    replaceLen = m ? m[0].length : 0;
  }

  const start = pos - replaceLen;
  const insertText = item.insert ?? item.label ?? "";
  ed.value = val.slice(0, start) + insertText + val.slice(endPos);
  const nextCaret = start + insertText.length;
  ed.focus();
  ed.setSelectionRange(nextCaret, nextCaret);
  syncEditorView();
  updateCursorPos();
  persistIfLocal();
  hideSuggestions();
  if (settings.liveCompile) {
    clearTimeout(compileTimer);
    compileTimer = setTimeout(() => compileCurrent(false), 120);
  }
  scheduleHover(60);
  scheduleSymbols(220);
}

function renderSuggestions(items) {
  if (!els.intelSuggest) return;
  if (!isSourceVisible() || !Array.isArray(items) || items.length === 0) {
    hideSuggestions();
    return;
  }
  suggestItems = items.slice(0, 14);
  suggestIndex = 0;
  els.intelSuggest.innerHTML = "";
  suggestItems.forEach((item, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `intel-chip${idx === 0 ? " selected" : ""}`;
    btn.dataset.kind = item.kind || "item";
    btn.setAttribute("role", "option");
    btn.title = item.detail || item.label || "";
    btn.innerHTML = `<span class="intel-chip-kind">${escapeHtml(item.kind || "")}</span><span class="intel-chip-label">${escapeHtml(item.label || "")}</span><span class="intel-chip-detail">${escapeHtml(item.detail || "")}</span>`;
    btn.addEventListener("pointerdown", (ev) => ev.preventDefault());
    btn.addEventListener("click", () => insertCompletion(item));
    els.intelSuggest.appendChild(btn);
  });
  els.intelSuggest.classList.remove("hidden");
  positionSuggestPopup();
}

function renderHoverHint(data) {
  if (!els.intelHint || !els.intelHintText) return;
  if (!isSourceVisible() || !data || !data.found) {
    hideIntelHint();
    return;
  }
  const parts = [`<span class="intel-hint-title">${escapeHtml(data.title || "")}</span>`];
  if (data.detail) parts.push(`<span class="intel-hint-detail">${escapeHtml(data.detail)}</span>`);
  if (data.body) parts.push(`<span class="intel-hint-body">${escapeHtml(data.body)}</span>`);
  els.intelHintText.innerHTML = parts.join("");
  els.intelHintText.title = [data.title, data.detail, data.body].filter(Boolean).join(" — ");
  els.intelHint.classList.remove("hidden");
  if (els.btnGotoDef) els.btnGotoDef.classList.remove("hidden");
}

function renderSymbols(items) {
  if (!els.symbolChips || !els.symbolCount) return;
  const list = Array.isArray(items) ? items : [];
  els.symbolCount.textContent = `${list.length} symbol${list.length === 1 ? "" : "s"}`;
  els.symbolChips.innerHTML = "";
  if (list.length === 0) {
    const empty = document.createElement("span");
    empty.className = "pop-meta";
    empty.textContent = "No symbols found.";
    els.symbolChips.appendChild(empty);
    return;
  }
  for (const sym of list) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "symbol-chip";
    btn.innerHTML = `<span class="symbol-chip-kind">${escapeHtml(sym.kind || "node")}</span><span>${escapeHtml(sym.name || "")}</span><span class="symbol-chip-line">L${sym.line || 1}</span>`;
    btn.addEventListener("click", () => {
      setView("editor");
      jumpToLine(sym.line || 1);
      scheduleHover(60);
    });
    els.symbolChips.appendChild(btn);
  }
}

function updateRuntimeInfo() {
  if (!els.settingsRuntimeDesc) return;
  const eng = backend ? backend.mode : "Starting…";
  const intel = intelMode === "wasm" ? "WASM Worker" : intelMode === "bridge" ? "Server Worker" : "Initializing";
  els.settingsRuntimeDesc.textContent = `Engine: ${eng} · Code Intel: ${intel}`;
  if (els.settingsBackendBadge && backend) els.settingsBackendBadge.textContent = backend.mode;
}

function initIntelWorker() {
  if (typeof Worker === "undefined") return;
  try {
    intelWorker = new Worker("./intel-worker.js", { type: "module" });
  } catch {
    intelWorker = null;
    return;
  }
  intelWorker.addEventListener("message", (event) => {
    const { id, type, mode, data } = event.data || {};
    if (mode && mode !== intelMode) {
      intelMode = mode;
      if (els.intelModeLabel) {
        const tag = mode === "wasm" ? "WASM Intel" : "Bridge Intel";
        els.intelModeLabel.textContent = `${tag} · Ctrl+Space · F12`;
      }
      updateRuntimeInfo();
    }
    if (type === "init") return;
    if (id !== intelSeq[type]) return;
    if (type === "complete") {
      renderSuggestions(data);
    } else if (type === "hover") {
      renderHoverHint(data);
    } else if (type === "symbols") {
      renderSymbols(data);
    } else if (type === "definition") {
      if (!data || !data.found) {
        showToast("No definition at cursor");
        return;
      }
      if (data.external) {
        const sub = data.subpath ? `>"${data.subpath}"` : "";
        showToast(`Portal: ${data.external}${sub} (L${data.line || 1})`);
      } else if (data.line) {
        jumpToLine(data.line);
        showToast(`Jumped to ${data.target || "def"} (L${data.line})`);
        scheduleHover(60);
      }
    }
  });
  intelWorker.postMessage({ id: 0, type: "init" });
  syncLocalPortals();
}

function updateStorageLabels() {
  const label = store.storageModeLabel();
  const hasFolder = !!store.folderHandle;
  const canPick = supportsFolderPicker();
  for (const el of [els.libStorageDesc, els.settingsStorageDesc]) {
    if (el) el.textContent = label;
  }
  for (const btn of [els.btnLibConnectFolder, els.btnConnectFolder]) {
    if (!btn) continue;
    btn.textContent = hasFolder ? "Switch Folder…" : "Connect Folder…";
    btn.disabled = !canPick;
    btn.title = canPick ? "Sync scenes/ and lib/ with a local device folder" : "Folder picker not supported in this browser (OPFS active)";
  }
  for (const btn of [els.btnLibDisconnectFolder, els.btnDisconnectFolder]) {
    if (btn) btn.classList.toggle("hidden", !hasFolder);
  }
}

function syncLocalPortals() {
  const sources = store.getAllLocalSources();
  if (backend && typeof backend.setLocalSources === "function") {
    backend.setLocalSources(sources);
  }
  if (intelWorker) {
    intelWorker.postMessage({ type: "sync_sources", sources });
  }
  if (els.drawerProjCount) {
    els.drawerProjCount.textContent = String(starterScenes.length + store.list("scene").length);
  }
  if (els.drawerLibCount) {
    els.drawerLibCount.textContent = String(builtinLibs.length + store.list("lib").length);
  }
  updateStorageLabels();
}

// --- Playback & Timeline ---
function setPlayIcon(isPlaying) {
  els.btnPlay.innerHTML = isPlaying ? PAUSE_SVG : PLAY_SVG;
  els.btnPlay.setAttribute("aria-label", isPlaying ? "Pause" : "Play");
}

function renderGraphMeta() {
  els.statSize.textContent = `${Math.round(meta.width || 0)}×${Math.round(meta.height || 0)}`;
  els.statFps.textContent = `${Math.round(meta.fps || 0)}`;
  els.statDur.textContent = `${(meta.duration || 0).toFixed(2)}s`;
  els.statNodes.textContent = `${meta.nodeCount || 0}`;
  const cues = meta.cues || [];
  els.cueCount.textContent = `${cues.length} cue${cues.length === 1 ? "" : "s"}`;
  els.cueChips.innerHTML = "";
  if (cues.length === 0) {
    const empty = document.createElement("span");
    empty.className = "pop-meta";
    empty.textContent = "No cues defined in timeline.";
    els.cueChips.appendChild(empty);
    return;
  }
  for (const cue of cues) {
    const btn = document.createElement("button");
    btn.className = "cue-chip";
    btn.innerHTML = `<span>${cue.time.toFixed(2)}s</span>${escapeHtml(cue.label)}`;
    btn.addEventListener("click", () => {
      currentTime = cue.time;
      setView("preview");
      requestFrameRender();
    });
    els.cueChips.appendChild(btn);
  }
}

function renderCues() {
  els.cueTrack.innerHTML = "";
  const dur = Math.max(0.01, meta.duration || 1);
  for (const cue of meta.cues || []) {
    const pct = Math.max(0, Math.min(100, (cue.time / dur) * 100));
    const btn = document.createElement("button");
    btn.className = "cue-marker";
    btn.dataset.time = String(cue.time);
    btn.style.left = `${pct}%`;
    if (pct <= 6) btn.style.transform = "translateX(0%)";
    else if (pct >= 94) btn.style.transform = "translateX(-100%)";
    btn.textContent = cue.label;
    btn.title = `${cue.label} @ ${cue.time.toFixed(2)}s`;
    btn.addEventListener("click", () => {
      currentTime = cue.time;
      requestFrameRender();
    });
    els.cueTrack.appendChild(btn);
  }
}

function updateReadout() {
  const { fps } = activeDimensions();
  const dur = Math.max(0.01, meta.duration || 1);
  const pct = Math.max(0, Math.min(100, (currentTime / dur) * 100));
  const frame = Math.round(currentTime * fps);
  els.scrubber.max = String(meta.duration || 1);
  els.scrubber.value = String(currentTime);
  els.scrubProgress.style.width = `${pct}%`;
  els.scrubThumb.style.left = `${pct}%`;
  els.cueTrack.querySelectorAll(".cue-marker").forEach((m) => {
    const ct = parseFloat(m.dataset.time || "0");
    m.classList.toggle("active", Math.abs(currentTime - ct) <= 0.25);
  });
  els.timeReadout.textContent = isMobile()
    ? `${currentTime.toFixed(2)}s · F${frame}`
    : `${currentTime.toFixed(2)}s / ${(meta.duration || 0).toFixed(2)}s · F${frame}`;
}

function extractLibraryComponents(libSource) {
  const src = String(libSource || "");
  // Prefer the root block's explicit `> ["comp_a", "comp_b", ...]` list when present.
  const rootMatch = src.match(/^>:\s*\n(?:[ \t]+.*\n)*/m);
  if (rootMatch) {
    const childMatch = rootMatch[0].match(/>\s*\[([^\]]*)\]/);
    if (childMatch) {
      const names = [...childMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
      if (names.length > 0) return names;
    }
  }
  const top = [];
  for (const m of src.matchAll(/^"([^">\n]+)":\s*$/gm)) {
    if (!top.includes(m[1])) top.push(m[1]);
  }
  return top;
}

function buildLibraryPreviewScene(libPath, libSource) {
  const comps = extractLibraryComponents(libSource);
  const cols = Math.min(3, Math.max(1, comps.length));
  const rows = Math.max(1, Math.ceil(comps.length / cols));
  const cellW = 1920 / (cols + 1);
  const cellH = 820 / (rows + 1);
  const children = ["__lib_title"];
  const blocks = [
    `"__lib_title":\n  "kind": "text"\n  "at": [960, 76]\n  "value": "${libPath.replace(/"/g, "")} (${comps.length})"\n  "font": "mono bold 34"\n  "fill": "#e2e8f0"\n  "align": "center"`,
  ];
  comps.forEach((comp, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const x = Math.round(cellW * (c + 1));
    const y = Math.round(150 + cellH * (r + 1));
    const wrap = `__wrap_${i}`;
    const lbl = `__lbl_${i}`;
    children.push(wrap, lbl);
    blocks.push(
      `"${wrap}":\n  "kind": "group"\n  "at": [${x}, ${y}]\n  > <"${libPath}">"${comp}"`,
      `"${lbl}":\n  "kind": "text"\n  "at": [${x}, ${Math.min(1030, y + 145)}]\n  "value": "${comp.replace(/"/g, "")}"\n  "font": "mono 20"\n  "fill": "#94a3b8"\n  "align": "center"`,
    );
  });
  return `>:\n  "kind": "scene"\n  "title": "Library Preview"\n  "size": [1920, 1080]\n  "fps": 60\n  "bg": "#0b1120"\n  "duration": 2.0\n  > [${children.map((n) => `"${n}"`).join(", ")}]\n\n${blocks.join("\n\n")}\n`;
}

async function compileCurrent(resetTime = false, explicitEpoch = null) {
  if (!backend) return false;
  const epoch = explicitEpoch !== null ? explicitEpoch : ++sceneEpoch;
  const fullSrc = getFullSource();
  let sourceToCompile = fullSrc;
  if (isLibraryId()) {
    const libName = displaySceneName();
    const libPath = `lib/${libName}`;
    // Ensure the live edited buffer is registered for portal resolution when previewing a library.
    const merged = { ...store.getAllLocalSources(), [libPath]: fullSrc, [libName]: fullSrc };
    if (typeof backend.setLocalSources === "function") backend.setLocalSources(merged);
    sourceToCompile = buildLibraryPreviewScene(libPath, fullSrc);
  }
  const result = await backend.compile(sourceToCompile);
  if (epoch !== sceneEpoch || result.aborted) return false;
  if (result.bridgeMissing) {
    setStatus(false, "No WASM / anim-server");
    renderErrors([
      {
        stage: "bridge",
        code: "B001",
        line: 1,
        col: 1,
        message:
          "No engine reachable. Run `cargo run --release -p anim-server`, or run `./scripts/build-wasm.sh` when using a static server.",
      },
    ]);
    showToast("Run anim-server or build WASM");
    return false;
  }
  if (!result.ok) {
    setStatus(false, `${result.errors.length} error(s)`);
    renderErrors(result.errors);
    return false;
  }
  meta = result.meta;
  els.nodeCount.textContent = `${meta.nodeCount} nodes`;
  els.mermaidOut.textContent = meta.mermaid || "";
  renderGraphMeta();
  renderErrors([]);
  refreshExplorer();
  setStatus(true, `${meta.fps}fps · ${meta.duration.toFixed(1)}s`);
  if (resetTime) {
    currentTime = 0;
    lastRafTs = 0;
  }
  currentTime = Math.min(currentTime, meta.duration);
  layoutCanvas();
  renderCues();
  audioSync.draw(meta.duration);
  updateReadout();

  const { fps } = activeDimensions();
  const frame = await backend.renderFrame(currentTime, fps);
  if (epoch !== sceneEpoch || !frame) return false;
  isBuffering = false;
  renderer.render(frame);
  updateReadout();
  if (typeof backend.preloadAll === "function") {
    backend.preloadAll(meta.duration, fps);
  }
  return true;
}

async function requestFrameRender() {
  if (!backend || isSwitching) return;
  const epoch = sceneEpoch;
  const { fps } = activeDimensions();
  if (typeof backend.getCachedFrame === "function") {
    const cached = backend.getCachedFrame(currentTime, fps);
    if (cached) {
      if (epoch === sceneEpoch && !isSwitching) {
        renderer.render(cached);
        updateReadout();
      }
      return;
    }
  }
  if (renderBusy) {
    pendingRender = true;
    return;
  }
  renderBusy = true;
  try {
    const frame = await backend.renderFrame(currentTime, fps);
    if (epoch !== sceneEpoch || isSwitching || !frame) return;
    renderer.render(frame);
    updateReadout();
  } finally {
    renderBusy = false;
    if (pendingRender && !isSwitching && epoch === sceneEpoch) {
      pendingRender = false;
      requestFrameRender();
    } else {
      pendingRender = false;
    }
  }
}

function tick(ts) {
  if (!lastRafTs) lastRafTs = ts;
  const dt = Math.min(0.1, (ts - lastRafTs) / 1000);
  lastRafTs = ts;
  const canvasVisible = currentView === "preview" || (currentView === "editor" && !isMobile());
  if (playing && canvasVisible && !isSwitching && meta.duration > 0) {
    const speed = parseFloat(settings.speed) || 1;
    const { fps } = activeDimensions();
    let nextTime = currentTime + (isBuffering ? 1 / fps : dt) * speed;
    let wrapped = false;
    if (nextTime > meta.duration) {
      if (settings.loop) {
        nextTime = 0;
        wrapped = true;
      } else {
        currentTime = meta.duration;
        playing = false;
        isBuffering = false;
        audioSync.pause();
        setPlayIcon(false);
        requestFrameRender();
        requestAnimationFrame(tick);
        return;
      }
    }

    if (typeof backend?.getCachedFrame === "function") {
      const nextFrame = backend.getCachedFrame(nextTime, fps);
      if (!nextFrame) {
        if (!isBuffering) {
          isBuffering = true;
          audioSync.pause();
        }
        requestAnimationFrame(tick);
        return;
      }
      const resumed = isBuffering;
      isBuffering = false;
      currentTime = nextTime;
      if (wrapped) {
        audioSync.seek(0);
        audioSync.play(0, speed);
      } else if (resumed) {
        audioSync.play(currentTime, speed);
      }
      renderer.render(nextFrame);
      updateReadout();
    } else {
      isBuffering = false;
      currentTime = nextTime;
      if (wrapped) {
        audioSync.seek(0);
        audioSync.play(0, speed);
      }
      requestFrameRender();
    }
  }
  requestAnimationFrame(tick);
}

// --- Projects & Libraries Manager (WorkspaceStorage: localStorage + OPFS + optional folder) ---
function listLocalScenes() {
  return store.list("scene");
}

function persistIfLocal() {
  const full = getFullSource();
  if (currentSceneName.startsWith("local:")) {
    store.set("scene", currentSceneName.slice(6), full);
    syncLocalPortals();
  } else if (currentSceneName.startsWith("locallib:")) {
    store.set("lib", currentSceneName.slice(9), full);
    syncLocalPortals();
  }
}

async function convertProjectToLibrary(id, name, sourceOverride = null) {
  const src = sourceOverride !== null ? sourceOverride : await fetchSceneSource(id);
  if (src === null) return showToast("Could not read project");
  const defaultName = sanitizeSceneName(name, "my_lib.sfgn");
  const raw = window.prompt("Save as library name (stored in lib/):", defaultName);
  if (!raw) return;
  const libName = sanitizeSceneName(raw, "my_lib.sfgn");
  store.set("lib", libName, src);
  syncLocalPortals();
  renderLibraries();
  refreshExplorer();
  showToast(`Saved to lib/${libName}`);
}

async function resolvePortalInfo(rawPath) {
  const clean = rawPath
    .split("/")
    .filter((seg) => seg && seg !== "." && seg !== ".." && !seg.includes("\\"))
    .join("/");
  if (!clean) return { id: null, label: rawPath, text: null, tag: "Missing" };
  const base = clean.split("/").pop();
  const localLib = store.get("lib", base);
  if (localLib !== null) return { id: `locallib:${base}`, label: `lib/${base}`, text: localLib, tag: "Local Lib" };
  const localScene = store.get("scene", base);
  if (localScene !== null) return { id: `local:${base}`, label: base, text: localScene, tag: "Local" };
  if (builtinLibs.includes(base) || clean.startsWith("lib/")) {
    try {
      const r = await fetch(`/lib/${base}`, { cache: "no-store" });
      if (r.ok) return { id: `builtinlib:${base}`, label: `lib/${base}`, text: await r.text(), tag: "Built-in" };
    } catch {}
  }
  if (starterScenes.includes(base) || clean.startsWith("scenes/")) {
    try {
      const r = await fetch(`/scenes/${base}`, { cache: "no-store" });
      if (r.ok) return { id: base, label: base, text: await r.text(), tag: "Starter" };
    } catch {}
  }
  return { id: null, label: clean, text: null, tag: "Missing" };
}

async function refreshExplorer() {
  if (!els.explorerActiveFile || !els.explorerLinkedList) return;
  if (els.explorerBackWrap) {
    els.explorerBackWrap.classList.toggle("hidden", explorerHistory.length === 0);
  }
  els.explorerActiveFile.innerHTML = "";
  els.explorerLinkedList.innerHTML = "";
  if (!currentSceneName) return;

  const activeBtn = document.createElement("button");
  activeBtn.type = "button";
  activeBtn.className = "explorer-item active";
  let activeTag = "Starter";
  if (currentSceneName.startsWith("local:")) activeTag = "Local";
  else if (currentSceneName.startsWith("locallib:")) activeTag = "Local Lib";
  else if (currentSceneName.startsWith("builtinlib:")) activeTag = "Built-in";
  activeBtn.innerHTML = `<span class="explorer-item-dot"></span><span class="explorer-item-name">${escapeHtml(displaySceneName())}</span><span class="explorer-item-tag">${escapeHtml(activeTag)}</span>`;
  els.explorerActiveFile.appendChild(activeBtn);

  const portalRe = /<"([^"]+\.sfgn)">/g;
  const queue = [getFullSource()];
  const seen = new Set();
  const linked = [];
  while (queue.length > 0) {
    const src = queue.shift();
    for (const m of src.matchAll(portalRe)) {
      const raw = m[1].trim();
      if (!raw || seen.has(raw)) continue;
      seen.add(raw);
      const info = await resolvePortalInfo(raw);
      linked.push(info);
      if (info.text) queue.push(info.text);
    }
  }
  if (linked.length === 0) {
    const empty = document.createElement("div");
    empty.className = "explorer-empty";
    empty.textContent = "No linked libraries or portals.";
    els.explorerLinkedList.appendChild(empty);
    return;
  }
  for (const item of linked) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `explorer-item${item.id ? "" : " missing"}`;
    btn.innerHTML = `<span class="explorer-item-dot"></span><span class="explorer-item-name">${escapeHtml(item.label)}</span><span class="explorer-item-tag">${escapeHtml(item.tag)}</span>`;
    if (item.id) {
      btn.addEventListener("click", async () => {
        if (item.id !== currentSceneName) {
          explorerHistory.push(currentSceneName);
          await loadScene(item.id);
          setView("editor");
        }
      });
    } else {
      btn.title = "Portal target not found";
    }
    els.explorerLinkedList.appendChild(btn);
  }
}

function sanitizeSceneName(raw, fallback = "sketch.sfgn") {
  return sanitizeSfgnName(raw, fallback);
}

function firstPortalComponent(src) {
  const m = String(src || "").match(/^"([^">\n]+)":\s*$/m);
  return m ? m[1] : "component";
}

async function fetchSceneSource(val) {
  if (val.startsWith("local:")) {
    return store.get("scene", val.slice(6)) || NEW_SCENE_TEMPLATE;
  }
  if (val.startsWith("locallib:")) {
    return store.get("lib", val.slice(9)) || NEW_LIB_TEMPLATE;
  }
  if (val.startsWith("builtinlib:")) {
    const res = await fetch(`/lib/${val.slice(11)}`, { cache: "no-store" });
    if (!res.ok) return null;
    return res.text();
  }
  const res = await fetch(`/scenes/${val}`, { cache: "no-store" });
  if (!res.ok) return null;
  return res.text();
}

async function loadSceneList() {
  let files = [...STARTER_DEFAULTS];
  try {
    const res = await fetch("/api/scenes");
    if (res.ok) {
      const list = await res.json();
      if (Array.isArray(list) && list.length > 0) files = list;
    }
  } catch {
    // Use default starter list when offline.
  }
  let libs = [...BUILTIN_LIB_DEFAULTS];
  try {
    const res = await fetch("/api/libs");
    if (res.ok) {
      const list = await res.json();
      if (Array.isArray(list) && list.length > 0) libs = list;
    }
  } catch {
    // Use default built-in libs when offline.
  }
  starterScenes = files;
  builtinLibs = libs;
  syncLocalPortals();
  renderProjects();
  renderLibraries();
}

function renderProjects() {
  if (!els.projectsList) return;
  const locals = store.list("scene").map((name) => ({ id: `local:${name}`, name, isLocal: true }));
  const starters = starterScenes.map((name) => ({ id: name, name, isLocal: false }));
  let all = [...locals, ...starters];
  if (projectFilter === "local") all = locals;
  if (projectFilter === "starter") all = starters;

  els.projectsList.innerHTML = "";
  if (all.length === 0) {
    const empty = document.createElement("div");
    empty.className = "docs-empty";
    empty.textContent =
      projectFilter === "local"
        ? "No local projects yet. Tap + to create one or copy a starter scene."
        : "No projects found.";
    els.projectsList.appendChild(empty);
    return;
  }

  for (const item of all) {
    const isActive = item.id === currentSceneName;
    const card = document.createElement("div");
    card.className = `project-card${item.isLocal ? " local" : ""}${isActive ? " active" : ""}`;

    const top = document.createElement("div");
    top.className = "project-card-top";
    top.innerHTML = `
      <div class="project-icon">${FILE_SVG}</div>
      <div class="project-info">
        <div class="project-name">${escapeHtml(item.name)}</div>
        <div class="project-meta">
          <span class="tag-pill ${item.isLocal ? "local" : ""}">${item.isLocal ? "Local" : "Starter"}</span>
          ${isActive ? '<span class="tag-pill active">Active</span>' : ""}
        </div>
      </div>`;
    top.addEventListener("click", async () => {
      await loadScene(item.id);
      setView("editor");
    });

    const actions = document.createElement("div");
    actions.className = "project-actions";

    const btnOpen = document.createElement("button");
    btnOpen.className = "btn btn-accent";
    btnOpen.textContent = "Edit";
    btnOpen.addEventListener("click", async () => {
      await loadScene(item.id);
      setView("editor");
    });

    const btnPrev = document.createElement("button");
    btnPrev.className = "btn";
    btnPrev.textContent = "Preview";
    btnPrev.addEventListener("click", async () => {
      await loadScene(item.id);
      setView("preview");
    });

    const spacer = document.createElement("div");
    spacer.className = "spacer";

    const btnDup = document.createElement("button");
    btnDup.className = "btn btn-ghost";
    btnDup.textContent = item.isLocal ? "Copy" : "Fork";
    btnDup.title = "Copy into an editable local project";
    btnDup.addEventListener("click", async () => {
      const src = await fetchSceneSource(item.id);
      if (src === null) return showToast("Could not read scene");
      const base = item.name.replace(/\.sfgn$/, "") + "_copy.sfgn";
      const raw = window.prompt("New local project name:", base);
      if (!raw) return;
      const newName = sanitizeSceneName(raw);
      store.set("scene", newName, src);
      await loadSceneList(`local:${newName}`);
      await loadScene(`local:${newName}`);
      showToast(`Created ${newName}`);
    });

    const btnToLib = document.createElement("button");
    btnToLib.className = "btn btn-ghost";
    btnToLib.textContent = "To Lib";
    btnToLib.title = "Save a copy as a reusable library";
    btnToLib.addEventListener("click", () => convertProjectToLibrary(item.id, item.name));

    actions.append(btnOpen, btnPrev, spacer, btnToLib, btnDup);

    if (item.isLocal) {
      const btnRen = document.createElement("button");
      btnRen.className = "btn btn-ghost";
      btnRen.textContent = "Rename";
      btnRen.addEventListener("click", async () => {
        const raw = window.prompt("Rename project:", item.name);
        if (!raw) return;
        const newName = sanitizeSceneName(raw);
        if (newName === item.name) return;
        if (store.get("scene", newName) !== null) {
          return showToast("Name already exists");
        }
        store.rename("scene", item.name, newName);
        if (currentSceneName === item.id) currentSceneName = `local:${newName}`;
        await loadSceneList(currentSceneName);
        updateAppBarSubtitle();
        showToast(`Renamed to ${newName}`);
      });

      const btnDel = document.createElement("button");
      btnDel.className = "btn btn-ghost";
      btnDel.style.color = "var(--err)";
      btnDel.textContent = "Delete";
      btnDel.addEventListener("click", async () => {
        if (!window.confirm(`Delete local project "${item.name}"?`)) return;
        store.remove("scene", item.name);
        const fallback = currentSceneName === item.id ? starterScenes[0] : currentSceneName;
        await loadSceneList(fallback);
        if (currentSceneName === item.id && fallback) await loadScene(fallback);
        showToast(`Deleted ${item.name}`);
      });

      actions.append(btnRen, btnDel);
    }

    card.append(top, actions);
    els.projectsList.appendChild(card);
  }
}

function renderLibraries() {
  if (!els.librariesList) return;
  updateStorageLabels();
  const locals = store.list("lib").map((name) => ({ id: `locallib:${name}`, name, isLocal: true }));
  const builtins = builtinLibs.map((name) => ({ id: `builtinlib:${name}`, name, isLocal: false }));
  let all = [...locals, ...builtins];
  if (libFilter === "local") all = locals;
  if (libFilter === "builtin") all = builtins;

  els.librariesList.innerHTML = "";
  if (all.length === 0) {
    const empty = document.createElement("div");
    empty.className = "docs-empty";
    empty.textContent =
      libFilter === "local"
        ? "No local libraries yet. Tap + to create one or fork a built-in library."
        : "No libraries found.";
    els.librariesList.appendChild(empty);
    return;
  }

  for (const item of all) {
    const isActive = item.id === currentSceneName;
    const card = document.createElement("div");
    card.className = `project-card${item.isLocal ? " local" : ""}${isActive ? " active" : ""}`;

    const top = document.createElement("div");
    top.className = "project-card-top";
    top.innerHTML = `
      <div class="project-icon">${CODE_SVG}</div>
      <div class="project-info">
        <div class="project-name">lib/${escapeHtml(item.name)}</div>
        <div class="project-meta">
          <span class="tag-pill ${item.isLocal ? "local" : ""}">${item.isLocal ? "Local Lib" : "Built-in"}</span>
          ${isActive ? '<span class="tag-pill active">Open</span>' : ""}
        </div>
      </div>`;
    top.addEventListener("click", async () => {
      await loadScene(item.id);
      setView("editor");
    });

    const actions = document.createElement("div");
    actions.className = "project-actions";

    const btnOpen = document.createElement("button");
    btnOpen.className = "btn btn-accent";
    btnOpen.textContent = "Edit";
    btnOpen.addEventListener("click", async () => {
      await loadScene(item.id);
      setView("editor");
    });

    const btnPrevLib = document.createElement("button");
    btnPrevLib.className = "btn";
    btnPrevLib.textContent = "Preview";
    btnPrevLib.title = "Preview exported library components";
    btnPrevLib.addEventListener("click", async () => {
      await loadScene(item.id);
      setView("preview");
    });

    const btnPortal = document.createElement("button");
    btnPortal.className = "btn btn-ghost";
    btnPortal.textContent = "Portal";
    btnPortal.title = "Copy portal import snippet";
    btnPortal.addEventListener("click", async () => {
      const src = await fetchSceneSource(item.id);
      const comp = firstPortalComponent(src);
      copyText(`<\"lib/${item.name}\">\"${comp}\"`);
    });

    const spacer = document.createElement("div");
    spacer.className = "spacer";

    const btnDup = document.createElement("button");
    btnDup.className = "btn btn-ghost";
    btnDup.textContent = item.isLocal ? "Copy" : "Fork";
    btnDup.addEventListener("click", async () => {
      const src = await fetchSceneSource(item.id);
      if (src === null) return showToast("Could not read library");
      const base = item.name.replace(/\.sfgn$/, "") + "_custom.sfgn";
      const raw = window.prompt("New local library name:", base);
      if (!raw) return;
      const newName = sanitizeSceneName(raw, "my_lib.sfgn");
      store.set("lib", newName, src);
      syncLocalPortals();
      renderLibraries();
      await loadScene(`locallib:${newName}`);
      setView("editor");
      showToast(`Created lib/${newName}`);
    });

    actions.append(btnOpen, btnPrevLib, spacer, btnPortal, btnDup);

    if (item.isLocal) {
      const btnRen = document.createElement("button");
      btnRen.className = "btn btn-ghost";
      btnRen.textContent = "Rename";
      btnRen.addEventListener("click", async () => {
        const raw = window.prompt("Rename library:", item.name);
        if (!raw) return;
        const newName = sanitizeSceneName(raw, "my_lib.sfgn");
        if (newName === item.name) return;
        if (store.get("lib", newName) !== null) return showToast("Name already exists");
        store.rename("lib", item.name, newName);
        if (currentSceneName === item.id) currentSceneName = `locallib:${newName}`;
        syncLocalPortals();
        renderLibraries();
        updateAppBarSubtitle();
        showToast(`Renamed to lib/${newName}`);
      });

      const btnDel = document.createElement("button");
      btnDel.className = "btn btn-ghost";
      btnDel.style.color = "var(--err)";
      btnDel.textContent = "Delete";
      btnDel.addEventListener("click", async () => {
        if (!window.confirm(`Delete local library "lib/${item.name}"?`)) return;
        store.remove("lib", item.name);
        syncLocalPortals();
        renderLibraries();
        if (currentSceneName === item.id) {
          await loadScene(starterScenes[0]);
        }
        showToast(`Deleted lib/${item.name}`);
      });

      actions.append(btnRen, btnDel);
    }

    card.append(top, actions);
    els.librariesList.appendChild(card);
  }
}

async function createNewLibrary() {
  const raw = window.prompt("New library name (e.g. widgets.sfgn):", "widgets.sfgn");
  if (!raw) return;
  const name = sanitizeSceneName(raw, "widgets.sfgn");
  store.set("lib", name, NEW_LIB_TEMPLATE);
  syncLocalPortals();
  renderLibraries();
  await loadScene(`locallib:${name}`);
  setView("editor");
  showToast(`Created lib/${name}`);
}

async function connectLocalFolder() {
  try {
    const res = await store.connectFolder();
    await loadSceneList(currentSceneName);
    showToast(`Connected "${res.name}" (${res.imported} synced)`);
  } catch (err) {
    if (err && err.name === "AbortError") return;
    showToast(err?.message || "Could not connect folder");
  }
}

function disconnectLocalFolder() {
  store.disconnectFolder();
  updateStorageLabels();
  showToast("Disconnected folder (OPFS remains active)");
}

async function loadScene(val) {
  const epoch = ++sceneEpoch;
  isSwitching = true;
  isBuffering = false;
  pendingRender = false;
  renderBusy = false;
  clearTimeout(compileTimer);
  if (backend && typeof backend.cancelInFlight === "function") {
    backend.cancelInFlight();
  }
  audioSync.pause();
  audioSync.seek(0);
  currentTime = 0;
  lastRafTs = 0;
  currentSceneName = val;
  foldedBlocks.clear();
  updateAppBarSubtitle();
  showSceneLoading(`Loading ${displaySceneName(val)}…`);

  try {
    const source = await fetchSceneSource(val);
    if (epoch !== sceneEpoch) return;
    if (source === null) {
      setStatus(false, `Missing ${val}`);
      return;
    }
    els.codeEditor.value = source;
    syncEditorView();
    hideSuggestions();
    hideIntelHint();
    scheduleSymbols(0);
    refreshExplorer();
    await compileCurrent(true, epoch);
  } finally {
    if (epoch === sceneEpoch) {
      isSwitching = false;
      isBuffering = false;
      lastRafTs = 0;
      hideSceneLoading();
      renderProjects();
      renderLibraries();
      if (playing && (currentView === "preview" || !isMobile())) {
        audioSync.play(currentTime, parseFloat(settings.speed) || 1);
      }
    }
  }
}

async function createNewScene() {
  const raw = window.prompt("New project name (e.g. demo.sfgn):", "sketch.sfgn");
  if (!raw) return;
  const name = sanitizeSceneName(raw);
  store.set("scene", name, NEW_SCENE_TEMPLATE);
  explorerHistory = [];
  await loadSceneList();
  await loadScene(`local:${name}`);
  setView("editor");
  showToast(`Created ${name}`);
}

function downloadSfgn() {
  if (!currentSceneName) return showToast("Open a project or library first");
  const base = displaySceneName() || "scene.sfgn";
  const blob = new Blob([getFullSource()], { type: "text/plain;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = base;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  showToast(`Saved ${base}`);
}

// --- Export Helpers ---
function sceneBaseName() {
  return currentSceneName.replace(/^local:/, "").replace(/\.sfgn$/, "") || "scene";
}

function setExportProgress(active, done = 0, total = 1) {
  els.exportProgress.classList.toggle("hidden", !active);
  els.exportPopProgress.classList.toggle("hidden", !active);
  if (active) {
    const pct = Math.min(100, Math.round((done / Math.max(1, total)) * 100));
    const label = `${done} / ${total} (${pct}%)`;
    els.progFill.style.width = `${pct}%`;
    els.progText.textContent = label;
    els.progFillPop.style.width = `${pct}%`;
    els.progTextPop.textContent = label;
  }
}

async function exportSnapshotPng() {
  if (!backend) return;
  const { w, h, fps } = activeDimensions();
  const off = document.createElement("canvas");
  off.width = w;
  off.height = h;
  const r = new Canvas2DRenderer(off);
  r.resize(w, h, w, h, 1);
  const frame = await backend.renderFrame(currentTime, fps);
  r.render(frame);
  const link = document.createElement("a");
  link.download = `${sceneBaseName()}_f${Math.round(currentTime * fps)}.png`;
  link.href = off.toDataURL("image/png");
  link.click();
  showToast("Saved PNG frame");
}

async function runExport(kind) {
  if (!backend) return;
  exportCancelled = false;
  playing = false;
  audioSync.pause();
  setPlayIcon(false);
  const dims = activeDimensions();
  const baseName = sceneBaseName();

  if (kind === "png") {
    await exportSnapshotPng();
    return;
  }
  if (kind === "cues") {
    exportCuesManifest(meta, baseName, dims);
    showToast("Saved cues JSON");
    return;
  }

  try {
    setExportProgress(true, 0, Math.max(1, Math.round((meta.duration || 1) * dims.fps)));
    const ok =
      kind === "zip"
        ? await exportFramesZip({
            backend,
            meta,
            dims,
            baseName,
            onProgress: (d, t) => setExportProgress(true, d, t),
            isCancelled: () => exportCancelled,
          })
        : await exportWebmClip({
            backend,
            meta,
            dims,
            baseName,
            onProgress: (d, t) => setExportProgress(true, d, t),
            isCancelled: () => exportCancelled,
          });
    showToast(ok ? (kind === "zip" ? "Saved frames ZIP" : "Saved WebM clip") : "Export cancelled");
  } catch (err) {
    showToast(err.message || "Export failed");
  } finally {
    setExportProgress(false);
  }
}

// --- Renderer switching ---
async function switchRenderer(mode) {
  if (mode === activeRendererMode) return;
  if (mode === "webgpu") {
    try {
      if (!gpuRenderer) {
        gpuRenderer = new WebGPURenderer(els.canvasGpu, els.canvasTextOverlay);
        await gpuRenderer.init();
      }
      activeRendererMode = "webgpu";
      renderer = gpuRenderer;
      els.canvas.classList.add("hidden");
      els.canvasGpu.classList.remove("hidden");
      els.canvasTextOverlay.classList.remove("hidden");
      showToast("Switched to WebGPU SDF");
    } catch (err) {
      gpuRenderer = null;
      activeRendererMode = "canvas2d";
      renderer = canvas2dRenderer;
      els.rendererSelect.value = "canvas2d";
      els.canvas.classList.remove("hidden");
      els.canvasGpu.classList.add("hidden");
      els.canvasTextOverlay.classList.add("hidden");
      showToast(err.message || "WebGPU unavailable");
      return;
    }
  } else {
    activeRendererMode = "canvas2d";
    renderer = canvas2dRenderer;
    els.canvas.classList.remove("hidden");
    els.canvasGpu.classList.add("hidden");
    els.canvasTextOverlay.classList.add("hidden");
    showToast("Switched to Canvas 2D");
  }
  els.rendererSelect.value = activeRendererMode;
  layoutCanvas();
  requestFrameRender();
}

// --- Rustdoc-style Documentation Explorer ---
let docModId = null;   // null = crate root overview
let docItemId = null;  // null = module index

const PRIMITIVE_SVGS = {
  circle: `<svg viewBox="0 0 320 140" xmlns="http://www.w3.org/2000/svg">
    <circle cx="160" cy="70" r="46" fill="rgba(56,189,248,0.16)" stroke="#334155" stroke-width="2" stroke-dasharray="4 4"/>
    <path d="M160 24 A46 46 0 1 1 114 70" fill="none" stroke="#38bdf8" stroke-width="4" stroke-linecap="round"/>
    <line x1="160" y1="70" x2="206" y2="70" stroke="#fde68a" stroke-width="1.6"/>
    <circle cx="160" cy="70" r="3" fill="#fde68a"/>
    <text x="180" y="63" fill="#fde68a" font-family="monospace" font-size="12">r</text>
    <text x="160" y="15" fill="#94a3b8" font-family="monospace" font-size="10" text-anchor="middle">-90° (draw start)</text>
    <text x="160" y="132" fill="#94a3b8" font-family="monospace" font-size="10" text-anchor="middle">at: [x, y]</text>
  </svg>`,
  rect: `<svg viewBox="0 0 320 140" xmlns="http://www.w3.org/2000/svg">
    <rect x="85" y="34" width="150" height="72" rx="14" fill="rgba(56,189,248,0.14)" stroke="#38bdf8" stroke-width="2.5"/>
    <circle cx="160" cy="70" r="3" fill="#fde68a"/>
    <text x="160" y="88" fill="#fde68a" font-family="monospace" font-size="10" text-anchor="middle">center</text>
    <circle cx="85" cy="34" r="3" fill="#34d399"/>
    <text x="78" y="26" fill="#34d399" font-family="monospace" font-size="10" text-anchor="end">tl</text>
    <text x="160" y="24" fill="#94a3b8" font-family="monospace" font-size="11" text-anchor="middle">size: [w, h]</text>
    <text x="242" y="45" fill="#94a3b8" font-family="monospace" font-size="10">radius</text>
  </svg>`,
  line: `<svg viewBox="0 0 320 140" xmlns="http://www.w3.org/2000/svg">
    <line x1="56" y1="92" x2="264" y2="48" stroke="#38bdf8" stroke-width="3.5" stroke-linecap="round"/>
    <circle cx="56" cy="92" r="4.5" fill="#fde68a"/>
    <circle cx="264" cy="48" r="4.5" fill="#34d399"/>
    <text x="56" y="114" fill="#fde68a" font-family="monospace" font-size="11" text-anchor="middle">from</text>
    <text x="264" y="36" fill="#34d399" font-family="monospace" font-size="11" text-anchor="middle">to</text>
    <text x="160" y="92" fill="#94a3b8" font-family="monospace" font-size="10" text-anchor="middle">draw: 0.0 → 1.0</text>
  </svg>`,
  path: `<svg viewBox="0 0 320 140" xmlns="http://www.w3.org/2000/svg">
    <line x1="48" y1="100" x2="112" y2="26" stroke="#475569" stroke-width="1.2" stroke-dasharray="3 3"/>
    <line x1="272" y1="100" x2="208" y2="26" stroke="#475569" stroke-width="1.2" stroke-dasharray="3 3"/>
    <path d="M48 100 C112 26, 208 26, 272 100" fill="none" stroke="#34d399" stroke-width="3.5" stroke-linecap="round"/>
    <circle cx="48" cy="100" r="4" fill="#fde68a"/>
    <circle cx="272" cy="100" r="4" fill="#fde68a"/>
    <circle cx="112" cy="26" r="3.5" fill="#38bdf8"/>
    <circle cx="208" cy="26" r="3.5" fill="#38bdf8"/>
    <text x="48" y="120" fill="#fde68a" font-family="monospace" font-size="10" text-anchor="middle">from</text>
    <text x="272" y="120" fill="#fde68a" font-family="monospace" font-size="10" text-anchor="middle">to</text>
    <text x="112" y="16" fill="#38bdf8" font-family="monospace" font-size="10" text-anchor="middle">c1</text>
    <text x="208" y="16" fill="#38bdf8" font-family="monospace" font-size="10" text-anchor="middle">c2</text>
  </svg>`,
  arc: `<svg viewBox="0 0 320 140" xmlns="http://www.w3.org/2000/svg">
    <circle cx="160" cy="70" r="44" fill="none" stroke="#1e293b" stroke-width="6"/>
    <path d="M160 26 A44 44 0 1 1 116 70" fill="none" stroke="#38bdf8" stroke-width="6" stroke-linecap="round"/>
    <circle cx="160" cy="70" r="3" fill="#fde68a"/>
    <line x1="160" y1="70" x2="160" y2="26" stroke="#475569" stroke-width="1.2" stroke-dasharray="3 3"/>
    <text x="160" y="15" fill="#fde68a" font-family="monospace" font-size="10" text-anchor="middle">start: -90°</text>
    <text x="234" y="74" fill="#38bdf8" font-family="monospace" font-size="10">sweep: 270°</text>
    <text x="160" y="132" fill="#94a3b8" font-family="monospace" font-size="10" text-anchor="middle">r</text>
  </svg>`,
  text: `<svg viewBox="0 0 320 140" xmlns="http://www.w3.org/2000/svg">
    <line x1="60" y1="70" x2="260" y2="70" stroke="#334155" stroke-width="1.2" stroke-dasharray="4 4"/>
    <text x="160" y="70" fill="#f1f5f9" font-family="monospace" font-size="22" font-weight="700" text-anchor="middle" dominant-baseline="middle">val = 42</text>
    <circle cx="160" cy="70" r="3.5" fill="#fde68a"/>
    <text x="160" y="106" fill="#94a3b8" font-family="monospace" font-size="10" text-anchor="middle">align: "center" · middle baseline</text>
  </svg>`,
  group: `<svg viewBox="0 0 320 140" xmlns="http://www.w3.org/2000/svg">
    <rect x="64" y="24" width="192" height="92" rx="12" fill="rgba(56,189,248,0.06)" stroke="#38bdf8" stroke-width="1.5" stroke-dasharray="5 4"/>
    <circle cx="122" cy="70" r="22" fill="rgba(52,211,153,0.22)" stroke="#34d399" stroke-width="2"/>
    <rect x="164" y="50" width="66" height="40" rx="8" fill="rgba(251,191,36,0.18)" stroke="#fbbf24" stroke-width="2"/>
    <text x="160" y="16" fill="#7dd3fc" font-family="monospace" font-size="10" text-anchor="middle">group (push / pop transform)</text>
    <text x="160" y="132" fill="#94a3b8" font-family="monospace" font-size="10" text-anchor="middle">children inherit at, scale, rotate, alpha</text>
  </svg>`,
};

async function copyText(text, btn) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      const prev = btn.textContent;
      btn.textContent = "Copied";
      setTimeout(() => (btn.textContent = prev), 1200);
    }
    showToast("Copied to clipboard");
  } catch {
    showToast("Clipboard unavailable");
  }
}

function flatDocItems() {
  const list = [];
  for (const mod of DOC_MODULES) {
    for (const item of mod.items) {
      list.push({ mod, item });
    }
  }
  return list;
}

function openDoc(modId = null, itemId = null) {
  docModId = modId;
  docItemId = itemId;
  if (isMobile() && els.docsLayout) {
    els.docsLayout.dataset.docsNav = "closed";
  }
  renderDocs();
  const reader = document.getElementById("docs-reader");
  if (reader) reader.scrollTop = 0;
}

function renderDocsTree(query) {
  if (!els.docsTree) return;
  els.docsTree.innerHTML = "";

  const homeBtn = document.createElement("button");
  homeBtn.type = "button";
  homeBtn.className = `docs-tree-mod${!docModId && !query ? " active" : ""}`;
  homeBtn.innerHTML = `<span>Overview</span><span class="docs-tree-mod-count">${DOC_MODULES.length} mods</span>`;
  homeBtn.addEventListener("click", () => {
    if (els.docsSearch) els.docsSearch.value = "";
    openDoc(null, null);
  });
  els.docsTree.appendChild(homeBtn);

  let matches = 0;
  for (const mod of DOC_MODULES) {
    const filteredItems = mod.items.filter((it) => {
      if (!query) return true;
      const hay = [mod.name, it.name, it.kind, it.sig || "", it.summary || "", it.desc || "", ...(it.params || []).flat()]
        .join(" ")
        .toLowerCase();
      return hay.includes(query);
    });
    if (query && filteredItems.length === 0) continue;
    matches += filteredItems.length;

    const grp = document.createElement("div");
    grp.className = "docs-tree-group";

    const modBtn = document.createElement("button");
    modBtn.type = "button";
    modBtn.className = `docs-tree-mod${docModId === mod.id && !docItemId ? " active" : ""}`;
    modBtn.innerHTML = `<span>mod ${escapeHtml(mod.name)}</span><span class="docs-tree-mod-count">${filteredItems.length}</span>`;
    modBtn.addEventListener("click", () => openDoc(mod.id, null));
    grp.appendChild(modBtn);

    const expanded = Boolean(query) || docModId === mod.id || mod.id === "primitives";
    if (expanded) {
      const itemsWrap = document.createElement("div");
      itemsWrap.className = "docs-tree-items";
      for (const it of filteredItems) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `docs-tree-item${docModId === mod.id && docItemId === it.id ? " active" : ""}`;
        btn.innerHTML = `<span class="doc-kind" data-kind="${escapeHtml(it.kind)}">${escapeHtml(it.kind)}</span><span>${escapeHtml(it.name)}</span>`;
        btn.addEventListener("click", () => openDoc(mod.id, it.id));
        itemsWrap.appendChild(btn);
      }
      grp.appendChild(itemsWrap);
    }

    els.docsTree.appendChild(grp);
  }

  if (query && matches === 0) {
    const empty = document.createElement("div");
    empty.className = "docs-empty";
    empty.textContent = `No matches for "${query}"`;
    els.docsTree.appendChild(empty);
  }
}

function renderDocsBreadcrumb(mod, item) {
  if (!els.docsBreadcrumb) return;
  els.docsBreadcrumb.innerHTML = "";
  const rootBtn = document.createElement("button");
  rootBtn.type = "button";
  rootBtn.className = mod ? "docs-crumb-link" : "docs-crumb-cur";
  rootBtn.textContent = "sfgn_animator";
  rootBtn.addEventListener("click", () => openDoc(null, null));
  els.docsBreadcrumb.appendChild(rootBtn);

  if (mod) {
    const sep1 = document.createElement("span");
    sep1.textContent = "::";
    const modBtn = document.createElement("button");
    modBtn.type = "button";
    modBtn.className = item ? "docs-crumb-link" : "docs-crumb-cur";
    modBtn.textContent = mod.name;
    modBtn.addEventListener("click", () => openDoc(mod.id, null));
    els.docsBreadcrumb.append(sep1, modBtn);
  }
  if (item) {
    const sep2 = document.createElement("span");
    sep2.textContent = "::";
    const cur = document.createElement("span");
    cur.className = "docs-crumb-cur";
    cur.textContent = item.name;
    els.docsBreadcrumb.append(sep2, cur);
  }
}

function appendIndexList(container, heading, rows) {
  const sec = document.createElement("section");
  const h = document.createElement("h3");
  h.className = "docs-section-title";
  h.textContent = heading;
  sec.appendChild(h);
  const list = document.createElement("div");
  list.className = "docs-index-list";
  for (const r of rows) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "docs-index-row";
    btn.innerHTML = `<span class="docs-index-name"><span class="doc-kind" data-kind="${escapeHtml(r.kind)}">${escapeHtml(r.kind)}</span><span>${escapeHtml(r.name)}</span></span><span class="docs-index-desc">${escapeHtml(r.summary)}</span>`;
    btn.addEventListener("click", r.onClick);
    list.appendChild(btn);
  }
  sec.appendChild(list);
  container.appendChild(sec);
}

function renderDocs() {
  if (!els.docsBody) return;
  const query = (els.docsSearch?.value || "").trim().toLowerCase();
  renderDocsTree(query);

  const mod = DOC_MODULES.find((m) => m.id === docModId) || null;
  const item = mod ? mod.items.find((it) => it.id === docItemId) || null : null;
  renderDocsBreadcrumb(mod, item);

  els.docsBody.innerHTML = "";

  // 1. Crate overview
  if (!mod) {
    const title = document.createElement("h2");
    title.className = "docs-page-title";
    title.innerHTML = `<span class="doc-kind" data-kind="struct">crate</span><span>sfgn_animator</span>`;
    const lead = document.createElement("p");
    lead.className = "docs-lead";
    lead.textContent =
      "Reference documentation for the SFGN Animator format, visual primitives, timeline DSL, expressions, HTTP bridge API, WebAssembly ABI, and CLI.";
    els.docsBody.append(title, lead);

    appendIndexList(
      els.docsBody,
      "Modules",
      DOC_MODULES.map((m) => ({
        kind: "mod",
        name: m.name,
        summary: `${m.summary} (${m.items.length} items)`,
        onClick: () => openDoc(m.id, null),
      })),
    );
    return;
  }

  // 2. Module index page
  if (!item) {
    const title = document.createElement("h2");
    title.className = "docs-page-title";
    title.innerHTML = `<span class="doc-kind" data-kind="struct">mod</span><span>${escapeHtml(mod.name)}</span>`;
    const lead = document.createElement("p");
    lead.className = "docs-lead";
    lead.textContent = mod.description || mod.summary;
    els.docsBody.append(title, lead);

    appendIndexList(
      els.docsBody,
      "Items",
      mod.items.map((it) => ({
        kind: it.kind,
        name: it.name,
        summary: it.summary,
        onClick: () => openDoc(mod.id, it.id),
      })),
    );
    return;
  }

  // 3. Dedicated item page
  const title = document.createElement("h2");
  title.className = "docs-page-title";
  title.innerHTML = `<span class="doc-kind" data-kind="${escapeHtml(item.kind)}">${escapeHtml(item.kind)}</span><span>${escapeHtml(item.name)}</span>`;
  els.docsBody.appendChild(title);

  if (item.sig) {
    const sig = document.createElement("pre");
    sig.className = "docs-sig";
    sig.textContent = item.sig;
    els.docsBody.appendChild(sig);
  }

  const desc = document.createElement("p");
  desc.className = "docs-lead";
  desc.textContent = item.desc || item.summary;
  els.docsBody.appendChild(desc);

  if (item.diagram && PRIMITIVE_SVGS[item.diagram]) {
    const sec = document.createElement("section");
    const h = document.createElement("h3");
    h.className = "docs-section-title";
    h.textContent = "Geometry";
    const card = document.createElement("div");
    card.className = "docs-diagram-card";
    card.innerHTML = PRIMITIVE_SVGS[item.diagram];
    sec.append(h, card);
    els.docsBody.appendChild(sec);
  }

  if (Array.isArray(item.params) && item.params.length > 0) {
    const sec = document.createElement("section");
    const h = document.createElement("h3");
    h.className = "docs-section-title";
    h.textContent = "Parameters & Fields";
    const table = document.createElement("div");
    table.className = "docs-params-table";
    for (const [name, ty, pDesc] of item.params) {
      const row = document.createElement("div");
      row.className = "docs-param-row";
      row.innerHTML = `<span class="docs-param-name">${escapeHtml(name)}</span><span class="docs-param-type">${escapeHtml(ty)}</span><span class="docs-param-desc">${escapeHtml(pDesc)}</span>`;
      table.appendChild(row);
    }
    sec.append(h, table);
    els.docsBody.appendChild(sec);
  }

  if (item.code) {
    const sec = document.createElement("section");
    const h = document.createElement("h3");
    h.className = "docs-section-title";
    h.textContent = "Example";
    const card = document.createElement("div");
    card.className = "docs-code-card";
    const head = document.createElement("div");
    head.className = "docs-code-head";
    const lbl = document.createElement("span");
    lbl.textContent = mod.name;
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "btn btn-ghost";
    copyBtn.textContent = "Copy";
    copyBtn.addEventListener("click", () => copyText(item.code, copyBtn));
    head.append(lbl, copyBtn);
    const pre = document.createElement("pre");
    pre.className = "doc-code";
    pre.textContent = item.code;
    card.append(head, pre);
    sec.append(h, card);
    els.docsBody.appendChild(sec);
  }

  // Prev / Next item pager
  const all = flatDocItems();
  const idx = all.findIndex((e) => e.mod.id === mod.id && e.item.id === item.id);
  const pager = document.createElement("div");
  pager.className = "docs-pager";
  if (idx > 0) {
    const prev = all[idx - 1];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "docs-pager-btn";
    btn.textContent = `← ${prev.item.name}`;
    btn.addEventListener("click", () => openDoc(prev.mod.id, prev.item.id));
    pager.appendChild(btn);
  } else {
    pager.appendChild(document.createElement("span"));
  }
  if (idx >= 0 && idx < all.length - 1) {
    const next = all[idx + 1];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "docs-pager-btn";
    btn.textContent = `${next.item.name} →`;
    btn.addEventListener("click", () => openDoc(next.mod.id, next.item.id));
    pager.appendChild(btn);
  }
  els.docsBody.appendChild(pager);
}

// --- Event Wiring ---
els.btnNavToggle.addEventListener("click", toggleNav);
els.btnNavClose.addEventListener("click", () => setNavOpen(false));
els.navScrim.addEventListener("click", () => setNavOpen(false));
if (els.btnDocsIndex) {
  els.btnDocsIndex.addEventListener("click", () => {
    if (els.docsLayout) els.docsLayout.dataset.docsNav = "open";
  });
}
if (els.btnDocsClose) {
  els.btnDocsClose.addEventListener("click", () => {
    if (els.docsLayout) els.docsLayout.dataset.docsNav = "closed";
  });
}

document.querySelectorAll(".drawer-item").forEach((btn) => {
  btn.addEventListener("click", () => setView(btn.dataset.view));
});

els.btnPrimarySwitch.addEventListener("click", () => {
  setView(currentView === "preview" ? "editor" : "preview");
});

els.btnRun.addEventListener("click", () => {
  compileCurrent(false);
  showToast("Compiled scene");
});

els.btnHomeProjects.addEventListener("click", () => setView("projects"));
els.btnHomeLibraries.addEventListener("click", () => setView("libraries"));
els.btnHomeNew.addEventListener("click", createNewScene);

els.btnExplorerToggle.addEventListener("click", () => {
  const open = document.body.dataset.explorerOpen !== "false";
  document.body.dataset.explorerOpen = open ? "false" : "true";
  requestAnimationFrame(() => {
    if (!isMobile()) {
      layoutCanvas();
      requestFrameRender();
    }
  });
});
els.btnExplorerClose.addEventListener("click", () => {
  document.body.dataset.explorerOpen = "false";
});
els.btnExplorerBack.addEventListener("click", async () => {
  const prev = explorerHistory.pop();
  if (!prev) return;
  await loadScene(prev);
  setView("editor");
});
els.btnFoldToggle.addEventListener("click", toggleFoldAll);
els.btnConvertLib.addEventListener("click", () => {
  if (!currentSceneName || isLibraryId()) return;
  convertProjectToLibrary(currentSceneName, displaySceneName(), getFullSource());
});

els.btnSaveDesktop.addEventListener("click", downloadSfgn);
els.btnDownloadSfgn.addEventListener("click", downloadSfgn);
els.btnNewProj.addEventListener("click", createNewScene);
els.fabNewProject.addEventListener("click", createNewScene);

els.btnImportSfgn.addEventListener("click", () => els.importSfgnInput.click());
els.importSfgnInput.addEventListener("change", async () => {
  const file = els.importSfgnInput.files && els.importSfgnInput.files[0];
  if (!file) return;
  const text = await file.text();
  const name = sanitizeSceneName(file.name);
  store.set("scene", name, text);
  els.importSfgnInput.value = "";
  await loadSceneList(`local:${name}`);
  await loadScene(`local:${name}`);
  setView("editor");
  showToast(`Imported ${name}`);
});

document.querySelectorAll("[data-proj-filter]").forEach((btn) => {
  btn.addEventListener("click", () => {
    projectFilter = btn.dataset.projFilter;
    document.querySelectorAll("[data-proj-filter]").forEach((b) => {
      b.classList.toggle("active", b.dataset.projFilter === projectFilter);
    });
    renderProjects();
  });
});

// Libraries manager listeners
els.btnNewLib.addEventListener("click", createNewLibrary);
els.fabNewLib.addEventListener("click", createNewLibrary);
els.btnImportLib.addEventListener("click", () => els.importLibInput.click());
els.importLibInput.addEventListener("change", async () => {
  const file = els.importLibInput.files && els.importLibInput.files[0];
  if (!file) return;
  const text = await file.text();
  const name = sanitizeSceneName(file.name, "my_lib.sfgn");
  store.set("lib", name, text);
  els.importLibInput.value = "";
  syncLocalPortals();
  renderLibraries();
  await loadScene(`locallib:${name}`);
  setView("editor");
  showToast(`Imported lib/${name}`);
});
document.querySelectorAll("[data-lib-filter]").forEach((btn) => {
  btn.addEventListener("click", () => {
    libFilter = btn.dataset.libFilter;
    document.querySelectorAll("[data-lib-filter]").forEach((b) => {
      b.classList.toggle("active", b.dataset.libFilter === libFilter);
    });
    renderLibraries();
  });
});
els.btnLibConnectFolder.addEventListener("click", connectLocalFolder);
els.btnLibDisconnectFolder.addEventListener("click", disconnectLocalFolder);
els.btnConnectFolder.addEventListener("click", connectLocalFolder);
els.btnDisconnectFolder.addEventListener("click", disconnectLocalFolder);

// Settings listeners
els.formatSelect.addEventListener("change", () => {
  settings.format = els.formatSelect.value;
  saveSettings();
  layoutCanvas();
  requestFrameRender();
});

function toggleGuides() {
  settings.guides = !settings.guides;
  saveSettings();
  applySettings();
}
els.chkGuides.addEventListener("change", () => {
  settings.guides = els.chkGuides.checked;
  saveSettings();
  applySettings();
});
els.btnGuidesInline.addEventListener("click", toggleGuides);

els.chkLoop.addEventListener("change", () => {
  settings.loop = els.chkLoop.checked;
  saveSettings();
});
els.chkAutoplay.addEventListener("change", () => {
  settings.autoPlay = els.chkAutoplay.checked;
  saveSettings();
});
els.speedSelect.addEventListener("change", () => {
  settings.speed = els.speedSelect.value;
  saveSettings();
  audioSync.setRate(parseFloat(settings.speed) || 1);
});
els.rendererSelect.addEventListener("change", () => switchRenderer(els.rendererSelect.value));
els.editorFontSelect.addEventListener("change", () => {
  settings.fontSize = els.editorFontSelect.value;
  saveSettings();
  applySettings();
  syncEditorView();
});
els.chkLiveCompile.addEventListener("change", () => {
  settings.liveCompile = els.chkLiveCompile.checked;
  saveSettings();
  applySettings();
});
els.chkAutosuggest.addEventListener("change", () => {
  settings.autoSuggest = els.chkAutosuggest.checked;
  saveSettings();
  applySettings();
});

els.btnClearLocal.addEventListener("click", async () => {
  const locals = store.list("scene");
  if (locals.length === 0) return showToast("No local projects to clear");
  if (!window.confirm(`Delete all ${locals.length} local project(s)? Starter scenes stay intact.`)) return;
  for (const name of locals) store.remove("scene", name);
  const fallback = starterScenes[0];
  await loadSceneList(fallback);
  if (currentSceneName.startsWith("local:") && fallback) await loadScene(fallback);
  showToast("Cleared local projects");
});

// Export popover & shared buttons
els.btnExportToggle.addEventListener("click", (e) => {
  e.stopPropagation();
  els.exportPopover.classList.toggle("hidden");
});
document.addEventListener("click", (e) => {
  if (
    !els.exportPopover.classList.contains("hidden") &&
    !els.exportPopover.contains(e.target) &&
    !els.btnExportToggle.contains(e.target)
  ) {
    els.exportPopover.classList.add("hidden");
  }
});
document.querySelectorAll(".js-export-png").forEach((b) => b.addEventListener("click", () => runExport("png")));
document.querySelectorAll(".js-export-cues").forEach((b) => b.addEventListener("click", () => runExport("cues")));
document.querySelectorAll(".js-export-zip").forEach((b) => b.addEventListener("click", () => runExport("zip")));
document.querySelectorAll(".js-export-webm").forEach((b) => b.addEventListener("click", () => runExport("webm")));
document.querySelectorAll(".js-export-cancel").forEach((b) =>
  b.addEventListener("click", () => (exportCancelled = true)),
);

// Audio Sync
els.btnAudioLoad.addEventListener("click", () => els.audioFileInput.click());
els.btnAudioClear.addEventListener("click", () => {
  audioSync.clear();
  els.audioStatus.textContent = "No audio loaded";
  els.btnAudioClear.classList.add("hidden");
  showToast("Audio cleared");
});
els.audioFileInput.addEventListener("change", async () => {
  const file = els.audioFileInput.files && els.audioFileInput.files[0];
  if (!file) return;
  const info = await audioSync.loadFile(file);
  audioSync.draw(meta.duration);
  els.audioStatus.textContent = `${info.name} (${info.duration.toFixed(1)}s)`;
  els.btnAudioClear.classList.remove("hidden");
  if (playing) audioSync.play(currentTime, parseFloat(settings.speed) || 1);
  showToast(`Loaded ${info.name}`);
});

// Editor events
els.codeEditor.addEventListener("input", () => {
  syncEditorView();
  persistIfLocal();
  const isLib = currentSceneName.startsWith("locallib:") || currentSceneName.startsWith("builtinlib:");
  if (settings.liveCompile && !isLib) {
    clearTimeout(compileTimer);
    compileTimer = setTimeout(() => compileCurrent(false), 120);
  }
  scheduleHover(120);
  scheduleComplete(130);
  scheduleSymbols(260);
});
els.codeEditor.addEventListener("scroll", syncEditorScroll);
els.codeEditor.addEventListener("blur", () => {
  setTimeout(() => hideSuggestions(), 120);
});
["click", "keyup", "input"].forEach((ev) => els.codeEditor.addEventListener(ev, updateCursorPos));
["click", "keyup"].forEach((ev) => els.codeEditor.addEventListener(ev, () => scheduleHover(110)));
els.btnGotoDef.addEventListener("pointerdown", (ev) => ev.preventDefault());
els.btnGotoDef.addEventListener("click", requestDefinition);

els.codeEditor.addEventListener("keydown", (e) => {
  const ed = els.codeEditor;
  const popupOpen =
    els.intelSuggest && !els.intelSuggest.classList.contains("hidden") && suggestItems.length > 0;

  if (popupOpen) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveSuggestSelection(1);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      moveSuggestSelection(-1);
      return;
    }
    if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) {
      e.preventDefault();
      const chosen = suggestItems[suggestIndex];
      if (chosen) insertCompletion(chosen);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      hideSuggestions();
      return;
    }
  }

  if (e.key === "Enter") {
    const s = ed.selectionStart;
    const end = ed.selectionEnd;
    const val = ed.value;
    const lineStart = val.lastIndexOf("\n", s - 1) + 1;
    const lineBefore = val.slice(lineStart, s);
    const baseIndent = (lineBefore.match(/^[ \t]*/) || [""])[0];
    const trimmed = lineBefore.trim();
    const shouldIndent =
      trimmed.endsWith(":") ||
      trimmed === ">";
    const insert = "\n" + baseIndent + (shouldIndent ? "  " : "");
    e.preventDefault();
    ed.value = val.slice(0, s) + insert + val.slice(end);
    ed.selectionStart = ed.selectionEnd = s + insert.length;
    syncEditorView();
    updateCursorPos();
    persistIfLocal();
    if (settings.liveCompile && !currentSceneName.startsWith("locallib:") && !currentSceneName.startsWith("builtinlib:")) {
      clearTimeout(compileTimer);
      compileTimer = setTimeout(() => compileCurrent(false), 120);
    }
    scheduleHover(120);
    return;
  }

  if (e.key === "Tab") {
    e.preventDefault();
    const s = ed.selectionStart;
    const end = ed.selectionEnd;
    const val = ed.value;
    if (e.shiftKey) {
      const lineStart = val.lastIndexOf("\n", s - 1) + 1;
      const linePrefix = val.slice(lineStart, lineStart + 2);
      const remove = linePrefix === "  " ? 2 : linePrefix.startsWith(" ") || linePrefix.startsWith("\t") ? 1 : 0;
      if (remove > 0) {
        ed.value = val.slice(0, lineStart) + val.slice(lineStart + remove);
        ed.selectionStart = Math.max(lineStart, s - remove);
        ed.selectionEnd = Math.max(lineStart, end - remove);
        syncEditorView();
        persistIfLocal();
      }
      return;
    }
    ed.value = val.slice(0, s) + "  " + val.slice(end);
    ed.selectionStart = ed.selectionEnd = s + 2;
    syncEditorView();
    persistIfLocal();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.code === "Space") {
    e.preventDefault();
    const { line, col } = getCursorLineCol();
    sendIntel("complete", line, col);
    return;
  }
  if (e.key === "F12") {
    e.preventDefault();
    requestDefinition();
    return;
  }
  if (e.key === "Escape") {
    hideSuggestions();
  }
});

// Keep floating autocomplete popup clear of the mobile virtual keyboard.
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", positionSuggestPopup);
  window.visualViewport.addEventListener("scroll", positionSuggestPopup);
}

// Graph / Docs
els.btnCopyMermaid.addEventListener("click", () => copyText(els.mermaidOut.textContent, els.btnCopyMermaid));
els.docsSearch.addEventListener("input", renderDocs);
renderDocs();

// Desktop split resizer
{
  let dragging = false;
  els.paneResizer.addEventListener("pointerdown", (e) => {
    dragging = true;
    els.paneResizer.classList.add("dragging");
    els.paneResizer.setPointerCapture(e.pointerId);
  });
  els.paneResizer.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const rect = els.studioShell.getBoundingClientRect();
    const pct = Math.max(24, Math.min(68, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100));
    els.studioShell.style.setProperty("--split-left", `${pct.toFixed(1)}%`);
    layoutCanvas();
    requestFrameRender();
  });
  const endDrag = () => {
    dragging = false;
    els.paneResizer.classList.remove("dragging");
  };
  els.paneResizer.addEventListener("pointerup", endDrag);
  els.paneResizer.addEventListener("pointercancel", endDrag);
}

// Transport
els.btnPlay.addEventListener("click", () => {
  playing = !playing;
  setPlayIcon(playing);
  if (playing) audioSync.play(currentTime, parseFloat(settings.speed) || 1);
  else audioSync.pause();
});
els.btnReplay.addEventListener("click", () => {
  currentTime = 0;
  lastRafTs = 0;
  playing = true;
  setPlayIcon(true);
  audioSync.seek(0);
  audioSync.play(0, parseFloat(settings.speed) || 1);
  requestFrameRender();
});
els.btnRestart.addEventListener("click", () => {
  currentTime = 0;
  audioSync.seek(0);
  if (playing) audioSync.play(0, parseFloat(settings.speed) || 1);
  requestFrameRender();
});
els.btnPrev.addEventListener("click", () => {
  const { fps } = activeDimensions();
  playing = false;
  audioSync.pause();
  setPlayIcon(false);
  currentTime = Math.max(0, currentTime - 1 / fps);
  audioSync.seek(currentTime);
  requestFrameRender();
});
els.btnNext.addEventListener("click", () => {
  const { fps } = activeDimensions();
  playing = false;
  audioSync.pause();
  setPlayIcon(false);
  currentTime = Math.min(meta.duration, currentTime + 1 / fps);
  audioSync.seek(currentTime);
  requestFrameRender();
});
els.scrubber.addEventListener("input", () => {
  playing = false;
  audioSync.pause();
  setPlayIcon(false);
  currentTime = parseFloat(els.scrubber.value) || 0;
  audioSync.seek(currentTime);
  requestFrameRender();
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (isMobile() && document.body.dataset.navOpen === "true") {
      setNavOpen(false);
      return;
    }
    if (currentView === "docs") {
      if (document.activeElement === els.docsSearch) {
        els.docsSearch.blur();
        return;
      }
      if (isMobile() && els.docsLayout && els.docsLayout.dataset.docsNav === "open") {
        els.docsLayout.dataset.docsNav = "closed";
        return;
      }
    }
  }
  const activeTag = document.activeElement?.tagName;
  if (
    document.activeElement === els.codeEditor ||
    document.activeElement === els.docsSearch ||
    activeTag === "INPUT" ||
    activeTag === "TEXTAREA" ||
    activeTag === "SELECT"
  ) {
    return;
  }
  if (currentView === "docs") {
    if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (isMobile() && els.docsLayout) {
        els.docsLayout.dataset.docsNav = "open";
      }
      els.docsSearch?.focus();
    }
    return;
  }
  if (e.code === "Space") {
    e.preventDefault();
    els.btnPlay.click();
  } else if (e.code === "ArrowLeft") {
    e.preventDefault();
    els.btnPrev.click();
  } else if (e.code === "ArrowRight") {
    e.preventDefault();
    els.btnNext.click();
  } else if (e.code === "Home") {
    e.preventDefault();
    els.btnRestart.click();
  }
});

window.addEventListener("resize", () => {
  if (!isMobile()) {
    document.body.dataset.navOpen = settings.desktopNavOpen ? "true" : "false";
  } else if (document.body.dataset.navOpen === "true") {
    // Keep drawer behavior consistent on resize
  }
  if (currentView === "preview" || (currentView === "editor" && !isMobile())) {
    layoutCanvas();
    audioSync.draw(meta.duration);
    requestFrameRender();
  }
});

// --- Boot ---
(async () => {
  try {
    applySettings();
    document.body.dataset.navOpen = isMobile() ? "false" : settings.desktopNavOpen ? "true" : "false";
    els.btnNavToggle.setAttribute("aria-expanded", document.body.dataset.navOpen);
    setView(currentView);

    if (!isWebGpuSupported()) {
      const opt = els.rendererSelect.querySelector('option[value="webgpu"]');
      if (opt) opt.textContent = "WebGPU (Unavailable)";
    }
    els.bootStatus.textContent = "Mounting workspace…";
    await store.initOpfs();
    updateStorageLabels();
    els.bootStatus.textContent = "Connecting engine…";
    backend = await createBackend();
    initIntelWorker();
    els.backendBadge.textContent = backend.mode;
    updateRuntimeInfo();
    setPlayIcon(playing);
    els.bootStatus.textContent = "Loading workspace…";
    await loadSceneList();
    setStatus(true, "Ready");
  } catch (err) {
    console.error("SFGN Studio boot error:", err);
    setStatus(false, "Startup error");
    showToast(err?.message || "Failed to initialize studio");
  } finally {
    hideBootOverlay();
    requestAnimationFrame(tick);
  }
})();

// --- PWA Install & Service Worker ---
let deferredInstallPrompt = null;
function setInstallVisible(show) {
  els.btnInstall.classList.toggle("hidden", !show);
  els.btnSettingsInstall.classList.toggle("hidden", !show);
}
async function promptInstall() {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  try {
    await deferredInstallPrompt.userChoice;
  } finally {
    deferredInstallPrompt = null;
    setInstallVisible(false);
  }
}
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  setInstallVisible(true);
});
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  setInstallVisible(false);
  showToast("App installed");
});
els.btnInstall.addEventListener("click", promptInstall);
els.btnSettingsInstall.addEventListener("click", promptInstall);

if (
  "serviceWorker" in navigator &&
  (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")
) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
