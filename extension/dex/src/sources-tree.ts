import * as vscode from 'vscode';
import { SyncSource, SyncStatus } from './sync-types';
import { SourceService } from './source-service';
import { WorkspaceConfigManager } from './workspace-config';

export type SourcesTreeNode =
  | { kind: 'folder'; folder: vscode.WorkspaceFolder }
  | {
      kind: 'source';
      folder: vscode.WorkspaceFolder;
      source: SyncSource;
      status?: SyncStatus;
    };

export class SourcesTreeProvider
  implements vscode.TreeDataProvider<SourcesTreeNode>, vscode.Disposable
{
  private readonly emitter =
    new vscode.EventEmitter<SourcesTreeNode | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  private readonly subscriptions: vscode.Disposable[];

  constructor(private readonly configs: WorkspaceConfigManager, private readonly service: SourceService) {
    this.subscriptions = [configs.onDidChange(() => this.refresh()), service.onDidChangeStatus(() => this.refresh())];
  }
  dispose(): void { this.subscriptions.forEach(sub => sub.dispose()); this.emitter.dispose(); }
  refresh(): void { this.emitter.fire(undefined); }

  getTreeItem(node: SourcesTreeNode): vscode.TreeItem {
    if (node.kind === 'folder') {
      return new vscode.TreeItem(node.folder.name, vscode.TreeItemCollapsibleState.Expanded);
    }
    const item = new vscode.TreeItem(node.source.id, vscode.TreeItemCollapsibleState.None);
    const status = node.source.enabled ? node.status ?? 'not-synced' : 'disabled';
    const indicators: Record<SyncStatus, { label: string; icon: string; color: string }> = {
      'not-synced': { label: 'não sincronizada', icon: 'circle-outline', color: 'descriptionForeground' },
      syncing: { label: 'sincronizando', icon: 'sync~spin', color: 'descriptionForeground' },
      synced: { label: 'sincronizada', icon: 'pass-filled', color: 'charts.green' },
      warning: { label: 'sincronizada com avisos', icon: 'warning', color: 'charts.yellow' },
      disabled: { label: 'inativa', icon: 'circle-slash', color: 'disabledForeground' },
      'stale-error': { label: 'falha na sincronização (versão anterior instalada)', icon: 'warning', color: 'charts.yellow' },
      conflict: { label: 'conflito na sincronização', icon: 'error', color: 'errorForeground' },
      error: { label: 'falha na sincronização', icon: 'error', color: 'errorForeground' },
      cancelled: { label: 'sincronização cancelada ou interrompida', icon: 'warning', color: 'charts.yellow' },
    };
    const indicator = indicators[status];
    const paths = [node.source.pluginPath, node.source.path, node.source.agentsPath, node.source.instructionsPath, node.source.mcpPath].filter(Boolean).join(', ');
    item.description = node.source.enabled ? `${indicator.label} · ${node.source.ref} · ${paths}` : indicator.label;
    const guidance = ['warning', 'stale-error', 'conflict', 'error', 'cancelled'].includes(status)
      ? '\nConsulte a saída Dex e sincronize novamente após corrigir o problema.' : '';
    item.tooltip = `Fonte ${indicator.label}\n${node.source.repository}\nref: ${node.source.ref}\npath: ${paths}${guidance}`;
    item.contextValue = node.source.enabled ? 'dexSourceEnabled' : 'dexSourceDisabled';
    item.iconPath = new vscode.ThemeIcon(indicator.icon, new vscode.ThemeColor(indicator.color));
    return item;
  }

  async getChildren(node?: SourcesTreeNode): Promise<SourcesTreeNode[]> {
    if (!node) return [...(this.configs.globalFolder ? [this.configs.globalFolder] : []), ...(vscode.workspace.workspaceFolders ?? [])].map((folder) => ({ kind: 'folder', folder }));
    if (node.kind === 'source') return [];
    try {
      const { config } = await this.configs.read(node.folder);
      return Promise.all(config.sources.map(async (source) => ({ kind: 'source' as const, folder: node.folder, source, status: await this.service.getSyncStatus(node.folder, source) })));
    } catch { return []; }
  }
}

export function isSourceNode(
  value: unknown,
): value is Extract<SourcesTreeNode, { kind: 'source' }> {
  return typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === 'source';
}
