import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const blockedSeverities = new Set(['high', 'critical']);

export function checkAudit(report) {
  if (report?.error || report?.auditReportVersion !== 2 ||
      !report.vulnerabilities || typeof report.vulnerabilities !== 'object' ||
      Array.isArray(report.vulnerabilities)) {
    throw new Error('Relatório npm audit inválido ou auditoria indisponível.');
  }
  const findings = Object.entries(report.vulnerabilities);
  const counts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
  for (const [name, finding] of findings) {
    if (!Object.hasOwn(counts, finding?.severity)) {
      throw new Error(`Severidade npm audit inválida para ${name}.`);
    }
    counts[finding.severity]++;
  }
  for (const [severity, count] of Object.entries(counts)) {
    if (report.metadata?.vulnerabilities?.[severity] !== count) {
      throw new Error(`Contagem npm audit divergente (${severity}).`);
    }
  }
  if (report.metadata?.vulnerabilities?.total !== findings.length) {
    throw new Error('Contagem total npm audit divergente.');
  }
  return {
    counts,
    blocked: findings.filter(([, finding]) => blockedSeverities.has(finding.severity))
      .map(([name, finding]) => `${name} (${finding.severity})`),
  };
}

export function checkSarif(report) {
  if (report?.version !== '2.1.0' || !Array.isArray(report.runs) || !report.runs.length) {
    throw new Error('Relatório SARIF inválido ou sem análise.');
  }
  const blocked = [];
  for (const run of report.runs) {
    const rules = run.tool?.driver?.rules;
    if (!Array.isArray(rules) || !Array.isArray(run.results)) {
      throw new Error('Relatório SARIF sem regras ou resultados.');
    }
    for (const result of run.results) {
      const rule = rules.find(rule => rule.id === result.ruleId) ?? rules[result.ruleIndex];
      if (!rule) throw new Error('Resultado SARIF sem regra correspondente.');
      const score = rule.properties?.['security-severity'];
      if (score === undefined) {
        if (rule.properties?.tags?.includes('security')) {
          throw new Error(`Regra de segurança SARIF sem severidade: ${rule.id}.`);
        }
        continue;
      }
      if ((typeof score !== 'number' && typeof score !== 'string') ||
          String(score).trim() === '' || !Number.isFinite(Number(score)) ||
          Number(score) < 0 || Number(score) > 10) {
        throw new Error(`Severidade de segurança SARIF inválida: ${rule.id}.`);
      }
      if (Number(score) >= 7) blocked.push(`${rule.id} (CVSS ${score})`);
    }
  }
  return blocked;
}

function runAudit() {
  // O comando é chamado por npm run, que fornece o CLI da mesma instalação.
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('Execute com npm run audit:security.');
  const child = spawnSync(process.execPath, [npm, 'audit', '--json'], {
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  if (child.error || child.signal || (child.status !== 0 && child.status !== 1)) {
    throw new Error('Não foi possível executar npm audit.');
  }
  const report = checkAudit(JSON.parse(child.stdout));
  if (child.status !== 0 && !Object.values(report.counts).some(Boolean)) {
    throw new Error('npm audit falhou sem explicar a falha.');
  }
  console.log('npm audit:', report.counts);
  if (report.blocked.length) {
    throw new Error(`Vulnerabilidades altas/críticas: ${report.blocked.join(', ')}.`);
  }
}

function runCodeql(directory) {
  if (!directory) throw new Error('Informe o diretório SARIF produzido pelo CodeQL.');
  const files = readdirSync(directory).filter(name => name.endsWith('.sarif'));
  if (!files.length) throw new Error('Nenhum relatório SARIF encontrado.');
  const blocked = files.flatMap(name => checkSarif(JSON.parse(readFileSync(join(directory, name), 'utf8'))));
  if (blocked.length) {
    throw new Error(`Alertas CodeQL altos/críticos: ${[...new Set(blocked)].join(', ')}.`);
  }
  console.log(`CodeQL: ${files.length} relatório(s) SARIF sem alertas altos/críticos.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv[2] === 'audit') runAudit();
    else if (process.argv[2] === 'codeql') runCodeql(process.argv[3]);
    else throw new Error('Uso: check-security.mjs audit | codeql <diretório SARIF>');
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
