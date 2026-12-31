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
// A spec that rendered nothing and a rendered file that is no complete PNG end the run without a change, and so does a
// link in place of a baseline or of a directory above it: a write through it would change another file. Names that
// differ only in case end it as well, two rendered ones already in the container: a disk that ignores case, as macOS has
// by default, takes both for one file. New bytes are first written beside the baselines; only when all of them are on the disk do they take their places. Within a spec
// that rendered, the file of a skipped test is removed like one no test takes any more, so look at every changed and
// removed file before you commit.
//
// Exit code: 0 done (the changed files are listed), 1 an error, 2 a wrong call.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32, inflateSync } from 'node:zlib';
import gate from './gate.cjs';

export const BASELINE_DIR = 'e2e/screenshots/baseline';
export const IMAGE_FILE = 'scripts/visual/image.json';
export const USAGE = 'usage: render.mjs [<name>.spec.ts ...] [--part <n>/<of>]';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const LINUX = /^[A-Za-z0-9._-]+-chromium-linux\.png$/;
const DARWIN = /^[A-Za-z0-9._-]+-chromium-darwin\.png$/;
const PART = /^([1-9]\d?)\/([1-9]\d?)$/;
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const COLLECT = `import { collect } from './scripts/visual/render.mjs'; collect('${BASELINE_DIR}', '/rendered');`;
const IN_CONTAINER = [
  'npm ci --ignore-scripts --no-audit --no-fund',
  'npx playwright test --project=chromium --update-snapshots=all "$@"',
  'npx playwright test --config scripts/visual/keep-matching.config.ts',
  `node --input-type=module -e "${COLLECT}"`,
].join(' && ');

const isTwin = (a, b) => a !== b && a.toLowerCase() === b.toLowerCase();

/**
 * The last step in the container: copies `from` into the directory `to`, exactly the paths that `list` gave and that
 * were checked, hidden ones and those in subdirectories as well. It throws, so that the container fails, on names that
 * differ only in case, on anything but files and directories and on every error; of its copies none stays then.
 */
export function collect(from, to, list = (dir) => fs.readdirSync(dir, { recursive: true })) {
  const names = list(from).sort(); // A directory comes before its files.
  const twins = names.filter((name) => names.some((other) => isTwin(name, other)));
  if (twins.length > 0) throw new Error(`rendered names that differ only in case: ${twins.join(', ')}`);
  const own = [];
  try {
    for (const name of names) {
      const [source, target] = [from, to].map((dir) => path.join(dir, name));
      const stats = fs.lstatSync(source);
      if (stats.isDirectory()) fs.mkdirSync(target);
      else if (stats.isFile()) fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
      else throw new Error(`neither a file nor a directory: ${name}`);
      own.push(target);
    }
  } catch (failure) {
    for (const target of own) fs.rmSync(target, { recursive: true, force: true });
    throw failure;
  }
}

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

/**
 * The arguments of `docker` that render `specs` of the checkout `root` into `renderedDir`, by way of a volume of the
 * container in place of the baselines: it tells names apart by case, which `renderedDir` may not.
 */
export function dockerArgs({ root, image, renderedDir, specs }) {
  return [
    ...['run', '--rm', '--ipc=host', '--platform', 'linux/arm64'],
    ...['-e', 'CI=true', '-e', 'COMMITTED_DIR=/committed', '-e', `RENDERED_DIR=/work/${BASELINE_DIR}`],
    ...['-v', `${root}:/work`, '-v', '/work/node_modules'],
    ...['-v', `/work/${BASELINE_DIR}`, '-v', `${renderedDir}:/rendered`],
    ...['-v', `${path.join(root, BASELINE_DIR)}:/committed:ro`],
    ...['-w', '/work', image, 'bash', '-c', IN_CONTAINER, 'render', ...specs.map(fileArgument)],
  ];
}

/**
 * Whether the bytes are a whole PNG of the kind a browser screenshot is (8 bits, RGB or RGBA, not interlaced): its
 * signature, chunks with the right checksums from IHDR to IEND, and image data that unpacks to every row of its size.
 */
export function isCompletePng(bytes) {
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return false;
  const types = [];
  const data = [];
  let at = 8;
  while (at + 12 <= bytes.length && types.at(-1) !== 'IEND') {
    const end = at + 8 + bytes.readUInt32BE(at);
    if (end + 4 > bytes.length || crc32(bytes.subarray(at + 4, end)) !== bytes.readUInt32BE(end)) return false;
    types.push(bytes.toString('latin1', at + 4, at + 8));
    if (types.at(-1) === 'IDAT') data.push(bytes.subarray(at + 8, end));
    at = end + 4;
  }
  if (at !== bytes.length || types[0] !== 'IHDR' || types.at(-1) !== 'IEND' || bytes.readUInt32BE(8) !== 13)
    return false;
  const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  // Bit depth, colour type, compression, filter method and interlacing.
  const channels = { '8,2,0,0,0': 3, '8,6,0,0,0': 4 }[bytes.subarray(24, 29).join()];
  if (!channels || width === 0 || height === 0) return false;
  try {
    const pixels = inflateSync(Buffer.concat(data));
    // Each row begins with the number of its filter, 0 to 4.
    const row = 1 + width * channels;
    return pixels.length === height * row && Array.from({ length: height }).every((_, y) => pixels[y * row] <= 4);
  } catch {
    return false;
  }
}

