import * as vscode from 'vscode';
import * as os from 'node:os';
import { createHash } from 'node:crypto';
import { discoverAgentPlugin } from './agent-plugin';
import { validateCatalog } from './catalog-validator';
import { GitHubSourceError, GitHubSourceProvider } from './github-source';
import { GitSourceProvider } from './git-source';
import { SourceProvider } from './source-provider';
import { SourceStorage } from './source-storage';
import { SyncSource, SourceSyncResult, SyncStatus } from './sync-types';
import { WorkspaceConfigManager } from './workspace-config';
import { artifactDestination, resolveSkillsDestination, ArtifactKind } from './environment';
import { applyManaged, DesiredEntry, fingerprint, ManagedState, readEntry, readState, readManagedEntry } from './managed-artifacts';
import { validateCatalogMcp, serverBytes } from './mcp-composition';
import { isSourceRevisionCurrent, sourceRevisionKey } from './source-revision';

type SourceAttempt = { identity: string; status: SyncStatus };

export class SourceService implements vscode.Disposable {
  private readonly statusEmitter = new vscode.EventEmitter<void>();
  readonly onDidChangeStatus = this.statusEmitter.event;
  private readonly attempts = new Map<string, SourceAttempt>();
  dispose(): void { this.statusEmitter.dispose(); }

  private attemptUri(folder: vscode.WorkspaceFolder, sourceId: string): vscode.Uri {
    return vscode.Uri.joinPath(this.storage.getWorkspaceRoot(folder), `attempt-${this.revisionFileName()}-${sourceId}.json`);
  }

  private identity(source: SyncSource): string {
    return createHash('sha256').update(sourceRevisionKey(source, '')).digest('hex');
  }

