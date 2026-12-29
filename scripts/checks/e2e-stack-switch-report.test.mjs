// The switch report of a whole full-stack run (e2e-stack/scripts/switch-report.mjs), run as the workflow runs it, over
// small reports in the form of Playwright's JSON reporter. The step "Check the front-api switch set of the full-stack
// harness" of .github/workflows/pr.yml runs them: its file e2e-stack-front-api-feature-env.test.mjs imports this one.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../e2e-stack/scripts/switch-report.mjs', import.meta.url));
const SETS = { test: { always: true, differs: true }, prd: { always: true, differs: false } };

/** One case of a report; `followed` are the descriptions of its switch annotations, `more` its other annotations. */
const caseOf = (title, followed, status = 'expected', more = []) => ({
  title,
  file: 'a.spec.ts',
  tests: [
    {
      status,
      annotations: more,
      results: [{ annotations: [...followed.map((description) => ({ type: 'switch', description })), ...more] }],
    },
  ],
});

function run(set, specs, shards) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-report-'));
  try {
    for (const [name, content] of Object.entries(SETS))
      fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(content));
    const report = { suites: [{ title: 'a.spec.ts', file: 'a.spec.ts', suites: [{ title: 'group', specs }] }] };
    fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report));
    const summary = path.join(dir, 'summary.md');
    // The downloaded artifacts of the shards: per shard the files of its blob report, or none.
    for (const [index, files] of (shards?.files ?? []).entries()) {
      const blobs = path.join(dir, 'shards', `e2e-shard-${index + 1}`, 'blob-report');
      if (files) fs.mkdirSync(blobs, { recursive: true });
      for (const file of files ?? []) fs.writeFileSync(path.join(blobs, file), '');
    }
    const shardEnv = shards ? { SHARDS_DIR: path.join(dir, 'shards'), SHARDS: shards.count } : {};
    const { status, stdout } = spawnSync(process.execPath, [script, path.join(dir, 'report.json'), set, dir], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, GITHUB_STEP_SUMMARY: summary, ...shardEnv },
    });
    assert.equal(fs.readFileSync(summary, 'utf8'), stdout);
    return { status, stdout };
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}

const skip = (description) => [{ type: 'skip', ...(description ? { description } : {}) }];

test('the switch report lists the cases per position and passes with a listed skip and a pending case', () => {
  const { status, stdout } = run('prd', [
    caseOf('one', ['differs=off', 'wallet-api:feature=on', 'dfx-api:summary (route)=off for a customer']),
    caseOf('two', ['differs=off']),
    caseOf('three', ['wallet-api:feature=off'], 'skipped', skip('wallet-api has feature off')),
    caseOf('four', [], 'skipped', [{ type: 'fixme' }]),
  ]);
  assert.equal(status, 0, stdout);
  for (const line of [
    '| `differs` | off | 2 |',
    '| `wallet-api:feature` | on | 1 |',
    '| `dfx-api:summary (route)` | off | 1 |',
    '- always',
    '- a.spec.ts › group › three: wallet-api has feature off',
    '- a.spec.ts › group › four',
  ])
    assert.ok(stdout.split('\n').includes(line), `${line}\n${stdout}`);
});

test('the switch report counts a runtime switch-off for no position', () => {
  const override = caseOf('one', ['always=off (runtime override)', 'differs=on']);
  const { status, stdout } = run('test', [override]);
  assert.equal(status, 0, stdout);
  assert.ok(!stdout.includes('`always`'), stdout);
  assert.ok(stdout.split('\n').includes('- always'), stdout);
  assert.equal(run('test', [caseOf('one', ['always=on', 'differs=off (runtime override)'])]).status, 1);

  // The fixtures record the position of the set, on, and the switch-off beside it.
  const beside = caseOf('two', ['differs=on'], 'expected', [
    { type: 'runtime-switch-off', description: 'differs=off' },
  ]);
  const both = run('test', [caseOf('one', ['differs=on']), beside]);
  assert.equal(both.status, 0, both.stdout);
  assert.ok(both.stdout.split('\n').includes('| `differs` | on | 1 |'), both.stdout);
  const alone = run('test', [beside]);
  assert.equal(alone.status, 1, alone.stdout);
  assert.ok(alone.stdout.includes('no case followed differs (on in test), in which the sets differ'), alone.stdout);
});

