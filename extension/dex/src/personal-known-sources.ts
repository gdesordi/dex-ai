import type { KnownSourceDefinition } from './default-sources';
import { parseSyncConfig } from './sync-config';
import type { SyncSource } from './sync-types';

export const personalCatalogKey = 'dex.personalKnownSources';
const allowed = new Set(['id', 'label', 'description', 'repository', 'ref', 'provider', 'path', 'pluginPath', 'agentsPath', 'instructionsPath', 'mcpPath', 'enabled']);

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function displayText(value: unknown, fallback: string): string {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !value.trim() || /[\x00-\x1f\x7f]/.test(value)) throw new Error('Texto de apresentação inválido.');
  return value.trim();
}

/** Strict opt-in format: never retain unknown fields (including credentials). */
export function parsePersonalCatalog(contents: string): KnownSourceDefinition[] {
  let value: unknown;
  try { value = JSON.parse(contents); } catch { throw new Error('Manifesto JSON inválido.'); }
  if (!record(value) || value.version !== 1 || !Array.isArray(value.sources) || !value.sources.length ||
      Object.keys(value).some(key => key !== 'version' && key !== 'sources')) throw new Error('Informe um manifesto version 1 com uma lista sources não vazia.');
  const definitions = value.sources.map((entry, index) => {
    try {
      if (!record(entry) || Object.keys(entry).some(key => !allowed.has(key))) throw new Error();
      const { label, description, ...raw } = entry;
      const validated = parseSyncConfig(JSON.stringify({ version: 1, sources: [raw] })).sources[0];
      const { id, repository, ref, provider, path, pluginPath, agentsPath, instructionsPath, mcpPath, enabled } = validated;
      const source: SyncSource = { id, repository, ref, provider: provider ?? 'git', path, pluginPath, agentsPath, instructionsPath, mcpPath, enabled };
      if (source.id === 'dex-ai') throw new Error();
      return { label: displayText(label, source.id), description: displayText(description, 'Catálogo pessoal'), source };
    } catch {
      // Do not expose input content (which may include a secret).
      throw new Error(`Fonte ${index + 1} inválida, reservada ou contém campos não suportados/credenciais.`);
    }
  });
  assertUnique(definitions);
  return definitions;
}

function identity(source: Readonly<SyncSource>): string {
  // Different transport selections of the same catalog are not separate identities.
  const url = new URL(source.repository);
  const repository = url.toString().replace(/\/$/, '').replace(/\.git$/, '');
  return JSON.stringify([repository, source.ref, source.path, source.pluginPath ?? null, source.agentsPath ?? null,
    source.instructionsPath ?? null, source.mcpPath ?? null]);
}

function collides(a: KnownSourceDefinition, b: KnownSourceDefinition): boolean {
  return a.source.id === b.source.id || identity(a.source) === identity(b.source);
}

function assertUnique(definitions: readonly KnownSourceDefinition[]): void {
  if (definitions.some((item, i) => definitions.slice(0, i).some(other => collides(item, other)))) {
    throw new Error('Manifesto contém IDs ou catálogos duplicados.');
  }
}

export function serializePersonalCatalog(definitions: readonly KnownSourceDefinition[]): string {
  return JSON.stringify({ version: 1, sources: definitions.map(({ label, description, source }) => ({ ...source, label, description })) });
}

export function planPersonalImport(existing: readonly KnownSourceDefinition[], incoming: readonly KnownSourceDefinition[], official: readonly KnownSourceDefinition[]) {
  const next = new Map(existing.map(item => [item.source.id, item]));
  let added = 0, updated = 0, unchanged = 0;
  for (const item of incoming) {
    if (official.some(other => collides(item, other))) throw new Error('Uma fonte importada conflita com o catálogo oficial.');
    if (existing.some(other => other.source.id !== item.source.id && identity(other.source) === identity(item.source))) throw new Error('Manifesto contém identidade associada a outro ID (catálogos duplicados).');
    const previous = next.get(item.source.id);
    if (!previous) added++;
    else if (serializePersonalCatalog([previous]) === serializePersonalCatalog([item])) unchanged++;
    else updated++;
    next.set(item.source.id, item);
  }
  const definitions = [...next.values()];
  assertUnique(definitions);
  return { definitions, added, updated, unchanged };
}

export function visiblePersonalSources(personal: readonly KnownSourceDefinition[], official: readonly KnownSourceDefinition[]): KnownSourceDefinition[] {
  return personal.map(item => ({
    ...item,
    label: `Pessoal · ${item.label} (${item.source.id})`,
    description: official.some(other => collides(item, other))
      ? `Catálogo pessoal · conflito com fonte oficial; escolha explicitamente · ${item.description}`
      : `Catálogo pessoal · ${item.description}`,
  }));
}
