import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { MAX_SPECS, PER_PART, SPEC, gateOf, main, parseSpecs, partsOf, runEntry } from './update-specs.mjs';

const SHOT =
  "import { expect, test } from './visual/fixtures';\ntest('x', async ({ page }) => {\n  await expect(page).toHaveScreenshot('x.png');\n});\n";

// A checkout with e2e/: gate specs a, b, x-a, a live-backend spec, a spec without a screenshot, a folder and a symlink.
function checkout() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-specs-'));
  const e2e = path.join(root, 'e2e');
  fs.mkdirSync(path.join(e2e, 'visual'), { recursive: true });
  for (const name of ['a.spec.ts', 'b.spec.ts', 'x-a.spec.ts', 'live.spec.ts'])
    fs.writeFileSync(path.join(e2e, name), SHOT);
  fs.writeFileSync(path.join(e2e, 'plain.spec.ts'), "test('y', () => {});\n");
  fs.mkdirSync(path.join(e2e, 'dir.spec.ts'));
  fs.symlinkSync(path.join(e2e, 'a.spec.ts'), path.join(e2e, 'link.spec.ts'));
  fs.writeFileSync(
    path.join(e2e, 'visual/live-backend-specs.json'),
    JSON.stringify([{ file: 'live.spec.ts', reason: 'r' }]),
  );
  return root;
}

test('SPEC takes bare lower-case spec names only', () => {
  for (const name of ['a.spec.ts', 'x-buy.spec.ts', 'eip5792-gasless-sell.spec.ts']) assert.ok(SPEC.test(name), name);
  for (const name of [
    'A.spec.ts',
    'a_b.spec.ts',
    'a.b.spec.ts',
    '-a.spec.ts',
    'e2e/a.spec.ts',
    '../a.spec.ts',
    'a.spec.tsx',
    'a.spec.ts\n',
    `${'a'.repeat(101)}.spec.ts`,
  ]) {
    assert.ok(!SPEC.test(name), name);
  }
  assert.ok(SPEC.test(`${'a'.repeat(100)}.spec.ts`));
});

test('gateOf reads the gate specs of a checkout', () => {
  assert.deepEqual(gateOf(checkout()), ['a.spec.ts', 'b.spec.ts', 'x-a.spec.ts']);
});

test('parseSpecs returns the names sorted and once, separated by spaces or commas', () => {
  const root = checkout();
  assert.deepEqual(parseSpecs(' x-a.spec.ts,a.spec.ts  a.spec.ts\tb.spec.ts,', root), {
    names: ['a.spec.ts', 'b.spec.ts', 'x-a.spec.ts'],
  });
});

test('parseSpecs refuses empty input, too many names, bad names, missing files and specs outside the gate', () => {
  const root = checkout();
  assert.match(parseSpecs(' , ', root).errors[0], /no spec file named/);
  const many = Array.from({ length: MAX_SPECS + 1 }, (_, index) => `s${index}.spec.ts`).join(' ');
  assert.match(parseSpecs(many, root).errors[0], new RegExp(`${MAX_SPECS + 1} spec files named, at most ${MAX_SPECS}`));
  const { errors } = parseSpecs(
    'e2e/a.spec.ts ../b.spec.ts gone.spec.ts dir.spec.ts link.spec.ts live.spec.ts plain.spec.ts a.spec.ts',
    root,
  );
  assert.deepEqual(errors, [
    '"../b.spec.ts" is no spec file name (a bare name of a-z, 0-9 and \'-\', ending in .spec.ts)',
    '"dir.spec.ts" is no file in e2e/ of this commit',
    '"e2e/a.spec.ts" is no spec file name (a bare name of a-z, 0-9 and \'-\', ending in .spec.ts)',
    '"gone.spec.ts" is no file in e2e/ of this commit',
    '"link.spec.ts" is no file in e2e/ of this commit',
    '"live.spec.ts" is no spec of the visual gate (it takes no screenshot, or e2e/visual/live-backend-specs.json lists it)',
    '"plain.spec.ts" is no spec of the visual gate (it takes no screenshot, or e2e/visual/live-backend-specs.json lists it)',
  ]);
});

