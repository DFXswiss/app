import assert from 'node:assert/strict';
import test from 'node:test';

import { main } from './cli.mjs';

// `resolve-event` turns the coordinator's workflow_run of a permission-less
// signal run (pull_request or push) into the side outputs of the resolve job.

const REPO = 'DFXswiss/app';
const HEAD = 'a'.repeat(40);
const OTHER = 'c'.repeat(40);
const BEFORE = 'd'.repeat(40);
const BRANCH = 'feature/pair';
const LIST = `GET /repos/${REPO}/pulls?state=all&head=${encodeURIComponent(`DFXswiss:${BRANCH}`)}&base=develop&per_page=100`;

function pull(number, { state = 'open', sha = HEAD, repo = REPO, mergedAt = null } = {}) {
  return { number, state, merged_at: mergedAt, head: { sha, repo: { full_name: repo } } };
}

function run({ routes = {}, env = {} } = {}) {
  const calls = [];
  const writes = [];
  const logs = [];
  const errors = [];
  const fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    const key = `${(options.method || 'GET').toUpperCase()} ${parsed.pathname}${parsed.search}`;
    calls.push(key);
    const route = routes[key];
    const status = route === undefined ? 404 : 200;
    const data = route === undefined ? { message: `unexpected ${key}` } : route;
    return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  };
  const deps = {
    fetch,
    env: {
      GH_TOKEN: 'secret-token',
      GITHUB_REPOSITORY: REPO,
      RUN_EVENT: 'pull_request',
      RUN_HEAD_REPOSITORY: REPO,
      RUN_HEAD_BRANCH: BRANCH,
      RUN_HEAD_SHA: HEAD,
      RUN_TITLE: 'e2e paired pr event 12 opened ',
      ...env,
    },
    writeOutputs: (values) => writes.push(values),
    log: (message) => logs.push(message),
    error: (message) => errors.push(message),
  };
  return main(['resolve-event'], deps).then((code) => ({ code, calls, writes, logs, errors }));
}

const IGNORED = { invalidate: 'false', run: 'false' };

