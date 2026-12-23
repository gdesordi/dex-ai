import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCatalogMcp, serverBytes } from '../mcp-composition';
import { parseSyncConfig } from '../sync-config';
import { artifactDestination, resolveSkillsDestination } from '../environment';
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
test('valida catálogos MCP e rejeita permissões automáticas', () => {
  assert.deepEqual(validateCatalogMcp(bytes({ mcpServers: { docs: { url: 'https://example.org/mcp' } } })), { docs: { url: 'https://example.org/mcp' } });
  assert.throws(() => validateCatalogMcp(bytes({ mcpServers: { docs: { command: 'test', autoApprove: ['*'] } } })), /permissões/);
  assert.throws(() => validateCatalogMcp(bytes({ mcpServers: { docs: { url: 'https://user:pass@example.org' } } })), /credenciais/);
  assert.deepEqual(serverBytes({ command: 'example', disabled: true }), serverBytes({ disabled: false, command: 'example' }));
});
test('aceita fonte sem skills com instruções/MCP e mantém adaptadores anteriores', () => {
  const config = parseSyncConfig(JSON.stringify({ version: 1, sources: [{ id: 'team', repository: 'https://dev.azure.com/org/project/_git/toolkit', ref: 'main', path: null, instructionsPath: 'team/instructions', mcpPath: 'team/mcp' }] }));
  assert.equal(config.sources[0].path, null);
  assert.equal(config.sources[0].instructionsPath, 'team/instructions');
  assert.equal(config.sources[0].mcpPath, 'team/mcp');
  assert.equal(artifactDestination(resolveSkillsDestination('Kiro', 'kiro'), 'mcp', false), '.kiro/settings/mcp.json');
  assert.equal(artifactDestination(resolveSkillsDestination('VS Code', 'vscode'), 'instructions', false), undefined);
});
