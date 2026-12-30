import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  BASELINE_DIR,
  PROTECTED_BRANCHES,
  batches,
  checkPartial,
  checkTarget,
  commitBatches,
  main,
  namedSpecs,
  planChanges,
  readCommitted,
  readShards,
  runEntry,
  specOf,
} from './commit-baselines.mjs';

const PNG = (tag) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(tag)]);
const A = 'a.spec.ts-one-chromium-linux.png';
const B = 'b.spec.ts-two-chromium-linux.png';

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'visual-commit-'));
}

const SHA = 'a'.repeat(40);
const TARGET = { EXPECTED_SHA: SHA, EXPECTED_BRANCH: 'feature' };

test('checkTarget accepts only the resolved commit and an unprotected branch', () => {
  const ok = { expectedSha: SHA, expectedBranch: 'feature', sha: SHA, branch: 'feature' };
  assert.doesNotThrow(() => checkTarget(ok));
  assert.throws(() => checkTarget({ ...ok, expectedSha: 'abc' }), /invalid expected commit: abc/);
  assert.throws(() => checkTarget({ ...ok, expectedSha: undefined }), /invalid expected commit/);
  assert.throws(() => checkTarget({ ...ok, expectedBranch: 'develop', branch: 'develop' }), /develop change only/);
  assert.throws(() => checkTarget({ ...ok, expectedBranch: '' }), /change only through a pull request/);
  assert.throws(() => checkTarget({ ...ok, branch: 'develop' }), /rendered develop@/);
  assert.throws(() => checkTarget({ ...ok, sha: 'b'.repeat(40) }), /not feature@a{40}/);
  assert.deepEqual(PROTECTED_BRANCHES, ['main', 'develop', 'staging']);
});

function shards(files = [[A], [B], [], []], { sha = SHA, branch = 'feature', bytes = {} } = {}) {
  const root = tmp();
  files.forEach((names, index) => {
    const dir = path.join(root, `visual-baselines-${index + 1}`);
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'sha.txt'), `${index === 3 && sha === 'split' ? 'other' : sha}\n`);
    fs.writeFileSync(path.join(dir, 'branch.txt'), `${branch}\n`);
    fs.writeFileSync(path.join(dir, 'written.txt'), names.join('\n'));
    for (const name of names) fs.writeFileSync(path.join(dir, 'files', name), bytes[name] ?? PNG(name));
  });
  fs.mkdirSync(path.join(root, 'unrelated'));
  return root;
}

// What actions/download-artifact leaves for a single artifact: its files directly in the artifacts directory.
function flatShard(names, options) {
  return path.join(shards([names], options), 'visual-baselines-1');
}

test('specOf names the spec of a baseline', () => {
  assert.equal(specOf(A), 'a.spec.ts');
  assert.equal(specOf('loose.png'), undefined);
  // One spec name ending in another: each baseline belongs to its own spec only.
  assert.equal(specOf('buy.spec.ts-one-chromium-linux.png'), 'buy.spec.ts');
  assert.equal(specOf('x-buy.spec.ts-one-chromium-linux.png'), 'x-buy.spec.ts');
  assert.equal(specOf('buy.spec.ts-x-buy.spec.ts-one-chromium-linux.png'), 'buy.spec.ts');
});

test('namedSpecs: null for the full run, the checked names of a partial run, and both sources must agree', () => {
  assert.equal(namedSpecs({ partial: false, specs: undefined }), null);
  assert.equal(namedSpecs({ partial: false, specs: '' }), null);
  assert.deepEqual([...namedSpecs({ partial: true, specs: 'a.spec.ts x-a.spec.ts' })], ['a.spec.ts', 'x-a.spec.ts']);
  assert.throws(() => namedSpecs({ partial: true, specs: '' }), /a partial run without its checked spec files/);
  assert.throws(() => namedSpecs({ partial: true, specs: undefined }), /a partial run without/);
  assert.throws(() => namedSpecs({ partial: false, specs: 'a.spec.ts' }), /spec files named in a full run/);
  assert.throws(
    () => namedSpecs({ partial: true, specs: 'a.spec.ts ../b.spec.ts' }),
    /refused spec file name: "\.\.\/b/,
  );
  assert.throws(() => namedSpecs({ partial: true, specs: 'e2e/a.spec.ts' }), /refused spec file name/);
});

