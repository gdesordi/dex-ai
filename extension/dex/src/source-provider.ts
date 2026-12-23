import { SyncSource } from './sync-types';

export interface DownloadedCatalog {
  resolvedCommit: string;
  files: Map<string, Uint8Array>;
}
export interface SourceProvider {
  resolveCommit(source: SyncSource, signal?: AbortSignal): Promise<string>;
  download(source: SyncSource, signal?: AbortSignal, onProgress?: (completed: number, total: number, path: string) => void, path?: string, resolvedCommit?: string): Promise<DownloadedCatalog>;
}
