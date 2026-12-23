import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FetchLike,
  GitHubSourceError,
  GitHubSourceProvider,
  validateRemotePath,
} from '../github-source';
import { SyncSource } from '../sync-types';

const source: SyncSource = {
  id: 'example',
  repository: 'https://github.com/example/skills',
  ref: 'main',
  path: 'skills',
  enabled: true,
};

test('resolve commit, filtra a pasta e baixa arquivos pelo commit', async () => {
  const calls: string[] = [];
  const fetcher: FetchLike = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('/commits/')) {
      return jsonResponse({ sha: 'a'.repeat(40) });
    }
    if (url.includes('/git/trees/')) {
      return jsonResponse({
        tree: [
          { path: 'skills/alpha/SKILL.md', type: 'blob' },
          { path: 'outside.txt', type: 'blob' },
        ],
      });
    }
    return new Response('---\nname: alpha\ndescription: Alpha\n---\n');
  };

  const result = await new GitHubSourceProvider(fetcher).download(source);
  assert.equal(result.resolvedCommit, 'a'.repeat(40));
  assert.deepEqual([...result.files.keys()], ['alpha/SKILL.md']);
  assert.equal(calls.length, 3);
  assert.match(calls[2], new RegExp(`/[a]{40}/skills/alpha/SKILL.md$`));
});

test('baixa agentes em outro caminho usando o mesmo commit resolvido', async () => {
  const calls: string[] = [];
  const fetcher: FetchLike = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('/git/trees/')) {
      return jsonResponse({ tree: [{ path: 'agents/reviewer.md', type: 'blob' }] });
    }
    return new Response('# Revisor');
  };

  const result = await new GitHubSourceProvider(fetcher).download(
    source,
    undefined,
    undefined,
    'agents',
    'd'.repeat(40),
  );
  assert.equal(result.resolvedCommit, 'd'.repeat(40));
  assert.deepEqual([...result.files.keys()], ['reviewer.md']);
  assert.equal(calls.some((url) => url.includes('/commits/')), false);
});

test('distingue rate limit e árvore truncada', async () => {
  const rateLimited = new GitHubSourceProvider(async () =>
    new Response('', {
      status: 403,
      headers: { 'x-ratelimit-remaining': '0' },
    }),
  );
  await assert.rejects(
    () => rateLimited.resolveCommit(source),
    (error: unknown) =>
      error instanceof GitHubSourceError && error.code === 'rate-limit',
  );

  const truncated = new GitHubSourceProvider(async (input) => {
    const url = String(input);
    if (url.includes('/commits/')) {
      return jsonResponse({ sha: 'b'.repeat(40) });
    }
    if (url.includes('/git/trees/')) {
      return jsonResponse({ truncated: true, tree: [] });
    }
    return jsonResponse({ id: 1 });
  });
  await assert.rejects(
    () => truncated.download(source),
    (error: unknown) =>
      error instanceof GitHubSourceError && error.code === 'truncated',
  );
});

test('distingue repositório, referência e pasta não encontrados', async () => {
  const missingRepository = new GitHubSourceProvider(async () =>
    new Response('', { status: 404 }),
  );
  await assert.rejects(
    () => missingRepository.resolveCommit(source),
    (error: unknown) =>
      error instanceof GitHubSourceError &&
      error.code === 'repository-not-found' &&
      /repositório example\/skills/.test(error.message),
  );

  const missingRef = new GitHubSourceProvider(async (input) =>
    String(input).includes('/commits/')
      ? new Response('', { status: 404 })
      : jsonResponse({ id: 1 }),
  );
  await assert.rejects(
    () => missingRef.resolveCommit(source),
    (error: unknown) =>
      error instanceof GitHubSourceError && error.code === 'ref-not-found',
  );

  const missingPath = new GitHubSourceProvider(async (input) => {
    const url = String(input);
    if (url.includes('/commits/')) return jsonResponse({ sha: 'c'.repeat(40) });
    if (url.includes('/git/trees/')) return jsonResponse({ tree: [] });
    return jsonResponse({ id: 1 });
  });
  await assert.rejects(
    () => missingPath.download(source),
    (error: unknown) =>
      error instanceof GitHubSourceError && error.code === 'path-not-found',
  );
});

