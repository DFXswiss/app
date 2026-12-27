'use strict';

// Run by e2e-stack/specs/test-runs.unit.spec.ts, so by the light checks of every pull request.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { main, parseSpecs } = require('./specs');

const SPECS = path.join(__dirname, 'specs.js');
const NO_NAME = `is no spec file name (a bare name of letters, digits, '.', '_' and '-', ending in .spec.ts, or shared/ and such a name)`;

// An app checkout with these spec files, and a file and a directory outside of e2e-stack/specs/.
function checkout(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-specs-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  fs.mkdirSync(path.join(root, 'e2e-stack/specs/shared'), { recursive: true });
  for (const file of files) fs.writeFileSync(path.join(root, 'e2e-stack/specs', file), '');
  fs.writeFileSync(path.join(root, 'e2e-stack/outside.spec.ts'), '');
  fs.mkdirSync(path.join(root, 'e2e-stack/specs/folder.spec.ts'));
  return root;
}

const call = (...args) => {
  const out = [];
  const err = [];
  const code = main(args, { log: (line) => out.push(line), error: (line) => err.push(line) });
  return { code, out, err };
};

test('names separated by spaces or commas give the list and the output lines of the workflow', (t) => {
  const root = checkout(t, ['buy-payment-chain.spec.ts', 'sell-payment-chain.spec.ts', 'a_b.1.spec.ts']);
  for (const text of [
    'buy-payment-chain.spec.ts sell-payment-chain.spec.ts',
    'buy-payment-chain.spec.ts,sell-payment-chain.spec.ts',
    '  buy-payment-chain.spec.ts ,\n sell-payment-chain.spec.ts, buy-payment-chain.spec.ts ',
  ]) {
    assert.deepEqual(parseSpecs(text, root), { names: ['buy-payment-chain.spec.ts', 'sell-payment-chain.spec.ts'] });
  }
  assert.deepEqual(call('--root', root, 'a_b.1.spec.ts buy-payment-chain.spec.ts'), {
    code: 0,
    out: ['specs=["a_b.1.spec.ts","buy-payment-chain.spec.ts"]', 'files=a_b.1.spec.ts buy-payment-chain.spec.ts'],
    err: [],
  });
});

test('a file of specs/shared/ is named shared/<name> and runs together with bare names', (t) => {
  const root = checkout(t, ['buy.spec.ts', 'shared/bank-transfer.spec.ts', 'shared/buy-signed-out.spec.ts']);
  assert.deepEqual(parseSpecs('buy.spec.ts,shared/bank-transfer.spec.ts shared/buy-signed-out.spec.ts', root), {
    names: ['buy.spec.ts', 'shared/bank-transfer.spec.ts', 'shared/buy-signed-out.spec.ts'],
  });
  assert.deepEqual(call('--root', root, 'shared/bank-transfer.spec.ts buy.spec.ts'), {
    code: 0,
    out: ['specs=["shared/bank-transfer.spec.ts","buy.spec.ts"]', 'files=shared/bank-transfer.spec.ts buy.spec.ts'],
    err: [],
  });
});

test('shared/ is the only folder, one level deep, and no other path form is taken', (t) => {
  const root = checkout(t, ['buy.spec.ts', 'shared/x.spec.ts']);
  fs.mkdirSync(path.join(root, 'e2e-stack/specs/shared/sub'));
  fs.writeFileSync(path.join(root, 'e2e-stack/specs/shared/sub/x.spec.ts'), '');
  fs.mkdirSync(path.join(root, 'e2e-stack/specs/other'));
  fs.writeFileSync(path.join(root, 'e2e-stack/specs/other/x.spec.ts'), '');
  for (const name of [
    'shared/sub/x.spec.ts',
    'other/x.spec.ts',
    '../x.spec.ts',
    'shared/../buy.spec.ts',
    'shared/..x.spec.ts',
    '/shared/x.spec.ts',
    'shared//x.spec.ts',
    'shared\\x.spec.ts',
    'shared/x.ts',
    'shared/',
    'shared',
    'Shared/x.spec.ts',
    './shared/x.spec.ts',
    'shared/.x.spec.ts',
  ]) {
    assert.deepEqual(parseSpecs(name, root).errors, [`${JSON.stringify(name)} ${NO_NAME}`], name);
  }
});

