import assert from 'node:assert/strict';
import test from 'node:test';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { fake, folder, loadWithVscode, resetVscode, state, Uri } from './support/vscode';

const extension = loadWithVscode(() => require('../extension') as typeof import('../extension'));
const questionnaire = loadWithVscode(() => require('../spec-questionnaire-command') as typeof import('../spec-questionnaire-command'));
const sourceStorage = loadWithVscode(() => require('../source-storage') as typeof import('../source-storage'));
const { WorkspaceConfigManager } = loadWithVscode(() => require('../workspace-config') as typeof import('../workspace-config'));
const { SourcesTreeProvider, isSourceNode } = loadWithVscode(() => require('../sources-tree') as typeof import('../sources-tree'));
const { SourceService } = loadWithVscode(() => require('../source-service') as typeof import('../source-service'));
const { parseSpecQuestionnaire } = require('../spec-questionnaire') as typeof import('../spec-questionnaire');

const team = { id: 'team', provider: 'github' as const, repository: 'https://github.com/example/team', ref: 'main', path: 'skills', enabled: true };
const dex = { ...team, id: 'dex-ai', repository: 'https://github.com/example/dex' };
const markdown = (name: string) => `---\nname: ${name}\ndescription: Skill ${name}\n---\n# ${name}\n`;
const bytes = (value: string) => new TextEncoder().encode(value);
let root: string;
let workspace: ReturnType<typeof folder>;
let remoteCommit = 'a'.repeat(40);
let remoteFailure = false;
function remoteResponse(input: string | URL | Request): Response {
  const url = String(input);
  if (url.endsWith('default-sources.json')) {
    return Response.json({ version: 1, sources: [dex, team].map(s => ({ ...s, label: s.id, description: s.id })) });
  }
  if (remoteFailure) return new Response('denied', { status: 403 });
  if (url.includes('/commits/')) return Response.json({ sha: remoteCommit });
  const content: Record<string, string> = {
    'skills/one/SKILL.md': markdown('one'),
    'skills/one/helper.txt': 'example',
    'agents/agent.json': '{}',
    'agents/agent.md': '# Agent',
    'steering/instructions.md': '# Instructions',
    'mcp/servers.json': JSON.stringify({ mcpServers: { team: { command: 'server' } } }),
    'plugin/plugin.json': JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.1.0/plugin.schema.json', name: 'fixture', version: '1.0.0', description: 'Fixture' }),
    'plugin/skills/plugin-skill/SKILL.md': markdown('plugin-skill'),
  };
  if (url.includes('/git/trees/')) return Response.json({ tree: Object.keys(content).map(path => ({ path, type: 'blob' })) });
  const key = Object.keys(content).find(key => url.endsWith('/' + key));
  return key ? new Response(content[key]) : new Response('unknown', { status: 404 });
}
async function file(name: string, value: string) {
  const target = path.join(workspace.uri.fsPath, name);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, value);
  return Uri.file(target);
}
async function read(name: string) { return fs.readFile(path.join(workspace.uri.fsPath, name), 'utf8'); }
async function config() { return JSON.parse(await read('.dex/sync.json')); }
async function eventually(predicate: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 150; i++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('efeito esperado não ocorreu');
}
test.beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'dex-extension-test-'));
  workspace = folder(path.join(root, 'workspace'));
  await fs.mkdir(workspace.uri.fsPath);
  resetVscode(workspace);
  remoteFailure = false;
  remoteCommit = 'a'.repeat(40);
});
test.afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

