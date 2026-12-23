import { validateCatalog } from './catalog-validator';
import { object, validateCatalogMcp, JsonObject } from './mcp-composition';
import { DownloadedCatalog } from './source-provider';

const schemaBase = 'https://agent-plugins.org/schemas/';
const versions = ['1.0.0', '1.1.0'];
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const stringArray = (value: unknown): boolean => Array.isArray(value) && value.every(item => typeof item === 'string');
const only = (value: JsonObject, keys: string[]): boolean => Object.keys(value).every(key => keys.includes(key));
const stringMap = (value: unknown): boolean => Object.values(object(value)).every(item => typeof item === 'string');
const parse = (bytes: Uint8Array): JsonObject => object(JSON.parse(decoder.decode(bytes)));
const extensionsValid = (value: unknown): boolean => Object.entries(object(value)).every(([key, extension]) =>
  /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(key) && !!object(extension));

function manifestVersion(bytes: Uint8Array | undefined): string {
  if (!bytes) throw new Error('Agent Plugin sem plugin.json na raiz');
  const invalid = (reason: string): never => { throw new Error(`plugin.json inválido: ${reason}`); };
  let manifest: JsonObject;
  try {
    manifest = parse(bytes);
  } catch {
    return invalid('esperado um objeto JSON válido em UTF-8');
  }

  const supportedSchemas = versions.map(version => schemaBase + version + '/plugin.schema.json');
  const schemaHelp = `use um dos esquemas suportados: ${supportedSchemas.join(' ou ')}`;
  if (!Object.hasOwn(manifest, '$schema')) invalid(`campo "$schema" obrigatório; ${schemaHelp}`);
  const version = versions.find((_, index) => manifest.$schema === supportedSchemas[index]);
  if (!version) return invalid(`campo "$schema" não suportado; ${schemaHelp}`);

  if (typeof manifest.name !== 'string' || manifest.name.length > 64 ||
      !/^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(manifest.name)) {
    invalid('campo "name" obrigatório, ausente ou inválido; use 1 a 64 caracteres, letras minúsculas, números, hífens ou pontos, sem hífens/pontos consecutivos e iniciando e terminando com letra ou número');
  }

  const strings = ['version', 'description', 'homepage', 'repository', 'license'];
  if (!only(manifest, ['$schema', 'name', ...strings, 'author', 'keywords', 'extensions'])) {
    invalid('contém propriedades não previstas pelo schema Agent Plugins');
  }
  for (const field of strings) {
    if (field in manifest && typeof manifest[field] !== 'string') invalid(`campo "${field}" deve ser texto`);
  }
  if ('keywords' in manifest && !stringArray(manifest.keywords)) invalid('campo "keywords" deve ser uma lista de textos');

  if ('author' in manifest) {
    try {
      if (!only(object(manifest.author), ['name', 'email', 'url']) || !stringMap(manifest.author)) throw new Error();
    } catch { invalid('campo "author" deve ser um objeto com name, email e/ou url em texto'); }
  }
  if ('extensions' in manifest) {
    try {
      if (!extensionsValid(manifest.extensions)) throw new Error();
    } catch { invalid('campo "extensions" deve ser um objeto com namespaces de domínio reverso e valores objeto'); }
  }
  return version;
}

