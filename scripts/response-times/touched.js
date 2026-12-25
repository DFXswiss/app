'use strict';

/*
 * Names the pages a change touches and says whether it renewed their rows in docs/response-times.csv; it measures
 * nothing. Both sides are commits, so it reads no file of the working tree.
 *
 *   node scripts/response-times/touched.js --base-ref <commit the branch forked from> [--head-ref <commit, HEAD>]
 *
 * Touched is a page that is new, whose route in src/App.tsx shows another screen than before, whose own file (that of
 * the screen of its route) changed or whose own file directly imports a changed file. A central file (CENTRAL, one more
 * than MAX_SCREENS screens import, or a frame src/App.tsx imports) touches no page; every changed one is only named.
 * Renewed is a row whose time is newer than that of the base and not in the future.
 *
 * Exit code: 0 every touched page is renewed (or none is touched), 1 at least one is not, 2 not judged.
 */

const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { importsOfSource, screensOfSource } = require('./routes');
const { ROOT, ROW, byPath } = require('./update');

const APP = 'src/App.tsx';
const LIST = 'docs/response-times.csv';
// The packages and the build, every file directly below src/ and the folders many pages share.
const CENTRAL =
  /^((package(-lock)?\.json|(config-overrides|postcss\.config|tailwind\.config)\.js)$|src\/([^/]+$|(config|contexts|dto|hooks|static|translations|types|util)\/))/;
const TEST = /(^|\/)__tests__\/|\.test\.tsx?$/;
const MAX_SCREENS = 3;
const ENDINGS = ['', '.tsx', '.ts', '.js', '/index.tsx', '/index.ts'];

const git = (root, ...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });

// The files of a commit: their names and, on demand, their text.
function readCommit(root, ref) {
  const commit = git(root, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).trim();
  const files = new Set(git(root, 'ls-tree', '-r', '-z', '--name-only', commit).split('\0'));
  return { commit, files, read: (file) => git(root, 'cat-file', 'blob', `${commit}:${file}`) };
}

// The file of the repository a module name stands for; undefined for a package.
function fileOf(files, from, module) {
  if (!module.startsWith('.') && !module.startsWith('src/')) return undefined;
  const base = module.startsWith('.') ? path.posix.join(path.posix.dirname(from), module) : module;
  return ENDINGS.map((ending) => base + ending).find((file) => files.has(file));
}

// Every page with its screens: the file and the exported name of each.
function pagesWithScreens({ files, read }) {
  const pages = new Map();
  for (const [page, screens] of screensOfSource(read(APP))) {
    const own = screens
      .map(({ module, screen }) => ({ file: fileOf(files, APP, module), screen }))
      .filter(({ file }) => file);
    if (!own.length) throw new Error(`the file of ${page} is not in the repository`);
    pages.set(page, own);
  }
  return pages;
}

// The files of the repository a file directly imports.
function importsOf({ files, read }, file) {
  const imports = importsOfSource(read(file)).map(({ module }) => fileOf(files, file, module));
  return new Set(imports.filter(Boolean));
}

// The touched pages with the reason of each, and the changed central files with the number of pages that import them.
function touchedPages(base, head, changed) {
  const before = pagesWithScreens(base);
  const shown = pagesWithScreens(head);
  const pages = new Map([...shown].map(([page, screens]) => [page, [...new Set(screens.map(({ file }) => file))]]));
  const used = new Map([...new Set([...pages.values()].flat())].map((file) => [file, importsOf(head, file)]));
  const screensWith = (file) => [...used.values()].filter((imports) => imports.has(file)).length;
  const isCentral = (file) => CENTRAL.test(file) || screensWith(file) > MAX_SCREENS;

  const touched = new Map();
  for (const [page, own] of pages) {
    const imported = own.flatMap((file) => [...used.get(file)]);
    const old = before.get(page);
    const other =
      old && shown.get(page).find((now) => !old.some((it) => it.file === now.file && it.screen === now.screen));
    const reason =
      (!old && 'new page') ||
      own.find((file) => changed.has(file)) ||
      (other && `now shows ${other.screen === 'default' ? '' : `${other.screen} of `}${other.file}`) ||
      imported.find((file) => changed.has(file) && !isCentral(file));
    if (reason) touched.set(page, reason);
  }

  const frames = importsOf(head, APP);
  const isFrame = (file) => frames.has(file) && !used.has(file) && !screensWith(file);
  const named = [...changed].filter((file) => !TEST.test(file) && (isCentral(file) || isFrame(file)));
  const pagesWith = (file) => [...pages.values()].filter((own) => own.some((name) => used.get(name).has(file))).length;
  return { central: new Map(named.map((file) => [file, pagesWith(file)])), touched };
}

// The time of each measured row; a line that is no row counts as no measurement.
function timesOf({ files, read }) {
  if (!files.has(LIST)) return new Map();
  const rows = read(LIST)
    .split('\n')
    .map((line) => ROW.exec(line));
  return new Map(rows.filter((row) => row?.[3]).map((row) => [row[1], row[3]]));
}

function judge(root, baseRef, headRef) {
  const base = readCommit(root, baseRef);
  const head = readCommit(root, headRef);
  const names = git(root, 'diff', '-z', '--no-renames', '--name-only', base.commit, head.commit);
  const { central, touched } = touchedPages(base, head, new Set(names.split('\0')));
  const [old, now] = [timesOf(base), timesOf(head)];
  const today = new Date().toISOString();
  const isRenewed = (page) => (now.get(page) ?? '') > (old.get(page) ?? '') && now.get(page) <= today;
  const due = [...touched.keys()].filter((page) => !isRenewed(page)).sort(byPath);
  return { central, due, touched };
}

function main(args, { root = ROOT, log = console.log } = {}) {
  const options = Object.fromEntries([[args[0], args[1]], ...(args.length > 2 ? [[args[2], args[3]]] : [])]);
  const { '--base-ref': base, '--head-ref': head = 'HEAD', ...others } = options;
  if (!base || !head || Object.keys(others).length || ![2, 4].includes(args.length)) {
    log('usage: touched.js --base-ref <commit> [--head-ref <commit>]');
    return 2;
  }

  let result;
  try {
    result = judge(root, base, head);
  } catch (error) {
    log(`Not judged: ${error.message}`);
    return 2;
  }

  const { central, due, touched } = result;
  log(`${touched.size} pages touched, ${due.length} of them without a newer time in ${LIST}`);
  for (const page of due) log(`- ${page} (${touched.get(page)})`);
  if (central.size) log('Central files, which touch no page (only named):');
  for (const [file, count] of central) log(`- ${file} (${count} pages import it)`);
  if (!due.length) return 0;
  log(`Measure them and commit the file: node scripts/response-times/measure.js ${due.map((p) => `'${p}'`).join(' ')}`);
  return 1;
}

module.exports = { judge, main };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