test('ativação, configuração guiada, sincronização manual, atualização, remoção e mensagens de erro', async t => {
  t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => remoteResponse(url));
  const subscriptions: { dispose(): void }[] = [];
  const stateMap = new Map<string, boolean>();
  const context = {
    subscriptions,
    globalStorageUri: Uri.file(path.join(root, 'global')),
    globalState: { get: (key: string) => stateMap.get(key), update: async (key: string, value: boolean) => { stateMap.set(key, value); } },
  };
  extension.activate(context as never);
  try {
    await eventually(() => state.watchers.length === 2 && state.output.some(v => v.includes('Catálogo de fontes conhecidas atualizado')));
    await eventually(() => state.output.some(v => v.includes('Todas as fontes')));
    assert.equal(state.commands.size, 12);
    assert.ok(state.statusItems[0].text);
    const run = async (name: string, ...args: unknown[]) => fake.commands.executeCommand(name, ...args);
    const tree = state.trees[0] as InstanceType<typeof SourcesTreeProvider>;
    const treeFolders = await tree.getChildren();
    assert.equal(treeFolders.length, 2);
    const nodeFolder = treeFolders[1];
    assert.equal(tree.getTreeItem(nodeFolder).label, workspace.name);
    assert.deepEqual(await tree.getChildren(nodeFolder), []);
    assert.equal(await run('dex.syncSources'), false); // cancel scope
    state.pick.push(0, 0);
    await run('dex.addSource');
    assert.match(await read('.kiro/skills/one/SKILL.md'), /description: Skill one/);
    assert.equal((await config()).sources[0].id, 'dex-ai');
    const configPath = path.join(workspace.uri.fsPath, '.dex/sync.json');
    const previousReads = state.reads.filter(value => value === configPath).length;
    state.watchers[1].created.fire();
    await eventually(() => state.reads.filter(value => value === configPath).length > previousReads);
    const dexNode = (await tree.getChildren(nodeFolder))[0];
    assert.ok(isSourceNode(dexNode));
    assert.ok(!isSourceNode(undefined));
    assert.equal(tree.getTreeItem(dexNode).contextValue, 'dexSourceEnabled');
    assert.deepEqual(await tree.getChildren(dexNode), []);
    state.pick.push(0, 0);
    await run('dex.addSource');
    assert.equal((await config()).sources.length, 1);
    assert.ok(state.messages.some(m => m.text.includes('já está configurada')));
    await run('dex.openSourceRepository', dexNode);
    assert.equal(state.opened.at(-1), dex.repository);
    state.pick.push(0);
    await run('dex.openSyncConfig');
    assert.equal((state.opened.at(-1) as Uri).fsPath, path.join(workspace.uri.fsPath, '.dex/sync.json'));
    await run('dex.syncSource', undefined);
    await run('dex.syncSource', dexNode);
    state.pick.push(0);
    assert.equal(await run('dex.syncSources'), true);
    // Update check persists ignore state and does not re-prompt for the same revision.
    remoteCommit = 'b'.repeat(40);
    state.confirmations.push('Ignorar essa versão');
    await run('dex.checkSkillsUpdates');
    assert.equal(stateMap.size, 1);
    const updates = state.messages.filter(m => m.text.includes('Atualização disponível')).length;
    await run('dex.checkSkillsUpdates');
    assert.equal(state.messages.filter(m => m.text.includes('Atualização disponível')).length, updates);
    remoteCommit = 'c'.repeat(40);
    state.confirmations.push('Atualizar');
    await run('dex.checkSkillsUpdates');
    assert.ok(state.messages.some(m => m.text.includes('foi sincronizada')));
    remoteFailure = true;
    await run('dex.checkSkillsUpdates');
    assert.ok(state.messages.some(m => m.text.includes('Verificação incompleta')));
    await run('dex.syncSource', dexNode);
    assert.ok(state.messages.some(m => m.text.includes('Não foi possível sincronizar')));
    assert.match(String(tree.getTreeItem((await tree.getChildren(nodeFolder))[0]).description), /falha na sincronização/);
    state.pick.push(0);
    assert.equal(await run('dex.syncSources'), false);
    remoteFailure = false;
    state.cancelNext = true;
    await run('dex.syncSource', dexNode); // cancellation emits no additional error
    const errors = state.messages.filter(m => m.kind === 'error').length;
    await run('dex.syncSource', dexNode);
    assert.equal(state.messages.filter(m => m.kind === 'error').length, errors);
    // Losing a trusted workspace does not write configuration.
    fake.workspace.isTrusted = false;
    await run('dex.disableSource', dexNode);
    assert.ok(state.messages.some(m => m.text.includes('workspace precisa ser confiável')));
    fake.workspace.isTrusted = true;
    await run('dex.disableSource', dexNode);
    state.watchers[1].changed.fire();
    await eventually(async () => { try { await read('.kiro/skills/one/SKILL.md'); return false; } catch { return true; } });
    const inactive = (await tree.getChildren(nodeFolder))[0];
    assert.equal(tree.getTreeItem(inactive).contextValue, 'dexSourceDisabled');
    await run('dex.enableSource', inactive);
    assert.match(await read('.kiro/skills/one/SKILL.md'), /Skill one/);
    // Remove only after confirmation and optionally remove cache.
    await run('dex.removeSource', dexNode);
    assert.equal((await config()).sources.length, 1);
    state.confirmations.push('Remover fonte', 'Apagar cache');
    await run('dex.removeSource', dexNode);
    assert.equal((await config()).sources.length, 0);
    await assert.rejects(read('.kiro/skills/one/SKILL.md'));
    // Known source and manual custom source follow real config parsing / installation.
    state.pick.push(0, 1);
    await run('dex.addSource');
    assert.equal((await config()).sources[0].id, 'team');
    state.confirmations.push('Remover fonte', 'Preservar cache');
    await run('dex.removeSource', (await tree.getChildren(nodeFolder))[0]);
    state.pick.push(0, 2, 'API pública do GitHub', 'Catálogos manuais', 0);
    state.input.push('manual', 'https://github.com/example/manual', 'main', 'skills', 'agents', 'steering', 'mcp');
    await run('dex.addSource');
    const manual = (await config()).sources[0];
    assert.equal(manual.provider, 'github');
    assert.equal(manual.instructionsPath, 'steering');
    assert.equal(await read('.kiro/agents/agent.json'), '{}');
    assert.equal(await read('.kiro/steering/instructions.md'), '# Instructions');
    assert.equal(JSON.parse(await read('.kiro/settings/mcp.json')).mcpServers.team.command, 'server');
    // Invalid URL and cancelled inputs leave existing configuration untouched.
    state.pick.push(0, 2);
    state.input.push('invalid', 'not-a-url');
    await run('dex.addSource');
    assert.ok(state.messages.some(m => m.text.includes('URL HTTPS')));
    state.pick.push(0, 2);
    state.input.push(undefined);
    await run('dex.addSource');
    assert.equal((await config()).sources.length, 1);
    state.confirmations.push('Remover fonte', 'Preservar cache');
    await run('dex.removeSource', (await tree.getChildren(nodeFolder))[0]);
    state.pick.push(0, 2, 'API pública do GitHub', 'Agent Plugin', 0);
    state.input.push('plugin', 'https://github.com/example/plugin', 'main', 'plugin');
    await run('dex.addSource');
    assert.equal((await config()).sources[0].pluginPath, 'plugin');
    assert.match(await read('.kiro/skills/plugin-skill/SKILL.md'), /plugin-skill/);
  } finally {
    for (const subscription of subscriptions) subscription.dispose();
    extension.deactivate();
  }
});