test('a shared/<name> that is missing, a directory or a symlink, and a gate spec of specs/shared/ are refused', (t) => {
  const root = checkout(t, ['shared/x.spec.ts']);
  fs.mkdirSync(path.join(root, 'e2e-stack/specs/shared/folder.spec.ts'));
  fs.symlinkSync(
    path.join(root, 'e2e-stack/specs/shared/x.spec.ts'),
    path.join(root, 'e2e-stack/specs/shared/link.spec.ts'),
  );
  fs.writeFileSync(path.join(root, 'e2e-stack/specs/shared/route-coverage.spec.ts'), '');
  fs.writeFileSync(path.join(root, 'e2e-stack/specs/shared/a.unit.spec.ts'), '');
  const { errors } = parseSpecs(
    'shared/x.spec.ts shared/missing.spec.ts shared/folder.spec.ts shared/link.spec.ts shared/route-coverage.spec.ts shared/a.unit.spec.ts',
    root,
  );
  assert.deepEqual(errors, [
    '"shared/missing.spec.ts" is no file in e2e-stack/specs/ of this app commit',
    '"shared/folder.spec.ts" is no file in e2e-stack/specs/ of this app commit',
    '"shared/link.spec.ts" is no file in e2e-stack/specs/ of this app commit',
    '"shared/route-coverage.spec.ts" is no spec of the browser project (route coverage and unit specs are not run alone)',
    '"shared/a.unit.spec.ts" is no spec of the browser project (route coverage and unit specs are not run alone)',
  ]);
});

test('a name that is no spec file name is refused before the files are looked at', (t) => {
  const root = checkout(t, ['buy.spec.ts']);
  for (const name of [
    'x.spec.ts;',
    '$(id).spec.ts',
    '`id`.spec.ts',
    '../a.spec.ts',
    '..spec.ts',
    'a..b.spec.ts',
    '.hidden.spec.ts',
    '-x.spec.ts',
    'e2e-stack/specs/buy.spec.ts',
    '/etc/passwd',
    'buy.spec.js',
    'buy.spec.ts.bak',
    'buy',
    "a'b.spec.ts",
    'a"b.spec.ts',
    'a|b.spec.ts',
  ]) {
    const { errors } = parseSpecs(name, root);
    assert.deepEqual(errors, [`${JSON.stringify(name)} ${NO_NAME}`], name);
  }
});

test('a shell command in the input is split and every piece is refused, none is run', (t) => {
  const root = checkout(t, ['x.spec.ts']);
  const { code, out, err } = call('--root', root, 'x.spec.ts; rm -rf /');
  assert.equal(code, 1);
  assert.deepEqual(out, []);
  assert.deepEqual(err, [
    `::error::specs: "x.spec.ts;" ${NO_NAME}`,
    `::error::specs: "rm" ${NO_NAME}`,
    `::error::specs: "-rf" ${NO_NAME}`,
    `::error::specs: "/" ${NO_NAME}`,
  ]);
});

test('an unknown file, a directory, a file outside of the specs and a spec of the gate project are refused', (t) => {
  const root = checkout(t, ['buy.spec.ts', 'route-coverage.spec.ts', 'pdf-text.unit.spec.ts']);
  fs.symlinkSync(path.join(root, 'e2e-stack/outside.spec.ts'), path.join(root, 'e2e-stack/specs/link.spec.ts'));
  const { errors } = parseSpecs(
    'buy.spec.ts gone.spec.ts folder.spec.ts link.spec.ts route-coverage.spec.ts pdf-text.unit.spec.ts',
    root,
  );
  assert.deepEqual(errors, [
    '"gone.spec.ts" is no file in e2e-stack/specs/ of this app commit',
    '"folder.spec.ts" is no file in e2e-stack/specs/ of this app commit',
    '"link.spec.ts" is no file in e2e-stack/specs/ of this app commit',
    '"route-coverage.spec.ts" is no spec of the browser project (route coverage and unit specs are not run alone)',
    '"pdf-text.unit.spec.ts" is no spec of the browser project (route coverage and unit specs are not run alone)',
  ]);
});

test('an input without a name is refused', (t) => {
  const root = checkout(t, []);
  for (const text of ['', ' ', ' , ,\n']) {
    assert.deepEqual(call('--root', root, text), {
      code: 1,
      out: [],
      err: ['::error::specs: no spec file named: give file names of e2e-stack/specs/, or leave specs empty'],
    });
  }
});

test('refuses an unknown call', (t) => {
  const root = checkout(t, ['buy.spec.ts']);
  const usage = { code: 2, out: [], err: ['usage: specs.js [--visual] --root <app checkout> <names>'] };
  for (const args of [
    [],
    ['--root', root],
    ['--root', root, 'buy.spec.ts', 'more'],
    ['--visual', '--root', root],
    ['--visual', '--root', root, 'buy.spec.ts', 'more'],
    ['--visual', '--dir', root, 'buy.spec.ts'],
    ['--dir', root, 'buy.spec.ts'],
    ['--root', path.join(root, 'gone'), 'buy.spec.ts'],
    ['--root', path.join(root, 'e2e-stack/outside.spec.ts'), 'buy.spec.ts'],
  ]) {
    assert.deepEqual(call(...args), usage, args.join(' '));
  }
});

