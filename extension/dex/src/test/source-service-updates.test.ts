import assert from 'node:assert/strict';
import test from 'node:test';
import Module from 'node:module';
import { GitHubSourceProvider } from '../github-source';
import type { SourceService } from '../source-service';
import type { SyncSource } from '../sync-types';

class FileError extends Error {
  readonly code = 'FileNotFound';
}
const uri = (path: string) => ({ toString: () => path });
const fake = {
  FileSystemError: FileError,
  Uri: { joinPath: (base: ReturnType<typeof uri>, ...parts: string[]) => uri([base.toString(), ...parts].join('/')) },
  env: { appName: 'Visual Studio Code', uriScheme: 'vscode' },
  workspace: { isTrusted: true, fs: { stat: async () => { throw new FileError(); }, readFile: async () => { throw new FileError(); } } },
};
const loader = Module as unknown as { _load: (...args: unknown[]) => unknown };
const original = loader._load;
loader._load = function (...args) { return args[0] === 'vscode' ? fake : original.apply(this, args); };
const serviceModule = require('../source-service') as typeof import('../source-service');
loader._load = original;

const source: SyncSource = { id: 'team', repository: 'https://github.com/example/team', ref: 'main', path: 'skills', enabled: true };
const folder = (name: string) => ({ name, uri: uri(name), index: 0 }) as never;
function serviceFor(sources: SyncSource[], provider: GitHubSourceProvider): SourceService {
  const service = new serviceModule.SourceService(
    { globalStorageUri: uri('global') } as never,
    { read: async () => ({ config: { version: 1, sources } }) } as never,
    { appendLine: () => undefined } as never,
  );
  // Exercise real SourceService.checkUpdates with a controlled transport and no installed cache.
  Object.assign(service, { githubProvider: provider });
  return service;
}

test('verificação compartilha resolução entre catálogos e workspaces, sem perder resultados', async () => {
  let calls = 0;
  const provider = new GitHubSourceProvider(async () => {
    calls++;
    return new Response(JSON.stringify({ sha: 'a'.repeat(40) }));
  });
  const service = serviceFor([source, { ...source, id: 'stack', path: 'dotnet' }], provider);
  const cache = new Map<string, Promise<string>>();
  const first = await service.checkUpdates(folder('one'), cache);
  const second = await service.checkUpdates(folder('two'), cache);
  assert.equal(calls, 1);
  assert.equal(first.updates.length, 2);
  assert.equal(second.updates.length, 2);
  assert.deepEqual(first.failures, []);
});

test('verificação com rate limit não declara fontes atualizadas; nova verificação pode recuperar', async () => {
  let clock = Date.UTC(2026, 11, 23, 12);
  let calls = 0;
  const provider = new GitHubSourceProvider(async () => {
    calls++;
    return calls === 1
      ? new Response('', { status: 429, headers: { 'retry-after': '60' } })
      : new Response(JSON.stringify({ sha: 'b'.repeat(40) }));
  }, { now: () => clock, wait: async ms => { clock += ms; } });
  const service = serviceFor([source], provider);
  const first = await service.checkUpdates(folder('one'));
  assert.deepEqual(first.updates, []);
  assert.equal(first.failures.length, 1);
  assert.match(first.failures[0], /limite secundário.*Tente sincronizar/);
  clock += 60_000;
  const recovered = await service.checkUpdates(folder('one'));
  assert.equal(recovered.updates[0].commit, 'b'.repeat(40));
  assert.deepEqual(recovered.failures, []);
  assert.equal(calls, 2);
});
