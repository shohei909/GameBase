import { parse, stringify } from "yaml";
import * as THREE from "three";
import {
  PARTS,
  PartDocument,
  PartKind,
  partDefinition,
  isPartDocument,
} from "./model";
import { fileDisplayName, kindByFilePath, partIconSvg } from "./ui-icons";
import { particleColorAlpha, particleColorHex, particleColorRgb, particleColorCss } from "./particle-colors";
import { askRenameName } from "./rename-dialog";
import { encodeProtobufAsset } from "./protobuf";
import "./style.css";

type Snapshot = { document: PartDocument; filePath: string | null };
type Reference = { path: string; uuid: string };
type Point3 = { x: number; y: number; z: number };
type GuideView = "front" | "top" | "side";
type EditorTab = {
  id: string;
  title: string;
  kind: PartKind | "text" | "binary" | "image" | null;
  filePath: string | null;
  document: PartDocument | null;
  dirty: boolean;
  unsupported?: { text: string; binary: boolean; image: boolean } | null;
};
type WorkspaceTreeNode = { name: string; path: string; type: "file" | "directory"; children: WorkspaceTreeNode[] };

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("App root element is missing");

let documentState: PartDocument | null = null;
let currentPath: string | null = null;
let workspacePath: string | null = null;
let workspaceFiles: string[] = [];
let workspaceTree: WorkspaceTreeNode[] = [];
let selectedWorkspaceEntry: string | null = null;
let expandedDirectories = new Set<string>();
let workspaceDocuments: Array<{ path: string; document: PartDocument }> = [];
let workspaceReadErrors: string[] = [];
let undoStack: Snapshot[] = [];
let redoStack: Snapshot[] = [];
let pendingSnapshot: Snapshot | null = null;
let editTimer: number | undefined;
let pageHistory: string[] = [];
let historyIndex = -1;
let guideView: GuideView = "front";
let activeTabId: string | null = null;
let editorTabs: EditorTab[] = [];
let personalSaveTimer: number | undefined;
let unsupportedEditor: { filePath: string; text: string; binary: boolean; image: boolean } | null = null;
let unsupportedTextUndo: string[] = [];
let unsupportedTextRedo: string[] = [];
let particlePreviewFrame: number | undefined;
let particleMotionAmount = 0;

const esc = (value: unknown): string =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] as string);
function tabDisplayTitle(tab: EditorTab): string {
  if (!tab.filePath) return tab.title;
  const name = tab.filePath.split(/[\\\\/]/).pop() ?? tab.filePath;
  const duplicates = editorTabs.filter((candidate) => {
    if (!candidate.filePath) return false;
    return (candidate.filePath.split(/[\\\\/]/).pop() ?? candidate.filePath).toLowerCase() === name.toLowerCase();
  });
  if (duplicates.length <= 1) return name;
  return `${relativePath(tab.filePath).replace(/\\/g, "/")}`;
}
const snapshot = (): Snapshot | null =>
  documentState ? { document: structuredClone(documentState), filePath: currentPath } : null;

function showStatus(message: string, isError = false): void {
  const status = document.querySelector<HTMLElement>("#status");
  if (!status) return;
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function showJavaScriptError(error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  console.error(detail);
  showStatus("エラーが発生しました（F12で確認）", true);
  let banner = document.querySelector<HTMLElement>("#global-error-banner");
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "global-error-banner";
    banner.className = "global-error-banner";
    document.body.append(banner);
  }
  banner.textContent = "エラーが発生しました（F12で確認）";
  banner.classList.add("visible");
}

function commitPendingEdit(): void {
  if (editTimer !== undefined) window.clearTimeout(editTimer);
  if (pendingSnapshot) {
    undoStack.push(pendingSnapshot);
    if (undoStack.length > 100) undoStack.shift();
    redoStack = [];
    pendingSnapshot = null;
  }
  editTimer = undefined;
}

function markEdited(before: Snapshot | null): void {
  if (!documentState) return;
  if (!pendingSnapshot) pendingSnapshot = before;
  documentState.ai.humanEdited = true;
  const tab = editorTabs.find((item) => item.id === activeTabId);
  if (tab) tab.dirty = true;
  syncActiveTab();
  schedulePersonalWorkspaceSave();
  showStatus("未保存の変更");
  window.clearTimeout(editTimer);
  editTimer = window.setTimeout(commitPendingEdit, 350);
}

function pushNavigation(): void {
  if (!activeTabId) return;
  pageHistory = pageHistory.slice(0, historyIndex + 1);
  pageHistory.push(activeTabId);
  historyIndex = pageHistory.length - 1;
  updateHistoryButtons();
}

function updateHistoryButtons(): void {
  const back = document.querySelector<HTMLButtonElement>("#page-back");
  const forward = document.querySelector<HTMLButtonElement>("#page-forward");
  if (back) back.disabled = historyIndex <= 0;
  if (forward) forward.disabled = historyIndex < 0 || historyIndex >= pageHistory.length - 1;
}

function goHistory(direction: -1 | 1): void {
  const next = historyIndex + direction;
  if (next < 0 || next >= pageHistory.length) return;
  commitPendingEdit();
  historyIndex = next;
  activateTab(pageHistory[historyIndex]!, false);
  undoStack = [];
  redoStack = [];
}

function setDocument(document: PartDocument, filePath: string | null, addHistory = true): void {
  commitPendingEdit();
  unsupportedEditor = null;
  documentState = document;
  currentPath = filePath;
  undoStack = [];
  redoStack = [];
  const existing = filePath ? editorTabs.find((tab) => tab.filePath === filePath) : null;
  if (existing) {
    existing.document = structuredClone(document);
    existing.title = fileDisplayName(filePath);
    existing.kind = document.kind;
    existing.dirty = false;
    activeTabId = existing.id;
  } else {
    const id = crypto.randomUUID();
    editorTabs.push({ id, title: fileDisplayName(filePath), kind: document.kind, filePath, document: structuredClone(document), dirty: false });
    activeTabId = id;
  }
  if (addHistory) pushNavigation();
  schedulePersonalWorkspaceSave();
  render();
}

function syncActiveTab(): void {
  if (!activeTabId) return;
  const tab = editorTabs.find((item) => item.id === activeTabId);
  if (!tab) return;
  tab.document = documentState ? structuredClone(documentState) : null;
  tab.title = fileDisplayName(currentPath);
  tab.filePath = currentPath;
  tab.kind = documentState?.kind ?? tab.kind;
  document.querySelectorAll<HTMLElement>("[data-tab-id]").forEach((element) => {
    element.classList.toggle("active", element.dataset.tabId === activeTabId);
  });
  document.querySelectorAll<HTMLElement>(`[data-tab-id="${activeTabId}"] .tab-dirty`).forEach((element) => {
    element.classList.toggle("visible", tab.dirty);
  });
  const titleElement = document.querySelector<HTMLElement>(`[data-tab-title="${activeTabId}"]`);
  if (titleElement) titleElement.textContent = tabDisplayTitle(tab);
}

function activateTab(tabId: string, addHistory = true): void {
  commitPendingEdit();
  const tab = editorTabs.find((item) => item.id === tabId);
  if (!tab) return;
  activeTabId = tabId;
  documentState = tab.document ? structuredClone(tab.document) : null;
  currentPath = tab.filePath;
  unsupportedEditor = tab.unsupported && tab.filePath
    ? { filePath: tab.filePath, text: tab.unsupported.text, binary: tab.unsupported.binary, image: tab.unsupported.image }
    : null;
  if (unsupportedEditor && !unsupportedEditor.binary && !unsupportedEditor.image) {
    unsupportedTextUndo = [unsupportedEditor.text];
    unsupportedTextRedo = [];
  } else {
    unsupportedTextUndo = [];
    unsupportedTextRedo = [];
  }
  undoStack = [];
  redoStack = [];
  if (addHistory) pushNavigation();
  schedulePersonalWorkspaceSave();
  render();
}

function closeTab(tabId: string): void {
  const index = editorTabs.findIndex((tab) => tab.id === tabId);
  if (index < 0) return;
  editorTabs.splice(index, 1);
  schedulePersonalWorkspaceSave();
  if (activeTabId === tabId) {
    unsupportedEditor = null;
    const next = editorTabs[Math.min(index, editorTabs.length - 1)];
    if (next) activateTab(next.id, false);
    else {
      activeTabId = null;
      documentState = null;
      currentPath = null;
      render();
    }
  } else {
    render();
  }
}

function openHomeTab(): void {
  let home = editorTabs.find((tab) => tab.kind === null);
  if (!home) {
    home = { id: crypto.randomUUID(), title: "ホーム", kind: null, filePath: null, document: null, dirty: false };
    editorTabs.unshift(home);
  }
  activateTab(home.id);
}

function relativePath(filePath: string): string {
  if (!workspacePath) return filePath;
  const root = workspacePath.endsWith("\\") ? workspacePath : `${workspacePath}\\`;
  return filePath.toLowerCase().startsWith(root.toLowerCase()) ? filePath.slice(root.length) : filePath;
}

async function loadFile(filePath: string): Promise<void> {
  let text: string | null = null;
  try {
    const lower = filePath.toLowerCase();
    const imageExtensions = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".ico"];
    if (imageExtensions.some((extension) => lower.endsWith(extension))) {
      const bytes = await window.gamebase.readBinary(filePath);
      const binary = bytes.map((byte) => String.fromCharCode(byte)).join("");
      const base64 = btoa(binary);
      const mime = lower.endsWith(".svg") ? "image/svg+xml"
        : lower.endsWith(".png") ? "image/png"
        : lower.endsWith(".jpg") || lower.endsWith(".jpeg") ? "image/jpeg"
        : lower.endsWith(".gif") ? "image/gif"
        : lower.endsWith(".webp") ? "image/webp"
        : lower.endsWith(".bmp") ? "image/bmp"
        : "image/x-icon";
      unsupportedEditor = { filePath, text: `data:${mime};base64,${base64}`, binary: false, image: true };
      documentState = null;
      currentPath = filePath;
      const existing = editorTabs.find((tab) => tab.filePath === filePath);
      if (existing) {
        existing.unsupported = { text: unsupportedEditor.text, binary: false, image: true };
        existing.kind = "image";
        activeTabId = existing.id;
      } else {
        const id = crypto.randomUUID();
        editorTabs.push({ id, title: fileDisplayName(filePath), kind: "image", filePath, document: null, dirty: false, unsupported: { text: unsupportedEditor.text, binary: false, image: true } });
        activeTabId = id;
      }
      pushNavigation();
      render();
      showStatus(`画像ファイル · ${relativePath(filePath)}`);
      await refreshWorkspace();
      return;
    }
    text = await window.gamebase.readText(filePath);
    const hasBinaryMarker = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text);
    if (hasBinaryMarker) {
      const bytes = await window.gamebase.readBinary(filePath);
      unsupportedEditor = { filePath, text: bytes.map((byte) => byte.toString(16).padStart(2, "0")).join(" "), binary: true, image: false };
      documentState = null;
      currentPath = filePath;
      unsupportedTextUndo = [];
      unsupportedTextRedo = [];
      const existing = editorTabs.find((tab) => tab.filePath === filePath);
      if (existing) {
        existing.unsupported = { text: unsupportedEditor.text, binary: true, image: false };
        existing.kind = "binary";
        activeTabId = existing.id;
      } else {
        const id = crypto.randomUUID();
        editorTabs.push({ id, title: fileDisplayName(filePath), kind: "binary", filePath, document: null, dirty: false, unsupported: { text: unsupportedEditor.text, binary: true, image: false } });
        activeTabId = id;
      }
      pushNavigation();
      render();
      showStatus(`バイナリファイル · ${relativePath(filePath)}（編集不可）`);
      await refreshWorkspace();
      return;
    }
    const parsed: unknown = parse(text);
    unsupportedEditor = null;
    if (!isPartDocument(parsed)) throw new Error("GameBaseパーツの形式ではないか、未対応のフォーマットです。");
    setDocument(parsed, filePath);
    showStatus(`読込済み · ${relativePath(filePath)}`);
    await refreshWorkspace();
  } catch (error) {
    if (text !== null) {
      unsupportedEditor = { filePath, text, binary: false, image: false };
      documentState = null;
      currentPath = filePath;
      unsupportedTextUndo = [text];
      unsupportedTextRedo = [];
      const existing = editorTabs.find((tab) => tab.filePath === filePath);
      if (existing) {
        existing.unsupported = { text, binary: false, image: false };
        existing.kind = "text";
        activeTabId = existing.id;
      } else {
        const id = crypto.randomUUID();
        editorTabs.push({ id, title: fileDisplayName(filePath), kind: "text", filePath, document: null, dirty: false, unsupported: { text, binary: false, image: false } });
        activeTabId = id;
      }
      pushNavigation();
      render();
      showStatus(`テキストファイル · ${relativePath(filePath)}（テキストエディター）`);
      void refreshWorkspace();
      return;
    }
    showStatus(error instanceof Error ? error.message : String(error), true);
  }
}