test('checkPartial refuses files of specs that were not named and named specs without a file', () => {
  const named = new Set(['buy.spec.ts', 'b.spec.ts']);
  const file = (name) => [name, PNG(name)];
  const both = new Map([file('buy.spec.ts-one-chromium-linux.png'), file(B)]);
  assert.doesNotThrow(() => checkPartial(both, named));
  assert.throws(
    () => checkPartial(new Map([...both, file('x-buy.spec.ts-one-chromium-linux.png')]), named),
    /rendered x-buy\.spec\.ts-one-chromium-linux\.png, which belongs to no named spec \(x-buy\.spec\.ts\)/,
  );
  assert.throws(
    () => checkPartial(new Map([...both, file('loose-chromium-linux.png')]), named),
    /loose-chromium-linux\.png, which belongs to no named spec \(no spec\)/,
  );
  assert.throws(
    () => checkPartial(new Map([file(B)]), named),
    /nothing rendered for buy\.spec\.ts; a spec that no longer takes screenshots loses its baselines in the full run/,
  );
});

test('planChanges of a partial run touches only the baselines of the named specs', () => {
  const named = new Set(['buy.spec.ts']);
  const rendered = new Map([
    ['buy.spec.ts-one-chromium-linux.png', PNG('new')],
    ['buy.spec.ts-same-chromium-linux.png', PNG('same')],
  ]);
  const committed = new Map([
    ['buy.spec.ts-one-chromium-linux.png', PNG('old')],
    ['buy.spec.ts-same-chromium-linux.png', PNG('same')],
    ['buy.spec.ts-gone-chromium-linux.png', PNG('x')],
    ['buy.spec.ts-one-chromium-darwin.png', PNG('x')],
    // Not named: never touched, also when its name ends in the named one or nothing rendered it.
    ['x-buy.spec.ts-one-chromium-linux.png', PNG('x')],
    ['x-buy.spec.ts-one-chromium-darwin.png', PNG('x')],
    [A, PNG('x')],
    ['a.spec.ts-one-chromium-darwin.png', PNG('x')],
  ]);
  const { additions, deletions } = planChanges(rendered, committed, named);
  assert.deepEqual(
    additions.map((item) => item.path),
    [`${BASELINE_DIR}/buy.spec.ts-one-chromium-linux.png`],
  );
  assert.deepEqual(
    deletions.map((item) => item.path),
    [`${BASELINE_DIR}/buy.spec.ts-gone-chromium-linux.png`, `${BASELINE_DIR}/buy.spec.ts-one-chromium-darwin.png`],
  );
  // The full run removes every linux baseline it did not render.
  assert.equal(planChanges(rendered, committed).deletions.length, 4);
});

test('readShards returns the commit, the branch and the rendered files', () => {
  const { sha, branch, rendered } = readShards(shards());
  assert.equal(sha, SHA);
  assert.equal(branch, 'feature');
  assert.deepEqual([...rendered.keys()], [A, B]);
});

test('readShards refuses incomplete, inconsistent and foreign uploads', () => {
  assert.throws(() => readShards(shards([[A]])), /expected 4 shards, got 1/);
  assert.throws(() => readShards(shards(undefined, { sha: 'split' })), /different commits/);
  assert.throws(() => readShards(shards([['../evil.png'], [], [], []])), /refused file name/);
  assert.throws(() => readShards(shards([[A], [A], [], []])), /rendered twice/);
  assert.throws(() => readShards(shards([[A], [], [], []], { bytes: { [A]: Buffer.from('nope') } })), /not a PNG/);
  // A tall full-page capture is a valid PNG that is only large: the size has its own message.
  assert.throws(() => readShards(shards([[A], [], [], []]), 4, 8), /too large \(\d+ bytes, at most 8\): a\.spec\.ts/);
  assert.equal(
    readShards(shards([[A], [], [], []], { bytes: { [A]: PNG('x'.repeat(16 * 1024 * 1024)) } })).rendered.size,
    1,
  );
  assert.throws(() => readShards(shards([[], [], [], []])), /rendered no screenshot/);
});

test('readShards reads the single expected shard from its directory or directly from the artifacts directory', () => {
  for (const root of [shards([[A, B]]), flatShard([A, B])]) {
    const { sha, branch, rendered } = readShards(root, 1);
    assert.equal(sha, SHA);
    assert.equal(branch, 'feature');
    assert.deepEqual(
      [...rendered],
      [
        [A, PNG(A)],
        [B, PNG(B)],
      ],
    );
  }
});

