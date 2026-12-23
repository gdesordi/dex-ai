'use strict';

const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const MarkdownIt = require('markdown-it');
const { validateCatalog } = require('../out/catalog-validator.js');
const { parseRemoteKnownSources } = require('../out/remote-known-sources.js');

const markdown = new MarkdownIt({ html: false, linkify: false });
const decoder = new TextDecoder('utf-8', { fatal: true });

function invalid(label, message) {
  throw new Error(`${label}: ${message}`);
}

// The synchronizer only distributes regular files. Verify the actual local
// tree without following symlinks, so a reference cannot pass CI by reading
// outside the catalog.
function readTree(root, prefix = '', files = new Map(), directories = new Set()) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const absolute = path.join(root, entry.name);
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      directories.add(relative);
      readTree(absolute, relative, files, directories);
    } else if (entry.isFile()) {
      files.set(relative, fs.readFileSync(absolute));
    } else {
      invalid(relative, 'entrada não suportada no catálogo (link simbólico ou arquivo especial)');
    }
  }
  return { files, directories };
}

function validateFrontmatter(contents, directory, label) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(contents);
  if (!match) invalid(label, 'frontmatter YAML ausente ou não delimitado por ---');
  let metadata;
  try {
    // CORE_SCHEMA supports YAML scalars/maps and rejects unknown tags.
    // js-yaml's default duplicate-key check remains enabled.
    metadata = yaml.load(match[1], { schema: yaml.CORE_SCHEMA });
  } catch (error) {
    invalid(label, `frontmatter YAML inválido: ${error.message}`);
  }
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    invalid(label, 'frontmatter YAML deve ser um objeto');
  }
  if (!Object.hasOwn(metadata, 'name') || typeof metadata.name !== 'string' || metadata.name !== directory) {
    invalid(label, `name deve corresponder ao diretório “${directory}”`);
  }
  if (!Object.hasOwn(metadata, 'description') || typeof metadata.description !== 'string' || !metadata.description.trim()) {
    invalid(label, 'description deve ser um texto não vazio');
  }
  return contents.slice(match[0].length);
}

function resourceCode(value) {
  // Inline code often describes a file in the *target project*, e.g.
  // .specs/dex/<feature>/ or scripts/. Check only concrete packaged resource
  // paths under conventional skill directories, not entire shell snippets.
  return /^(?:\.{1,2}\/)*(?:references|assets|agents|scripts)\/[^\s]+$/.test(value)
    && !value.endsWith('/');
}

function isPlaceholder(value) {
  return /[{}<>*]|\$[A-Za-z_]|%[A-Za-z_][A-Za-z0-9_]*%/.test(value);
}

function validateLocalReference(target, relativeFile, skillName, files, directories, fromCode = false) {
  if (!target || target.startsWith('#') || target.startsWith('//')) return;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(target)) return; // remote/URI schemes, not packaged resources
  let decoded;
  try {
    decoded = decodeURIComponent(target.split(/[?#]/, 1)[0]);
  } catch {
    invalid(relativeFile, `referência com codificação inválida “${target}”`);
  }
  if (!decoded || isPlaceholder(decoded) || (fromCode && target.includes('?'))) return;
  if (decoded.startsWith('/') || decoded.includes('\\') || /^[A-Za-z]:/.test(decoded)) {
    invalid(relativeFile, `referência local absoluta ou não POSIX “${target}”`);
  }
  const base = path.posix.dirname(relativeFile);
  const resolved = path.posix.normalize(path.posix.join(base, decoded)).replace(/\/$/, '');
  if (resolved !== skillName && !resolved.startsWith(`${skillName}/`)) {
    invalid(relativeFile, `referência fora da pasta da skill “${target}”`);
  }
  // Set/map membership compares exact case even on a case-insensitive host.
  if (!files.has(resolved) && !directories.has(resolved)) {
    invalid(relativeFile, `referência local inexistente “${target}”`);
  }
}

function validateMarkdown(contents, relativeFile, skillName, files, directories) {
  // Markdown-it understands reference-style links, angle-quoted destinations,
  // link titles, escaped parentheses and ignores blocks of sample code.
  const visit = tokens => {
    for (const token of tokens) {
      if (token.type === 'link_open') {
        validateLocalReference(token.attrGet('href'), relativeFile, skillName, files, directories);
      } else if (token.type === 'image') {
        validateLocalReference(token.attrGet('src'), relativeFile, skillName, files, directories);
      } else if (token.type === 'code_inline' && resourceCode(token.content)) {
        validateLocalReference(token.content, relativeFile, skillName, files, directories, true);
      }
      if (token.children) visit(token.children);
    }
  };
  visit(markdown.parse(contents, {}));
}

function validateSkillsDirectory(root) {
  if (!fs.lstatSync(root).isDirectory()) invalid(root, 'skills deve ser um diretório real');
  const { files, directories } = readTree(root);
  const skills = [...directories].filter(name => !name.includes('/')).sort();
  if (!skills.length) invalid(root, 'nenhum diretório de skill encontrado');

  for (const skill of skills) {
    const entry = `${skill}/SKILL.md`;
    if (!files.has(entry)) invalid(entry, 'SKILL.md obrigatório');
    const body = validateFrontmatter(decoder.decode(files.get(entry)), skill, entry);
    validateMarkdown(body, entry, skill, files, directories);
    for (const [relative, bytes] of files) {
      if (relative !== entry && relative.startsWith(`${skill}/`) && /\.md$/i.test(relative)) {
        validateMarkdown(decoder.decode(bytes), relative, skill, files, directories);
      }
    }
  }

  // In addition to the strict YAML and local reference check, reuse the
  // runtime parser: fixtures passing CI must also be consumable by Dex.
  const catalog = validateCatalog('skills', files);
  if (catalog.warnings.length) invalid('skills', catalog.warnings.join('; '));
  if (catalog.skills.length !== skills.length) invalid('skills', 'o parser Dex não reconheceu todas as skills');
  return { skills: skills.length, files: files.size };
}

function validateDefaultSources(filename) {
  const definitions = parseRemoteKnownSources(JSON.parse(fs.readFileSync(filename, 'utf-8')));
  return definitions.length;
}

function validateCatalogFiles(repository = path.resolve(__dirname, '../../..')) {
  const catalog = validateSkillsDirectory(path.join(repository, 'skills'));
  const sources = validateDefaultSources(path.join(repository, 'extension/dex/default-sources.json'));
  return { ...catalog, sources };
}

if (require.main === module) {
  try {
    const result = validateCatalogFiles();
    console.log(`Catálogo validado sem rede: ${result.skills} skill(s), ${result.files} arquivo(s), ${result.sources} fonte(s) padrão.`);
  } catch (error) {
    console.error(`Validação de catálogo falhou: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { validateSkillsDirectory, validateDefaultSources, validateCatalogFiles };
