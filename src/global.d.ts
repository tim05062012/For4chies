import type { UpdaterStatus } from './types';

interface SaveExportOptions {
  sourcePath: string;
  defaultName: string;
}

interface SaveExportResult {
  saved: boolean;
  path?: string;
}

interface For4chiesBridge {
  apiBase: string;
  token: string;
  version: string;
  platform: string;
  isPackaged: boolean;
  saveExport(options: SaveExportOptions): Promise<SaveExportResult>;
  revealPath(targetPath: string): Promise<boolean>;
  checkForUpdates(): Promise<void>;
  installUpdate(): void;
  onUpdaterStatus(callback: (status: UpdaterStatus) => void): () => void;
  openExternal(url: string): Promise<void>;
}

declare global {
  interface Window {
    for4chies?: For4chiesBridge;
  }
  const __F4C_MOBILE__: boolean;
}

export {};