/** Refuses a rendered file of another spec or kind or that is no complete PNG, and a spec without a rendered file. */
export function checkRendered(rendered, specs) {
  const foreign = [...rendered.keys()].filter((name) => !LINUX.test(name) || !specs.includes(specOf(name)));
  if (foreign.length > 0) throw new Error(`rendered files of no named spec: ${foreign.join(', ')}`);
  const broken = [...rendered.keys()].filter((name) => !isCompletePng(rendered.get(name)));
  if (broken.length > 0) throw new Error(`rendered files that are no complete PNG: ${broken.join(', ')}`);
  const withFiles = new Set([...rendered.keys()].map(specOf));
  const silent = specs.filter((spec) => !withFiles.has(spec));
  if (silent.length > 0) throw new Error(`nothing rendered for ${silent.join(', ')}`);
}

/**
 * The changes from the committed files (name → bytes) to the rendered ones. `gateSpecs` is given when the run had no
 * names: then the linux files of a spec outside the gate go as well. A new file whose name differs from another one only
 * in case is refused: where the disk ignores case both are one file, and removing the old name would remove the new file.
 */
export function planChanges({ rendered, committed, specs, gateSpecs = null }) {
  const names = [...rendered.keys()].sort();
  const isOrphan = (name) => gateSpecs !== null && LINUX.test(name) && !gateSpecs.includes(specOf(name));
  const added = names.filter((name) => !committed.has(name));
  const others = [...committed.keys(), ...names];
  const twins = added.flatMap((name) => others.filter((other) => isTwin(name, other)).map((o) => `${o} and ${name}`));
  if (twins.length > 0) {
    throw new Error(
      `names that differ only in case, rename the screenshot or remove the old file: ${twins.join(', ')}`,
    );
  }
  return {
    added,
    changed: names.filter((name) => committed.has(name) && !committed.get(name).equals(rendered.get(name))),
    removed: [...committed.keys()]
      .filter((name) => (specs.includes(specOf(name)) ? !rendered.has(name) : isOrphan(name)))
      .sort(),
  };
}

// The wanted files of a directory (name → bytes). It follows no link: anything but a regular file is refused.
function readFiles(dir, isWanted = () => true) {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).filter(({ name }) => isWanted(name));
  const refused = entries.filter((entry) => !entry.isFile()).map(({ name }) => name);
  if (refused.length > 0) throw new Error(`links or directories in place of files: ${refused.join(', ')}`);
  return new Map(entries.map(({ name }) => [name, fs.readFileSync(path.join(dir, name))]));
}

// The committed baselines of the checkout, whose directories must be its own and no links to others.
function readBaselines(root) {
  let dir = root;
  for (const part of BASELINE_DIR.split('/')) {
    dir = path.join(dir, part);
    if (!fs.lstatSync(dir).isDirectory()) throw new Error(`a link or a file in place of the directory ${dir}`);
  }
  return readFiles(dir, (name) => LINUX.test(name) || DARWIN.test(name));
}

// Every new file is written beside its place first, so an error there (a full disk) leaves every baseline as it was.
// A rename replaces a file whole and never writes into the old one. Only temporary files this run made are removed; the
// ones of a killed run stay and are in .gitignore.
function applyChanges(dir, { added, changed, removed }, rendered) {
  const files = [...added, ...changed].map((name) => ({
    target: path.join(dir, name),
    temporary: path.join(dir, `.${name}.${process.pid}.tmp`),
    bytes: rendered.get(name),
  }));
  const own = [];
  try {
    for (const { temporary, bytes } of files) {
      const file = fs.openSync(temporary, 'wx');
      own.push(temporary);
      try {
        fs.writeFileSync(file, bytes, { flush: true });
      } finally {
        fs.closeSync(file);
      }
    }
    try {
      for (const { temporary, target } of files) fs.renameSync(temporary, target);
      for (const name of removed) fs.rmSync(path.join(dir, name));
    } catch (failure) {
      throw new Error(`stopped while replacing files, see git status for the changed ones: ${failure.message}`);
    }
  } finally {
    for (const temporary of own) fs.rmSync(temporary, { force: true });
  }
}

function render({ args, root, spawn, log }) {
  const e2e = path.join(root, 'e2e');
  const gateSpecs = gate.gateSpecs(e2e, gate.liveBackendSpecs(path.join(e2e, 'visual/live-backend-specs.json')));
  const specs = selectSpecs(args, gateSpecs);
  readBaselines(root); // A link is refused before the long run, and once more after it.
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

    const committed = readBaselines(root);
    const whole = args.names.length === 0 ? gateSpecs : null;
    const { added, changed, removed } = planChanges({ rendered, committed, specs, gateSpecs: whole });
    applyChanges(path.join(root, BASELINE_DIR), { added, changed, removed }, rendered);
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
