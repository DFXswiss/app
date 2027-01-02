// One part of the Jest tests of PR CI (.github/workflows/pr.yml, the jobs `Unit tests, part <i> of <n>`), so that the
// parts run side by side and the run ends within the limit of docs/ci-workflows.md.
//
//   MODE=full|changed|none FILES='<changed files>' node scripts/checks/jest-part.mjs <i>/<n>
//
// Jest 27 has no --shard. So every part lists the whole suite (--listTests), deals it out in the same way and runs those
// of its own share that the scope has (all, or with --findRelatedTests those of a reduced run). The shares are disjoint
// and together the whole suite, and a test file has the same part whatever the scope: should two parts ever see another
// scope, for example because the API answered only one of them, each still runs all of its share, and no test is left
// out. A list that cannot be read, a suite without a test and a test of the scope outside the suite fail the part (fail
// closed). A part whose share has no test of a reduced run passes.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { weightOf } from '../jest/test-weight.js';

// Loading the app costs a test file about as much as this many bytes of tests.
const BASE_WEIGHT = 20_000;

// Deals the files out to n parts: the heaviest first, each to the lightest part so far. The same files give the same
// parts on every runner, whatever their order.
export function dealOut(files, n) {
  const parts = Array.from({ length: n }, () => ({ weight: 0, files: [] }));
  const sorted = [...files].sort((a, b) => b.size - a.size || (a.file < b.file ? -1 : 1));
  for (const { file, size } of sorted) {
    const lightest = parts.reduce((least, part) => (part.weight < least.weight ? part : least));
    lightest.files.push(file);
    lightest.weight += size + BASE_WEIGHT;
  }
  return parts.map((part) => part.files);
}

// The part `<i>/<n>` as numbers, i from 1 to n.
export function parsePart(text) {
  const match = /^([1-9])\/([1-9])$/.exec(text);
  const [i, n] = match ? [Number(match[1]), Number(match[2])] : [0, 0];
  if (i < 1 || i > n) throw new Error(`The part must be <i>/<n> with 1 <= i <= n <= 9, not '${text}'.`);
  return { i, n };
}

// Starts Jest through the package script `test`, as a person does.
/* node:coverage disable */
const jest = (args, stdio) =>
  spawnSync('npm', ['test', '--silent', '--', ...args], { encoding: 'utf8', stdio, maxBuffer: 64 * 1024 * 1024 });
/* node:coverage enable */

// The test files Jest lists for these arguments: `--listTests --json` prints one JSON array on a line of its own.
function listTests(start, scope) {
  const { status, stdout } = start(['--listTests', '--json', ...scope], ['ignore', 'pipe', 'inherit']);
  if (status !== 0) throw new Error(`Jest could not list the tests (exit ${status}).`);
  const line = stdout.split('\n').find((text) => text.startsWith('['));
  if (line === undefined) throw new Error('Jest printed no list of tests.');
  return JSON.parse(line);
}

// Runs the part and returns the exit code. `start` starts Jest with arguments, `size` gives the weight of a file
// (scripts/jest/test-weight.js).
export function runPart(
  part,
  { MODE: mode, FILES: changed = '' },
  { start = jest, size = weightOf, log = console.log } = {},
) {
  const { i, n } = parsePart(part);
  if (mode === 'none') {
    log('Nothing to test: the change touches only paths that no Jest test reads, or main carries release evidence.');
    return 0;
  }
  if (mode !== 'full' && mode !== 'changed') throw new Error(`Unknown scope mode: '${mode}'.`);
  const related = changed.split(' ').filter(Boolean);
  if (mode === 'changed' && related.length === 0) throw new Error('A reduced run without a changed file.');

  const suite = listTests(start, []);
  if (suite.length === 0) throw new Error('The suite has no test.');
  const files = suite.map((file) => ({ file, size: size(file) }));
  const share = new Set(dealOut(files, n)[i - 1]);
  const scope = mode === 'full' ? suite : listTests(start, ['--findRelatedTests', ...related, '--passWithNoTests']);
  const foreign = scope.filter((file) => !suite.includes(file));
  if (foreign.length > 0) throw new Error(`Tests of the scope outside the suite: ${foreign.join(', ')}`);

  const own = scope.filter((file) => share.has(file));
  log(`Part ${i} of ${n}: ${own.length} of the ${scope.length} test files of the scope (${mode}).`);
  if (own.length === 0) return 0;
  // A signal leaves no exit code: that is a failure too.
  const order = '--testSequencer=./scripts/jest/slowest-first.js';
  return start(['--maxWorkers=100%', order, '--runTestsByPath', ...own], 'inherit').status ?? 1;
}

/* node:coverage disable */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = runPart(process.argv[2], process.env);
  } catch (error) {
    console.log(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
/* node:coverage enable */
