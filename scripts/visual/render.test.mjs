import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import {
  BASELINE_DIR,
  IMAGE_FILE,
  USAGE,
  checkRendered,
  dockerArgs,
  fileArgument,
  isCompletePng,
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

const SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
function chunk(type, data = '') {
  const body = Buffer.concat([Buffer.from(type), Buffer.from(data)]);
  const bytes = Buffer.alloc(body.length + 8);
  bytes.writeUInt32BE(body.length - 4, 0);
  body.copy(bytes, 4);
  bytes.writeUInt32BE(crc32(body), body.length + 4);
  return bytes;
}
// The bytes of a complete PNG with `text` in place of its pixels (from byte 32 on), and that text again; other bytes are
// read as text.
const image = (text) => Buffer.concat([SIGNATURE, chunk('IHDR', 'size'), chunk('IDAT', text), chunk('IEND')]);
const textOf = (bytes) => (isCompletePng(bytes) ? bytes.subarray(32, -16) : bytes).toString();
// Files with the right names that are no complete PNG.
const BROKEN = {
  empty: Buffer.alloc(0),
  text: Buffer.from('no image at all'),
  'the signature alone': SIGNATURE,
  'cut in a chunk': image('new').subarray(0, 37),
  'without its end': image('new').subarray(0, -12),
  'cut in its end': image('new').subarray(0, -1),
  'with bytes after its end': Buffer.concat([image('new'), Buffer.from('x')]),
  'with a wrong checksum': image('new').fill('X', 32, 33),
  'without a header': Buffer.concat([SIGNATURE, chunk('IDAT', 'new'), chunk('IEND')]),
  'without pixels': Buffer.concat([SIGNATURE, chunk('IHDR', 'size'), chunk('IEND')]),
};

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
  checkRendered(filesOf({ [png('a.spec.ts')]: image('1') }), ['a.spec.ts']);
  for (const name of [png('b.spec.ts'), 'a.spec.ts-1-chromium-darwin.png', 'notes.txt']) {
    assert.throws(() => checkRendered(filesOf({ [name]: image('1') }), ['a.spec.ts']), /of no named spec/, name);
  }
  assert.throws(
    () => checkRendered(filesOf({ [png('a.spec.ts')]: image('1') }), ['a.spec.ts', 'b.spec.ts']),
    /nothing rendered for b\.spec\.ts/,
  );
});

