import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAudit, checkSarif } from './check-security.mjs';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

function audit(severities = []) {
  return {
    auditReportVersion: 2,
    vulnerabilities: Object.fromEntries(severities.map((severity, i) => [`dep${i}`, { severity }])),
    metadata: { vulnerabilities: {
      total: severities.length, ...Object.fromEntries(
        ['info', 'low', 'moderate', 'high', 'critical'].map(severity => [
          severity, severities.filter(value => value === severity).length,
        ])),
    }},
  };
}
function sarif(score) {
  return {
    version: '2.1.0',
    runs: [{
      tool: { driver: { rules: [{ id: 'js/example', properties: { tags: ['security'], 'security-severity': score } }] } },
      results: [{ ruleId: 'js/example', ruleIndex: 0 }],
    }],
  };
}

test('npm audit permite moderadas e bloqueia altas e críticas, inclusive transitivas', () => {
  assert.deepEqual(checkAudit(audit(['moderate'])).blocked, []);
  assert.deepEqual(checkAudit(audit(['moderate', 'high', 'critical'])).blocked, ['dep1 (high)', 'dep2 (critical)']);
});
test('npm audit rejeita relatórios incompletos, erros e contagens divergentes', () => {
  assert.throws(() => checkAudit({ error: { code: 'ENETWORK' } }), /inválido/);
  const report = audit(['high']);
  report.metadata.vulnerabilities.high = 0;
  assert.throws(() => checkAudit(report), /divergente/);
});
test('CodeQL usa CVSS de segurança do SARIF, não apenas level', () => {
  assert.deepEqual(checkSarif(sarif('6.9')), []);
  assert.deepEqual(checkSarif(sarif('7.0')), ['js/example (CVSS 7.0)']);
  assert.deepEqual(checkSarif(sarif('9.8')), ['js/example (CVSS 9.8)']);
  assert.throws(() => checkSarif(sarif('não-numérico')), /inválida/);
  assert.throws(() => checkSarif(sarif(undefined)), /sem severidade/);
});
test('CodeQL CLI reprova alertas severos e ausência de relatório', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dex-sarif-'));
  const script = fileURLToPath(new URL('./check-security.mjs', import.meta.url));
  const run = () => spawnSync(process.execPath, [script, 'codeql', dir], { encoding: 'utf8' });
  try {
    assert.equal(run().status, 1);
    writeFileSync(join(dir, 'test.sarif'), JSON.stringify(sarif('9.8')));
    const failure = run();
    assert.equal(failure.status, 1);
    assert.match(failure.stderr, /altos\/críticos/);
    writeFileSync(join(dir, 'test.sarif'), JSON.stringify(sarif('6.0')));
    assert.equal(run().status, 0);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