test('readShards checks a flat upload like any other and reads it only as the single expected shard', () => {
  assert.throws(() => readShards(flatShard([A])), /expected 4 shards, got 0/);
  assert.throws(() => readShards(flatShard([A]), 2), /expected 2 shards, got 0/);
  // One shard expected and nothing there, or not all text files of a shard.
  assert.throws(() => readShards(tmp(), 1), /expected 1 shards, got 0/);
  for (const name of ['sha.txt', 'branch.txt', 'written.txt']) {
    const root = flatShard([A]);
    fs.rmSync(path.join(root, name));
    assert.throws(() => readShards(root, 1), /expected 1 shards, got 0/);
  }
  assert.throws(() => readShards(flatShard(['../evil.png']), 1), /refused file name/);
  assert.throws(() => readShards(flatShard([A], { bytes: { [A]: Buffer.from('nope') } }), 1), /not a PNG/);
  assert.throws(() => readShards(flatShard([A]), 1, 8), /too large/);
  assert.throws(() => readShards(flatShard([]), 1), /rendered no screenshot/);
});

test('planChanges adds new and changed files and removes orphans and the macOS baselines of rendered specs', () => {
  const rendered = new Map([
    [A, PNG('new')],
    [B, PNG('same')],
  ]);
  const committed = new Map([
    [A, PNG('old')],
    [B, PNG('same')],
    ['a.spec.ts-gone-chromium-linux.png', PNG('x')],
    ['a.spec.ts-one-chromium-darwin.png', PNG('x')],
    ['live.spec.ts-one-chromium-darwin.png', PNG('x')],
    ['loose-chromium-darwin.png', PNG('x')],
  ]);
  const { additions, deletions } = planChanges(rendered, committed);
  assert.deepEqual(
    additions.map((item) => item.path),
    [`${BASELINE_DIR}/${A}`],
  );
  assert.equal(additions[0].contents, PNG('new').toString('base64'));
  assert.deepEqual(
    deletions.map((item) => item.path),
    [`${BASELINE_DIR}/a.spec.ts-gone-chromium-linux.png`, `${BASELINE_DIR}/a.spec.ts-one-chromium-darwin.png`],
  );
  assert.equal(planChanges(new Map([[A, PNG('n')]]), new Map()).additions.length, 1);
});

test('batches keeps each commit below the limit and puts the deletions first', () => {
  const additions = ['aaaa', 'bbbb', 'cc'].map((contents, index) => ({ path: `p${index}`, contents }));
  const parts = batches({ additions, deletions: [{ path: 'd' }] }, 6);
  assert.deepEqual(
    parts.map((part) => [part.additions.map((item) => item.path), part.deletions.length]),
    [
      [['p0'], 1],
      [['p1', 'p2'], 0],
    ],
  );
  assert.deepEqual(batches({ additions: [], deletions: [{ path: 'd' }] }).length, 1);
});

function fakeFetch(answers) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
    const answer = answers.shift();
    return { ok: answer.ok ?? true, json: async () => answer.body };
  };
  return { impl, calls };
}

const committed = (oid) => ({ body: { data: { createCommitOnBranch: { commit: { oid, url: `u/${oid}` } } } } });

test('commitBatches chains the commits from the rendered head', async () => {
  const { impl, calls } = fakeFetch([committed('c1'), committed('c2')]);
  const urls = await commitBatches({
    parts: [
      { additions: [{ path: 'x', contents: 'y' }], deletions: [] },
      { additions: [], deletions: [{ path: 'z' }] },
    ],
    sha: 'abc',
    branch: 'feature',
    repository: 'o/r',
    runUrl: 'run',
    token: 't',
    fetchImpl: impl,
  });
  assert.deepEqual(urls, ['u/c1', 'u/c2']);
  assert.equal(calls[0].body.variables.input.expectedHeadOid, 'abc');
  assert.equal(calls[1].body.variables.input.expectedHeadOid, 'c1');
  assert.equal(calls[0].headers.authorization, 'bearer t');
  assert.equal(calls[1].body.variables.input.message.headline, 'Update visual baselines in CI (2/2)');
  assert.equal(calls[0].body.variables.input.message.body, 'Rendered by run from abc.');
});

test('commitBatches names the specs of a partial run in the message', async () => {
  const { impl, calls } = fakeFetch([committed('c1')]);
  await commitBatches({
    parts: [{ additions: [], deletions: [{ path: 'z' }] }],
    sha: 'abc',
    branch: 'feature',
    repository: 'o/r',
    runUrl: 'run',
    token: 't',
    specs: 'a.spec.ts b.spec.ts',
    fetchImpl: impl,
  });
  assert.equal(calls[0].body.variables.input.message.body, 'Rendered by run from abc, only a.spec.ts b.spec.ts.');
});

