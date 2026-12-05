import { app, BrowserWindow, dialog, ipcMain, Menu, MenuItemConstructorOptions } from "electron";
import { promises as fs } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { parse, stringify } from "yaml";

const partExtensions = [
  ".gbguide",
  ".gbease",
  ".gbparticle",
  ".gbemit",
  ".gbline",
  ".gbscenario",
];
let mainWindow: BrowserWindow | null = null;
let queuedFile: string | null = null;
let queuedWorkspace: string | null = null;
const appSettingsPath = path.join(app.getPath("userData"), "gamebase-settings.json");
type AppSettings = { lastWorkspace: string | null; recentWorkspaces: string[]; window: { x?: number; y?: number; width: number; height: number; maximized: boolean } };
let appSettings: AppSettings = {
  lastWorkspace: null,
  recentWorkspaces: [],
  window: { width: 1440, height: 900, maximized: false },
};
const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) app.quit();

function isPartFile(filePath: string): boolean {
  return partExtensions.some((extension) => filePath.endsWith(extension));
}

function sendOpenFile(filePath: string): void {
  if (!isPartFile(filePath)) return;
  if (mainWindow?.webContents) {
    mainWindow.webContents.send("file:open", filePath);
  } else {
    queuedFile = filePath;
  }
}

async function resolveWorkspaceInput(inputPath: string): Promise<string | null> {
  try {
    const resolved = path.resolve(inputPath);
    const stat = await fs.stat(resolved);
    if (stat.isDirectory()) {
      const projectFile = path.join(resolved, ".gamebase.workspace");
      try {
        await fs.access(projectFile);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        await fs.writeFile(
          projectFile,
          stringify({ formatVersion: "0.0", workspaceName: path.basename(resolved) }, { indent: 2, lineWidth: 0 }),
          "utf8",
        );
      }
      return resolved;
    }
    if (stat.isFile() && path.basename(resolved) === ".gamebase.workspace") return path.dirname(resolved);
  } catch {
    return null;
  }
  return null;
}

function sendOpenWorkspace(root: string): void {
  rememberWorkspace(root);
  if (mainWindow?.webContents) {
    mainWindow.webContents.send("workspace:open", root);
  } else {
    queuedWorkspace = root;
  }
}

function resolveInsideWorkspace(root: string, relativePath: string): string {
  const resolvedRoot = path.resolve(root);
  const resolvedPath = path.resolve(resolvedRoot, relativePath);
  const relative = path.relative(resolvedRoot, resolvedPath);
  if (!relative || relative.startsWith(`..${path.sep}`) || relative === ".." || path.isAbsolute(relative)) {
    throw new Error(`Path must be inside the workspace: ${relativePath}`);
  }
  return resolvedPath;
}

