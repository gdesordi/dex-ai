import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import Module from 'node:module';

export class Uri {
  constructor(readonly fsPath: string) {}
  get path(): string { return this.fsPath; }
  toString(): string { return pathToFileURL(this.fsPath).toString(); }
  with(change: { path: string }): Uri { return new Uri(change.path); }
  static file(value: string): Uri { return new Uri(value); }
  static joinPath(uri: Uri, ...parts: string[]): Uri { return new Uri(path.join(uri.fsPath, ...parts)); }
  static parse(value: string): string { return value; }
}
class FileError extends Error {
  constructor(readonly code: string) { super(code); }
}
function translate(error: unknown): never {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new FileError('FileNotFound');
  throw error;
}
type Listener<T> = (value: T) => void;
class EventEmitter<T> {
  readonly listeners = new Set<Listener<T>>();
  event = (fn: Listener<T>) => {
    this.listeners.add(fn);
    return { dispose: () => this.listeners.delete(fn) };
  };
  fire(value: T) { for (const listener of this.listeners) listener(value); }
  dispose() { this.listeners.clear(); }
}
class Watcher {
  readonly created = new EventEmitter<void>();
  readonly changed = new EventEmitter<void>();
  readonly deleted = new EventEmitter<void>();
  onDidCreate = this.created.event;
  onDidChange = this.changed.event;
  onDidDelete = this.deleted.event;
  dispose() { this.created.dispose(); this.changed.dispose(); this.deleted.dispose(); }
}
export const folder = (dir: string, index = 0) => ({ uri: Uri.file(dir), name: path.basename(dir), index });
type Folder = ReturnType<typeof folder>;
type Message = { kind: string; text: string };
type Choice = string | number | undefined;
const noOp = { dispose() {} };
export const state = {
  commands: new Map<string, (...args: any[]) => any>(),
  pick: [] as Choice[],
  input: [] as (string | undefined)[],
  confirmations: [] as (string | undefined)[],
  messages: [] as Message[],
  output: [] as string[],
  reads: [] as string[],
  opened: [] as unknown[],
  watchers: [] as Watcher[],
  statusItems: [] as any[],
  trees: [] as any[],
  questionnaireFiles: [] as Uri[],
  importFiles: [] as Uri[],
  panelMessages: [] as any[],
  panelReceiver: undefined as ((message: unknown) => void) | undefined,
  panel: undefined as any,
  failRename: undefined as ((source: Uri, destination: Uri) => boolean) | undefined,
  workspaceChanged: new EventEmitter<{ added: Folder[]; removed: Folder[] }>(),
  cancelNext: false,
  failPanel: false,
};
function message(kind: string, text: string, ...args: unknown[]) {
  state.messages.push({ kind, text });
  return Promise.resolve(args.length ? state.confirmations.shift() : undefined);
}
function fileType(s: { isSymbolicLink(): boolean; isDirectory(): boolean; isFile(): boolean }) {
  if (s.isSymbolicLink()) return 64;
  return s.isDirectory() ? 2 : s.isFile() ? 1 : 0;
}
export const fake = {
  Uri,
  EventEmitter,
  RelativePattern: class { constructor(readonly base: Folder, readonly pattern: string) {} },
  FileSystemError: FileError,
  FileType: { File: 1, Directory: 2, SymbolicLink: 64 },
  TreeItem: class { constructor(readonly label: string, readonly collapsibleState: number) {} },
  TreeItemCollapsibleState: { Expanded: 2, None: 0 },
  ThemeIcon: class { constructor(readonly id: string, readonly color: unknown) {} },
  ThemeColor: class { constructor(readonly id: string) {} },
  CancellationError: class extends Error {},
  ProgressLocation: { Notification: 1 },
  ViewColumn: { Active: 1 },
  StatusBarAlignment: { Right: 1 },
  env: { appName: 'Kiro', uriScheme: 'kiro', language: 'pt-br', openExternal: async (value: unknown) => { state.opened.push(value); } },
  workspace: {
    workspaceFolders: [] as Folder[],
    isTrusted: true,
    createFileSystemWatcher: () => {
      const watcher = new Watcher();
      state.watchers.push(watcher);
      return watcher;
    },
    onDidChangeWorkspaceFolders: state.workspaceChanged.event,
    findFiles: async () => state.questionnaireFiles,
    asRelativePath: (uri: Uri) => uri.fsPath,
    openTextDocument: async (uri: Uri) => uri,
    fs: {
      stat: async (uri: Uri) => { try { return { type: fileType(await fs.lstat(uri.fsPath)) }; } catch (error) { return translate(error); } },
      readDirectory: async (uri: Uri) => { try { return (await fs.readdir(uri.fsPath, { withFileTypes: true })).map(e => [e.name, fileType(e)]); } catch (error) { return translate(error); } },
      readFile: async (uri: Uri) => { const value = await fs.readFile(uri.fsPath).catch(translate); state.reads.push(uri.fsPath); return value; },
      writeFile: async (uri: Uri, value: Uint8Array) => fs.writeFile(uri.fsPath, value).catch(translate),
      createDirectory: async (uri: Uri) => { await fs.mkdir(uri.fsPath, { recursive: true }); },
      rename: async (a: Uri, b: Uri) => {
        if (state.failRename?.(a, b)) throw new Error('falha simulada na troca de arquivo');
        await fs.rename(a.fsPath, b.fsPath).catch(translate);
      },
      delete: async (uri: Uri, options?: { recursive?: boolean }) => fs.rm(uri.fsPath, { recursive: options?.recursive ?? false }).catch(translate),
    },
  },
  window: {
    createOutputChannel: () => ({ appendLine: (value: string) => state.output.push(value), show() {}, ...noOp }),
    createTreeView: (_id: string, options: { treeDataProvider: unknown }) => { state.trees.push(options.treeDataProvider); return noOp; },
    createStatusBarItem: () => { const item = { text: '', tooltip: '', shown: false, show() { this.shown = true; }, ...noOp }; state.statusItems.push(item); return item; },
    showWarningMessage: (text: string, ...args: unknown[]) => message('warning', text, ...args),
    showInformationMessage: (text: string, ...args: unknown[]) => message('info', text, ...args),
    showErrorMessage: (text: string, ...args: unknown[]) => message('error', text, ...args),
    showOpenDialog: async () => state.importFiles.length ? state.importFiles.splice(0) : undefined,
    showQuickPick: async (choices: any[]) => { const choice = state.pick.shift(); return typeof choice === 'number' ? choices[choice] : choice === undefined ? undefined : choices.find(c => typeof c === 'string' ? c === choice : c.label === choice); },
    showWorkspaceFolderPick: async () => fake.workspace.workspaceFolders[0],
    showInputBox: async () => state.input.shift(),
    showTextDocument: async (doc: unknown) => { state.opened.push(doc); },
    withProgress: async (_options: unknown, fn: (progress: { report(): void }, token: { onCancellationRequested(cb: () => void): typeof noOp }) => Promise<unknown>) => {
      const cancel = state.cancelNext;
      state.cancelNext = false;
      return fn({ report() {} }, { onCancellationRequested(cb) { if (cancel) cb(); return noOp; } });
    },
    createWebviewPanel: () => {
      if (state.failPanel) throw new Error('painel indisponível');
      state.panel = { webview: { html: '', onDidReceiveMessage: (fn: (msg: unknown) => void) => { state.panelReceiver = fn; }, postMessage: async (msg: unknown) => { state.panelMessages.push(msg); return true; } } };
      return state.panel;
    },
  },
  commands: {
    registerCommand: (name: string, fn: (...args: any[]) => any) => { state.commands.set(name, fn); return { dispose: () => state.commands.delete(name) }; },
    executeCommand: async (name: string, ...args: unknown[]) => state.commands.get(name)?.(...args),
  },
};
export function loadWithVscode<T>(load: () => T): T {
  const loader = Module as unknown as { _load: (...args: unknown[]) => unknown };
  const original = loader._load;
  loader._load = function (...args) { return args[0] === 'vscode' ? fake : original.apply(this, args); };
  try { return load(); } finally { loader._load = original; }
}
export function resetVscode(workspace: Folder) {
  fake.workspace.workspaceFolders = [workspace];
  fake.workspace.isTrusted = true;
  fake.env.appName = 'Kiro';
  fake.env.uriScheme = 'kiro';
  fake.env.language = 'pt-br';
  state.commands.clear();
  for (const entries of [state.pick, state.input, state.confirmations, state.messages, state.output, state.reads, state.opened, state.watchers, state.statusItems, state.trees, state.questionnaireFiles, state.importFiles, state.panelMessages]) entries.length = 0;
  state.failRename = undefined;
  state.cancelNext = false;
  state.failPanel = false;
  state.panel = undefined;
  state.panelReceiver = undefined;
}