test('rejeita caminhos remotos inseguros', () => {
  for (const path of ['../secret', 'a/../secret', '/absolute', 'a\\b', 'a//b']) {
    assert.throws(
      () => validateRemotePath(path, 'example'),
      (error: unknown) =>
        error instanceof GitHubSourceError && error.code === 'unsafe-path',
    );
  }
});

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    headers: { 'content-type': 'application/json' },
  });
}

test('baixa plugin raiz e rejeita links e submódulos do GitHub', async () => {
  const provider = (type: string, mode: string) => new GitHubSourceProvider(async input =>
    String(input).includes('/git/trees/') ? jsonResponse({ tree: [{ path: 'plugin.json', type, mode }] }) : new Response('{}'));
  const result = await provider('blob', '100644').download(source, undefined, undefined, '.', 'a'.repeat(40));
  assert.deepEqual([...result.files.keys()], ['plugin.json']);
  for (const [type, mode] of [['blob', '120000'], ['commit', '160000']]) {
    await assert.rejects(provider(type, mode).download(source, undefined, undefined, '.', 'a'.repeat(40)), /entrada Git não suportada/);
  }
});

function fakeTiming() {
  let clock = Date.UTC(2026, 11, 23, 12);
  const waits: number[] = [];
  return {
    waits,
    now: () => clock,
    advance: (ms: number) => { clock += ms; },
    wait: async (ms: number, signal?: AbortSignal) => {
      signal?.throwIfAborted();
      waits.push(ms);
      clock += ms;
    },
  };
}

test('limite primário 403/429 aguarda reset, não consulta outras fontes e permite retomar', async () => {
  for (const status of [403, 429]) {
    const timing = fakeTiming();
    const reset = timing.now() + 60 * 60_000;
    let calls = 0;
    const provider = new GitHubSourceProvider(async () => {
      calls++;
      if (calls === 1) return new Response('não exibir credencial fictícia', {
        status, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset / 1000) },
      });
      return jsonResponse({ sha: 'e'.repeat(40) });
    }, timing);
    for (const item of [source, { ...source, id: 'other' }]) {
      await assert.rejects(provider.resolveCommit(item), (error: unknown) =>
        error instanceof GitHubSourceError && error.code === 'rate-limit' &&
        error.retryAt === reset && /primário.*provider.*git/.test(error.message) &&
        !error.message.includes('credencial fictícia'));
    }
    assert.equal(calls, 1);
    assert.deepEqual(timing.waits, []);
    timing.advance(60 * 60_000);
    assert.equal(await provider.resolveCommit(source), 'e'.repeat(40));
    assert.equal(calls, 2);
  }
});

test('429 e 403 secundários respeitam Retry-After e recuperam sem nova configuração', async () => {
  for (const status of [403, 429]) {
    const timing = fakeTiming();
    let calls = 0;
    const provider = new GitHubSourceProvider(async () => {
      if (++calls === 1) return new Response('secondary rate limit', {
        status, headers: { 'retry-after': '2', 'x-ratelimit-remaining': '5' },
      });
      return jsonResponse({ sha: 'a'.repeat(40) });
    }, timing);
    assert.equal(await provider.resolveCommit(source), 'a'.repeat(40));
    assert.deepEqual(timing.waits, [2000]);
    assert.equal(calls, 2);
  }
});

test('403 secundário sem cabeçalho espera pelo menos um minuto sem bloquear sincronização', async () => {
  const timing = fakeTiming();
  let calls = 0;
  const provider = new GitHubSourceProvider(async () => {
    calls++;
    return new Response(JSON.stringify({ message: 'You have exceeded a secondary rate limit.' }), { status: 403 });
  }, timing);
  const start = timing.now();
  await assert.rejects(provider.resolveCommit(source), (error: unknown) =>
    error instanceof GitHubSourceError && error.code === 'rate-limit' && error.retryAt === start + 60_000 &&
    /secundário/.test(error.message));
  assert.equal(calls, 1);
  assert.deepEqual(timing.waits, []);
});

test('limite de duas retentativas com backoff e cooldown após falhas repetidas', async () => {
  const timing = fakeTiming();
  let calls = 0;
  const provider = new GitHubSourceProvider(async () => {
    calls++;
    return new Response('', { status: 429, headers: { 'retry-after': '1' } });
  }, timing);
  await assert.rejects(provider.resolveCommit(source), (error: unknown) =>
    error instanceof GitHubSourceError && error.code === 'rate-limit');
  assert.equal(calls, 3);
  assert.deepEqual(timing.waits, [1000, 2000]);
});

