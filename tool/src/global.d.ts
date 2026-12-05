interface Window {
  gamebase: {
    chooseWorkspace(): Promise<string | null>;
    initializeWorkspace(root: string): Promise<void>;
    getAppSettings(): Promise<{ lastWorkspace: string | null; recentWorkspaces: string[]; window: unknown }>;
    openWorkspaceRequest(): Promise<string | null>;
    readPersonalWorkspaceState(root: string): Promise<unknown>;
    writePersonalWorkspaceState(root: string, state: unknown): Promise<void>;
    createWorkspaceFolder(root: string, relativeName: string): Promise<string>;
    createWorkspacePart(root: string, relativeName: string, kind: string): Promise<string>;
    createWorkspaceFile(root: string, relativeName: string): Promise<string>;
    renameWorkspaceEntry(root: string, relativePath: string, newName: string): Promise<string>;
    moveWorkspaceEntry(root: string, relativeSource: string, relativeDirectory: string): Promise<string>;
    deleteWorkspaceEntry(root: string, relativePath: string): Promise<string>;
    listWorkspaceTree(root: string): Promise<Array<{ name: string; path: string; type: "file" | "directory"; children: Array<{ name: string; path: string; type: "file" | "directory"; children: unknown[] }> }>>;
    chooseOpenFile(): Promise<string | null>;
    chooseSaveFile(kind: string, suggestedName: string): Promise<string | null>;
    readText(filePath: string): Promise<string>;
    readBinary(filePath: string): Promise<number[]>;
    writeText(filePath: string, content: string): Promise<void>;
    listFiles(root: string): Promise<string[]>;
    exportScenario(root: string, relativeOutputPath: string, content: Uint8Array, inputPaths: string[]): Promise<{ updated: boolean }>;
    getPathForFile(file: File): string;
    onOpenFile(callback: (filePath: string) => void): () => void;
    onWorkspaceOpen(callback: (root: string) => void): () => void;
    onMenuCommand(callback: (command: string) => void): () => void;
  };
}
