#!/usr/bin/env node
// Completeness of the passkey wallet baselines (e2e/visual/passkey-catalog.json). Fails when
// - a passkey wallet UI file (src/components/home/wallet/passkey-*.tsx, connect-passkey.tsx) has no state,
// - a route of WALLET_ROUTES (passkey-wallet-routes.ts) has no state, or the catalog names a route that is gone,
// - a state names no baseline and no reason why it is unreachable, or both,
// - a state's baseline is not committed (`<baseline>-chromium-linux.png`), or its spec does not take it,
// - a committed baseline of a catalogued spec belongs to no state.
// The CI gate (.github/workflows/visual.yml) then proves that every catalogued baseline still matches.
//
// Usage (lint job of the PR workflow): node scripts/checks/passkey-visual-catalog.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const CATALOG_FILE = 'e2e/visual/passkey-catalog.json';
export const WALLET_DIR = 'src/components/home/wallet';
export const ROUTES_FILE = `${WALLET_DIR}/passkey-wallet-routes.ts`;
export const BASELINE_DIR = 'e2e/screenshots/baseline';
export const BASELINE_SUFFIX = '-chromium-linux.png';

export function isPasskeyUiFile(name) {
  return name === 'connect-passkey.tsx' || /^passkey-.+\.tsx$/.test(name);
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '';
}

// `passkey-login.spec.ts-passkey-login-tiles` → spec `passkey-login.spec.ts`, screenshot `passkey-login-tiles.png`.
export function splitBaseline(baseline) {
  const match = /^(.+?\.spec\.ts)-(.+)$/.exec(baseline);
  return match ? { spec: match[1], shot: `${match[2]}.png` } : undefined;
}

/**
 * Compares the catalog with the UI files, the routes, the committed baselines and the spec sources.
 * Returns one line per problem; an empty list means every passkey wallet state has its baseline.
 */
export function checkCatalog({ catalog, sources, routes, baselines, specTexts }) {
  const problems = [];
  const states = Array.isArray(catalog.states) ? catalog.states : [];
  const specs = new Set(Array.isArray(catalog.specs) ? catalog.specs : []);
  const ids = new Set();
  const named = new Set();

  for (const state of states) {
    const id = nonEmpty(state.id) ? state.id : '(no id)';
    if (ids.has(id)) problems.push(`state "${id}" is listed twice`);
    ids.add(id);
    if (!nonEmpty(state.description)) problems.push(`state "${id}" has no description`);
    if (!sources.includes(state.source)) problems.push(`state "${id}" names "${state.source}", which is no passkey UI file`);
    const hasBaseline = nonEmpty(state.baseline);
    const hasReason = nonEmpty(state.unreachable);
    if (hasBaseline === hasReason) {
      problems.push(`state "${id}" needs either a baseline or the reason it is unreachable`);
      continue;
    }
    if (hasReason) continue;
    named.add(state.baseline);
    const parts = splitBaseline(state.baseline);
    if (!parts || !specs.has(parts.spec)) {
      problems.push(`state "${id}": baseline "${state.baseline}" does not start with a spec listed in "specs"`);
      continue;
    }
    if (!baselines.includes(`${state.baseline}${BASELINE_SUFFIX}`)) {
      problems.push(`state "${id}": ${BASELINE_DIR}/${state.baseline}${BASELINE_SUFFIX} is not committed`);
    }
    if (!(specTexts[parts.spec] ?? '').includes(`'${parts.shot}'`)) {
      problems.push(`state "${id}": ${parts.spec} takes no screenshot named '${parts.shot}'`);
    }
  }

  for (const source of sources) {
    if (!states.some((state) => state.source === source)) problems.push(`${source} has no state in ${CATALOG_FILE}`);
  }

  const mapped = catalog.routes && typeof catalog.routes === 'object' ? catalog.routes : {};
  for (const route of routes) {
    if (!(route in mapped)) problems.push(`route ${route} has no state in ${CATALOG_FILE}`);
  }
  for (const [route, id] of Object.entries(mapped)) {
    if (!routes.includes(route)) problems.push(`route ${route} of ${CATALOG_FILE} is no wallet route`);
    if (!ids.has(id)) problems.push(`route ${route} names the unknown state "${id}"`);
  }

  for (const file of baselines) {
    const base = file.slice(0, -BASELINE_SUFFIX.length);
    const parts = splitBaseline(base);
    if (parts && specs.has(parts.spec) && !named.has(base)) {
      problems.push(`${BASELINE_DIR}/${file} belongs to no state in ${CATALOG_FILE}`);
    }
  }
  return problems;
}

/** Reads the repository and runs checkCatalog. */
export async function readRepository(root) {
  const catalog = JSON.parse(fs.readFileSync(path.join(root, CATALOG_FILE), 'utf8'));
  const sources = fs
    .readdirSync(path.join(root, WALLET_DIR))
    .filter(isPasskeyUiFile)
    .sort()
    .map((name) => `${WALLET_DIR}/${name}`);
  const { WALLET_ROUTES } = await import(pathToFileURL(path.join(root, ROUTES_FILE)).href);
  const baselines = fs.readdirSync(path.join(root, BASELINE_DIR)).filter((name) => name.endsWith(BASELINE_SUFFIX));
  const specTexts = {};
  for (const spec of catalog.specs ?? []) {
    const file = path.join(root, 'e2e', spec);
    specTexts[spec] = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  }
  return { catalog, sources, routes: WALLET_ROUTES, baselines, specTexts };
}

export async function main({
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  log = console.log,
  error = console.error,
} = {}) {
  const input = await readRepository(root);
  const problems = checkCatalog(input);
  if (problems.length > 0) {
    error(`The passkey wallet catalog is incomplete (${problems.length}):`);
    for (const problem of problems) error(`  - ${problem}`);
    error('See "Visual regression tests (Playwright)" in CONTRIBUTING.md.');
    return 1;
  }
  log(`Every passkey wallet state has its baseline (${input.catalog.states.length} states).`);
  return 0;
}

/** Runs main() only when this file is the entry point, and sets the exit code. */
export async function runEntry(entryPath, run = main, processRef = process) {
  if (!entryPath || pathToFileURL(path.resolve(entryPath)).href !== import.meta.url) return null;
  const code = await run();
  processRef.exitCode = code;
  return code;
}

await runEntry(process.argv[1]);