test('Tree View mostra o estado real: falha de plugin, nova tentativa e reativação', async t => {
  let badPlugin = true;
  let releaseDownload: (() => void) | undefined;
  let reachedDownload: (() => void) | undefined;
  const reached = new Promise<void>(resolve => { reachedDownload = resolve; });
  const proceed = new Promise<void>(resolve => { releaseDownload = resolve; });
  let waitOnce = true;
  t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => {
    const request = String(url);
    if (request.includes('/commits/') && waitOnce) {
      waitOnce = false; reachedDownload!(); await proceed;
    }
    if (request.endsWith('/plugin/plugin.json') && badPlugin) return Response.json({ name: 'fixture', version: '1.0.0' });
    return remoteResponse(url);
  });
  const manager = new WorkspaceConfigManager();
  const context = { globalStorageUri: Uri.file(path.join(root, 'status-storage')) } as never;
  const output = fake.window.createOutputChannel() as never;
  let service = new SourceService(context, manager, output);
  let tree = new SourcesTreeProvider(manager, service);
  const source = { ...team, path: null, pluginPath: 'plugin' };
  const folderNode = { kind: 'folder' as const, folder: workspace as never };
  const row = async () => tree.getTreeItem((await tree.getChildren(folderNode))[0]);
  const icon = async () => (await row()).iconPath as { id: string; color: { id: string } };
  const refresh = () => { tree.dispose(); service.dispose(); service = new SourceService(context, manager, output); tree = new SourcesTreeProvider(manager, service); };
  let events = 0;
  const sub = tree.onDidChangeTreeData(() => { events++; });
  try {
    await manager.write(workspace as never, { version: 1, sources: [source] });
    assert.equal((await icon()).id, 'circle-outline');
    const syncing = service.syncSource(workspace as never, source.id);
    const rejection = assert.rejects(syncing, /schema/);
    await reached;
    assert.equal((await icon()).id, 'sync~spin');
    releaseDownload!();
    await rejection;
    assert.equal((await icon()).id, 'error');
    assert.equal((await row()).contextValue, 'dexSourceEnabled');
    assert.match(String((await row()).description), /falha na sincronização/);
    assert.ok(events >= 2);
    refresh();
    assert.equal((await icon()).id, 'error');
    badPlugin = false;
    await service.syncSource(workspace as never, source.id);
    assert.equal((await icon()).id, 'pass-filled');
    assert.equal((await icon()).color.id, 'charts.green');
    refresh();
    assert.equal((await icon()).id, 'pass-filled');
    // Failed update must not show green even when usable artifacts remain.
    remoteCommit = 'b'.repeat(40);
    badPlugin = true;
    await assert.rejects(service.syncSource(workspace as never, source.id), /schema/);
    assert.match(String((await row()).description), /versão anterior instalada/);
    assert.equal((await icon()).id, 'warning');
    assert.match(await read('.kiro/skills/plugin-skill/SKILL.md'), /plugin-skill/);
    refresh();
    assert.equal((await icon()).id, 'warning');
    const results = await service.syncAll(workspace as never);
    assert.equal(results[0].status, 'error');
    assert.equal((await icon()).id, 'warning');
    badPlugin = false;
    await service.syncSource(workspace as never, source.id);
    assert.equal((await icon()).id, 'pass-filled');
    state.cancelNext = true;
    await assert.rejects(service.syncSource(workspace as never, source.id));
    assert.match(String((await row()).description), /cancelada/);
    await manager.updateSourceEnabled(workspace as never, source.id, false);
    await service.removeSourceSkills(workspace as never, [source.id]);
    assert.equal((await icon()).id, 'circle-slash');
    await manager.updateSourceEnabled(workspace as never, source.id, true);
    assert.equal((await icon()).id, 'circle-outline');
  } finally { sub.dispose(); tree.dispose(); service.dispose(); manager.dispose(); }
});

