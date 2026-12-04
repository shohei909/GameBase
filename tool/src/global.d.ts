interface Window {
  gamebase: {
    chooseWorkspace(): Promise<string | null>;
    initializeWorkspace(root: string): Promise<void>;
    chooseOpenFile(): Promise<string | null>;
    chooseSaveFile(kind: string, suggestedName: string): Promise<string | null>;
    readText(filePath: string): Promise<string>;
    writeText(filePath: string, content: string): Promise<void>;
    listFiles(root: string): Promise<string[]>;
    exportScenario(root: string, relativeOutputPath: string, content: Uint8Array, inputPaths: string[]): Promise<{ updated: boolean }>;
    getPathForFile(file: File): string;
    onOpenFile(callback: (filePath: string) => void): () => void;
  };
}
