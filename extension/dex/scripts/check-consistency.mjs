import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const directory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const localizationKey = /^%([^%]+)%$/;

function assert(condition, detail) {
  if (!condition) throw new Error(detail);
}

function walk(value, visit, path = 'package.json') {
  if (typeof value === 'string') visit(value, path);
  else if (Array.isArray(value)) value.forEach((child, index) => walk(child, visit, path + '[' + index + ']'));
  else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) walk(child, visit, path + '.' + key);
  }
}

export function extractRegisteredCommands(sources) {
  const registered = new Set();
  for (const [name, source] of Object.entries(sources)) {
    const tree = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
    const visit = node => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
          ['registerCommand', 'registerTextEditorCommand'].includes(node.expression.name.text)) {
        const target = node.expression.expression;
        if (ts.isPropertyAccessExpression(target) && target.name.text === 'commands') {
          const command = node.arguments[0];
          assert(command && ts.isStringLiteralLike(command), name + ': registro de comando deve usar um ID literal verificável');
          assert(!registered.has(command.text), name + ': comando registrado mais de uma vez: ' + command.text);
          registered.add(command.text);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  return registered;
}

export function checkConsistency({ manifest, lock, changelog, localization, sources }) {
  const version = manifest.version;
  assert(typeof version === 'string' && stableVersion.test(version), 'package.json: versão estável X.Y.Z obrigatória');
  assert(lock.version === version && lock.packages?.['']?.version === version, 'package-lock.json: versão divergente de package.json');
  // Ignora [Não publicado] e exige que o primeiro release seja a versão empacotada.
  const latest = [...changelog.matchAll(/^##\s+\[([^\]]+)\]/gm)]
    .map(match => match[1]).find(value => stableVersion.test(value));
  assert(latest === version, 'CHANGELOG.md: versão mais recente divergente de package.json (' + version + ')');

  const catalogs = Object.entries(localization);
  assert(catalogs.length === 2 && localization['package.nls.json'] && localization['package.nls.pt-br.json'],
    'Os dois catálogos de tradução são obrigatórios');
  walk(manifest, (value, path) => {
    const match = localizationKey.exec(value);
    if (!match) return;
    for (const [filename, dictionary] of catalogs) {
      assert(typeof dictionary[match[1]] === 'string' && dictionary[match[1]].trim(),
        path + ': chave de localização ' + match[1] + ' ausente ou vazia em ' + filename);
    }
  });
  const commands = manifest.contributes?.commands;
  assert(Array.isArray(commands), 'contributes.commands obrigatório');
  const declared = new Set();
  const registered = extractRegisteredCommands(sources);
  for (const item of commands) {
    assert(typeof item.command === 'string' && item.command.length, 'ID de comando inválido');
    assert(!declared.has(item.command), 'Comando duplicado no manifesto: ' + item.command);
    declared.add(item.command);
    assert(typeof item.title === 'string' && localizationKey.test(item.title), item.command + ': título deve usar %chave%');
    if (item.category !== undefined) assert(typeof item.category === 'string' && localizationKey.test(item.category), item.command + ': categoria deve usar %chave%');
    assert(registered.has(item.command), 'Comando declarado mas não registrado: ' + item.command);
  }
  for (const command of registered) assert(declared.has(command), 'Comando registrado mas não declarado: ' + command);
  const submenus = new Set((manifest.contributes?.submenus ?? []).map(item => item.id));
  for (const [menu, entries] of Object.entries(manifest.contributes?.menus ?? {})) {
    assert(Array.isArray(entries), 'Menu inválido: ' + menu);
    for (const item of entries) {
      for (const key of ['command', 'alt']) {
        if (key in item) assert(declared.has(item[key]), 'Menu ' + menu + ': comando não declarado: ' + item[key]);
      }
      if ('submenu' in item) assert(submenus.has(item.submenu), 'Menu ' + menu + ': submenu não declarado: ' + item.submenu);
      assert('command' in item || 'submenu' in item, 'Menu ' + menu + ': referência obrigatória');
    }
  }
}

function readSources(root) {
  const sources = {};
  function collect(path) {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name !== 'test') collect(join(path, entry.name));
      else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
        const filename = join(path, entry.name);
        sources[filename] = readFileSync(filename, 'utf8');
      }
    }
  }
  collect(root);
  return sources;
}

export function checkProject(root = directory) {
  const read = name => readFileSync(join(root, name), 'utf8');
  const json = name => JSON.parse(read(name));
  checkConsistency({
    manifest: json('package.json'), lock: json('package-lock.json'), changelog: read('CHANGELOG.md'),
    localization: {
      'package.nls.json': json('package.nls.json'),
      'package.nls.pt-br.json': json('package.nls.pt-br.json'),
    },
    sources: readSources(join(root, 'src')),
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    checkProject();
    console.log('Consistência do manifesto, comandos, traduções, versão e changelog validada.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
