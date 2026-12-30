import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  BASELINE_DIR,
  IMAGE_FILE,
  USAGE,
  checkRendered,
  dockerArgs,
  fileArgument,
  main,
  parseArgs,
  planChanges,
  runEntry,
  selectSpecs,
  specOf,
} from './render.mjs';

const SHOT = "import { expect, test } from './visual/fixtures';\nawait expect(page).toHaveScreenshot('x.png');\n";
const GATE = ['a.spec.ts', 'b.spec.ts', 'x-a.spec.ts'];
const png = (spec, shot = '1') => `${spec}-${shot}-chromium-linux.png`;
const filesOf = (files) => new Map(Object.entries(files).map(([name, text]) => [name, Buffer.from(text)]));

test('parseArgs reads names and a part, and refuses anything else', () => {
  assert.deepEqual(parseArgs([]), { names: [], part: null });
  assert.deepEqual(parseArgs(['a.spec.ts', '--part', '2/3', 'b.spec.ts']), {
    names: ['a.spec.ts', 'b.spec.ts'],
    part: { number: 2, of: 3 },
  });
  for (const args of [
    ['--part'],
    ['--part', '0/3'],
    ['--part', '4/3'],
    ['--part', '1/2', '--part', '2/2'],
    ['--all'],
    ['-h'],
  ]) {
    assert.equal(parseArgs(args), null, args.join(' '));
  }
});

test('selectSpecs takes the named specs or the whole gate', () => {
  assert.deepEqual(selectSpecs({ names: [], part: null }, GATE), GATE);
  assert.deepEqual(selectSpecs({ names: ['x-a.spec.ts', 'a.spec.ts', 'a.spec.ts'], part: null }, GATE), [
    'a.spec.ts',
    'x-a.spec.ts',
  ]);
  assert.throws(
    () => selectSpecs({ names: ['../a.spec.ts', 'a.spec.ts', 'live.spec.ts'], part: null }, GATE),
    /no spec of the visual gate .*: \.\.\/a\.spec\.ts, live\.spec\.ts$/,
  );
});

test('the parts hold every spec exactly once, and an empty part is refused', () => {
  const part = (number, of) => selectSpecs({ names: [], part: { number, of } }, GATE);
  assert.deepEqual(part(1, 2), ['a.spec.ts', 'x-a.spec.ts']);
  assert.deepEqual(part(2, 2), ['b.spec.ts']);
  assert.throws(() => part(4, 4), /no spec to render in this part/);
});

test('specOf and fileArgument tell a spec from one whose name ends like it', () => {
  assert.equal(specOf(png('x-a.spec.ts')), 'x-a.spec.ts');
  assert.equal(specOf('manual.png'), undefined);
  const selected = new RegExp(fileArgument('a.spec.ts'));
  assert.ok(selected.test('/work/e2e/a.spec.ts'));
  for (const other of ['/work/e2e/x-a.spec.ts', '/work/e2e/a.spec.tsx', '/work/e2e/a-spec.ts']) {
    assert.ok(!selected.test(other), other);
  }
});

test('the container renders into an empty directory and sees the committed baselines read-only', () => {
  const args = dockerArgs({ root: '/repo', image: 'play@sha256:1', renderedDir: '/tmp/r', specs: ['a.spec.ts'] });
  const mounts = args.filter((_, index) => args[index - 1] === '-v');
  assert.deepEqual(mounts, [
    '/repo:/work',
    '/work/node_modules',
    `/tmp/r:/work/${BASELINE_DIR}`,
    `/repo/${BASELINE_DIR}:/committed:ro`,
  ]);
  assert.equal(args[args.indexOf('--platform') + 1], 'linux/arm64');
  assert.deepEqual(args.slice(args.indexOf('play@sha256:1') + 1, -3), ['bash', '-c']);
  assert.match(args.at(-3), /--update-snapshots=all "\$@" && .*keep-matching\.config\.ts$/);
  assert.deepEqual(args.slice(-2), ['render', '/e2e/a\\.spec\\.ts$']);
});

test('checkRendered refuses files of another spec or kind and a spec without a file', () => {
  checkRendered(filesOf({ [png('a.spec.ts')]: '1' }), ['a.spec.ts']);
  for (const name of [png('b.spec.ts'), 'a.spec.ts-1-chromium-darwin.png', 'notes.txt']) {
    assert.throws(() => checkRendered(filesOf({ [name]: '1' }), ['a.spec.ts']), /of no named spec/, name);
  }
  assert.throws(
    () => checkRendered(filesOf({ [png('a.spec.ts')]: '1' }), ['a.spec.ts', 'b.spec.ts']),
    /nothing rendered for b\.spec\.ts/,
  );
});

test('planChanges adds, changes and removes only what belongs to the run', () => {
  const rendered = filesOf({
    [png('a.spec.ts', 'same')]: 's',
    [png('a.spec.ts', 'new')]: 'n',
    [png('a.spec.ts')]: '2',
  });
  const committed = filesOf({
    [png('a.spec.ts', 'same')]: 's',
    [png('a.spec.ts')]: '1',
    [png('a.spec.ts', 'untaken')]: 'u',
    'a.spec.ts-1-chromium-darwin.png': 'd',
    [png('b.spec.ts')]: 'b',
    [png('gone.spec.ts')]: 'g',
    'live.spec.ts-1-chromium-darwin.png': 'l',
  });
  const named = planChanges({ rendered, committed, specs: ['a.spec.ts'] });
  assert.deepEqual(named, {
    added: [png('a.spec.ts', 'new')],
    changed: [png('a.spec.ts')],
    removed: ['a.spec.ts-1-chromium-darwin.png', png('a.spec.ts', 'untaken')],
  });
  const whole = planChanges({ rendered, committed, specs: ['a.spec.ts'], gateSpecs: GATE });
  assert.deepEqual(whole.removed, [...named.removed, png('gone.spec.ts')]);
});

