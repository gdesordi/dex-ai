/** MCP is composed by server name, not by overwriting a shared settings file. */
export type JsonObject = Record<string, unknown>;
export function object(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Configuração MCP deve ser um objeto JSON.');
  return value as JsonObject;
}
export function parseMcp(bytes?: Uint8Array): JsonObject {
  if (!bytes) return { mcpServers: {} };
  try {
    const root = object(JSON.parse(new TextDecoder().decode(bytes)));
    if (root.mcpServers !== undefined) object(root.mcpServers);
    return root;
  } catch { throw new Error('Configuração MCP inválida: esperado JSON com mcpServers.'); }
}
export function serverMap(root: JsonObject): JsonObject {
  return object(root.mcpServers ?? {});
}
export function validateServerName(name: string): void {
  if (!/^[a-zA-Z0-9_-]+$/.test(name) || ['__proto__', 'constructor', 'prototype'].includes(name)) throw new Error('Nome de servidor MCP inválido.');
}
export function validateCatalogMcp(bytes: Uint8Array): JsonObject {
  const root = parseMcp(bytes);
  if (!Object.hasOwn(root, 'mcpServers') || Object.keys(root).some(key => key !== 'mcpServers')) throw new Error('Catálogo MCP deve declarar somente mcpServers.');
  const servers = serverMap(root);
  for (const [name, value] of Object.entries(servers)) {
    validateServerName(name);
    const server = object(value);
    if ((typeof server.command === 'string' && !!server.command) === (typeof server.url === 'string' && !!server.url)) throw new Error('Servidor MCP deve informar command ou url.');
    if (Object.keys(server).some(key => !['command', 'args', 'env', 'url', 'headers', 'timeout', 'disabled'].includes(key))) throw new Error('Campo MCP não suportado; permissões automáticas não são distribuídas.');
    if (server.url !== undefined) {
      let url: URL;
      try { url = new URL(String(server.url)); } catch { throw new Error('URL MCP inválida.'); }
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('URL MCP inválida ou contém credenciais.');
    }
  }
  return servers;
}
export function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
  return value;
}
export function serverBytes(server: unknown): Uint8Array {
  const { disabled: _disabled, autoApprove: _autoApprove, ...rest } = object(server);
  return new TextEncoder().encode(JSON.stringify(canonical(rest)));
}
export function installServer(value: Uint8Array, previous?: unknown): JsonObject {
  const desired = object(JSON.parse(new TextDecoder().decode(value)));
  const current = previous === undefined ? undefined : object(previous);
  return { ...desired, disabled: current?.disabled ?? true, ...(current && Object.hasOwn(current, 'autoApprove') ? { autoApprove: current.autoApprove } : {}) };
}
