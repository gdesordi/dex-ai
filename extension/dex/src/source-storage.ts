import { createHash } from 'node:crypto';
import * as vscode from 'vscode';
import { DownloadedCatalog } from './github-source';
import { SourceMetadata, SyncSource } from './sync-types';

export class SourceStorage {
  constructor(private readonly globalStorageUri: vscode.Uri) {}

  async install(
    workspaceFolder: vscode.WorkspaceFolder,
    source: SyncSource,
    skillCatalog: DownloadedCatalog,
    agentCatalog: DownloadedCatalog | undefined,
    skillCount: number,
    agentCount: number,
    additional: { instructions?: DownloadedCatalog; mcp?: DownloadedCatalog } = {},
  ): Promise<SourceMetadata> {
    const sourceRoot = this.getSourceRoot(workspaceFolder, source.id);
    const activeUri = vscode.Uri.joinPath(sourceRoot, 'active');
    const temporaryUri = vscode.Uri.joinPath(sourceRoot, 'download');
    const backupUri = vscode.Uri.joinPath(sourceRoot, 'backup');
    await deleteIfPresent(temporaryUri);
    await deleteIfPresent(backupUri);
    await vscode.workspace.fs.createDirectory(temporaryUri);

    try {
      for (const [kind, catalog] of [
        ['skills', skillCatalog],
        ['agents', agentCatalog],
        ['instructions', additional.instructions],
        ['mcp', additional.mcp],
      ] as const) {
        if (!catalog) continue;
        for (const [path, contents] of catalog.files) {
          const fileUri = vscode.Uri.joinPath(temporaryUri, kind, ...path.split('/'));
          await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(fileUri, '..'));
          await vscode.workspace.fs.writeFile(fileUri, contents);
        }
      }

      const metadata: SourceMetadata = {
        sourceId: source.id,
        provider: source.provider,
        repository: source.repository,
        requestedRef: source.ref,
        sourcePath: source.path,
        pluginPath: source.pluginPath,
        agentsPath: source.agentsPath,
        instructionsPath: source.instructionsPath,
        mcpPath: source.mcpPath,
        resolvedCommit: skillCatalog.resolvedCommit,
        syncedAt: new Date().toISOString(),
        skillCount,
        agentCount,
      };
      await vscode.workspace.fs.writeFile(
        vscode.Uri.joinPath(temporaryUri, 'metadata.json'),
        new TextEncoder().encode(`${JSON.stringify(metadata, undefined, 2)}\n`),
      );
      const hadActive = await uriExists(activeUri);
      if (hadActive) {
        await vscode.workspace.fs.rename(activeUri, backupUri);
      }
      try {
        await vscode.workspace.fs.rename(temporaryUri, activeUri);
      } catch (error) {
        if (hadActive && (await uriExists(backupUri))) {
          await vscode.workspace.fs.rename(backupUri, activeUri);
        }
        throw error;
      }

      await deleteIfPresent(backupUri);
      return metadata;
    } catch (error) {
      await deleteIfPresent(temporaryUri);
      throw error;
    }
  }

  async readMetadata(
    workspaceFolder: vscode.WorkspaceFolder,
    sourceId: string,
  ): Promise<SourceMetadata | undefined> {
    const root = this.getSourceRoot(workspaceFolder, sourceId);
    for (const uri of [vscode.Uri.joinPath(root, 'active', 'metadata.json'), vscode.Uri.joinPath(root, 'metadata.json')]) {
      try {
        const contents = await vscode.workspace.fs.readFile(uri);
        return JSON.parse(new TextDecoder().decode(contents)) as SourceMetadata;
      } catch (error) { if (!isFileNotFound(error)) throw error; }
    }
    return undefined;
  }

  getActiveUri(
    workspaceFolder: vscode.WorkspaceFolder,
    sourceId: string,
  ): vscode.Uri {
    return vscode.Uri.joinPath(this.getSourceRoot(workspaceFolder, sourceId), 'active');
  }

  getActiveSkillsUri(workspaceFolder: vscode.WorkspaceFolder, sourceId: string): vscode.Uri {
    return vscode.Uri.joinPath(this.getActiveUri(workspaceFolder, sourceId), 'skills');
  }

  getActiveAgentsUri(workspaceFolder: vscode.WorkspaceFolder, sourceId: string): vscode.Uri {
    return vscode.Uri.joinPath(this.getActiveUri(workspaceFolder, sourceId), 'agents');
  }

  getWorkspaceRoot(workspaceFolder: vscode.WorkspaceFolder): vscode.Uri {
    return vscode.Uri.joinPath(
      this.globalStorageUri,
      'sources',
      workspaceStorageKey(workspaceFolder.uri.toString()),
    );
  }

  async deleteSource(
    workspaceFolder: vscode.WorkspaceFolder,
    sourceId: string,
  ): Promise<void> {
    await deleteIfPresent(this.getSourceRoot(workspaceFolder, sourceId));
  }

  private getSourceRoot(
    workspaceFolder: vscode.WorkspaceFolder,
    sourceId: string,
  ): vscode.Uri {
    return vscode.Uri.joinPath(this.getWorkspaceRoot(workspaceFolder), sourceId);
  }
}

export function workspaceStorageKey(workspaceUri: string): string {
  return createHash('sha256').update(workspaceUri).digest('hex').slice(0, 24);
}

async function uriExists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch (error) {
    if (isFileNotFound(error)) {
      return false;
    }
    throw error;
  }
}

async function deleteIfPresent(uri: vscode.Uri): Promise<void> {
  try {
    await vscode.workspace.fs.delete(uri, { recursive: true });
  } catch (error) {
    if (!isFileNotFound(error)) {
      throw error;
    }
  }
}

function isFileNotFound(error: unknown): boolean {
  return error instanceof vscode.FileSystemError && error.code === 'FileNotFound';
}