test('gerenciador e árvore tratam ausência, configuração inválida, eventos e isolamento entre workspaces', async () => {
  const global = folder(path.join(root, 'global'));
  const manager = new WorkspaceConfigManager(global as never);
  const service = new SourceService({ globalStorageUri: Uri.file(path.join(root, 'storage')) } as never, manager, fake.window.createOutputChannel() as never);
  const tree = new SourcesTreeProvider(manager, service);
  let changes = 0;
  const sub = tree.onDidChangeTreeData(() => { changes++; });
  try {
    assert.equal((await manager.read(workspace as never)).virtual, true);
    await manager.write(workspace as never, { version: 1, sources: [team] });
    assert.equal((await manager.read(workspace as never)).virtual, false);
    assert.equal(await manager.removeSource(workspace as never, 'missing'), false);
    assert.equal(await manager.updateSourceEnabled(workspace as never, 'missing', true), false);
    await manager.write(global as never, { version: 1, sources: [dex] });
    assert.equal(changes, 1);
    await manager.start();
    assert.equal(state.watchers.length, 2);
    const other = folder(path.join(root, 'other'));
    state.workspaceChanged.fire({ added: [other], removed: [workspace] });
    assert.equal(state.watchers.length, 3);
    state.watchers[2].created.fire();
    assert.equal(changes, 2);
    await file('.dex/sync.json', 'invalid json');
    await assert.rejects(manager.read(workspace as never));
    const children = await tree.getChildren();
    assert.deepEqual(await tree.getChildren(children[1]), []);
    await assert.rejects(manager.addDefaultSource(workspace as never));
    fake.workspace.isTrusted = false;
    await assert.rejects(manager.addDefaultSource(global as never), /confiável/);
    fake.workspace.workspaceFolders = [];
    assert.equal((await tree.getChildren()).length, 1);
  } finally { sub.dispose(); tree.dispose(); service.dispose(); manager.dispose(); }
});

