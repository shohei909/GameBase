import { encode } from "@msgpack/msgpack";
import { parse, stringify } from "yaml";
import * as THREE from "three";
import {
  PARTS,
  PartDocument,
  PartKind,
  partDefinition,
  isPartDocument,
  newDocument,
} from "./model";
import "./style.css";

type Snapshot = { document: PartDocument; filePath: string | null };
type Reference = { path: string; uuid: string };
type Point3 = { x: number; y: number; z: number };
type GuideView = "front" | "top" | "side";
type EditorTab = {
  id: string;
  title: string;
  kind: PartKind | null;
  filePath: string | null;
  document: PartDocument | null;
  dirty: boolean;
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

const esc = (value: unknown): string =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] as string);
const snapshot = (): Snapshot | null =>
  documentState ? { document: structuredClone(documentState), filePath: currentPath } : null;

function showStatus(message: string, isError = false): void {
  const status = document.querySelector<HTMLElement>("#status");
  if (!status) return;
  status.textContent = message;
  status.classList.toggle("error", isError);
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
  documentState = document;
  currentPath = filePath;
  undoStack = [];
  redoStack = [];
  const existing = filePath ? editorTabs.find((tab) => tab.filePath === filePath) : null;
  if (existing) {
    existing.document = structuredClone(document);
    existing.title = document.title;
    existing.kind = document.kind;
    existing.dirty = false;
    activeTabId = existing.id;
  } else {
    const id = crypto.randomUUID();
    editorTabs.push({ id, title: document.title, kind: document.kind, filePath, document: structuredClone(document), dirty: false });
    activeTabId = id;
  }
  if (addHistory) pushNavigation();
  schedulePersonalWorkspaceSave();
  render();
}

function createPart(kind: PartKind): void {
  setDocument(newDocument(kind), null);
}

function syncActiveTab(): void {
  if (!activeTabId) return;
  const tab = editorTabs.find((item) => item.id === activeTabId);
  if (!tab) return;
  tab.document = documentState ? structuredClone(documentState) : null;
  tab.title = documentState?.title ?? "ホーム";
  tab.filePath = currentPath;
  tab.kind = documentState?.kind ?? null;
  document.querySelectorAll<HTMLElement>("[data-tab-id]").forEach((element) => {
    element.classList.toggle("active", element.dataset.tabId === activeTabId);
  });
  document.querySelectorAll<HTMLElement>(`[data-tab-id="${activeTabId}"] .tab-dirty`).forEach((element) => {
    element.classList.toggle("visible", tab.dirty);
  });
  const titleElement = document.querySelector<HTMLElement>(`[data-tab-title="${activeTabId}"]`);
  if (titleElement) titleElement.textContent = tab.title;
}

function activateTab(tabId: string, addHistory = true): void {
  commitPendingEdit();
  const tab = editorTabs.find((item) => item.id === tabId);
  if (!tab) return;
  activeTabId = tabId;
  documentState = tab.document ? structuredClone(tab.document) : null;
  currentPath = tab.filePath;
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
  try {
    const parsed: unknown = parse(await window.gamebase.readText(filePath));
    if (!isPartDocument(parsed)) throw new Error("GameBaseパーツの形式ではないか、未対応のフォーマットです。");
    setDocument(parsed, filePath);
    showStatus(`読込済み · ${relativePath(filePath)}`);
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
      targetPath = await window.gamebase.chooseSaveFile(documentState.kind, safeFilename(documentState.title));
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
  return title.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, "-") || "untitled";
}