test('commitBatches stops on an error answer', async () => {
  const parts = [{ additions: [], deletions: [] }];
  const base = { parts, sha: 'a', branch: 'b', repository: 'o/r', runUrl: 'r', token: 't' };
  await assert.rejects(
    commitBatches({ ...base, fetchImpl: fakeFetch([{ body: { errors: [{ message: 'moved' }] } }]).impl }),
    /moved/,
  );
  await assert.rejects(
    commitBatches({ ...base, fetchImpl: fakeFetch([{ ok: false, body: { message: 'no' } }]).impl }),
    /no/,
  );
});

test('readCommitted reads linux and darwin baselines only', () => {
  const root = tmp();
  assert.equal(readCommitted(root).size, 0);
  fs.mkdirSync(path.join(root, BASELINE_DIR), { recursive: true });
  fs.writeFileSync(path.join(root, BASELINE_DIR, A), 'l');
  fs.writeFileSync(path.join(root, BASELINE_DIR, 'a.spec.ts-one-chromium-darwin.png'), 'd');
  fs.writeFileSync(path.join(root, BASELINE_DIR, 'manual.png'), 'm');
  assert.deepEqual([...readCommitted(root).keys()].sort(), ['a.spec.ts-one-chromium-darwin.png', A]);
});

test('main commits the changes, or nothing when they match', async () => {
  const lines = [];
  const env = { REPOSITORY: 'o/r', RUN_URL: 'run', GH_TOKEN: 't', ...TARGET };
  const { impl } = fakeFetch([committed('c1')]);
  const urls = await main({
    env,
    artifactsDir: shards(),
    checkoutDir: tmp(),
    fetchImpl: impl,
    log: (line) => lines.push(line),
  });
  assert.deepEqual(urls, ['u/c1']);
  assert.deepEqual(lines, ['rendered 2, changed or new 2, removed 0', 'committed u/c1']);

  const checkout = tmp();
  fs.mkdirSync(path.join(checkout, BASELINE_DIR), { recursive: true });
  fs.writeFileSync(path.join(checkout, BASELINE_DIR, A), PNG(A));
  fs.writeFileSync(path.join(checkout, BASELINE_DIR, B), PNG(B));
  const quiet = [];
  assert.deepEqual(
    await main({ env, artifactsDir: shards(), checkoutDir: checkout, log: (line) => quiet.push(line) }),
    [],
  );
  assert.deepEqual(quiet, [
    'rendered 2, changed or new 0, removed 0',
    'The baselines already match. Nothing to commit.',
  ]);
});

test('main expects the number of shards the workflow names', async () => {
  const env = { ...TARGET, SHARDS: '2' };
  const log = () => undefined;
  const two = await main({
    env,
    artifactsDir: shards([[A], [B]]),
    checkoutDir: tmp(),
    log,
    fetchImpl: fakeFetch([committed('c')]).impl,
  });
  assert.deepEqual(two, ['u/c']);
  await assert.rejects(main({ env, artifactsDir: shards(), checkoutDir: tmp(), log }), /expected 2 shards, got 4/);
});

test('main commits a partial run: only the named specs, from the checked list of the resolve job', async () => {
  const env = { REPOSITORY: 'o/r', RUN_URL: 'run', GH_TOKEN: 't', ...TARGET, SHARDS: '1', PARTIAL: 'true' };
  const checkout = tmp();
  fs.mkdirSync(path.join(checkout, BASELINE_DIR), { recursive: true });
  // a: one gone screenshot; b: not named, nothing rendered, stays.
  fs.writeFileSync(path.join(checkout, BASELINE_DIR, 'a.spec.ts-gone-chromium-linux.png'), PNG('x'));
  fs.writeFileSync(path.join(checkout, BASELINE_DIR, B), PNG(B));
  const lines = [];
  const { impl, calls } = fakeFetch([committed('c1')]);
  const urls = await main({
    env: { ...env, SPECS: 'a.spec.ts' },
    artifactsDir: shards([[A]]),
    checkoutDir: checkout,
    fetchImpl: impl,
    log: (line) => lines.push(line),
  });
  assert.deepEqual(urls, ['u/c1']);
  assert.deepEqual(lines, ['partial run of a.spec.ts: rendered 1, changed or new 1, removed 1', 'committed u/c1']);
  const { fileChanges, message } = calls[0].body.variables.input;
  assert.deepEqual(
    fileChanges.additions.map((item) => item.path),
    [`${BASELINE_DIR}/${A}`],
  );
  assert.deepEqual(fileChanges.deletions, [{ path: `${BASELINE_DIR}/a.spec.ts-gone-chromium-linux.png` }]);
  assert.equal(message.body, 'Rendered by run from aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa, only a.spec.ts.');

  // Refused before anything is committed: a file of a spec that was not named, a named spec without a file, a lost list.
  const log = () => undefined;
  const fail = { fetchImpl: () => assert.fail('nothing may be committed'), log, checkoutDir: checkout };
  await assert.rejects(
    main({ ...fail, env: { ...env, SPECS: 'a.spec.ts' }, artifactsDir: shards([[A, B]]) }),
    /rendered b\.spec\.ts-two-chromium-linux\.png, which belongs to no named spec/,
  );
  await assert.rejects(
    main({ ...fail, env: { ...env, SPECS: 'a.spec.ts b.spec.ts' }, artifactsDir: shards([[A]]) }),
    /nothing rendered for b\.spec\.ts/,
  );
  await assert.rejects(main({ ...fail, env, artifactsDir: shards([[A]]) }), /a partial run without its checked spec/);
  await assert.rejects(
    main({ ...fail, env: { ...env, PARTIAL: 'false', SPECS: 'a.spec.ts' }, artifactsDir: shards([[A]]) }),
    /spec files named in a full run/,
  );
});