async function saveUnsupportedText(): Promise<void> {
  if (!unsupportedEditor || unsupportedEditor.binary) return;
  try {
    await window.gamebase.writeText(unsupportedEditor.filePath, unsupportedEditor.text);
    const tab = editorTabs.find((item) => item.id === activeTabId);
    if (tab?.unsupported) tab.unsupported.text = unsupportedEditor.text;
    if (tab) tab.dirty = false;
    showStatus(`保存済み · ${relativePath(unsupportedEditor.filePath)}`);
    await refreshWorkspace();
  } catch (error) {
    showStatus(error instanceof Error ? error.message : String(error), true);
  }
}

async function saveFile(): Promise<boolean> {
  if (!documentState) return false;
  commitPendingEdit();
  try {
    let targetPath = currentPath;
    if (!targetPath) {
      targetPath = await window.gamebase.chooseSaveFile(documentState.kind, safeFilename(fileDisplayName(currentPath)));
      if (!targetPath) return false;
    }
    documentState.ai.humanEdited = true;
    const yaml = stringify(documentState, { indent: 2, lineWidth: 0 });
    await window.gamebase.writeText(targetPath, yaml);
    currentPath = targetPath;
    const savedTab = editorTabs.find((tab) => tab.id === activeTabId);
    if (savedTab) savedTab.dirty = false;
    syncActiveTab();
    schedulePersonalWorkspaceSave();
    showStatus(`保存済み · ${relativePath(targetPath)}`);
    renderHeader();
    await refreshWorkspace();
    return true;
  } catch (error) {
    showStatus(error instanceof Error ? error.message : String(error), true);
    return false;
  }
}

function safeFilename(title: string): string {
  return title.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, "-") || "新しいファイル";
}

function undo(): void {
  if (unsupportedEditor && !unsupportedEditor.binary && !unsupportedEditor.image) {
    if (unsupportedTextUndo.length <= 1) return;
    unsupportedTextRedo.push(unsupportedTextUndo.pop()!);
    const previous = unsupportedTextUndo[unsupportedTextUndo.length - 1]!;
    unsupportedEditor.text = previous;
    const tab = editorTabs.find((item) => item.id === activeTabId);
    if (tab?.unsupported) tab.unsupported.text = previous;
    if (tab) tab.dirty = true;
    render();
    showStatus("変更を取り消しました");
    return;
  }
  commitPendingEdit();
  const previous = undoStack.pop();
  if (!previous || !documentState) return;
  redoStack.push({ document: structuredClone(documentState), filePath: currentPath });
  documentState = structuredClone(previous.document);
  currentPath = previous.filePath;
  syncActiveTab();
  schedulePersonalWorkspaceSave();
  render();
  showStatus("変更を取り消しました");
}

function redo(): void {
  if (unsupportedEditor && !unsupportedEditor.binary && !unsupportedEditor.image) {
    const next = unsupportedTextRedo.pop();
    if (next === undefined) return;
    unsupportedTextUndo.push(next);
    unsupportedEditor.text = next;
    const tab = editorTabs.find((item) => item.id === activeTabId);
    if (tab?.unsupported) tab.unsupported.text = next;
    if (tab) tab.dirty = true;
    render();
    showStatus("変更をやり直しました");
    return;
  }
  commitPendingEdit();
  const next = redoStack.pop();
  if (!next || !documentState) return;
  undoStack.push({ document: structuredClone(documentState), filePath: currentPath });
  documentState = structuredClone(next.document);
  currentPath = next.filePath;
  syncActiveTab();
  schedulePersonalWorkspaceSave();
  render();
  showStatus("変更をやり直しました");
}

function displayField(key: string, label: string, type: string, value: unknown, options?: readonly string[], min?: number, max?: number, step?: number): string {
  const id = `field-${key}`;
  if (key === "imagePath" && documentState?.data.shape !== "image") return "";
  if (key === "orientation" && documentState?.data.shape === "circle") return "";
  if (type === "particle-color") {
    const color = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const modeKey = key === "glowColor" ? "glowColorMode" : "coreColorMode";
    const mode = documentState?.data[modeKey] === "AHSV" ? "AHSV" : "ARGB";
    const a = Number(color.a ?? 1);
    const first = mode === "ARGB" ? Number(color.r ?? 1) : Number(color.h ?? 0.61);
    const second = mode === "ARGB" ? Number(color.g ?? 1) : Number(color.s ?? 1);
    const third = mode === "ARGB" ? Number(color.b ?? 1) : Number(color.v ?? 1);
    const names = mode === "ARGB" ? ["R", "G", "B"] : ["H", "S", "V"];
    const firstMax = mode === "ARGB" ? 1 : 1;
    const secondMax = 1;
    const thirdMax = 1;
    return `<div class="field json-field particle-color-field" data-particle-color="${esc(key)}">
      <span>${esc(label)}</span>
      <div class="particle-color-grid">
        <label>形式<select data-color-mode-key="${esc(key)}"><option value="ARGB" ${mode === "ARGB" ? "selected" : ""}>ARGB</option><option value="AHSV" ${mode === "AHSV" ? "selected" : ""}>AHSV</option></select></label>
        <label>A<input data-color-key="${esc(key)}" data-color-field="a" type="number" min="0" max="1" step="0.01" value="${a.toFixed(2)}"></label>
        <label>${names[0]}<input data-color-key="${esc(key)}" data-color-field="${mode === "ARGB" ? "r" : "h"}" type="number" min="0" max="${firstMax}" step="0.01" value="${first.toFixed(2)}"></label>
        <label>${names[1]}<input data-color-key="${esc(key)}" data-color-field="${mode === "ARGB" ? "g" : "s"}" type="number" min="0" max="${secondMax}" step="0.01" value="${second.toFixed(2)}"></label>
        <label>${names[2]}<input data-color-key="${esc(key)}" data-color-field="${mode === "ARGB" ? "b" : "v"}" type="number" min="0" max="${thirdMax}" step="0.01" value="${third.toFixed(2)}"></label>
        <label class="particle-picker-label">色<input data-color-picker="${esc(key)}" type="color" value="${particleColorHex(value)}"></label>
      </div>
    </div>`;
  }
  if (type === "points") {
    const points = Array.isArray(value) ? value as Point3[] : [];
    const header = `<div class="spreadsheet-corner"></div><div class="spreadsheet-column">X</div><div class="spreadsheet-column">Y</div><div class="spreadsheet-column">Z</div><div class="spreadsheet-action"></div>`;
    const rows = points.map((point, index) => `
      <div class="point-row spreadsheet-row">
        <span class="point-index">${index + 1}</span>
        ${(["x", "y", "z"] as const).map((axis) => `<input aria-label="制御点${index + 1} ${axis.toUpperCase()} ${point[axis]}" data-point-index="${index}" data-point-axis="${axis}" type="number" min="-1" max="1" step="0.01" value="${esc(point[axis])}">`).join("")}
        <button class="point-remove" data-point-remove="${index}" title="この制御点を削除" ${points.length <= 2 ? "disabled" : ""}>×</button>
      </div>`).join("");
    return `<div class="field json-field points-field"><span>${esc(label)}</span><div class="spreadsheet-grid"><div class="spreadsheet-header">${header}</div><div class="point-list">${rows}</div></div><button id="point-add" class="text-button point-add">＋ 制御点を追加</button></div>`;
  }
  if (type === "bezier") {
    const points = Array.isArray(value) ? value as Array<{ x: number; y: number }> : [];
    const rows = points.map((point, index) => `
      <div class="bezier-row spreadsheet-row">
        <span class="point-index">${index + 1}</span>
        <input aria-label="制御点${index + 1} X" data-bezier-index="${index}" data-bezier-axis="x" type="number" min="0" max="1" step="0.01" value="${esc(point.x)}">
        <input aria-label="制御点${index + 1} Y" data-bezier-index="${index}" data-bezier-axis="y" type="number" min="0" max="1" step="0.01" value="${esc(point.y)}">
      </div>`).join("");
    return `<div class="field json-field"><span>${esc(label)}</span><div class="spreadsheet-grid bezier-grid"><div class="spreadsheet-header"><div class="spreadsheet-corner"></div><div class="spreadsheet-column">X</div><div class="spreadsheet-column">Y</div></div><div class="point-list">${rows}</div></div><small>プレビュー上の制御点をドラッグして編集できます。</small></div>`;
  }
  if (key === "positionOffset" || key === "initialOffset") {
    const obj = value && typeof value === "object" ? value as Record<string, number> : {};
    return `<div class="field json-field"><span>${esc(label)}</span><div class="vector-grid">${(["x", "y", "z"] as const).map((axis) => `<label>${axis.toUpperCase()}<input data-vector-key="${key}" data-vector-axis="${axis}" type="number" step="0.01" value="${esc(obj[axis] ?? 0)}"></label>`).join("")}</div></div>`;
  }
  if (key === "velocity" || key === "acceleration") {
    const obj = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const magnitude = Number(obj.magnitude ?? 0);
    const directions = Array.isArray(obj.directions) ? obj.directions as Array<{ direction?: string; weight?: number }> : [];
    const rows = directions.map((item, index) => `<div class="spreadsheet-row two-column"><input data-direction-key="${key}" data-direction-index="${index}" data-direction-field="direction" type="text" value="${esc(item.direction ?? "")}"><input data-direction-key="${key}" data-direction-index="${index}" data-direction-field="weight" type="number" min="0" step="0.01" value="${esc(item.weight ?? 1)}"></div>`).join("");
    return `<div class="field json-field"><span>${esc(label)}</span><div class="compact-grid"><label>大きさ<input data-magnitude-key="${key}" type="number" min="0" step="0.01" value="${esc(magnitude)}"></label></div><div class="spreadsheet-grid human-grid"><div class="spreadsheet-header two-column"><div class="spreadsheet-column">基準方向</div><div class="spreadsheet-column">割合</div></div>${rows}</div></div>`;
  }
  if (key === "guideLine") {
    const ref = value && typeof value === "object" ? value as Reference : { path: "", uuid: "" };
    return `<div class="field json-field"><span>${esc(label)}</span><div class="reference-editor"><label>パス<input data-reference-key="guideLine" data-reference-field="path" type="text" value="${esc(ref.path)}" placeholder="guides/example.gbguide"></label><label>UUID<input data-reference-key="guideLine" data-reference-field="uuid" type="text" value="${esc(ref.uuid)}"></label></div></div>`;
  }
  if (key === "emissions") {
    const items = Array.isArray(value) ? value as Array<Record<string, unknown>> : [];
    const rows = items.map((item, index) => {
      const emission = item.emissionRule && typeof item.emissionRule === "object" ? item.emissionRule as Reference : { path: "", uuid: "" };
      const particle = item.particle && typeof item.particle === "object" ? item.particle as Reference : { path: "", uuid: "" };
      const fade = item.fade && typeof item.fade === "object" ? item.fade as Record<string, unknown> : {};
      return `<div class="emission-grid"><label>放出ルールパス<input data-emission-index="${index}" data-emission-field="emissionPath" type="text" value="${esc(emission.path)}"></label><label>粒子パス<input data-emission-index="${index}" data-emission-field="particlePath" type="text" value="${esc(particle.path)}"></label><label>移動イージング<input data-emission-index="${index}" data-emission-field="startPointEasing" type="text" value="${esc(item.startPointEasing ?? "Linear")}"></label><label>フェードイン<input data-emission-index="${index}" data-emission-field="fadeIn" type="number" min="0" max="1" step="0.01" value="${esc(fade.in ?? 0)}"></label><label>フェードアウト<input data-emission-index="${index}" data-emission-field="fadeOut" type="number" min="0" max="1" step="0.01" value="${esc(fade.out ?? 0)}"></label></div>`;
    }).join("");
    return `<div class="field json-field"><span>${esc(label)}</span><div class="emission-list">${rows}</div></div>`;
  }
  if (key === "timeline") {
    const items = Array.isArray(value) ? value as Array<Record<string, unknown>> : [];
    const rows = items.map((item, index) => {
      const line = item.line && typeof item.line === "object" ? item.line as Reference : { path: "", uuid: "" };
      return `<div class="timeline-grid"><input aria-label="ラインパス" data-timeline-index="${index}" data-timeline-field="linePath" type="text" value="${esc(line.path)}" placeholder="ラインパス"><input aria-label="開始" data-timeline-index="${index}" data-timeline-field="startTime" type="number" step="0.01" value="${esc(item.startTime ?? 0)}"><input aria-label="終了" data-timeline-index="${index}" data-timeline-field="endTime" type="number" step="0.01" value="${esc(item.endTime ?? 0)}"><input aria-label="フェードイン" data-timeline-index="${index}" data-timeline-field="fadeIn" type="number" step="0.01" value="${esc(item.fadeIn ?? 0)}"><input aria-label="フェードアウト" data-timeline-index="${index}" data-timeline-field="fadeOut" type="number" step="0.01" value="${esc(item.fadeOut ?? 0)}"></div>`;
    }).join("");
    return `<div class="field json-field"><span>${esc(label)}</span><div class="spreadsheet-grid human-grid"><div class="spreadsheet-header timeline-grid"><div class="spreadsheet-column">ラインパス</div><div class="spreadsheet-column">開始</div><div class="spreadsheet-column">終了</div><div class="spreadsheet-column">フェードイン</div><div class="spreadsheet-column">フェードアウト</div></div>${rows}</div></div>`;
  }
  if (type === "json") {
    const json = JSON.stringify(value ?? {}, null, 2);
    return `<label class="field json-field" for="${id}"><span>${esc(label)}</span><textarea id="${id}" data-field="${esc(key)}" data-type="json" spellcheck="false">${esc(json)}</textarea></label>`;
  }
  if (type === "select") {
    const items = (options ?? []).map((option) => `<option value="${esc(option)}" ${value === option ? "selected" : ""}>${esc(option)}</option>`).join("");
    return `<label class="field" for="${id}"><span>${esc(label)}</span><select id="${id}" data-field="${esc(key)}">${items}</select></label>`;
  }
  if (type === "color") {
    return `<label class="field inline-field" for="${id}"><span>${esc(label)}</span><input id="${id}" type="color" data-field="${esc(key)}" value="${esc(value)}"></label>`;
  }
  if (type === "number") {
    return `<label class="field" for="${id}"><span>${esc(label)}</span><input id="${id}" type="number" data-field="${esc(key)}" value="${esc(value)}" ${min !== undefined ? `min="${min}"` : ""} ${max !== undefined ? `max="${max}"` : ""} step="${step ?? "any"}"></label>`;
  }
  return `<label class="field" for="${id}"><span>${esc(label)}</span><input id="${id}" type="text" data-field="${esc(key)}" value="${esc(value)}" placeholder="ワークスペースからの相対パス"></label>`;
}