function hash(content: Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

async function loadAppSettings(): Promise<void> {
  try {
    appSettings = {
      ...appSettings,
      ...(JSON.parse(await fs.readFile(appSettingsPath, "utf8")) as Partial<AppSettings>),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

async function saveAppSettings(): Promise<void> {
  await fs.mkdir(path.dirname(appSettingsPath), { recursive: true });
  await fs.writeFile(appSettingsPath, JSON.stringify(appSettings, null, 2), "utf8");
}

function rememberWorkspace(root: string): void {
  appSettings.lastWorkspace = root;
  appSettings.recentWorkspaces = [
    root,
    ...appSettings.recentWorkspaces.filter((item) => item !== root),
  ].slice(0, 10);
  void saveAppSettings();
  buildMenu();
}

function sendMenuCommand(command: string): void {
  mainWindow?.webContents.send("menu:command", command);
}

function buildMenu(): void {
  const recent: MenuItemConstructorOptions[] = appSettings.recentWorkspaces.map((workspacePath) => ({
    label: workspacePath,
    click: () => mainWindow?.webContents.send("workspace:open", workspacePath),
  }));
  if (!recent.length) recent.push({ label: "最近開いたワークスペースはありません", enabled: false });

  const template: MenuItemConstructorOptions[] = [
    {
      label: "ファイル",
      submenu: [
        { label: "ワークスペースを開く...", accelerator: "CmdOrCtrl+Shift+O", click: () => sendMenuCommand("open-workspace") },
        { label: "ファイルを開く...", accelerator: "CmdOrCtrl+O", click: () => sendMenuCommand("open-file") },
        { label: "保存", accelerator: "CmdOrCtrl+S", click: () => sendMenuCommand("save") },
        { type: "separator" },
        { label: "最近開いたワークスペース", submenu: recent },
      ],
    },
    {
      label: "編集",
      submenu: [
        { label: "元に戻す", accelerator: "CmdOrCtrl+Z", click: () => sendMenuCommand("undo") },
        { label: "やり直す", accelerator: "CmdOrCtrl+Y", click: () => sendMenuCommand("redo") },
        { type: "separator" },
        { label: "切り取り", accelerator: "CmdOrCtrl+X", role: "cut" },
        { label: "コピー", accelerator: "CmdOrCtrl+C", role: "copy" },
        { label: "貼り付け", accelerator: "CmdOrCtrl+V", role: "paste" },
        { label: "すべて選択", accelerator: "CmdOrCtrl+A", role: "selectAll" },
      ],
    },
    {
      label: "表示",
      submenu: [
        { label: "再読み込み", accelerator: "CmdOrCtrl+R", role: "reload" },
        { label: "開発者ツール", accelerator: "F12", role: "toggleDevTools" },
        { type: "separator" },
        { label: "拡大", accelerator: "CmdOrCtrl+Plus", role: "zoomIn" },
        { label: "縮小", accelerator: "CmdOrCtrl+-", role: "zoomOut" },
        { label: "拡大率をリセット", accelerator: "CmdOrCtrl+0", role: "resetZoom" },
        { label: "全画面表示", accelerator: "F11", role: "togglefullscreen" },
      ],
    },
    {
      label: "ウィンドウ",
      submenu: [
        { label: "最小化", role: "minimize" },
        { label: "閉じる", accelerator: "CmdOrCtrl+W", role: "close" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow(): void {
  const state = appSettings.window;
  mainWindow = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width || 1440,
    height: state.height || 900,
    minWidth: 1050,
    minHeight: 680,
    backgroundColor: "#11151d",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.on("did-finish-load", () => {
    if (queuedFile) {
      mainWindow?.webContents.send("file:open", queuedFile);
      queuedFile = null;
    }
    if (queuedWorkspace) {
      mainWindow?.webContents.send("workspace:open", queuedWorkspace);
      queuedWorkspace = null;
    }
  });
  if (state.maximized) mainWindow.maximize();

  const saveWindowState = (): void => {
    if (!mainWindow) return;
    const bounds = mainWindow.getBounds();
    appSettings.window = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      maximized: mainWindow.isMaximized(),
    };
    void saveAppSettings();
  };
  mainWindow.on("resize", saveWindowState);
  mainWindow.on("move", saveWindowState);

  if (!app.isPackaged) {
    void mainWindow.loadURL("http://127.0.0.1:5173");
  } else {
    void mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  }
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

app.on("open-file", async (event, filePath) => {
  event.preventDefault();
  if (isPartFile(filePath)) sendOpenFile(filePath);
  else {
    const workspace = await resolveWorkspaceInput(filePath);
    if (workspace) sendOpenWorkspace(workspace);
  }
});

app.on("second-instance", async (_event, commandLine) => {
  const inputs = commandLine.slice(1).filter((item) => item && item !== "." && item !== ".." && !item.startsWith("-"));
  for (const input of inputs) {
    if (isPartFile(input)) sendOpenFile(input);
    else {
      const workspace = await resolveWorkspaceInput(input);
      if (workspace) sendOpenWorkspace(workspace);
    }
  }
  if (mainWindow?.isMinimized()) mainWindow.restore();
  mainWindow?.focus();
});

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  await loadAppSettings();
  buildMenu();
  const launchInputs = process.argv.slice(1).filter((item) => item && item !== "." && item !== ".." && !item.startsWith("-"));
  for (const input of launchInputs) {
    if (isPartFile(input)) queuedFile = input;
    else {
      const workspace = await resolveWorkspaceInput(input);
      if (workspace) queuedWorkspace = workspace;
    }
  }
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("workspace:choose", async () => {
  const result = await dialog.showOpenDialog(mainWindow!, {
    properties: ["openDirectory"],
    title: "ワークスペースを選択",
  });
  if (result.canceled || !result.filePaths[0]) return null;
  rememberWorkspace(result.filePaths[0]);
  return result.filePaths[0];
});

ipcMain.handle("app:get-settings", async () => appSettings);

ipcMain.handle("workspace:open-request", async () => {
  const result = await dialog.showOpenDialog(mainWindow!, {
    properties: ["openDirectory"],
    title: "ワークスペースを開く",
  });
  if (result.canceled || !result.filePaths[0]) return null;
  rememberWorkspace(result.filePaths[0]);
  return result.filePaths[0];
});

ipcMain.handle("workspace:read-personal", async (_event, root: string) => {
  const filePath = path.join(root, ".gamebase.personal.yaml");
  try {
    return parse(await fs.readFile(filePath, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
});

ipcMain.handle("workspace:write-personal", async (_event, root: string, state: unknown) => {
  const filePath = path.join(root, ".gamebase.personal.yaml");
  await fs.writeFile(filePath, stringify(state, { indent: 2, lineWidth: 0 }), "utf8");
});

ipcMain.handle("workspace:initialize", async (_event, root: string) => {
  rememberWorkspace(root);
  const projectFile = path.join(root, ".gamebase.workspace");
  try {
    await fs.access(projectFile);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    await fs.writeFile(
      projectFile,
      stringify({ formatVersion: "0.0", workspaceName: path.basename(root) }, { indent: 2, lineWidth: 0 }),
      "utf8",
    );
  }
});

ipcMain.handle("workspace:create-folder", async (_event, root: string, relativeName: string) => {
  let target = resolveInsideWorkspace(root, relativeName);
  let sequence = 2;
  while (true) {
    try {
      await fs.access(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") break;
      throw error;
    }
    const parsed = path.parse(target);
    target = path.join(parsed.dir, `${parsed.name}-${sequence}`);
    sequence++;
  }
  await fs.mkdir(target, { recursive: false });
  return target;
});

ipcMain.handle("workspace:create-file", async (_event, root: string, relativeName: string) => {
  let target = resolveInsideWorkspace(root, relativeName);
  let sequence = 2;
  while (true) {
    try {
      await fs.access(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") break;
      throw error;
    }
    const parsed = path.parse(target);
    target = path.join(parsed.dir, `${parsed.name}-${sequence}${parsed.ext}`);
    sequence++;
  }
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, "", "utf8");
  return target;
});

ipcMain.handle("workspace:rename", async (_event, root: string, relativePathValue: string, newName: string) => {
  const source = resolveInsideWorkspace(root, relativePathValue);
  const stat = await fs.stat(source);
  let normalizedName = path.basename(newName);
  if (stat.isFile()) {
    const sourceExtension = path.extname(source);
    if (sourceExtension && !normalizedName.toLowerCase().endsWith(sourceExtension.toLowerCase())) {
      normalizedName = `${normalizedName}${sourceExtension}`;
    }
  }
  const target = path.join(path.dirname(source), normalizedName);
  const resolvedTarget = path.resolve(target);
  if (!resolvedTarget.startsWith(path.resolve(root) + path.sep) && resolvedTarget !== path.resolve(root)) {
    throw new Error("Invalid rename target");
  }
  try {
    await fs.access(resolvedTarget);
    if (path.resolve(source) !== resolvedTarget) throw new Error("同名のファイルまたはフォルダーが既にあります");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (path.resolve(source) === resolvedTarget) return path.relative(root, resolvedTarget).replace(/[\\/]/g, "/");
  await fs.rename(source, resolvedTarget);
  return path.relative(root, resolvedTarget).replace(/[\\/]/g, "/");
});

ipcMain.handle("workspace:move", async (_event, root: string, relativeSource: string, relativeDirectory: string) => {
  const source = resolveInsideWorkspace(root, relativeSource);
  const directory = relativeDirectory.trim()
    ? resolveInsideWorkspace(root, relativeDirectory)
    : path.resolve(root);
  const target = path.join(directory, path.basename(source));
  const resolvedTarget = resolveInsideWorkspace(root, path.relative(root, target));
  if (path.resolve(source) === resolvedTarget) {
    return path.relative(root, resolvedTarget).replace(/[\\/]/g, "/");
  }
  try {
    await fs.access(resolvedTarget);
    throw new Error("移動先に同名の項目が既にあります");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await fs.rename(source, resolvedTarget);
  return path.relative(root, resolvedTarget).replace(/[\\/]/g, "/");
});

ipcMain.handle("workspace:create-part", async (_event, root: string, relativeName: string, kind: string) => {
  const extensionMap: Record<string, string> = {
    "particle-guide-line": ".gbguide",
    "particle-easing": ".gbease",
    "particle": ".gbparticle",
    "particle-emission-rule": ".gbemit",
    "particle-line": ".gbline",
    "particle-scenario": ".gbscenario",
  };
  const labels: Record<string, string> = {
    "particle-guide-line": "ガイド線",
    "particle-easing": "カスタムイージング",
    "particle": "粒子",
    "particle-emission-rule": "放出ルール",
    "particle-line": "パーティクルライン",
    "particle-scenario": "パーティクルシナリオ",
  };
  const extension = extensionMap[kind];
  if (!extension) throw new Error(`Unknown part kind: ${kind}`);
  const name = relativeName.trim();
  const baseName = name ? (name.endsWith(extension) ? name : `${name}${extension}`) : `untitled${extension}`;
  let target = resolveInsideWorkspace(root, baseName);
  let sequence = 2;
  while (true) {
    try {
      await fs.access(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") break;
      throw error;
    }
    const parsed = path.parse(target);
    target = path.join(parsed.dir, `${parsed.name}-${sequence}${parsed.ext}`);
    sequence++;
  }
  const initialDataByKind: Record<string, unknown> = {
    "particle-guide-line": { points: [{ x: -0.8, y: 0, z: 0 }, { x: -0.25, y: 0.45, z: 0 }, { x: 0.3, y: -0.3, z: 0 }, { x: 0.8, y: 0, z: 0 }] },
    "particle-easing": { controlPoints: [{ x: 0, y: 0 }, { x: 0.25, y: 0.1 }, { x: 0.25, y: 1 }, { x: 1, y: 1 }] },
    "particle": { shape: "circle", imagePath: "", orientation: 0, rotation: 0, innerColorMode: "ARGB", innerColor: { mode: "ARGB", a: 1, r: 1, g: 1, b: 1 }, outerColorMode: "ARGB", outerColor: { mode: "ARGB", a: 1, r: 119 / 255, g: 217 / 255, b: 1 }, glowColorMode: "ARGB", glowColor: { mode: "ARGB", a: 1, r: 1, g: 1, b: 1 }, glow: 1.5, size: 12, glowTime: 0.8, positionOffset: { x: 0, y: 0, z: 0 } },
    "particle-emission-rule": { startTime: 0, endTime: 1, startRate: 20, endRate: 0, rateEasing: "Linear", initialOffset: { x: 0, y: 0, z: 0 }, velocity: { magnitude: 1, directions: [{ direction: "lineForward", weight: 1 }] }, airResistance: 0.1, acceleration: { magnitude: 0, directions: [{ direction: "ground", weight: 1 }] }, lineFollow: 0, randomOffsets: { velocity: { range: 0.2, distributionEasing: "QuadOut" } } },
    "particle-line": { guideLine: { path: "", uuid: "" }, emissions: [{ emissionRule: { path: "", uuid: "" }, startPointEasing: "Linear", particle: { path: "", uuid: "" }, fade: { in: 0.15, out: 0.25, easing: "QuadOut" } }] },
    "particle-scenario": { timeline: [{ line: { path: "", uuid: "" }, startTime: 0, endTime: 3, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, fadeIn: 0.2, fadeOut: 0.4, echo: { count: 1, interval: 0.2, positionDelta: { x: 0, y: 0, z: 0 }, rotationDelta: { x: 0, y: 0, z: 0 }, scaleDelta: { x: 0, y: 0, z: 0 } } }], outputPath: "build/particle-effect.pb" },
  };
  const initialData = initialDataByKind[kind];
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, stringify({
    formatVersion: "0.0",
    kind,
    uuid: randomUUID(),
    description: "",
    ai: { initiallyAiGenerated: false, humanEdited: false, aiEdited: false, initialGeneration: { model: "", prompt: "" }, latestGeneration: { model: "", prompt: "" } },
    data: initialData,
  }, { indent: 2, lineWidth: 0 }), "utf8");
  return target;
});

ipcMain.handle("file:open-dialog", async () => {
  const result = await dialog.showOpenDialog(mainWindow!, {
    properties: ["openFile"],
    filters: [{ name: "GameBase パーツ", extensions: partExtensions.map((ext) => ext.slice(1)) }],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle("file:save-dialog", async (_event, kind: string, suggestedName: string) => {
  const extensionMap: Record<string, string> = {
    "particle-guide-line": ".gbguide",
    "particle-easing": ".gbease",
    "particle": ".gbparticle",
    "particle-emission-rule": ".gbemit",
    "particle-line": ".gbline",
    "particle-scenario": ".gbscenario",
  };
  const extension = extensionMap[kind];
  if (!extension) throw new Error(`Unknown part kind: ${kind}`);
  const result = await dialog.showSaveDialog(mainWindow!, {
    defaultPath: `${suggestedName}${extension}`,
    filters: [{ name: "GameBase パーツ", extensions: [extension.slice(1)] }],
  });
  return result.canceled ? null : result.filePath;
});

ipcMain.handle("file:read", async (_event, filePath: string) => fs.readFile(filePath, "utf8"));
ipcMain.handle("file:read-binary", async (_event, filePath: string) => Array.from(await fs.readFile(filePath)));
ipcMain.handle("workspace:delete", async (_event, root: string, relativePathValue: string) => {
  const target = resolveInsideWorkspace(root, relativePathValue);
  const stat = await fs.stat(target);
  if (stat.isDirectory()) {
    await fs.rm(target, { recursive: true, force: false });
  } else {
    await fs.unlink(target);
  }
  return relativePathValue;
});
ipcMain.handle("file:write", async (_event, filePath: string, content: string) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, "utf8");
});
ipcMain.handle("file:write-binary", async (_event, filePath: string, content: Uint8Array) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content);
});
ipcMain.handle(
  "scenario:export",
  async (_event, root: string, relativeOutputPath: string, content: Uint8Array, inputPaths: string[]) => {
    const outputPath = resolveInsideWorkspace(root, relativeOutputPath);
    const updatePath = `${outputPath}.update`;
    const programVersion = app.getVersion();
    const inputFiles = await Promise.all(inputPaths.map(async (relativePath) => {
      const filePath = resolveInsideWorkspace(root, relativePath);
      const [bytes, stats] = await Promise.all([fs.readFile(filePath), fs.stat(filePath)]);
      return { path: relativePath, hash: hash(bytes), lastWriteTime: stats.mtimeMs };
    }));

    let previous: {
      outputProgramVersion?: string;
      inputs?: Array<{ path: string; hash: string; lastWriteTime: number }>;
      output?: { hash: string; lastWriteTime: number };
    } | undefined;
    try {
      previous = parse(await fs.readFile(updatePath, "utf8")) as typeof previous;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }

    let outputStats: Awaited<ReturnType<typeof fs.stat>> | undefined;
    let outputBytes: Buffer | undefined;
    try {
      [outputBytes, outputStats] = await Promise.all([fs.readFile(outputPath), fs.stat(outputPath)]);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const previousInputs = previous?.inputs ?? [];
    const sameInputTimes =
      previousInputs.length === inputFiles.length &&
      inputFiles.every((input) => previousInputs.some((old) => old.path === input.path && old.lastWriteTime === input.lastWriteTime));
    if (
      previous?.outputProgramVersion === programVersion &&
      sameInputTimes &&
      outputStats?.mtimeMs === previous.output?.lastWriteTime
    ) {
      return { updated: false };
    }

    const sameInputHashes =
      previous?.outputProgramVersion === programVersion &&
      previousInputs.length === inputFiles.length &&
      inputFiles.every((input) => previousInputs.some((old) => old.path === input.path && old.hash === input.hash));
    if (sameInputHashes && outputBytes && outputStats && previous?.output) {
      if (outputBytes && hash(outputBytes) === previous.output.hash) {
        await Promise.all([
          ...inputFiles.map(async (input) => {
            const old = previousInputs.find((entry) => entry.path === input.path);
            if (old) await fs.utimes(resolveInsideWorkspace(root, input.path), old.lastWriteTime / 1000, old.lastWriteTime / 1000);
          }),
          fs.utimes(outputPath, previous.output.lastWriteTime / 1000, previous.output.lastWriteTime / 1000),
        ]);
        return { updated: false };
      }
    }

    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, Buffer.from(content));
    const [outputFile, stats] = await Promise.all([fs.readFile(outputPath), fs.stat(outputPath)]);
    const metadata = {
      inputs: inputFiles,
      output: { path: relativeOutputPath, hash: hash(outputFile), lastWriteTime: stats.mtimeMs },
      outputProgramVersion: programVersion,
    };
    await fs.writeFile(updatePath, stringify(metadata, { indent: 2, lineWidth: 0 }), "utf8");
    return { updated: true };
  },
);
ipcMain.handle("workspace:list", async (_event, root: string) => {
  const results: string[] = [];
  async function visit(directory: string): Promise<void> {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules" && !entry.name.startsWith(".")) await visit(fullPath);
      } else if (isPartFile(fullPath)) {
        results.push(fullPath);
      }
    }
  }
  await visit(root);
  return results;
});

ipcMain.handle("workspace:tree", async (_event, root: string) => {
  type TreeNode = { name: string; path: string; type: "file" | "directory"; children: TreeNode[] };
  const excluded = new Set([".gamebase.workspace", ".gamebase.personal.yaml", "node_modules"]);
  async function visit(directory: string): Promise<TreeNode[]> {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    const nodes: TreeNode[] = [];
    for (const entry of entries) {
      if (excluded.has(entry.name)) continue;
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        nodes.push({
          name: entry.name,
          path: path.relative(root, fullPath).replace(/[\\/]/g, "/"),
          type: "directory",
          children: await visit(fullPath),
        });
      } else {
        nodes.push({
          name: entry.name,
          path: path.relative(root, fullPath).replace(/[\\/]/g, "/"),
          type: "file",
          children: [],
        });
      }
    }
    return nodes;
  }
  return visit(root);
});
