import assert from 'node:assert/strict';
import test from 'node:test';
import { requiresVersionBump, verifyVersion } from './version-gate.mjs';
const verify = (current, paths, event = 'pull_request') => verifyVersion({ event, previous: '3.4.1', current, paths });
test('mudanças exclusivas no catálogo e documentação fora do pacote não exigem release', () => {
  for (const paths of [['skills/foo/SKILL.md'], ['README.md'], ['extension/dex/default-sources.json'], ['.github/workflows/extension-release.yml']]) {
    assert.equal(requiresVersionBump(paths), false);
    assert.equal(verify('3.4.1', paths), false);
  }
});
test('PR de extensão precisa avançar versão estável; release só quando versão avança', () => {
  const files = ['extension/dex/src/extension.ts'];
  assert.throws(() => verify('3.4.1', files), /deve ser maior/);
  assert.throws(() => verify('3.4.0', files), /diminuir/);
  assert.throws(() => verify('3.4.2-beta', files), /versão estável/);
  assert.equal(verify('3.4.2', files), true);
  assert.equal(verify('4.0.0', files), true);
  assert.equal(verify('3.4.1', files, 'push'), false);
  assert.equal(verify('3.4.2', files, 'push'), true);
});
