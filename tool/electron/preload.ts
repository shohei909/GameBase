import { contextBridge, ipcRenderer, webUtils } from "electron";

contextBridge.exposeInMainWorld("gamebase", {
  chooseWorkspace: (): Promise<string | null> =>
    ipcRenderer.invoke("workspace:choose"),
  initializeWorkspace: (root: string): Promise<void> =>
    ipcRenderer.invoke("workspace:initialize", root),
  chooseOpenFile: (): Promise<string | null> =>
    ipcRenderer.invoke("file:open-dialog"),
  chooseSaveFile: (kind: string, suggestedName: string): Promise<string | null> =>
    ipcRenderer.invoke("file:save-dialog", kind, suggestedName),
  readText: (filePath: string): Promise<string> =>
    ipcRenderer.invoke("file:read", filePath),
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
});
