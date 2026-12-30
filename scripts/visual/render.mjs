#!/usr/bin/env node
// Makes the visual baselines (e2e/screenshots/baseline/*-chromium-linux.png) of this checkout, outside the CI, in the
// pinned image the visual runs compare in (image.json). It judges nothing: the visual runs compare.
//
//   node scripts/visual/render.mjs                       every spec of the visual gate (gate.cjs)
//   node scripts/visual/render.mjs a.spec.ts b.spec.ts   only these specs
//   node scripts/visual/render.mjs --part 2/3            the second of three parts of the specs (a full set is long)
//
// It needs Docker on an arm64 machine: under emulation pages render differently. The container gets an empty directory
// in place of the baselines, so every file in it afterwards is one a test takes, and the checkout changes only after
// the whole run succeeded. Then:
// - a rendered file the gate still accepts keeps the committed bytes (keep-matching.cjs), so a few pixels of noise
//   between machines rewrite no baseline of an untouched screen;
// - a new or different file is written;
// - a committed linux file of a rendered spec that no test took is removed, and so is the macOS file of such a spec;
// - without names, also the linux files of specs that left the gate are removed, in every part.
// A spec that rendered nothing ends the run without a change. Within a spec that rendered, the file of a skipped test
// is removed like one no test takes any more, so look at every changed and removed file before you commit.
//
// Exit code: 0 done (the changed files are listed), 1 an error, 2 a wrong call.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import gate from './gate.cjs';

export const BASELINE_DIR = 'e2e/screenshots/baseline';
export const IMAGE_FILE = 'scripts/visual/image.json';
export const USAGE = 'usage: render.mjs [<name>.spec.ts ...] [--part <n>/<of>]';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const LINUX = /^[A-Za-z0-9._-]+-chromium-linux\.png$/;
const DARWIN = /^[A-Za-z0-9._-]+-chromium-darwin\.png$/;
const PART = /^([1-9]\d?)\/([1-9]\d?)$/;
const IN_CONTAINER = [
  'npm ci --ignore-scripts --no-audit --no-fund',
  'npx playwright test --project=chromium --update-snapshots=all "$@"',
  'npx playwright test --config scripts/visual/keep-matching.config.ts',
].join(' && ');

/** The names and the part of a call, or null for a wrong call. */
export function parseArgs(args) {
  const rest = [...args];
  const names = [];
  let part = null;
  while (rest.length > 0) {
    const arg = rest.shift();
    if (arg === '--part' && !part) {
      const [, number, of] = PART.exec(rest.shift()) ?? [];
      if (!(Number(number) <= Number(of))) return null;
      part = { number: Number(number), of: Number(of) };
    } else if (arg.startsWith('-')) {
      return null;
    } else {
      names.push(arg);
    }
  }
  return { names, part };
}

/** The specs to render: the named ones or the whole gate, of these every `of`-th from `number` on. */
export function selectSpecs({ names, part }, gateSpecs) {
  const refused = names.filter((name) => !gateSpecs.includes(name));
  if (refused.length > 0) {
    throw new Error(`no spec of the visual gate (scripts/visual/gate.cjs): ${refused.join(', ')}`);
  }
  const wanted = names.length > 0 ? [...new Set(names)].sort() : gateSpecs;
  const specs = part ? wanted.filter((_, index) => index % part.of === part.number - 1) : wanted;
  if (specs.length === 0) throw new Error('no spec to render in this part');
  return specs;
}

/** `buy.spec.ts-buy-01-chromium-linux.png` → `buy.spec.ts`: the name up to its first `.spec.ts-`. */
export function specOf(name) {
  return /^(.+?\.spec\.ts)-/.exec(name)?.[1];
}

/** Playwright reads a file argument as a regular expression of the path: this one fits exactly one file. */
export function fileArgument(spec) {
  return `/e2e/${spec.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}$`;
}

/** The arguments of `docker` that render `specs` of the checkout `root` into `renderedDir`. */
export function dockerArgs({ root, image, renderedDir, specs }) {
  return [
    ...['run', '--rm', '--ipc=host', '--platform', 'linux/arm64'],
    ...['-e', 'CI=true', '-e', 'COMMITTED_DIR=/committed', '-e', `RENDERED_DIR=/work/${BASELINE_DIR}`],
    ...['-v', `${root}:/work`, '-v', '/work/node_modules'],
    ...['-v', `${renderedDir}:/work/${BASELINE_DIR}`],
    ...['-v', `${path.join(root, BASELINE_DIR)}:/committed:ro`],
    ...['-w', '/work', image, 'bash', '-c', IN_CONTAINER, 'render', ...specs.map(fileArgument)],
  ];
}

