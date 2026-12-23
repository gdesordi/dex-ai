import {
  SyncConfig,
  SyncSource,
  syncConfigVersion,
} from './sync-types';
import { defaultDexSource, gctSkillsSource } from './default-sources';

const sourceIdPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const invalidGitRefPattern = /[\u0000-\u0020~^:?*[\\]/;

export class SyncConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SyncConfigError';
  }
}

export function parseSyncConfig(contents: string): SyncConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new SyncConfigError(`JSON inválido: ${detail}`);
  }

  const root = requireObject(parsed, 'a configuração');
  if (root.version !== syncConfigVersion) {
    throw new SyncConfigError(
      `campo “version” inválido; a única versão aceita é ${syncConfigVersion}`,
    );
  }
  if (!Array.isArray(root.sources)) {
    throw new SyncConfigError('campo “sources” deve ser uma lista');
  }

  const seenIds = new Set<string>();
  const sources = root.sources.map((entry, index) => {
    const source = parseSource(entry, index);
    if (seenIds.has(source.id)) {
      throw new SyncConfigError(
        `fonte ${index + 1}, campo “id”: valor duplicado “${source.id}”`,
      );
    }
    seenIds.add(source.id);
    return source;
  });

  return { ...root, version: syncConfigVersion, sources } as SyncConfig;
}

export function serializeSyncConfig(config: SyncConfig): string {
  return `${JSON.stringify(config, undefined, 2)}\n`;
}

export function setSourceEnabled(
  config: SyncConfig,
  sourceId: string,
  enabled: boolean,
): SyncConfig | undefined {
  const index = config.sources.findIndex((source) => source.id === sourceId);
  if (index < 0) return undefined;

  return {
    ...config,
    sources: config.sources.map((source, sourceIndex) =>
      sourceIndex === index ? { ...source, enabled } : source,
    ),
  };
}

export type AddDefaultSourceResult =
  | { status: 'added'; config: SyncConfig }
  | { status: 'already-configured'; sourceId: string }
  | { status: 'id-conflict'; sourceId: string }
  | { status: 'catalog-already-configured'; sourceId: string };

export function addDefaultSource(
  config: SyncConfig,
  defaultSource: SyncSource = defaultDexSource,
): AddDefaultSourceResult {
  const sameId = config.sources.find((source) => source.id === defaultSource.id);
  if (sameId) {
    return sourceMatchesDefaultCatalog(sameId, defaultSource) &&
      sameId.enabled === defaultSource.enabled
      ? { status: 'already-configured', sourceId: sameId.id }
      : { status: 'id-conflict', sourceId: sameId.id };
  }

  const sameCatalog = config.sources.find((source) =>
    sourceMatchesDefaultCatalog(source, defaultSource),
  );
  if (sameCatalog) {
    return { status: 'catalog-already-configured', sourceId: sameCatalog.id };
  }

  return {
    status: 'added',
    config: {
      ...config,
      sources: [...config.sources, { ...defaultSource }],
    },
  };
}

function sourceMatchesDefaultCatalog(
  source: SyncSource,
  defaultSource: SyncSource,
): boolean {
  return (
    source.repository === defaultSource.repository &&
    source.ref === defaultSource.ref &&
    source.path === defaultSource.path && source.pluginPath === defaultSource.pluginPath
  );
}

function parseSource(value: unknown, index: number): SyncSource {
  const label = `fonte ${index + 1}`;
  const source = requireObject(value, label);
  const id = requireString(source.id, label, 'id');
  if (!sourceIdPattern.test(id)) {
    throw new SyncConfigError(
      `${label}, campo “id”: use letras minúsculas, números e hífens`,
    );
  }

  const repository = normalizeRepository(
    requireString(source.repository, label, 'repository'),
    label,
  );
  if (source.provider !== undefined && source.provider !== 'git' && source.provider !== 'github') {
    throw new SyncConfigError(`${label}, campo “provider”: use git ou github`);
  }
  if (source.provider === 'github' && !repository.startsWith('https://github.com/')) throw new SyncConfigError('provider github exige URL do GitHub');
  const ref = validateGitRef(requireString(source.ref, label, 'ref'), label);
  const pluginPath = source.pluginPath === undefined ? undefined :
    source.pluginPath === '.' ? '.' : validateRepositoryPath(requireString(source.pluginPath, label, 'pluginPath'), label, 'pluginPath');
  if (pluginPath && ((source.path !== undefined && source.path !== null) ||
      ['agentsPath', 'instructionsPath', 'mcpPath'].some(key => source[key] !== undefined))) {
    throw new SyncConfigError(`${label}: pluginPath não pode ser combinado com caminhos de catálogos manuais`);
  }
  const path = source.path === null || pluginPath ? null : validateRepositoryPath(
    source.path === undefined
      ? 'skills'
      : requireString(source.path, label, 'path'),
    label,
  );
  const agentsPath = source.agentsPath === undefined
    ? undefined
    : validateRepositoryPath(
        requireString(source.agentsPath, label, 'agentsPath'),
        label,
        'agentsPath',
      );
  const instructionsPath = source.instructionsPath === undefined ? undefined : validateRepositoryPath(requireString(source.instructionsPath, label, 'instructionsPath'), label, 'instructionsPath');
  const mcpPath = source.mcpPath === undefined ? undefined : validateRepositoryPath(requireString(source.mcpPath, label, 'mcpPath'), label, 'mcpPath');
  if (path === null && !agentsPath && !instructionsPath && !mcpPath && !pluginPath) throw new SyncConfigError(`${label}: declare ao menos um catálogo`);
  const enabled =
    source.enabled === undefined
      ? true
      : requireBoolean(source.enabled, label, 'enabled');

  const normalized: Record<string, unknown> = {
    ...source,
    id,
    repository,
    ref,
    path,
    enabled,
  };
  if (pluginPath !== undefined) normalized.pluginPath = pluginPath;
  if (instructionsPath !== undefined) normalized.instructionsPath = instructionsPath;
  if (mcpPath !== undefined) normalized.mcpPath = mcpPath;
  if (agentsPath !== undefined) {
    normalized.agentsPath = agentsPath;
  } else if (isGctDefaultSource(normalized)) {
    normalized.agentsPath = gctSkillsSource.agentsPath;
  }
  return normalized as SyncSource;
}