const validQuestionnaire = {
  schemaVersion: 1, feature: 'test', title: 'Título <&> "teste"', status: 'pending',
  questions: [{ id: '1.1', section: 'Geral', text: 'Questão </script>', essential: true, suggestion: 'Sim', answer: null }],
};
test('questionário seleciona arquivo válido, escapa HTML, grava por troca atômica e informa falha', async () => {
  const output = fake.window.createOutputChannel();
  fake.workspace.workspaceFolders = [];
  assert.equal(await questionnaire.answerSpecQuestionnaire(output as never), false);
  fake.workspace.workspaceFolders = [workspace];
  assert.equal(await questionnaire.answerSpecQuestionnaire(output as never), false);
  const invalid = await file('invalid.refinement-questionnaire.json', '{');
  state.questionnaireFiles.push(invalid);
  assert.equal(await questionnaire.answerSpecQuestionnaire(output as never), false);
  const valid = await file('valid.refinement-questionnaire.json', JSON.stringify(validQuestionnaire));
  state.questionnaireFiles.push(valid);
  assert.equal(await questionnaire.answerSpecQuestionnaire(output as never), false); // cancel
  state.pick.push(0);
  assert.equal(await questionnaire.answerSpecQuestionnaire(output as never), true);
  assert.match(state.panel.webview.html, /Título &lt;&amp;&gt; &quot;teste&quot;/);
  assert.ok(!state.panel.webview.html.includes('Questão </script>'));
  assert.match(state.panel.webview.html, /default-src 'none'/);
  state.panelReceiver?.(null);
  state.panelReceiver?.({ type: 'invalid' });
  assert.equal(state.panelMessages.length, 0);
  state.panelReceiver?.({ type: 'updateAnswer', questionId: '1.1', answer: 'resposta', revision: 1 });
  await eventually(() => state.panelMessages.length === 1);
  assert.equal(state.panelMessages[0].type, 'saved');
  assert.equal(parseSpecQuestionnaire(await read('valid.refinement-questionnaire.json')).questions[0].answer, 'resposta');
  state.failRename = () => true;
  state.panelReceiver?.({ type: 'updateAnswer', questionId: '1.1', answer: 'não persistida', revision: 2 });
  await eventually(() => state.panelMessages.length === 2);
  assert.equal(state.panelMessages[1].type, 'saveError');
  assert.equal(parseSpecQuestionnaire(await read('valid.refinement-questionnaire.json')).questions[0].answer, 'resposta');
  assert.ok((await fs.readdir(workspace.uri.fsPath)).every(f => !f.includes('.tmp-')));
  fake.env.language = 'en';
  assert.match(questionnaire.renderQuestionnaireHtml(parseSpecQuestionnaire(JSON.stringify(validQuestionnaire)), 'nonce'), /lang="en"/);
  state.failPanel = true;
  state.pick.push(0);
  assert.equal(await questionnaire.answerSpecQuestionnaire(output as never), false);
  assert.ok(state.messages.some(m => m.text.includes('Could not update questionnaire')));
});

test('armazenamento restaura o cache anterior quando a troca falha e remove apenas a fonte pedida', async () => {
  const storage = new sourceStorage.SourceStorage(Uri.file(path.join(root, 'storage')) as never);
  const catalog = { resolvedCommit: 'a'.repeat(40), files: new Map([['one/SKILL.md', bytes(markdown('one'))]]) };
  assert.equal(await storage.readMetadata(workspace as never, 'team'), undefined);
  await storage.install(workspace as never, team, catalog, undefined, 1, 0);
  const old = await storage.readMetadata(workspace as never, 'team');
  state.failRename = a => path.basename(a.fsPath) === 'download';
  await assert.rejects(storage.install(workspace as never, team, { ...catalog, resolvedCommit: 'b'.repeat(40) }, undefined, 1, 0), /falha simulada/);
  assert.deepEqual(await storage.readMetadata(workspace as never, 'team'), old);
  state.failRename = undefined;
  await storage.install(workspace as never, team, { ...catalog, resolvedCommit: 'b'.repeat(40) }, undefined, 1, 0);
  assert.equal((await storage.readMetadata(workspace as never, 'team'))?.resolvedCommit, 'b'.repeat(40));
  await storage.install(workspace as never, dex, catalog, undefined, 1, 0);
  await storage.deleteSource(workspace as never, 'team');
  assert.equal(await storage.readMetadata(workspace as never, 'team'), undefined);
  assert.equal((await storage.readMetadata(workspace as never, 'dex-ai'))?.resolvedCommit, 'a'.repeat(40));
});

