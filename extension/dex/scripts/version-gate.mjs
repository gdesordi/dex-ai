import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repository = resolve(directory, '../..');
function parts(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('Para publicar, use uma versão estável X.Y.Z.');
  }
  return version.split('.').map(BigInt);
}

export function requiresVersionBump(paths) {
  return paths.some(path => path.startsWith('extension/dex/') && path !== 'extension/dex/default-sources.json');
}

export function verifyVersion({ event, previous, current, paths }) {
  const before = parts(previous);
  const after = parts(current);
  const difference = after.findIndex((part, index) => part !== before[index]);
  if (difference !== -1 && after[difference] < before[difference]) throw new Error('A versão da extensão não pode diminuir.');
  if (event === 'pull_request' && requiresVersionBump(paths) && difference === -1) {
    throw new Error('A versão da extensão no PR deve ser maior que a da main (' + previous + ').');
  }
  return difference !== -1;
}

function git(args) { return execFileSync('git', args, { cwd: repository, encoding: 'utf8' }); }

export function validateEvent(env = process.env) {
  const event = env.EVENT_NAME;
  if (event !== 'pull_request' && event !== 'push') throw new Error('Evento CI inválido.');
  const before = event === 'pull_request' ? env.BASE_SHA : env.BEFORE_SHA;
  if (!/^[0-9a-f]{40}$/.test(before ?? '') || /^0+$/.test(before)) {
    throw new Error('Não foi possível identificar a revisão de referência da main.');
  }
  const paths = git(['diff', '--name-only', '--no-renames', '-z', before, 'HEAD']).split('\0').filter(Boolean);
  const previous = JSON.parse(git(['show', before + ':extension/dex/package.json'])).version;
  const current = JSON.parse(readFileSync(resolve(directory, 'package.json'), 'utf8')).version;
  return verifyVersion({ event, previous, current, paths });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const release = validateEvent();
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'release=' + release + '\n');
    console.log(release ? 'Versão avançou.' : 'Nenhuma nova versão para publicar.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