// A checkout with the gate specs of GATE, a live-backend spec and some committed baselines.
function checkout(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-render-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  for (const name of [...GATE, 'live.spec.ts']) write(`e2e/${name}`, SHOT);
  write('e2e/visual/live-backend-specs.json', '[{ "file": "live.spec.ts", "reason": "r" }]');
  write(IMAGE_FILE, '{ "image": "play@sha256:1" }');
  for (const name of [png('a.spec.ts'), png('b.spec.ts'), png('gone.spec.ts')]) write(`${BASELINE_DIR}/${name}`, 'old');
  write(`${BASELINE_DIR}/notes.txt`, 'kept');
  return root;
}

// Docker as main() calls it: its architecture, then a run that writes `files` into the directory for the rendered ones.
function docker(files, { arch = 'arm64\n', status = 0 } = {}) {
  const dirs = [];
  const spawn = (command, args) => {
    assert.equal(command, 'docker');
    if (args[0] === 'version') return { stdout: arch };
    const dir = args.find((arg) => arg.endsWith(`:/work/${BASELINE_DIR}`)).split(':')[0];
    assert.deepEqual(fs.readdirSync(dir), []);
    dirs.push(dir);
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
    return { status };
  };
  return { spawn, dirs };
}

function start(args, root, spawn) {
  const out = [];
  const err = [];
  const code = main(args, { root, spawn, log: (line) => out.push(line), error: (line) => err.push(line) });
  return { code, out, err };
}

const baselines = (root) => {
  const dir = path.join(root, BASELINE_DIR);
  return Object.fromEntries(fs.readdirSync(dir).map((name) => [name, fs.readFileSync(path.join(dir, name), 'utf8')]));
};

test('a run of one spec changes only its baselines and lists them', (t) => {
  const root = checkout(t);
  const { spawn, dirs } = docker({ [png('a.spec.ts')]: 'new', [png('a.spec.ts', '2')]: 'more' });
  const { code, out, err } = start(['a.spec.ts'], root, spawn);
  assert.deepEqual([code, err], [0, []]);
  assert.deepEqual(out, [
    'rendering 1 of 3 specs: a.spec.ts',
    `added: ${BASELINE_DIR}/${png('a.spec.ts', '2')}`,
    `changed: ${BASELINE_DIR}/${png('a.spec.ts')}`,
    '1 added, 1 changed, 0 removed, 0 kept',
  ]);
  assert.deepEqual(baselines(root), {
    [png('a.spec.ts')]: 'new',
    [png('a.spec.ts', '2')]: 'more',
    [png('b.spec.ts')]: 'old',
    [png('gone.spec.ts')]: 'old',
    'notes.txt': 'kept',
  });
  assert.ok(!fs.existsSync(dirs[0]), 'the temporary directory is gone');
});

test('a run without names also removes the baselines of a spec that is gone', (t) => {
  const root = checkout(t);
  const { code, out } = start([], root, docker(Object.fromEntries(GATE.map((spec) => [png(spec), 'old']))).spawn);
  assert.equal(code, 0);
  assert.equal(out.at(-2), `removed: ${BASELINE_DIR}/${png('gone.spec.ts')}`);
  assert.equal(out.at(-1), '1 added, 0 changed, 1 removed, 2 kept');
  assert.ok(!(png('gone.spec.ts') in baselines(root)));
});

test('an error changes no baseline and leaves no temporary directory', (t) => {
  const root = checkout(t);
  const before = baselines(root);
  const rendered = { [png('a.spec.ts')]: 'new' };
  for (const [args, { spawn, dirs }, reason] of [
    [['live.spec.ts'], docker(rendered), /no spec of the visual gate/],
    [['a.spec.ts'], docker(rendered, { arch: 'amd64\n' }), /Docker on an arm64 machine/],
    [['a.spec.ts'], docker(rendered, { arch: null }), /Docker on an arm64 machine/],
    [['a.spec.ts'], docker(rendered, { status: 1 }), /the container failed/],
    [['a.spec.ts', 'b.spec.ts'], docker(rendered), /nothing rendered for b\.spec\.ts/],
  ]) {
    const { code, err } = start(args, root, spawn);
    assert.equal(code, 1);
    assert.match(err.join('\n'), reason);
    assert.deepEqual(baselines(root), before);
    for (const dir of dirs) assert.ok(!fs.existsSync(dir));
  }
});

test('a wrong call prints the usage', () => {
  assert.deepEqual(start(['--all'], '/none', assert.fail), { code: 2, out: [], err: [USAGE] });
});

test('runEntry runs main only as the entry point and sets the exit code', () => {
  assert.equal(runEntry(undefined), null);
  assert.equal(runEntry('/elsewhere.mjs'), null);
  const processRef = {};
  const run = (argv) => argv.length;
  assert.equal(runEntry(new URL('./render.mjs', import.meta.url).pathname, run, ['x', 'y'], processRef), 2);
  assert.equal(processRef.exitCode, 2);
});