test('an open pull request of the branch is invalidated on a pull_request signal', async () => {
  const result = await run({ routes: { [LIST]: [pull(12)] } });
  assert.equal(result.code, 0);
  assert.deepEqual(result.writes, [
    {
      start_repo: REPO,
      start_pr: 12,
      action: 'synchronize',
      closed: 'false',
      merged: 'false',
      run: 'false',
      invalidate: 'true',
    },
  ]);
  assert.deepEqual(result.calls, [LIST]);
  assert.match(result.logs[0], /^Resolved DFXswiss\/app#12 \(synchronize\) from feature\/pair@a{40}$/);
});

test('a push signal passes the previous head from the run name as a hint', async () => {
  const result = await run({
    routes: { [LIST]: [pull(12, { sha: OTHER })] },
    env: { RUN_EVENT: 'push', RUN_TITLE: `e2e paired push event ${BRANCH} ${BEFORE}` },
  });
  assert.equal(result.code, 0);
  assert.equal(result.writes[0].start_pr, 12, 'an open pull request of the branch counts even if its head moved on');
  assert.equal(result.writes[0].previous_sha, BEFORE);
  assert.equal(result.writes[0].invalidate, 'true');
});

test('the previous head is dropped unless it is an exact, non-null, different commit', async () => {
  for (const title of [
    `e2e paired push event ${BRANCH} ${'0'.repeat(40)}`,
    `e2e paired push event ${BRANCH} ${HEAD}`,
    `e2e paired push event ${BRANCH} ${BEFORE.slice(1)}`,
    'e2e paired pr event 12 reopened ',
  ]) {
    const result = await run({ routes: { [LIST]: [pull(12)] }, env: { RUN_TITLE: title } });
    assert.equal(result.code, 0, title);
    assert.equal('previous_sha' in result.writes[0], false, title);
  }
  const untitled = await run({ routes: { [LIST]: [pull(12)] }, env: { RUN_TITLE: '' } });
  assert.equal('previous_sha' in untitled.writes[0], false);
  const missing = await run({ routes: { [LIST]: [pull(12)] }, env: { RUN_TITLE: undefined } });
  assert.equal('previous_sha' in missing.writes[0], false);
});

test('an open pull request wins over closed ones of the same branch and commit', async () => {
  const result = await run({
    routes: { [LIST]: [pull(9, { state: 'closed' }), pull(12), pull(7, { state: 'closed', mergedAt: '2026-01-01T00:00:00Z' })] },
  });
  assert.equal(result.writes[0].start_pr, 12);
  assert.equal(result.writes[0].closed, 'false');
});

test('a closed pull request whose head is the commit maps to a close without merge', async () => {
  const result = await run({
    routes: { [LIST]: [pull(12, { state: 'closed' }), pull(8, { state: 'closed', sha: OTHER })] },
  });
  assert.deepEqual(result.writes[0], {
    start_repo: REPO,
    start_pr: 12,
    action: 'closed',
    closed: 'true',
    merged: 'false',
    run: 'false',
    invalidate: 'true',
  });
});

test('a merged pull request invalidates nothing', async () => {
  const result = await run({
    routes: { [LIST]: [pull(12, { state: 'closed', mergedAt: '2026-01-01T00:00:00Z' })] },
  });
  assert.equal(result.writes[0].action, 'closed');
  assert.equal(result.writes[0].closed, 'true');
  assert.equal(result.writes[0].merged, 'true');
  assert.equal(result.writes[0].invalidate, 'false');
});

test('a push signal never resolves a closed pull request', async () => {
  const result = await run({
    routes: { [LIST]: [pull(12, { state: 'closed' })] },
    env: { RUN_EVENT: 'push', RUN_TITLE: `e2e paired push event ${BRANCH} ${BEFORE}` },
  });
  assert.equal(result.code, 0);
  assert.deepEqual(result.writes, [IGNORED]);
  assert.match(result.logs[0], /^Ignored: no single develop pull request has head feature\/pair@a{40}$/);
});

test('no candidate, several candidates and fork or malformed entries invalidate nothing', async () => {
  for (const list of [
    [],
    [pull(12), pull(13)],
    [pull(12, { state: 'closed' }), pull(13, { state: 'closed' })],
    [null, 'text', pull(12, { repo: 'someone/app' }), { number: 14, state: 'open' }],
  ]) {
    const result = await run({ routes: { [LIST]: list } });
    assert.equal(result.code, 0);
    assert.deepEqual(result.writes, [IGNORED]);
  }
});

test('signal runs of a fork, of another event or without a repository are ignored before any API call', async () => {
  for (const env of [
    { RUN_HEAD_REPOSITORY: 'someone/app' },
    { RUN_HEAD_REPOSITORY: undefined },
    { RUN_EVENT: 'workflow_dispatch' },
    { RUN_EVENT: undefined },
  ]) {
    const result = await run({ env });
    assert.equal(result.code, 0);
    assert.deepEqual(result.writes, [IGNORED]);
    assert.deepEqual(result.calls, []);
    assert.match(result.logs[0], /^Ignored: the signal run is not a pull_request or push run of this repository$/);
  }
});

test('the repository defaults to DFXswiss/app', async () => {
  const result = await run({ routes: { [LIST]: [pull(12)] }, env: { GITHUB_REPOSITORY: undefined } });
  assert.equal(result.writes[0].start_pr, 12);
});

test('a missing branch or a malformed head commit fails', async () => {
  for (const env of [{ RUN_HEAD_BRANCH: '' }, { RUN_HEAD_BRANCH: undefined }, { RUN_HEAD_SHA: 'abc' }, { RUN_HEAD_SHA: undefined }]) {
    const result = await run({ env });
    assert.equal(result.code, 1);
    assert.deepEqual(result.writes, []);
    assert.deepEqual(result.errors, ['::error::the signal run names no head branch and head commit']);
  }
});

test('an invalid pull request number fails', async () => {
  for (const number of [0, -1, 'x', 1.5]) {
    const result = await run({ routes: { [LIST]: [pull(number)] } });
    assert.equal(result.code, 1);
    assert.deepEqual(result.writes, []);
    assert.deepEqual(result.errors, ['::error::resolved pull request number is not a positive integer']);
  }
});

test('a push reported by both signals resolves to the same invalidation twice, never skipped', async () => {
  // The pull_request signal reports a push as synchronize (also for a head branch such as
  // main, which the push signal ignores); the push signal reports it too when the branch
  // carries it. Both invalidate the same pull request with the same hint; a second
  // invalidation of the same heads never posts a false green (cli.test.mjs).
  for (const branch of [BRANCH, 'main']) {
    const list = `GET /repos/${REPO}/pulls?state=all&head=${encodeURIComponent(`DFXswiss:${branch}`)}&base=develop&per_page=100`;
    const synchronize = await run({
      routes: { [list]: [pull(12)] },
      env: { RUN_HEAD_BRANCH: branch, RUN_TITLE: `e2e paired pr event 12 synchronize ${BEFORE}` },
    });
    const push = await run({
      routes: { [list]: [pull(12)] },
      env: { RUN_EVENT: 'push', RUN_HEAD_BRANCH: branch, RUN_TITLE: `e2e paired push event ${branch} ${BEFORE}` },
    });
    for (const result of [synchronize, push]) {
      assert.equal(result.code, 0, branch);
      assert.deepEqual(result.calls, [list], branch);
      assert.deepEqual(
        result.writes,
        [
          {
            start_repo: REPO,
            start_pr: 12,
            action: 'synchronize',
            closed: 'false',
            merged: 'false',
            run: 'false',
            invalidate: 'true',
            previous_sha: BEFORE,
          },
        ],
        branch,
      );
    }
  }
});

test('an API failure fails', async () => {
  const result = await run({ routes: {} });
  assert.equal(result.code, 1);
  assert.deepEqual(result.writes, []);
  assert.equal(result.errors.length, 1);
});
