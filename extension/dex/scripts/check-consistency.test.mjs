import assert from 'node:assert/strict';
import test from 'node:test';
import { checkConsistency, checkProject, extractRegisteredCommands } from './check-consistency.mjs';

function fixture() {
  return {
    manifest: {
      version: '3.4.1', displayName: '%extension.name%',
      contributes: { commands: [{ command: 'dex.run', title: '%run.title%' }], menus: { 'view/title': [{ command: 'dex.run' }] } },
    },
    lock: { version: '3.4.1', packages: { '': { version: '3.4.1' } } },
    changelog: '# Changelog\n## [Não publicado]\n## [3.4.1] - 2026-12\n## [3.4.0] - 2026-12\n',
    localization: {
      'package.nls.json': { 'extension.name': 'Dex', 'run.title': 'Run' },
      'package.nls.pt-br.json': { 'extension.name': 'Dex', 'run.title': 'Executar' },
    },
    sources: { 'extension.ts': "vscode.commands.registerCommand('dex.run', () => {});" },
  };
}

test('valida os arquivos reais e fixture consistente', () => {
  assert.doesNotThrow(() => checkProject());
  assert.doesNotThrow(() => checkConsistency(fixture()));
});

test('rejeita ausência ou vazio de tradução inclusive em campos não command', () => {
  for (const key of ['run.title', 'extension.name']) {
    const value = fixture();
    delete value.localization['package.nls.pt-br.json'][key];
    assert.throws(() => checkConsistency(value), /localização.*ausente/);
  }
  const value = fixture();
  value.localization['package.nls.json']['run.title'] = ' ';
  assert.throws(() => checkConsistency(value), /localização.*vazia/);
});

test('rejeita título literal, registro ausente/extra, IDs duplicados, menu inválido', () => {
  for (const [mutate, pattern] of [
    [value => { value.manifest.contributes.commands[0].title = 'Run'; }, /título/],
    [value => { value.sources['extension.ts'] = '// vscode.commands.registerCommand("dex.run", fn)'; }, /não registrado/],
    [value => { value.sources['extension.ts'] += "vscode.commands.registerCommand('dex.extra', fn);"; }, /não declarado/],
    [value => { value.manifest.contributes.commands.push(value.manifest.contributes.commands[0]); }, /duplicado/],
    [value => { value.manifest.contributes.menus['view/title'][0].command = 'dex.unknown'; }, /Menu.*não declarado/],
    [value => { value.manifest.contributes.menus['view/title'][0].alt = 'dex.unknown'; }, /Menu.*não declarado/],
  ]) {
    const value = fixture();
    mutate(value);
    assert.throws(() => checkConsistency(value), pattern);
  }
  assert.throws(() => extractRegisteredCommands({ 'x.ts': 'vscode.commands.registerCommand(id, fn)' }), /literal/);
  assert.throws(() => extractRegisteredCommands({ 'x.ts': 'vscode.commands.registerCommand("dex.run", fn); vscode.commands.registerCommand("dex.run", other)' }), /mais de uma vez/);
});

test('rejeita versão divergente no lockfile ou changelog', () => {
  for (const mutate of [
    value => { value.lock.version = '3.4.0'; },
    value => { value.lock.packages[''].version = '3.4.0'; },
    value => { value.changelog = '## [3.4.0] - 2026-12'; },
    value => { value.changelog = '## [3.4.2] - 2026-12\n' + value.changelog; },
    value => { value.manifest.version = '3.4.1-beta'; },
  ]) {
    const value = fixture();
    mutate(value);
    assert.throws(() => checkConsistency(value), /versão/);
  }
});
