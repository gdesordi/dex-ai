import { SyncSource } from './sync-types';
import { setTimeout as sleep } from 'node:timers/promises';

export interface GitHubTreeEntry {
  path: string;
  type: string;
  mode?: string;
}

interface GitHubTreeResponse {
  tree?: GitHubTreeEntry[];
  truncated?: boolean;
}

interface GitHubCommitResponse {
  sha?: string;
}

import { DownloadedCatalog, SourceProvider } from './source-provider';
export { DownloadedCatalog } from './source-provider';

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export class GitHubSourceError extends Error {
  constructor(
    readonly code:
      | 'rate-limit'
      | 'authentication'
      | 'authorization'
      | 'repository-not-found'
      | 'ref-not-found'
      | 'path-not-found'
      | 'file-not-found'
      | 'truncated'
      | 'http'
      | 'unsafe-path',
    message: string,
    readonly retryAt?: number,
  ) {
    super(message);
    this.name = 'GitHubSourceError';
  }
}

type RateLimit = { kind: 'primary' | 'secondary'; until: number };
type Timing = { now: () => number; wait: (ms: number, signal?: AbortSignal) => Promise<void> };
const defaultTiming: Timing = {
  now: Date.now,
  wait: (ms, signal) => sleep(ms, undefined, { signal }),
};
const MAX_RETRIES = 2;
const MAX_WAIT_MS = 10_000;
const TREE_CACHE_SIZE = 8;

export class GitHubSourceProvider implements SourceProvider {
  // A single provider serves all workspaces. Keep API and raw-host cooldowns separate.
  private readonly cooldowns = new Map<string, RateLimit>();
  private readonly trees = new Map<string, GitHubTreeResponse>();
  private apiTail: Promise<void> = Promise.resolve();

  constructor(private readonly fetcher: FetchLike = fetch, private readonly timing: Timing = defaultTiming) {}

  private async request(
    url: string, source: SyncSource, operation: string, signal?: AbortSignal,
  ): Promise<Response> {
    const host = new URL(url).hostname;
    const api = host === 'api.github.com';
    const execute = async (): Promise<Response> => {
      const deadline = this.timing.now() + MAX_WAIT_MS;
      for (let attempt = 0; ; attempt++) {
        signal?.throwIfAborted();
        const cooldown = this.cooldowns.get(host);
        if (cooldown && cooldown.until > this.timing.now()) {
          const delay = cooldown.until - this.timing.now();
          if (delay > deadline - this.timing.now()) throw rateLimitError(source, operation, cooldown);
          await this.timing.wait(delay, signal);
          // A concurrent raw request may have extended the cooldown.
          const current = this.cooldowns.get(host);
          if (current && current.until > this.timing.now()) throw rateLimitError(source, operation, current);
        }
        signal?.throwIfAborted();
        let response: Response;
        try {
          response = await this.fetcher(url, {
            headers: api ? githubHeaders() : { 'User-Agent': 'dex-vscode-extension' },
            signal,
          });
        } catch {
          signal?.throwIfAborted();
          throw new GitHubSourceError('http', `${source.id}: falha de conexão com o GitHub ao ${operation}`);
        }
        const now = this.timing.now();
        const limit = await detectRateLimit(response, now, attempt);
        signal?.throwIfAborted();
        if (!limit) {
          const reset = seconds(response.headers.get('x-ratelimit-reset'));
          if (response.ok && api && response.headers.get('x-ratelimit-remaining') === '0' &&
              reset !== undefined && reset * 1000 > now) {
            this.cooldowns.set(host, { kind: 'primary', until: reset * 1000 });
          }
          return response;
        }
        const prior = this.cooldowns.get(host);
        const effective = prior && prior.until > limit.until ? prior : limit;
        this.cooldowns.set(host, effective);
        if (attempt >= MAX_RETRIES || effective.until > deadline) {
          throw rateLimitError(source, operation, effective);
        }
      }
    };
    if (!api) return execute();
    // Avoid multiplying API traffic when several workspaces sync at once.
    const result = this.apiTail.then(execute);
    this.apiTail = result.then(() => undefined, () => undefined);
    return result;
  }


