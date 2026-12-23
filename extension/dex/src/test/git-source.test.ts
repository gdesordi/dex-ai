import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GitSourceProvider, GitRunner } from '../git-source';
import { parseSyncConfig } from '../sync-config';

const exec = promisify(execFile);
test('Git privado simulado: resolve branch, tag anotada e commit, baixa apenas o caminho solicitado', async () => {
  const repo = await mkdtemp(join(tmpdir(), 'dex-fixture-'));
  const git = async (...args: string[]) => (await exec('git', args, { cwd: repo })).stdout.trim();
  try {
    await git('init', '-b', 'main');
    await mkdir(join(repo, 'team/skills/example'), { recursive: true });
    await writeFile(join(repo, 'team/skills/example/SKILL.md'), 'example');
    await writeFile(join(repo, 'ignored.txt'), 'not a skill');
    await git('add', '.');
    await git('-c', 'user.name=Dex', '-c', 'user.email=dex@example.com', 'commit', '-m', 'initial');
    await git('-c', 'user.name=Dex', '-c', 'user.email=dex@example.com', 'tag', '-a', 'v1', '-m', 'version');
    const commit = await git('rev-parse', 'HEAD');
    const url = 'https://dev.azure.com/example/project/_git/toolkit';
    const runner: GitRunner = async (args, cwd, signal) => (await exec('git', args.map(a => a === url ? repo : a), { cwd, signal, encoding: 'buffer' })).stdout;
    const provider = new GitSourceProvider(runner);
    const source = parseSyncConfig(JSON.stringify({ version: 1, sources: [{ id: 'team', repository: url, ref: 'main', path: 'team/skills' }] })).sources[0];
    for (const ref of ['main', 'v1', 'refs/tags/v1', commit]) {
      const selected = { ...source, ref };
      assert.equal(await provider.resolveCommit(selected), commit);
      const result = await provider.download(selected);
      assert.equal(result.resolvedCommit, commit);
      assert.deepEqual([...result.files.keys()], ['example/SKILL.md']);
      assert.equal(Buffer.from(result.files.get('example/SKILL.md')!).toString(), 'example');
    }
    const root = await provider.download(source, undefined, undefined, '.');
    assert.deepEqual([...root.files.keys()], ['ignored.txt', 'team/skills/example/SKILL.md']);
    const plugin = await provider.download(source, undefined, undefined, 'team');
    assert.deepEqual([...plugin.files.keys()], ['skills/example/SKILL.md']);
    await assert.rejects(provider.download(source, undefined, undefined, 'missing'), /inexistente/);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(provider.download(source, controller.signal));
  } finally { await rm(repo, { recursive: true, force: true }); }
});