test('the switch report lists a shared case skipped while its app switch is off, and counts it for no position', () => {
  const reason = 'differs is off in this environment';
  const shared = { ...caseOf('two', ['differs=off'], 'skipped', skip(reason)), file: 'shared/b.spec.ts' };
  const { status, stdout } = run('prd', [caseOf('one', ['differs=off']), shared]);
  assert.equal(status, 0, stdout);
  assert.ok(stdout.split('\n').includes(`- b.spec.ts › group › two: ${reason}`), stdout);
  assert.ok(stdout.split('\n').includes('| `differs` | off | 1 |'), stdout);
  const alone = run('prd', [shared]);
  assert.equal(alone.status, 1, alone.stdout);
  assert.ok(alone.stdout.includes('no case followed differs (off in prd), in which the sets differ'), alone.stdout);
});

test('the switch report fails when a shard delivered no blob report', () => {
  const specs = [caseOf('one', ['differs=on'])];
  const blob = ['report-1.zip'];
  const whole = run('test', specs, { count: '2', files: [blob, blob] });
  assert.equal(whole.status, 0, whole.stdout);
  for (const files of [[blob], [blob, undefined], [blob, []], [blob, ['report.jsonl']]]) {
    const { status, stdout } = run('test', specs, { count: '2', files });
    assert.equal(status, 1, stdout);
    const line = '- shard 2 of 2 delivered no blob report: its cases are missing in this report';
    assert.ok(stdout.split('\n').includes(line), stdout);
  }
  const uncounted = run('test', specs, { count: '', files: [blob, blob] });
  assert.equal(uncounted.status, 1, uncounted.stdout);
  assert.ok(uncounted.stdout.includes("SHARDS is no number of shards: ''"), uncounted.stdout);
});

for (const [name, set, specs, error] of [
  ['no case', 'test', [], 'the report holds no case'],
  [
    'a failed case',
    'test',
    [caseOf('one', ['differs=on'], 'unexpected')],
    'a.spec.ts › group › one failed (unexpected)',
  ],
  [
    'a position the set does not have',
    'prd',
    [caseOf('one', ['differs=on'])],
    'a.spec.ts › group › one ran differs on, the set prd has it off',
  ],
  [
    'a switch the set does not hold',
    'test',
    [caseOf('one', ['differs=on', 'gone=on'])],
    'a.spec.ts › group › one follows gone, which the set test does not hold',
  ],
  [
    'an annotation without a position',
    'test',
    [caseOf('one', ['differs=on', 'always'])],
    "a.spec.ts › group › one: the switch annotation 'always' names no position",
  ],
  [
    'a switch in which the sets differ that no case follows',
    'prd',
    [caseOf('one', ['always=on'])],
    'no case followed differs (off in prd), in which the sets differ',
  ],
  [
    'a case skipped while its app switch is off',
    'prd',
    [caseOf('one', ['differs=off']), caseOf('two', ['differs=off'], 'skipped', skip('differs is off'))],
    'a.spec.ts › group › two was skipped while differs is off: it proves nothing of it',
  ],
  [
    'a case skipped without a reason',
    'test',
    [caseOf('one', ['differs=on']), caseOf('two', [], 'skipped', skip())],
    'a.spec.ts › group › two was skipped without a reason',
  ],
])
  test(`the switch report fails on ${name}`, () => {
    const { status, stdout } = run(set, specs);
    assert.equal(status, 1, stdout);
    const failures = stdout.slice(stdout.indexOf('**The switch report fails**:')).split('\n');
    assert.ok(failures.includes(`- ${error}`), stdout);
  });