/** Refuses a rendered file of another spec or of another kind, and a spec without a rendered file. */
export function checkRendered(rendered, specs) {
  const foreign = [...rendered.keys()].filter((name) => !LINUX.test(name) || !specs.includes(specOf(name)));
  if (foreign.length > 0) throw new Error(`rendered files of no named spec: ${foreign.join(', ')}`);
  const withFiles = new Set([...rendered.keys()].map(specOf));
  const silent = specs.filter((spec) => !withFiles.has(spec));
  if (silent.length > 0) throw new Error(`nothing rendered for ${silent.join(', ')}`);
}

/**
 * The changes from the committed files (name → bytes) to the rendered ones. `gateSpecs` is given when the run had no
 * names: then the linux files of a spec outside the gate go as well.
 */
export function planChanges({ rendered, committed, specs, gateSpecs = null }) {
  const names = [...rendered.keys()].sort();
  const isOrphan = (name) => gateSpecs !== null && LINUX.test(name) && !gateSpecs.includes(specOf(name));
  return {
    added: names.filter((name) => !committed.has(name)),
    changed: names.filter((name) => committed.has(name) && !committed.get(name).equals(rendered.get(name))),
    removed: [...committed.keys()]
      .filter((name) => (specs.includes(specOf(name)) ? !rendered.has(name) : isOrphan(name)))
      .sort(),
  };
}

const readFiles = (dir, isWanted = () => true) =>
  new Map(
    fs
      .readdirSync(dir)
      .filter(isWanted)
      .map((name) => [name, fs.readFileSync(path.join(dir, name))]),
  );

function render({ args, root, spawn, log }) {
  const e2e = path.join(root, 'e2e');
  const gateSpecs = gate.gateSpecs(e2e, gate.liveBackendSpecs(path.join(e2e, 'visual/live-backend-specs.json')));
  const specs = selectSpecs(args, gateSpecs);
  const { image } = JSON.parse(fs.readFileSync(path.join(root, IMAGE_FILE), 'utf8'));
  const { stdout } = spawn('docker', ['version', '--format', '{{.Server.Arch}}'], { encoding: 'utf8' });
  if (String(stdout).trim() !== 'arm64') throw new Error('the baselines need a running Docker on an arm64 machine');

  const renderedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-rendered-'));
  try {
    log(`rendering ${specs.length} of ${gateSpecs.length} specs: ${specs.join(' ')}`);
    const { status } = spawn('docker', dockerArgs({ root, image, renderedDir, specs }), { stdio: 'inherit' });
    if (status !== 0) throw new Error('the container failed (its output is above)');
    const rendered = readFiles(renderedDir);
    checkRendered(rendered, specs);

    const baselineDir = path.join(root, BASELINE_DIR);
    const committed = readFiles(baselineDir, (name) => LINUX.test(name) || DARWIN.test(name));
    const whole = args.names.length === 0 ? gateSpecs : null;
    const { added, changed, removed } = planChanges({ rendered, committed, specs, gateSpecs: whole });
    for (const name of [...added, ...changed]) fs.writeFileSync(path.join(baselineDir, name), rendered.get(name));
    for (const name of removed) fs.rmSync(path.join(baselineDir, name));
    for (const [word, names] of Object.entries({ added, changed, removed })) {
      for (const name of names) log(`${word}: ${BASELINE_DIR}/${name}`);
    }
    const kept = rendered.size - added.length - changed.length;
    log(`${added.length} added, ${changed.length} changed, ${removed.length} removed, ${kept} kept`);
  } finally {
    fs.rmSync(renderedDir, { recursive: true, force: true });
  }
}

export function main(argv, { root = ROOT, spawn = spawnSync, log = console.log, error = console.error } = {}) {
  const args = parseArgs(argv);
  if (!args) {
    error(USAGE);
    return 2;
  }
  try {
    render({ args, root, spawn, log });
    return 0;
  } catch (failure) {
    error(`render: ${failure.message}`);
    return 1;
  }
}

export function runEntry(entryPath, run = main, argv = process.argv.slice(2), processRef = process) {
  if (!entryPath || pathToFileURL(path.resolve(entryPath)).href !== import.meta.url) return null;
  processRef.exitCode = run(argv);
  return processRef.exitCode;
}

runEntry(process.argv[1]);
