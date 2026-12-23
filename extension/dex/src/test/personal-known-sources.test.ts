import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePersonalCatalog, planPersonalImport, serializePersonalCatalog } from '../personal-known-sources';
import { KnownSourcesCatalog } from '../remote-known-sources';

const sample = { id: 'internal-tools', repository: 'https://git.example.invalid/org/tools', ref: 'main', path: 'skills' };
const parse = (...sources: Record<string, unknown>[]) => parsePersonalCatalog(JSON.stringify({ version: 1, sources }));

test('valida manifesto inteiro, rejeita campos desconhecidos e não expõe credenciais', () => {
  const invalid = [
    { ...sample, token: 'secret' },
    { ...sample, repository: 'https://user:secret@git.example.invalid/tools' },
    { ...sample, repository: 'https://git.example.invalid/tools?token=secret' },
    { ...sample, repository: 'https://git.example.invalid/tools#secret' },
    { ...sample, repository: 'file:///tmp/tools' },
    { ...sample, provider: 'github' },
    { ...sample, provider: 'unsupported' },
    { ...sample, path: '../secret' },
    { ...sample, id: 'dex-ai' },
    { ...sample, label: false },
  ];
  for (const item of invalid) assert.throws(() => parse(sample, item), (e: Error) =>
    e.message.includes('Fonte 2') && !e.message.includes('secret'));
  for (const contents of ['{', '{}', '{"version":2,"sources":[]}', '{"version":1,"sources":[]}', '{"version":1,"sources":[],"token":"secret"}']) {
    assert.throws(() => parsePersonalCatalog(contents));
  }
  assert.throws(() => parse(sample, sample), /duplicados/);
  assert.throws(() => parse(sample, { ...sample, id: 'other' }), /duplicados/);
});

test('mantém Git padrão e formatos de plugin e catálogos de artefato', () => {
  const [item] = parse(sample);
  assert.equal(item.source.provider, 'git');
  assert.equal(item.label, sample.id);
  assert.equal(parse({ ...sample, label: '   Equipe ', description: '  Catálogo ' })[0].label, 'Equipe');
  const { path: _path, ...base } = sample;
  assert.equal(parse({ ...base, pluginPath: 'team/plugin' })[0].source.pluginPath, 'team/plugin');
  assert.equal(parse({ ...base, path: null, instructionsPath: 'instructions', mcpPath: 'mcp' })[0].source.mcpPath, 'mcp');
  assert.deepEqual(parsePersonalCatalog(serializePersonalCatalog([item])), [item]);
});

test('reimporta por ID de forma idempotente, preserva não incluídas e rejeita colisões oficiais', () => {
  const a = parse(sample);
  const other = parse({ ...sample, id: 'other', path: 'stack' });
  const initial = planPersonalImport([], [...a, ...other], []);
  assert.equal(initial.added, 2);
  const repeated = planPersonalImport(initial.definitions, parse({ ref: 'main', id: sample.id, path: 'skills', repository: sample.repository }), []);
  assert.equal(repeated.unchanged, 1);
  const changed = planPersonalImport(repeated.definitions, parse({ ...sample, ref: 'v1' }), []);
  assert.equal(changed.updated, 1);
  assert.equal(changed.definitions[0].source.ref, 'v1');
  assert.deepEqual(changed.definitions[1], other[0]);
  assert.throws(() => planPersonalImport([], a, a), /oficial/);
  assert.throws(() => planPersonalImport(other, parse({ ...sample, path: 'stack' }), []), /duplicados/);
});

test('atualização oficial mantém seleção pessoal utilizável e distinguível em colisão posterior', async () => {
  const personal = parse(sample);
  const official = [{ ...personal[0], source: { ...personal[0].source, id: 'dex-ai' } }];
  const catalog = new KnownSourcesCatalog(official);
  await catalog.refresh(async () => Response.json({ version: 1, sources: [
    { ...sample, id: 'dex-ai', label: 'Dex', description: 'Oficial' },
    { ...sample, label: 'Oficial', description: 'Diretório oficial' },
  ] }));
  const choices = catalog.getChoices(personal);
  assert.equal(choices.length, 4);
  assert.match(choices[2].label, /Pessoal/);
  assert.match(choices[2].description, /conflito/);
  assert.equal(choices[2].sourceType, 'known');
  assert.equal(choices[3].sourceType, 'custom');
});
