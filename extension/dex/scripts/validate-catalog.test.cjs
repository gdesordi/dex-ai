'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { validateSkillsDirectory, validateDefaultSources, validateCatalogFiles } = require('./validate-catalog.cjs');
const { discoverAgentPlugin } = require('../out/agent-plugin.js');
const { validateCatalogMcp } = require('../out/mcp-composition.js');

const skill = (body = '', frontmatter = 'name: review\ndescription: Review code') =>
  `---\n${frontmatter}\n---\n${body}\n`;
const source = { id: 'dex-ai', label: 'Dex', description: 'Catálogo',
  repository: 'https://github.com/example/dex-ai', ref: 'main', path: 'skills', enabled: true };

function inFixture(files, run) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dex-catalog-test-'));
  try {
    for (const [name, data] of Object.entries(files)) {
      const file = path.join(folder, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, data);
    }
    return run(folder);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

test('valida a árvore real e o default-sources.json sem consultas externas', () => {
  const result = validateCatalogFiles();
  assert.ok(result.skills >= 1);
  assert.ok(result.files >= result.skills);
  assert.ok(result.sources >= 1);
});

test('valida YAML com descrição multiline e links/recursos empacotáveis', () => {
  inFixture({
    'review/SKILL.md': skill([
      '[guia][guide]',
      '[imagem](<assets/a b.png> "imagem")',
      '![imagem](assets/a%20b.png)',
      '[página externa](https://example.invalid/anything)',
      '[seção](#foo)',
      '[referência relativa](references/guide.md#foo)',
      'Use `assets/a.png` e `references/guide.md`.',
      'Crie `.specs/dex/<feature>/` e `scripts/` no projeto.',
      'Considere `assets/{filename}.png` conforme o contexto.',
      '```markdown',
      '[exemplo não distribuído](file-that-does-not-exist.md)',
      '```',
      '[guide]: references/guide.md',
    ].join('\n'), 'name: "review"\ndescription: >-\n  Review\n  code'),
    'review/references/guide.md': '[imagem](../assets/a.png)',
    'review/assets/a b.png': 'fixture',
    'review/assets/a.png': 'fixture',
  }, root => assert.deepEqual(validateSkillsDirectory(root), { skills: 1, files: 4 }));
});

test('rejeita frontmatter malformado, duplicado ou com tipos inválidos', () => {
  for (const frontmatter of [
    'name: review\ndescription: [unclosed',
    'name: review\nname: review\ndescription: Review',
    'name: wrong\ndescription: Review',
    'name: review\ndescription: false',
    'name: review\ndescription: 123',
    'name: review\ndescription: |\n  ',
    'name: review\ndescription: " "',
    'name: review',
  ]) {
    inFixture({ 'review/SKILL.md': skill('', frontmatter) }, root =>
      assert.throws(() => validateSkillsDirectory(root), /frontmatter|name|description/));
  }
  inFixture({ 'review/SKILL.md': 'name: review' }, root =>
    assert.throws(() => validateSkillsDirectory(root), /frontmatter/));
});

test('rejeita cada diretório que não contém SKILL.md e catálogos vazios', () => {
  inFixture({ 'review/SKILL.md': skill(), 'other/reference.md': 'dados' }, root =>
    assert.throws(() => validateSkillsDirectory(root), /other\/SKILL\.md/));
  inFixture({}, root => assert.throws(() => validateSkillsDirectory(root), /nenhum diretório/));
});

test('rejeita links, imagens, referências inline e arquivos de guia com alvos locais inexistentes', () => {
  for (const body of [
    '[não existe](references/missing.md)',
    '![não existe](assets/missing.png)',
    'Use `references/missing.md`.',
    'Use `assets/missing.png`.',
    '[guia][target]\n\n[target]: references/absent.md',
    '[case](references/GUIDE.md)',
    '[absoluto](/assets/a.png)',
  ]) {
    inFixture({ 'review/SKILL.md': skill(body), 'review/references/guide.md': '# Guide' }, root =>
      assert.throws(() => validateSkillsDirectory(root), /referência local/));
  }
  inFixture({ 'review/SKILL.md': skill('[guide](references/guide.md)'),
    'review/references/guide.md': '[missing](../assets/missing.svg)' }, root =>
    assert.throws(() => validateSkillsDirectory(root), /review\/references\/guide\.md/));
});

test('rejeita escape da pasta da skill mesmo se o alvo existe no catálogo', () => {
  inFixture({ 'review/SKILL.md': skill('[other](../other/SKILL.md)'),
    'other/SKILL.md': skill('', 'name: other\ndescription: Other') }, root =>
    assert.throws(() => validateSkillsDirectory(root), /fora da pasta da skill/));
});

test('rejeita links simbólicos em recursos', (t) => {
  inFixture({ 'review/SKILL.md': skill(), 'review/assets/target.txt': 'fixture' }, root => {
    try {
      fs.symlinkSync('target.txt', path.join(root, 'review/assets/link.txt'));
    } catch (error) {
      if (error.code === 'EPERM' || error.code === 'ENOSYS') {
        t.skip('A plataforma não permite criar link simbólico neste ambiente.');
        return;
      }
      throw error;
    }
    assert.throws(() => validateSkillsDirectory(root), /link simbólico/);
  });
});

test('valida default-sources com parser real e rejeita IDs duplicados e campos ausentes', () => {
  const cases = [
    [{ version: 1, sources: [source] }, 1],
    [{ version: 1, sources: [source, source] }, /id duplicado/],
    [{ version: 1, sources: [{ ...source, label: '' }] }, /label/],
    [{ version: 1, sources: [{ ...source, description: '' }] }, /description/],
    [{ version: 1, sources: [{ ...source, repository: '' }] }, /repository/],
    [{ version: 1, sources: [{ ...source, id: 'other' }] }, /dex-ai/],
    [{ version: 999, sources: [source] }, /version/],
  ];
  for (const [value, expected] of cases) {
    inFixture({ 'default-sources.json': JSON.stringify(value) }, root => {
      const file = path.join(root, 'default-sources.json');
      if (typeof expected === 'number') assert.equal(validateDefaultSources(file), expected);
      else assert.throws(() => validateDefaultSources(file), expected);
    });
  }
});

test('fixtures de Agent Plugin e MCP usam validadores de produção sem executar servidores', () => {
  const plugin = version => JSON.stringify({
    $schema: `https://agent-plugins.org/schemas/${version}/plugin.schema.json`,
    name: 'review-plugin',
  });
  const mcp = (version, servers) => JSON.stringify({
    $schema: `https://agent-plugins.org/schemas/${version}/mcp.schema.json`,
    mcpServers: servers,
  });
  const catalog = files => ({ resolvedCommit: 'a'.repeat(40),
    files: new Map(Object.entries(files).map(([name, contents]) => [name, Buffer.from(contents)])) });

  for (const version of ['1.0.0', '1.1.0']) {
    const imported = discoverAgentPlugin('ci-fixture', catalog({
      'plugin.json': plugin(version),
      'skills/review/SKILL.md': skill(),
      'skills/review/references/guide.md': '# Guide',
      'instructions/review.md': '# Review',
      'mcp.json': mcp(version, {
        local: { type: 'stdio', command: 'fixture-not-executed' },
        remote: { type: 'streamable-http', url: 'https://example.invalid/mcp' },
        bad: { type: 'stdio', command: 'fixture-not-executed', autoApprove: ['all'] },
      }),
    }));
    assert.equal(imported.skillCount, 1);
    assert.ok(imported.skills.files.has('review/references/guide.md'));
    assert.ok(imported.instructions.files.has('review.md'));
    assert.deepEqual(Object.keys(validateCatalogMcp(imported.mcp.files.get('mcp.json'))), ['local', 'remote']);
    assert.ok(imported.warnings.some(message => message.includes('bad')));
  }
  assert.throws(() => discoverAgentPlugin('ci-fixture', catalog({ 'plugin.json': plugin('9.9.9') })), /plugin\.json/);
  for (const server of [
    { command: 'fixture-not-executed', url: 'https://example.invalid/mcp' },
    { command: 'fixture-not-executed', autoApprove: ['write'] },
    { url: 'file:///tmp/example' },
  ]) {
    assert.throws(() => validateCatalogMcp(Buffer.from(JSON.stringify({ mcpServers: { bad: server } }))));
  }
});
