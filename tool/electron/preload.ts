import { contextBridge, ipcRenderer, webUtils } from "electron";

contextBridge.exposeInMainWorld("gamebase", {
  chooseWorkspace: (): Promise<string | null> =>
    ipcRenderer.invoke("workspace:choose"),
  initializeWorkspace: (root: string): Promise<void> =>
    ipcRenderer.invoke("workspace:initialize", root),
  getAppSettings: (): Promise<{ lastWorkspace: string | null; recentWorkspaces: string[]; window: unknown }> =>
    ipcRenderer.invoke("app:get-settings"),
  openWorkspaceRequest: (): Promise<string | null> =>
    ipcRenderer.invoke("workspace:open-request"),
  readPersonalWorkspaceState: (root: string): Promise<unknown> =>
    ipcRenderer.invoke("workspace:read-personal", root),
  writePersonalWorkspaceState: (root: string, state: unknown): Promise<void> =>
    ipcRenderer.invoke("workspace:write-personal", root, state),
  createWorkspaceFolder: (root: string, relativeName: string): Promise<string> =>
    ipcRenderer.invoke("workspace:create-folder", root, relativeName),
  createWorkspacePart: (root: string, relativeName: string, kind: string): Promise<string> =>
    ipcRenderer.invoke("workspace:create-part", root, relativeName, kind),
  createWorkspaceFile: (root: string, relativeName: string): Promise<string> =>
    ipcRenderer.invoke("workspace:create-file", root, relativeName),
  renameWorkspaceEntry: (root: string, relativePath: string, newName: string): Promise<string> =>
    ipcRenderer.invoke("workspace:rename", root, relativePath, newName),
  moveWorkspaceEntry: (root: string, relativeSource: string, relativeDirectory: string): Promise<string> =>
    ipcRenderer.invoke("workspace:move", root, relativeSource, relativeDirectory),
  deleteWorkspaceEntry: (root: string, relativePath: string): Promise<string> =>
    ipcRenderer.invoke("workspace:delete", root, relativePath),
  listWorkspaceTree: (root: string): Promise<Array<{ name: string; path: string; type: "file" | "directory"; children: unknown[] }>> =>
    ipcRenderer.invoke("workspace:tree", root),
  chooseOpenFile: (): Promise<string | null> =>
    ipcRenderer.invoke("file:open-dialog"),
  chooseSaveFile: (kind: string, suggestedName: string): Promise<string | null> =>
    ipcRenderer.invoke("file:save-dialog", kind, suggestedName),
  readText: (filePath: string): Promise<string> =>
    ipcRenderer.invoke("file:read", filePath),
  readBinary: (filePath: string): Promise<number[]> =>
    ipcRenderer.invoke("file:read-binary", filePath),
  writeText: (filePath: string, content: string): Promise<void> =>
    ipcRenderer.invoke("file:write", filePath, content),
  listFiles: (root: string): Promise<string[]> =>
    ipcRenderer.invoke("workspace:list", root),
  exportScenario: (
    root: string,
    relativeOutputPath: string,
    content: Uint8Array,
    inputPaths: string[],
  ): Promise<{ updated: boolean }> =>
    ipcRenderer.invoke("scenario:export", root, relativeOutputPath, content, inputPaths),
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),
  onOpenFile: (callback: (filePath: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, filePath: string): void =>
      callback(filePath);
    ipcRenderer.on("file:open", listener);
    return () => ipcRenderer.removeListener("file:open", listener);
  },
  onWorkspaceOpen: (callback: (root: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, root: string): void => callback(root);
    ipcRenderer.on("workspace:open", listener);
    return () => ipcRenderer.removeListener("workspace:open", listener);
  },
  onMenuCommand: (callback: (command: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, command: string): void => callback(command);
    ipcRenderer.on("menu:command", listener);
    return () => ipcRenderer.removeListener("menu:command", listener);
  },
});