test('autenticação e autorização comuns não são confundidas com limite e não vazam corpo', async () => {
  for (const [status, code] of [[401, 'authentication'], [403, 'authorization'], [500, 'http']] as const) {
    let calls = 0;
    const provider = new GitHubSourceProvider(async () => {
      calls++;
      return new Response('segredo do corpo', { status, statusText: 'segredo do status' });
    }, fakeTiming());
    await assert.rejects(provider.resolveCommit(source), (error: unknown) =>
      error instanceof GitHubSourceError && error.code === code && !error.message.includes('segredo'));
    assert.equal(calls, 1);
  }
});

test('cancelamento durante espera interrompe retries', async () => {
  const controller = new AbortController();
  let calls = 0;
  const timing = fakeTiming();
  const provider = new GitHubSourceProvider(async () => {
    calls++;
    return new Response('', { status: 429, headers: { 'retry-after': '1' } });
  }, { now: timing.now, wait: async (_ms, signal) => {
    controller.abort();
    signal?.throwIfAborted();
  } });
  await assert.rejects(provider.resolveCommit(source, controller.signal), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('reutiliza árvore imutável por repositório e commit entre pastas', async () => {
  const calls: string[] = [];
  const provider = new GitHubSourceProvider(async input => {
    const url = String(input);
    calls.push(url);
    return url.includes('/git/trees/') ? jsonResponse({ tree: [
      { path: 'skills/alpha/SKILL.md', type: 'blob' },
      { path: 'agents/reviewer.md', type: 'blob' },
    ] }) : new Response('texto');
  });
  for (const path of ['skills', 'agents']) {
    await provider.download(source, undefined, undefined, path, 'a'.repeat(40));
  }
  assert.equal(calls.filter(url => url.includes('/git/trees/')).length, 1);
  await provider.download(source, undefined, undefined, 'skills', 'b'.repeat(40));
  assert.equal(calls.filter(url => url.includes('/git/trees/')).length, 2);
});

test('cooldown no host raw não impede consulta à API', async () => {
  const timing = fakeTiming();
  const provider = new GitHubSourceProvider(async input => {
    const url = String(input);
    if (url.includes('/git/trees/')) return jsonResponse({ tree: [{ path: 'skills/alpha/SKILL.md', type: 'blob' }] });
    if (url.includes('/commits/')) return jsonResponse({ sha: 'a'.repeat(40) });
    return new Response('', { status: 429, headers: { 'retry-after': '120' } });
  }, timing);
  await assert.rejects(provider.download(source), (error: unknown) =>
    error instanceof GitHubSourceError && error.code === 'rate-limit');
  assert.equal(await provider.resolveCommit(source), 'a'.repeat(40));
});

test('não envia nova consulta após uma resposta bem-sucedida consumir a última requisição', async () => {
  const timing = fakeTiming();
  let calls = 0;
  const reset = timing.now() + 3_600_000;
  const provider = new GitHubSourceProvider(async () => {
    calls++;
    return new Response(JSON.stringify({ sha: 'a'.repeat(40) }), {
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset / 1000) },
    });
  }, timing);
  assert.equal(await provider.resolveCommit(source), 'a'.repeat(40));
  await assert.rejects(provider.resolveCommit({ ...source, id: 'other' }), (error: unknown) =>
    error instanceof GitHubSourceError && error.code === 'rate-limit' && error.retryAt === reset);
  assert.equal(calls, 1);
});

test('serializa chamadas da API em sincronizações concorrentes', async () => {
  let active = 0;
  let peak = 0;
  const provider = new GitHubSourceProvider(async () => {
    active++;
    peak = Math.max(peak, active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return jsonResponse({ sha: 'a'.repeat(40) });
  });
  await Promise.all([provider.resolveCommit(source), provider.resolveCommit({ ...source, id: 'other' })]);
  assert.equal(peak, 1);
});

test('quando os dois cabeçalhos estão presentes aguarda o maior prazo', async () => {
  const timing = fakeTiming();
  let calls = 0;
  const reset = timing.now() + 60_000;
  const provider = new GitHubSourceProvider(async () => {
    calls++;
    return new Response('', { status: 429, headers: {
      'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset / 1000), 'retry-after': '1',
    } });
  }, timing);
  await assert.rejects(provider.resolveCommit(source), (error: unknown) =>
    error instanceof GitHubSourceError && error.retryAt === reset);
  assert.equal(calls, 1);
});