  async resolveCommit(source: SyncSource, signal?: AbortSignal): Promise<string> {
    const { owner, repository } = parseRepository(source.repository);
    const response = await this.request(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/commits/${encodeURIComponent(source.ref)}`,
      source, 'resolver a referência', signal,
    );
    if (response.status === 404) {
      const repositoryResponse = await this.request(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`,
        source, 'consultar o repositório', signal,
      );
      await requireSuccessfulResponse(
        repositoryResponse,
        source,
        'consultar o repositório',
        'repository-not-found',
        `o repositório ${owner}/${repository} não foi encontrado ou não é público`,
      );
    }
    await requireSuccessfulResponse(
      response,
      source,
      'resolver a referência',
      'ref-not-found',
      `a referência “${source.ref}” não existe em ${owner}/${repository}`,
    );
    const body = (await response.json()) as GitHubCommitResponse;
    if (typeof body.sha !== 'string' || !/^[0-9a-f]{40}$/i.test(body.sha)) {
      throw new GitHubSourceError(
        'http',
        `${source.id}: o GitHub retornou um commit inválido`,
      );
    }
    return body.sha;
  }

  async download(
    source: SyncSource,
    signal?: AbortSignal,
    onProgress?: (completed: number, total: number, path: string) => void,
    path = source.path,
    resolvedCommit?: string,
  ): Promise<DownloadedCatalog> {
    if (!path) throw new Error('Caminho de catálogo obrigatório.');
    const commit = resolvedCommit ?? await this.resolveCommit(source, signal);
    const { owner, repository } = parseRepository(source.repository);
    signal?.throwIfAborted();
    const treeUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/git/trees/${commit}?recursive=1`;
    let tree = this.trees.get(treeUrl);
    if (!tree) {
      const treeResponse = await this.request(treeUrl, source, 'consultar a árvore', signal);
      await requireSuccessfulResponse(treeResponse, source, 'consultar a árvore');
      tree = (await treeResponse.json()) as GitHubTreeResponse;
      if (tree.truncated) {
        throw new GitHubSourceError(
          'truncated',
          `${source.id}: a árvore retornada pelo GitHub foi truncada`,
        );
      }
      // A commit is immutable: skills, agents, instructions and MCP reuse its tree.
      if (Array.isArray(tree.tree)) {
        this.trees.set(treeUrl, tree);
        if (this.trees.size > TREE_CACHE_SIZE) this.trees.delete(this.trees.keys().next().value!);
      }
    }

    const prefix = path === '.' ? '' : `${path}/`;
    const entries = (tree.tree ?? []).filter(
      (entry) => (entry.type === 'blob' || entry.type === 'commit') && entry.path.startsWith(prefix),
    );
    if (entries.length === 0) {
      throw new GitHubSourceError(
        'path-not-found',
        `${source.id}: a pasta “${path}” não existe ou não contém arquivos no commit ${commit.slice(0, 12)}`,
      );
    }

    const files = new Map<string, Uint8Array>();
    let nextIndex = 0;
    let completed = 0;
    let failed = false;
    const worker = async (): Promise<void> => {
      while (!failed && nextIndex < entries.length) {
        const entry = entries[nextIndex++];
        const relativePath = entry.path.slice(prefix.length);
        validateRemotePath(relativePath, source.id);
        if (entry.type !== 'blob' || (entry.mode && !['100644', '100755'].includes(entry.mode))) {
          throw new GitHubSourceError('unsafe-path', `${source.id}: entrada Git não suportada (link ou submódulo)`);
        }
        const encodedPath = entry.path.split('/').map(encodeURIComponent).join('/');
        const response = await this.request(
          `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/${commit}/${encodedPath}`,
          source, `baixar ${entry.path}`, signal,
        );
        await requireSuccessfulResponse(
          response,
          source,
          `baixar ${entry.path}`,
          'file-not-found',
          `o arquivo “${entry.path}” não foi encontrado no commit resolvido`,
        );
        files.set(relativePath, new Uint8Array(await response.arrayBuffer()));
        completed += 1;
        onProgress?.(completed, entries.length, relativePath);
      }
    };

    const workers = await Promise.allSettled(
      Array.from({ length: Math.min(3, entries.length) }, async () => {
        try { await worker(); }
        catch (error) { failed = true; throw error; }
      }),
    );
    const failure = workers.find(result => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
    return { resolvedCommit: commit, files };
  }
}

export function validateRemotePath(path: string, sourceId: string): void {
  const segments = path.split('/');
  if (
    path.startsWith('/') ||
    path.includes('\\') ||
    segments.some((segment) => !segment || segment === '.' || segment === '..' || /[:\x00-\x1f<>|?*"]/u.test(segment) || /[. ]$/.test(segment) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment))
  ) {
    throw new GitHubSourceError(
      'unsafe-path',
      `${sourceId}: caminho remoto inseguro “${path}”`,
    );
  }
}

function parseRepository(repositoryUrl: string): {
  owner: string;
  repository: string;
} {
  const segments = new URL(repositoryUrl).pathname.split('/').filter(Boolean);
  return { owner: segments[0], repository: segments[1] };
}

function githubHeaders(): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'dex-vscode-extension',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

async function requireSuccessfulResponse(
  response: Response,
  source: SyncSource,
  operation: string,
  notFoundCode: GitHubSourceError['code'] = 'http',
  notFoundMessage?: string,
): Promise<void> {
  if (response.ok) {
    return;
  }
  if (response.status === 401 || response.status === 403) {
    throw new GitHubSourceError(
      response.status === 401 ? 'authentication' : 'authorization',
      `${source.id}: GitHub recusou ${response.status === 401 ? 'a autenticação' : 'o acesso'} ao ${operation} (HTTP ${response.status}). Verifique se a fonte é pública ou use o provider Git autenticado.`,
    );
  }
  if (response.status === 404) {
    throw new GitHubSourceError(
      notFoundCode,
      `${source.id}: ${notFoundMessage ?? `recurso não encontrado ao ${operation}`}`,
    );
  }
  throw new GitHubSourceError(
    'http',
    `${source.id}: GitHub respondeu com ${response.status} ao ${operation}`,
  );
}

function seconds(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined;
  const number = Number(value);
  return Number.isSafeInteger(number) && number <= 8_640_000_000 ? number : undefined;
}

async function detectRateLimit(response: Response, now: number, attempt: number): Promise<RateLimit | undefined> {
  if (response.status !== 403 && response.status !== 429) return undefined;
  const primary = response.headers.get('x-ratelimit-remaining') === '0';
  const retryAfter = response.headers.get('retry-after');
  // GitHub reports secondary throttling as 403 or 429, often in the response body.
  // Inspect the message without ever exposing it in logs or UI.
  const message = response.status === 403 && !primary && retryAfter === null
    ? await response.text().catch(() => '') : '';
  if (!primary && response.status !== 429 && retryAfter === null &&
      !/secondary rate limit|rate limit exceeded|abuse detection/i.test(message)) return undefined;

  const hints: number[] = [];
  const delay = seconds(retryAfter);
  if (delay !== undefined) hints.push(now + delay * 1000);
  else if (retryAfter !== null) {
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) hints.push(date);
  }
  const reset = seconds(response.headers.get('x-ratelimit-reset'));
  if (primary && reset !== undefined && reset * 1000 > now) hints.push(reset * 1000);
  // Without a usable header, follow GitHub's minimum one-minute pause.
  const until = hints.length
    ? Math.max(now + 1000 * 2 ** attempt, ...hints)
    : now + 60_000 * 2 ** attempt;
  return { kind: primary ? 'primary' : 'secondary', until };
}

function rateLimitError(source: SyncSource, operation: string, limit: RateLimit): GitHubSourceError {
  const time = new Date(limit.until).toISOString();
  const kind = limit.kind === 'primary' ? 'primário' : 'secundário';
  return new GitHubSourceError(
    'rate-limit',
    `${source.id}: limite ${kind} do GitHub atingido ao ${operation}. Tente sincronizar a fonte já cadastrada após ${time} (UTC) ou configure "provider": "git" para usar o Git local sem a API pública.`,
    limit.until,
  );
}