function renderMetadata(document: PartDocument): string {
  return `
    <section class="section">
      <div class="section-heading"><span>基本情報</span><span class="badge">v${esc(document.formatVersion)}</span></div>
      <label class="field"><span>コメント</span><textarea id="meta-description" rows="2">${esc(document.description)}</textarea></label>
      <div class="uuid-row"><span>UUID</span><code>${esc(document.uuid)}</code><span class="readonly">変更不可</span></div>
    </section>`;
}

function renderAiMetadata(document: PartDocument): string {
  return `<details class="section ai-section">
      <summary>AI生成メタデータ</summary>
      <div class="checkbox-stack">
        <label><input id="ai-initial" type="checkbox" ${document.ai.initiallyAiGenerated ? "checked" : ""}> 初回生成はAI</label>
        <label><input id="ai-human" type="checkbox" ${document.ai.humanEdited ? "checked" : ""}> 人の手で編集済み</label>
        <label><input id="ai-edited" type="checkbox" ${document.ai.aiEdited ? "checked" : ""}> AIで編集済み</label>
      </div>
      <label class="field"><span>初回生成モデル</span><input id="ai-initial-model" value="${esc(document.ai.initialGeneration.model)}"></label>
      <label class="field"><span>初回生成プロンプト</span><textarea id="ai-initial-prompt" rows="2">${esc(document.ai.initialGeneration.prompt)}</textarea></label>
      <label class="field"><span>直近の生成モデル</span><input id="ai-latest-model" value="${esc(document.ai.latestGeneration.model)}"></label>
      <label class="field"><span>直近の生成プロンプト</span><textarea id="ai-latest-prompt" rows="2">${esc(document.ai.latestGeneration.prompt)}</textarea></label>
    </details>`;
}

function renderEditor(): string {
  if (unsupportedEditor) {
    if (unsupportedEditor.image) {
      return `
        <div class="unsupported-editor image-editor">
          <div class="editor-heading"><div><div class="eyebrow">画像ファイル</div><h1>${esc(fileDisplayName(unsupportedEditor.filePath))}</h1></div></div>
          <div class="image-preview"><img src="${esc(unsupportedEditor.text)}" alt="${esc(fileDisplayName(unsupportedEditor.filePath))}"></div>
        </div>`;
    }
    return `
      <div class="unsupported-editor">
        <div class="editor-heading">
          <div><div class="eyebrow">${unsupportedEditor.binary ? "バイナリファイル" : "テキストファイル"}</div><h1>${esc(fileDisplayName(unsupportedEditor.filePath))}</h1></div>
          ${unsupportedEditor.binary ? "" : '<button id="save-unsupported-button" class="primary">保存</button>'}
        </div>
        ${unsupportedEditor.binary
          ? `<textarea class="binary-editor" readonly spellcheck="false">${esc(unsupportedEditor.text)}</textarea>`
          : `<textarea id="unsupported-text-editor" class="text-editor" spellcheck="false">${esc(unsupportedEditor.text)}</textarea>`}
      </div>`;
  }
  if (!documentState) {
    return `<section class="empty-state"><div class="empty-mark">✦</div><h2>パーティクル制作を始めましょう</h2><p>左のパーツから作成するか、既存ファイルを開いてください。</p><div class="drop-hint">パーツファイルをここへドラッグ＆ドロップ</div></section>`;
  }
  const definition = partDefinition(documentState.kind);
  let fields = definition.fields.map((field) => displayField(
    field.key, field.label, field.type, documentState!.data[field.key],
    "options" in field ? field.options : undefined,
    "min" in field ? field.min : undefined,
    "max" in field ? field.max : undefined,
    "step" in field ? field.step : undefined,
  )).join("");
  if (documentState.kind === "particle") {
    fields = definition.fields
      .filter((field) => !["shape", "imagePath", "orientation", "rotation"].includes(field.key))
      .map((field) => displayField(
        field.key, field.label, field.type, documentState!.data[field.key],
        "options" in field ? field.options : undefined,
        "min" in field ? field.min : undefined,
        "max" in field ? field.max : undefined,
        "step" in field ? field.step : undefined,
      )).join("");
    const shape = documentState.data.shape === "triangle" || documentState.data.shape === "image"
      ? documentState.data.shape
      : "circle";
    const imagePath = typeof documentState.data.imagePath === "string" ? documentState.data.imagePath : "";
    const orientation = Number(documentState.data.orientation ?? 0);
    const rotation = Number(documentState.data.rotation ?? 0);
    const shapeRow = `
      <div class="particle-shape-row">
        <label>形状<select id="particle-shape-select" data-field="shape"><option value="circle" ${shape === "circle" ? "selected" : ""}>circle</option><option value="triangle" ${shape === "triangle" ? "selected" : ""}>triangle</option><option value="image" ${shape === "image" ? "selected" : ""}>画像指定</option></select></label>
        <label>回転（正面）<input id="particle-rotation" data-field="rotation" type="number" min="0" max="1" step="0.01" value="${rotation.toFixed(2)}"></label>
        ${shape === "image" ? `<label>画像パス<input id="particle-image-path" data-field="imagePath" type="text" value="${esc(imagePath)}" placeholder="images/example.png"></label>` : ""}
        ${shape !== "circle" ? `<label>向き <span>カメラ 0 / ランダム 1</span><input id="particle-orientation" data-field="orientation" type="range" min="0" max="1" step="0.01" value="${orientation}"><output>${orientation.toFixed(2)}</output></label>` : ""}
      </div>`;
    fields = `${shapeRow}${fields}`;
  }
  return `
    <div class="part-header-row">
      <div class="part-name-description"><h1>${esc(definition.label)}</h1><p class="part-description">${esc(definition.description)}</p></div>
    </div>
    <div class="file-action-row">
      <h1 class="file-name-heading">${esc(fileDisplayName(currentPath))}</h1>
      <button id="save-button" class="primary" title="現在のパーツを保存 (Ctrl+S)">保存 <kbd>Ctrl S</kbd></button>
      <button id="export-button" class="primary" title="ワークスペースの out ディレクトリへProtobufを出力">Protobufを出力</button>
    </div>
    ${renderMetadata(documentState)}
    <section class="section">
      <div class="field-grid">${fields}</div>
    </section>
    ${renderReferenceWarnings()}
    ${renderAiMetadata(documentState)}
  `;
}

function renderReferenceWarnings(): string {
  const refs = documentState ? findReferences(documentState.data) : [];
  if (!refs.length) return "";
  const rows = refs.map((reference, index) => {
    const refPath = reference.path || "(パス未設定)";
    const normalizedPath = reference.path.replace(/[\\/]/g, "/").toLowerCase();
    const pathEntry = workspaceDocuments.find((entry) => relativePath(entry.path).replace(/[\\/]/g, "/").toLowerCase() === normalizedPath);
    const uuidEntries = workspaceDocuments.filter((entry) => entry.document.uuid === reference.uuid);
    if (!reference.path && !reference.uuid) return "";
    if (pathEntry?.document.uuid === reference.uuid) {
      return `<div class="reference-row"><span class="reference-state ok">●</span><code>${esc(refPath)}</code><span>パス・UUID一致</span></div>`;
    }

    let message = "参照先が見つかりません";
    if (!reference.path || !reference.uuid) message = "相対パスとUUIDの両方が必要です";
    else if (uuidEntries.length > 1) message = `UUIDが重複しています (${uuidEntries.length}件)`;
    else if (pathEntry && uuidEntries.length === 0) message = "パス先は存在しますがUUIDが異なります";
    else if (uuidEntries.length === 1) message = pathEntry ? "パス先とUUIDが不一致です" : "UUIDから参照先を特定できます";

    const candidates = new Map<string, { path: string; uuid: string }>();
    if (pathEntry) candidates.set(pathEntry.path, { path: pathEntry.path, uuid: pathEntry.document.uuid });
    uuidEntries.forEach((entry) => candidates.set(entry.path, { path: entry.path, uuid: entry.document.uuid }));
    const choice = candidates.size
      ? `<select data-ref-choice="${index}">${[...candidates.values()].map((candidate) => `<option value="${esc(candidate.path)}">${esc(relativePath(candidate.path))}</option>`).join("")}</select><button class="resolve-reference" data-ref-resolve="${index}">修正</button>`
      : "";
    return `<div class="reference-row unresolved"><span class="reference-state warning">!</span><code>${esc(refPath)}</code><span>${esc(message)}</span>${choice}</div>`;
  }).join("");
  const readErrors = workspaceReadErrors.map((file) => `<div class="reference-row"><span class="reference-state warning">!</span><code>${esc(file)}</code><span>パーツ形式を読み込めません</span></div>`).join("");
  return `<section class="section references"><div class="section-heading"><span>参照状態</span><button id="refresh-references" class="text-button">再検査</button></div>${rows}${readErrors}</section>`;
}