function isGctDefaultSource(source: Record<string, unknown>): boolean {
  return source.id === gctSkillsSource.id &&
    source.repository === gctSkillsSource.repository &&
    source.ref === gctSkillsSource.ref &&
    source.path === gctSkillsSource.path;
}

function normalizeRepository(value: string, label: string): string {
  let repositoryUrl: URL;
  try { repositoryUrl = new URL(value); }
  catch { throw new SyncConfigError(`${label}, campo “repository”: informe uma URL HTTPS ou SSH Git`); }
  if (!['https:', 'ssh:'].includes(repositoryUrl.protocol) || repositoryUrl.password ||
      (repositoryUrl.username && repositoryUrl.protocol !== 'ssh:') || repositoryUrl.search || repositoryUrl.hash ||
      !repositoryUrl.hostname || !repositoryUrl.pathname || repositoryUrl.pathname === '/' || /[\\\s]/.test(value)) {
    throw new SyncConfigError(`${label}, campo “repository”: informe uma URL HTTPS ou SSH Git sem credenciais`);
  }
  if (repositoryUrl.hostname.toLowerCase() !== 'github.com' || repositoryUrl.protocol !== 'https:') return repositoryUrl.toString().replace(/\/$/, '');
  const segments = repositoryUrl.pathname.split('/').filter(Boolean);
  if (segments.length !== 2) {
    throw new SyncConfigError(
      `${label}, campo “repository”: use https://github.com/<owner>/<repository>`,
    );
  }

  const owner = segments[0];
  const repository = segments[1].endsWith('.git')
    ? segments[1].slice(0, -4)
    : segments[1];
  if (!owner || !repository) {
    throw new SyncConfigError(
      `${label}, campo “repository”: owner e repository são obrigatórios`,
    );
  }

  return `https://github.com/${owner}/${repository}`;
}

function validateGitRef(value: string, label: string): string {
  if (
    invalidGitRefPattern.test(value) ||
    value === '@' ||
    value.startsWith('-') ||
    value.startsWith('/') ||
    value.endsWith('/') ||
    value.endsWith('.') ||
    value.includes('..') ||
    value.includes('//') ||
    value.includes('@{')
  ) {
    throw new SyncConfigError(`${label}, campo “ref”: referência Git inválida`);
  }
  return value;
}

function validateRepositoryPath(
  value: string,
  label: string,
  field = 'path',
): string {
  if (value.startsWith('/') || value.includes('\\')) {
    throw new SyncConfigError(
      `${label}, campo “${field}”: use um caminho POSIX relativo`,
    );
  }

  const segments = value.split('/');
  if (
    segments.length === 0 ||
    segments.some((segment) => !segment || segment === '.' || segment === '..' || /[\x00-\x1f]/.test(segment))
  ) {
    throw new SyncConfigError(
      `${label}, campo “${field}”: segmentos vazios, “.” e “..” não são permitidos`,
    );
  }
  return segments.join('/');
}

function requireObject(
  value: unknown,
  label: string,
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new SyncConfigError(`${label} deve ser um objeto`);
  }
  return value as Record<string, unknown>;
}

function requireString(
  value: unknown,
  label: string,
  field: string,
): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new SyncConfigError(`${label}, campo “${field}”: texto obrigatório`);
  }
  return value;
}

function requireBoolean(
  value: unknown,
  label: string,
  field: string,
): boolean {
  if (typeof value !== 'boolean') {
    throw new SyncConfigError(`${label}, campo “${field}”: use true ou false`);
  }
  return value;
}
