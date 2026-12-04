import { app, BrowserWindow, dialog, ipcMain } from "electron";
import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { parse, stringify } from "yaml";

const partExtensions = [
  ".gamebase.particle-guide-line",
  ".gamebase.particle-easing",
  ".gamebase.particle",
  ".gamebase.particle-emission-rule",
  ".gamebase.particle-line",
  ".gamebase.particle-scenario",
];
let mainWindow: BrowserWindow | null = null;
let queuedFile: string | null = null;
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

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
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
  });

  if (!app.isPackaged) {
    void mainWindow.loadURL("http://127.0.0.1:5173");
  } else {
    void mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  }
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

app.on("open-file", (event, filePath) => {
  event.preventDefault();
  sendOpenFile(filePath);
});

app.on("second-instance", (_event, commandLine) => {
  const filePath = commandLine.slice(1).find(isPartFile);
  if (filePath) sendOpenFile(filePath);
  if (mainWindow?.isMinimized()) mainWindow.restore();
  mainWindow?.focus();
});

app.whenReady().then(() => {
  if (!hasSingleInstanceLock) return;
  const launchFile = process.argv.slice(1).find(isPartFile);
  if (launchFile) queuedFile = launchFile;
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
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle("workspace:initialize", async (_event, root: string) => {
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

ipcMain.handle("file:open-dialog", async () => {
  const result = await dialog.showOpenDialog(mainWindow!, {
    properties: ["openFile"],
    filters: [{ name: "GameBase パーツ", extensions: partExtensions.map((ext) => ext.slice(1)) }],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle("file:save-dialog", async (_event, kind: string, suggestedName: string) => {
  const extension = partExtensions.find((ext) => ext.endsWith(kind));
  if (!extension) throw new Error(`Unknown part kind: ${kind}`);
  const result = await dialog.showSaveDialog(mainWindow!, {
    defaultPath: `${suggestedName}${extension}`,
    filters: [{ name: "GameBase パーツ", extensions: [extension.slice(1)] }],
  });
  return result.canceled ? null : result.filePath;
});

ipcMain.handle("file:read", async (_event, filePath: string) => fs.readFile(filePath, "utf8"));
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
