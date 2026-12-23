import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, access } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('gate de cobertura inclui código nunca importado e retorna erro se abaixo do limite', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dex-coverage-fixture-'));
  try {
    await mkdir(join(root, 'out', 'test'), { recursive: true });
    await writeFile(join(root, 'out', 'covered.js'),
      'module.exports = function increment(a) { return a + 1; };\n');
    await writeFile(join(root, 'out', 'uncovered.js'), [
      "module.exports = function classify(a) {",
      "  if (a > 1) return 'high';",
      "  if (a < 0) return 'low';",
      "  return 'mid';",
      "};",
      "",
    ].join('\n'));
    await writeFile(join(root, 'out', 'test', 'probe.js'),
      "const assert = require('node:assert/strict'); assert.equal(require('../covered.js')(1), 2);\n");
    // Não reaproveita os contadores da execução principal.
    const env = { ...process.env };
    delete env.NODE_V8_COVERAGE;
    const cli = require.resolve('c8/bin/c8.js');
    const config = resolve('.c8rc.json');
    const run = () => spawnSync(process.execPath, [
      cli, '--config', config, '--temp-directory', join(root, 'fixture-v8'),
      '--reports-dir', join(root, 'coverage'), process.execPath, 'out/test/probe.js',
    ], { cwd: root, env, encoding: 'utf8', timeout: 15_000 });
    const failing = run();
    assert.equal(failing.status, 1, failing.stdout + failing.stderr);
    assert.match(failing.stdout, /uncovered\.js\s*\|\s*0/);
    assert.match(failing.stderr, /does not meet global threshold \(80%\)/i);
    await access(join(root, 'coverage', 'lcov.info'));
    await access(join(root, 'coverage', 'index.html'));

    await writeFile(join(root, 'out', 'test', 'probe.js'), [
      "const assert = require('node:assert/strict');",
      "assert.equal(require('../covered.js')(1), 2);",
      "const classify = require('../uncovered.js');",
      "assert.equal(classify(5), 'high');",
      "assert.equal(classify(-1), 'low');",
      "assert.equal(classify(1), 'mid');",
      "",
    ].join('\n'));
    const passing = run();
    assert.equal(passing.status, 0, passing.stdout + passing.stderr);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
