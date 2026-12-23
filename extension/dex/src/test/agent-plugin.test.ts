import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverAgentPlugin } from '../agent-plugin';
import { validateCatalogMcp, installServer, serverBytes } from '../mcp-composition';
import { parseSyncConfig, serializeSyncConfig } from '../sync-config';

const schema = (kind: string, version = '1.1.0') => `https://agent-plugins.org/schemas/${version}/${kind}.schema.json`;
const manifest = (version = '1.1.0') => JSON.stringify({ $schema: schema('plugin', version), name: 'team' });
const catalog = (files: Record<string, string>) => ({
  resolvedCommit: 'a'.repeat(40),
  files: new Map(Object.entries(files).map(([path, value]) => [path, new TextEncoder().encode(value)])),
});
const mcp = (mcpServers: unknown, version = '1.1.0') => JSON.stringify({ $schema: schema('mcp', version), mcpServers });
const skill = '---\nname: review\ndescription: Review code\n---\n';
const config = (fields: Record<string, unknown>) => parseSyncConfig(JSON.stringify({ version: 1, sources: [
  { id: 'team', repository: 'https://dev.azure.com/org/project/_git/toolkit', ref: 'main', ...fields },
] }));

test('pluginPath aceita plugin raiz e pacote aninhado, preserva formato manual', () => {
  for (const pluginPath of ['.', 'team', 'stacks/tlpp', 'stacks/dotnet', 'stacks/angular']) {
    const parsed = config({ pluginPath });
    assert.equal(parsed.sources[0].path, null);
    assert.equal(parsed.sources[0].pluginPath, pluginPath);
    assert.deepEqual(parseSyncConfig(serializeSyncConfig(parsed)), parsed);
  }
  assert.equal(config({}).sources[0].path, 'skills');
  for (const pluginPath of ['', '/team', '../team', 'team/../x', 'team\\x', 'team//x']) {
    assert.throws(() => config({ pluginPath }));
  }
  for (const field of ['path', 'agentsPath', 'instructionsPath', 'mcpPath']) {
    assert.throws(() => config({ pluginPath: 'team', [field]: 'other' }), /catálogos manuais/);
  }
});

test('descobre skills com recursos, steering e MCP no mesmo commit', () => {
  const result = discoverAgentPlugin('team', catalog({
    'plugin.json': manifest(), 'skills/review/SKILL.md': skill,
    'skills/review/references/rules.md': '# Rules',
    'instructions/common.md': '# Common', 'dev.kiro/steering/kiro.md': '# Kiro',
    'mcp.json': mcp({
      local: { type: 'stdio', command: 'npx', args: ['example'], env: { TOKEN: 'placeholder' } },
      remote: { type: 'streamable-http', url: 'https://example.org/mcp' },
      legacy: { type: 'sse', url: 'https://example.org/sse' },
    }), 'README.md': 'ignored',
  }));
  assert.equal(result.skillCount, 1);
  assert.deepEqual([...result.skills.files.keys()], ['review/SKILL.md', 'review/references/rules.md']);
  assert.deepEqual([...result.instructions!.files.keys()], ['common.md', 'kiro.md']);
  assert.equal(result.mcp!.resolvedCommit, result.skills.resolvedCommit);
  const servers = validateCatalogMcp(result.mcp!.files.get('mcp.json')!);
  assert.deepEqual(servers.remote, { url: 'https://example.org/mcp' });
  assert.deepEqual(servers.legacy, { url: 'https://example.org/sse' });
  assert.deepEqual(installServer(serverBytes(servers.remote)), { url: 'https://example.org/mcp', disabled: true });
  assert.deepEqual(installServer(serverBytes(servers.remote), { disabled: false, autoApprove: ['read'] }),
    { url: 'https://example.org/mcp', disabled: false, autoApprove: ['read'] });
  assert.deepEqual(result.warnings, []);
});

test('manifesto obrigatório e versões reconhecidas; componentes podem estar ausentes', () => {
  for (const files of [{}, { 'plugin.json': '{}' }, { 'plugin.json': manifest('9.0.0') },
    { 'plugin.json': JSON.stringify({ $schema: schema('plugin'), name: '../bad' }) }]) {
    assert.throws(() => discoverAgentPlugin('team', catalog(files as Record<string, string>)), /plugin.json/);
  }
  for (const version of ['1.0.0', '1.1.0']) {
    const result = discoverAgentPlugin('team', catalog({ 'plugin.json': manifest(version) }));
    assert.equal(result.skillCount, 0);
    assert.equal(result.mcp, undefined);
    assert.equal(result.instructions, undefined);
  }
});

