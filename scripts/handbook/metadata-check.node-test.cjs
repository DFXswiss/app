'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { KNOWN_ORPHANS, checkMetadata, main, runEntry, screenshotSpecs } = require('./metadata-check.js');

const entry = (title = 'Kauf', description = 'Kaufprozess.') => ({ title, description });

function withRepo({ metadata, baselines = [], specs = {} }, run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-metadata-'));
  try {
    fs.mkdirSync(path.join(root, 'scripts/handbook'), { recursive: true });
    fs.writeFileSync(path.join(root, 'scripts/handbook/metadata.json'), JSON.stringify(metadata));
    fs.mkdirSync(path.join(root, 'e2e/screenshots/baseline'), { recursive: true });
    for (const name of baselines) fs.writeFileSync(path.join(root, 'e2e/screenshots/baseline', name), '');
    for (const [name, text] of Object.entries(specs)) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), text);
    }
    return run(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function collect() {
  const lines = { log: [], error: [] };
  return { lines, log: (line) => lines.log.push(line), error: (line) => lines.error.push(line) };
}

test('the PR workflow runs this check and its tests at full coverage on every pull request', () => {
  const workflow = fs.readFileSync(path.join(__dirname, '../../.github/workflows/pr.yml'), 'utf8');
  const start = workflow.indexOf('      - name: Check handbook metadata\n');
  assert.ok(start >= 0, 'pr.yml has the step "Check handbook metadata"');
  const lint = workflow.indexOf('\n  lint:\n');
  const build = workflow.indexOf('\n  build:\n');
  assert.ok(lint < start && start < build, 'the step belongs to the lint job, which every pull request runs');
  const stepText = workflow.slice(start, workflow.indexOf('\n      - name:', start + 1));
  assert.doesNotMatch(stepText, /\n {8}if:/, 'the step has no condition');
  for (const flag of ['lines', 'branches', 'functions'])
    assert.match(stepText, new RegExp(`--test-coverage-${flag}=100`));
  for (const file of ['groups.js', 'metadata-check.js']) {
    assert.match(stepText, new RegExp(`--test-coverage-include='scripts/handbook/${file.replace('.', '\\.')}'`));
  }
  assert.match(stepText, /scripts\/handbook\/groups\.node-test\.cjs scripts\/handbook\/metadata-check\.node-test\.cjs/);
  assert.match(stepText, /\n {10}node scripts\/handbook\/metadata-check\.js\n/);
});

test('complete metadata has no problem; "docs" is not a screenshot group', () => {
  const problems = checkMetadata({
    metadata: { buy: entry(), docs: { 'README.md': { title: 'Readme' } } },
    groups: new Set(['buy']),
    specs: new Set(['buy']),
    knownOrphans: [],
  });
  assert.deepEqual(problems, []);
});

test('a screenshot group or a screenshot spec without an entry is reported', () => {
  const problems = checkMetadata({
    metadata: { buy: entry() },
    groups: new Set(['buy', 'sell']),
    specs: new Set(['buy', 'sell', 'swap']),
    knownOrphans: [],
  });
  assert.deepEqual(problems, [
    'screenshot group "sell" has no entry in scripts/handbook/metadata.json',
    'spec "swap.spec.ts" takes screenshots but has no entry in scripts/handbook/metadata.json',
  ]);
});

test('an entry without a title or description is reported', () => {
  const groups = new Set(['a', 'b', 'c', 'd']);
  const metadata = { a: null, b: 'Kauf', c: entry(' '), d: entry('Kauf', 3) };
  assert.deepEqual(checkMetadata({ metadata, groups, specs: new Set(), knownOrphans: [] }), [
    'entry "a" needs a non-empty "title" and "description"',
    'entry "b" needs a non-empty "title" and "description"',
    'entry "c" needs a non-empty "title" and "description"',
    'entry "d" needs a non-empty "title" and "description"',
  ]);
});

test('an orphaned entry fails unless it is a known orphan', () => {
  const metadata = { buy: entry(), sell: entry(), swap: entry() };
  assert.deepEqual(checkMetadata({ metadata, groups: new Set(['buy']), specs: new Set(), knownOrphans: ['swap'] }), [
    'entry "sell" has no screenshots: commit the baselines of its spec, or remove the entry',
  ]);
});

test('a known orphan that got its baselines or left the metadata must leave the list', () => {
  const metadata = { buy: entry() };
  assert.deepEqual(
    checkMetadata({ metadata, groups: new Set(['buy']), specs: new Set(), knownOrphans: ['buy', 'gone'] }),
    [
      '"buy" is no longer an orphan: remove it from KNOWN_ORPHANS in scripts/handbook/metadata-check.js',
      '"gone" is no longer an orphan: remove it from KNOWN_ORPHANS in scripts/handbook/metadata-check.js',
    ],
  );
});

test('the default known orphans are these five, and nothing else', () => {
  // Pinned on purpose: a name added to KNOWN_ORPHANS must change this test too, so the addition is
  // visible in the diff and needs the reviewer's written grant (CONTRIBUTING.md, "Handbook").
  assert.deepEqual(KNOWN_ORPHANS, [
    'compliance-bank-tx-return',
    'compliance-pending-merges',
    'support-kyc-file-transfer',
    'test-simulation',
    'wallet-sell-bank-account-dialog',
  ]);
  const metadata = Object.fromEntries(KNOWN_ORPHANS.map((key) => [key, entry()]));
  assert.deepEqual(checkMetadata({ metadata, groups: new Set(), specs: new Set(KNOWN_ORPHANS) }), []);
});

test('screenshotSpecs finds the specs directly under e2e/ that take screenshots', () => {
  withRepo(
    {
      metadata: {},
      specs: {
        'e2e/buy.spec.ts': "await expect(page).toHaveScreenshot('buy.png');",
        'e2e/sell.spec.ts': "expect(await page.screenshot()).toMatchSnapshot('sell.png');",
        'e2e/plain.spec.ts': "await page.goto('/');",
        'e2e/helper.ts': "await expect(page).toHaveScreenshot('x.png');",
        'e2e/nested.spec.ts/keep.txt': '',
        'e2e/nested/wallet.spec.ts': "await expect(page).toHaveScreenshot('w.png');",
      },
    },
    (root) => assert.deepEqual([...screenshotSpecs(root)].sort(), ['buy', 'sell']),
  );
  withRepo({ metadata: {} }, (root) => assert.deepEqual([...screenshotSpecs(root)], []));
});

test('screenshotSpecs finds nothing in a repository without e2e/', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-metadata-'));
  try {
    assert.deepEqual([...screenshotSpecs(root)], []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('main fails with one line per problem and passes a complete registration', () => {
  const metadata = Object.fromEntries(KNOWN_ORPHANS.map((key) => [key, entry()]));
  const baselines = ['buy.spec.ts-buy-01-chromium-darwin.png'];
  const specs = { 'e2e/buy.spec.ts': "await expect(page).toHaveScreenshot('buy-01.png');" };
  withRepo({ metadata, baselines, specs }, (root) => {
    const out = collect();
    assert.equal(main({ root, log: out.log, error: out.error }), 1);
    assert.deepEqual(out.lines.error, [
      'Handbook metadata is incomplete (1):',
      '  - screenshot group "buy" has no entry in scripts/handbook/metadata.json',
      'See "Handbook" in CONTRIBUTING.md.',
    ]);
  });
  withRepo({ metadata: { ...metadata, buy: entry() }, baselines, specs }, (root) => {
    const out = collect();
    assert.equal(main({ root, log: out.log, error: out.error }), 0);
    assert.deepEqual(out.lines.log, ['Handbook metadata covers all 1 screenshot groups.']);
  });
});

test('main checks this repository by default', () => {
  const out = collect();
  assert.equal(main({ log: out.log, error: out.error }), 0, out.lines.error.join('\n'));
});

test('runEntry runs main only for this file and sets the exit code', () => {
  const self = path.join(__dirname, 'metadata-check.js');
  assert.equal(runEntry(undefined), null);
  assert.equal(runEntry(path.join(__dirname, 'build.js')), null);
  const processRef = {};
  assert.equal(
    runEntry(self, () => 1, processRef),
    1,
  );
  assert.equal(processRef.exitCode, 1);
  const quiet = {};
  const original = console.log;
  console.log = () => {};
  try {
    assert.equal(runEntry(self, undefined, quiet), 0);
  } finally {
    console.log = original;
  }
  assert.equal(quiet.exitCode, 0);
});