function renderSidebar(): string {
  const renderTree = (nodes: WorkspaceTreeNode[], depth = 0): string => nodes.map((node) => {
    const expanded = expandedDirectories.has(node.path);
    const openAbsolute = currentPath && workspacePath
      ? `${workspacePath}\\${node.path.replace(/\//g, "\\")}`
      : null;
    const isOpen = node.type === "file" && openAbsolute?.toLowerCase() === currentPath?.toLowerCase();
    const icon = node.type === "directory"
      ? (expanded
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h7l2 2h9v9H3z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="m9 12 3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h7l2 2h9v9H3z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="m12 10 3 3-3 3" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>')
      : partIconSvg(kindByFilePath(node.path));
    return `
      <div class="tree-node" style="--tree-depth:${depth}">
        <button class="tree-entry ${selectedWorkspaceEntry === node.path ? "selected" : ""} ${isOpen ? "open-file" : ""}" draggable="true" data-tree-path="${esc(node.path)}" data-tree-type="${node.type}" title="${esc(node.path)}">
          <span class="tree-icon">${icon}</span><span class="tree-name">${esc(node.name)}</span>
        </button>
        ${node.type === "directory" && expanded && node.children.length ? `<div class="tree-children">${renderTree(node.children, depth + 1)}</div>` : ""}
      </div>`;
  }).join("");
  const tree = workspaceTree.length
    ? renderTree(workspaceTree)
    : `<div class="muted sidebar-empty">${workspacePath ? "表示できるファイル・フォルダーはありません" : "ワークスペース未選択"}</div>`;
  return `
    <aside class="sidebar">
      <button class="brand" id="logo-home" title="ホームタブを開く"><div class="brand-icon">G</div><div><strong>GAMEBASE</strong><small>PARTICLE STUDIO</small></div></button>
      <div class="workspace-section">
        <div class="workspace-heading"><div><div class="nav-label">ワークスペース</div><div class="workspace-name" title="${esc(workspacePath ?? "")}">${esc(workspacePath ? workspacePath.split(/[\\\\/]/).filter(Boolean).pop() : "未選択")}</div></div><div class="workspace-heading-actions"><button id="workspace-add" class="icon-button" title="ファイルまたはフォルダーを作成">＋</button><button id="workspace-button" class="icon-button" title="ワークスペースを開く">⌂</button></div></div>
        <div class="file-list workspace-tree">${tree}</div>
      </div>
      <div class="sidebar-bottom"><button id="keymap-button" class="text-button">キーボードショートカット</button></div>
    </aside>`;
}

function renderPreview(): string {
  if (unsupportedEditor) return "";
  const name = documentState ? partDefinition(documentState.kind).label : "プレビュー";
  const icon = partIconSvg(documentState?.kind ?? null);
  const views = documentState?.kind === "particle"
      ? `<div class="preview-views"><label class="particle-motion-slider"><span>移動プレビュー</span><input id="particle-motion-slider" type="range" min="0" max="1" step="0.01" value="${particleMotionAmount.toFixed(2)}"><output id="particle-motion-output">${particleMotionAmount.toFixed(2)}</output></label></div>`
      : "";
  const canvases = documentState?.kind === "particle-guide-line"
    ? `<div class="guide-three-view"><div><span>前面</span><canvas id="guide-canvas-front" width="260" height="220"></canvas></div><div><span>上面</span><canvas id="guide-canvas-top" width="260" height="220"></canvas></div><div><span>側面</span><canvas id="guide-canvas-side" width="260" height="220"></canvas></div></div>`
    : documentState?.kind === "particle"
      ? `<div class="particle-preview-layout">
          <div class="particle-preview-grid">${Array.from({ length: 9 }, (_, index) => `<canvas id="particle-sub-canvas-${index}" width="150" height="120" title="ランダム確認 ${index + 1}"></canvas>`).join("")}</div>
          <div class="particle-preview-main"><span>メイン（ランダム要素固定）</span><canvas id="preview-canvas" width="520" height="420"></canvas></div>
        </div>`
    : `<div class="canvas-wrap three-wrap"><canvas id="preview-canvas" width="520" height="420"></canvas></div>`;
  return `<aside class="preview-panel"><div class="preview-heading"><div class="preview-title"><span class="preview-kind-icon">${icon}</span><div><div class="eyebrow">LIVE PREVIEW</div><h2>${esc(name)}</h2></div></div><span class="live-dot">●</span></div>${canvases}<div class="preview-caption">${documentState ? "設定の変更をプレビューに反映します" : "パーツを選択するとプレビューを表示します"}</div>${views}</aside>`;
}

function renderTabs(): string {
  const tabs = editorTabs.map((tab) => `
    <button class="editor-tab ${tab.id === activeTabId ? "active" : ""}" data-tab-id="${tab.id}" title="${esc(tabDisplayTitle(tab))}">
      <span class="tab-part-icon">${partIconSvg(tab.kind)}</span><span class="tab-dirty ${tab.dirty ? "visible" : ""}" title="未保存の変更">●</span><span data-tab-title="${tab.id}">${esc(tabDisplayTitle(tab))}</span><span class="tab-close" data-close-tab="${tab.id}" title="タブを閉じる">×</span>
    </button>`).join("");
  return `<div class="tab-bar">${tabs}</div>`;
}

function render(): void {
  if (!app) return;
  if (!workspacePath) {
    app.innerHTML = `
      <main class="workspace-setup">
        <div class="setup-card">
          <div class="brand-icon setup-logo">G</div>
          <div class="eyebrow">GAMEBASE PARTICLE STUDIO</div>
          <h1>ワークスペースを選択してください</h1>
          <p>パーツファイルと出力物を管理するため、最初にワークスペースのディレクトリを選びます。選択したディレクトリに .gamebase.workspace が作成されます。</p>
          <button id="setup-workspace" class="primary">ディレクトリを選んで作成</button>
        </div>
      </main>`;
    document.querySelector("#setup-workspace")?.addEventListener("click", () => void chooseWorkspace());
    return;
  }
  const definition = documentState ? partDefinition(documentState.kind) : null;
  app.innerHTML = `
    ${renderSidebar()}
    <main class="main-area">
      <header class="topbar"><div class="breadcrumbs"><button id="page-back" title="前のタブ履歴 (Alt+←)">‹</button><button id="page-forward" title="次のタブ履歴 (Alt+→)">›</button><span>ツール</span><b>/</b><span>${definition ? esc(definition.label) : "ホーム"}</span></div><div class="topbar-right"><span id="status" role="status">準備完了</span><button id="undo-button" class="icon-button" title="元に戻す (Ctrl+Z)">↶</button><button id="redo-button" class="icon-button" title="やり直す (Ctrl+Y)">↷</button></div></header>
      ${renderTabs()}
      <div class="workspace-layout ${unsupportedEditor ? "no-preview" : ""}"><section class="editor-panel">${renderEditor()}</section>${renderPreview()}</div>
    </main>`;
  bindEvents();
  updateHistoryButtons();
  drawPreview();
}

function renderHeader(): void {
  const title = document.querySelector("h1");
  if (title && documentState) {
    title.textContent = fileDisplayName(currentPath);
    syncActiveTab();
  }
}

function bindEvents(): void {
  document.querySelector("#save-unsupported-button")?.addEventListener("click", () => void saveUnsupportedText());
  document.querySelector("#unsupported-text-editor")?.addEventListener("input", (event) => {
    if (!unsupportedEditor) return;
    const next = (event.currentTarget as HTMLTextAreaElement).value;
    if (next === unsupportedEditor.text) return;
    unsupportedTextUndo.push(unsupportedEditor.text);
    if (unsupportedTextUndo.length > 100) unsupportedTextUndo.shift();
    unsupportedTextRedo = [];
    unsupportedEditor.text = next;
    const tab = editorTabs.find((item) => item.id === activeTabId);
    if (tab?.unsupported) tab.unsupported.text = next;
    if (tab) tab.dirty = true;
    syncActiveTab();
  });
  document.querySelector("#logo-home")?.addEventListener("click", openHomeTab);
  document.querySelector(".workspace-tree")?.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    selectedWorkspaceEntry = null;
    showWorkspaceContextMenu(event as MouseEvent);
  });
  document.querySelector(".workspace-tree")?.addEventListener("dragover", (event) => event.preventDefault());
  document.querySelector(".workspace-tree")?.addEventListener("drop", (event) => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-tree-type=\"directory\"]")) return;
    event.preventDefault();
    const source = (event as DragEvent).dataTransfer?.getData("application/x-gamebase-workspace-entry");
    if (source) void moveWorkspaceEntry(source, "");
  });
  document.querySelectorAll<HTMLButtonElement>("[data-tab-id]").forEach((button) => {
    button.addEventListener("click", (event) => {
      const close = (event.target as HTMLElement).closest("[data-close-tab]");
      if (close) {
        event.stopPropagation();
        closeTab(close.getAttribute("data-close-tab")!);
      } else {
        activateTab(button.dataset.tabId!);
      }
    });
    button.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      showTabContextMenu(event as MouseEvent, button.dataset.tabId!);
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-open-path]").forEach((button) => {
    button.addEventListener("dblclick", () => void loadFile(button.dataset.openPath!));
    button.addEventListener("click", () => {
      if (button.dataset.openPath === currentPath) void loadFile(button.dataset.openPath);
      else showStatus("ファイルを開くにはダブルクリックしてください");
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-tree-path]").forEach((button) => {
    button.addEventListener("dragstart", (event) => {
      const dragEvent = event as DragEvent;
      dragEvent.dataTransfer?.setData("application/x-gamebase-workspace-entry", button.dataset.treePath!);
      if (dragEvent.dataTransfer) dragEvent.dataTransfer.effectAllowed = "move";
    });
    button.addEventListener("dragover", (event) => {
      if (button.dataset.treeType !== "directory") return;
      event.preventDefault();
      button.classList.add("drop-target");
    });
    button.addEventListener("dragleave", () => button.classList.remove("drop-target"));
    button.addEventListener("drop", (event) => {
      if (button.dataset.treeType !== "directory") return;
      event.preventDefault();
      event.stopPropagation();
      button.classList.remove("drop-target");
      const source = (event as DragEvent).dataTransfer?.getData("application/x-gamebase-workspace-entry");
      if (source) void moveWorkspaceEntry(source, button.dataset.treePath!);
    });
    button.addEventListener("click", () => {
      selectedWorkspaceEntry = button.dataset.treePath!;
      document.querySelectorAll("[data-tree-path]").forEach((entry) => entry.classList.toggle("selected", entry === button));
      if (button.dataset.treeType === "directory") {
        if (expandedDirectories.has(selectedWorkspaceEntry)) expandedDirectories.delete(selectedWorkspaceEntry);
        else expandedDirectories.add(selectedWorkspaceEntry);
        render();
      }
    });
    button.addEventListener("dblclick", () => {
      if (button.dataset.treeType !== "file") return;
      const fullPath = workspacePath ? `${workspacePath}\\${button.dataset.treePath!.replace(/\//g, "\\")}` : "";
      if (fullPath) void loadFile(fullPath);
    });
    button.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      selectedWorkspaceEntry = button.dataset.treePath!;
      showWorkspaceEntryContextMenu(event as MouseEvent, selectedWorkspaceEntry, button.dataset.treeType as "file" | "directory");
    });
  });
  document.querySelector("#workspace-button")?.addEventListener("click", () => void chooseWorkspace());
  document.querySelector("#workspace-add")?.addEventListener("click", (event) => {
    showWorkspaceContextMenu(event as MouseEvent);
  });
  document.querySelector("#save-button")?.addEventListener("click", () => void saveFile());
  document.querySelector("#undo-button")?.addEventListener("click", undo);
  document.querySelector("#redo-button")?.addEventListener("click", redo);
  document.querySelector("#page-back")?.addEventListener("click", () => goHistory(-1));
  document.querySelector("#page-forward")?.addEventListener("click", () => goHistory(1));
  document.querySelector("#keymap-button")?.addEventListener("click", showKeymap);
  document.querySelector("#refresh-references")?.addEventListener("click", () => void refreshWorkspace());
  document.querySelector("#export-button")?.addEventListener("click", () => void exportScenario());
  document.querySelector("#point-add")?.addEventListener("click", addGuidePoint);
  document.querySelectorAll<HTMLButtonElement>("[data-point-remove]").forEach((button) => {
    button.addEventListener("click", () => removeGuidePoint(Number(button.dataset.pointRemove)));
  });
  document.querySelector<HTMLInputElement>("#particle-motion-slider")?.addEventListener("input", (event) => {
    const value = Number((event.currentTarget as HTMLInputElement).value);
    particleMotionAmount = Math.max(0, Math.min(1, value));
    const output = document.querySelector<HTMLOutputElement>("#particle-motion-output");
    if (output) output.value = value.toFixed(2);
    schedulePersonalWorkspaceSave();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-ref-resolve]").forEach((button) => {
    button.addEventListener("click", () => resolveReference(Number(button.dataset.refResolve)));
  });
  bindFieldEvents();
  bindMetadataEvents();
  bindDropEvents();
}