test('main commits a partial run with one part, whose upload lies directly in the artifacts directory', async () => {
  const env = { REPOSITORY: 'o/r', RUN_URL: 'run', GH_TOKEN: 't', ...TARGET };
  const partial = { ...env, SHARDS: '1', PARTIAL: 'true', SPECS: 'a.spec.ts' };
  const lines = [];
  const { impl, calls } = fakeFetch([committed('c1')]);
  const urls = await main({
    env: partial,
    artifactsDir: flatShard([A]),
    checkoutDir: tmp(),
    fetchImpl: impl,
    log: (line) => lines.push(line),
  });
  assert.deepEqual(urls, ['u/c1']);
  assert.deepEqual(lines, ['partial run of a.spec.ts: rendered 1, changed or new 1, removed 0', 'committed u/c1']);
  assert.deepEqual(calls[0].body.variables.input.fileChanges.additions, [
    { path: `${BASELINE_DIR}/${A}`, contents: PNG(A).toString('base64') },
  ]);

  // The upload must still name the resolved commit and branch, and hold only files of the named specs.
  const fail = {
    env: partial,
    checkoutDir: tmp(),
    fetchImpl: () => assert.fail('nothing may be committed'),
    log: () => undefined,
  };
  await assert.rejects(
    main({ ...fail, artifactsDir: flatShard([A], { sha: 'b'.repeat(40) }) }),
    /the shards rendered feature@b{40}, not feature@a{40}/,
  );
  await assert.rejects(main({ ...fail, artifactsDir: flatShard([A], { branch: 'other' }) }), /rendered other@/);
  await assert.rejects(main({ ...fail, artifactsDir: flatShard([A, B]) }), /which belongs to no named spec/);
  await assert.rejects(
    main({ ...fail, env: { ...partial, SHARDS: '2' }, artifactsDir: flatShard([A]) }),
    /expected 2 shards, got 0/,
  );
});

test('main defaults read the working directory', async () => {
  const cwd = process.cwd();
  const root = tmp();
  fs.renameSync(shards(), path.join(root, 'artifacts'));
  process.chdir(root);
  const original = { log: console.log, fetch: globalThis.fetch };
  console.log = () => undefined;
  globalThis.fetch = fakeFetch([committed('c')]).impl;
  Object.assign(process.env, TARGET);
  try {
    assert.deepEqual(await main(), ['u/c']);
  } finally {
    console.log = original.log;
    globalThis.fetch = original.fetch;
    delete process.env.EXPECTED_SHA;
    delete process.env.EXPECTED_BRANCH;
    process.chdir(cwd);
  }
});

test('runEntry runs only as the entry point', async () => {
  assert.equal(await runEntry(undefined, async () => 'ran'), null);
  assert.equal(await runEntry('/elsewhere.mjs', async () => 'ran'), null);
  const self = new URL('./commit-baselines.mjs', import.meta.url).pathname;
  assert.equal(await runEntry(self, async () => 'ran'), 'ran');
});

test('runEntry reports a failure as an annotation and fails the step', async () => {
  const self = new URL('./commit-baselines.mjs', import.meta.url).pathname;
  const processRef = { exitCode: undefined };
  const lines = [];
  const failing = async () => {
    throw new Error('moved\nagain');
  };
  assert.equal(await runEntry(self, failing, processRef, (line) => lines.push(line)), undefined);
  assert.deepEqual(lines, ['::error::commit-baselines: moved%0Aagain']);
  assert.equal(processRef.exitCode, 1);
});