test('diagnostica manifesto sem $schema e aceita a correção sem confundir version', () => {
  const plugin = { name: 'example-team', version: '1.0.0', description: 'Example' };
  const sync = (value: unknown) => discoverAgentPlugin('team', catalog({
    'plugin.json': JSON.stringify(value), 'skills/review/SKILL.md': skill,
  }));
  assert.throws(() => sync(plugin), /plugin.json inválido: campo "\$schema" obrigatório.*1\.0\.0.*1\.1\.0/);
  for (const version of ['1.0.0', '1.1.0']) {
    assert.equal(sync({ ...plugin, $schema: schema('plugin', version) }).skillCount, 1);
  }
});

test('diagnósticos de plugin inválido indicam o campo sem refletir conteúdo de entrada', () => {
  const valid = { $schema: schema('plugin'), name: 'team' };
  const cases: [unknown, RegExp][] = [
    [null, /objeto JSON válido/],
    [[], /objeto JSON válido/],
    [{ ...valid, $schema: 'https://example.org/private-secret' }, /"\$schema" não suportado/],
    [{ ...valid, $schema: null }, /"\$schema" não suportado/],
    [{ $schema: schema('plugin') }, /"name" obrigatório/],
    [{ ...valid, name: 'x'.repeat(65) }, /"name" obrigatório/],
    [{ ...valid, name: '../private-secret' }, /"name" obrigatório/],
    [{ ...valid, 'private-secret': true }, /propriedades não previstas/],
    [{ ...valid, version: 1 }, /"version" deve ser texto/],
    [{ ...valid, description: ['private-secret'] }, /"description" deve ser texto/],
    [{ ...valid, keywords: [1] }, /"keywords" deve ser uma lista/],
    [{ ...valid, author: null }, /"author" deve ser um objeto/],
    [{ ...valid, author: { private: 'private-secret' } }, /"author" deve ser um objeto/],
    [{ ...valid, author: { email: 1 } }, /"author" deve ser um objeto/],
    [{ ...valid, extensions: { 'not-a-domain': {} } }, /"extensions" deve ser um objeto/],
    [{ ...valid, extensions: { 'com.example': 1 } }, /"extensions" deve ser um objeto/],
    [{ ...valid, extensions: null }, /"extensions" deve ser um objeto/],
  ];
  for (const [value, expected] of cases) {
    assert.throws(() => discoverAgentPlugin('team', catalog({ 'plugin.json': JSON.stringify(value) })),
      (error: Error) => expected.test(error.message) && !error.message.includes('private-secret'));
  }
  assert.throws(() => discoverAgentPlugin('team', catalog({ 'plugin.json': '{"private-secret":' })), /objeto JSON válido/);
  assert.equal(discoverAgentPlugin('team', catalog({ 'plugin.json': JSON.stringify({
    ...valid, author: { name: 'Example' }, extensions: { 'com.example': {} }, keywords: ['example'],
  }) })).skillCount, 0);
});

test('componentes inválidos ou runtime não suportado não impedem outros componentes', () => {
  const result = discoverAgentPlugin('team', catalog({
    'plugin.json': manifest(), 'skills/review/SKILL.md': skill, 'skills/bad/SKILL.md': 'invalid',
    'hooks.json': '{}', 'dev.kiro/INSTRUCTIONS.md': 'power', 'mcp.json': mcp({
      rejected: { type: 'stdio', command: './bin/run' },
      cwd: { type: 'stdio', command: 'node', cwd: '.' },
      placeholder: { type: 'stdio', command: 'node', args: ['${PLUGIN_ROOT}/server.js'] },
      permissions: { type: 'stdio', command: 'node', autoApprove: ['everything'] },
      remote: { type: 'streamable-http', url: 'https://example.org/mcp' },
      malformed: { type: 'stdio', command: 'node', args: [1] },
    }),
  }));
  assert.equal(result.skillCount, 1);
  assert.deepEqual(Object.keys(validateCatalogMcp(result.mcp!.files.get('mcp.json')!)), ['remote']);
  assert.equal(result.warnings.length, 8);
});

test('MCP com schema divergente é ignorado e colisão de instruções é bloqueada', () => {
  const result = discoverAgentPlugin('team', catalog({ 'plugin.json': manifest(), 'mcp.json': mcp({}, '1.0.0') }));
  assert.equal(result.mcp, undefined);
  assert.equal(result.warnings.length, 1);
  assert.throws(() => discoverAgentPlugin('team', catalog({
    'plugin.json': manifest(), 'instructions/a.md': '', 'dev.kiro/steering/A.md': '',
  })), /duplicada/);
});