function bindFieldEvents(): void {
  document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("[data-field]").forEach((control) => {
    const update = (): void => {
      if (!documentState) return;
      const before = pendingSnapshot ?? snapshot();
      const key = control.dataset.field!;
      if (control instanceof HTMLTextAreaElement && control.dataset.type === "json") {
        try {
          documentState.data[key] = JSON.parse(control.value) as unknown;
          control.classList.remove("invalid");
        } catch {
          control.classList.add("invalid");
          showStatus(`「${control.previousElementSibling?.textContent ?? key}」のJSONを確認してください`, true);
          return;
        }
      } else if (control instanceof HTMLInputElement && control.type === "number") {
        documentState.data[key] = control.value === "" ? 0 : Number(control.value);
      } else {
        documentState.data[key] = control.value;
      }
      markEdited(before);
      drawPreview();
    };
    control.addEventListener("input", update);
    control.addEventListener("change", update);
  });
  document.querySelectorAll<HTMLSelectElement>('[data-field="shape"], [data-field="glowColorMode"], [data-field="coreColorMode"]').forEach((control) => {
    control.addEventListener("change", () => {
      if (!documentState) return;
      const before = pendingSnapshot ?? snapshot();
      const key = control.dataset.field!;
      documentState.data[key] = control.value;
      markEdited(before);
      render();
    });
  });
  document.querySelector<HTMLInputElement>("#particle-image-path")?.addEventListener("input", (event) => {
    if (!documentState) return;
    const before = pendingSnapshot ?? snapshot();
    documentState.data.imagePath = (event.currentTarget as HTMLInputElement).value;
    markEdited(before);
    drawPreview();
  });
  document.querySelector<HTMLInputElement>("#particle-orientation")?.addEventListener("input", (event) => {
    if (!documentState) return;
    const before = pendingSnapshot ?? snapshot();
    const value = Math.max(0, Math.min(1, Number((event.currentTarget as HTMLInputElement).value)));
    documentState.data.orientation = value;
    const output = (event.currentTarget as HTMLInputElement).parentElement?.querySelector("output");
    if (output) output.value = value.toFixed(2);
    markEdited(before);
    drawPreview();
  });
  document.querySelector<HTMLInputElement>("#particle-rotation")?.addEventListener("input", (event) => {
    if (!documentState) return;
    const before = pendingSnapshot ?? snapshot();
    documentState.data.rotation = Math.max(0, Math.min(1, Number((event.currentTarget as HTMLInputElement).value)));
    markEdited(before);
    drawPreview();
  });
  document.querySelectorAll<HTMLInputElement>("[data-color-key]").forEach((control) => {
    control.addEventListener("input", () => {
      if (!documentState) return;
      const key = control.dataset.colorKey!;
      const field = control.dataset.colorField!;
      const color = documentState.data[key] && typeof documentState.data[key] === "object"
        ? documentState.data[key] as Record<string, unknown>
        : {};
      color[field] = Number(control.value);
      const modeKey = key === "glowColor" ? "glowColorMode" : "coreColorMode";
      color.mode = documentState.data[modeKey] === "AHSV" ? "AHSV" : "ARGB";
      documentState.data[key] = color;
      markEdited(pendingSnapshot ?? snapshot());
      drawPreview();
    });
  });
  document.querySelectorAll<HTMLSelectElement>("[data-color-mode-key]").forEach((control) => {
    control.addEventListener("change", () => {
      if (!documentState) return;
      const key = control.dataset.colorModeKey!;
      const modeKey = key === "glowColor" ? "glowColorMode" : "coreColorMode";
      documentState.data[modeKey] = control.value;
      const color = documentState.data[key] && typeof documentState.data[key] === "object"
        ? documentState.data[key] as Record<string, unknown>
        : {};
      color.mode = control.value;
      documentState.data[key] = color;
      markEdited(pendingSnapshot ?? snapshot());
      render();
    });
  });
  document.querySelectorAll<HTMLInputElement>("[data-color-picker]").forEach((control) => {
    control.addEventListener("input", () => {
      if (!documentState) return;
      const key = control.dataset.colorPicker!;
      const hex = (control.value.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i) ?? []);
      if (hex.length !== 4) return;
      const color = documentState.data[key] && typeof documentState.data[key] === "object"
        ? documentState.data[key] as Record<string, unknown>
        : {};
      const modeKey = key === "glowColor" ? "glowColorMode" : "coreColorMode";
      if (documentState.data[modeKey] === "AHSV") {
        const rgb = { r: parseInt(hex[1]!, 16), g: parseInt(hex[2]!, 16), b: parseInt(hex[3]!, 16) };
        const max = Math.max(rgb.r, rgb.g, rgb.b) / 255;
        const min = Math.min(rgb.r, rgb.g, rgb.b) / 255;
        const delta = max - min;
        let h = 0;
        if (delta !== 0) {
          if (max === rgb.r / 255) h = ((rgb.g - rgb.b) / 255) / delta;
          else if (max === rgb.g / 255) h = 2 + ((rgb.b - rgb.r) / 255) / delta;
          else h = 4 + ((rgb.r - rgb.g) / 255) / delta;
          h /= 6;
          if (h < 0) h += 1;
        }
        color.mode = "AHSV";
        color.h = h;
        color.s = max === 0 ? 0 : delta / max;
        color.v = max;
      } else {
        color.mode = "ARGB";
        color.r = parseInt(hex[1]!, 16) / 255;
        color.g = parseInt(hex[2]!, 16) / 255;
        color.b = parseInt(hex[3]!, 16) / 255;
      }
      documentState.data[key] = color;
      markEdited(pendingSnapshot ?? snapshot());
      render();
    });
  });
  document.querySelectorAll<HTMLInputElement>("[data-point-index][data-point-axis]").forEach((control) => {
    control.addEventListener("input", () => {
      if (!documentState) return;
      const before = pendingSnapshot ?? snapshot();
      const points = guidePoints();
      const index = Number(control.dataset.pointIndex);
      const axis = control.dataset.pointAxis as keyof Point3;
      if (!points[index] || !["x", "y", "z"].includes(axis)) return;
      points[index][axis] = Math.max(-1, Math.min(1, Number(control.value)));
      documentState.data.points = points;
      markEdited(before);
      drawPreview();
    });
  });
  document.querySelectorAll<HTMLInputElement>("[data-bezier-index][data-bezier-axis]").forEach((control) => {
    control.addEventListener("input", () => {
      if (!documentState) return;
      const points = documentState.data.controlPoints;
      if (!Array.isArray(points)) return;
      const index = Number(control.dataset.bezierIndex);
      const axis = control.dataset.bezierAxis as "x" | "y";
      const point = points[index] as { x: number; y: number } | undefined;
      if (!point) return;
      point[axis] = Math.max(0, Math.min(1, Number(control.value)));
      markEdited(pendingSnapshot ?? snapshot());
      drawPreview();
    });
  });
  document.querySelectorAll<HTMLInputElement>("[data-vector-key]").forEach((control) => {
    control.addEventListener("input", () => {
      if (!documentState) return;
      const key = control.dataset.vectorKey!;
      const axis = control.dataset.vectorAxis!;
      const obj = documentState.data[key] && typeof documentState.data[key] === "object"
        ? documentState.data[key] as Record<string, unknown>
        : {};
      obj[axis] = Number(control.value);
      documentState.data[key] = obj;
      markEdited(pendingSnapshot ?? snapshot());
      drawPreview();
    });
  });
  document.querySelectorAll<HTMLInputElement>("[data-magnitude-key]").forEach((control) => {
    control.addEventListener("input", () => {
      if (!documentState) return;
      const key = control.dataset.magnitudeKey!;
      const obj = documentState.data[key] && typeof documentState.data[key] === "object"
        ? documentState.data[key] as Record<string, unknown>
        : {};
      obj.magnitude = Number(control.value);
      documentState.data[key] = obj;
      markEdited(pendingSnapshot ?? snapshot());
    });
  });
  document.querySelectorAll<HTMLInputElement>("[data-direction-key]").forEach((control) => {
    control.addEventListener("input", () => {
      if (!documentState) return;
      const key = control.dataset.directionKey!;
      const obj = documentState.data[key] && typeof documentState.data[key] === "object"
        ? documentState.data[key] as Record<string, unknown>
        : {};
      const directions = Array.isArray(obj.directions) ? obj.directions as Array<Record<string, unknown>> : [];
      const index = Number(control.dataset.directionIndex);
      const field = control.dataset.directionField!;
      if (!directions[index]) return;
      directions[index][field] = control.type === "number" ? Number(control.value) : control.value;
      obj.directions = directions;
      documentState.data[key] = obj;
      markEdited(pendingSnapshot ?? snapshot());
    });
  });
  document.querySelectorAll<HTMLInputElement>("[data-reference-key]").forEach((control) => {
    control.addEventListener("input", () => {
      if (!documentState) return;
      const key = control.dataset.referenceKey!;
      const ref = documentState.data[key] && typeof documentState.data[key] === "object"
        ? documentState.data[key] as Reference
        : { path: "", uuid: "" };
      ref[control.dataset.referenceField as "path" | "uuid"] = control.value;
      documentState.data[key] = ref;
      markEdited(pendingSnapshot ?? snapshot());
    });
  });
  document.querySelectorAll<HTMLInputElement>("[data-emission-index]").forEach((control) => {
    control.addEventListener("input", () => {
      if (!documentState) return;
      const items = Array.isArray(documentState.data.emissions) ? documentState.data.emissions as Array<Record<string, unknown>> : [];
      const index = Number(control.dataset.emissionIndex);
      const field = control.dataset.emissionField!;
      const item = items[index];
      if (!item) return;
      if (field === "emissionPath" || field === "particlePath") {
        const key = field === "emissionPath" ? "emissionRule" : "particle";
        const ref = item[key] && typeof item[key] === "object" ? item[key] as Reference : { path: "", uuid: "" };
        ref.path = control.value;
        item[key] = ref;
      } else if (field === "fadeIn" || field === "fadeOut") {
        const fade = item.fade && typeof item.fade === "object" ? item.fade as Record<string, unknown> : {};
        fade[field === "fadeIn" ? "in" : "out"] = Number(control.value);
        item.fade = fade;
      } else {
        item[field] = control.value;
      }
      documentState.data.emissions = items;
      markEdited(pendingSnapshot ?? snapshot());
    });
  });
  document.querySelectorAll<HTMLInputElement>("[data-timeline-index]").forEach((control) => {
    control.addEventListener("input", () => {
      if (!documentState) return;
      const items = Array.isArray(documentState.data.timeline) ? documentState.data.timeline as Array<Record<string, unknown>> : [];
      const index = Number(control.dataset.timelineIndex);
      const field = control.dataset.timelineField!;
      const item = items[index];
      if (!item) return;
      if (field === "linePath") {
        const line = item.line && typeof item.line === "object" ? item.line as Reference : { path: "", uuid: "" };
        line.path = control.value;
        item.line = line;
      } else {
        item[field] = control.type === "number" ? Number(control.value) : control.value;
      }
      documentState.data.timeline = items;
      markEdited(pendingSnapshot ?? snapshot());
    });
  });
}

function guidePoints(): Point3[] {
  const points = documentState?.data.points;
  if (!Array.isArray(points)) return [];
  return points.map((point) => {
    if (!point || typeof point !== "object") return { x: 0, y: 0, z: 0 };
    const value = point as Partial<Point3>;
    return { x: Number(value.x ?? 0), y: Number(value.y ?? 0), z: Number(value.z ?? 0) };
  });
}

function addGuidePoint(): void {
  if (!documentState || documentState.kind !== "particle-guide-line") return;
  const before = snapshot();
  documentState.data.points = [...guidePoints(), { x: 0, y: 0, z: 0 }];
  markEdited(before);
  render();
}

function removeGuidePoint(index: number): void {
  if (!documentState || documentState.kind !== "particle-guide-line") return;
  const points = guidePoints();
  if (points.length <= 2 || index < 0 || index >= points.length) return;
  const before = snapshot();
  points.splice(index, 1);
  documentState.data.points = points;
  markEdited(before);
  render();
}

function bindMetadataEvents(): void {
  const setText = (selector: string, update: (value: string) => void): void => {
    const field = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
    field?.addEventListener("input", () => {
      if (!documentState) return;
      const before = pendingSnapshot ?? snapshot();
      update(field.value);
      markEdited(before);
      renderHeader();
    });
  };
  setText("#meta-description", (value) => { if (documentState) documentState.description = value; });
  setText("#ai-initial-model", (value) => { if (documentState) documentState.ai.initialGeneration.model = value; });
  setText("#ai-initial-prompt", (value) => { if (documentState) documentState.ai.initialGeneration.prompt = value; });
  setText("#ai-latest-model", (value) => { if (documentState) documentState.ai.latestGeneration.model = value; });
  setText("#ai-latest-prompt", (value) => { if (documentState) documentState.ai.latestGeneration.prompt = value; });
  const checkboxes: Array<[string, keyof PartDocument["ai"]]> = [
    ["#ai-initial", "initiallyAiGenerated"], ["#ai-human", "humanEdited"], ["#ai-edited", "aiEdited"],
  ];
  checkboxes.forEach(([selector, key]) => {
    document.querySelector<HTMLInputElement>(selector)?.addEventListener("change", (event) => {
      if (!documentState) return;
      const before = pendingSnapshot ?? snapshot();
      (documentState.ai[key] as boolean) = (event.currentTarget as HTMLInputElement).checked;
      markEdited(before);
    });
  });
}

async function chooseWorkspace(): Promise<void> {
  const path = await window.gamebase.chooseWorkspace();
  if (!path) return;
  await openWorkspace(path);
}

async function openWorkspace(path: string): Promise<void> {
  workspacePath = path;
  unsupportedEditor = null;
  try {
    await window.gamebase.initializeWorkspace(path);
  } catch (error) {
    showStatus(`ワークスペース設定を保存できません: ${String(error)}`, true);
  }
  await refreshWorkspace();
  await restorePersonalWorkspaceState();
  render();
}

function schedulePersonalWorkspaceSave(): void {
  if (!workspacePath) return;
  if (personalSaveTimer !== undefined) window.clearTimeout(personalSaveTimer);
  personalSaveTimer = window.setTimeout(() => {
    syncActiveTab();
    void window.gamebase.writePersonalWorkspaceState(workspacePath!, {
      formatVersion: "0.0",
      tabs: editorTabs.map((tab) => ({
        id: tab.id,
        title: tab.title,
        kind: tab.kind,
        filePath: tab.filePath,
        document: tab.document,
        unsupported: tab.unsupported,
      })),
      activeTabId,
      history: pageHistory,
      historyIndex,
      particleMotionAmount,
    });
  }, 250);
}

async function restorePersonalWorkspaceState(): Promise<void> {
  if (!workspacePath) return;
  const state = await window.gamebase.readPersonalWorkspaceState(workspacePath);
  if (!state || typeof state !== "object") return;
  const personal = state as {
    tabs?: Array<{ id?: string; title?: string; kind?: EditorTab["kind"]; filePath?: string | null; document?: PartDocument | null; unsupported?: EditorTab["unsupported"] }>;
    activeTabId?: string | null;
    history?: string[];
    historyIndex?: number;
    particleMotionAmount?: number;
  };
  particleMotionAmount = typeof personal.particleMotionAmount === "number"
    ? Math.max(0, Math.min(1, personal.particleMotionAmount))
    : 0;
  if (!Array.isArray(personal.tabs) || !personal.tabs.length) return;
  editorTabs = personal.tabs.map((tab) => ({
    id: tab.id || crypto.randomUUID(),
    title: tab.title || "タブ",
    kind: tab.kind ?? null,
    filePath: tab.filePath ?? null,
    document: tab.document ?? null,
    dirty: false,
    unsupported: tab.unsupported ?? null,
  }));
  activeTabId = personal.activeTabId && editorTabs.some((tab) => tab.id === personal.activeTabId)
    ? personal.activeTabId
    : editorTabs[0]!.id;
  pageHistory = Array.isArray(personal.history)
    ? personal.history.filter((id) => editorTabs.some((tab) => tab.id === id))
    : [];
  historyIndex = typeof personal.historyIndex === "number" ? personal.historyIndex : pageHistory.length - 1;
  const active = editorTabs.find((tab) => tab.id === activeTabId);
  if (active) {
    documentState = active.document ? structuredClone(active.document) : null;
    currentPath = active.filePath;
    unsupportedEditor = active.unsupported && active.filePath
      ? { filePath: active.filePath, text: active.unsupported.text, binary: active.unsupported.binary, image: active.unsupported.image }
      : null;
  }
}

