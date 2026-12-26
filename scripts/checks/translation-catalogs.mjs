// Keeps the translation catalogs under src/translations/languages/ on one contract, so a text added,
// renamed or removed in one language cannot be merged without the others (#1720, #1722, #1740):
//
// - no object of a catalog holds the same key twice (JSON.parse keeps only the last one, so two pull
//   requests that add the same text to one namespace would silently drop the first translation);
// - every catalog has the same namespaces and, per namespace, the same keys;
// - every translation is a non-empty string;
// - the {{placeholders}} of one entry are the same in every language, and equal to the key's own
//   placeholders when the key is the English text and names some.
//
// The PR workflow runs it in the lint job: node scripts/checks/translation-catalogs.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const CATALOG_DIR = path.join('src', 'translations', 'languages');

const PLACEHOLDER = /{{\s*([^{}]+?)\s*}}/g;

/** The distinct placeholder names of a text, sorted, as one comparable string. */
export function placeholders(text) {
  const names = new Set();
  for (const match of text.matchAll(PLACEHOLDER)) names.add(match[1]);
  return [...names].sort().join(', ');
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Reads the shape {namespace: {key: text}} of one catalog; reports what does not fit. */
function readEntries(language, catalog, problems) {
  const entries = new Map();
  if (!isPlainObject(catalog)) {
    problems.push(`${language}: the catalog is not an object of namespaces`);
    return entries;
  }
  for (const [namespace, texts] of Object.entries(catalog)) {
    if (!isPlainObject(texts)) {
      problems.push(`${language}: namespace "${namespace}" is not an object of texts`);
      continue;
    }
    for (const [key, text] of Object.entries(texts)) {
      const id = `${namespace} > ${key}`;
      if (typeof text !== 'string') {
        problems.push(`${language}: "${id}" is not a string`);
        continue;
      }
      if (text.trim() === '') problems.push(`${language}: "${id}" is empty`);
      entries.set(id, { key, text });
    }
  }
  return entries;
}

/**
 * Compares the catalogs, given as {language: parsed JSON}. Returns one line per problem; an empty
 * list means the catalogs agree.
 */
export function checkCatalogs(catalogs) {
  const problems = [];
  const languages = Object.keys(catalogs).sort();
  if (languages.length === 0) return ['no translation catalog found'];

  const entries = new Map(languages.map((language) => [language, readEntries(language, catalogs[language], problems)]));
  const ids = new Set();
  for (const map of entries.values()) for (const id of map.keys()) ids.add(id);

  for (const id of [...ids].sort()) {
    const missing = languages.filter((language) => !entries.get(language).has(id));
    if (missing.length > 0) {
      problems.push(`"${id}" is missing in ${missing.join(', ')}`);
      continue;
    }
    const { key } = entries.get(languages[0]).get(id);
    const expected = placeholders(key);
    const found = new Map(languages.map((language) => [language, placeholders(entries.get(language).get(id).text)]));
    const distinct = new Set(found.values());
    if (distinct.size > 1 || (expected !== '' && !distinct.has(expected))) {
      const list = languages.map((language) => `${language} [${found.get(language)}]`).join(', ');
      const own = expected === '' ? '' : `, key [${expected}]`;
      problems.push(`"${id}" has different placeholders: ${list}${own}`);
    }
  }
  return problems;
}

/** Reads every *.json catalog of the directory as {language: parsed JSON}. */
export function readCatalogs(directory) {
  const catalogs = {};
  for (const file of fs.readdirSync(directory).sort()) {
    if (!file.endsWith('.json')) continue;
    try {
      catalogs[file.slice(0, -'.json'.length)] = JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'));
    } catch (cause) {
      throw new Error(`${path.join(directory, file)} is not valid JSON: ${cause.message}`, { cause });
    }
  }
  return catalogs;
}

/**
 * The keys that one object of a valid JSON text holds more than once, each once as its path
 * ("namespace > key"; "[]" stands for an array element). JSON.parse cannot show them: it keeps the last.
 */
export function duplicateKeys(text) {
  const duplicates = new Set();
  const stack = [];
  let key = '';
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const top = stack.at(-1);
    if (char === '"') {
      let end = index + 1;
      while (text[end] !== '"') end += text[end] === '\\' ? 2 : 1;
      const value = JSON.parse(text.slice(index, end + 1));
      index = end;
      if (top?.expectKey) {
        if (top.keys.has(value)) duplicates.add([...top.path, value].join(' > '));
        top.keys.add(value);
        top.expectKey = false;
        key = value;
      }
    } else if (char === '{' || char === '[') {
      const path = top ? [...top.path, top.keys ? key : '[]'] : [];
      stack.push({ path, keys: char === '{' ? new Set() : null, expectKey: char === '{' });
    } else if (char === '}' || char === ']') stack.pop();
    else if (char === ',' && top.keys) top.expectKey = true;
  }
  return [...duplicates];
}

/** Reports every key that a *.json catalog of the directory holds twice in one object. */
export function findDuplicates(directory) {
  const problems = [];
  for (const file of fs.readdirSync(directory).sort()) {
    if (!file.endsWith('.json')) continue;
    const language = file.slice(0, -'.json'.length);
    for (const id of duplicateKeys(fs.readFileSync(path.join(directory, file), 'utf8')))
      problems.push(`${language}: "${id}" occurs more than once; keep one entry`);
  }
  return problems;
}

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function main({ root = REPO_ROOT, log = console.log, error = console.error } = {}) {
  const directory = path.join(root, CATALOG_DIR);
  const catalogs = readCatalogs(directory);
  const problems = [...findDuplicates(directory), ...checkCatalogs(catalogs)];
  if (problems.length > 0) {
    error(`Translation catalogs in ${CATALOG_DIR} disagree (${problems.length}):`);
    for (const problem of problems) error(`  - ${problem}`);
    error('Add, rename or remove a text in every catalog in the same pull request.');
    return 1;
  }
  log(`Translation catalogs agree: ${Object.keys(catalogs).sort().join(', ')}.`);
  return 0;
}

/** Runs main() only when this file is the entry point, and sets the exit code. */
export function runEntry(moduleUrl, argvPath, run = main, processRef = process) {
  if (!argvPath || moduleUrl !== pathToFileURL(path.resolve(argvPath)).href) return null;
  const code = run();
  processRef.exitCode = code;
  return code;
}

runEntry(import.meta.url, process.argv[1]);