test('parseSpecs reads the gate only once and only for an existing file', () => {
  const root = checkout();
  let calls = 0;
  const gateSpecs = () => {
    calls += 1;
    return ['a.spec.ts', 'b.spec.ts'];
  };
  assert.deepEqual(parseSpecs('gone.spec.ts', root, gateSpecs).errors.length, 1);
  assert.equal(calls, 0);
  assert.deepEqual(parseSpecs('a.spec.ts b.spec.ts', root, gateSpecs), { names: ['a.spec.ts', 'b.spec.ts'] });
  assert.equal(calls, 1);
});

test('partsOf splits the names into numbered parts of PER_PART', () => {
  assert.equal(PER_PART, 3);
  assert.deepEqual(partsOf(['a', 'b', 'c', 'd']), [
    { part: 1, specs: 'a b c' },
    { part: 2, specs: 'd' },
  ]);
  assert.deepEqual(partsOf(['a', 'b', 'c'], 2), [
    { part: 1, specs: 'a b' },
    { part: 2, specs: 'c' },
  ]);
  assert.equal(partsOf(Array.from({ length: MAX_SPECS }, (_, index) => String(index))).length, 5);
});

function capture() {
  const out = [];
  const err = [];
  return { out, err, io: { log: (line) => out.push(line), error: (line) => err.push(line) } };
}

test('main prints the output lines of the checked names', () => {
  const { out, err, io } = capture();
  assert.equal(main(['--root', checkout(), 'x-a.spec.ts b.spec.ts a.spec.ts, b.spec.ts'], io), 0);
  assert.deepEqual(err, []);
  assert.deepEqual(out, [
    'specs=a.spec.ts b.spec.ts x-a.spec.ts',
    'shards=1',
    'parts=[{"part":1,"specs":"a.spec.ts b.spec.ts x-a.spec.ts"}]',
  ]);
});

test('main names every refusal on stderr and prints nothing to stdout', () => {
  const { out, err, io } = capture();
  assert.equal(main(['--root', checkout(), 'gone.spec.ts "x\ny"'], io), 1);
  assert.deepEqual(out, []);
  assert.deepEqual(err, [
    `::error::update-specs: "\\"x" is no spec file name (a bare name of a-z, 0-9 and '-', ending in .spec.ts)`,
    '::error::update-specs: "gone.spec.ts" is no file in e2e/ of this commit',
    `::error::update-specs: "y\\"" is no spec file name (a bare name of a-z, 0-9 and '-', ending in .spec.ts)`,
  ]);
});

test('main reports a refusal of gate.cjs as an error', () => {
  const { out, err, io } = capture();
  const gateSpecs = () => {
    throw new Error('Gate specs set no screenshot tolerance:\nb.spec.ts');
  };
  assert.equal(main(['--root', checkout(), 'a.spec.ts'], { ...io, gateSpecs }), 1);
  assert.deepEqual(out, []);
  assert.deepEqual(err, ['::error::update-specs: Gate specs set no screenshot tolerance:%0Ab.spec.ts']);
});

test('main refuses a call without --root <directory> <names>', () => {
  const root = checkout();
  for (const args of [
    [],
    ['--root', root],
    ['--dir', root, 'a.spec.ts'],
    ['--root', path.join(root, 'none'), 'a.spec.ts'],
  ]) {
    const { out, err, io } = capture();
    assert.equal(main(args, io), 2);
    assert.deepEqual(out, []);
    assert.deepEqual(err, ['usage: update-specs.mjs --root <checkout> <names>']);
  }
});

test('runEntry runs main only as the entry point and sets the exit code', () => {
  assert.equal(runEntry(undefined), null);
  assert.equal(runEntry('/elsewhere.mjs'), null);
  const self = new URL('./update-specs.mjs', import.meta.url).pathname;
  const processRef = { exitCode: undefined };
  const seen = [];
  const run = (argv) => {
    seen.push(argv);
    return 2;
  };
  assert.equal(runEntry(self, run, ['x'], processRef), 2);
  assert.deepEqual(seen, [['x']]);
  assert.equal(processRef.exitCode, 2);
});