async function refreshWorkspace(): Promise<void> {
  if (!workspacePath) return;
  try {
    workspaceFiles = await window.gamebase.listFiles(workspacePath);
    workspaceTree = await window.gamebase.listWorkspaceTree(workspacePath) as WorkspaceTreeNode[];
    if (expandedDirectories.size === 0) {
      workspaceTree.forEach((node) => {
        if (node.type === "directory") expandedDirectories.add(node.path);
      });
    }
    workspaceFiles.sort((a, b) => a.localeCompare(b));
    workspaceDocuments = [];
    workspaceReadErrors = [];
    for (const file of workspaceFiles) {
      try {
        const parsed: unknown = parse(await window.gamebase.readText(file));
        if (isPartDocument(parsed)) workspaceDocuments.push({ path: file, document: parsed });
        else workspaceReadErrors.push(relativePath(file));
      } catch {
        workspaceReadErrors.push(relativePath(file));
      }
    }
    render();
  } catch (error) {
    showStatus(`ワークスペースを読み込めません: ${String(error)}`, true);
  }
}

async function openDialog(): Promise<void> {
  const path = await window.gamebase.chooseOpenFile();
  if (path) await loadFile(path);
}

function findReferences(value: unknown): Reference[] {
  const found: Reference[] = [];
  const visited = new Set<object>();
  const visit = (item: unknown): void => {
    if (!item || typeof item !== "object" || visited.has(item)) return;
    visited.add(item);
    if ("path" in item && "uuid" in item && typeof item.path === "string" && typeof item.uuid === "string") {
      if (item.path || item.uuid) found.push(item as Reference);
      return;
    }
    if (Array.isArray(item)) item.forEach(visit);
    else Object.values(item).forEach(visit);
  };
  visit(value);
  return found;
}

function resolveReference(index: number): void {
  if (!documentState) return;
  const reference = findReferences(documentState.data)[index];
  const choice = document.querySelector<HTMLSelectElement>(`[data-ref-choice="${index}"]`);
  const selected = workspaceDocuments.find((entry) => entry.path === choice?.value);
  if (!reference || !selected) {
    showStatus("参照先を選択できませんでした。ワークスペースを再検査してください。", true);
    return;
  }
  const before = snapshot();
  reference.path = relativePath(selected.path).replace(/\\/g, "/");
  reference.uuid = selected.document.uuid;
  markEdited(before);
  render();
  showStatus("参照パスとUUIDを修正しました");
}


async function exportScenario(): Promise<void> {
  if (!documentState) return;
  if (!workspacePath) {
    showStatus("Protobuf出力にはワークスペースを選択してください", true);
    return;
  }
  try {
    if (!await saveFile() || !currentPath) return;
    const inputPaths = new Set<string>([relativePath(currentPath)]);
    for (const reference of findReferences(documentState.data)) {
      if (reference.path) inputPaths.add(reference.path.replace(/[\\/]/g, "/"));
    }
    const payload = encodeProtobufAsset({
      formatVersion: "0.0",
      kind: documentState.kind,
      part: documentState,
    });
    const sourceRelative = relativePath(currentPath).replace(/[\\/]/g, "/");
    const slash = sourceRelative.lastIndexOf("/");
    const directory = slash >= 0 ? sourceRelative.slice(0, slash) : "";
    const filename = slash >= 0 ? sourceRelative.slice(slash + 1) : sourceRelative;
    const outputPath = `out/${directory ? `${directory}/` : ""}${filename}.pb`;
    const result = await window.gamebase.exportScenario(workspacePath, outputPath, payload, [...inputPaths]);
    showStatus(`${result.updated ? "Protobufを出力しました" : "変更はありません"} · ${outputPath}`);
  } catch (error) {
    showStatus(`出力に失敗しました: ${error instanceof Error ? error.message : String(error)}`, true);
  }
}

function showKeymap(): void {
  const dialog = document.createElement("dialog");
  dialog.className = "keymap-dialog";
  dialog.innerHTML = `<form method="dialog"><button class="dialog-close" aria-label="閉じる">×</button></form><h2>キーボードショートカット</h2><div><span>保存</span><kbd>Ctrl + S</kbd></div><div><span>開く</span><kbd>Ctrl + O</kbd></div><div><span>元に戻す</span><kbd>Ctrl + Z</kbd></div><div><span>やり直す</span><kbd>Ctrl + Y</kbd></div><div><span>前 / 次のページ</span><kbd>Alt + ← / →</kbd></div><div><span>選択項目のリネーム</span><kbd>F2</kbd></div>`;
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove());
  dialog.showModal();
}

type ContextMenuItem =
  | { label: string; action: () => void }
  | { separator: true }
  | { label: string; children: ContextMenuItem[] };

function showContextMenu(event: MouseEvent, items: ContextMenuItem[]): void {
  document.querySelector(".context-menu")?.remove();
  const menu = document.createElement("div");
  menu.className = "context-menu";
  menu.style.left = `${event.clientX}px`;
  menu.style.top = `${event.clientY}px`;
  const buildItems = (container: HTMLElement, entries: ContextMenuItem[]): void => {
    entries.forEach((item) => {
      if ("separator" in item) {
        const separator = document.createElement("div");
        separator.className = "context-separator";
        container.append(separator);
      } else if ("children" in item) {
        const nested = document.createElement("div");
        nested.className = "context-nested";
        const trigger = document.createElement("button");
        trigger.innerHTML = `${esc(item.label)}<span>›</span>`;
        const submenu = document.createElement("div");
        submenu.className = "context-submenu";
        buildItems(submenu, item.children);
        nested.append(trigger, submenu);
        container.append(nested);
      } else {
        const button = document.createElement("button");
        button.textContent = item.label;
        button.addEventListener("click", () => {
          window.removeEventListener("mousedown", closeMenuOutside);
          menu.remove();
          item.action();
        });
        container.append(button);
      }
    });
  };
  buildItems(menu, items);
  document.body.append(menu);
  const closeMenuOutside = (outsideEvent: MouseEvent): void => {
    if (outsideEvent.target instanceof Node && menu.contains(outsideEvent.target)) return;
    menu.remove();
    window.removeEventListener("mousedown", closeMenuOutside);
  };
  window.setTimeout(() => window.addEventListener("mousedown", closeMenuOutside), 0);
}

function showTabContextMenu(event: MouseEvent, tabId: string): void {
  const index = editorTabs.findIndex((tab) => tab.id === tabId);
  showContextMenu(event, [
    { label: "その他のタブを閉じる", action: () => {
      [...editorTabs].filter((tab) => tab.id !== tabId).forEach((tab) => closeTab(tab.id));
    }},
    { separator: true },
    { label: "右のタブを閉じる", action: () => {
      [...editorTabs.slice(index + 1)].forEach((tab) => closeTab(tab.id));
    }},
    { label: "左のタブを閉じる", action: () => {
      [...editorTabs.slice(0, index)].forEach((tab) => closeTab(tab.id));
    }},
    { separator: true },
    { label: "未変更のタブを閉じる", action: () => {
      [...editorTabs].filter((tab) => !tab.dirty).forEach((tab) => closeTab(tab.id));
    }},
  ]);
}

function creationDirectory(relativeEntry: string | null = selectedWorkspaceEntry): string {
if (!relativeEntry) return "";
const node = findWorkspaceNode(relativeEntry);
if (node?.type === "directory") return relativeEntry.replace(/\\/g, "/");
const slash = relativeEntry.lastIndexOf("/");
return slash >= 0 ? relativeEntry.slice(0, slash) : "";
}

function findWorkspaceNode(relativePathValue: string): WorkspaceTreeNode | null {
const visit = (nodes: WorkspaceTreeNode[]): WorkspaceTreeNode | null => {
  for (const node of nodes) {
    if (node.path === relativePathValue) return node;
    const child = visit(node.children);
    if (child) return child;
  }
  return null;
};
return visit(workspaceTree);
}


async function createWorkspaceFolder(relativeEntry: string | null = selectedWorkspaceEntry, proposedName?: string): Promise<void> {
  if (!workspacePath) return;
  const name = proposedName?.trim() || "新しいフォルダー";
  try {
    const directory = creationDirectory(relativeEntry);
    const relativeName = directory ? `${directory}/${name}` : name;
    await window.gamebase.createWorkspaceFolder(workspacePath, relativeName);
    await refreshWorkspace();
    showStatus(`フォルダー「${name}」を作成しました`);
  } catch (error) {
    showStatus(error instanceof Error ? error.message : String(error), true);
  }
}

async function createWorkspaceFile(relativeEntry: string | null = selectedWorkspaceEntry, proposedName?: string): Promise<void> {
  if (!workspacePath) return;
  const name = proposedName?.trim() || "新しいテキストファイル.txt";
  try {
    const directory = creationDirectory(relativeEntry);
    const relativeName = directory ? `${directory}/${name}` : name;
    const createdPath = await window.gamebase.createWorkspaceFile(workspacePath, relativeName);
    await refreshWorkspace();
    await loadFile(createdPath);
    const relativeCreated = relativePath(createdPath).replace(/\\/g, "/");
    selectedWorkspaceEntry = relativeCreated;
    showStatus(`テキストファイルを作成しました`);
    await renameWorkspaceEntry(relativeCreated);
  } catch (error) {
    showStatus(error instanceof Error ? error.message : String(error), true);
  }
}

async function createWorkspacePart(kind: PartKind, relativeEntry: string | null = selectedWorkspaceEntry, proposedName?: string): Promise<void> {
  if (!workspacePath) return;
  const defaultName = proposedName ?? `新しい${partDefinition(kind).label}`;
  try {
    const directory = creationDirectory(relativeEntry);
    const relativeName = directory ? `${directory}/${defaultName}` : defaultName;
    const filePath = await window.gamebase.createWorkspacePart(workspacePath, relativeName, kind);
    await refreshWorkspace();
    await loadFile(filePath);
    const relativeCreated = relativePath(filePath).replace(/\\/g, "/");
    selectedWorkspaceEntry = relativeCreated;
    showStatus(`新規${partDefinition(kind).label}を作成しました`);
    await renameWorkspaceEntry(relativeCreated);
  } catch (error) {
    showStatus(error instanceof Error ? error.message : String(error), true);
  }
}

function showWorkspaceContextMenu(event: MouseEvent): void {
  showContextMenu(event, [
    { label: "新規作成", children: [
      { label: "フォルダー", action: () => void createWorkspaceFolder(selectedWorkspaceEntry, "新しいフォルダー") },
      { label: "テキストファイル", action: () => void createWorkspaceFile(selectedWorkspaceEntry, "新しいテキストファイル.txt") },
      { separator: true },
      { label: "パーツ", children: [
        { label: "ガイド線", action: () => void createWorkspacePart("particle-guide-line", selectedWorkspaceEntry, "新しいガイド線") },
        { label: "カスタムイージング", action: () => void createWorkspacePart("particle-easing", selectedWorkspaceEntry, "新しいカスタムイージング") },
        { label: "粒子", action: () => void createWorkspacePart("particle", selectedWorkspaceEntry, "新しい粒子") },
        { label: "放出ルール", action: () => void createWorkspacePart("particle-emission-rule", selectedWorkspaceEntry, "新しい放出ルール") },
        { label: "パーティクルライン", action: () => void createWorkspacePart("particle-line", selectedWorkspaceEntry, "新しいパーティクルライン") },
        { label: "パーティクルシナリオ", action: () => void createWorkspacePart("particle-scenario", selectedWorkspaceEntry, "新しいパーティクルシナリオ") },
      ]},
    ]},
  ]);
}

async function renameWorkspaceEntry(relativePathValue: string): Promise<void> {
  if (!workspacePath || !relativePathValue) return;
  const node = findWorkspaceNode(relativePathValue);
  if (!node) return;
  const initialName = node.type === "file"
    ? (() => {
      const dot = node.name.lastIndexOf(".");
      return dot > 0 ? node.name.slice(0, dot) : node.name;
    })()
    : node.name;
  const enteredName = await askRenameName(initialName);
  if (enteredName === null || !enteredName.trim()) return;
  const newName = node.type === "file"
    ? (() => {
      const dot = node.name.lastIndexOf(".");
      const extension = dot > 0 ? node.name.slice(dot) : "";
      const trimmed = enteredName.trim();
      if (!extension) return trimmed;
      if (trimmed.toLowerCase().endsWith(extension.toLowerCase())) return trimmed.slice(0, -extension.length) + extension;
      return `${trimmed}${extension}`;
    })()
    : enteredName.trim();
  if (newName === node.name) return;
  if (newName.includes("/") || newName.includes("\\") || newName.trim() === "." || newName.trim() === "..") {
    showStatus("ファイル名またはフォルダー名が無効です", true);
    return;
  }
  try {
    const renamedRelative = await window.gamebase.renameWorkspaceEntry(workspacePath, relativePathValue, newName.trim());
    const renamedAbsolute = `${workspacePath}\\${renamedRelative.replace(/\//g, "\\")}`;
    const oldAbsolute = `${workspacePath}\\${relativePathValue.replace(/\//g, "\\")}`;
    const normalizedOld = oldAbsolute.replace(/[\\/]/g, "\\").toLowerCase();
    editorTabs.forEach((tab) => {
      if ((tab.filePath?.replace(/[\\/]/g, "\\").toLowerCase() ?? "") === normalizedOld) {
        tab.filePath = renamedAbsolute;
        tab.title = fileDisplayName(renamedAbsolute);
      }
    });
    if ((currentPath?.replace(/[\\/]/g, "\\").toLowerCase() ?? "") === normalizedOld) {
      currentPath = renamedAbsolute;
      if (unsupportedEditor) unsupportedEditor.filePath = renamedAbsolute;
    }
    selectedWorkspaceEntry = renamedRelative;
    await refreshWorkspace();
    schedulePersonalWorkspaceSave();
    syncActiveTab();
    if (unsupportedEditor) unsupportedEditor.filePath = renamedAbsolute;
    if (documentState) renderHeader();
    render();
  } catch (error) {
    showStatus(error instanceof Error ? error.message : String(error), true);
  }
}

