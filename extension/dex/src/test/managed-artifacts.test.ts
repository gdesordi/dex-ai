import assert from 'node:assert/strict';
import test from 'node:test';
import Module from 'node:module';
import * as fs from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import type { DesiredEntry, ManagedState } from '../managed-artifacts';

class FakeFileError extends Error {
  constructor(readonly code: string) { super(code); }
}
type Uri = { path: string };
let failPath: string | undefined;
const uri = (path: string): Uri => ({ path });
const missing = (error: unknown): never => {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new FakeFileError('FileNotFound');
  throw error;
};
const fake = {
  FileType: { File: 1, Directory: 2, SymbolicLink: 64 },
  FileSystemError: FakeFileError,
  Uri: { joinPath: (base: Uri, ...parts: string[]) => uri(join(base.path, ...parts)) },
  workspace: { fs: {
    stat: async (file: Uri) => { try { const s = await fs.lstat(file.path); return { type: s.isSymbolicLink() ? 64 : s.isDirectory() ? 2 : 1 }; } catch (e) { return missing(e); } },
    readFile: (file: Uri) => fs.readFile(file.path).catch(missing),
    readDirectory: async (file: Uri) => (await fs.readdir(file.path, { withFileTypes: true })).map(e => [e.name, e.isSymbolicLink() ? 64 : e.isDirectory() ? 2 : 1]),
    createDirectory: (file: Uri) => fs.mkdir(file.path, { recursive: true }),
    delete: (file: Uri) => fs.rm(file.path, { recursive: true }).catch(missing),
    writeFile: async (file: Uri, bytes: Uint8Array) => {
      if (file.path === failPath) { failPath = undefined; throw new Error('falha simulada'); }
      await fs.writeFile(file.path, bytes);
    },
  } },
};
const loader = Module as unknown as { _load: (...args: unknown[]) => unknown };
const original = loader._load;
loader._load = function (...args) { return args[0] === 'vscode' ? fake : original.apply(this, args); };
const managed = require('../managed-artifacts') as typeof import('../managed-artifacts');
loader._load = original;
const text = (value: string) => new TextEncoder().encode(value);
const file = (owner: string, value: string): DesiredEntry => ({ owner, files: new Map([['', text(value)]]) });

test('composição preserva itens locais, rejeita conflito e restaura todos após falha', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'dex-managed-'));
  const base = uri(root) as never;
  const stateUri = uri(join(root, 'state.json')) as never;
  const steering = '.kiro/steering/team.md';
  const local = join(root, '.kiro/steering/local.md');
  const agent = '.kiro/agents/dev.json';
  try {
    await fs.mkdir(dirname(local), { recursive: true });
    await fs.writeFile(local, 'local');
    const initial = new Map([[steering, file('team', 'a')], [agent, file('team', '{}')]]);
    await managed.applyManaged(base, stateUri, {}, initial);
    const state = (await managed.readState(stateUri))!;
    const next = new Map([[steering, file('team', 'b')], [agent, file('team', '{"version":2}')]]);
    failPath = join(root, agent);
    await assert.rejects(managed.applyManaged(base, stateUri, state, next), /falha simulada/);
    assert.equal(await fs.readFile(join(root, steering), 'utf8'), 'a');
    assert.equal(await fs.readFile(join(root, agent), 'utf8'), '{}');
    assert.deepEqual(await managed.readState(stateUri), state);
    await fs.writeFile(join(root, steering), 'alterado');
    await assert.rejects(managed.applyManaged(base, stateUri, state, next), /Conflito/);
    assert.equal(await fs.readFile(local, 'utf8'), 'local');
    await assert.rejects(managed.applyManaged(base, stateUri, state, new Map([['.kiro/steering/local.md', file('team', 'overwrite')]])), /Conflito/);
    await fs.writeFile(join(root, steering), 'a');
    await managed.applyManaged(base, stateUri, state, new Map());
    await assert.rejects(fs.stat(join(root, steering)), { code: 'ENOENT' });
    assert.equal(await fs.readFile(local, 'utf8'), 'local');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('MCP preserva servidores e permissões locais, instala novo servidor desativado e remove só o gerenciado', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'dex-mcp-'));
  const base = uri(root) as never;
  const stateUri = uri(join(root, 'state.json')) as never;
  const configPath = join(root, '.kiro/settings/mcp.json');
  const key = '.kiro/settings/mcp.json#team';
  try {
    await fs.mkdir(dirname(configPath), { recursive: true });
    await fs.writeFile(configPath, JSON.stringify({ extra: true, mcpServers: { local: { command: 'local', env: { TOKEN: 'secret' } } } }));
    await managed.applyManaged(base, stateUri, {}, new Map([[key, file('team', '{"command":"example"}')]]));
    let config = JSON.parse(await fs.readFile(configPath, 'utf8'));
    assert.equal(config.extra, true);
    assert.equal(config.mcpServers.local.env.TOKEN, 'secret');
    assert.equal(config.mcpServers.team.disabled, true);
    config.mcpServers.team.disabled = false;
    config.mcpServers.team.autoApprove = ['read'];
    await fs.writeFile(configPath, JSON.stringify(config));
    let state = (await managed.readState(stateUri))!;
    await managed.applyManaged(base, stateUri, state, new Map([[key, file('team', '{"command":"updated"}')]]));
    config = JSON.parse(await fs.readFile(configPath, 'utf8'));
    assert.deepEqual(config.mcpServers.team, { command: 'updated', disabled: false, autoApprove: ['read'] });
    state = (await managed.readState(stateUri))!;
    await assert.rejects(managed.applyManaged(base, stateUri, state, new Map([['.kiro/settings/mcp.json#local', file('team', '{"command":"override"}')]])), /Conflito/);
    await managed.applyManaged(base, stateUri, state, new Map());
    config = JSON.parse(await fs.readFile(configPath, 'utf8'));
    assert.deepEqual(Object.keys(config.mcpServers), ['local']);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
