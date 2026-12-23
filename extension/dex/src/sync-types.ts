import { defaultDexSource } from './default-sources';

export const syncConfigVersion = 1 as const;

export interface SyncSource extends Record<string, unknown> {
  id: string;
  /** Git local por padrão; REST público do GitHub somente por opção explícita. */
  provider?: 'git' | 'github';
  repository: string;
  ref: string;
  path: string | null;
  pluginPath?: string;
  agentsPath?: string;
  instructionsPath?: string;
  mcpPath?: string;
  enabled: boolean;
}

export interface SyncConfig extends Record<string, unknown> {
  version: typeof syncConfigVersion;
  sources: SyncSource[];
}

export type SyncStatus =
  | 'not-synced'
  | 'syncing'
  | 'synced'
  | 'warning'
  | 'cancelled'
  | 'disabled'
  | 'stale-error'
  | 'conflict'
  | 'error';

export interface SourceMetadata {
  sourceId: string;
  provider?: 'git' | 'github';
  repository: string;
  requestedRef: string;
  sourcePath?: string | null;
  pluginPath?: string;
  agentsPath?: string;
  instructionsPath?: string;
  mcpPath?: string;
  resolvedCommit: string;
  syncedAt: string;
  skillCount: number;
  agentCount?: number;
}

export interface SourceSyncResult {
  sourceId: string;
  status: SyncStatus;
  metadata?: SourceMetadata;
  message?: string;
}

export function createDefaultSyncConfig(): SyncConfig {
  return {
    version: syncConfigVersion,
    sources: [{ ...defaultDexSource }],
  };
}
