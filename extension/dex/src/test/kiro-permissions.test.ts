import assert from 'node:assert/strict';
import test from 'node:test';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import Module from 'node:module';
import { fake, folder, loadWithVscode, resetVscode, state, Uri } from './support/vscode';

// Replace only the home directory used by the extension, never the user's real home.
let home = '';
const loader = Module as unknown as { _load: (...args: unknown[]) => unknown };
const original = loader._load;
loader._load = function (...args) {
  return args[0] === 'node:os' ? { ...os, homedir: () => home } : original.apply(this, args);
};
let extension: typeof import('../extension');
try { extension = loadWithVscode(() => require('../extension') as typeof import('../extension')); }
finally { loader._load = original; }

test('propaga permissões para novos workspaces Kiro, preserva existentes e informa falha sem tocar na home real', async t => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'dex-kiro-permissions-'));
  const workspace = folder(path.join(home, 'workspace'));
  await fs.mkdir(workspace.uri.fsPath);
  resetVscode(workspace);
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  const subscriptions: { dispose(): void }[] = [];
  extension.activate({
    subscriptions, globalStorageUri: Uri.file(path.join(home, 'global')),
    globalState: { get() {}, async update() {} },
  } as never);
  try {
    for (let i = 0; i < 100 && !state.output.some(value => value.includes('Catálogo') || value.includes('catálogo')); i++) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    const kiro = path.join(home, '.kiro');
    const settings = path.join(kiro, 'settings');
    const roots = path.join(kiro, 'workspace-roots');
    const first = path.join(roots, 'first');
    const second = path.join(roots, 'second');
    const invalid = path.join(roots, 'invalid');
    const originalPermissions = 'allow: []\n';
    await fs.mkdir(settings, { recursive: true });
    await fs.mkdir(first, { recursive: true });
    await fs.mkdir(second, { recursive: true });
    await fs.writeFile(path.join(settings, 'permissions.yaml'), originalPermissions);
    await fs.writeFile(path.join(second, 'permissions.yaml'), 'existing: true\n');
    await fs.writeFile(path.join(roots, 'ignore.txt'), 'not a workspace');
    await fake.commands.executeCommand('dex.propagateKiroPermissions');
    assert.equal(await fs.readFile(path.join(first, 'permissions.yaml'), 'utf8'), originalPermissions);
    assert.equal(await fs.readFile(path.join(second, 'permissions.yaml'), 'utf8'), 'existing: true\n');
    assert.ok(state.messages.some(message => message.kind === 'info' && /1 pasta/.test(message.text)));

    // Missing source is an actionable error; prior successful copies are untouched.
    await fs.rm(path.join(settings, 'permissions.yaml'));
    await fake.commands.executeCommand('dex.propagateKiroPermissions');
    assert.ok(state.messages.some(message => message.kind === 'error' && /propagar/.test(message.text)));
    assert.equal(await fs.readFile(path.join(first, 'permissions.yaml'), 'utf8'), originalPermissions);

    // A directory at the origin is invalid.
    await fs.mkdir(path.join(settings, 'permissions.yaml'));
    await fake.commands.executeCommand('dex.propagateKiroPermissions');
    assert.ok(state.output.some(value => /origem não é um arquivo/.test(value)));
    await fs.rm(path.join(settings, 'permissions.yaml'), { recursive: true });
    await fs.writeFile(path.join(settings, 'permissions.yaml'), originalPermissions);

    // An existing destination directory is not overwritten. No user data is used.
    await fs.mkdir(invalid);
    await fs.mkdir(path.join(invalid, 'permissions.yaml'));
    await fake.commands.executeCommand('dex.propagateKiroPermissions');
    assert.ok((await fs.stat(path.join(invalid, 'permissions.yaml'))).isDirectory());
  } finally {
    for (const subscription of subscriptions.reverse()) subscription.dispose();
    extension.deactivate();
    await fs.rm(home, { recursive: true, force: true });
  }
});
