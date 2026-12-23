import { SourceMetadata, SyncSource } from './sync-types';

export function sourceRevisionKey(source: SyncSource, commit: string): string {
  return JSON.stringify([source.repository, source.ref, source.path, source.agentsPath ?? null, commit, source.provider ?? null, source.instructionsPath ?? null, source.mcpPath ?? null, ...(source.pluginPath ? [source.pluginPath] : [])]);
}

export function ignoredRevisionKey(workspaceUri: string, source: SyncSource, commit: string): string {
  return `ignoredSourceRevision:${JSON.stringify([workspaceUri, source.id, source.repository, source.ref, source.path, source.agentsPath ?? null, commit, source.provider ?? null, source.instructionsPath ?? null, source.mcpPath ?? null, ...(source.pluginPath ? [source.pluginPath] : [])])}`;
}

export function isSourceRevisionCurrent(
  source: SyncSource,
  metadata: SourceMetadata | undefined,
  remoteCommit: string,
): boolean {
  return metadata !== undefined &&
    metadata.repository === source.repository &&
    metadata.provider === source.provider &&
    metadata.requestedRef === source.ref &&
    metadata.sourcePath === source.path &&
    metadata.agentsPath === source.agentsPath &&
    metadata.instructionsPath === source.instructionsPath &&
    metadata.mcpPath === source.mcpPath &&
    metadata.pluginPath === source.pluginPath &&
    metadata.resolvedCommit === remoteCommit;
}