test('isCompletePng takes only a whole PNG', () => {
  assert.ok(isCompletePng(image('new')));
  for (const [what, bytes] of Object.entries(BROKEN)) assert.ok(!isCompletePng(bytes), what);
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
  for (const spec of ['a.spec.ts', 'b.spec.ts', 'gone.spec.ts']) write(`${BASELINE_DIR}/${png(spec)}`, image('old'));
  write(`${BASELINE_DIR}/notes.txt`, 'kept');
  return root;
}

// Docker as main() calls it: its architecture, then a run that writes `files` (a text stands for its image) into the
// directory for the rendered ones and calls `during` with it.
function docker(files, { arch = 'arm64\n', status = 0, during = () => {} } = {}) {
  const dirs = [];
  const spawn = (command, args) => {
    assert.equal(command, 'docker');
    if (args[0] === 'version') return { stdout: arch };
    const dir = args.find((arg) => arg.endsWith(`:/work/${BASELINE_DIR}`)).split(':')[0];
    assert.deepEqual(fs.readdirSync(dir), []);
    dirs.push(dir);
    for (const [name, content] of Object.entries(files)) {
      fs.writeFileSync(path.join(dir, name), typeof content === 'string' ? image(content) : content);
    }
    during(dir);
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
  return Object.fromEntries(fs.readdirSync(dir).map((name) => [name, textOf(fs.readFileSync(path.join(dir, name)))]));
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

test('a rendered file that is no complete PNG changes and removes nothing', (t) => {
  const root = checkout(t);
  fs.writeFileSync(path.join(root, BASELINE_DIR, png('a.spec.ts', 'untaken')), image('old'));
  const before = baselines(root);
  for (const [what, bytes] of Object.entries(BROKEN)) {
    const { code, err } = start(['a.spec.ts'], root, docker({ [png('a.spec.ts')]: bytes }).spawn);
    assert.equal(code, 1, what);
    assert.match(err.join('\n'), /no complete PNG: a\.spec\.ts-1-chromium-linux\.png$/, what);
    assert.deepEqual(baselines(root), before, what);
  }
});

test('a link in place of a baseline is refused before the run, after it and among the rendered files', (t) => {
  const root = checkout(t);
  const before = baselines(root);
  const dir = path.join(root, BASELINE_DIR);
  const [own, other] = [png('a.spec.ts'), png('b.spec.ts')].map((name) => path.join(dir, name));
  const refused = (spawn) => {
    const { code, err } = start(['a.spec.ts'], root, spawn);
    assert.equal(code, 1);
    assert.match(err.join('\n'), /links or directories in place of files: a\.spec\.ts-1-chromium-linux\.png$/);
    assert.equal(textOf(fs.readFileSync(other)), 'old');
  };
  const link = (target) => {
    fs.rmSync(own);
    fs.symlinkSync(target, own);
  };
  refused(docker({ [png('a.spec.ts')]: 'new' }, { during: () => link(other) }).spawn);
  assert.equal(fs.readlinkSync(own), other);
  refused(assert.fail);
  link(path.join(root, 'nowhere.png'));
  refused(assert.fail);
  assert.ok(!fs.existsSync(path.join(root, 'nowhere.png')));

  fs.rmSync(own);
  fs.writeFileSync(own, image('old'));
  refused(docker({}, { during: (rendered) => fs.symlinkSync(other, path.join(rendered, png('a.spec.ts'))) }).spawn);
  assert.deepEqual(baselines(root), before);
});

test('a link in place of a directory above the baselines is refused', (t) => {
  for (const directory of [BASELINE_DIR, path.dirname(BASELINE_DIR)]) {
    const root = checkout(t);
    const before = baselines(root);
    const elsewhere = path.join(root, 'elsewhere');
    fs.renameSync(path.join(root, directory), elsewhere);
    fs.symlinkSync(elsewhere, path.join(root, directory));
    const { code, err } = start(['a.spec.ts'], root, assert.fail);
    assert.equal(code, 1);
    assert.equal(err.join('\n'), `render: a link or a file in place of the directory ${path.join(root, directory)}`);
    assert.deepEqual(baselines(root), before);
  }
});

test('a new baseline does not write into a file that has another name as well', (t) => {
  const root = checkout(t);
  const dir = path.join(root, BASELINE_DIR);
  fs.rmSync(path.join(dir, png('a.spec.ts')));
  fs.linkSync(path.join(dir, png('b.spec.ts')), path.join(dir, png('a.spec.ts')));
  assert.equal(start(['a.spec.ts'], root, docker({ [png('a.spec.ts')]: 'new' }).spawn).code, 0);
  assert.equal(baselines(root)[png('a.spec.ts')], 'new');
  assert.equal(baselines(root)[png('b.spec.ts')], 'old');
});

test('a full disk leaves every baseline as it was and no temporary file', (t) => {
  const root = checkout(t);
  fs.writeFileSync(path.join(root, BASELINE_DIR, png('a.spec.ts', 'untaken')), image('old'));
  const before = baselines(root);
  const { spawn } = docker(
    { [png('a.spec.ts')]: 'new', [png('a.spec.ts', '2')]: 'more' },
    {
      // The first file still fits, of the second only a part.
      during: () => {
        const write = fs.writeFileSync;
        let writes = 0;
        t.mock.method(fs, 'writeFileSync', (file, bytes, options) => {
          writes += 1;
          write(file, writes === 1 ? bytes : bytes.subarray(0, 10), options);
          if (writes > 1) throw new Error('ENOSPC: no space left on device, write');
        });
      },
    },
  );
  const { code, err } = start(['a.spec.ts'], root, spawn);
  assert.equal(fs.writeFileSync.mock.callCount(), 2);
  assert.deepEqual([code, err], [1, ['render: ENOSPC: no space left on device, write']]);
  assert.deepEqual(baselines(root), before);
});

test('an error while the files take their places names git status, and each baseline is whole', (t) => {
  const root = checkout(t);
  const { spawn } = docker({ [png('a.spec.ts')]: 'new', [png('a.spec.ts', '2')]: 'more' });
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to.endsWith(png('a.spec.ts'))) throw new Error('EIO: i/o error, rename');
    rename(from, to);
  });
  const { code, err } = start(['a.spec.ts'], root, spawn);
  assert.equal(code, 1);
  assert.match(err.join('\n'), /stopped while replacing files, see git status .*: EIO: i\/o error, rename$/);
  assert.deepEqual(baselines(root), {
    [png('a.spec.ts')]: 'old',
    [png('a.spec.ts', '2')]: 'more',
    [png('b.spec.ts')]: 'old',
    [png('gone.spec.ts')]: 'old',
    'notes.txt': 'kept',
  });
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
