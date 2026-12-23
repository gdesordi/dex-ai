import * as vscode from 'vscode';
import { createHash } from 'node:crypto';
import { parseMcp, serverMap, serverBytes, installServer, validateServerName } from './mcp-composition';

export type Files = Map<string, Uint8Array>;
export interface ManagedEntry { owner: string; hash: string }
export type ManagedState = Record<string, ManagedEntry>;
export interface DesiredEntry { owner: string; files: Files }

export function fingerprint(files: Files): string {
  const hash = createHash('sha256');
  for (const [path, bytes] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    hash.update(JSON.stringify([path, bytes.length])).update(bytes);
  }
  return hash.digest('hex');
}
export function assertUnchanged(path: string, previous: ManagedEntry | undefined, current: Files | undefined): void {
  if (!current) return;
  if (!previous || previous.hash !== fingerprint(current)) {
    throw new Error(`Conflito: “${path}” é local ou foi alterado; preserve ou mova o item antes de sincronizar.`);
  }
}
export async function readEntry(uri: vscode.Uri): Promise<Files | undefined> {
  let stat: vscode.FileStat;
  try { stat = await vscode.workspace.fs.stat(uri); }
  catch (error) {
    if (error instanceof vscode.FileSystemError && error.code === 'FileNotFound') return undefined;
    throw error;
  }
  if (stat.type & vscode.FileType.SymbolicLink) throw new Error('Links simbólicos não são suportados em destinos gerenciados.');
  if (stat.type === vscode.FileType.File) return new Map([['', await vscode.workspace.fs.readFile(uri)]]);
  if (stat.type !== vscode.FileType.Directory) throw new Error('Tipo de arquivo não suportado.');
  const files: Files = new Map();
  for (const [name, type] of await vscode.workspace.fs.readDirectory(uri)) {
    if (type & vscode.FileType.SymbolicLink) throw new Error('Link simbólico em artefato.');
    const child = await readEntry(vscode.Uri.joinPath(uri, name));
    for (const [path, bytes] of child ?? []) files.set(path ? `${name}/${path}` : name, bytes);
  }
  return files;
}
async function deleteEntry(uri: vscode.Uri): Promise<void> {
  try { await vscode.workspace.fs.delete(uri, { recursive: true }); }
  catch (error) { if (!(error instanceof vscode.FileSystemError && error.code === 'FileNotFound')) throw error; }
}
async function writeEntry(uri: vscode.Uri, files: Files | undefined): Promise<void> {
  if (!files) { await deleteEntry(uri); return; }
  if (files.has('')) {
    const existing = await readEntry(uri);
    if (existing && !existing.has('')) await deleteEntry(uri);
    await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(uri, '..'));
    await vscode.workspace.fs.writeFile(uri, files.get('')!);
    return;
  }
  await deleteEntry(uri);
  await vscode.workspace.fs.createDirectory(uri);
  for (const [path, content] of files) {
    const file = vscode.Uri.joinPath(uri, ...path.split('/'));
    await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(file, '..'));
    await vscode.workspace.fs.writeFile(file, content);
  }
}
function safePath(path: string): string[] {
  const parts = path.split('/');
  if (!/^\.(kiro|agents|copilot)\/(skills|agents|steering|settings)\//.test(path)) throw new Error('Destino gerenciado inválido.');
  if (parts.some(p => !p || p === '.' || p === '..' || /[\\\\:\x00-\x1f]/.test(p))) throw new Error('Caminho gerenciado inválido.');
  return parts;
}
async function destinationUri(base: vscode.Uri, path: string): Promise<vscode.Uri> {
  const parts = safePath(path);
  let parent = base;
  for (const part of parts.slice(0, -1)) {
    parent = vscode.Uri.joinPath(parent, part);
    try {
      const stat = await vscode.workspace.fs.stat(parent);
      if (stat.type !== vscode.FileType.Directory) throw new Error('Destino contém link ou não é diretório.');
    } catch (error) {
      if (!(error instanceof vscode.FileSystemError && error.code === 'FileNotFound')) throw error;
    }
  }
  return vscode.Uri.joinPath(base, ...parts);
}
function mcpKey(path: string): { file: string; name: string } | undefined {
  const match = /^(.+\/settings\/mcp\.json)#([^#]+)$/.exec(path);
  if (!match) return undefined;
  if (match[1] !== '.kiro/settings/mcp.json') throw new Error('Destino MCP inválido.');
  validateServerName(match[2]);
  return { file: match[1], name: match[2] };
}
export async function readManagedEntry(base: vscode.Uri, path: string): Promise<Files | undefined> {
  const key = mcpKey(path);
  if (!key) return readEntry(await destinationUri(base, path));
  const raw = await readEntry(await destinationUri(base, key.file));
  const servers = serverMap(parseMcp(raw?.get('')));
  return Object.hasOwn(servers, key.name) ? new Map([['', serverBytes(servers[key.name])]]) : undefined;
}
export async function readState(uri: vscode.Uri): Promise<ManagedState | undefined> {
  const raw = await readEntry(uri);
  if (!raw) return undefined;
  const state = JSON.parse(new TextDecoder().decode(raw.get('')));
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('Registro Dex inválido.');
  for (const [path, entry] of Object.entries(state)) {
    safePath(mcpKey(path)?.file ?? path);
    const item = entry as ManagedEntry;
    if (!item || typeof item.owner !== 'string' || !/^[a-f0-9]{64}$/.test(item.hash)) throw new Error('Registro Dex inválido.');
  }
  return state;
}
export async function applyManaged(base: vscode.Uri, stateUri: vscode.Uri, previous: ManagedState, desired: Map<string, DesiredEntry>): Promise<number> {
  const next: ManagedState = Object.create(null);
  const changes: { uri: vscode.Uri; before: Files | undefined; after: Files | undefined }[] = [];
  const mcpGroups = new Map<string, string[]>();
  for (const path of new Set([...Object.keys(previous), ...desired.keys()])) {
    const key = mcpKey(path);
    if (key) {
      const paths = mcpGroups.get(key.file) ?? [];
      paths.push(path);
      mcpGroups.set(key.file, paths);
      continue;
    }
    const uri = await destinationUri(base, path);
    const before = await readEntry(uri);
    const entry = desired.get(path);
    assertUnchanged(path, Object.hasOwn(previous, path) ? previous[path] : undefined, before);
    if (entry) next[path] = { owner: entry.owner, hash: fingerprint(entry.files) };
    if (before && entry && fingerprint(before) === next[path].hash || !before && !entry) continue;
    changes.push({ uri, before, after: entry?.files });
  }
  for (const [file, paths] of mcpGroups) {
    const uri = await destinationUri(base, file);
    const before = await readEntry(uri);
    if (before && !before.has('')) throw new Error('Destino MCP não é arquivo.');
    const root = parseMcp(before?.get(''));
    const servers = Object.assign(Object.create(null), serverMap(root));
    let changed = false;
    for (const path of paths) {
      const { name } = mcpKey(path)!;
      const current = Object.hasOwn(servers, name) ? servers[name] : undefined;
      const bytes = current === undefined ? undefined : new Map([['', serverBytes(current)]]);
      assertUnchanged(path, Object.hasOwn(previous, path) ? previous[path] : undefined, bytes);
      const entry = desired.get(path);
      if (entry) {
        const hash = fingerprint(entry.files);
        next[path] = { owner: entry.owner, hash };
        if (!bytes || fingerprint(bytes) !== hash) {
          servers[name] = installServer(entry.files.get('')!, current);
          changed = true;
        }
      } else if (current !== undefined) {
        delete servers[name];
        changed = true;
      }
    }
    if (changed) changes.push({ uri, before, after: new Map([['', new TextEncoder().encode(JSON.stringify({ ...root, mcpServers: servers }, null, 2) + '\n')]]) });
  }
  const priorState = await readEntry(stateUri);
  changes.push({ uri: stateUri, before: priorState, after: new Map([['', new TextEncoder().encode(JSON.stringify(next, null, 2))]]) });
  const applied: typeof changes = [];
  try {
    for (const change of changes) {
      applied.push(change);
      await writeEntry(change.uri, change.after);
    }
  } catch (error) {
    const rollbackErrors: unknown[] = [];
    for (const change of applied.reverse()) {
      try { await writeEntry(change.uri, change.before); } catch (e) { rollbackErrors.push(e); }
    }
    if (rollbackErrors.length) throw new Error('Falha na composição e na restauração de um ou mais artefatos. Verifique os arquivos locais.');
    throw error;
  }
  return Object.keys(previous).filter(path => !desired.has(path)).length;
}