function importMcp(bytes: Uint8Array, version: string, warnings: string[]): Uint8Array | undefined {
  let servers: JsonObject;
  try {
    const root = parse(bytes);
    if (root.$schema !== schemaBase + version + '/mcp.schema.json' ||
      !only(root, ['$schema', 'mcpServers'])) throw new Error();
    servers = object(root.mcpServers);
  } catch {
    warnings.push('mcp.json inválido ou incompatível com plugin.json; componente MCP ignorado.');
    return undefined;
  }
  const imported = new Map<string, unknown>();
  for (const [name, value] of Object.entries(servers)) {
    try {
      const server = object(value);
      const { type, extensions, ...native } = server;
      if (extensions !== undefined && !extensionsValid(extensions)) throw new Error();
      if (type === 'stdio') {
        // Kiro cannot reproduce the plugin runtime (working directory and bundled executables).
        if (!only(native, ['command', 'args', 'env']) || typeof native.command !== 'string' ||
          !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(native.command) ||
          ('args' in native && !stringArray(native.args)) ||
          ('env' in native && !stringMap(native.env)) ||
          Object.keys(native.env ?? {}).some(key => /^PLUGIN_(ROOT|DATA)$/i.test(key)) ||
          /\$\{PLUGIN_(ROOT|DATA)\}/.test(JSON.stringify(native))) throw new Error();
      } else if (type === 'streamable-http' || type === 'sse') {
        if (!only(native, ['url', 'headers']) || typeof native.url !== 'string' ||
          ('headers' in native && !stringMap(native.headers))) throw new Error();
      } else throw new Error();
      const single = encoder.encode(JSON.stringify({ mcpServers: Object.fromEntries([[name, native]]) }));
      validateCatalogMcp(single);
      imported.set(name, native);
      if (extensions !== undefined) warnings.push(`MCP “${name}”: extensões de fornecedor ignoradas.`);
    } catch {
      warnings.push(`MCP “${name}”: configuração inválida ou não suportada (transporte/cwd/runtime do plugin); ignorado.`);
    }
  }
  return imported.size ? encoder.encode(JSON.stringify({ mcpServers: Object.fromEntries(imported) })) : undefined;
}

/** Importa componentes, sem instalar ou executar o runtime de Agent Plugins. */
export function discoverAgentPlugin(sourceId: string, catalog: DownloadedCatalog) {
  const version = manifestVersion(catalog.files.get('plugin.json'));
  const warnings: string[] = [];
  const component = (prefix: string) => new Map([...catalog.files]
    .filter(([path]) => path.startsWith(prefix + '/'))
    .map(([path, bytes]) => [path.slice(prefix.length + 1), bytes]));
  const skills = component('skills');
  const installable = new Map<string, Uint8Array>();
  let skillCount = 0;
  // Skills are independent components: one malformed skill must not block the rest.
  for (const name of new Set([...skills.keys()].filter(path => path.includes('/')).map(path => path.split('/')[0]))) {
    const files = new Map([...skills].filter(([path]) => path.startsWith(name + '/')));
    try {
      const validated = validateCatalog(sourceId, files);
      skillCount += validated.skills.length;
      for (const skill of validated.skills) for (const path of skill.files) installable.set(path, files.get(path)!);
    } catch { warnings.push(`Skill “${name}” inválida; ignorada.`); }
  }
  const instructions = new Map<string, Uint8Array>();
  const names = new Set<string>();
  for (const prefix of ['instructions', 'dev.kiro/steering']) {
    for (const [path, bytes] of component(prefix)) {
      if (path.includes('/') || !path.toLowerCase().endsWith('.md')) {
        warnings.push(`Instrução fora da convenção Markdown na raiz de ${prefix}; ignorada.`);
        continue;
      }
      if (names.has(path.toLowerCase())) throw new Error(`Instrução duplicada no plugin: ${path}`);
      names.add(path.toLowerCase());
      instructions.set(path, bytes);
    }
  }
  if (catalog.files.has('hooks.json')) warnings.push('hooks.json não é executado nem instalado pelo Dex.');
  if (catalog.files.has('dev.kiro/INSTRUCTIONS.md')) warnings.push('INSTRUCTIONS.md de Power Kiro não é instalado como steering.');
  const mcpBytes = catalog.files.get('mcp.json');
  const mcp = mcpBytes && importMcp(mcpBytes, version, warnings);
  const wrap = (files: Map<string, Uint8Array>): DownloadedCatalog => ({ resolvedCommit: catalog.resolvedCommit, files });
  return {
    skills: wrap(installable), skillCount, warnings,
    instructions: instructions.size ? wrap(instructions) : undefined,
    mcp: mcp ? wrap(new Map([['mcp.json', mcp]])) : undefined,
  };
}