async function deleteWorkspaceEntry(relativePathValue: string): Promise<void> {
  if (!workspacePath || !relativePathValue) return;
  const node = findWorkspaceNode(relativePathValue);
  if (!node) return;
  if (!window.confirm(`${node.type === "directory" ? "フォルダー" : "ファイル"}「${node.name}」を削除しますか？`)) return;
  try {
    await window.gamebase.deleteWorkspaceEntry(workspacePath, relativePathValue);
    const absolute = `${workspacePath}\\${relativePathValue.replace(/\//g, "\\")}`;
    const directoryPrefix = `${absolute}\\`.toLowerCase();
    editorTabs
      .filter((tab) => {
        const tabPath = tab.filePath?.toLowerCase() ?? "";
        return tabPath === absolute.toLowerCase() || (node.type === "directory" && tabPath.startsWith(directoryPrefix));
      })
      .forEach((tab) => closeTab(tab.id));
    if (currentPath?.toLowerCase() === absolute.toLowerCase()) {
      documentState = null;
      currentPath = null;
      unsupportedEditor = null;
    }
    if (selectedWorkspaceEntry === relativePathValue) selectedWorkspaceEntry = null;
    await refreshWorkspace();
    render();
    showStatus(`${node.type === "directory" ? "フォルダー" : "ファイル"}を削除しました`);
  } catch (error) {
    showStatus(error instanceof Error ? error.message : String(error), true);
  }
}

async function moveWorkspaceEntry(relativeSource: string, relativeDirectory: string): Promise<void> {
  if (!workspacePath || !relativeSource || !relativeDirectory) return;
  try {
    const renamedRelative = await window.gamebase.moveWorkspaceEntry(workspacePath, relativeSource, relativeDirectory);
    const oldAbsolute = `${workspacePath}\\${relativeSource.replace(/\//g, "\\")}`;
    const newAbsolute = `${workspacePath}\\${renamedRelative.replace(/\//g, "\\")}`;
    editorTabs.forEach((tab) => {
      if (tab.filePath?.toLowerCase() === oldAbsolute.toLowerCase()) {
        tab.filePath = newAbsolute;
        tab.title = fileDisplayName(newAbsolute);
      }
      if (currentPath?.toLowerCase() === oldAbsolute.toLowerCase()) currentPath = newAbsolute;
    });
    selectedWorkspaceEntry = renamedRelative;
    await refreshWorkspace();
    schedulePersonalWorkspaceSave();
    showStatus(`移動しました · ${renamedRelative}`);
  } catch (error) {
    showStatus(error instanceof Error ? error.message : String(error), true);
  }
}

function showWorkspaceEntryContextMenu(event: MouseEvent, relativePathValue: string, type: "file" | "directory"): void {
  showContextMenu(event, [
    { label: "リネーム", action: () => void renameWorkspaceEntry(relativePathValue) },
    { label: "削除", action: () => void deleteWorkspaceEntry(relativePathValue) },
    { separator: true },
    { label: "新規作成", children: [
      { label: "フォルダー", action: () => void createWorkspaceFolder(relativePathValue, "新しいフォルダー") },
      { label: "テキストファイル", action: () => void createWorkspaceFile(relativePathValue, "新しいテキストファイル.txt") },
      { separator: true },
      { label: "パーツ", children: [
        { label: "ガイド線", action: () => void createWorkspacePart("particle-guide-line", type === "directory" ? relativePathValue : relativePathValue, "新しいガイド線") },
        { label: "カスタムイージング", action: () => void createWorkspacePart("particle-easing", relativePathValue, "新しいカスタムイージング") },
        { label: "粒子", action: () => void createWorkspacePart("particle", relativePathValue, "新しい粒子") },
        { label: "放出ルール", action: () => void createWorkspacePart("particle-emission-rule", relativePathValue, "新しい放出ルール") },
        { label: "パーティクルライン", action: () => void createWorkspacePart("particle-line", relativePathValue, "新しいパーティクルライン") },
        { label: "パーティクルシナリオ", action: () => void createWorkspacePart("particle-scenario", relativePathValue, "新しいパーティクルシナリオ") },
      ]},
    ]},
  ]);
}

function bindDropEvents(): void {
  app?.addEventListener("dragover", (event) => event.preventDefault());
  app?.addEventListener("drop", (event) => {
    event.preventDefault();
    const file = (event as DragEvent).dataTransfer?.files[0];
    if (!file) return;
    const path = window.gamebase.getPathForFile(file);
    if (path) void loadFile(path);
  });
}

function setupThreeCanvas(canvas: HTMLCanvasElement): { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.OrthographicCamera } {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setClearColor(0x141a24, 1);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const rect = canvas.getBoundingClientRect();
  const cssWidth = Math.max(1, rect.width || canvas.width);
  const cssHeight = Math.max(1, rect.height || canvas.height);
  renderer.setSize(cssWidth, cssHeight, false);
  const scene = new THREE.Scene();
  const aspect = cssWidth / cssHeight;
  const viewWidth = 2.3;
  const viewHeight = viewWidth / aspect;
  const camera = new THREE.OrthographicCamera(-viewWidth / 2, viewWidth / 2, viewHeight / 2, -viewHeight / 2, -10, 10);
  camera.position.z = 5;
  return { renderer, scene, camera };
}

function addPreviewGrid(scene: THREE.Scene, z = 0): void {
  const material = new THREE.LineBasicMaterial({ color: 0x273342, transparent: true, opacity: 0.75 });
  for (let i = -8; i <= 8; i++) {
    const p = i / 8;
    const vertical = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(p, -1, 0), new THREE.Vector3(p, 1, 0)]);
    const horizontal = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-1, p, 0), new THREE.Vector3(1, p, 0)]);
    const verticalLine = new THREE.Line(vertical, material);
    const horizontalLine = new THREE.Line(horizontal, material);
    verticalLine.position.z = z;
    horizontalLine.position.z = z;
    scene.add(verticalLine, horizontalLine);
  }
}

function drawGuideThreeViews(): void {
  const views: Array<{ id: string; axes: (point: Point3) => THREE.Vector3 }> = [
    { id: "front", axes: (p) => new THREE.Vector3(p.x, p.y, 0) },
    { id: "top", axes: (p) => new THREE.Vector3(p.x, p.z, 0) },
    { id: "side", axes: (p) => new THREE.Vector3(p.z, p.y, 0) },
  ];
  views.forEach(({ id, axes }) => {
    const canvas = document.querySelector<HTMLCanvasElement>(`#guide-canvas-${id}`);
    if (!canvas) return;
    const { renderer, scene, camera } = setupThreeCanvas(canvas);
    addPreviewGrid(scene, -0.5);
    const points = guidePoints().map((point) => axes(point));
    if (points.length) {
      const curve = new THREE.CatmullRomCurve3(points);
      const geometry = new THREE.BufferGeometry().setFromPoints(curve.getPoints(80));
      const curveLine = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: 0x70d6ff, linewidth: 3 }));
      curveLine.position.z = 0.1;
      scene.add(curveLine);
      points.forEach((point, index) => {
        const dot = new THREE.Mesh(
          new THREE.CircleGeometry(0.025, 20),
          new THREE.MeshBasicMaterial({ color: index === 0 ? 0xffffff : 0x54c7ec }),
        );
        dot.position.copy(point);
        dot.position.z = 0.2;
        scene.add(dot);
      });
      bindGuideCanvasDrag(canvas, id as GuideView);
    }
    renderer.render(scene, camera);
  });
}

function bindGuideCanvasDrag(canvas: HTMLCanvasElement, view: GuideView): void {
  if (canvas.dataset.dragBound) return;
  canvas.dataset.dragBound = "true";
  let dragged = -1;
  const hitTest = (event: PointerEvent): number => {
    const rect = canvas.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / rect.width - 0.5) * 2.3;
    const py = (0.5 - (event.clientY - rect.top) / rect.height) * 1.9;
    let nearest = -1;
    let nearestDistance = 0.08;
    guidePoints().forEach((point, index) => {
      const x = view === "side" ? point.z : point.x;
      const y = view === "top" ? point.z : point.y;
      const distance = Math.hypot(px - x, py - y);
      if (distance < nearestDistance) { nearestDistance = distance; nearest = index; }
    });
    return nearest;
  };
  canvas.addEventListener("pointerdown", (event) => {
    dragged = hitTest(event);
    if (dragged >= 0) canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (dragged < 0 || !documentState) return;
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width - 0.5) * 2.3));
    const y = Math.max(-1, Math.min(1, (0.5 - (event.clientY - rect.top) / rect.height) * 1.9));
    const points = guidePoints();
    if (view === "side") points[dragged]!.z = x;
    else points[dragged]!.x = x;
    if (view === "top") points[dragged]!.z = y;
    else points[dragged]!.y = y;
    const axes: Array<["x" | "y" | "z", number]> = [["x", points[dragged]!.x], ["y", points[dragged]!.y], ["z", points[dragged]!.z]];
    axes.forEach(([axis, value]) => {
      const field = document.querySelector<HTMLInputElement>(`[data-point-index="${dragged}"][data-point-axis="${axis}"]`);
      if (field) field.value = String(value);
    });
    const before = pendingSnapshot ?? snapshot();
    documentState.data.points = points;
    markEdited(before);
    drawGuideThreeViews();
  });
  const stop = () => { dragged = -1; };
  canvas.addEventListener("pointerup", stop);
  canvas.addEventListener("pointercancel", stop);
}

function drawEasingPreview(): void {
  const canvas = document.querySelector<HTMLCanvasElement>("#preview-canvas");
  if (!canvas) return;
  const { renderer, scene, camera } = setupThreeCanvas(canvas);
  addPreviewGrid(scene, -0.5);
  const points = Array.isArray(documentState?.data.controlPoints)
    ? (documentState!.data.controlPoints as Array<{ x?: number; y?: number }>)
    : [];
  const bezierPoints = points.slice(0, 4).map((point) => new THREE.Vector3(
    Number(point.x ?? 0) * 2 - 1,
    Number(point.y ?? 0) * 1.8 - 0.9,
    0,
  ));
  if (bezierPoints.length >= 4) {
    const curve = new THREE.CubicBezierCurve3(bezierPoints[0]!, bezierPoints[1]!, bezierPoints[2]!, bezierPoints[3]!);
    const curveLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(curve.getPoints(100)),
      new THREE.LineBasicMaterial({ color: 0x54c7ec, linewidth: 3 }),
    );
    curveLine.position.z = 0.1;
    scene.add(curveLine);
  }
  bezierPoints.forEach((point, index) => {
    const mesh = new THREE.Mesh(
      new THREE.CircleGeometry(index === 0 || index === 3 ? 0.035 : 0.026, 20),
      new THREE.MeshBasicMaterial({ color: index === 0 || index === 3 ? 0xffffff : 0xf0b660 }),
    );
    mesh.position.copy(point);
    mesh.position.z = 0.2;
    scene.add(mesh);
  });
  renderer.render(scene, camera);
  bindEasingCanvasDrag(canvas);
}

function bindEasingCanvasDrag(canvas: HTMLCanvasElement): void {
  if (canvas.dataset.dragBound) return;
  canvas.dataset.dragBound = "true";
  let dragged = -1;
  const pointPosition = (event: PointerEvent): { x: number; y: number } => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(-1.15, Math.min(1.15, ((event.clientX - rect.left) / rect.width - 0.5) * 2.3)),
      y: Math.max(-0.95, Math.min(0.95, (0.5 - (event.clientY - rect.top) / rect.height) * 1.9)),
    };
  };
  canvas.addEventListener("pointerdown", (event) => {
    const pos = pointPosition(event);
    const points = (documentState?.data.controlPoints as Array<{ x?: number; y?: number }>) ?? [];
    let nearest = -1;
    let distance = 0.12;
    points.slice(0, 4).forEach((point, index) => {
      const d = Math.hypot(pos.x - (Number(point.x ?? 0) * 2 - 1), pos.y - (Number(point.y ?? 0) * 1.8 - 0.9));
      if (d < distance) { distance = d; nearest = index; }
    });
    dragged = nearest;
    if (dragged >= 0) canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (dragged < 0 || !documentState) return;
    const pos = pointPosition(event);
    const points = documentState.data.controlPoints as Array<{ x?: number; y?: number }>;
    points[dragged] = {
      x: Math.max(0, Math.min(1, (pos.x + 1.15) / 2.3)),
      y: Math.max(0, Math.min(1, (pos.y + 0.95) / 1.9)),
    };
    documentState.data.controlPoints = points;
    const jsonField = document.querySelector<HTMLTextAreaElement>('textarea[data-field="controlPoints"]');
    if (jsonField) jsonField.value = JSON.stringify(points, null, 2);
    markEdited(pendingSnapshot ?? snapshot());
    drawEasingPreview();
  });
  const stop = () => { dragged = -1; };
  canvas.addEventListener("pointerup", stop);
  canvas.addEventListener("pointercancel", stop);
}