function undo(): void {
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
  if (type === "points") {
    const points = Array.isArray(value) ? value as Point3[] : [];
    const header = `<div class="spreadsheet-corner"></div><div class="spreadsheet-column">X</div><div class="spreadsheet-column">Y</div><div class="spreadsheet-column">Z</div><div class="spreadsheet-action"></div>`;
    const rows = points.map((point, index) => `
      <div class="point-row spreadsheet-row">
        <span class="point-index">${index + 1}</span>
        ${(["x", "y", "z"] as const).map((axis) => `<input aria-label="制御点${index + 1} ${axis.toUpperCase()} ${point[axis]}" data-point-index="${index}" data-point-axis="${axis}" type="number" min="-1" max="1" step="0.01" value="${esc(point[axis])}">`).join("")}
        <button class="point-remove" data-point-remove="${index}" title="この制御点を削除" ${points.length <= 2 ? "disabled" : ""}>×</button>
      </div>`).join("");
    return `<div class="field json-field points-field"><span>${esc(label)}</span><div class="spreadsheet-grid"><div class="spreadsheet-header">${header}</div><div class="point-list">${rows}</div></div><button id="point-add" class="text-button point-add">＋ 制御点を追加</button><button id="point-fill-handle" class="fill-handle" title="右下ドラッグで最終行をリピート">●</button><small>各セルは -1 ～ 1。右下の●を下へドラッグすると最終行をリピートできます。</small></div>`;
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
  if (key === "trail") {
    const obj = value && typeof value === "object" ? value as Record<string, unknown> : {};
    return `<div class="field json-field"><span>${esc(label)}</span><div class="compact-grid"><label><input data-trail-key="enabled" type="checkbox" ${obj.enabled ? "checked" : ""}> 軌跡を有効化</label><label>長さ<input data-trail-key="length" type="number" min="0" max="1" step="0.01" value="${esc(obj.length ?? 0)}"></label><label>フェード<input data-trail-key="fade" type="number" min="0" max="1" step="0.01" value="${esc(obj.fade ?? 0)}"></label></div></div>`;
  }
  if (key === "randomOffsets") {
    const obj = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const rows = Object.entries(obj).map(([property, setting]) => {
      const item = setting && typeof setting === "object" ? setting as Record<string, unknown> : {};
      return `<div class="spreadsheet-row two-column"><span>${esc(property)}</span><input data-random-property="${esc(property)}" data-random-field="range" type="number" min="0" step="0.01" value="${esc(item.range ?? 0)}"><input data-random-property="${esc(property)}" data-random-field="distributionEasing" type="text" value="${esc(item.distributionEasing ?? "")}" placeholder="イージング"></div>`;
    }).join("");
    return `<div class="field json-field"><span>${esc(label)}</span><div class="spreadsheet-grid human-grid"><div class="spreadsheet-header"><div class="spreadsheet-column">項目</div><div class="spreadsheet-column">範囲 ±R</div><div class="spreadsheet-column">分布イージング</div></div>${rows}</div></div>`;
  }
  if (key === "oscillations") {
    const items = Array.isArray(value) ? value as Array<Record<string, unknown>> : [];
    const rows = items.map((item, index) => `<div class="spreadsheet-row four-column"><input data-oscillation-index="${index}" data-oscillation-field="property" type="text" value="${esc(item.property ?? "")}" placeholder="項目"><input data-oscillation-index="${index}" data-oscillation-field="range" type="number" min="0" step="0.01" value="${esc(item.range ?? 0)}"><input data-oscillation-index="${index}" data-oscillation-field="periodSeconds" type="number" min="0" step="0.01" value="${esc(item.periodSeconds ?? 1)}"><input data-oscillation-index="${index}" data-oscillation-field="easing" type="text" value="${esc(item.easing ?? "QuadOut")}"></div>`).join("");
    return `<div class="field json-field"><span>${esc(label)}</span><div class="spreadsheet-grid human-grid"><div class="spreadsheet-header four-column"><div class="spreadsheet-column">項目</div><div class="spreadsheet-column">範囲 ±R</div><div class="spreadsheet-column">周期秒</div><div class="spreadsheet-column">イージング</div></div>${rows}</div></div>`;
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
      <label class="field"><span>タイトル</span><input id="meta-title" type="text" value="${esc(document.title)}"></label>
      <label class="field"><span>説明</span><textarea id="meta-description" rows="2">${esc(document.description)}</textarea></label>
      <div class="uuid-row"><span>UUID</span><code>${esc(document.uuid)}</code><span class="readonly">変更不可</span></div>
    </section>
    <details class="section ai-section">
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
  if (!documentState) {
    return `<section class="empty-state"><div class="empty-mark">✦</div><h2>パーティクル制作を始めましょう</h2><p>左のパーツから作成するか、既存ファイルを開いてください。</p><div class="drop-hint">パーツファイルをここへドラッグ＆ドロップ</div></section>`;
  }
  const definition = partDefinition(documentState.kind);
  const fields = definition.fields.map((field) => displayField(
    field.key, field.label, field.type, documentState!.data[field.key],
    "options" in field ? field.options : undefined,
    "min" in field ? field.min : undefined,
    "max" in field ? field.max : undefined,
    "step" in field ? field.step : undefined,
  )).join("");
  return `
    <div class="editor-heading">
      <div><div class="eyebrow">${esc(definition.label)}</div><h1>${esc(documentState.title)}</h1></div>
      <button id="save-button" class="primary" title="現在のパーツを保存 (Ctrl+S)">保存 <kbd>Ctrl S</kbd></button>
    </div>
    <p class="part-description">${esc(definition.description)}</p>
    ${renderMetadata(documentState)}
    <section class="section">
      <div class="section-heading"><span>パーツ設定</span><span class="subtle">数値は浮動小数点で保存</span></div>
      <div class="field-grid">${fields}</div>
    </section>
    <button id="export-button" class="export-button" title="ワークスペースの out ディレクトリへMessagePackを出力">MessagePackを出力</button>
    ${renderReferenceWarnings()}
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
  const renderTree = (nodes: WorkspaceTreeNode[], depth = 0): string => nodes.map((node) => `
    <div class="tree-node" style="--tree-depth:${depth}">
      <button class="tree-entry ${selectedWorkspaceEntry === node.path ? "selected" : ""}" data-tree-path="${esc(node.path)}" data-tree-type="${node.type}" title="${esc(node.path)}">
        <span class="tree-icon">${node.type === "directory" ? "▾" : "◇"}</span><span class="tree-name">${esc(node.name)}</span>
      </button>
      ${node.type === "directory" && node.children.length ? `<div class="tree-children">${renderTree(node.children, depth + 1)}</div>` : ""}
    </div>`).join("");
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
      <div class="sidebar-bottom"><button id="open-button" class="secondary wide" title="パーツファイルを開く (Ctrl+O)">ファイルを開く</button><button id="keymap-button" class="text-button">キーボードショートカット</button></div>
    </aside>`;
}

function renderPreview(): string {
  const name = documentState ? partDefinition(documentState.kind).label : "プレビュー";
  const views = documentState?.kind === "particle-guide-line"
    ? `<div class="preview-views">${(["front", "top", "side"] as const).map((view) => `<button data-guide-view="${view}" class="${guideView === view ? "selected" : ""}">${view[0]!.toUpperCase()}${view.slice(1)}</button>`).join("")}</div>`
    : "";
  const canvases = documentState?.kind === "particle-guide-line"
    ? `<div class="guide-three-view"><div><span>前面</span><canvas id="guide-canvas-front" width="260" height="220"></canvas></div><div><span>上面</span><canvas id="guide-canvas-top" width="260" height="220"></canvas></div><div><span>側面</span><canvas id="guide-canvas-side" width="260" height="220"></canvas></div></div>`
    : `<div class="canvas-wrap three-wrap"><canvas id="preview-canvas" width="520" height="420"></canvas></div>`;
  return `<aside class="preview-panel"><div class="preview-heading"><div><div class="eyebrow">LIVE PREVIEW</div><h2>${esc(name)}</h2></div><span class="live-dot">●</span></div>${canvases}<div class="preview-caption">${documentState ? "設定の変更をプレビューに反映します" : "パーツを選択するとプレビューを表示します"}</div>${views}</aside>`;
}

function renderTabs(): string {
  const tabs = editorTabs.map((tab) => `
    <button class="editor-tab ${tab.id === activeTabId ? "active" : ""}" data-tab-id="${tab.id}" title="${esc(tab.title)}">
      <span class="tab-dirty ${tab.dirty ? "visible" : ""}" title="未保存の変更">●</span><span data-tab-title="${tab.id}">${esc(tab.title)}</span><span class="tab-close" data-close-tab="${tab.id}" title="タブを閉じる">×</span>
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
      <div class="workspace-layout"><section class="editor-panel">${renderEditor()}</section>${renderPreview()}</div>
    </main>`;
  bindEvents();
  updateHistoryButtons();
  drawPreview();
}

function renderHeader(): void {
  const title = document.querySelector("h1");
  if (title && documentState) {
    title.textContent = documentState.title;
    syncActiveTab();
  }
}

function bindEvents(): void {
  document.querySelector("#logo-home")?.addEventListener("click", openHomeTab);
  document.querySelector(".workspace-tree")?.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    selectedWorkspaceEntry = null;
    showWorkspaceContextMenu(event as MouseEvent);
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
    button.addEventListener("click", () => {
      selectedWorkspaceEntry = button.dataset.treePath!;
      document.querySelectorAll("[data-tree-path]").forEach((entry) => entry.classList.toggle("selected", entry === button));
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
  document.querySelector("#open-button")?.addEventListener("click", () => void openDialog());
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
  document.querySelectorAll<HTMLButtonElement>("[data-guide-view]").forEach((button) => {
    button.addEventListener("click", () => {
      guideView = button.dataset.guideView as GuideView;
      document.querySelectorAll("[data-guide-view]").forEach((tab) => tab.classList.toggle("selected", tab === button));
      drawPreview();
    });
    document.querySelectorAll<HTMLButtonElement>("[data-ref-resolve]").forEach((button) => {
      button.addEventListener("click", () => resolveReference(Number(button.dataset.refResolve)));
    });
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
  document.querySelectorAll<HTMLInputElement>("[data-trail-key]").forEach((control) => {
    control.addEventListener("input", () => {
      if (!documentState) return;
      const key = control.dataset.trailKey!;
      const trail = documentState.data.trail && typeof documentState.data.trail === "object"
        ? documentState.data.trail as Record<string, unknown>
        : {};
      trail[key] = control instanceof HTMLInputElement && control.type === "checkbox" ? control.checked : Number(control.value);
      documentState.data.trail = trail;
      markEdited(pendingSnapshot ?? snapshot());
      drawPreview();
    });
  });
  document.querySelectorAll<HTMLInputElement>("[data-random-property]").forEach((control) => {
    control.addEventListener("input", () => {
      if (!documentState) return;
      const offsets = documentState.data.randomOffsets && typeof documentState.data.randomOffsets === "object"
        ? documentState.data.randomOffsets as Record<string, Record<string, unknown>>
        : {};
      const property = control.dataset.randomProperty!;
      offsets[property] = offsets[property] ?? {};
      const field = control.dataset.randomField!;
      offsets[property][field] = control.type === "number" ? Number(control.value) : (control.value || null);
      documentState.data.randomOffsets = offsets;
      markEdited(pendingSnapshot ?? snapshot());
    });
  });
  document.querySelectorAll<HTMLInputElement>("[data-oscillation-index]").forEach((control) => {
    control.addEventListener("input", () => {
      if (!documentState) return;
      const items = Array.isArray(documentState.data.oscillations) ? documentState.data.oscillations as Array<Record<string, unknown>> : [];
      const index = Number(control.dataset.oscillationIndex);
      const field = control.dataset.oscillationField!;
      if (!items[index]) return;
      items[index][field] = control.type === "number" ? Number(control.value) : control.value;
      documentState.data.oscillations = items;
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
  bindPointFillHandle();
}

function bindPointFillHandle(): void {
  const handle = document.querySelector<HTMLButtonElement>("#point-fill-handle");
  if (!handle) return;
  let dragging = false;
  handle.addEventListener("pointerdown", (event) => {
    dragging = true;
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener("pointermove", (event) => {
    if (!dragging || !documentState) return;
    const grid = handle.closest(".points-field");
    if (!grid) return;
    const rect = grid.getBoundingClientRect();
    const rowHeight = 36;
    const offsetRows = Math.max(0, Math.floor((event.clientY - rect.bottom + rowHeight * 2) / rowHeight));
    if (offsetRows <= 0) return;
    const points = guidePoints();
    if (!points.length) return;
    const template = { ...points[points.length - 1]! };
    const desired = points.length + offsetRows;
    while (points.length < desired) {
      points.push({ ...template });
    }
    documentState.data.points = points;
  });
  const stop = (): void => {
    if (!dragging) return;
    dragging = false;
    if (!documentState) return;
    const before = pendingSnapshot ?? snapshot();
    documentState.data.points = guidePoints();
    markEdited(before);
    render();
  };
  handle.addEventListener("pointerup", stop);
  handle.addEventListener("pointercancel", stop);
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
  setText("#meta-title", (value) => { if (documentState) documentState.title = value; });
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
      })),
      activeTabId,
      history: pageHistory,
      historyIndex,
    });
  }, 250);
}

async function restorePersonalWorkspaceState(): Promise<void> {
  if (!workspacePath) return;
  const state = await window.gamebase.readPersonalWorkspaceState(workspacePath);
  if (!state || typeof state !== "object") return;
  const personal = state as {
    tabs?: Array<{ id?: string; title?: string; kind?: PartKind | null; filePath?: string | null; document?: PartDocument | null }>;
    activeTabId?: string | null;
    history?: string[];
    historyIndex?: number;
  };
  if (!Array.isArray(personal.tabs) || !personal.tabs.length) return;
  editorTabs = personal.tabs.map((tab) => ({
    id: tab.id || crypto.randomUUID(),
    title: tab.title || "タブ",
    kind: tab.kind ?? null,
    filePath: tab.filePath ?? null,
    document: tab.document ?? null,
    dirty: false,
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
  }
}

async function refreshWorkspace(): Promise<void> {
  if (!workspacePath) return;
  try {
    workspaceFiles = await window.gamebase.listFiles(workspacePath);
    workspaceTree = await window.gamebase.listWorkspaceTree(workspacePath) as WorkspaceTreeNode[];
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
    showStatus("MessagePack出力にはワークスペースを選択してください", true);
    return;
  }
  try {
    if (!await saveFile() || !currentPath) return;
    const inputPaths = new Set<string>([relativePath(currentPath)]);
    for (const reference of findReferences(documentState.data)) {
      if (reference.path) inputPaths.add(reference.path.replace(/[\\/]/g, "/"));
    }
    const payload = encode({
      formatVersion: "0.0",
      kind: documentState.kind,
      part: documentState,
    });
    const sourceRelative = relativePath(currentPath).replace(/[\\/]/g, "/");
    const slash = sourceRelative.lastIndexOf("/");
    const directory = slash >= 0 ? sourceRelative.slice(0, slash) : "";
    const filename = slash >= 0 ? sourceRelative.slice(slash + 1) : sourceRelative;
    const dot = filename.lastIndexOf(".");
    const baseName = dot >= 0 ? filename.slice(0, dot) : filename;
    const outputPath = `out/${directory ? `${directory}/` : ""}${baseName}.msgpack`;
    const result = await window.gamebase.exportScenario(workspacePath, outputPath, payload, [...inputPaths]);
    showStatus(`${result.updated ? "MessagePackを出力しました" : "変更はありません"} · ${outputPath}`);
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

function showContextMenu(event: MouseEvent, items: Array<{ label: string; action: () => void }>): void {
  document.querySelector(".context-menu")?.remove();
  const menu = document.createElement("div");
  menu.className = "context-menu";
  menu.style.left = `${event.clientX}px`;
  menu.style.top = `${event.clientY}px`;
  menu.innerHTML = items.map((item, index) => `<button data-menu-index="${index}">${esc(item.label)}</button>`).join("");
  document.body.append(menu);
  const closeMenuOutside = (outsideEvent: MouseEvent): void => {
    if (outsideEvent.target instanceof Node && menu.contains(outsideEvent.target)) return;
    menu.remove();
    window.removeEventListener("mousedown", closeMenuOutside);
  };
  menu.querySelectorAll<HTMLButtonElement>("button").forEach((button) => {
    button.addEventListener("click", () => {
      const item = items[Number(button.dataset.menuIndex)];
      window.removeEventListener("mousedown", closeMenuOutside);
      menu.remove();
      item?.action();
    });
  });
  window.setTimeout(() => window.addEventListener("mousedown", closeMenuOutside), 0);
}

function showTabContextMenu(event: MouseEvent, tabId: string): void {
  const index = editorTabs.findIndex((tab) => tab.id === tabId);
  showContextMenu(event, [
    { label: "その他のタブを閉じる", action: () => {
      [...editorTabs].filter((tab) => tab.id !== tabId).forEach((tab) => closeTab(tab.id));
    }},
    { label: "右のタブを閉じる", action: () => {
      [...editorTabs.slice(index + 1)].forEach((tab) => closeTab(tab.id));
    }},
    { label: "左のタブを閉じる", action: () => {
      [...editorTabs.slice(0, index)].forEach((tab) => closeTab(tab.id));
    }},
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
  const name = proposedName?.trim() || "new-folder";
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
  const name = proposedName?.trim() || "untitled.txt";
  try {
    const directory = creationDirectory(relativeEntry);
    const relativeName = directory ? `${directory}/${name}` : name;
    await window.gamebase.createWorkspaceFile(workspacePath, relativeName);
    await refreshWorkspace();
    showStatus(`ファイル「${name}」を作成しました`);
  } catch (error) {
    showStatus(error instanceof Error ? error.message : String(error), true);
  }
}

async function createWorkspacePart(kind: PartKind, relativeEntry: string | null = selectedWorkspaceEntry, proposedName?: string): Promise<void> {
  if (!workspacePath) return;
  const name = proposedName ?? window.prompt("新しいファイル名（拡張子は自動）");
  if (!name?.trim()) return;
  try {
    const directory = creationDirectory(relativeEntry);
    const relativeName = directory ? `${directory}/${name.trim()}` : name.trim();
    const filePath = await window.gamebase.createWorkspacePart(workspacePath, relativeName, kind);
    await refreshWorkspace();
    await loadFile(filePath);
    showStatus(`新規${partDefinition(kind).label}を作成しました`);
  } catch (error) {
    showStatus(error instanceof Error ? error.message : String(error), true);
  }
}

function showWorkspaceContextMenu(event: MouseEvent): void {
  showContextMenu(event, [
    { label: "新しいフォルダー", action: () => void createWorkspaceFolder(selectedWorkspaceEntry, "new-folder") },
    { label: "新しいファイル", action: () => void createWorkspaceFile(selectedWorkspaceEntry, "untitled.txt") },
    { label: "新規ガイド線", action: () => void createWorkspacePart("particle-guide-line", selectedWorkspaceEntry, "untitled") },
    { label: "新規カスタムイージング", action: () => void createWorkspacePart("particle-easing", selectedWorkspaceEntry, "untitled") },
    { label: "新規粒子", action: () => void createWorkspacePart("particle", selectedWorkspaceEntry, "untitled") },
    { label: "新規放出ルール", action: () => void createWorkspacePart("particle-emission-rule", selectedWorkspaceEntry, "untitled") },
    { label: "新規パーティクルライン", action: () => void createWorkspacePart("particle-line", selectedWorkspaceEntry, "untitled") },
    { label: "新規パーティクルシナリオ", action: () => void createWorkspacePart("particle-scenario", selectedWorkspaceEntry, "untitled") },
  ]);
}

async function renameWorkspaceEntry(relativePathValue: string): Promise<void> {
  if (!workspacePath || !relativePathValue) return;
  const node = findWorkspaceNode(relativePathValue);
  if (!node) return;
  const newName = window.prompt("新しい名前", node.name);
  if (!newName?.trim() || newName.trim() === node.name) return;
  if (newName.includes("/") || newName.includes("\\") || newName.trim() === "." || newName.trim() === "..") {
    showStatus("ファイル名またはフォルダー名が無効です", true);
    return;
  }
  try {
    const renamedRelative = await window.gamebase.renameWorkspaceEntry(workspacePath, relativePathValue, newName.trim());
    const renamedAbsolute = `${workspacePath}\\${renamedRelative.replace(/\//g, "\\")}`;
    editorTabs.forEach((tab) => {
      if (tab.filePath === `${workspacePath}\\${relativePathValue.replace(/\//g, "\\")}`) {
        tab.filePath = renamedAbsolute;
        if (tab.document) tab.title = tab.document.title;
      }
    });
    if (currentPath === `${workspacePath}\\${relativePathValue.replace(/\//g, "\\")}`) currentPath = renamedAbsolute;
    selectedWorkspaceEntry = renamedRelative;
    await refreshWorkspace();
    schedulePersonalWorkspaceSave();
  } catch (error) {
    showStatus(error instanceof Error ? error.message : String(error), true);
  }
}

function showWorkspaceEntryContextMenu(event: MouseEvent, relativePathValue: string, type: "file" | "directory"): void {
  showContextMenu(event, [
    { label: "リネーム", action: () => void renameWorkspaceEntry(relativePathValue) },
    { label: "新しいフォルダー", action: () => void createWorkspaceFolder(relativePathValue, "new-folder") },
    { label: "新しいファイル", action: () => void createWorkspaceFile(relativePathValue, "untitled.txt") },
    { label: "新規ガイド線", action: () => void createWorkspacePart("particle-guide-line", type === "directory" ? relativePathValue : relativePathValue, "untitled") },
    { label: "新規カスタムイージング", action: () => void createWorkspacePart("particle-easing", relativePathValue, "untitled") },
    { label: "新規粒子", action: () => void createWorkspacePart("particle", relativePathValue, "untitled") },
    { label: "新規放出ルール", action: () => void createWorkspacePart("particle-emission-rule", relativePathValue, "untitled") },
    { label: "新規パーティクルライン", action: () => void createWorkspacePart("particle-line", relativePathValue, "untitled") },
    { label: "新規パーティクルシナリオ", action: () => void createWorkspacePart("particle-scenario", relativePathValue, "untitled") },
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
  renderer.setSize(canvas.width, canvas.height, false);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1.15, 1.15, 0.95, -0.95, -10, 10);
  camera.position.z = 5;
  return { renderer, scene, camera };
}

function addPreviewGrid(scene: THREE.Scene): void {
  const material = new THREE.LineBasicMaterial({ color: 0x273342, transparent: true, opacity: 0.75 });
  for (let i = -8; i <= 8; i++) {
    const p = i / 8;
    const vertical = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(p, -1, 0), new THREE.Vector3(p, 1, 0)]);
    const horizontal = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-1, p, 0), new THREE.Vector3(1, p, 0)]);
    scene.add(new THREE.Line(vertical, material), new THREE.Line(horizontal, material));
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
    addPreviewGrid(scene);
    const points = guidePoints().map((point) => axes(point));
    if (points.length) {
      const curve = new THREE.CatmullRomCurve3(points);
      const geometry = new THREE.BufferGeometry().setFromPoints(curve.getPoints(80));
      scene.add(new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: 0x70d6ff, linewidth: 3 })));
      points.forEach((point, index) => {
        const dot = new THREE.Mesh(
          new THREE.CircleGeometry(0.025, 20),
          new THREE.MeshBasicMaterial({ color: index === 0 ? 0xffffff : 0x54c7ec }),
        );
        dot.position.copy(point);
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
  addPreviewGrid(scene);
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
    scene.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(curve.getPoints(100)),
      new THREE.LineBasicMaterial({ color: 0x54c7ec, linewidth: 3 }),
    ));
  }
  bezierPoints.forEach((point, index) => {
    const mesh = new THREE.Mesh(
      new THREE.CircleGeometry(index === 0 || index === 3 ? 0.035 : 0.026, 20),
      new THREE.MeshBasicMaterial({ color: index === 0 || index === 3 ? 0xffffff : 0xf0b660 }),
    );
    mesh.position.copy(point);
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
      x: Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width - 0.5) * 2)),
      y: Math.max(-1, Math.min(1, (0.5 - (event.clientY - rect.top) / rect.height) * 1.8)),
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
  });
  canvas.addEventListener("pointermove", (event) => {
    if (dragged < 0 || !documentState) return;
    const pos = pointPosition(event);
    const points = documentState.data.controlPoints as Array<{ x?: number; y?: number }>;
    points[dragged] = {
      x: Math.max(0, Math.min(1, (pos.x + 1) / 2)),
      y: Math.max(0, Math.min(1, (pos.y + 0.9) / 1.8)),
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

function drawParticleThreePreview(): void {
  const canvas = document.querySelector<HTMLCanvasElement>("#preview-canvas");
  if (!canvas || !documentState) return;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setClearColor(0x141a24, 1);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(canvas.width, canvas.height, false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, canvas.width / canvas.height, 0.1, 100);
  camera.position.set(0, 0, 6);
  const data = documentState.data;
  const color = new THREE.Color(typeof data.color === "string" ? data.color : "#77d9ff");
  const glow = Math.max(0, Number(data.glow ?? 1.5));
  const bloom = Math.max(0, Number(data.bloom ?? glow));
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
      uGlow: { value: glow },
      uSize: { value: Math.max(10, Number(data.size ?? 12)) * 0.35 },
      uAlpha: { value: Math.max(0, Number(data.alpha ?? 1)) },
      uBloom: { value: bloom },
      uSoftness: { value: softness },
      uTime: { value: performance.now() / 1000 },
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
      uniform float uGlow;
      uniform float uAlpha;
      uniform float uBloom;
      uniform float uSoftness;
      uniform float uTime;
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float r = length(p);
        float core = smoothstep(0.18, 0.0, r);
        float halo = exp(-r * r * (12.0 + uSoftness * 18.0)) * uGlow;
        float bloomHalo = exp(-r * r * 5.0) * uBloom;
        float flicker = 0.92 + 0.08 * sin(uTime * 3.0);
        float alpha = (core + halo * 0.7 + bloomHalo * 0.25) * uAlpha * flicker;
        if (r > 0.5) discard;
        gl_FragColor = vec4(uColor * (1.0 + core * uGlow), alpha);
      }`,
  });
  scene.add(new THREE.Points(geometry, material));
  renderer.render(scene, camera);
}

function drawPreview(): void {
  if (!documentState) return;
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
