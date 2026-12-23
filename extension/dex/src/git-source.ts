import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SourceProvider, DownloadedCatalog } from './source-provider';
import { SyncSource } from './sync-types';
import { validateRemotePath } from './github-source';

const exec = promisify(execFile);
const sha = /^[a-f0-9]{40}$/i;
export type GitRunner = (args: string[], cwd: string, signal?: AbortSignal) => Promise<Buffer>;
const runGit: GitRunner = async (args, cwd, signal) => {
  try {
    const { stdout } = await exec('git', [
      '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always',
      '-c', 'protocol.ssh.allow=always', '-c', 'core.hooksPath=/dev/null',
      ...args,
    ], { cwd, signal, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: 120_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } });
    return stdout;
  } catch (error) {
    signal?.throwIfAborted();
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('Git local não encontrado. Instale o Git e disponibilize-o no PATH do editor. Para repositórios públicos do GitHub, também é possível configurar "provider": "github".');
    }
    // Git stderr and command errors may include credentials. Never expose them.
    throw new Error('Git falhou. Verifique instalação, autenticação, acesso e referência do repositório.');
  }
};

export class GitSourceProvider implements SourceProvider {
  constructor(private readonly git: GitRunner = runGit) {}

  private async withRepository<T>(operation: (cwd: string) => Promise<T>): Promise<T> {
    const cwd = await mkdtemp(join(tmpdir(), 'dex-git-'));
    try { return await operation(cwd); }
    finally { await rm(cwd, { recursive: true, force: true }); }
  }

  private async fetchCommit(source: SyncSource, cwd: string, signal?: AbortSignal, commit?: string): Promise<string> {
    await this.git(['init', '--bare', '--quiet'], cwd, signal);
    const fetch = (ref: string) => this.git(['fetch', '--no-tags', '--depth=1', '--no-recurse-submodules', '--', source.repository, ref], cwd, signal);
    try { await fetch(commit ?? source.ref); }
    catch (error) {
      signal?.throwIfAborted();
      if (!commit || commit === source.ref) throw error;
      await fetch(source.ref); // Some servers refuse direct SHA fetch; verify below.
    }
    const resolved = (await this.git(['rev-parse', '--verify', 'FETCH_HEAD^{commit}'], cwd, signal)).toString().trim();
    if (!sha.test(resolved) || (commit && resolved !== commit)) throw new Error('Git retornou revisão inválida.');
    return resolved;
  }

  async resolveCommit(source: SyncSource, signal?: AbortSignal): Promise<string> {
    return this.withRepository(async cwd => {
      if (!sha.test(source.ref)) {
        const refs = (await this.git(['ls-remote', '--', source.repository, source.ref, `${source.ref}^{}`, `refs/heads/${source.ref}`, `refs/tags/${source.ref}`, `refs/tags/${source.ref}^{}`], cwd, signal)).toString().trim().split('\n').map(line => line.split('\t'));
        const branch = refs.find(([, ref]) => ref === 'HEAD' && source.ref === 'HEAD' || ref === source.ref && ref.startsWith('refs/heads/') || ref === `refs/heads/${source.ref}`);
        const tag = refs.find(([, ref]) => ref === `refs/tags/${source.ref}^{}` || ref === `${source.ref}^{}`) ?? refs.find(([, ref]) => ref === `refs/tags/${source.ref}` || ref === source.ref && ref.startsWith('refs/tags/'));
        if (branch && tag && branch[0] !== tag[0]) throw new Error('Referência ambígua: informe refs/heads/ ou refs/tags/.');
        const resolved = (tag ?? branch)?.[0];
        if (resolved && sha.test(resolved)) return resolved;
      }
      return this.fetchCommit(source, cwd, signal);
    });
  }

  async download(source: SyncSource, signal?: AbortSignal, onProgress?: (completed: number, total: number, path: string) => void, path = source.path, resolvedCommit?: string): Promise<DownloadedCatalog> {
    if (!path) throw new Error('Caminho de catálogo obrigatório.');
    const expected = resolvedCommit ?? await this.resolveCommit(source, signal);
    return this.withRepository(async cwd => {
      const commit = await this.fetchCommit(source, cwd, signal, expected);
      const entries = (await this.git(['ls-tree', '-r', '-z', commit, '--', ...(path === '.' ? [] : [path])], cwd, signal)).toString().split('\0').filter(Boolean);
      const files = new Map<string, Uint8Array>();
      for (const entry of entries) {
        signal?.throwIfAborted();
        const tab = entry.indexOf('\t');
        const [mode, type, object] = entry.slice(0, tab).split(' ');
        const full = entry.slice(tab + 1);
        const prefix = path === '.' ? '' : path + '/';
        if (!full.startsWith(prefix)) continue;
        const relative = full.slice(prefix.length);
        validateRemotePath(relative, source.id);
        if (type !== 'blob' || !['100644', '100755'].includes(mode) || !sha.test(object)) throw new Error('Catálogo contém entrada Git não suportada (link ou submódulo).');
        files.set(relative, await this.git(['cat-file', 'blob', object], cwd, signal));
        onProgress?.(files.size, entries.length, relative);
      }
      if (!files.size) throw new Error(`Fonte “${source.id}”: pasta “${path}” vazia ou inexistente.`);
      return { resolvedCommit: commit, files };
    });
  }
}