function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function drawParticleSubPreview(canvas: HTMLCanvasElement, seed: number): void {
  if (!documentState) return;
  const context = canvas.getContext("2d");
  if (!context) return;
  const random = seededRandom(seed);
  const data = documentState.data;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#141a24";
  context.fillRect(0, 0, canvas.width, canvas.height);
  const glowColor = particleColorCss(data.glowColor, "#77d9ff");
  const coreColor = particleColorCss(data.coreColor, "#ffffff");
  const size = Math.max(4, Number(data.size ?? 12));
  const x = canvas.width / 2;
  const y = canvas.height / 2;
  const orientation = Math.max(0, Math.min(1, Number(data.orientation ?? 0)));
  const baseRotation = Math.PI * 2 * Math.max(0, Math.min(1, Number(data.rotation ?? 0)));
  const angle = baseRotation;
  context.save();
  context.translate(x, y);
  context.rotate(angle);
  const afterglow = Math.max(0, Math.min(100, Number(data.afterglow ?? 20)));
  context.shadowBlur = Math.max(4, Number(data.glow ?? 1.5) * 4 * (1 + afterglow / 100));
  context.shadowColor = glowColor;
  context.fillStyle = glowColor;
  if (data.shape === "triangle") {
    context.beginPath();
    context.moveTo(0, -size);
    context.lineTo(size * 0.9, size * 0.7);
    context.lineTo(-size * 0.9, size * 0.7);
    context.closePath();
  } else if (data.shape === "image") {
    context.fillRect(-size, -size * 0.75, size * 2, size * 1.5);
    if (typeof data.imagePath === "string" && data.imagePath && workspacePath) {
      const absoluteImage = `${workspacePath}\\${data.imagePath.replace(/\//g, "\\")}`;
      void window.gamebase.readBinary(absoluteImage).then((bytes) => {
        let binary = "";
        bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
        const mime = absoluteImage.toLowerCase().endsWith(".png") ? "image/png"
          : absoluteImage.toLowerCase().endsWith(".jpg") || absoluteImage.toLowerCase().endsWith(".jpeg") ? "image/jpeg"
          : absoluteImage.toLowerCase().endsWith(".gif") ? "image/gif"
          : absoluteImage.toLowerCase().endsWith(".webp") ? "image/webp"
          : "application/octet-stream";
        const image = new Image();
        image.onload = () => {
          context.save();
          context.translate(x, y);
          context.rotate(angle);
          context.drawImage(image, -size, -size * 0.75, size * 2, size * 1.5);
          context.restore();
        };
        image.src = `data:${mime};base64,${btoa(binary)}`;
      }).catch(() => undefined);
    }
  } else {
    context.beginPath();
    context.arc(0, 0, size, 0, Math.PI * 2);
  }
  context.fill();
  context.fillStyle = coreColor;
  context.beginPath();
  context.arc(0, 0, Math.max(1, size * 0.22), 0, Math.PI * 2);
  context.fill();
  context.restore();
}

function drawParticleThreePreview(): void {
  const canvas = document.querySelector<HTMLCanvasElement>("#preview-canvas");
  if (!canvas || !documentState) return;
  if (particlePreviewFrame !== undefined) cancelAnimationFrame(particlePreviewFrame);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setClearColor(0x141a24, 1);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(canvas.width, canvas.height, false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, canvas.width / canvas.height, 0.1, 100);
  camera.position.set(0, 0, 4.2);
  const data = documentState.data;
  const glowRgb = particleColorRgb(data.glowColor, { r: 119, g: 217, b: 255 });
  const coreRgb = particleColorRgb(data.coreColor, { r: 255, g: 255, b: 255 });
  const color = new THREE.Color(glowRgb.r / 255, glowRgb.g / 255, glowRgb.b / 255);
  const coreColor = new THREE.Color(coreRgb.r / 255, coreRgb.g / 255, coreRgb.b / 255);
  const glow = Math.max(0, Number(data.glow ?? 1.5));
  const afterglow = Math.max(0, Math.min(100, Number(data.afterglow ?? 20)));
  const bloom = glow * (afterglow / 100);
  const softness = Math.max(0, Math.min(1, Number(data.softness ?? 0.65)));
  const count = documentState.kind === "particle" ? 1 : 180;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const angle = i * 2.399963;
    const radius = documentState.kind === "particle" ? 0 : Math.sqrt(i / count) * 1.8;
    positions[i * 3] = Math.cos(angle) * radius;
    positions[i * 3 + 1] = Math.sin(angle) * radius * 0.65;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 0.8;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: data.blendMode === "multiply"
      ? THREE.MultiplyBlending
      : data.blendMode === "alpha"
        ? THREE.NormalBlending
        : THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: color },
      uCoreColor: { value: coreColor },
      uGlow: { value: glow },
      uSize: { value: Math.max(24, Number(data.size ?? 12)) * 1.35 },
      uAlpha: { value: particleColorAlpha(data.glowColor, 1) },
      uBloom: { value: bloom },
      uSoftness: { value: softness },
      uTime: { value: performance.now() / 1000 },
      uShape: { value: data.shape === "triangle" ? 1 : data.shape === "image" ? 2 : 0 },
    },
    vertexShader: `
      uniform float uSize;
      uniform float uTime;
      attribute float aSeed;
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = uSize * (18.0 / -mvPosition.z);
        gl_Position = projectionMatrix * mvPosition;
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform vec3 uCoreColor;
      uniform float uGlow;
      uniform float uAlpha;
      uniform float uBloom;
      uniform float uSoftness;
      uniform float uTime;
      uniform float uShape;
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float r = length(p);
        if (uShape > 0.5 && uShape < 1.5) {
          float triangle = max(abs(p.x) * 0.9 + p.y * 0.45, -p.y - 0.42);
          if (triangle > 0.38) discard;
        }
        float core = smoothstep(0.18, 0.0, r);
        float halo = exp(-r * r * (12.0 + uSoftness * 18.0)) * uGlow;
        float bloomHalo = exp(-r * r * 5.0) * uBloom;
        float flicker = 0.92 + 0.08 * sin(uTime * 3.0);
        float alpha = (core + halo * 0.7 + bloomHalo * 0.25) * uAlpha * flicker;
        if (r > 0.5) discard;
        vec3 finalColor = mix(uColor, uCoreColor, core);
        gl_FragColor = vec4(finalColor * (1.0 + core * uGlow), alpha);
      }`,
  });
  const pointsObject = new THREE.Points(geometry, material);
  const rotation = Math.PI * 2 * Math.max(0, Math.min(1, Number(data.rotation ?? 0)));
  const orientation = Math.max(0, Math.min(1, Number(data.orientation ?? 0)));
  pointsObject.rotation.z = rotation;
  if (orientation >= 0.5) {
    pointsObject.rotation.x = Math.random() * Math.PI * 2;
    pointsObject.rotation.y = Math.random() * Math.PI * 2;
  }
  scene.add(pointsObject);


  if (data.shape === "image" && typeof data.imagePath === "string" && data.imagePath) {
    const absoluteImage = data.imagePath.startsWith("/")
      ? data.imagePath
      : workspacePath
        ? `${workspacePath}\\${data.imagePath.replace(/\//g, "\\")}`
        : data.imagePath;
    void window.gamebase.readBinary(absoluteImage).then((bytes) => {
      const mime = absoluteImage.toLowerCase().endsWith(".png") ? "image/png"
        : absoluteImage.toLowerCase().endsWith(".jpg") || absoluteImage.toLowerCase().endsWith(".jpeg") ? "image/jpeg"
        : absoluteImage.toLowerCase().endsWith(".gif") ? "image/gif"
        : absoluteImage.toLowerCase().endsWith(".webp") ? "image/webp"
        : "application/octet-stream";
      let binary = "";
      bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
      const texture = new THREE.TextureLoader().load(`data:${mime};base64,${btoa(binary)}`);
      const spriteMaterial = new THREE.SpriteMaterial({ map: texture, transparent: true });
      const sprite = new THREE.Sprite(spriteMaterial);
      sprite.scale.set(1.2, 1.2, 1);
      sprite.rotation.z = rotation;
      if (orientation >= 0.5) {
        sprite.rotation.z = rotation + Math.random() * Math.PI * 2;
      }
      scene.add(sprite);
      renderer.render(scene, camera);
    }).catch(() => undefined);
  }

  const basePositions = positions.slice();
  const startedAt = performance.now();
  const renderFrame = (now: number): void => {
    const elapsed = (now - startedAt) / 1000;
    const previewTimeScale = 0.3;
    const motionTime = elapsed * previewTimeScale * particleMotionAmount;
    const oscillationTime = elapsed * previewTimeScale;

    for (let i = 0; i < count; i++) {
      const bx = basePositions[i * 3] ?? 0;
      const by = basePositions[i * 3 + 1] ?? 0;
      const bz = basePositions[i * 3 + 2] ?? 0;
      let x = bx;
      let y = by;
      let z = bz;

      if (documentState?.kind === "particle") {
        x += Math.sin(motionTime * 5.7) * 0.38;
        y += Math.sin(motionTime * 3.9 + 1.2) * 0.32;
        z += Math.sin(motionTime * 7.1 + 2.4) * 0.22;

      }

      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
    }
    geometry.attributes.position.needsUpdate = true;
    material.uniforms.uSize.value = Math.max(24, Number(data.size ?? 12)) * 1.35;
    material.uniforms.uAlpha.value = particleColorAlpha(data.glowColor, 1);
    material.uniforms.uTime.value = oscillationTime;
    renderer.render(scene, camera);
    particlePreviewFrame = requestAnimationFrame(renderFrame);
  };
  particlePreviewFrame = requestAnimationFrame(renderFrame);

  for (let index = 0; index < 9; index++) {
    const subCanvas = document.querySelector<HTMLCanvasElement>(`#particle-sub-canvas-${index}`);
    if (subCanvas) drawParticleSubPreview(subCanvas, 1009 + index * 7919);
  }
}

function drawPreview(): void {
  if (!documentState) return;
  if (documentState.kind !== "particle") {
    if (particlePreviewFrame !== undefined) {
      cancelAnimationFrame(particlePreviewFrame);
      particlePreviewFrame = undefined;
    }
  }
  if (documentState.kind === "particle-guide-line") {
    drawGuideThreeViews();
    return;
  }
  if (documentState.kind === "particle-easing") {
    drawEasingPreview();
    return;
  }
  drawParticleThreePreview();
}

document.addEventListener("keydown", (event) => {
  const target = event.target as HTMLElement | null;
  const isEditing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
  if (event.key === "Delete" && selectedWorkspaceEntry && !isEditing) {
    event.preventDefault();
    void deleteWorkspaceEntry(selectedWorkspaceEntry);
  }
  if (event.key === "F2" && selectedWorkspaceEntry) {
    event.preventDefault();
    void renameWorkspaceEntry(selectedWorkspaceEntry);
  }
  if (event.altKey && event.key === "ArrowLeft") { event.preventDefault(); goHistory(-1); }
  if (event.altKey && event.key === "ArrowRight") { event.preventDefault(); goHistory(1); }
  if (!(event.ctrlKey || event.metaKey)) return;
  if (event.key.toLowerCase() === "s") { event.preventDefault(); void saveFile(); }
  if (event.key.toLowerCase() === "o") { event.preventDefault(); void openDialog(); }
  if (event.key.toLowerCase() === "z" && !event.shiftKey) { event.preventDefault(); undo(); }
  if (event.key.toLowerCase() === "y" || (event.key.toLowerCase() === "z" && event.shiftKey)) { event.preventDefault(); redo(); }
});

async function initializeApplication(): Promise<void> {
  if (!window.gamebase) {
    render();
    showStatus("デスクトップ版で起動してください", true);
    return;
  }
  window.gamebase.onOpenFile((filePath) => void loadFile(filePath));
  window.gamebase.onWorkspaceOpen((root) => void openWorkspace(root));
  window.gamebase.onMenuCommand((command) => {
    if (command === "open-workspace") void window.gamebase.openWorkspaceRequest().then((root) => { if (root) void openWorkspace(root); });
    if (command === "open-file") void openDialog();
    if (command === "save") void saveFile();
    if (command === "undo") undo();
    if (command === "redo") redo();
  });
  const settings = await window.gamebase.getAppSettings();
  if (settings.lastWorkspace) await openWorkspace(settings.lastWorkspace);
  else render();
}

void initializeApplication();

window.addEventListener("error", (event) => {
  showJavaScriptError(event.error ?? event.message);
});
window.addEventListener("unhandledrejection", (event) => {
  showJavaScriptError(event.reason);
});