// An app checkout with these files directly in e2e/ and the list of the specs that need a live backend.
const GATE_SOURCE =
  "import { test } from './visual/fixtures';\ntest('x', async ({ page }) => expect(page).toHaveScreenshot('x.png'));\n";
function visualCheckout(t, files, live = [{ file: 'live.spec.ts', reason: 'needs the API' }]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-visual-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  fs.mkdirSync(path.join(root, 'e2e/visual'), { recursive: true });
  for (const [file, source] of Object.entries(files)) fs.writeFileSync(path.join(root, 'e2e', file), source);
  if (live) fs.writeFileSync(path.join(root, 'e2e/visual/live-backend-specs.json'), JSON.stringify(live));
  return root;
}
const VISUAL_NAME = `is no spec file name (a bare name of letters, digits, '.', '_' and '-', ending in .spec.ts)`;

test('--visual takes the gate specs of e2e/ and gives the same output lines', (t) => {
  const root = visualCheckout(t, { 'kyc.spec.ts': GATE_SOURCE, 'buy.spec.ts': GATE_SOURCE });
  assert.deepEqual(parseSpecs('kyc.spec.ts, buy.spec.ts kyc.spec.ts', root, 'visual'), {
    names: ['kyc.spec.ts', 'buy.spec.ts'],
  });
  assert.deepEqual(call('--visual', '--root', root, 'buy.spec.ts'), {
    code: 0,
    out: ['specs=["buy.spec.ts"]', 'files=buy.spec.ts'],
    err: [],
  });
});

test('--visual refuses a path, a missing file, a symlink and a spec outside the gate', (t) => {
  const root = visualCheckout(t, {
    'kyc.spec.ts': GATE_SOURCE,
    'live.spec.ts': GATE_SOURCE,
    'plain.spec.ts': "test('x', async () => {});\n",
  });
  fs.writeFileSync(path.join(root, 'e2e/visual/inner.spec.ts'), GATE_SOURCE);
  fs.symlinkSync(path.join(root, 'e2e/kyc.spec.ts'), path.join(root, 'e2e/link.spec.ts'));
  for (const name of [
    'shared/kyc.spec.ts',
    'visual/inner.spec.ts',
    '../kyc.spec.ts',
    'e2e/kyc.spec.ts',
    '$(id).spec.ts',
  ]) {
    assert.deepEqual(parseSpecs(name, root, 'visual').errors, [`${JSON.stringify(name)} ${VISUAL_NAME}`], name);
  }
  assert.deepEqual(parseSpecs('gone.spec.ts link.spec.ts live.spec.ts plain.spec.ts kyc.spec.ts', root, 'visual'), {
    errors: [
      '"gone.spec.ts" is no file in e2e/ of this app commit',
      '"link.spec.ts" is no file in e2e/ of this app commit',
      '"live.spec.ts" is no spec of the visual gate (a spec of e2e/ that takes a screenshot, scripts/visual/gate.cjs)',
      '"plain.spec.ts" is no spec of the visual gate (a spec of e2e/ that takes a screenshot, scripts/visual/gate.cjs)',
    ],
  });
  assert.deepEqual(parseSpecs(' ', root, 'visual'), {
    errors: ['no spec file named: give file names of e2e/, or leave specs empty'],
  });
});

test('--visual refuses every name when the gate of the checkout cannot be read', (t) => {
  const root = visualCheckout(t, { 'kyc.spec.ts': GATE_SOURCE }, null);
  const { errors } = parseSpecs('kyc.spec.ts', root, 'visual');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^"kyc\.spec\.ts": the visual gate of this commit cannot be read: ".*ENOENT/);
});

test('started as a program it prints the output lines and ends with the code of the call', (t) => {
  const root = checkout(t, ['buy.spec.ts']);
  const good = spawnSync(process.execPath, [SPECS, '--root', root, 'buy.spec.ts'], { encoding: 'utf8' });
  assert.equal(good.status, 0);
  assert.equal(good.stdout, 'specs=["buy.spec.ts"]\nfiles=buy.spec.ts\n');
  const bad = spawnSync(process.execPath, [SPECS, '--root', root, '$(id).spec.ts'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, '');
  assert.match(bad.stderr, /^::error::specs: "\$\(id\)\.spec\.ts" is no spec file name/);
  assert.equal(spawnSync(process.execPath, [SPECS]).status, 2);
});