  private async recordAttempt(folder: vscode.WorkspaceFolder, source: SyncSource, status: SyncStatus): Promise<void> {
    const uri = this.attemptUri(folder, source.id);
    const attempt = { identity: this.identity(source), status };
    this.attempts.set(uri.toString(), attempt);
    this.statusEmitter.fire();
    try {
      await vscode.workspace.fs.createDirectory(this.storage.getWorkspaceRoot(folder));
      await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(JSON.stringify(attempt)));
      if (status !== 'syncing') this.attempts.delete(uri.toString());
    } catch {
      this.log(`Não foi possível salvar o estado de sincronização da fonte “${source.id}”.`);
    }
  }

  async getSyncStatus(folder: vscode.WorkspaceFolder, source: SyncSource): Promise<SyncStatus> {
    if (!source.enabled) return 'disabled';
    try {
      const uri = this.attemptUri(folder, source.id);
      const live = this.attempts.get(uri.toString());
      let attempt = live;
      if (!attempt && await exists(uri)) {
        attempt = JSON.parse(new TextDecoder().decode(await vscode.workspace.fs.readFile(uri))) as SourceAttempt;
      }
      const relevant = attempt?.identity === this.identity(source) ? attempt : undefined;
      if (relevant?.status === 'syncing') return live ? 'syncing' : 'cancelled';
      if (relevant?.status === 'cancelled' || relevant?.status === 'conflict' || relevant?.status === 'not-synced') return relevant.status;
      const revisions = await this.readInstalledRevisions(folder);
      if (relevant?.status === 'error') return revisions[source.id] ? 'stale-error' : 'error';
      const metadata = await this.storage.readMetadata(folder, source.id);
      if (!metadata || !isSourceRevisionCurrent(source, metadata, metadata.resolvedCommit) ||
          revisions[source.id] !== sourceRevisionKey(source, metadata.resolvedCommit)) return 'not-synced';
      return relevant?.status === 'warning' ? 'warning' : 'synced';
    } catch { return 'error'; }
  }

  private async trackedSync<T extends SourceSyncResult | SourceSyncResult[]>(
    folder: vscode.WorkspaceFolder, sources: SyncSource[], operation: () => Promise<T>,
  ): Promise<T> {
    for (const source of sources) await this.recordAttempt(folder, source, 'syncing');
    try {
      const result = await operation();
      const results = Array.isArray(result) ? result : [result];
      for (const source of sources) {
        const item = results.find(item => item.sourceId === source.id);
        await this.recordAttempt(folder, source, item?.status === 'synced' && item.message ? 'warning' : item?.status ?? 'error');
      }
      return result;
    } catch (error) {
      const status = error instanceof vscode.CancellationError ? 'cancelled' :
        /^(Conflito:|Artefato duplicado:|Servidor MCP duplicado:)/.test(errorMessage(error)) ? 'conflict' : 'error';
      for (const source of sources) await this.recordAttempt(folder, source, status);
      throw error;
    }
  }

  private readonly githubProvider = new GitHubSourceProvider();
  private readonly gitProvider = new GitSourceProvider();
  private provider(source: SyncSource): SourceProvider {
    return source.provider === 'github' ? this.githubProvider : this.gitProvider;
  }
  private readonly workspaceOperations = new Map<string, Promise<void>>();
  readonly storage: SourceStorage;

  constructor(
    context: vscode.ExtensionContext,
    private readonly configs: WorkspaceConfigManager,
    private readonly output: vscode.OutputChannel,
  ) {
    this.storage = new SourceStorage(context.globalStorageUri);
  }

  async syncAll(folder: vscode.WorkspaceFolder): Promise<SourceSyncResult[]> {
    return this.runExclusive(folder, () => this.syncAllUnlocked(folder));
  }

  private async syncAllUnlocked(
    folder: vscode.WorkspaceFolder,
  ): Promise<SourceSyncResult[]> {
    const { config } = await this.configs.read(folder);
    const enabled = config.sources.filter((source) => source.enabled);
    return this.trackedSync(folder, enabled, async () => {
      const previous = await this.previousState(folder, config.sources);
      this.log(
        `Sincronização iniciada para “${folder.name}”: ${enabled.length} de ${config.sources.length} fonte(s) habilitada(s).`,
      );
      const results: SourceSyncResult[] = [];
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'Dex: sincronizando fontes', cancellable: true },
        async (progress, token) => {
          const controller = new AbortController();
          const cancellation = token.onCancellationRequested(() => controller.abort());
          try {
            for (const source of enabled) {
              progress.report({ message: source.id });
              try {
                results.push(
                  await this.downloadAndInstall(folder, source, controller.signal),
                );
              } catch (error) {
                if (controller.signal.aborted) {
                  throw new vscode.CancellationError();
                }
                this.logError(source, error);
                results.push({
                  sourceId: source.id,
                  status: 'error',
                  message: error instanceof Error ? error.message : String(error),
                });
              }
            }
          } finally {
            cancellation.dispose();
          }
        },
      );
      this.log(`Compondo o destino de “${folder.name}” com ${enabled.length} fonte(s).`);
      try {
        await this.compose(folder, enabled, previous);
      } catch (error) {
        this.log(`Falha ao compor o destino: ${errorMessage(error)}`);
        throw error;
      }
      this.log(`Sincronização de “${folder.name}” concluída.`);
      return results;
    });
  }

  async syncSource(
    folder: vscode.WorkspaceFolder,
    sourceId: string,
  ): Promise<SourceSyncResult> {
    return this.runExclusive(folder, () =>
      this.syncSourceUnlocked(folder, sourceId),
    );
  }

  private async syncSourceUnlocked(
    folder: vscode.WorkspaceFolder,
    sourceId: string,
  ): Promise<SourceSyncResult> {
    const { config } = await this.configs.read(folder);
    const source = config.sources.find((item) => item.id === sourceId);
    if (!source) {
      throw new Error(`a fonte “${sourceId}” não existe na configuração`);
    }

    return this.trackedSync(folder, [source], async () => {
      this.log(`Sincronização individual iniciada para a fonte “${source.id}”.`);
      const previous = await this.previousState(folder, config.sources);

      const result = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `Dex: sincronizando ${source.id}`,
          cancellable: true,
        },
        async (_progress, token) => {
          const controller = new AbortController();
          const cancellation = token.onCancellationRequested(() => controller.abort());
          try {
            return await this.downloadAndInstall(folder, source, controller.signal);
          } catch (error) {
            if (controller.signal.aborted) {
              throw new vscode.CancellationError();
            }
            this.logError(source, error);
            throw error;
          } finally {
            cancellation.dispose();
          }
        },
      );

      try {
        await this.compose(
          folder,
          config.sources.filter((item) => item.enabled),
          previous,
        );
      } catch (error) {
        this.log(`Falha ao compor o destino: ${errorMessage(error)}`);
        throw error;
      }
      this.log(`Sincronização individual de “${source.id}” concluída.`);
      return result;
    });
  }

  async checkUpdates(
    folder: vscode.WorkspaceFolder,
    resolved = new Map<string, Promise<string>>(),
  ): Promise<{ updates: { source: SyncSource; commit: string }[]; failures: string[] }> {
    const { config } = await this.configs.read(folder);
    const updates: { source: SyncSource; commit: string }[] = [];
    const failures: string[] = [];
    if (!vscode.workspace.isTrusted) return { updates, failures };
    this.log(`Verificando atualizações das fontes de “${folder.name}”.`);
    for (const source of config.sources.filter((item) => item.enabled)) {
      try {
        this.log(`Fonte “${source.id}”: resolvendo ${source.repository}@${source.ref}.`);
        const provider = this.provider(source);
        // The same repository/ref can be configured in several catalogs and workspaces.
        const key = JSON.stringify([provider === this.githubProvider ? 'github' : 'git', source.repository, source.ref]);
        let revision = resolved.get(key);
        if (!revision) {
          revision = provider.resolveCommit(source);
          resolved.set(key, revision);
        }
        const [commit, metadata] = await Promise.all([
          revision,
          this.storage.readMetadata(folder, source.id),
        ]);
        const installed = await this.readInstalledRevisions(folder);
        const isCurrent = isSourceRevisionCurrent(source, metadata, commit) &&
          installed[source.id] === sourceRevisionKey(source, commit);
        if (!isCurrent) {
          updates.push({ source, commit });
        }
        this.log(
          `Fonte “${source.id}”: commit remoto ${commit.slice(0, 12)}; ` +
            (metadata
              ? `commit local ${metadata.resolvedCommit.slice(0, 12)}${isCurrent ? ' (atual).' : ' (atualização disponível).'}`
              : 'sem cache local.'),
        );
      } catch (error) {
        this.logError(source, error);
        failures.push(errorMessage(error));
      }
    }
    this.log(`Verificação concluída: ${updates.length} fonte(s) com atualização; ${failures.length} falha(s).`);
    return { updates, failures };
  }

  async removeSourceSkills(
    folder: vscode.WorkspaceFolder,
    sourceIds: readonly string[],
  ): Promise<number> {
    return this.runExclusive(folder, () =>
      this.removeSourceSkillsUnlocked(folder, sourceIds),
    );
  }

  private async removeSourceSkillsUnlocked(
    folder: vscode.WorkspaceFolder,
    sourceIds: readonly string[],
  ): Promise<number> {
    const { config } = await this.configs.read(folder);
    const previous = await this.previousState(folder, config.sources);
    const desired = new Map<string, DesiredEntry>();
    for (const [path, entry] of Object.entries(previous)) {
      if (sourceIds.includes(entry.owner)) continue;
      const files = await readManagedEntry(this.destinationBase(folder), path);
      if (files) desired.set(path, { owner: entry.owner, files });
    }
    const removed = await applyManaged(this.destinationBase(folder), this.stateUri(folder), previous, desired);
    const revisions = await this.readInstalledRevisions(folder);
    for (const id of sourceIds) {
      delete revisions[id];
      const source = config.sources.find(item => item.id === id);
      if (source) await this.recordAttempt(folder, source, 'not-synced');
    }
    const root = this.storage.getWorkspaceRoot(folder);
    await vscode.workspace.fs.createDirectory(root);
    await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(root, this.revisionFileName()), new TextEncoder().encode(JSON.stringify(revisions)));
    this.statusEmitter.fire();
    return removed;
  }

  private async runExclusive<T>(
    folder: vscode.WorkspaceFolder,
    operation: () => Promise<T>,
  ): Promise<T> {
    if (!vscode.workspace.isTrusted) throw new Error('workspace não confiável');
    const key = folder.uri.toString();
    const previous = this.workspaceOperations.get(key) ?? Promise.resolve();
    const result = previous.then(operation, operation);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    this.workspaceOperations.set(key, tail);
    try {
      return await result;
    } finally {
      if (this.workspaceOperations.get(key) === tail) {
        this.workspaceOperations.delete(key);
      }
    }
  }

  private revisionFileName(): string {
    return `installed-revisions-${resolveSkillsDestination(vscode.env.appName, vscode.env.uriScheme).rootDirectory}.json`;
  }

  private stateUri(folder: vscode.WorkspaceFolder): vscode.Uri {
    const target = resolveSkillsDestination(vscode.env.appName, vscode.env.uriScheme);
    return vscode.Uri.joinPath(this.storage.getWorkspaceRoot(folder), `manifest-${target.rootDirectory}.json`);
  }

  private destinationBase(folder: vscode.WorkspaceFolder): vscode.Uri {
    return this.configs.isGlobal(folder) ? vscode.Uri.file(os.homedir()) : folder.uri;
  }

  private async previousState(folder: vscode.WorkspaceFolder, sources: SyncSource[]): Promise<ManagedState> {
    const state = await readState(this.stateUri(folder));
    if (state) return state;
    // Migração conservadora: somente catálogos previamente armazenados são candidatos a itens gerenciados.
    const desired = await this.desiredEntries(folder, sources, true);
    const initial = Object.fromEntries([...desired].map(([path, entry]) => [path, { owner: entry.owner, hash: fingerprint(entry.files) }]));
    const uri = this.stateUri(folder);
    await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(uri, '..'));
    await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(JSON.stringify(initial)));
    return initial;
  }

  private async desiredEntries(folder: vscode.WorkspaceFolder, sources: SyncSource[], migration = false): Promise<Map<string, DesiredEntry>> {
    const target = resolveSkillsDestination(vscode.env.appName, vscode.env.uriScheme);
    const desired = new Map<string, DesiredEntry>();
    const names = new Set<string>();
    for (const source of sources) {
      // Um plugin novo não deve adotar arquivos de um cache legado incompatível.
      if (source.pluginPath && migration) continue;
      for (const kind of ['skills', 'agents', 'instructions', 'mcp'] as const) {
        const configured = { skills: source.path, agents: source.agentsPath, instructions: source.instructionsPath, mcp: source.mcpPath }[kind];
        if (!configured && !source.pluginPath) continue;
        const destination = artifactDestination(target, kind, this.configs.isGlobal(folder));
        if (!destination) { if (!migration) this.log(`Artefato ${kind} não suportado neste editor.`); continue; }
        const active = source.pluginPath
          ? vscode.Uri.joinPath(this.storage.getActiveUri(folder, source.id), kind)
          : await this.getActiveCatalogUri(folder, source.id, kind);
        if (!(await exists(active))) {
          if (migration || source.pluginPath) continue;
          throw new Error(`A fonte “${source.id}” não possui catálogo válido de ${kind}.`);
        }
        for (const [name, type] of await vscode.workspace.fs.readDirectory(active)) {
          if (kind === 'mcp') {
            if (type !== vscode.FileType.File || !name.endsWith('.json')) continue;
            const servers = validateCatalogMcp(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(active, name)));
            for (const [server, config] of Object.entries(servers)) {
              const path = `${destination}#${server}`;
              if (names.has(path.toLowerCase())) throw new Error(`Servidor MCP duplicado: ${server}`);
              names.add(path.toLowerCase());
              desired.set(path, { owner: source.id, files: new Map([['', serverBytes(config)]]) });
            }
            continue;
          }
          if (kind === 'skills' ? type !== vscode.FileType.Directory :
              kind === 'agents' ? !isCompatibleAgentFile(name, type, target.agentFileExtension) :
              type !== vscode.FileType.File || !name.toLowerCase().endsWith('.md')) continue;
          const path = `${destination}/${name}`;
          if (names.has(path.toLowerCase())) throw new Error(`Artefato duplicado: ${path}`);
          names.add(path.toLowerCase());
          const files = await readEntry(vscode.Uri.joinPath(active, name));
          if (files) desired.set(path, { owner: source.id, files });
        }
      }
    }
    return desired;
  }

  private async compose(folder: vscode.WorkspaceFolder, sources: SyncSource[], previous: ManagedState): Promise<void> {
    for (const source of sources) {
      const metadata = await this.storage.readMetadata(folder, source.id);
      if (!metadata || !isSourceRevisionCurrent(source, metadata, metadata.resolvedCommit)) {
        throw new Error(`Cache incompatível com a configuração da fonte “${source.id}”.`);
      }
    }
    const desired = await this.desiredEntries(folder, sources);
    await applyManaged(this.destinationBase(folder), this.stateUri(folder), previous, desired);
    const revisions: Record<string, string> = {};
    for (const source of sources) {
      const metadata = await this.storage.readMetadata(folder, source.id);
      if (metadata && isSourceRevisionCurrent(source, metadata, metadata.resolvedCommit)) revisions[source.id] = sourceRevisionKey(source, metadata.resolvedCommit);
    }
    const root = this.storage.getWorkspaceRoot(folder);
    await vscode.workspace.fs.createDirectory(root);
    await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(root, this.revisionFileName()), new TextEncoder().encode(JSON.stringify(revisions)));
  }

  private async readInstalledRevisions(folder: vscode.WorkspaceFolder): Promise<Record<string, string>> {
    const uri = vscode.Uri.joinPath(this.storage.getWorkspaceRoot(folder), this.revisionFileName());
    if (!(await exists(uri))) return {};
    return JSON.parse(new TextDecoder().decode(await vscode.workspace.fs.readFile(uri))) as Record<string, string>;
  }

  private async getActiveCatalogUri(
    folder: vscode.WorkspaceFolder,
    sourceId: string,
    kind: ArtifactKind,
  ): Promise<vscode.Uri> {
    const nested = kind === 'skills'
      ? this.storage.getActiveSkillsUri(folder, sourceId)
      : vscode.Uri.joinPath(this.storage.getActiveUri(folder, sourceId), kind);
    if (await exists(nested)) return nested;
    return kind === 'skills' ? this.storage.getActiveUri(folder, sourceId) : nested;
  }

  private async downloadAndInstall(
    folder: vscode.WorkspaceFolder,
    source: SyncSource,
    signal: AbortSignal,
  ): Promise<SourceSyncResult> {
    this.log(
      `Fonte “${source.id}”: consultando ${source.repository}, referência “${source.ref}”, pasta “${source.pluginPath ?? source.path}”.`,
    );
    const provider = this.provider(source);
    if (source.pluginPath) {
      const downloaded = await provider.download(source, signal, undefined, source.pluginPath);
      const plugin = discoverAgentPlugin(source.id, downloaded);
      for (const warning of plugin.warnings) this.log(`Fonte “${source.id}”: aviso: ${warning}`);
      const metadata = await this.storage.install(folder, source, plugin.skills, undefined, plugin.skillCount, 0,
        { instructions: plugin.instructions, mcp: plugin.mcp });
      this.log(`Fonte “${source.id}”: cache Agent Plugin atualizado.`);
      return { sourceId: source.id, status: 'synced', metadata, message: plugin.warnings.length ? plugin.warnings.join(' ') : undefined };
    }
    const catalog = source.path ? await provider.download(source, signal) :
      { resolvedCommit: await provider.resolveCommit(source, signal), files: new Map<string, Uint8Array>() };
    const validated = source.path ? validateCatalog(source.id, catalog.files) : { skills: [], warnings: [] };
    for (const warning of validated.warnings) this.log(`Fonte “${source.id}”: aviso: ${warning}`);
    const skillFiles = new Set(validated.skills.flatMap(skill => skill.files));
    const installableCatalog = { ...catalog, files: new Map([...catalog.files].filter(([path]) => skillFiles.has(path))) };
    const download = (path: string | undefined) => path ? provider.download(source, signal, undefined, path, catalog.resolvedCommit) : undefined;
    const agentsCatalog = await download(source.agentsPath);
    const instructions = await download(source.instructionsPath);
    const mcp = await download(source.mcpPath);
    if (instructions && ![...instructions.files.keys()].some(name => !name.includes('/') && name.endsWith('.md'))) throw new Error('Catálogo de instruções sem arquivos Markdown na raiz.');
    if (mcp) {
      const files = [...mcp.files].filter(([name]) => !name.includes('/') && name.endsWith('.json'));
      if (!files.length) throw new Error('Catálogo MCP sem arquivos JSON na raiz.');
      for (const [, bytes] of files) validateCatalogMcp(bytes);
    }
    const metadata = await this.storage.install(
      folder,
      source,
      installableCatalog,
      agentsCatalog,
      validated.skills.length,
      agentsCatalog?.files.size ?? 0,
      { instructions, mcp },
    );
    this.log(`Fonte “${source.id}”: cache local atualizado.`);
    return { sourceId: source.id, status: 'synced', metadata, message: validated.warnings.length ? validated.warnings.join(' ') : undefined };
  }

  private log(message: string): void {
    this.output.appendLine(`[${new Date().toISOString()}] ${message}`);
  }

  private logError(source: SyncSource, error: unknown): void {
    const code = error instanceof GitHubSourceError ? ` [${error.code}]` : '';
    const message = error instanceof Error ? error.message : String(error);
    this.log(`Fonte “${source.id}”: falha${code}: ${message}`);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isCompatibleAgentFile(
  name: string,
  type: vscode.FileType,
  extension: '.json' | '.md',
): boolean {
  return Boolean(type & vscode.FileType.File) &&
    name.toLowerCase().endsWith(extension);
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try { await vscode.workspace.fs.stat(uri); return true; } catch (error) {
    if (error instanceof vscode.FileSystemError && error.code === 'FileNotFound') return false;
    throw error;
  }
}