test('serviço rejeita conflito, mantém artefato local e não sincroniza workspace não confiável', async t => {
  t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => remoteResponse(url));
  const manager = new WorkspaceConfigManager();
  const service = new SourceService({ globalStorageUri: Uri.file(path.join(root, 'storage')) } as never, manager, fake.window.createOutputChannel() as never);
  try {
    await manager.write(workspace as never, { version: 1, sources: [team] });
    await file('.kiro/skills/one/SKILL.md', 'local');
    await assert.rejects(service.syncSource(workspace as never, 'team'), /Conflito/);
    assert.equal(await service.getSyncStatus(workspace as never, team), 'conflict');
    assert.equal(await read('.kiro/skills/one/SKILL.md'), 'local');
    await assert.rejects(service.syncSource(workspace as never, 'missing'), /não existe/);
    await fs.rm(path.join(workspace.uri.fsPath, '.kiro/skills/one'), { recursive: true });
    await service.syncSource(workspace as never, 'team');
    assert.equal((await service.checkUpdates(workspace as never)).updates.length, 0);
    assert.equal(await service.getSyncStatus(workspace as never, team), 'synced');
    assert.equal(await service.getSyncStatus(workspace as never, { ...team, ref: 'other' }), 'not-synced');
    assert.equal(await service.getSyncStatus(folder(path.join(root, 'another')) as never, team), 'not-synced');
    fake.workspace.isTrusted = false;
    await assert.rejects(service.syncSource(workspace as never, 'team'), /não confiável/);
    assert.deepEqual(await service.checkUpdates(workspace as never), { updates: [], failures: [] });
  } finally { service.dispose(); manager.dispose(); }
});

test('importação pessoal pelo comando não instala, confirma substituição e persiste entre ativações', async t => {
  const fetched: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => { fetched.push(String(url)); return remoteResponse(url); });
  const store = new Map<string, unknown>();
  const subscriptions: { dispose(): void }[] = [];
  const context = {
    subscriptions, globalStorageUri: Uri.file(path.join(root, 'global')),
    globalState: { get: (key: string) => store.get(key), update: async (key: string, value: unknown) => { store.set(key, value); } },
  };
  const run = (command: string) => fake.commands.executeCommand(command);
  const item = { ...team, id: 'personal', repository: 'https://github.com/example/personal', label: 'Pessoal' };
  const manifest = async (entries: unknown[]) => file('personal.json', JSON.stringify({ version: 1, sources: entries }));
  const activate = async () => {
    extension.activate(context as never);
    await eventually(() => state.output.some(v => v.includes('Catálogo de fontes conhecidas atualizado.')));
  };
  await activate();
  try {
    const previousFetches = fetched.length;
    await run('dex.importSources'); // cancel file dialog
    state.importFiles.push(await manifest([item]));
    await run('dex.importSources'); // cancel confirmation
    assert.equal(store.size, 0);
    state.importFiles.push(await manifest([item]));
    state.confirmations.push('Importar catálogo');
    await run('dex.importSources');
    assert.equal(store.size, 1);
    await assert.rejects(read('.dex/sync.json'));
    assert.equal(fetched.length, previousFetches);
    const old = store.get('dex.personalKnownSources');
    state.importFiles.push(await manifest([item]));
    await run('dex.importSources'); // idempotent
    state.importFiles.push(await manifest([{ ...item, ref: 'v2' }]));
    await run('dex.importSources'); // do not approve overwrite
    assert.equal(store.get('dex.personalKnownSources'), old);
    state.importFiles.push(await manifest([{ ...item, ref: 'v2' }]));
    state.confirmations.push('Importar catálogo');
    await run('dex.importSources');
    assert.notEqual(store.get('dex.personalKnownSources'), old);
    const updated = store.get('dex.personalKnownSources');
    state.importFiles.push(await manifest([{ ...item, token: 'secret' }]));
    await run('dex.importSources');
    assert.equal(store.get('dex.personalKnownSources'), updated);
    assert.ok(state.messages.some(m => m.text.includes('Importação recusada') && !m.text.includes('secret')));
    for (const subscription of subscriptions.splice(0)) subscription.dispose();
    extension.deactivate();
    state.output.length = 0;
    await activate();
    state.pick.push(0, 'Pessoal · Pessoal (personal)');
    await run('dex.addSource');
    assert.equal((await config()).sources[0].ref, 'v2');
    state.pick.push(1, 'Pessoal · Pessoal (personal)');
    await run('dex.addSource');
    const globalConfig = JSON.parse(await fs.readFile(path.join(root, 'global/global-sources/.dex/sync.json'), 'utf8'));
    assert.equal(globalConfig.sources[0].id, 'personal');
  } finally {
    for (const subscription of subscriptions) subscription.dispose();
    extension.deactivate();
  }
});
