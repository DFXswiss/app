import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  applyReviewGate,
  defaultReviewGate,
  defaultWriteOutputs,
  failClosedAfterError,
  finalizeResolution,
  inspectPair,
  main,
  outputValues,
  pairEvaluationSkipped,
  rerunLocalWorkflow,
  resolvePair,
  runIsActive,
  runEntry,
} from './cli.mjs';
import { PairingError } from './pairing.mjs';

const APP_REPO = 'DFXswiss/app';
const BACKEND_REPO = 'DFXswiss/backend';
const APP_SHA = 'a'.repeat(40);
const BACKEND_SHA = 'b'.repeat(40);
const MERGE_SHA = 'c'.repeat(40);
const PREVIOUS_SHA = 'd'.repeat(40);
const PREVIOUS_BACKEND_SHA = 'e'.repeat(40);
const OTHER_APP_SHA = 'f'.repeat(40);
const RUN_URL = 'https://github.com/DFXswiss/app/actions/runs/77';
const STATUS = 'Full-stack E2E (paired)';
const SLUG = 'dfx-pair';
const BOT = { login: `${SLUG}[bot]`, type: 'Bot' };

function response(data, status = 200, link = null) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (name.toLowerCase() === 'link' ? link : null) },
    text: async () => (data === null || data === undefined ? '' : JSON.stringify(data)),
  };
}

function pull({ number, state = 'open', merged = false, sha, base = 'develop', changedFiles = 0 }) {
  return { number, state, merged, changed_files: changedFiles, head: { sha }, base: { ref: base }, merge_commit_sha: MERGE_SHA };
}

function appPull(number = 12, options = {}) {
  return pull({ number, sha: APP_SHA, ...options });
}

function backendPull(number = 34, options = {}) {
  return pull({ number, sha: BACKEND_SHA, ...options });
}

// The app file names its own pull request; the backend file has two keys.
function companion(repository, pullRequest, appPr = 12) {
  if (repository === BACKEND_REPO) {
    return JSON.stringify({ repository, pull_request: pullRequest, app_pull_request: appPr });
  }
  return JSON.stringify({ repository, pull_request: pullRequest });
}

function twoKeyCompanion(repository, pullRequest) {
  return JSON.stringify({ repository, pull_request: pullRequest });
}

function content(text) {
  return { encoding: 'base64', content: Buffer.from(text, 'utf8').toString('base64') };
}

function status({ state = 'success', description, createdAt = '2026-01-01T00:00:00Z', updatedAt, id = 1, creator = BOT } = {}) {
  return {
    id,
    state,
    context: STATUS,
    description,
    created_at: createdAt,
    ...(updatedAt === undefined ? {} : { updated_at: updatedAt }),
    creator,
    target_url: RUN_URL,
  };
}

function run(status, conclusion = status === 'completed' ? 'success' : null) {
  return { data: { status, conclusion } };
}

function pairDescription(runId = 77) {
  return `pair app#12@${APP_SHA} backend#34@${BACKEND_SHA} run ${runId}`;
}

function runningDescription(runId = 77) {
  return `pair app#12@${APP_SHA} backend#34@${BACKEND_SHA} running ${runId}`;
}

function runningFor(appSha, backendSha, runId) {
  return `pair app#12@${appSha} backend#34@${backendSha} running ${runId}`;
}

class FakeGitHub {
  constructor(routes = {}) {
    this.routes = routes;
    this.calls = [];
  }

  static key(url, method) {
    const parsed = new URL(url);
    return `${method.toUpperCase()} ${parsed.pathname}${parsed.search}`;
  }

  async fetch(url, options = {}) {
    const method = options.method || 'GET';
    const key = FakeGitHub.key(url, method);
    this.calls.push({ key, url, options });
    const route = this.routes[key];
    if (route === undefined) {
      return response({ message: `unexpected ${key}` }, 404);
    }
    if (route instanceof Error) {
      throw route;
    }
    if (route && typeof route === 'object' && !Array.isArray(route) && ('data' in route || 'status' in route || 'link' in route)) {
      return response(route.data ?? null, route.status ?? 200, route.link ?? null);
    }
    return response(route);
  }

  statusPosts() {
    return this.calls
      .filter((call) => call.key.startsWith('POST ') && call.key.includes('/statuses/'))
      .map((call) => ({ key: call.key, body: JSON.parse(call.options.body) }));
  }

  reruns() {
    return this.calls.filter((call) => call.key.startsWith('POST ') && call.key.endsWith('/rerun'));
  }

  cancels() {
    return this.calls.filter((call) => call.key.startsWith('POST ') && call.key.endsWith('/cancel'));
  }
}

function deps(fake, extra = {}) {
  const writes = [];
  const logs = [];
  const errors = [];
  return {
    deps: {
      fetch: fake.fetch.bind(fake),
      env: { GH_TOKEN: 'secret-token', E2E_PAIR_APP_SLUG: SLUG, RUN_URL, ...extra.env },
      writeOutputs: (values, env) => writes.push([values, env]),
      log: (message) => logs.push(message),
      error: (message) => errors.push(message),
      reviewGate: extra.reviewGate || (async () => ({ ok: true, reasons: [] })),
      now: extra.now,
    },
    writes,
    logs,
    errors,
  };
}

function validPairRoutes({ app = appPull(), backend = backendPull(), appFiles, backendFiles } = {}) {
  const appRef = app.state === 'open' || app.merged !== true ? app.head.sha : app.merge_commit_sha;
  const backendRef = backend.state === 'open' || backend.merged !== true ? backend.head.sha : backend.merge_commit_sha;
  return {
    'GET /repos/DFXswiss/app/pulls/12': app,
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': appFiles || [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${appRef}`]: content(companion(BACKEND_REPO, 34)),
    'GET /repos/DFXswiss/backend/pulls/34': backend,
    'GET /repos/DFXswiss/backend/pulls/34/files?per_page=100': backendFiles || [{ filename: 'e2e-companion.json', status: 'added' }],
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${backendRef}`]: content(companion(APP_REPO, 12)),
  };
}

function localRunRoutes({
  repo,
  sha,
  runId,
  path,
  jobId = 100,
  runStatus = 'completed',
  runConclusion = runStatus === 'completed' ? 'success' : null,
  runName = 'Full-stack E2E',
  jobs = null,
}) {
  return {
    [`GET /repos/${repo}/actions/runs?head_sha=${sha}&event=pull_request&per_page=100`]: {
      workflow_runs: [
        {
          id: runId,
          status: runStatus,
          conclusion: runConclusion,
          event: 'pull_request',
          head_sha: sha,
          path,
          created_at: '2026-01-01T00:00:00Z',
        },
      ],
    },
    [`POST /repos/${repo}/actions/runs/${runId}/rerun`]: { status: 201, data: {} },
    [`GET /repos/${repo}/actions/runs/${runId}/jobs?filter=latest&per_page=100`]: {
      jobs: jobs || [{ id: jobId, name: runName }],
    },
    [`POST /repos/${repo}/actions/jobs/${jobId}/rerun`]: { id: jobId },
  };
}

function openPairWithLocalRuns(extra = {}) {
  return {
    ...validPairRoutes(),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml@refs/pull/12/merge', runName: 'Build / Full-stack E2E' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml@refs/pull/34/merge' }),
    ...extra,
  };
}

function openPairResult({ appMerged = false, backendMerged = false, startRepo = APP_REPO } = {}) {
  return {
    app_pr: 12,
    app_sha: APP_SHA,
    backend_pr: 34,
    backend_sha: BACKEND_SHA,
    app_merged: appMerged,
    backend_merged: backendMerged,
    app_pull: { state: appMerged ? 'closed' : 'open', merged: appMerged },
    backend_pull: { state: backendMerged ? 'closed' : 'open', merged: backendMerged },
    app_effective: { ok: true },
    backend_effective: { ok: true },
    mutual: true,
    valid: true,
    paired: true,
    start_repo: startRepo,
    start_pr: startRepo === APP_REPO ? 12 : 34,
  };
}

function resolveEnv(extra = {}) {
  return { START_REPO: APP_REPO, START_PR: '12', GITHUB_RUN_ID: '77', RUN_URL, ...extra };
}

test('inspectPair resolves an open pair through paginated file lists', async () => {
  const fake = new FakeGitHub({
    ...validPairRoutes(),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': {
      data: [{ filename: 'README.md', status: 'modified' }],
      link: '<https://api.github.com/repos/DFXswiss/app/pulls/12/files?per_page=100&page=2>; rel="next"',
    },
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100&page=2': [{ filename: 'e2e-companion.json', status: 'added' }],
  });
  const { deps: injected } = deps(fake);
  const { GitHubClient } = await import('./github.mjs');
  const result = await inspectPair({
    client: new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) }),
    startRepo: APP_REPO,
    startPr: '12',
    reviewGate: injected.reviewGate,
  });
  assert.equal(result.valid, true);
  assert.equal(result.paired, true);
  assert.equal(result.mutual, true);
  assert.equal(result.app_sha, APP_SHA);
  assert.equal(result.backend_sha, BACKEND_SHA);
  assert.equal(result.app_merged, false);
  assert.equal(result.backend_merged, false);
});

test('inspectPair starts from the backend and reads the same pair', async () => {
  const { GitHubClient } = await import('./github.mjs');
  const fake = new FakeGitHub(validPairRoutes());
  const result = await inspectPair({
    client: new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) }),
    startRepo: BACKEND_REPO,
    startPr: 34,
  });
  assert.equal(result.valid, true);
  assert.equal(result.app_pr, 12);
  assert.equal(result.backend_pr, 34);
});

test('inspectPair marks an open start whose companion file is inactive', async () => {
  const { GitHubClient } = await import('./github.mjs');
  const fake = new FakeGitHub(
    validPairRoutes({ appFiles: [{ filename: 'e2e-companion.json', status: 'unchanged' }] }),
  );
  const result = await inspectPair({
    client: new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) }),
    startRepo: APP_REPO,
    startPr: 12,
  });
  assert.equal(result.paired, false);
  assert.equal(result.start_companion_inactive, true);
  assert.equal(result.companion_inactive, false);
  assert.match(result.reason, /is not active/);

  const inactiveCompanion = new FakeGitHub(
    validPairRoutes({ backendFiles: [{ filename: 'e2e-companion.json', status: 'unchanged' }] }),
  );
  const inactiveCompanionResult = await inspectPair({
    client: new GitHubClient({ token: 't', fetchImpl: inactiveCompanion.fetch.bind(inactiveCompanion) }),
    startRepo: APP_REPO,
    startPr: 12,
  });
  assert.equal(inactiveCompanionResult.paired, true);
  assert.equal(inactiveCompanionResult.companion_inactive, true);
  assert.match(inactiveCompanionResult.reason, /is not active for DFXswiss\/backend#34/);

  const closedCompanionFake = new FakeGitHub(
    validPairRoutes({
      backend: backendPull(34, { state: 'closed', merged: true }),
      backendFiles: [{ filename: 'e2e-companion.json', status: 'unchanged' }],
    }),
  );
  const closedCompanionResult = await inspectPair({
    client: new GitHubClient({ token: 't', fetchImpl: closedCompanionFake.fetch.bind(closedCompanionFake) }),
    startRepo: APP_REPO,
    startPr: 12,
  });
  assert.equal(closedCompanionResult.paired, true);
  assert.equal(closedCompanionResult.companion_inactive, false);

  const closed = new FakeGitHub(validPairRoutes({ app: appPull(12, { state: 'closed' }), appFiles: [] }));
  const closedResult = await inspectPair({
    client: new GitHubClient({ token: 't', fetchImpl: closed.fetch.bind(closed) }),
    startRepo: APP_REPO,
    startPr: 12,
  });
  assert.equal(closedResult.paired, false);
  assert.equal(closedResult.start_companion_inactive, false);
});

test('inspectPair requires an open app file to name its own pull request', async () => {
  const { GitHubClient } = await import('./github.mjs');
  const inspect = async (routes, startRepo, startPr) => {
    const fake = new FakeGitHub({ ...validPairRoutes(), ...routes });
    return inspectPair({ client: new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) }), startRepo, startPr });
  };
  const appFile = `GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`;
  for (const text of [twoKeyCompanion(BACKEND_REPO, 34), companion(BACKEND_REPO, 34, 13)]) {
    const fromApp = await inspect({ [appFile]: content(text) }, APP_REPO, 12);
    assert.equal(fromApp.valid, false);
    assert.equal(fromApp.paired, true);
    assert.equal(fromApp.backend_pr, 34);
    assert.equal(fromApp.mutual, true);
    assert.match(fromApp.reason, /does not name it as app_pull_request/);

    const fromBackend = await inspect({ [appFile]: content(text) }, BACKEND_REPO, 34);
    assert.equal(fromBackend.valid, false);
    assert.equal(fromBackend.app_pr, 12);
    assert.match(fromBackend.reason, /does not name it as app_pull_request/);
  }

  // A merged app side is read at its merge commit; a two-key file merged
  // before the rule stays valid there.
  const merged = appPull(12, { state: 'closed', merged: true });
  const mergedFile = `GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${MERGE_SHA}`;
  for (const startRepo of [APP_REPO, BACKEND_REPO]) {
    const fake = new FakeGitHub({ ...validPairRoutes({ app: merged }), [mergedFile]: content(twoKeyCompanion(BACKEND_REPO, 34)) });
    const result = await inspectPair({
      client: new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) }),
      startRepo,
      startPr: startRepo === APP_REPO ? 12 : 34,
    });
    assert.equal(result.mutual, true, startRepo);
    assert.doesNotMatch(result.reason, /app_pull_request/, startRepo);
  }
});

test('inspectPair rejects bad inputs and non-object pull responses', async () => {
  const { GitHubClient } = await import('./github.mjs');
  const fake = new FakeGitHub({ 'GET /repos/DFXswiss/app/pulls/12': [] });
  const client = new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) });
  await assert.rejects(() => inspectPair({ client, startRepo: 'other/repo', startPr: 12 }), /unsupported start repository/);
  await assert.rejects(() => inspectPair({ client, startRepo: APP_REPO, startPr: 'bad' }), /not a positive integer/);
  await assert.rejects(() => inspectPair({ client, startRepo: APP_REPO, startPr: 12 }), /not an object/);

  const companionFake = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content(companion(BACKEND_REPO, 34)),
    'GET /repos/DFXswiss/backend/pulls/34': [],
  });
  await assert.rejects(
    () => inspectPair({ client: new GitHubClient({ token: 't', fetchImpl: companionFake.fetch.bind(companionFake) }), startRepo: APP_REPO, startPr: 12 }),
    /DFXswiss\/backend#34 is not an object/,
  );
});

test('truncated pull file lists fail closed for resolution', async () => {
  const { GitHubClient } = await import('./github.mjs');
  const fullPage = Array.from({ length: 3000 }, (_, index) => ({
    filename: index === 2999 ? 'e2e-companion.json' : `file-${index}.js`,
    status: 'modified',
  }));
  const cases = [
    {
      name: 'start file list at the API cap',
      app: appPull(12, { changedFiles: 3001 }),
      appFiles: fullPage,
      reason: /truncated \(3000 of 3001 changed files\)/,
    },
    {
      name: 'missing changed_files with the cap reached',
      app: appPull(12, { changedFiles: null }),
      appFiles: fullPage,
      reason: /truncated \(3000 of unknown changed files\)/,
    },
  ];
  for (const item of cases) {
    const fake = new FakeGitHub(
      validPairRoutes({ app: item.app, backend: item.backend, appFiles: item.appFiles, backendFiles: item.backendFiles }),
    );
    await assert.rejects(
      () => inspectPair({ client: new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) }), startRepo: APP_REPO, startPr: 12 }),
      item.reason,
      item.name,
    );
  }
});

test('truncation is reported as a PairingError', async () => {
  const { GitHubClient } = await import('./github.mjs');
  const fake = new FakeGitHub(
    validPairRoutes({
      app: appPull(12, { changedFiles: 2 }),
      appFiles: [{ filename: 'e2e-companion.json', status: 'modified' }],
    }),
  );
  const client = new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) });
  await assert.rejects(
    () => inspectPair({ client, startRepo: APP_REPO, startPr: 12 }),
    (error) => error instanceof PairingError && error.code === 'pull-files-truncated',
  );
});

test('missing or malformed changed-file counts fail closed as truncated', async () => {
  const { GitHubClient } = await import('./github.mjs');
  const missingCount = appPull();
  delete missingCount.changed_files;
  for (const changedFiles of [null, -1, '2', 1.5, undefined]) {
    const app = changedFiles === undefined ? missingCount : appPull(12, { changedFiles });
    const fake = new FakeGitHub(
      validPairRoutes({
        app,
        appFiles: [{ filename: 'e2e-companion.json', status: 'modified' }],
      }),
    );
    await assert.rejects(
      () => inspectPair({
        client: new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) }),
        startRepo: APP_REPO,
        startPr: 12,
      }),
      /truncated \(1 of unknown changed files\)/,
      String(changedFiles),
    );
  }
});

test('truncation propagates from companion checks and previous-companion invalidation', async () => {
  const closedApp = appPull(12, { state: 'closed', merged: false, changedFiles: 2 });
  const closed = new FakeGitHub({
    ...validPairRoutes({ app: closedApp }),
    ...appStatuses(APP_SHA, []),
    ...backendStatuses(BACKEND_SHA, []),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
  });
  const { deps: closedDeps } = deps(closed);
  assert.equal(
    await main(['invalidate'], { ...closedDeps, env: { ...closedDeps.env, START_REPO: APP_REPO, START_PR: '12', CLOSED: 'true', MERGED: 'false', RUN_URL } }),
    1,
  );

  const openCompanion = new FakeGitHub({
    ...validPairRoutes({ app: appPull(12, { state: 'closed', merged: false }) }),
    ...appStatuses(APP_SHA, []),
    ...backendStatuses(BACKEND_SHA, []),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content(companion(BACKEND_REPO, 35)),
    'GET /repos/DFXswiss/backend/pulls/35': backendPull(35, { changedFiles: 2 }),
    'GET /repos/DFXswiss/backend/pulls/35/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
  });
  const { deps: openCompanionDeps } = deps(openCompanion);
  assert.equal(
    await main(['invalidate'], { ...openCompanionDeps, env: { ...openCompanionDeps.env, START_REPO: APP_REPO, START_PR: '12', CLOSED: 'true', MERGED: 'false', RUN_URL } }),
    1,
  );
  assert.equal(
    openCompanion.calls.some((call) => call.key === 'GET /repos/DFXswiss/backend/pulls/35/files?per_page=100'),
    true,
  );

  const previous = new FakeGitHub({
    ...openPairWithLocalRuns(),
    ...appStatuses(APP_SHA, []),
    ...backendStatuses(BACKEND_SHA, []),
    ...backendStatuses(PREVIOUS_BACKEND_SHA, []),
    'GET /repos/DFXswiss/backend/pulls/35': backendPull(35, { sha: PREVIOUS_BACKEND_SHA, changedFiles: 2 }),
    'GET /repos/DFXswiss/backend/pulls/35/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content(companion(BACKEND_REPO, 35)),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: previousDeps, errors: previousErrors } = deps(previous);
  assert.equal(
    await main(['invalidate'], { ...previousDeps, env: { ...previousDeps.env, START_REPO: APP_REPO, START_PR: '12', PREVIOUS_SHA, RUN_URL } }),
    1,
  );
  assert.equal(
    previous.calls.some((call) => call.key === 'GET /repos/DFXswiss/backend/pulls/35/files?per_page=100'),
    true,
  );
  assert.match(previousErrors[0], /truncated/);
});

test('an app push that drops app_pull_request re-pends and reruns the backend head too', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content(twoKeyCompanion(BACKEND_REPO, 34)),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content(companion(BACKEND_REPO, 34)),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected } = deps(fake);
  assert.equal(
    await main(['invalidate'], { ...injected, env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', PREVIOUS_SHA, RUN_URL } }),
    0,
  );
  const posted = fake.statusPosts().map((post) => post.key);
  assert.ok(posted.includes(`POST /repos/DFXswiss/app/statuses/${APP_SHA}`), posted.join('\n'));
  assert.ok(posted.includes(`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`), posted.join('\n'));
  assert.ok(fake.reruns().some((call) => call.key === 'POST /repos/DFXswiss/backend/actions/jobs/201/rerun'));
});

test('invalidate posts every status, the previous companion included, before any rerun and never waits for a run in progress', async () => {
  const fake = new FakeGitHub({
    ...validPairRoutes(),
    ...localRunRoutes({
      repo: APP_REPO,
      sha: APP_SHA,
      runId: 10,
      jobId: 101,
      path: '.github/workflows/pr.yml@refs/pull/12/merge',
      runName: 'Build / Full-stack E2E',
      runStatus: 'in_progress',
    }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml@refs/pull/34/merge' }),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content(companion(BACKEND_REPO, 35)),
    'GET /repos/DFXswiss/backend/pulls/35': backendPull(35, { sha: PREVIOUS_BACKEND_SHA }),
    'GET /repos/DFXswiss/backend/pulls/35/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'added' }],
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content(companion(APP_REPO, 12)),
    ...localRunRoutes({
      repo: BACKEND_REPO,
      sha: PREVIOUS_BACKEND_SHA,
      runId: 40,
      jobId: 401,
      path: '.github/workflows/api-pr.yaml',
      runStatus: 'in_progress',
    }),
    'POST /repos/DFXswiss/backend/actions/runs/40/cancel': { status: 202, data: {} },
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    [`POST /repos/DFXswiss/backend/statuses/${PREVIOUS_BACKEND_SHA}`]: { id: 3 },
  });
  const { deps: injected, logs } = deps(fake);
  assert.equal(
    await main(['invalidate'], { ...injected, env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', PREVIOUS_SHA, RUN_URL } }),
    0,
  );
  assert.match(logs.join('\n'), /invalidated previous companion DFXswiss\/backend#35/);
  const posted = fake.statusPosts().map((post) => post.key);
  assert.deepEqual(posted.sort(), [
    `POST /repos/DFXswiss/app/statuses/${APP_SHA}`,
    `POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`,
    `POST /repos/DFXswiss/backend/statuses/${PREVIOUS_BACKEND_SHA}`,
  ].sort());
  const lastStatus = Math.max(
    ...fake.calls.map((call, index) => (call.key.startsWith('POST ') && call.key.includes('/statuses/') ? index : -1)),
  );
  const firstRunLookup = fake.calls.findIndex((call) => call.key.includes('/actions/runs'));
  assert.ok(lastStatus < firstRunLookup, 'every status is posted before the first rerun lookup');
  // The completed companion run is rerun; the previous companion's run in progress is
  // cancelled so its Full-stack E2E check cannot stay green; the start pull request's own
  // run (the push that triggered this event) is neither cancelled nor polled.
  assert.deepEqual(
    fake.reruns().map((call) => call.key),
    ['POST /repos/DFXswiss/backend/actions/jobs/201/rerun'],
  );
  assert.deepEqual(
    fake.cancels().map((call) => call.key),
    ['POST /repos/DFXswiss/backend/actions/runs/40/cancel'],
  );
  assert.equal(
    fake.calls.some((call) => call.key === 'GET /repos/DFXswiss/app/actions/runs/10'),
    false,
    'the app run in progress is not polled',
  );
  assert.equal(
    fake.calls.some((call) => call.key === 'GET /repos/DFXswiss/backend/actions/runs/40'),
    false,
    'the cancelled run is not polled',
  );
});

test('a cancel that loses the race against completion reruns the job, any other cancel error fails', async () => {
  const { GitHubClient } = await import('./github.mjs');
  const routes = (afterCancel) => ({
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml', runStatus: 'in_progress' }),
    'POST /repos/DFXswiss/backend/actions/runs/20/cancel': { status: 409, data: { message: 'Cannot cancel a workflow run that is completed.' } },
    'GET /repos/DFXswiss/backend/actions/runs/20': run(afterCancel),
  });
  const warnings = [];
  const completed = new FakeGitHub(routes('completed'));
  assert.equal(
    await rerunLocalWorkflow(new GitHubClient({ token: 't', fetchImpl: completed.fetch.bind(completed) }), BACKEND_REPO, BACKEND_SHA, {
      wait: false,
      cancelInProgress: true,
      warn: (message) => warnings.push(message),
    }),
    true,
  );
  assert.deepEqual(completed.reruns().map((call) => call.key), ['POST /repos/DFXswiss/backend/actions/jobs/201/rerun']);
  assert.deepEqual(warnings, []);

  const running = new FakeGitHub(routes('in_progress'));
  await assert.rejects(
    rerunLocalWorkflow(new GitHubClient({ token: 't', fetchImpl: running.fetch.bind(running) }), BACKEND_REPO, BACKEND_SHA, {
      wait: false,
      cancelInProgress: true,
      warn: (message) => warnings.push(message),
    }),
    /Cannot cancel/,
  );
  assert.equal(running.reruns().length, 0);
});

test('invalidate fails closed without waiting for a local run in progress', async () => {
  const fake = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': new Error('inspection exploded'),
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml', runStatus: 'queued' }),
  });
  const { deps: injected } = deps(fake);
  assert.equal(
    await main(['invalidate'], { ...injected, env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', RUN_URL } }),
    1,
  );
  assert.equal(fake.statusPosts().length, 1);
  assert.equal(fake.statusPosts()[0].body.state, 'failure');
  assert.equal(fake.reruns().length, 0);
  assert.equal(fake.calls.some((call) => call.key === 'GET /repos/DFXswiss/app/actions/runs/10'), false);
});

test('the fail-closed command never polls and cancels only a companion run in progress', async () => {
  const fake = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(),
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml', runStatus: 'in_progress' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml', runStatus: 'queued' }),
    'POST /repos/DFXswiss/backend/actions/runs/20/cancel': { status: 202, data: {} },
  });
  const { deps: injected } = deps(fake);
  assert.equal(
    await main(['fail-closed'], { ...injected, env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', RUN_URL } }),
    1,
  );
  assert.equal(fake.statusPosts().length, 2);
  assert.equal(fake.reruns().length, 0);
  assert.deepEqual(fake.cancels().map((call) => call.key), ['POST /repos/DFXswiss/backend/actions/runs/20/cancel']);
  assert.equal(fake.calls.some((call) => call.key === 'GET /repos/DFXswiss/app/actions/runs/10'), false);
});

test('a truncated companion file list is an invalid pair', async () => {
  const { GitHubClient } = await import('./github.mjs');
  const fake = new FakeGitHub(
    validPairRoutes({
      backend: backendPull(34, { changedFiles: 2 }),
      backendFiles: [{ filename: 'e2e-companion.json', status: 'modified' }],
    }),
  );
  const result = await inspectPair({
    client: new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) }),
    startRepo: APP_REPO,
    startPr: 12,
  });
  assert.equal(result.valid, false);
  assert.match(result.reason, /DFXswiss\/backend#34 file list is incomplete; pairing cannot be verified/);
  assert.equal(result.backend_pull.number, 34);
});

test('inspectPair still propagates a non-truncation error from the companion file list', async () => {
  const { GitHubClient } = await import('./github.mjs');
  const fake = new FakeGitHub({
    ...validPairRoutes(),
    'GET /repos/DFXswiss/backend/pulls/34/files?per_page=100': { status: 502 },
  });
  await assert.rejects(
    () =>
      inspectPair({
        client: new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) }),
        startRepo: APP_REPO,
        startPr: 12,
      }),
    /failed \(502\)/,
  );
});

test('the fail-closed helper finds the companion from the start head without an App status', async () => {
  const fake = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(),
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(34),
    'GET /repos/DFXswiss/backend/pulls/34/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content(companion(BACKEND_REPO, 34)),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [
      status({
        description: pairDescription(78),
      }),
    ],
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 1 },
    ...localRunRoutes({
      repo: BACKEND_REPO,
      sha: BACKEND_SHA,
      runId: 20,
      jobId: 201,
      path: '.github/workflows/api-pr.yaml',
    }),
  });
  const { deps: injected } = deps(fake);
  const original = new Error('start file list is truncated');
  const { GitHubClient } = await import('./github.mjs');
  const client = new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) });

  await assert.rejects(
    () =>
      failClosedAfterError(
        client,
        { E2E_PAIR_APP_SLUG: SLUG, RUN_URL },
        injected,
        APP_REPO,
        12,
        original,
      ),
    (error) => error === original,
  );
  const posted = fake.statusPosts();
  assert.deepEqual(
    posted.map((post) => `${post.key} ${post.body.state}`),
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA} failure`],
  );
  assert.deepEqual(
    fake.reruns().map((call) => call.key),
    ['POST /repos/DFXswiss/backend/actions/jobs/201/rerun'],
  );

  const fromBackend = new FakeGitHub({
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(34),
    'GET /repos/DFXswiss/app/pulls/12': appPull(),
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: content(companion(APP_REPO, 12)),
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
  });
  const { deps: fromBackendDeps } = deps(fromBackend);
  const fromBackendClient = new GitHubClient({ token: 't', fetchImpl: fromBackend.fetch.bind(fromBackend) });
  await assert.rejects(
    () =>
      failClosedAfterError(
        fromBackendClient,
        { E2E_PAIR_APP_SLUG: SLUG, RUN_URL, PREVIOUS_SHA: BACKEND_SHA },
        fromBackendDeps,
        BACKEND_REPO,
        34,
        original,
      ),
    (error) => error === original,
  );
  assert.deepEqual(
    fromBackend.statusPosts().map((post) => `${post.key} ${post.body.state}`),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA} failure`],
  );
  assert.deepEqual(
    fromBackend.reruns().map((call) => call.key),
    ['POST /repos/DFXswiss/app/actions/jobs/101/rerun'],
  );
});

test('invalidate on a backend push finds the previous app companion without a start-head status', async () => {
  const fake = new FakeGitHub({
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(34, { changedFiles: 2 }),
    'GET /repos/DFXswiss/backend/pulls/34/files?per_page=100': [
      { filename: 'e2e-companion.json', status: 'modified' },
    ],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: { status: 404 },
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content(
      companion(APP_REPO, 12),
    ),
    'GET /repos/DFXswiss/app/pulls/12': appPull(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    ...localRunRoutes({
      repo: APP_REPO,
      sha: APP_SHA,
      runId: 10,
      jobId: 101,
      path: '.github/workflows/pr.yml',
    }),
  });
  const { deps: injected, errors } = deps(fake);
  assert.equal(
    await main(['invalidate'], {
      ...injected,
      env: {
        ...injected.env,
        START_REPO: BACKEND_REPO,
        START_PR: '34',
        PREVIOUS_SHA: PREVIOUS_BACKEND_SHA,
        RUN_URL,
      },
    }),
    1,
  );
  assert.match(errors.at(-1), /truncated/);
  assert.deepEqual(
    fake.statusPosts().map((post) => `${post.key} ${post.body.state}`),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA} failure`],
  );
  assert.deepEqual(
    fake.reruns().map((call) => call.key),
    ['POST /repos/DFXswiss/app/actions/jobs/101/rerun'],
  );
});

test('the fail-closed helper leaves a fallback companion that names a different backend unchanged', async () => {
  const { GitHubClient } = await import('./github.mjs');
  const fake = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(),
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(34),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: { status: 404 },
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content(companion(BACKEND_REPO, 34)),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [
      status({ description: `pair app#12@${APP_SHA} backend#35@${BACKEND_SHA} run 78` }),
    ],
  });
  const { deps: injected } = deps(fake);
  const original = new Error('start file list is truncated');

  await assert.rejects(
    () =>
      failClosedAfterError(
        new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) }),
        { E2E_PAIR_APP_SLUG: SLUG, RUN_URL, PREVIOUS_SHA },
        injected,
        APP_REPO,
        12,
        original,
      ),
    (error) => error === original,
  );
  assert.equal(fake.statusPosts().length, 0);
  assert.equal(fake.reruns().length, 0);

  const unreadable = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: new Error('offline'),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content('bad'),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [],
  });
  const { deps: unreadableDeps, errors: unreadableErrors } = deps(unreadable);
  await assert.rejects(
    () =>
      failClosedAfterError(
        new GitHubClient({ token: 't', fetchImpl: unreadable.fetch.bind(unreadable) }),
        { E2E_PAIR_APP_SLUG: SLUG, RUN_URL, PREVIOUS_SHA },
        unreadableDeps,
        APP_REPO,
        12,
        original,
      ),
    (error) => error === original,
  );
  const fallbackErrors = unreadableErrors.filter((message) => /fail-closed companion fallback failed/.test(message));
  assert.equal(fallbackErrors.length, 2);
  assert.match(fallbackErrors[0], /offline/);
  assert.match(fallbackErrors[1], /invalid e2e-companion\.json/);
});

test('reconcile invalidates the pair when the companion file list is truncated', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes({ backend: backendPull(34, { changedFiles: 2 }) }),
    'GET /repos/DFXswiss/backend/pulls/34/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
  });
  const { deps: injected, errors, logs } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  assert.equal(errors.length, 0);
  const posted = fake.statusPosts();
  assert.deepEqual(
    posted.map((post) => `${post.key} ${post.body.state}`),
    [
      `POST /repos/DFXswiss/app/statuses/${APP_SHA} pending`,
      `POST /repos/DFXswiss/app/statuses/${APP_SHA} failure`,
    ],
  );
  assert.match(posted[1].body.description, /file list is incomplete/);
  assert.deepEqual(
    fake.reruns().map((call) => call.key),
    ['POST /repos/DFXswiss/app/actions/jobs/101/rerun'],
  );
  assert.match(logs.join('\n'), /reconcile app#12: invalidated/);
});

test('invalidate posts the normal invalid status when the companion file list is truncated', async () => {
  const fake = new FakeGitHub({
    ...validPairRoutes({ backend: backendPull(34, { changedFiles: 2 }) }),
    'GET /repos/DFXswiss/backend/pulls/34/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
  });
  const { deps: injected, errors } = deps(fake);
  assert.equal(
    await main(['invalidate'], {
      ...injected,
      env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', RUN_URL },
    }),
    0,
  );
  assert.equal(errors.length, 0);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].key, `POST /repos/DFXswiss/app/statuses/${APP_SHA}`);
  assert.equal(posted[0].body.state, 'pending');
  assert.equal(posted[0].body.description, 'pair re-evaluation pending');
  assert.deepEqual(
    fake.reruns().map((call) => call.key),
    ['POST /repos/DFXswiss/app/actions/jobs/101/rerun'],
  );
});

test('reconcile fails closed when the visited file list is truncated', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12]),
    'GET /repos/DFXswiss/app/pulls/12': appPull(12, { changedFiles: 2 }),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
  });
  const { deps: injected, logs } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 1);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].key, `POST /repos/DFXswiss/app/statuses/${APP_SHA}`);
  assert.equal(posted[0].body.state, 'failure');
  assert.deepEqual(
    fake.reruns().map((call) => call.key),
    ['POST /repos/DFXswiss/app/actions/jobs/101/rerun'],
  );
  assert.match(logs.join('\n'), /1 failed/);
});

test('reconcile leaves a GitHub outage without changing a status', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    'GET /repos/DFXswiss/backend/pulls/34/files?per_page=100': { status: 502 },
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
  });
  const { deps: injected, errors, logs } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 1);
  assert.equal(fake.statusPosts().length, 0);
  assert.equal(fake.reruns().length, 0);
  assert.match(errors.join('\n'), /failed \(502\)/);
  assert.match(logs.join('\n'), /1 failed/);

  const cleanupFails = new FakeGitHub({
    ...openPulls([12]),
    'GET /repos/DFXswiss/app/pulls/12': appPull(12, { changedFiles: 2 }),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: { status: 500 },
  });
  const { deps: cleanupFailsDeps, errors: cleanupFailsErrors } = deps(cleanupFails);
  assert.equal(await main(['reconcile'], { ...cleanupFailsDeps, env: reconcileEnv() }), 1);
  assert.equal(cleanupFails.statusPosts().length, 0);
  assert.match(cleanupFailsErrors.join('\n'), /fail-closed status lookup failed/);
  assert.match(cleanupFailsErrors.join('\n'), /::error::reconcile app#12: .*file list.*truncated/);
});

test('invalidate on a push rethrows a truncated current-pair file list', async () => {
  const fake = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(12, { changedFiles: 2 }),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
  });
  const { deps: injected, errors, logs } = deps(fake);
  assert.equal(
    await main(['invalidate'], {
      ...injected,
      env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', RUN_URL },
    }),
    1,
  );
  assert.equal(errors.some((message) => /truncated/.test(message)), true);
  assert.equal(logs.some((message) => /could not be inspected/.test(message)), false);
  assert.equal(fake.statusPosts().length, 0);
  assert.equal(fake.reruns().length, 0);
});

test('a truncated backend dispatch fails closed on an attested app head and reruns it', async () => {
  const fake = new FakeGitHub({
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(34, { changedFiles: 2 }),
    'GET /repos/DFXswiss/backend/pulls/34/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    'GET /repos/DFXswiss/app/pulls/12': appPull(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, path: '.github/workflows/api-pr.yaml' }),
  });
  const { deps: injected, errors } = deps(fake);
  const code = await main(['resolve'], {
    ...injected,
    env: {
      ...injected.env,
      ...resolveEnv(),
      EVENT_NAME: 'repository_dispatch',
      START_REPO: BACKEND_REPO,
      START_PR: '34',
    },
  });
  assert.equal(code, 1);
  assert.equal(errors.some((message) => /truncated/.test(message)), true);
  const posted = fake.statusPosts().filter((post) => post.body.state === 'failure');
  assert.equal(posted.some((post) => post.key === `POST /repos/DFXswiss/app/statuses/${APP_SHA}`), true);
  assert.equal(
    posted.every((post) => /^pair could not be verified: .*truncated/.test(post.body.description)),
    true,
  );
  assert.equal(
    fake.reruns().some((call) => call.key === 'POST /repos/DFXswiss/app/actions/jobs/101/rerun'),
    true,
  );
});

test('main reports a non-Error rejection and returns 1', async () => {
  const { deps: injected, errors } = deps(new FakeGitHub());
  const failure = 'plain failure';
  const client = {
    async paginate() {
      throw failure;
    },
  };
  assert.equal(
    await main(['reconcile'], {
      ...injected,
      client,
      env: reconcileEnv(),
    }),
    1,
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /plain failure/);
});

test('invalidate fails closed on an inspection error and reports the open attested heads', async () => {
  const fake = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': new Error('inspection exploded'),
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
  });
  const { deps: injected, errors } = deps(fake);
  assert.equal(
    await main(['invalidate'], {
      ...injected,
      env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', RUN_URL },
    }),
    1,
  );
  assert.equal(errors.some((message) => /inspection exploded/.test(message)), true);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].key, `POST /repos/DFXswiss/app/statuses/${APP_SHA}`);
  assert.equal(posted[0].body.state, 'failure');
  assert.equal(
    fake.reruns().some((call) => call.key === 'POST /repos/DFXswiss/app/actions/jobs/101/rerun'),
    true,
  );
});

test('invalidate on close fails closed when a post-inspection read fails', async () => {
  const closedApp = appPull(12, { state: 'closed', merged: false });
  const fake = new FakeGitHub({
    ...validPairRoutes({ app: closedApp }),
    'GET /repos/DFXswiss/backend/pulls/34/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    ...localRunRoutes({
      repo: BACKEND_REPO,
      sha: BACKEND_SHA,
      runId: 20,
      jobId: 201,
      path: '.github/workflows/api-pr.yaml',
    }),
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 1 },
  });
  const { deps: injected, errors } = deps(fake);
  const fetch = async (url, options = {}) => {
    const key = FakeGitHub.key(url, options.method || 'GET');
    if (key === 'GET /repos/DFXswiss/backend/pulls/34/files?per_page=100') {
      throw new Error('companion files unavailable');
    }
    return fake.fetch(url, options);
  };
  assert.equal(
    await main(['invalidate'], {
      ...injected,
      fetch,
      env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', CLOSED: 'true', MERGED: 'false', RUN_URL },
    }),
    1,
  );
  const posted = fake.statusPosts();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].key, `POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`);
  assert.equal(posted[0].body.state, 'failure');
  assert.match(posted[0].body.description, /companion files unavailable/);
  assert.deepEqual(
    fake.reruns().map((call) => call.key),
    ['POST /repos/DFXswiss/backend/actions/jobs/201/rerun'],
  );
  assert.match(errors.at(-1), /companion files unavailable/);
});

test('the fail-closed helper still rethrows the original error when its own lookup fails', async () => {
  const lookup = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': new Error('pull offline'),
  });
  const { deps: lookupDeps, errors: lookupErrors } = deps(lookup);
  assert.equal(await main(['resolve'], { ...lookupDeps, env: { ...lookupDeps.env, ...resolveEnv() } }), 1);
  assert.match(lookupErrors[0], /fail-closed status lookup failed: Error: pull offline/);
  assert.match(lookupErrors.at(-1), /pull offline/);

  const cleanup = new FakeGitHub({
    ...validPairRoutes({ app: appPull(12, { changedFiles: 2 }) }),
    ...backendStatuses(BACKEND_SHA, []),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: new Error('post offline'),
  });
  const { deps: cleanupDeps, errors: cleanupErrors } = deps(cleanup);
  assert.equal(await main(['resolve'], { ...cleanupDeps, env: { ...cleanupDeps.env, ...resolveEnv() } }), 1);
  assert.match(cleanupErrors[0], /fail-closed cleanup failed: Error: post offline/);
  assert.match(cleanupErrors.at(-1), /truncated/);

  const rerun = new FakeGitHub({
    ...validPairRoutes({ app: appPull(12, { changedFiles: 2 }) }),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, []),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    ...localRunRoutes({
      repo: APP_REPO,
      sha: APP_SHA,
      runId: 10,
      jobId: 101,
      path: '.github/workflows/pr.yml',
    }),
    'POST /repos/DFXswiss/app/actions/jobs/101/rerun': new Error('rerun offline'),
  });
  const { deps: rerunDeps, errors: rerunErrors } = deps(rerun);
  assert.equal(await main(['resolve'], { ...rerunDeps, env: { ...rerunDeps.env, ...resolveEnv() } }), 1);
  assert.equal(rerun.statusPosts().length, 1);
  assert.match(rerunErrors[0], /fail-closed cleanup failed: Error: rerun offline/);
  assert.match(rerunErrors.at(-1), /truncated/);
});

test('the fail-closed helper skips starts it cannot prove are open', async () => {
  const cases = [
    ['missing start', {}, 1],
    ['closed start', { 'GET /repos/DFXswiss/app/pulls/12': appPull(12, { state: 'closed', merged: false }) }, 3],
    ['invalid start head', { 'GET /repos/DFXswiss/app/pulls/12': appPull(12, { sha: 'bad' }) }, 1],
  ];
  for (const [name, routes, expectedCalls] of cases) {
    const fake = new FakeGitHub(routes);
    const { GitHubClient } = await import('./github.mjs');
    const client = new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) });
    const original = new Error('original failure');
    await assert.rejects(
      () =>
        failClosedAfterError(client, { E2E_PAIR_APP_SLUG: SLUG, RUN_URL }, { error: () => {} }, APP_REPO, 12, original),
      (error) => error === original,
      name,
    );
    assert.equal(fake.calls.length, expectedCalls, name);
  }

  // A throwable without a message still yields a readable failure reason.
  await assert.rejects(
    () =>
      failClosedAfterError(
        {},
        { E2E_PAIR_APP_SLUG: SLUG, RUN_URL },
        { error: () => {} },
        'unsupported/repo',
        12,
        'plain failure',
      ),
    (error) => error === 'plain failure',
  );

  const noSlug = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
  });
  const { GitHubClient } = await import('./github.mjs');
  const original = new Error('original failure');
  await assert.rejects(
    () =>
      failClosedAfterError(
        new GitHubClient({ token: 't', fetchImpl: noSlug.fetch.bind(noSlug) }),
        { RUN_URL },
        { error: () => {} },
        APP_REPO,
        12,
        original,
      ),
    /pairing app slug unavailable/,
  );
  assert.equal(noSlug.statusPosts().length, 0);

  const fromBackend = new FakeGitHub({
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(),
    'GET /repos/DFXswiss/app/pulls/12': appPull(),
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 2 },
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, path: '.github/workflows/api-pr.yaml' }),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/pr.yml' }),
  });
  await assert.rejects(
    () =>
      failClosedAfterError(
        new GitHubClient({ token: 't', fetchImpl: fromBackend.fetch.bind(fromBackend) }),
        { E2E_PAIR_APP_SLUG: SLUG, RUN_URL },
        { error: () => {} },
        BACKEND_REPO,
        34,
        original,
      ),
    (error) => error === original,
  );
  assert.equal(fromBackend.statusPosts().length, 2);
});

test('the fail-closed helper recovers a pair behind a newer invalidation and fails both heads', async () => {
  const fake = new FakeGitHub({
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    'GET /repos/DFXswiss/app/pulls/12': appPull(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [
      status({
        id: 2,
        state: 'pending',
        description: 'pair re-evaluation pending',
        createdAt: '2026-01-01T00:01:00Z',
      }),
      status({ id: 1, description: pairDescription(), createdAt: '2026-01-01T00:00:00Z' }),
    ],
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(),
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 3 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 4 },
  });
  const { GitHubClient } = await import('./github.mjs');
  const client = new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) });
  const original = new Error('original failure');

  await assert.rejects(
    () =>
      failClosedAfterError(
        client,
        { E2E_PAIR_APP_SLUG: SLUG, RUN_URL },
        { error: () => {} },
        APP_REPO,
        12,
        original,
      ),
    (error) => error === original,
  );

  const posted = fake.statusPosts();
  assert.equal(posted.length, 2);
  assert.deepEqual(
    posted.map((post) => post.key),
    [
      `POST /repos/DFXswiss/app/statuses/${APP_SHA}`,
      `POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`,
    ],
  );
  assert.equal(posted.every((post) => post.body.state === 'failure'), true);
  assert.deepEqual(
    fake.reruns().map((call) => call.key),
    [
      'POST /repos/DFXswiss/app/actions/jobs/101/rerun',
      'POST /repos/DFXswiss/backend/actions/jobs/201/rerun',
    ],
  );
});

test('the fail-closed helper posts both failure statuses before rerunning either head', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { GitHubClient } = await import('./github.mjs');
  const { deps: injected } = deps(fake);
  const original = new Error('original failure');

  await assert.rejects(
    () =>
      failClosedAfterError(
        new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) }),
        { E2E_PAIR_APP_SLUG: SLUG, RUN_URL },
        injected,
        APP_REPO,
        12,
        original,
      ),
    (error) => error === original,
  );

  assert.deepEqual(
    fake.calls
      .filter(
        (call) =>
          call.key.startsWith('POST ') &&
          (call.key.includes('/statuses/') || call.key.endsWith('/rerun')),
      )
      .map((call) => call.key),
    [
      `POST /repos/DFXswiss/app/statuses/${APP_SHA}`,
      `POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`,
      'POST /repos/DFXswiss/app/actions/jobs/101/rerun',
      'POST /repos/DFXswiss/backend/actions/jobs/201/rerun',
    ],
  );
});

test('the fail-closed helper finds a closed start companion from an older pair status', async () => {
  const fake = new FakeGitHub({
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    'GET /repos/DFXswiss/app/pulls/12': appPull(12, { state: 'closed', merged: false }),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [
      status({
        id: 2,
        state: 'pending',
        description: 'pair re-evaluation pending',
        createdAt: '2026-01-01T00:01:00Z',
      }),
      status({ id: 1, description: pairDescription(), createdAt: '2026-01-01T00:00:00Z' }),
    ],
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(),
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 3 },
  });
  const { GitHubClient } = await import('./github.mjs');
  const client = new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) });
  const original = new Error('original failure');

  await assert.rejects(
    () =>
      failClosedAfterError(
        client,
        { E2E_PAIR_APP_SLUG: SLUG, RUN_URL },
        { error: () => {} },
        APP_REPO,
        12,
        original,
      ),
    (error) => error === original,
  );

  const posted = fake.statusPosts();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].key, `POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`);
  assert.equal(posted[0].body.state, 'failure');
  assert.deepEqual(
    fake.reruns().map((call) => call.key),
    ['POST /repos/DFXswiss/backend/actions/jobs/201/rerun'],
  );
});

test('the fail-closed helper leaves a companion that names another pair unchanged', async () => {
  const secondAppSha = '9'.repeat(40);
  const cases = [
    [
      'another pair',
      status({ description: `pair app#13@${secondAppSha} backend#34@${BACKEND_SHA} run 78` }),
      1,
    ],
    [
      'another backend',
      status({ description: `pair app#12@${APP_SHA} backend#35@${BACKEND_SHA} run 78` }),
      1,
    ],
    ['same pair', status({ description: pairDescription() }), 2],
    ['unparseable', status({ description: 'pair re-evaluation pending' }), 1],
  ];
  for (const [name, companionStatus, expectedPosts] of cases) {
    const fake = new FakeGitHub({
      ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
      ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
      'GET /repos/DFXswiss/backend/pulls/34': backendPull(),
      [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
      'GET /repos/DFXswiss/app/pulls/12': appPull(),
      [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [companionStatus],
      [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 1 },
      [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 2 },
    });
    const { GitHubClient } = await import('./github.mjs');
    const client = new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) });
    const original = new Error('original failure');

    await assert.rejects(
      () =>
        failClosedAfterError(
          client,
          { E2E_PAIR_APP_SLUG: SLUG, RUN_URL },
          { error: () => {} },
          BACKEND_REPO,
          34,
          original,
        ),
      (error) => error === original,
      name,
    );

    assert.deepEqual(
      fake.statusPosts().map((post) => post.key),
      [
        `POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`,
        ...(name === 'same pair' ? [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`] : []),
      ],
      name,
    );
    assert.equal(fake.statusPosts().length, expectedPosts, name);
    assert.deepEqual(
      fake.reruns().map((call) => call.key),
      [
        'POST /repos/DFXswiss/backend/actions/jobs/201/rerun',
        ...(name === 'same pair' ? ['POST /repos/DFXswiss/app/actions/jobs/101/rerun'] : []),
      ],
      name,
    );
  }
});

test('the fail-closed helper collects only heads with an actionable App status', async () => {
  const companionCases = [
    // inspectPair throws on the truncated start file list before it reads the
    // companion, so every companion read below belongs to the helper.
    ['no status', [], 0, 0],
    ['unparseable pair', [status({ state: 'pending', description: 'pair re-evaluation pending' })], 0, 1],
    ['foreign creator', [status({ description: pairDescription(), creator: { login: 'human', type: 'User' } })], 0, 0],
    ['failure status', [status({ state: 'failure', description: pairDescription() })], 1, 0],
    ['pending status', [status({ state: 'pending', description: pairDescription() })], 1, 1],
    ['success status', [status({ description: pairDescription() })], 1, 1],
    ['error status', [status({ state: 'error', description: pairDescription() })], 1, 0],
    ['closed companion', [status({ description: pairDescription() })], 1, 1],
    ['invalid companion head', [status({ description: pairDescription() })], 1, 1],
    ['missing companion', [status({ description: pairDescription() })], 1, 1],
    ['generic pending', [status({ state: 'pending', description: 'pair re-evaluation pending' })], 0, 1],
  ];
  const companionPulls = {
    'closed companion': backendPull(34, { state: 'closed', merged: false }),
    'invalid companion head': backendPull(34, { sha: 'bad' }),
    'missing companion': { status: 404 },
  };
  for (const [name, appStatuses, companionReads, postedCount] of companionCases) {
    const fake = new FakeGitHub({
      'GET /repos/DFXswiss/app/pulls/12': appPull(12, { changedFiles: 2 }),
      'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
      'GET /repos/DFXswiss/backend/pulls/34': companionPulls[name] || backendPull(34),
      [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: appStatuses,
      [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
      [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
      ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/pr.yml' }),
    });
    const { deps: injected, errors } = deps(fake);
    assert.equal(
      await main(['invalidate'], {
        ...injected,
        env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', RUN_URL },
      }),
      1,
      name,
    );
    assert.equal(
      fake.calls.filter((call) => call.key === 'GET /repos/DFXswiss/backend/pulls/34').length,
      companionReads,
      name,
    );
    assert.equal(fake.statusPosts().length, postedCount, name);
    assert.match(errors.at(-1), /truncated/, name);
  }
});

test('fail-closed fails open attested heads and rejects an invalid start', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, errors } = deps(fake);
  assert.equal(
    await main(['fail-closed'], {
      ...injected,
      env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', RUN_URL },
    }),
    1,
  );
  const posted = fake.statusPosts();
  assert.equal(posted.length, 2);
  assert.equal(posted.every((post) => post.body.state === 'failure'), true);
  assert.equal(
    posted.every((post) => /resolve job failed before the pair was evaluated/.test(post.body.description)),
    true,
  );
  assert.deepEqual(
    fake.reruns().map((call) => call.key).sort(),
    [
      'POST /repos/DFXswiss/app/actions/jobs/101/rerun',
      'POST /repos/DFXswiss/backend/actions/jobs/201/rerun',
    ],
  );
  assert.match(errors.at(-1), /resolve job failed before the pair was evaluated/);

  const invalid = new FakeGitHub();
  const { deps: invalidDeps, errors: invalidErrors } = deps(invalid);
  assert.equal(
    await main(['fail-closed'], {
      ...invalidDeps,
      env: { ...invalidDeps.env, START_REPO: APP_REPO, START_PR: '0', RUN_URL },
    }),
    1,
  );
  assert.match(invalidErrors.at(-1), /START_PR is not a positive integer/);
  assert.equal(invalid.statusPosts().length, 0);
  assert.equal(
    await main(['fail-closed'], {
      ...invalidDeps,
      env: { ...invalidDeps.env, START_REPO: 'other/repo', START_PR: '12', RUN_URL },
    }),
    1,
  );
  assert.match(invalidErrors.at(-1), /unsupported repository other\/repo/);
  assert.equal(invalid.statusPosts().length, 0);
});

test('a closed non-develop start still fails its mutual open companion', async () => {
  const closedApp = appPull(12, { state: 'closed', merged: false, base: 'main' });
  const fake = new FakeGitHub({
    ...validPairRoutes({ app: closedApp }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 1 },
  });
  const { deps: injected } = deps(fake);
  assert.equal(await main(['invalidate'], { ...injected, env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', CLOSED: 'true', MERGED: 'false', RUN_URL } }), 0);
  assert.equal(fake.statusPosts().length, 1);
  assert.equal(fake.statusPosts()[0].body.state, 'failure');
  assert.equal(fake.reruns().length, 1);
});

test('inspectPair fails closed for every invalid resolution branch', async () => {
  const cases = [
    { name: 'missing pull', routes: {}, reason: /not found/ },
    { name: 'inactive app file', routes: validPairRoutes({ appFiles: [{ filename: 'e2e-companion.json', status: 'removed' }] }), reason: /not active/ },
    { name: 'missing app companion', routes: { ...validPairRoutes(), [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: { status: 404 } }, reason: /invalid e2e-companion/ },
    { name: 'invalid app companion', routes: { ...validPairRoutes(), [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content('{"repository":"wrong","pull_request":34}') }, reason: /invalid e2e-companion/ },
    { name: 'missing backend pull', routes: { ...validPairRoutes(), 'GET /repos/DFXswiss/backend/pulls/34': { status: 404 } }, reason: /not found/ },
    { name: 'inactive backend file', routes: validPairRoutes({ backendFiles: [{ filename: 'e2e-companion.json', status: 'removed' }] }), reason: /not active/ },
    { name: 'missing backend companion', routes: { ...validPairRoutes(), [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: { status: 404 } }, reason: /invalid e2e-companion/ },
    { name: 'invalid backend companion', routes: { ...validPairRoutes(), [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: content('{"repository":"wrong","pull_request":12}') }, reason: /invalid e2e-companion/ },
    { name: 'not mutual', routes: { ...validPairRoutes(), [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: content(companion(APP_REPO, 13)) }, reason: /do not point/ },
    { name: 'app base', routes: validPairRoutes({ app: appPull(12, { base: 'main' }) }), reason: /base is main/ },
    { name: 'backend base', routes: validPairRoutes({ backend: backendPull(34, { base: 'main' }) }), reason: /base is main/ },
    { name: 'app base missing', routes: { ...validPairRoutes(), 'GET /repos/DFXswiss/app/pulls/12': { ...appPull(), base: null } }, reason: /base is unknown/ },
    { name: 'backend base missing', routes: { ...validPairRoutes(), 'GET /repos/DFXswiss/backend/pulls/34': { ...backendPull(), base: null } }, reason: /base is unknown/ },
  ];
  const { GitHubClient } = await import('./github.mjs');
  for (const item of cases) {
    const fake = new FakeGitHub(item.routes);
    const result = await inspectPair({
      client: new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) }),
      startRepo: APP_REPO,
      startPr: 12,
    });
    assert.equal(result.valid, false, item.name);
    assert.match(result.reason, item.reason, item.name);
  }
});

test('inspectPair uses merged companion commits and resolves closed-unmerged companions', async () => {
  const { GitHubClient } = await import('./github.mjs');
  const mergedBackend = backendPull(34, { state: 'closed', merged: true });
  const mergedFake = new FakeGitHub(validPairRoutes({ backend: mergedBackend }));
  const merged = await inspectPair({
    client: new GitHubClient({ token: 't', fetchImpl: mergedFake.fetch.bind(mergedFake) }),
    startRepo: APP_REPO,
    startPr: 12,
  });
  assert.equal(merged.valid, true);
  assert.equal(merged.backend_merged, true);
  assert.equal(merged.backend_sha, MERGE_SHA);

  const closedBackend = backendPull(34, { state: 'closed', merged: false });
  const closedFake = new FakeGitHub({
    ...validPairRoutes({ backend: closedBackend }),
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: content(companion(APP_REPO, 12)),
  });
  const closed = await inspectPair({
    client: new GitHubClient({ token: 't', fetchImpl: closedFake.fetch.bind(closedFake) }),
    startRepo: APP_REPO,
    startPr: 12,
  });
  assert.equal(closed.valid, false);
  assert.equal(closed.reason, 'companion closed without merge');
  assert.equal(closed.backend_pr, 34);
  assert.equal(closed.backend_pull.state, 'closed');
});

test('a closed-unmerged start resolves its companion but tolerates unreadable hints', async () => {
  const { GitHubClient } = await import('./github.mjs');
  const closedApp = appPull(12, { state: 'closed', merged: false });
  const fake = new FakeGitHub(validPairRoutes({ app: closedApp }));
  const result = await inspectPair({
    client: new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) }),
    startRepo: APP_REPO,
    startPr: 12,
  });
  assert.equal(result.valid, false);
  assert.equal(result.reason, 'companion closed without merge');
  assert.equal(result.backend_pr, 34);

  const noHint = new FakeGitHub({
    ...validPairRoutes({ app: closedApp }),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: { status: 404 },
  });
  const noHintResult = await inspectPair({
    client: new GitHubClient({ token: 't', fetchImpl: noHint.fetch.bind(noHint) }),
    startRepo: APP_REPO,
    startPr: 12,
  });
  assert.equal(noHintResult.valid, false);
  assert.equal(noHintResult.backend_pr, null);

  const badHint = new FakeGitHub({
    ...validPairRoutes({ app: closedApp }),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content('bad'),
  });
  const badHintResult = await inspectPair({
    client: new GitHubClient({ token: 't', fetchImpl: badHint.fetch.bind(badHint) }),
    startRepo: APP_REPO,
    startPr: 12,
  });
  assert.equal(badHintResult.valid, false);
  assert.equal(badHintResult.backend_pr, null);

  const unreadableCompanion = new FakeGitHub({
    ...validPairRoutes({ app: closedApp }),
    'GET /repos/DFXswiss/backend/pulls/34': { status: 404 },
  });
  const unreadableResult = await inspectPair({
    client: new GitHubClient({ token: 't', fetchImpl: unreadableCompanion.fetch.bind(unreadableCompanion) }),
    startRepo: APP_REPO,
    startPr: 12,
  });
  assert.equal(unreadableResult.valid, false);
  assert.equal(unreadableResult.backend_pull, null);
});

test('closed-unmerged heads keep an invalid fallback head and tolerate a missing hint', async () => {
  const { GitHubClient } = await import('./github.mjs');
  const invalidStart = new FakeGitHub({
    ...validPairRoutes({ app: appPull(12, { state: 'closed', merged: false, sha: 'bad' }) }),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=bad`]: content(companion(BACKEND_REPO, 34)),
  });
  const startResult = await inspectPair({
    client: new GitHubClient({ token: 't', fetchImpl: invalidStart.fetch.bind(invalidStart) }),
    startRepo: APP_REPO,
    startPr: 12,
  });
  assert.equal(startResult.valid, false);
  assert.equal(startResult.app_sha, 'bad');
  assert.equal(startResult.backend_pr, 34);

  const noReadableHead = new FakeGitHub(
    validPairRoutes({ app: appPull(12, { state: 'closed', merged: false, sha: 1 }) }),
  );
  const noHeadResult = await inspectPair({
    client: new GitHubClient({ token: 't', fetchImpl: noReadableHead.fetch.bind(noReadableHead) }),
    startRepo: APP_REPO,
    startPr: 12,
  });
  assert.equal(noHeadResult.valid, false);
  assert.equal(noHeadResult.app_sha, '');
  assert.equal(noHeadResult.backend_pr, null);

  const invalidCompanion = new FakeGitHub(
    validPairRoutes({ backend: backendPull(34, { state: 'closed', merged: false, sha: 'bad' }) }),
  );
  const companionResult = await inspectPair({
    client: new GitHubClient({ token: 't', fetchImpl: invalidCompanion.fetch.bind(invalidCompanion) }),
    startRepo: APP_REPO,
    startPr: 12,
  });
  assert.equal(companionResult.valid, false);
  assert.equal(companionResult.backend_sha, 'bad');
  assert.equal(companionResult.reason, 'companion closed without merge');

  const noReadableBackend = new FakeGitHub(
    validPairRoutes({ backend: backendPull(34, { state: 'closed', merged: false, sha: 1 }) }),
  );
  const backendResult = await inspectPair({
    client: new GitHubClient({ token: 't', fetchImpl: noReadableBackend.fetch.bind(noReadableBackend) }),
    startRepo: BACKEND_REPO,
    startPr: 34,
  });
  assert.equal(backendResult.valid, false);
  assert.equal(backendResult.backend_sha, '');
});

test('a non-mutual pair posts its failure only on the starting side', async () => {
  const fake = new FakeGitHub({
    ...validPairRoutes(),
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: content(companion(APP_REPO, 13)),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/pr.yml' }),
  });
  const { deps: injected, writes } = deps(fake);
  assert.equal(await main(['resolve'], { ...injected, env: { ...injected.env, ...resolveEnv() } }), 0);
  assert.equal(writes[0][0].valid, 'false');
  assert.equal(fake.statusPosts().length, 1);
  assert.equal(fake.statusPosts()[0].key, `POST /repos/DFXswiss/app/statuses/${APP_SHA}`);
});

test('a non-mutual pair from the backend start posts only on the backend side', async () => {
  const fake = new FakeGitHub({
    ...validPairRoutes(),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content(companion(BACKEND_REPO, 35)),
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 1 },
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, path: '.github/workflows/api-pr.yaml' }),
  });
  const { deps: injected, writes } = deps(fake);
  assert.equal(
    await main(['resolve'], {
      ...injected,
      env: { ...injected.env, ...resolveEnv(), START_REPO: BACKEND_REPO, START_PR: '34' },
    }),
    0,
  );
  assert.equal(writes[0][0].valid, 'false');
  assert.equal(fake.statusPosts().length, 1);
  assert.equal(fake.statusPosts()[0].key, `POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`);
});

test('a closed dispatch side reopens without inventing a missing PR number', async () => {
  const cases = [
    ['backend start', BACKEND_REPO, 34, 'GET /repos/DFXswiss/backend/pulls/34', BACKEND_REPO, BACKEND_SHA],
    ['app start', APP_REPO, 12, 'GET /repos/DFXswiss/app/pulls/12', APP_REPO, APP_SHA],
  ];
  for (const [name, startRepo, startPr, pullRoute, fileRepo, sha] of cases) {
    const fake = new FakeGitHub({
      [pullRoute]: pull({ number: startPr, state: 'closed', merged: false, sha }),
      [`GET /repos/${fileRepo}/pulls/${startPr}/files?per_page=100`]: [
        { filename: 'e2e-companion.json', status: 'modified' },
      ],
    });
    const { deps: injected, writes } = deps(fake);
    assert.equal(
      await main(['resolve'], {
        ...injected,
        env: {
          ...injected.env,
          ...resolveEnv(),
          EVENT_NAME: 'repository_dispatch',
          START_REPO: startRepo,
          START_PR: String(startPr),
        },
      }),
      0,
      name,
    );
    assert.equal(writes[0][0].valid, 'false', name);
  }
});

test('closed-unmerged dispatch sides tolerate incomplete companion hints', async () => {
  const cases = [
    { startRepo: BACKEND_REPO, startPr: 34, pullRoute: 'GET /repos/DFXswiss/backend/pulls/34', sha: BACKEND_SHA, companionNumber: 12 },
    { startRepo: APP_REPO, startPr: 12, pullRoute: 'GET /repos/DFXswiss/app/pulls/12', sha: APP_SHA, companionNumber: 34 },
  ];
  for (const item of cases) {
    const closed = pull({ number: item.startPr, state: 'closed', merged: false, sha: item.sha });
    const missingPull = new FakeGitHub({
      [item.pullRoute]: closed,
      [`${item.pullRoute}/files?per_page=100`]: [{ filename: 'e2e-companion.json', status: 'modified' }],
      [`GET /repos/${item.startRepo}/contents/e2e-companion.json?ref=${item.sha}`]: content(
        companion(item.startRepo === APP_REPO ? BACKEND_REPO : APP_REPO, item.companionNumber),
      ),
      [`GET /repos/${item.startRepo === APP_REPO ? BACKEND_REPO : APP_REPO}/pulls/${item.companionNumber}/files?per_page=100`]: [
        { filename: 'e2e-companion.json', status: 'modified' },
      ],
    });
    const { deps: injected, writes } = deps(missingPull);
    assert.equal(
      await main(['resolve'], {
        ...injected,
        env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'repository_dispatch', START_REPO: item.startRepo, START_PR: String(item.startPr) },
      }),
      0,
    );
    assert.equal(writes[0][0].valid, 'false');

    const noCompanionFile = new FakeGitHub({
      [item.pullRoute]: closed,
      [`${item.pullRoute}/files?per_page=100`]: [{ filename: 'e2e-companion.json', status: 'modified' }],
      [`GET /repos/${item.startRepo}/contents/e2e-companion.json?ref=${item.sha}`]: { status: 404 },
    });
    const { deps: noFileDeps, writes: noFileWrites } = deps(noCompanionFile);
    assert.equal(
      await main(['resolve'], {
        ...noFileDeps,
        env: { ...noFileDeps.env, ...resolveEnv(), EVENT_NAME: 'repository_dispatch', START_REPO: item.startRepo, START_PR: String(item.startPr) },
      }),
      0,
    );
    assert.equal(noFileWrites[0][0].valid, 'false');

    const nonObjectPull = new FakeGitHub({
      [item.pullRoute]: closed,
      [`${item.pullRoute}/files?per_page=100`]: [{ filename: 'e2e-companion.json', status: 'modified' }],
      [`GET /repos/${item.startRepo}/contents/e2e-companion.json?ref=${item.sha}`]: content(
        companion(item.startRepo === APP_REPO ? BACKEND_REPO : APP_REPO, item.companionNumber),
      ),
      [`GET /repos/${item.startRepo === APP_REPO ? BACKEND_REPO : APP_REPO}/pulls/${item.companionNumber}`]: [],
    });
    const { deps: nonObjectDeps, errors: nonObjectErrors } = deps(nonObjectPull);
    assert.equal(
      await main(['resolve'], {
        ...nonObjectDeps,
        env: { ...nonObjectDeps.env, ...resolveEnv(), EVENT_NAME: 'repository_dispatch', START_REPO: item.startRepo, START_PR: String(item.startPr) },
      }),
      1,
    );
    assert.match(nonObjectErrors.at(-1), /is not an object/);
    assert.equal(
      nonObjectErrors.slice(0, -1).some((message) => /fail-closed status lookup failed/.test(message)),
      true,
    );
  }
});

test('reopen after merge skips closed companions', async () => {
  const appMerged = appPull(12, { state: 'closed', merged: true });
  const appMergedRoutes = validPairRoutes({ app: appMerged });
  const cases = [
    {
      name: 'backend side closed',
      routes: { ...appMergedRoutes, 'GET /repos/DFXswiss/backend/pulls/34': backendPull(34, { state: 'closed' }) },
      startRepo: APP_REPO,
      startPr: 12,
    },
    {
      name: 'app side closed',
      routes: { ...validPairRoutes({ backend: backendPull(34, { state: 'closed', merged: true }) }), 'GET /repos/DFXswiss/app/pulls/12': appPull(12, { state: 'closed' }) },
      startRepo: BACKEND_REPO,
      startPr: 34,
    },
  ];
  for (const item of cases) {
    const fake = new FakeGitHub(item.routes);
    const { deps: injected, writes } = deps(fake);
    assert.equal(
      await main(['resolve'], {
        ...injected,
        env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'pull_request_target', START_REPO: item.startRepo, START_PR: String(item.startPr) },
      }),
      0,
      item.name,
    );
    assert.equal(writes.length, 1, item.name);
  }
});

test('applyReviewGate checks each open side and skips a settled result', async () => {
  const fake = new FakeGitHub(validPairRoutes());
  const { GitHubClient } = await import('./github.mjs');
  const client = new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) });
  const invalid = await inspectPair({ client, startRepo: APP_REPO, startPr: 12 });
  const calls = [];
  const skipped = await applyReviewGate({ ...invalid, valid: false }, { reviewGate: async (args) => { calls.push(args); return { ok: true }; } });
  assert.equal(skipped.valid, false);
  assert.equal(calls.length, 0);

  const pending = await applyReviewGate({ ...invalid, valid: true }, { reviewGate: async ({ repo }) => (repo === APP_REPO ? { ok: false, reasons: [] } : { ok: false, reasons: ['missing'] }) });
  assert.equal(pending.valid, false);
  assert.equal(pending.review_pending, true);
  assert.match(pending.reason, /review gate failed/);
  assert.match(pending.reason, /missing/);

  const nullGate = await applyReviewGate({ ...invalid, valid: true }, { reviewGate: async () => null });
  assert.match(nullGate.reason, /review gate failed/);

  const threw = await applyReviewGate({ ...invalid, valid: true }, {
    reviewGate: async ({ repo }) => {
      throw repo === APP_REPO ? 'plain failure' : new Error('backend broke');
    },
  });
  assert.equal(threw.valid, false);
  assert.equal(threw.review_pending, false);
  assert.match(threw.reason, /review gate error: plain failure/);
  assert.match(threw.reason, /review gate error: backend broke/);

  const resolved = await resolvePair({ client, startRepo: APP_REPO, startPr: 12, reviewGate: async () => ({ ok: true, reasons: [] }) });
  assert.equal(resolved.valid, true);
});

test('resolve posts a running marker on every open head and writes outputs', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, writes, logs } = deps(fake);
  const code = await main(['resolve'], { ...injected, env: { ...injected.env, ...resolveEnv() } });
  assert.equal(code, 0);
  assert.equal(writes[0][0].valid, 'true');
  const posted = fake.statusPosts();
  assert.equal(posted.length, 2);
  assert.equal(posted[0].body.state, 'pending');
  assert.equal(posted[0].body.description, runningDescription(77));
  assert.equal(posted[1].body.description, runningDescription(77));
  assert.equal(fake.reruns().length, 2);
  assert.match(logs.at(-1), /Pair resolved/);
});

test('an invalid dispatch reruns each open local job only once', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    ...validPairRoutes({ backend: backendPull(34, { base: 'release' }) }),
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(34, { base: 'release' }),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, writes } = deps(fake);
  assert.equal(
    await main(['resolve'], {
      ...injected,
      env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'repository_dispatch', START_REPO: APP_REPO, START_PR: '12' },
    }),
    0,
  );
  assert.equal(writes[0][0].valid, 'false');
  assert.equal(writes[0][0].review_pending, 'false');
  assert.deepEqual(fake.reruns().map((call) => call.key), [
    'POST /repos/DFXswiss/app/actions/jobs/101/rerun',
    'POST /repos/DFXswiss/backend/actions/jobs/201/rerun',
  ]);
});

test('resolve turns review-gate misses into pending and does not rerun', async () => {
  const fake = new FakeGitHub({
    ...validPairRoutes(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, writes, errors } = deps(fake, {
    reviewGate: async ({ repo }) => ({ ok: repo !== BACKEND_REPO, reasons: ['second review comment missing'] }),
  });
  const code = await main(['resolve'], { ...injected, env: { ...injected.env, ...resolveEnv() } });
  assert.equal(code, 0);
  assert.equal(errors.length, 0);
  assert.equal(writes[0][0].valid, 'false');
  assert.equal(writes[0][0].review_pending, 'true');
  const posted = fake.statusPosts();
  assert.equal(posted.length, 2);
  assert.equal(posted[0].body.state, 'pending');
  assert.equal(posted[0].body.description, 'review gate not satisfied: DFXswiss/backend#34: second review comment missing');
  assert.equal(fake.reruns().length, 0);
});

test('a failing App status lookup during review-pending resolution fails closed', async () => {
  const fake = new FakeGitHub({
    ...validPairRoutes(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: { status: 404 },
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, writes, errors } = deps(fake, {
    reviewGate: async ({ repo }) => ({ ok: repo !== BACKEND_REPO, reasons: ['second review comment missing'] }),
  });
  assert.equal(await main(['resolve'], { ...injected, env: { ...injected.env, ...resolveEnv() } }), 1);
  assert.equal(writes.length, 0);
  assert.equal(fake.statusPosts().length, 0);
  assert.equal(fake.reruns().length, 0);
  assert.equal(errors.some((message) => /fail-closed status lookup failed/.test(message)), true);
  assert.equal(errors.some((message) => /failed \(404\)/.test(message)), true);
});

test('a throwing review gate posts failure on every open head and reruns both local jobs', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, writes } = deps(fake, {
    reviewGate: async ({ repo }) => {
      throw new Error(`${repo} gate exploded`);
    },
  });
  assert.equal(await main(['resolve'], { ...injected, env: { ...injected.env, ...resolveEnv() } }), 0);
  assert.equal(writes[0][0].review_pending, 'false');
  assert.match(writes[0][0].reason, /review gate error: DFXswiss\/app gate exploded/);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 2);
  assert.equal(posted.every((post) => post.body.state === 'failure'), true);
  assert.equal(
    posted.every((post) => /review gate error:/.test(post.body.description)),
    true,
  );
  assert.deepEqual(
    fake.reruns().map((call) => call.key).sort(),
    [
      'POST /repos/DFXswiss/app/actions/jobs/101/rerun',
      'POST /repos/DFXswiss/backend/actions/jobs/201/rerun',
    ],
  );
});

test('an internal review-gate error posts failure and reruns both local jobs', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const reviewGate = defaultReviewGate({
    env: { GH_TOKEN: 'token', REVIEW_GATE_PYTHON: 'python' },
    spawn: () => ({ status: 0, stdout: '{"ok":false,"error":true,"reasons":["review gate error: boom"]}' }),
  });
  const { deps: injected, writes } = deps(fake, { reviewGate });
  assert.equal(await main(['resolve'], { ...injected, env: { ...injected.env, ...resolveEnv() } }), 0);
  assert.equal(writes[0][0].review_pending, 'false');
  assert.match(writes[0][0].reason, /review gate error: review gate error: boom/);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 2);
  assert.equal(posted.every((post) => post.body.state === 'failure'), true);
  assert.deepEqual(
    fake.reruns().map((call) => call.key).sort(),
    [
      'POST /repos/DFXswiss/app/actions/jobs/101/rerun',
      'POST /repos/DFXswiss/backend/actions/jobs/201/rerun',
    ],
  );
});

test('defaultReviewGate rejects internal errors and invalid error flags', () => {
  const env = { GH_TOKEN: 'token', REVIEW_GATE_PYTHON: 'python' };
  assert.throws(
    () =>
      defaultReviewGate({
        env,
        spawn: () => ({ status: 0, stdout: '{"ok":false,"error":true,"reasons":["gate offline"]}' }),
      })({ repo: APP_REPO, pr: 12, head: APP_SHA }),
    /review gate error: gate offline/,
  );
  assert.throws(
    () =>
      defaultReviewGate({
        env,
        spawn: () => ({ status: 0, stdout: '{"ok":false,"error":"true","reasons":["gate offline"]}' }),
      })({ repo: APP_REPO, pr: 12, head: APP_SHA }),
    /review gate verdict is invalid/,
  );
});

test('comments rerun both local jobs when a deleted or edited review follows an App status', async () => {
  for (const [name, action, statusRepo] of [
    ['deleted review', 'deleted', APP_REPO],
    ['removed marker', 'edited', BACKEND_REPO],
  ]) {
    const appStatuses = statusRepo === APP_REPO ? [status({ description: pairDescription() })] : [];
    const backendStatuses = statusRepo === BACKEND_REPO ? [status({ description: pairDescription() })] : [];
    const fake = new FakeGitHub({
      ...openPairWithLocalRuns(),
      [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: appStatuses,
      [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: backendStatuses,
      [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
      [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    });
    const { deps: injected, writes } = deps(fake, {
      reviewGate: async ({ repo }) => ({ ok: repo !== BACKEND_REPO, reasons: ['review comment removed'] }),
    });
    assert.equal(
      await main(['resolve'], {
        ...injected,
        env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'issue_comment', EVENT_ACTION: action },
      }),
      0,
      name,
    );
    assert.equal(writes[0][0].review_pending, 'true', name);
    const posted = fake.statusPosts();
    assert.equal(posted.length, 2, name);
    assert.equal(posted.every((post) => post.body.state === 'pending'), true, name);
    assert.equal(
      posted.every((post) => /review gate not satisfied/.test(post.body.description)),
      true,
      name,
    );
    assert.equal(fake.reruns().length, 2, name);
  }
});

test('a first review comment on a never-attested pair posts pending without rerunning', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, writes } = deps(fake, {
    reviewGate: async ({ repo }) => ({ ok: repo !== BACKEND_REPO, reasons: ['second review comment missing'] }),
  });
  assert.equal(
    await main(['resolve'], {
      ...injected,
      env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'issue_comment', EVENT_ACTION: 'created' },
    }),
    0,
  );
  assert.equal(writes[0][0].review_pending, 'true');
  assert.equal(fake.statusPosts().length, 2);
  assert.equal(fake.statusPosts().every((post) => post.body.state === 'pending'), true);
  assert.equal(fake.reruns().length, 0);
});

test('an empty app slug ignores the normal bot status and does not rerun a pending review', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, writes } = deps(fake, {
    env: { E2E_PAIR_APP_SLUG: '' },
    reviewGate: async ({ repo }) => ({ ok: repo !== BACKEND_REPO, reasons: ['second review comment missing'] }),
  });
  assert.equal(
    await main(['resolve'], {
      ...injected,
      env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'issue_comment', EVENT_ACTION: 'created' },
    }),
    0,
  );
  assert.equal(writes[0][0].review_pending, 'true');
  assert.equal(fake.statusPosts().length, 2);
  assert.equal(fake.statusPosts().every((post) => post.body.state === 'pending'), true);
  assert.equal(fake.reruns().length, 0);
});

test('resolve posts failure and reruns for a non-review invalid pair', async () => {
  const fake = new FakeGitHub({});
  const { deps: injected, writes } = deps(fake);
  const code = await main(['resolve'], { ...injected, env: { ...injected.env, ...resolveEnv() } });
  assert.equal(code, 0);
  assert.equal(writes[0][0].valid, 'false');
  assert.equal(writes[0][0].review_pending, 'false');
  assert.equal(fake.statusPosts().length, 0);
});

test('resolve rejects a missing target URL for a partially open pair', async () => {
  const partial = new FakeGitHub({
    ...validPairRoutes(),
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: content(companion(APP_REPO, 13)),
  });
  const { deps: partialDeps, errors: partialErrors } = deps(partial);
  assert.equal(
    await main(['resolve'], { ...partialDeps, env: { ...partialDeps.env, ...resolveEnv(), RUN_URL: '', GITHUB_RUN_ID: '' } }),
    1,
  );
  assert.equal(partialErrors.some((message) => /status target URL unavailable/.test(message)), true);
});

test('post-resolution failure tolerates a pair with no open side', async () => {
  const { GitHubClient } = await import('./github.mjs');
  const writes = [];
  const logs = [];
  const fake = new FakeGitHub({
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
  });
  const code = await finalizeResolution(
    new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) }),
    { paired: true, valid: false, reason: 'pair invalid', app_pr: 12, app_sha: APP_SHA, app_pull: { state: 'open' }, app_effective: { ok: false } },
    { RUN_URL },
    { writeOutputs: (values) => writes.push(values), log: (message) => logs.push(message) },
  );
  assert.equal(code, 0);
  assert.equal(writes.length, 1);
  assert.equal(fake.statusPosts().length, 0);
  assert.match(logs.at(-1), /pair invalid/);
});

test('post-resolution failure uses the generic descriptions without a reason', async () => {
  const { GitHubClient } = await import('./github.mjs');
  const fake = new FakeGitHub({
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/pr.yml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
  });
  const client = new GitHubClient({ token: 't', fetchImpl: fake.fetch.bind(fake) });
  const base = {
    paired: true,
    valid: false,
    app_pr: 12,
    app_sha: APP_SHA,
    app_pull: { state: 'open' },
    app_effective: { ok: true },
    start_repo: APP_REPO,
    start_pr: 12,
  };
  await finalizeResolution(client, base, { RUN_URL }, { writeOutputs: () => {}, log: () => {} });
  await finalizeResolution(client, { ...base, review_pending: true }, { RUN_URL }, { writeOutputs: () => {}, log: () => {} });
  const descriptions = fake.statusPosts().map((post) => post.body.description);
  assert.equal(descriptions.includes('pair invalid'), true);
  assert.equal(descriptions.includes('review gate not satisfied'), true);
});

test('resolve rejects bad start input and missing run identity', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, errors } = deps(fake);
  assert.equal(await main(['resolve'], { ...injected, env: { ...injected.env, ...resolveEnv(), START_PR: '0' } }), 1);
  assert.match(errors[0], /START_PR is not a positive integer/);
  const { deps: noRun } = deps(fake);
  assert.equal(await main(['resolve'], { ...noRun, env: { ...noRun.env, ...resolveEnv(), GITHUB_RUN_ID: '' } }), 1);
});

test('resolve handles a merged companion by rerunning from the open side', async () => {
  const mergedBackend = backendPull(34, { state: 'closed', merged: true });
  const fake = new FakeGitHub({
    ...validPairRoutes({ backend: mergedBackend }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [],
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/pr.yml' }),
  });
  const { deps: injected, writes } = deps(fake);
  const code = await main(['resolve'], { ...injected, env: { ...injected.env, ...resolveEnv() } });
  assert.equal(code, 0);
  assert.equal(writes[0][0].backend_merged, 'true');
  assert.equal(writes[0][0].valid, 'true');
  assert.equal(fake.statusPosts().length, 1);
  assert.equal(fake.statusPosts()[0].key, `POST /repos/DFXswiss/app/statuses/${APP_SHA}`);
});

test('resolve does not run when both sides are already merged', async () => {
  const mergedApp = appPull(12, { state: 'closed', merged: true });
  const mergedBackend = backendPull(34, { state: 'closed', merged: true });
  const fake = new FakeGitHub(validPairRoutes({ app: mergedApp, backend: mergedBackend }));
  const { deps: injected, writes } = deps(fake);
  const code = await main(['resolve'], { ...injected, env: { ...injected.env, ...resolveEnv() } });
  assert.equal(code, 0);
  assert.equal(writes[0][0].valid, 'false');
  assert.match(writes[0][0].reason, /nothing to attest/);
  assert.equal(fake.statusPosts().length, 0);
});

test('a closed app pull request does not post on its closed head', async () => {
  const fake = new FakeGitHub(validPairRoutes({ app: appPull(12, { state: 'closed', merged: false }) }));
  const { deps: injected, writes } = deps(fake, { reviewGate: async () => ({ ok: true, reasons: [] }) });
  const code = await main(['resolve'], {
    ...injected,
    env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'pull_request_target', EVENT_ACTION: 'closed' },
  });
  assert.equal(code, 0);
  assert.equal(writes[0][0].valid, 'false');
  assert.equal(writes[0][0].reason, 'companion closed without merge');
  assert.equal(fake.statusPosts().length, 0);
});

test('a dispatch cancels only a proven previous-head run and invalidates the open pair', async () => {
  const previousMarker = status({
    state: 'pending',
    description: runningFor(APP_SHA, PREVIOUS_BACKEND_SHA, 88),
    creator: BOT,
  });
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/commits/${PREVIOUS_BACKEND_SHA}/statuses?per_page=100`]: [
      previousMarker,
      status({ state: 'pending', description: runningFor(APP_SHA, PREVIOUS_BACKEND_SHA, 89), creator: { login: 'human', type: 'User' } }),
      status({ state: 'pending', description: 'pair re-evaluation pending', creator: BOT }),
      status({ state: 'success', description: runningDescription(90), creator: BOT }),
      null,
      status({ state: 'pending', description: `pair app#13@${OTHER_APP_SHA} backend#35@${BACKEND_SHA} running 91`, creator: BOT }),
    ],
    'GET /repos/DFXswiss/app/actions/runs/88': run('in_progress'),
    'GET /repos/DFXswiss/app/actions/runs/89': run('in_progress'),
    'POST /repos/DFXswiss/app/actions/runs/88/cancel': { id: 88 },
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, writes } = deps(fake);
  const code = await main(['resolve'], {
    ...injected,
    env: {
      ...injected.env,
      ...resolveEnv(),
      EVENT_NAME: 'repository_dispatch',
      START_REPO: BACKEND_REPO,
      START_PR: '34',
      PREVIOUS_SHA: PREVIOUS_BACKEND_SHA,
    },
  });
  assert.equal(code, 0);
  assert.equal(writes[0][0].valid, 'true');
  assert.equal(fake.cancels().length, 1);
  assert.equal(fake.cancels()[0].key, 'POST /repos/DFXswiss/app/actions/runs/88/cancel');
  assert.equal(fake.statusPosts().filter((post) => post.body.description === 'pair re-evaluation pending').length, 2);
  assert.equal(fake.statusPosts().filter((post) => post.body.description === runningDescription(77)).length, 2);
  assert.equal(fake.reruns().length, 2);
});

test('cancellation rejects a marker that still names the current changed head', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${PREVIOUS_SHA}/statuses?per_page=100`]: [
      status({ state: 'pending', description: runningFor(APP_SHA, BACKEND_SHA, 88), creator: BOT }),
    ],
    'GET /repos/DFXswiss/app/actions/runs/88': run('in_progress'),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected } = deps(fake);
  assert.equal(await main(['resolve'], {
    ...injected,
    env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'pull_request_target', EVENT_ACTION: 'synchronize', PREVIOUS_SHA },
  }), 0);
  assert.equal(fake.cancels().length, 0);
});

test('cancellation rejects a marker for another pull-request number', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${PREVIOUS_SHA}/statuses?per_page=100`]: [
      status({ state: 'pending', description: `pair app#13@${PREVIOUS_SHA} backend#35@${BACKEND_SHA} running 88`, creator: BOT }),
    ],
    'GET /repos/DFXswiss/app/actions/runs/88': run('in_progress'),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected } = deps(fake);
  assert.equal(await main(['resolve'], {
    ...injected,
    env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'pull_request_target', EVENT_ACTION: 'synchronize', PREVIOUS_SHA },
  }), 0);
  assert.equal(fake.cancels().length, 0);
});

test('repository dispatch cancellation uses the backend previous head', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/commits/${PREVIOUS_BACKEND_SHA}/statuses?per_page=100`]: [
      status({ state: 'pending', description: runningFor(APP_SHA, PREVIOUS_BACKEND_SHA, 88), creator: BOT }),
    ],
    'GET /repos/DFXswiss/app/actions/runs/88': run('in_progress'),
    'POST /repos/DFXswiss/app/actions/runs/88/cancel': { id: 88 },
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected } = deps(fake);
  assert.equal(await main(['resolve'], {
    ...injected,
    env: {
      ...injected.env,
      ...resolveEnv(),
      EVENT_NAME: 'repository_dispatch',
      START_REPO: BACKEND_REPO,
      START_PR: '34',
      PREVIOUS_SHA: PREVIOUS_BACKEND_SHA,
    },
  }), 0);
  assert.equal(fake.cancels().length, 1);
});

test('a dispatch cancels a previous run even without the current run id', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`GET /repos/DFXswiss/backend/commits/${PREVIOUS_BACKEND_SHA}/statuses?per_page=100`]: [
      status({ state: 'pending', description: runningFor(APP_SHA, PREVIOUS_BACKEND_SHA, 88), creator: BOT }),
    ],
    'GET /repos/DFXswiss/app/actions/runs/88': run('in_progress'),
    'POST /repos/DFXswiss/app/actions/runs/88/cancel': { id: 88 },
  });
  const { deps: injected, writes } = deps(fake);
  const code = await main(['resolve'], {
    ...injected,
    env: {
      ...injected.env,
      ...resolveEnv(),
      GITHUB_RUN_ID: '',
      EVENT_NAME: 'repository_dispatch',
      START_REPO: BACKEND_REPO,
      START_PR: '34',
      PREVIOUS_SHA: PREVIOUS_BACKEND_SHA,
    },
  });
  assert.equal(code, 0);
  assert.equal(fake.cancels().length, 1);
  assert.equal(writes[0][0].reason, 'pair already attested or running');
});

test('a skipped dispatch still invalidates the previous companion', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`GET /repos/DFXswiss/backend/commits/${PREVIOUS_BACKEND_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content(companion(APP_REPO, 99)),
    'GET /repos/DFXswiss/app/pulls/99': appPull(99, { sha: PREVIOUS_SHA }),
    'GET /repos/DFXswiss/app/pulls/99/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content(companion(BACKEND_REPO, 34)),
    [`GET /repos/DFXswiss/app/commits/${PREVIOUS_SHA}/statuses?per_page=100`]: [
      status({ description: `pair app#99@${PREVIOUS_SHA} backend#34@${PREVIOUS_BACKEND_SHA} run 76` }),
    ],
    ...localRunRoutes({ repo: APP_REPO, sha: PREVIOUS_SHA, runId: 30, jobId: 301, path: '.github/workflows/pr.yml' }),
    [`POST /repos/DFXswiss/app/statuses/${PREVIOUS_SHA}`]: { id: 3 },
  });
  const { deps: injected, writes } = deps(fake);
  const code = await main(['resolve'], {
    ...injected,
    env: {
      ...injected.env,
      ...resolveEnv(),
      EVENT_NAME: 'repository_dispatch',
      START_REPO: BACKEND_REPO,
      START_PR: '34',
      PREVIOUS_SHA: PREVIOUS_BACKEND_SHA,
    },
  });
  assert.equal(code, 0);
  assert.equal(writes[0][0].reason, 'pair already attested or running');
  const posted = fake.statusPosts();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].key, `POST /repos/DFXswiss/app/statuses/${PREVIOUS_SHA}`);
  assert.equal(posted[0].body.state, 'pending');
  assert.equal(posted[0].body.description, 'pair re-evaluation pending');
  assert.equal(fake.reruns().length, 1);
  assert.equal(fake.reruns()[0].key, 'POST /repos/DFXswiss/app/actions/jobs/301/rerun');
});

test('a dispatch skips the previous companion after invalidating the current pair', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/commits/${PREVIOUS_BACKEND_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content(companion(APP_REPO, 12)),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected } = deps(fake);
  const code = await main(['resolve'], {
    ...injected,
    env: {
      ...injected.env,
      ...resolveEnv(),
      EVENT_NAME: 'repository_dispatch',
      START_REPO: BACKEND_REPO,
      START_PR: '34',
      PREVIOUS_SHA: PREVIOUS_BACKEND_SHA,
    },
  });
  assert.equal(code, 0);
  assert.equal(fake.statusPosts().length, 4);
  assert.equal(fake.reruns().length, 2);
});

test('a dispatch invalidates a previous companion whose head moved', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/commits/${PREVIOUS_BACKEND_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content(companion(APP_REPO, 13)),
    'GET /repos/DFXswiss/app/pulls/13': appPull(13, { sha: PREVIOUS_SHA }),
    'GET /repos/DFXswiss/app/pulls/13/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content(companion(BACKEND_REPO, 34)),
    ...localRunRoutes({ repo: APP_REPO, sha: PREVIOUS_SHA, runId: 30, path: '/.github/workflows/pr.yml' }),
    [`POST /repos/DFXswiss/app/statuses/${PREVIOUS_SHA}`]: { id: 3 },
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, logs } = deps(fake);
  const code = await main(['resolve'], {
    ...injected,
    env: {
      ...injected.env,
      ...resolveEnv(),
      EVENT_NAME: 'repository_dispatch',
      START_REPO: BACKEND_REPO,
      START_PR: '34',
      PREVIOUS_SHA: PREVIOUS_BACKEND_SHA,
    },
  });
  assert.equal(code, 0);
  assert.equal(fake.statusPosts().filter((post) => post.key.includes(PREVIOUS_SHA)).length, 1);
  assert.match(logs.join('\n'), /invalidated previous companion/);
  assert.equal(fake.statusPosts().filter((post) => post.body.description === 'pair re-evaluation pending').length, 3);
  assert.equal(fake.reruns().length, 3);
});

test('dispatch invalidation tolerates every non-actionable previous-companion shape', async () => {
  const base = openPairWithLocalRuns();
  const appStatus = [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`];
  const backendStatus = [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`];
  const cases = [
    { name: 'bad sha', routes: base, previous: 'bad' },
    { name: 'missing previous file', routes: base, previous: PREVIOUS_BACKEND_SHA },
    { name: 'invalid previous file', routes: { ...base, [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content('bad') }, previous: PREVIOUS_BACKEND_SHA },
    { name: 'missing previous pull', routes: { ...base, [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content(companion(APP_REPO, 13)) }, previous: PREVIOUS_BACKEND_SHA },
    { name: 'previous pull closed', routes: { ...base, [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content(companion(APP_REPO, 13)), 'GET /repos/DFXswiss/app/pulls/13': appPull(13, { state: 'closed' }) }, previous: PREVIOUS_BACKEND_SHA },
    { name: 'previous base main', routes: { ...base, [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content(companion(APP_REPO, 13)), 'GET /repos/DFXswiss/app/pulls/13': appPull(13, { base: 'main' }) }, previous: PREVIOUS_BACKEND_SHA },
    { name: 'previous invalid head', routes: { ...base, [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content(companion(APP_REPO, 13)), 'GET /repos/DFXswiss/app/pulls/13': appPull(13, { sha: 'bad' }) }, previous: PREVIOUS_BACKEND_SHA },
    { name: 'previous inactive files', routes: { ...base, [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content(companion(APP_REPO, 13)), 'GET /repos/DFXswiss/app/pulls/13': appPull(13, { sha: PREVIOUS_SHA }), 'GET /repos/DFXswiss/app/pulls/13/files?per_page=100': [] }, previous: PREVIOUS_BACKEND_SHA },
    { name: 'previous missing back file', routes: { ...base, [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content(companion(APP_REPO, 13)), 'GET /repos/DFXswiss/app/pulls/13': appPull(13, { sha: PREVIOUS_SHA }), 'GET /repos/DFXswiss/app/pulls/13/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }] }, previous: PREVIOUS_BACKEND_SHA },
    { name: 'previous invalid back file', routes: { ...base, [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content(companion(APP_REPO, 13)), 'GET /repos/DFXswiss/app/pulls/13': appPull(13, { sha: PREVIOUS_SHA }), 'GET /repos/DFXswiss/app/pulls/13/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }], [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content('bad') }, previous: PREVIOUS_BACKEND_SHA },
    { name: 'previous back points elsewhere', routes: { ...base, [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content(companion(APP_REPO, 13)), 'GET /repos/DFXswiss/app/pulls/13': appPull(13, { sha: PREVIOUS_SHA }), 'GET /repos/DFXswiss/app/pulls/13/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }], [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content(companion(BACKEND_REPO, 35)) }, previous: PREVIOUS_BACKEND_SHA },
  ];
  for (const item of cases) {
    const fake = new FakeGitHub({
      ...item.routes,
      [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [],
      [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
      [`GET /repos/DFXswiss/backend/commits/${PREVIOUS_BACKEND_SHA}/statuses?per_page=100`]: [],
      [`GET /repos/DFXswiss/app/commits/${PREVIOUS_SHA}/statuses?per_page=100`]: [],
      [appStatus]: { id: 1 },
      [backendStatus]: { id: 2 },
    });
    const { deps: injected } = deps(fake);
    const code = await main(['resolve'], {
      ...injected,
      env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'repository_dispatch', START_REPO: BACKEND_REPO, START_PR: '34', PREVIOUS_SHA: item.previous },
    });
    assert.equal(code, 0, item.name);
  }
});

test('a dispatch handles a closed-unmerged backend and leaves failure as the newest companion status', async () => {
  const closedBackend = backendPull(34, { state: 'closed', merged: false });
  const fake = new FakeGitHub({
    'GET /repos/DFXswiss/backend/pulls/34': closedBackend,
    'GET /repos/DFXswiss/backend/pulls/34/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: content(companion(APP_REPO, 12)),
    'GET /repos/DFXswiss/app/pulls/12': appPull(12),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content(companion(BACKEND_REPO, 34)),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/pr.yml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
  });
  const { deps: injected, writes, logs } = deps(fake);
  const code = await main(['resolve'], {
    ...injected,
    env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'repository_dispatch', START_REPO: BACKEND_REPO, START_PR: '34' },
  });
  assert.equal(code, 0);
  assert.equal(writes[0][0].reason, 'companion closed without merge');
  const posted = fake.statusPosts();
  assert.equal(posted.length, 2);
  assert.equal(posted[0].body.state, 'pending');
  assert.equal(posted[0].body.description, 'pair re-evaluation pending');
  assert.equal(posted[1].body.state, 'failure');
  assert.equal(posted[1].body.description, 'companion closed without merge');
  assert.equal(posted.at(-1).body.state, 'failure');
  assert.match(logs.join('\n'), /failed open companion/);

});

test('dispatch closed handling does nothing for a merged, open or missing start', async () => {
  for (const [name, pullValue] of [['merged', backendPull(34, { state: 'closed', merged: true })], ['open', backendPull()], ['missing', null]]) {
    const routes = pullValue ? { ...openPairWithLocalRuns(), ...validPairRoutes({ backend: pullValue }) } : {};
    if (!pullValue) {
      routes['GET /repos/DFXswiss/backend/pulls/34'] = { status: 404 };
    }
    const fake = new FakeGitHub({
      ...routes,
      [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [],
      [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
      [`GET /repos/DFXswiss/backend/commits/${MERGE_SHA}/statuses?per_page=100`]: [],
      [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
      [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    });
    const { deps: injected } = deps(fake);
    const code = await main(['resolve'], {
      ...injected,
      env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'repository_dispatch', START_REPO: BACKEND_REPO, START_PR: '34' },
    });
    assert.equal(code, 0, name);
  }
});

test('comments and manual dispatches fail the open companion of a closed-unmerged app', async () => {
  for (const eventName of ['issue_comment', 'workflow_dispatch']) {
    const closedApp = appPull(12, { state: 'closed', merged: false });
    const fake = new FakeGitHub({
      ...validPairRoutes({ app: closedApp }),
      ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
      ...localRunRoutes({
        repo: BACKEND_REPO,
        sha: BACKEND_SHA,
        runId: 20,
        jobId: 201,
        path: '.github/workflows/api-pr.yaml',
      }),
      [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 1 },
    });
    const { deps: injected, writes } = deps(fake);
    assert.equal(
      await main(['resolve'], {
        ...injected,
        env: { ...injected.env, ...resolveEnv(), EVENT_NAME: eventName, START_REPO: APP_REPO, START_PR: '12' },
      }),
      0,
      eventName,
    );
    assert.equal(writes[0][0].reason, 'companion closed without merge', eventName);
    const posted = fake.statusPosts();
    assert.deepEqual(
      posted.map((post) => `${post.key} ${post.body.state} ${post.body.description}`),
      [
        `POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA} pending pair re-evaluation pending`,
        `POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA} failure companion closed without merge`,
      ],
      eventName,
    );
    assert.deepEqual(
      fake.reruns().map((call) => call.key),
      ['POST /repos/DFXswiss/backend/actions/jobs/201/rerun'],
      eventName,
    );
  }

  const noFile = new FakeGitHub({
    ...validPairRoutes({ app: appPull(12, { state: 'closed', merged: false }), appFiles: [] }),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 1 },
  });
  const { deps: noFileDeps, writes: noFileWrites } = deps(noFile);
  assert.equal(
    await main(['resolve'], {
      ...noFileDeps,
      env: { ...noFileDeps.env, ...resolveEnv(), EVENT_NAME: 'issue_comment', START_REPO: APP_REPO, START_PR: '12' },
    }),
    0,
  );
  assert.equal(noFileWrites[0][0].reason, 'e2e-companion.json is not active for DFXswiss/app#12');
  assert.equal(noFile.statusPosts().length, 0);
});

test('comments skip a valid newest success and publish nothing', async () => {
  const fake = new FakeGitHub({
    ...validPairRoutes(),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
  });
  const { deps: injected, writes, logs } = deps(fake);
  const code = await main(['resolve'], { ...injected, env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'issue_comment' } });
  assert.equal(code, 0);
  assert.equal(writes[0][0].reason, 'pair already attested or running');
  assert.match(logs[0], /Skipped/);
  assert.equal(fake.statusPosts().length, 0);
});

test('comments skip a newest running marker only while its run is active', async () => {
  const active = new FakeGitHub({
    ...validPairRoutes(),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ state: 'pending', description: runningDescription(88) })],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [status({ state: 'pending', description: runningDescription(88) })],
    'GET /repos/DFXswiss/app/actions/runs/88': run('queued'),
  });
  const { deps: activeDeps, writes: activeWrites } = deps(active);
  assert.equal(await main(['resolve'], { ...activeDeps, env: { ...activeDeps.env, ...resolveEnv(), EVENT_NAME: 'issue_comment' } }), 0);
  assert.equal(activeWrites[0][0].reason, 'pair already attested or running');

  const inactive = new FakeGitHub({
    ...validPairRoutes(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ state: 'pending', description: runningDescription(88) })],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [status({ state: 'pending', description: runningDescription(88) })],
    'GET /repos/DFXswiss/app/actions/runs/88': run('completed'),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, path: '.github/workflows/api-pr.yaml' }),
  });
  const { deps: inactiveDeps, writes: inactiveWrites } = deps(inactive);
  assert.equal(await main(['resolve'], { ...inactiveDeps, env: { ...inactiveDeps.env, ...resolveEnv(), EVENT_NAME: 'issue_comment' } }), 0);
  assert.equal(inactiveWrites[0][0].valid, 'true');
  assert.equal(inactive.statusPosts().filter((post) => post.body.description === 'pair re-evaluation pending').length, 2);
});

test('comments treat malformed pending markers and missing run responses as no result', async () => {
  const cases = [
    ['bad marker', { 'GET /repos/DFXswiss/app/actions/runs/88': run('in_progress') }, status({ state: 'pending', description: 'bad' })],
    ['missing run', {}, status({ state: 'pending', description: runningDescription(88) })],
    ['invalid run object', { 'GET /repos/DFXswiss/app/actions/runs/88': [] }, status({ state: 'pending', description: runningDescription(88) })],
  ];
  for (const [name, extra, marker] of cases) {
    const fake = new FakeGitHub({
      ...openPairWithLocalRuns(),
      [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [marker],
      [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [marker],
      [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
      [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
      ...extra,
    });
    const { deps: injected, writes, errors } = deps(fake);
    const code = await main(['resolve'], { ...injected, env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'issue_comment' } });
    if (name === 'invalid run object') {
      assert.equal(code, 1, name);
      assert.equal(errors.some((message) => /is not an object/.test(message)), true, name);
    } else {
      assert.equal(code, 0, name);
      assert.equal(writes[0][0].valid, 'true', name);
    }
  }
});

test('pair evaluation skips only when every open head agrees', async () => {
  const pair = openPairResult();
  const client = (appStatuses, backendStatuses, runs = {}) => ({
    async paginate(url) {
      return url.includes(`/commits/${APP_SHA}/statuses`) ? appStatuses : backendStatuses;
    },
    async getOptional(url) {
      return { status: 200, data: { status: runs[url] || 'in_progress' } };
    },
  });

  assert.equal(
    await pairEvaluationSkipped(client([status({ description: pairDescription() })], []), pair, { E2E_PAIR_APP_SLUG: SLUG }),
    false,
  );
  assert.equal(
    await pairEvaluationSkipped(
      client([status({ description: pairDescription() })], [status({ description: pairDescription() })]),
      pair,
      { E2E_PAIR_APP_SLUG: SLUG },
    ),
    true,
  );
  assert.equal(
    await pairEvaluationSkipped(
      client(
        [status({ state: 'pending', description: runningDescription(88) })],
        [status({ state: 'pending', description: runningDescription(88) })],
      ),
      pair,
      { E2E_PAIR_APP_SLUG: SLUG },
    ),
    true,
  );
  assert.equal(
    await pairEvaluationSkipped(
      client(
        [status({ state: 'pending', description: runningDescription(88) })],
        [status({ state: 'pending', description: runningDescription(88) })],
        { '/repos/DFXswiss/app/actions/runs/88': 'completed' },
      ),
      pair,
      { E2E_PAIR_APP_SLUG: SLUG },
    ),
    false,
  );
  assert.equal(
    await pairEvaluationSkipped(
      client(
        [status({ state: 'pending', description: runningDescription(88) })],
        [status({ state: 'pending', description: runningDescription(89) })],
      ),
      pair,
      { E2E_PAIR_APP_SLUG: SLUG },
    ),
    false,
  );
  // A pending status that names the pair with `run` (not `running`) cannot be
  // proven active and must not skip.
  assert.equal(
    await pairEvaluationSkipped(
      client(
        [status({ state: 'pending', description: pairDescription() })],
        [status({ state: 'pending', description: pairDescription() })],
      ),
      pair,
      { E2E_PAIR_APP_SLUG: SLUG },
    ),
    false,
  );
  assert.equal(
    await pairEvaluationSkipped(
      client([status({ description: pairDescription() })], [status({ state: 'pending', description: runningDescription(88) })]),
      pair,
      { E2E_PAIR_APP_SLUG: SLUG },
    ),
    false,
  );
  assert.equal(
    await pairEvaluationSkipped(
      client([status({ description: pairDescription() })], []),
      openPairResult({ backendMerged: true }),
      { E2E_PAIR_APP_SLUG: SLUG },
    ),
    true,
  );
  assert.equal(
    await pairEvaluationSkipped(
      client(
        [status({ description: pairDescription() })],
        [status({ description: `pair app#12@${APP_SHA} backend#34@${'f'.repeat(40)} run 77` })],
      ),
      pair,
      { E2E_PAIR_APP_SLUG: SLUG },
    ),
    false,
  );
});

test('pair evaluation ignores invalid heads and non-marker status shapes', async () => {
  let calls = 0;
  const client = {
    async paginate() {
      calls += 1;
      return [];
    },
  };
  const pair = openPairResult();
  const noOpenSides = openPairResult({ appMerged: true, backendMerged: true });
  assert.equal(await pairEvaluationSkipped(client, noOpenSides, { E2E_PAIR_APP_SLUG: SLUG }), false);
  assert.equal(calls, 0);
  assert.equal(await pairEvaluationSkipped(client, { ...pair, app_sha: 'bad' }, { E2E_PAIR_APP_SLUG: SLUG }), false);
  assert.equal(await pairEvaluationSkipped(client, { ...pair, backend_sha: 'bad' }, { E2E_PAIR_APP_SLUG: SLUG }), false);
  assert.equal(calls, 0);
  assert.equal(await pairEvaluationSkipped(client, { ...pair, app_sha: '' }, { E2E_PAIR_APP_SLUG: SLUG }), false);
  assert.equal(await pairEvaluationSkipped(client, { ...pair, backend_sha: '' }, { E2E_PAIR_APP_SLUG: SLUG }), false);

  const statusClient = {
    async paginate(url) {
      if (url.includes(APP_SHA)) {
        return [null, { description: 1 }];
      }
      return [status({ description: pairDescription() })];
    },
  };
  assert.equal(await pairEvaluationSkipped(statusClient, pair, { E2E_PAIR_APP_SLUG: SLUG }), false);
  const failed = {
    async paginate(url) {
      return url.includes(APP_SHA)
        ? [status({ state: 'failure', description: pairDescription() })]
        : [status({ description: pairDescription() })];
    },
  };
  assert.equal(await pairEvaluationSkipped(failed, pair, { E2E_PAIR_APP_SLUG: SLUG }), false);
  const malformed = {
    async paginate(url) {
      return url.includes(APP_SHA)
        ? [status({ state: 'pending', description: pairDescription() })]
        : [status({ state: 'pending', description: pairDescription() })];
    },
  };
  assert.equal(await pairEvaluationSkipped(malformed, pair, { E2E_PAIR_APP_SLUG: SLUG }), false);
  await assert.rejects(() => pairEvaluationSkipped(client, pair, { E2E_PAIR_APP_SLUG: '' }), /slug unavailable/);
});

test('pair evaluation uses the repository from the environment for its run lookup', async () => {
  const pair = openPairResult();
  const requested = [];
  const client = {
    async paginate() {
      return [status({ state: 'pending', description: runningDescription(88) })];
    },
    async getOptional(url) {
      requested.push(url);
      return { status: 200, data: { status: 'in_progress' } };
    },
  };
  assert.equal(
    await pairEvaluationSkipped(client, pair, { E2E_PAIR_APP_SLUG: SLUG, GITHUB_REPOSITORY: 'DFXswiss/e2e-runner' }),
    true,
  );
  assert.equal(requested[0], '/repos/DFXswiss/e2e-runner/actions/runs/88');

  const fallback = { ...client, getOptional: async (url) => ({ status: 200, data: { status: 'in_progress', url } }) };
  assert.equal(await pairEvaluationSkipped(fallback, pair, { E2E_PAIR_APP_SLUG: SLUG }), true);
});

test('pair evaluation never treats the current run as an active other run', async () => {
  const pair = openPairResult();
  let runLookups = 0;
  const client = {
    async paginate() {
      return [status({ state: 'pending', description: runningDescription(88) })];
    },
    async getOptional() {
      runLookups += 1;
      return { status: 200, data: { status: 'in_progress' } };
    },
  };
  assert.equal(
    await pairEvaluationSkipped(client, pair, { E2E_PAIR_APP_SLUG: SLUG, GITHUB_RUN_ID: '88' }),
    false,
  );
  assert.equal(runLookups, 0);
});

test('pair evaluation proceeds when the newest app status has no usable description', async () => {
  const pair = openPairResult();
  for (const description of [undefined, 1]) {
    const requested = [];
    const client = {
      async paginate(url) {
        requested.push(url);
        return url.includes(APP_SHA) ? [status({ description })] : [status({ description: pairDescription() })];
      },
    };
    assert.equal(await pairEvaluationSkipped(client, pair, { E2E_PAIR_APP_SLUG: SLUG }), false);
    assert.equal(requested.length, 1);
  }
});

test('comments keep an invalid open pair invalid without publishing', async () => {
  const fake = new FakeGitHub({});
  const { deps: injected, writes } = deps(fake);
  assert.equal(
    await main(['resolve'], { ...injected, env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'issue_comment' } }),
    0,
  );
  assert.equal(writes[0][0].valid, 'false');
  assert.equal(fake.statusPosts().length, 0);
});

test('push cancellation tolerates unchanged heads, missing markers and inactive runs', async () => {
  const base = {
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${PREVIOUS_SHA}/statuses?per_page=100`]: [
      status({ state: 'pending', description: runningFor(PREVIOUS_SHA, BACKEND_SHA, 88), creator: BOT }),
    ],
    'GET /repos/DFXswiss/app/actions/runs/88': run('completed'),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  };
  const cases = [
    ['unchanged head', { PREVIOUS_SHA: APP_SHA }],
    ['invalid head', { PREVIOUS_SHA: 'bad' }],
    ['inactive run', { PREVIOUS_SHA }],
  ];
  for (const [name, override] of cases) {
    const fake = new FakeGitHub(base);
    const { deps: injected } = deps(fake);
    const code = await main(['resolve'], {
      ...injected,
      env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'pull_request_target', EVENT_ACTION: 'synchronize', ...override },
    });
    assert.equal(code, 0, name);
    assert.equal(fake.cancels().length, 0, name);
  }
});

test('a repository dispatch does not cancel when the backend head did not change', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [
      status({ state: 'pending', description: runningFor(APP_SHA, BACKEND_SHA, 88), creator: BOT }),
    ],
    'GET /repos/DFXswiss/app/actions/runs/88': run('in_progress'),
    'POST /repos/DFXswiss/app/actions/runs/88/cancel': { id: 88 },
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected } = deps(fake);
  assert.equal(
    await main(['resolve'], {
      ...injected,
      env: {
        ...injected.env,
        ...resolveEnv(),
        EVENT_NAME: 'repository_dispatch',
        START_REPO: BACKEND_REPO,
        START_PR: '34',
        PREVIOUS_SHA: BACKEND_SHA,
      },
    }),
    0,
  );
  assert.equal(fake.cancels().length, 0);
});

test('a synchronize event does not cancel when the app head did not change', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [
      status({ state: 'pending', description: runningFor(APP_SHA, BACKEND_SHA, 88), creator: BOT }),
    ],
    'GET /repos/DFXswiss/app/actions/runs/88': run('in_progress'),
    'POST /repos/DFXswiss/app/actions/runs/88/cancel': { id: 88 },
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected } = deps(fake);
  assert.equal(
    await main(['resolve'], {
      ...injected,
      env: {
        ...injected.env,
        ...resolveEnv(),
        EVENT_NAME: 'pull_request_target',
        EVENT_ACTION: 'synchronize',
        PREVIOUS_SHA: APP_SHA,
      },
    }),
    0,
  );
  assert.equal(fake.cancels().length, 0);
});

test('comments and manual dispatches never cancel a shared run', async () => {
  const cases = [
    ['issue_comment', { EVENT_NAME: 'issue_comment', PAIR_ALREADY_ATTESTED: true }],
    ['workflow_dispatch', { EVENT_NAME: 'workflow_dispatch', PAIR_ALREADY_ATTESTED: false }],
  ];
  for (const [name, event] of cases) {
    const { PAIR_ALREADY_ATTESTED, ...envOverride } = event;
    const fake = new FakeGitHub({
      ...openPairWithLocalRuns(),
      [`GET /repos/DFXswiss/app/commits/${PREVIOUS_SHA}/statuses?per_page=100`]: [
        status({ state: 'pending', description: runningFor(PREVIOUS_SHA, BACKEND_SHA, 88), creator: BOT }),
      ],
      'GET /repos/DFXswiss/app/actions/runs/88': run('in_progress'),
      'POST /repos/DFXswiss/app/actions/runs/88/cancel': { id: 88 },
      [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: PAIR_ALREADY_ATTESTED
        ? [status({ description: pairDescription() })]
        : [],
      [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
      [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
      [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    });
    const { deps: injected } = deps(fake);
    assert.equal(
      await main(['resolve'], {
        ...injected,
        env: { ...injected.env, ...resolveEnv(), PREVIOUS_SHA, ...envOverride },
      }),
      0,
      name,
    );
    assert.equal(fake.cancels().length, 0, name);
  }
});

test('cancellation never uses a malformed PREVIOUS_SHA in an API path', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected } = deps(fake);
  assert.equal(
    await main(['resolve'], {
      ...injected,
      env: {
        ...injected.env,
        ...resolveEnv(),
        EVENT_NAME: 'pull_request_target',
        EVENT_ACTION: 'synchronize',
        PREVIOUS_SHA: '../../commits/not-a-sha',
      },
    }),
    0,
  );
  assert.equal(fake.calls.some((call) => call.key.includes('not-a-sha')), false);
  assert.equal(fake.cancels().length, 0);
});

test('push cancellation ignores foreign and same-run markers and skips off-synchronize events', async () => {
  const markers = [
    null,
    status({ state: 'pending', description: 'pair re-evaluation pending' }),
    status({ state: 'success', description: runningFor(APP_SHA, BACKEND_SHA, 88) }),
    status({ state: 'pending', description: runningFor(APP_SHA, BACKEND_SHA, 88), creator: { login: 'human', type: 'User' } }),
    status({ state: 'pending', description: runningFor(PREVIOUS_SHA, BACKEND_SHA, 77), creator: BOT }),
    status({ state: 'pending', description: runningFor(OTHER_APP_SHA, BACKEND_SHA, 90), creator: BOT }),
  ];
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${PREVIOUS_SHA}/statuses?per_page=100`]: markers,
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected } = deps(fake);
  assert.equal(await main(['resolve'], { ...injected, env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'pull_request_target', EVENT_ACTION: 'synchronize', PREVIOUS_SHA } }), 0);
  assert.equal(fake.cancels().length, 0);

  const reopened = new FakeGitHub({
    ...validPairRoutes(),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, path: '.github/workflows/api-pr.yaml' }),
  });
  const { deps: reopenedDeps } = deps(reopened);
  assert.equal(await main(['resolve'], { ...reopenedDeps, env: { ...reopenedDeps.env, ...resolveEnv(), EVENT_NAME: 'pull_request_target', EVENT_ACTION: 'reopened', PREVIOUS_SHA } }), 0);
  assert.equal(reopened.cancels().length, 0);
});

test('push cancellation cancels the exact old run when a head moved', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${PREVIOUS_SHA}/statuses?per_page=100`]: [
      status({ state: 'pending', description: runningFor(PREVIOUS_SHA, BACKEND_SHA, 88), creator: BOT }),
    ],
    'GET /repos/DFXswiss/app/actions/runs/88': run('queued'),
    'POST /repos/DFXswiss/app/actions/runs/88/cancel': { id: 88 },
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected } = deps(fake);
  assert.equal(await main(['resolve'], {
    ...injected,
    env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'pull_request_target', EVENT_ACTION: 'synchronize', PREVIOUS_SHA },
  }), 0);
  assert.equal(fake.cancels().length, 1);
  assert.equal(fake.cancels()[0].key, 'POST /repos/DFXswiss/app/actions/runs/88/cancel');
});

test('push cancellation compares the full previous head, not its seven-character prefix', async () => {
  const samePrefix = `${PREVIOUS_SHA.slice(0, 7)}${'0'.repeat(33)}`;
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${PREVIOUS_SHA}/statuses?per_page=100`]: [
      status({ state: 'pending', description: runningFor(samePrefix, BACKEND_SHA, 88), creator: BOT }),
    ],
    'GET /repos/DFXswiss/app/actions/runs/88': run('in_progress'),
    'POST /repos/DFXswiss/app/actions/runs/88/cancel': { id: 88 },
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected } = deps(fake);
  assert.equal(await main(['resolve'], {
    ...injected,
    env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'pull_request_target', EVENT_ACTION: 'synchronize', PREVIOUS_SHA },
  }), 0);
  assert.equal(fake.cancels().length, 0);
});

test('cancellation never cancels the current run or an unrelated pair', async () => {
  const current = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${PREVIOUS_SHA}/statuses?per_page=100`]: [
      status({ state: 'pending', description: runningFor(PREVIOUS_SHA, BACKEND_SHA, 77), creator: BOT }),
    ],
    'GET /repos/DFXswiss/app/actions/runs/77': run('in_progress'),
    'POST /repos/DFXswiss/app/actions/runs/77/cancel': { id: 77 },
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: currentDeps } = deps(current);
  assert.equal(
    await main(['resolve'], {
      ...currentDeps,
      env: { ...currentDeps.env, ...resolveEnv(), EVENT_NAME: 'pull_request_target', EVENT_ACTION: 'synchronize', PREVIOUS_SHA },
    }),
    0,
  );
  assert.equal(current.cancels().length, 0);

  const unrelated = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${PREVIOUS_SHA}/statuses?per_page=100`]: [
      status({ state: 'pending', description: runningFor(PREVIOUS_SHA, BACKEND_SHA, 88), creator: BOT }),
    ],
    'GET /repos/DFXswiss/app/actions/runs/88': run('in_progress'),
    'POST /repos/DFXswiss/app/actions/runs/88/cancel': { id: 88 },
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: unrelatedDeps } = deps(unrelated);
  assert.equal(
    await main(['resolve'], {
      ...unrelatedDeps,
      env: { ...unrelatedDeps.env, ...resolveEnv(), EVENT_NAME: 'pull_request_target', EVENT_ACTION: 'synchronize', PREVIOUS_SHA, GITHUB_RUN_ID: '88' },
    }),
    0,
  );
  assert.equal(unrelated.cancels().length, 0);
});

test('push cancellation requires a pairing slug', async () => {
  const fake = new FakeGitHub(openPairWithLocalRuns());
  const { deps: injected, errors } = deps(fake, { env: { E2E_PAIR_APP_SLUG: '' } });
  assert.equal(await main(['resolve'], { ...injected, env: { ...injected.env, E2E_PAIR_APP_SLUG: '', ...resolveEnv(), EVENT_NAME: 'pull_request_target', EVENT_ACTION: 'synchronize', PREVIOUS_SHA } }), 1);
  assert.equal(errors.some((message) => /pairing app slug unavailable/.test(message)), true);
});

test('a dispatch skips a pair whose newest exact status is already successful', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, writes, logs } = deps(fake);
  const code = await main(['resolve'], {
    ...injected,
    env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'repository_dispatch', START_REPO: BACKEND_REPO, START_PR: '34' },
  });
  assert.equal(code, 0);
  assert.equal(writes[0][0].reason, 'pair already attested or running');
  assert.equal(fake.statusPosts().filter((post) => post.body.description === 'pair re-evaluation pending').length, 0);
  assert.equal(fake.statusPosts().filter((post) => post.body.description === runningDescription(77)).length, 0);
  assert.equal(fake.reruns().length, 0);
  assert.match(logs.join('\n'), /Skipped: pair already attested or running/);
});

test('a same-prefix head with a different full SHA is not an attestation for this pair', async () => {
  const samePrefix = `${APP_SHA.slice(0, 7)}${'0'.repeat(33)}`;
  const marker = status({ description: `pair app#12@${samePrefix} backend#34@${BACKEND_SHA} run 77` });
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [marker],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, writes } = deps(fake);
  const code = await main(['resolve'], {
    ...injected,
    env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'repository_dispatch', START_REPO: BACKEND_REPO, START_PR: '34' },
  });
  assert.equal(code, 0);
  assert.equal(writes[0][0].valid, 'true');
  assert.equal(fake.statusPosts().filter((post) => post.body.description === runningDescription(77)).length, 2);
});

test('comments do not fall back to an older success and fail closed on lookup errors', async () => {
  const olderSuccess = status({ id: 1, description: pairDescription(), createdAt: '2026-01-01T00:00:00Z' });
  const newerFailure = status({ id: 2, state: 'failure', description: pairDescription(), createdAt: '2026-01-02T00:00:00Z' });
  const fake = new FakeGitHub({
    ...validPairRoutes(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [olderSuccess, newerFailure],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, path: '.github/workflows/api-pr.yaml' }),
  });
  const { deps: injected, writes } = deps(fake);
  assert.equal(await main(['resolve'], { ...injected, env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'issue_comment' } }), 0);
  assert.equal(writes[0][0].valid, 'true');

  const broken = new FakeGitHub({
    ...validPairRoutes(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: new Error('offline'),
  });
  const { deps: brokenDeps, errors } = deps(broken);
  assert.equal(await main(['resolve'], { ...brokenDeps, env: { ...brokenDeps.env, ...resolveEnv(), EVENT_NAME: 'issue_comment' } }), 1);
  assert.equal(errors.some((message) => /could not prove the pair has no result yet/.test(message)), true);

  const noSlug = new FakeGitHub(validPairRoutes());
  const { deps: noSlugDeps, errors: noSlugErrors } = deps(noSlug, { env: { E2E_PAIR_APP_SLUG: '' } });
  assert.equal(await main(['resolve'], { ...noSlugDeps, env: { ...noSlugDeps.env, E2E_PAIR_APP_SLUG: '', ...resolveEnv(), EVENT_NAME: 'issue_comment' } }), 1);
  assert.equal(noSlugErrors.some((message) => /pairing app slug unavailable/.test(message)), true);
});

test('comments restart when a newer generic pending supersedes an exact success', async () => {
  const olderSuccess = status({ id: 1, description: pairDescription(), createdAt: '2026-01-01T00:00:00Z' });
  const newerPending = status({
    id: 2,
    state: 'pending',
    description: 'pair re-evaluation pending',
    createdAt: '2026-01-02T00:00:00Z',
  });
  const appStatuses = [olderSuccess, newerPending];
  const routes = {
    ...validPairRoutes(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: appStatuses,
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, path: '.github/workflows/api-pr.yaml' }),
  };
  const pair = openPairResult();
  const client = {
    async paginate(url) {
      return url.includes(`/commits/${APP_SHA}/statuses`) ? appStatuses : [];
    },
  };
  assert.equal(await pairEvaluationSkipped(client, pair, { E2E_PAIR_APP_SLUG: SLUG }), false);

  const fake = new FakeGitHub(routes);
  const { deps: injected, writes } = deps(fake);
  assert.equal(await main(['resolve'], { ...injected, env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'issue_comment' } }), 0);
  assert.equal(writes[0][0].valid, 'true');
  assert.equal(fake.statusPosts().filter((post) => post.body.description === runningDescription(77)).length, 2);
  assert.equal(fake.reruns().length, 2);
});

test('comment selections require valid 40-hex heads before reading statuses', async () => {
  const fake = new FakeGitHub({
    ...validPairRoutes(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, path: '.github/workflows/api-pr.yaml' }),
  });
  const { deps: injected, writes } = deps(fake);
  assert.equal(await main(['resolve'], { ...injected, env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'issue_comment', START_PR: '12' } }), 0);
  assert.equal(writes[0][0].valid, 'true');
  assert.equal(fake.statusPosts().filter((post) => post.body.description === 'pair re-evaluation pending').length, 2);
  assert.equal(fake.reruns().length, 2);
});

test('publish supersedes without posting when a head changed', async () => {
  const fake = new FakeGitHub(validPairRoutes());
  const { deps: injected, logs } = deps(fake);
  const code = await main(['publish'], {
    ...injected,
    env: {
      ...injected.env,
      APP_PR: '12',
      APP_SHA: 'f'.repeat(40),
      BACKEND_PR: '34',
      BACKEND_SHA,
      APP_MERGED: 'false',
      BACKEND_MERGED: 'false',
      MUTUAL: 'true',
      RUN_RESULT: 'success',
      RUN_ID: '77',
      RUN_URL,
    },
  });
  assert.equal(code, 0);
  assert.equal(fake.statusPosts().length, 0);
  assert.match(logs.at(-1), /superseded/);

  const missingShas = new FakeGitHub(validPairRoutes());
  const { deps: missingDeps, logs: missingLogs } = deps(missingShas);
  assert.equal(
    await main(['publish'], {
      ...missingDeps,
      env: { ...missingDeps.env, APP_PR: '12', BACKEND_PR: '34', MUTUAL: 'true', RUN_RESULT: 'success', RUN_ID: '77', RUN_URL },
    }),
    0,
  );
  assert.equal(missingShas.statusPosts().length, 0);
  assert.match(missingLogs.at(-1), /superseded/);
});

test('publish posts the exact description on open heads and reruns local jobs', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, logs } = deps(fake);
  const code = await main(['publish'], {
    ...injected,
    env: {
      ...injected.env,
      APP_PR: '12',
      APP_SHA,
      BACKEND_PR: '34',
      BACKEND_SHA,
      APP_MERGED: 'false',
      BACKEND_MERGED: 'false',
      MUTUAL: 'true',
      RUN_RESULT: 'success',
      RUN_ID: '77',
      RUN_URL,
    },
  });
  assert.equal(code, 0);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 2);
  assert.equal(posted[0].body.description, pairDescription());
  assert.equal(posted[0].body.state, 'success');
  assert.equal(fake.reruns().length, 2);
  assert.match(logs.at(-1), /published success/);
});

test('publish re-reads both pulls and supersedes a changed side before posting', async () => {
  const cases = [
    ['closed', response(appPull(12, { state: 'closed', merged: false }))],
    ['deleted', response(null, 404)],
    ['moved head', response(appPull(12, { sha: OTHER_APP_SHA }))],
    ['retargeted', response(appPull(12, { base: 'main' }))],
    ['missing base', response({ ...appPull(), base: null })],
  ];
  for (const [name, freshApp] of cases) {
    const fake = new FakeGitHub({
      ...openPairWithLocalRuns(),
      [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
      [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    });
    const originalFetch = fake.fetch.bind(fake);
    let appReads = 0;
    fake.fetch = async (url, options = {}) => {
      if (FakeGitHub.key(url, options.method || 'GET') === 'GET /repos/DFXswiss/app/pulls/12') {
        appReads += 1;
        if (appReads > 1) {
          return freshApp;
        }
      }
      return originalFetch(url, options);
    };
    const { deps: injected, logs } = deps(fake);
    const code = await main(['publish'], {
      ...injected,
      env: {
        ...injected.env,
        APP_PR: '12',
        APP_SHA,
        BACKEND_PR: '34',
        BACKEND_SHA,
        MUTUAL: 'true',
        RUN_RESULT: 'success',
        RUN_ID: '77',
        RUN_URL,
      },
    });
    assert.equal(code, 0, name);
    assert.equal(appReads, 2, name);
    assert.equal(fake.statusPosts().length, 0, name);
    assert.equal(fake.reruns().length, 0, name);
    assert.match(logs.at(-1), /superseded: a pull request changed before the result was published/, name);
  }
});

test('publish supersedes when a merged side is no longer merged before posting', async () => {
  const mergedBackend = backendPull(34, { state: 'closed', merged: true });
  const fake = new FakeGitHub({
    ...validPairRoutes({ backend: mergedBackend }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
  });
  const originalFetch = fake.fetch.bind(fake);
  let backendReads = 0;
  fake.fetch = async (url, options = {}) => {
    if (FakeGitHub.key(url, options.method || 'GET') === 'GET /repos/DFXswiss/backend/pulls/34') {
      backendReads += 1;
      if (backendReads > 1) {
        return response(backendPull(34, { state: 'closed', merged: false }));
      }
    }
    return originalFetch(url, options);
  };
  const { deps: injected, logs } = deps(fake);
  const code = await main(['publish'], {
    ...injected,
    env: {
      ...injected.env,
      APP_PR: '12',
      APP_SHA,
      BACKEND_PR: '34',
      BACKEND_SHA: MERGE_SHA,
      BACKEND_MERGED: 'true',
      MUTUAL: 'true',
      RUN_RESULT: 'success',
      RUN_ID: '77',
      RUN_URL,
    },
  });
  assert.equal(code, 0);
  assert.equal(backendReads, 2);
  assert.equal(fake.statusPosts().length, 0);
  assert.equal(fake.reruns().length, 0);
  assert.match(logs.at(-1), /superseded: a pull request changed before the result was published/);
});

test('publish resolves from the starting repository with an explicit or fallback START_PR', async () => {
  for (const [startRepo, expectedStartPr, startPr = ''] of [[APP_REPO, '12'], [BACKEND_REPO, '34'], [BACKEND_REPO, '34', '34']]) {
    const fake = new FakeGitHub({
      ...openPairWithLocalRuns(),
      [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
      [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    });
    const { deps: injected } = deps(fake);
    const code = await main(['publish'], {
      ...injected,
      env: {
        ...injected.env,
        APP_PR: '12',
        APP_SHA,
        BACKEND_PR: '34',
        BACKEND_SHA,
        MUTUAL: 'true',
        RUN_RESULT: 'success',
        RUN_ID: '77',
        START_REPO: startRepo,
        START_PR: startPr,
      },
    });
    assert.equal(code, 0, startRepo);
    assert.equal(
      fake.calls[0].key,
      `GET /repos/${startRepo}/pulls/${expectedStartPr}`,
      `${startRepo} startPr=${startPr || '(fallback)'}`,
    );
  }
});

test('publish truncation aborts before posting or rerunning', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    'GET /repos/DFXswiss/app/pulls/12': appPull(12, { changedFiles: 2 }),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
  });
  const { deps: injected, errors } = deps(fake);
  const code = await main(['publish'], {
    ...injected,
    env: { ...injected.env, APP_PR: '12', APP_SHA, BACKEND_PR: '34', BACKEND_SHA, MUTUAL: 'true', RUN_RESULT: 'success', RUN_ID: '77' },
  });
  assert.equal(code, 1);
  assert.match(errors[0], /file list.*truncated/);
  assert.equal(fake.statusPosts().length, 0);
  assert.equal(fake.reruns().length, 0);
});

test('publish on a merged companion posts only the remaining open head', async () => {
  const fake = new FakeGitHub({
    ...validPairRoutes({ backend: backendPull(34, { state: 'closed', merged: true }) }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/pr.yml' }),
  });
  const { deps: injected } = deps(fake);
  const code = await main(['publish'], {
    ...injected,
    env: { ...injected.env, APP_PR: '12', APP_SHA, BACKEND_PR: '34', BACKEND_SHA: MERGE_SHA, BACKEND_MERGED: 'true', MUTUAL: 'true', RUN_RESULT: 'failure', RUN_ID: '77', RUN_URL },
  });
  assert.equal(code, 0);
  assert.equal(fake.statusPosts().length, 1);
  assert.equal(fake.statusPosts()[0].body.state, 'failure');
});

test('publish validates run output and target URL', async () => {
  const fake = new FakeGitHub(openPairWithLocalRuns());
  const { deps: injected, errors } = deps(fake);
  const base = { ...injected.env, APP_PR: '12', APP_SHA, BACKEND_PR: '34', BACKEND_SHA, MUTUAL: 'true', RUN_ID: '77', RUN_URL: '' };
  assert.equal(await main(['publish'], { ...injected, env: { ...base, GITHUB_RUN_ID: '' } }), 1);
  assert.match(errors[0], /run URL unavailable/);
  assert.equal(
    await main(['publish'], { ...injected, env: { ...base, GITHUB_SERVER_URL: 'https://github.com' } }),
    1,
  );
  assert.equal(
    await main(['publish'], {
      ...injected,
      env: { ...base, GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: APP_REPO },
    }),
    1,
  );
  const { deps: missingRun } = deps(fake);
  assert.equal(await main(['publish'], { ...missingRun, env: { ...base, RUN_ID: '0' } }), 1);
});

test('publish derives the target URL from the GitHub run environment', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected } = deps(fake);
  const code = await main(['publish'], {
    ...injected,
    env: {
      ...injected.env,
      APP_PR: '12',
      APP_SHA,
      BACKEND_PR: '34',
      BACKEND_SHA,
      MUTUAL: 'true',
      RUN_RESULT: 'success',
      RUN_ID: '77',
      RUN_URL: '',
      GITHUB_SERVER_URL: 'https://github.com',
      GITHUB_REPOSITORY: APP_REPO,
      GITHUB_RUN_ID: '77',
    },
  });
  assert.equal(code, 0);
  const expected = `https://github.com/${APP_REPO}/actions/runs/77`;
  assert.equal(fake.statusPosts().length, 2);
  assert.equal(fake.statusPosts()[0].body.target_url, expected);
  assert.equal(fake.statusPosts()[1].body.target_url, expected);
});

test('invalidate on close posts failure to the open mutual companion only when both target develop', async () => {
  const closedApp = appPull(12, { state: 'closed', merged: false });
  const fake = new FakeGitHub({
    ...validPairRoutes({ app: closedApp }),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content(companion(BACKEND_REPO, 34)),
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: content(companion(APP_REPO, 12)),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 1 },
  });
  const { deps: injected, logs } = deps(fake);
  const code = await main(['invalidate'], {
    ...injected,
    env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', CLOSED: 'true', MERGED: 'false', RUN_URL },
  });
  assert.equal(code, 0);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].body.state, 'failure');
  assert.equal(posted[0].body.description, 'companion closed without merge');
  assert.equal(fake.reruns().length, 1);
  assert.match(logs.join('\n'), /failed open companion backend#34/);
});

test('invalidate fails a companion when the merged event flag is false on a fresh develop pull', async () => {
  const closedApp = appPull(12, { state: 'closed', merged: false });
  const fake = new FakeGitHub({
    ...validPairRoutes({ app: closedApp }),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content(companion(BACKEND_REPO, 34)),
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: content(companion(APP_REPO, 12)),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 1 },
  });
  const { deps: injected, logs } = deps(fake);
  const code = await main(['invalidate'], {
    ...injected,
    env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', CLOSED: 'true', MERGED: 'true', RUN_URL },
  });
  assert.equal(code, 0);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].key, `POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`);
  assert.equal(posted[0].body.state, 'failure');
  assert.equal(posted[0].body.description, 'companion closed without merge');
  assert.equal(fake.reruns().length, 1);
  assert.match(logs.join('\n'), /failed open companion backend#34/);
  assert.doesNotMatch(logs.join('\n'), /no invalidation/);
});

test('invalidate on close does nothing without a valid mutual open companion', async () => {
  const closedApp = appPull(12, { state: 'closed', merged: false });
  const variations = [
    {},
    { 'GET /repos/DFXswiss/app/pulls/12': closedApp, [`GET /repos/DFXswiss/app/pulls/12/files?per_page=100`]: [] },
    { ...validPairRoutes({ app: closedApp }), [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: { status: 404 } },
    { ...validPairRoutes({ app: closedApp }), [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content('bad') },
    { ...validPairRoutes({ app: closedApp }), 'GET /repos/DFXswiss/backend/pulls/34': { status: 404 } },
    { ...validPairRoutes({ app: closedApp }), 'GET /repos/DFXswiss/backend/pulls/34': backendPull(34, { state: 'closed' }) },
    { ...validPairRoutes({ app: closedApp }), 'GET /repos/DFXswiss/backend/pulls/34': backendPull(34, { base: 'main' }) },
    { ...validPairRoutes({ app: closedApp }), [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: { status: 404 } },
    { ...validPairRoutes({ app: closedApp }), [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: content('bad') },
    { ...validPairRoutes({ app: closedApp }), [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: content(companion(APP_REPO, 13)) },
    { ...validPairRoutes({ app: closedApp }), 'GET /repos/DFXswiss/app/pulls/12': appPull(12, { state: 'closed', merged: false, sha: 'bad' }) },
    { ...validPairRoutes({ app: closedApp }), 'GET /repos/DFXswiss/backend/pulls/34': backendPull(34, { sha: 'bad' }) },
    { ...validPairRoutes({ app: closedApp, backendFiles: [] }) },
  ];
  for (const routes of variations) {
    const fake = new FakeGitHub(routes);
    const { deps: injected } = deps(fake);
    assert.equal(await main(['invalidate'], { ...injected, env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', CLOSED: 'true', MERGED: 'false', RUN_URL } }), 0);
    assert.equal(fake.statusPosts().length, 0);
  }
});

test('invalidate on close re-fetches the start and only fails it when closed unmerged', async () => {
  const closedStart = appPull(12, { state: 'closed', merged: false });
  const cases = [
    ['reopened start', appPull(12)],
    ['merged start', appPull(12, { state: 'closed', merged: true })],
    ['deleted start', null],
  ];
  for (const [name, freshStart] of cases) {
    const fake = new FakeGitHub(validPairRoutes({ app: closedStart }));
    const { deps: injected } = deps(fake);
    const originalFetch = fake.fetch.bind(fake);
    let startReads = 0;
    const fetch = async (url, options) => {
      if (FakeGitHub.key(url, options.method || 'GET') === 'GET /repos/DFXswiss/app/pulls/12') {
        startReads += 1;
        if (freshStart === null) {
          return startReads === 1 ? response(closedStart) : response(null, 404);
        }
        return response(startReads === 1 ? closedStart : freshStart);
      }
      return originalFetch(url, options);
    };
    assert.equal(
      await main(['invalidate'], {
        ...injected,
        fetch,
        env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', CLOSED: 'true', MERGED: 'false', RUN_URL },
      }),
      0,
      name,
    );
    assert.equal(startReads, 2, name);
    assert.equal(fake.statusPosts().length, 0, name);
  }
});

test('invalidate on close fails closed for an unsupported start repository', async () => {
  const fake = new FakeGitHub({
    'GET /repos/other/repo/pulls/12': pull({ number: 12, sha: APP_SHA }),
    'GET /repos/other/repo/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/other/repo/contents/e2e-companion.json?ref=${APP_SHA}`]: content(companion(BACKEND_REPO, 34)),
  });
  const { deps: injected } = deps(fake);
  assert.equal(
    await main(['invalidate'], {
      ...injected,
      env: { ...injected.env, START_REPO: 'other/repo', START_PR: '12', CLOSED: 'true', MERGED: 'false', RUN_URL },
    }),
    1,
  );
  assert.equal(fake.statusPosts().length, 0);
});

test('invalidate on close falls back when the start has no readable head', async () => {
  const fake = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(12, { state: 'closed', merged: false, sha: 1 }),
  });
  const { deps: injected } = deps(fake);
  assert.equal(
    await main(['invalidate'], {
      ...injected,
      env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', CLOSED: 'true', MERGED: 'false', RUN_URL },
    }),
    0,
  );
  assert.equal(fake.statusPosts().length, 0);
});

test('resolve reopens from the open backend when the app companion merged', async () => {
  const mergedApp = appPull(12, { state: 'closed', merged: true });
  const fake = new FakeGitHub({
    ...validPairRoutes({ app: mergedApp }),
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/app/commits/${MERGE_SHA}/statuses?per_page=100`]: [],
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 1 },
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, path: '.github/workflows/api-pr.yaml' }),
  });
  const { deps: injected, writes } = deps(fake);
  const code = await main(['resolve'], {
    ...injected,
    env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'pull_request_target', EVENT_ACTION: 'closed' },
  });
  assert.equal(code, 0);
  assert.equal(writes[0][0].valid, 'true');
  assert.equal(writes[0][0].app_merged, 'true');
  assert.equal(
    fake.statusPosts().filter((post) => post.body.description === 'pair re-evaluation pending').length,
    1,
  );
  const running = fake.statusPosts().filter((post) => post.body.description.includes(' running 77'));
  assert.equal(running.length, 1);
  assert.equal(
    running[0].body.description,
    `pair app#12@${MERGE_SHA} backend#34@${BACKEND_SHA} running 77`,
  );
});

test('a merged app close fails an inactive reopened backend companion once', async () => {
  const mergedApp = appPull(12, { state: 'closed', merged: true });
  const fake = new FakeGitHub({
    ...validPairRoutes({
      app: mergedApp,
      backendFiles: [{ filename: 'e2e-companion.json', status: 'unchanged' }],
    }),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 1 },
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
  });
  const { deps: injected, writes } = deps(fake);
  assert.equal(
    await main(['resolve'], {
      ...injected,
      env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'pull_request_target', EVENT_ACTION: 'closed' },
    }),
    0,
  );
  assert.deepEqual(
    fake.statusPosts().map((post) => `${post.key} ${post.body.state} ${post.body.description}`),
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA} failure e2e-companion.json is not active in this pull request`],
  );
  assert.deepEqual(
    fake.reruns().map((call) => call.key),
    ['POST /repos/DFXswiss/backend/actions/jobs/201/rerun'],
  );
  assert.equal(writes[0][0].valid, 'false');
  assert.equal(writes[0][0].paired, 'false');
});

test('a merged app close reruns a review-pending backend that already has an App status', async () => {
  const mergedApp = appPull(12, { state: 'closed', merged: true });
  const fake = new FakeGitHub({
    ...validPairRoutes({ app: mergedApp }),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 1 },
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
  });
  const { deps: injected, writes } = deps(fake, {
    reviewGate: async ({ repo }) => ({ ok: repo !== BACKEND_REPO, reasons: ['review missing'] }),
  });
  assert.equal(
    await main(['resolve'], {
      ...injected,
      env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'pull_request_target', EVENT_ACTION: 'closed' },
    }),
    0,
  );
  assert.equal(writes[0][0].review_pending, 'true');
  const posted = fake.statusPosts();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].key, `POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`);
  assert.equal(posted[0].body.state, 'pending');
  assert.match(posted[0].body.description, /review gate not satisfied/);
  assert.deepEqual(
    fake.reruns().map((call) => call.key),
    ['POST /repos/DFXswiss/backend/actions/jobs/201/rerun'],
  );
});

test('a merged app close keeps a never-attested review-pending backend pending only', async () => {
  const mergedApp = appPull(12, { state: 'closed', merged: true });
  const fake = new FakeGitHub({
    ...validPairRoutes({ app: mergedApp }),
    ...backendStatuses(BACKEND_SHA, []),
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 1 },
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, path: '.github/workflows/api-pr.yaml' }),
  });
  const { deps: injected, writes } = deps(fake, {
    reviewGate: async ({ repo }) => ({ ok: repo !== BACKEND_REPO, reasons: ['review missing'] }),
  });
  assert.equal(
    await main(['resolve'], {
      ...injected,
      env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'pull_request_target', EVENT_ACTION: 'closed' },
    }),
    0,
  );
  assert.equal(writes[0][0].review_pending, 'true');
  assert.equal(fake.statusPosts().length, 1);
  assert.equal(fake.statusPosts()[0].body.state, 'pending');
  assert.equal(fake.reruns().length, 0);
});

test('invalidate on close rejects a missing target URL', async () => {
  const closedApp = appPull(12, { state: 'closed', merged: false });
  const fake = new FakeGitHub({
    ...validPairRoutes({ app: closedApp }),
    ...appStatuses(APP_SHA, []),
    ...backendStatuses(BACKEND_SHA, []),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content(companion(BACKEND_REPO, 34)),
  });
  const { deps: injected, errors } = deps(fake);
  assert.equal(await main(['invalidate'], { ...injected, env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', CLOSED: 'true', MERGED: 'false', RUN_URL: '' } }), 1);
  assert.match(errors[0], /status target URL unavailable/);
});

test('invalidate does nothing when the companion merged', async () => {
  const fake = new FakeGitHub({ 'GET /repos/DFXswiss/app/pulls/12': appPull(12, { state: 'closed', merged: true }) });
  const { deps: injected, logs } = deps(fake);
  const code = await main(['invalidate'], {
    ...injected,
    env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', CLOSED: true, MERGED: 'true' },
  });
  assert.equal(code, 0);
  assert.equal(fake.calls.length, 1);
  assert.match(logs[0], /no invalidation/);
});

test('invalidate on a push marks the open pair pending and reruns both heads', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected } = deps(fake);
  assert.equal(await main(['invalidate'], { ...injected, env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', RUN_URL } }), 0);
  assert.equal(fake.statusPosts().length, 2);
  assert.equal(fake.statusPosts()[0].body.description, 'pair re-evaluation pending');
  assert.equal(fake.reruns().length, 2);
});

test('invalidate on a push skips current invalidation for an unpaired result', async () => {
  const fake = new FakeGitHub({});
  const { deps: injected } = deps(fake);
  assert.equal(await main(['invalidate'], { ...injected, env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', RUN_URL } }), 0);
  assert.equal(fake.statusPosts().length, 0);
  assert.equal(fake.reruns().length, 0);
  assert.equal(
    await main(['invalidate'], {
      ...injected,
      env: { ...injected.env, START_REPO: 'other/repo', START_PR: '12', RUN_URL },
    }),
    1,
  );
});

test('invalidate on a push tolerates an unreadable previous companion file', async () => {
  const fake = new FakeGitHub({
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, []),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: new Error('offline'),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, path: '.github/workflows/api-pr.yaml' }),
  });
  const { deps: injected, errors } = deps(fake);
  assert.equal(await main(['invalidate'], { ...injected, env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', PREVIOUS_SHA, RUN_URL } }), 1);
  assert.match(errors[0], /offline/);
});

test('invalidate on a push rejects a missing target URL', async () => {
  const fake = new FakeGitHub(validPairRoutes());
  const { deps: injected, errors } = deps(fake);
  assert.equal(await main(['invalidate'], { ...injected, env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', RUN_URL: '' } }), 1);
  assert.equal(errors.some((message) => /status target URL unavailable/.test(message)), true);
});

test('invalidate previous companion rejects a missing target URL', async () => {
  const fake = new FakeGitHub({
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content(companion(BACKEND_REPO, 35)),
    'GET /repos/DFXswiss/backend/pulls/35': backendPull(35, { sha: PREVIOUS_BACKEND_SHA }),
    'GET /repos/DFXswiss/backend/pulls/35/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content(companion(APP_REPO, 12)),
  });
  const { deps: injected, errors } = deps(fake);
  assert.equal(
    await main(['invalidate'], {
      ...injected,
      env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', PREVIOUS_SHA, RUN_URL: '' },
    }),
    1,
  );
  assert.match(errors[0], /status target URL unavailable/);
});

test('invalidate fails closed when the current pair cannot be inspected', async () => {
  const fake = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': new Error('offline'),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: { status: 404 },
  });
  const { deps: injected, errors } = deps(fake);
  assert.equal(await main(['invalidate'], { ...injected, env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', PREVIOUS_SHA, RUN_URL } }), 1);
  assert.equal(errors.some((message) => /offline/.test(message)), true);
});

test('invalidate marks a changed previous companion pending and reruns it', async () => {
  const fake = new FakeGitHub({
    ...validPairRoutes(),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content(companion(BACKEND_REPO, 35)),
    'GET /repos/DFXswiss/backend/pulls/35': backendPull(35, { sha: PREVIOUS_BACKEND_SHA }),
    'GET /repos/DFXswiss/backend/pulls/35/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content(companion(APP_REPO, 12)),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, path: '.github/workflows/api-pr.yaml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: PREVIOUS_BACKEND_SHA, runId: 21, path: '.github/workflows/api-pr.yaml' }),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/pr.yml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    [`POST /repos/DFXswiss/backend/statuses/${PREVIOUS_BACKEND_SHA}`]: { id: 3 },
  });
  const { deps: injected, logs } = deps(fake);
  const code = await main(['invalidate'], {
    ...injected,
    env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', PREVIOUS_SHA, RUN_URL },
  });
  assert.equal(code, 0);
  assert.equal(fake.statusPosts().filter((post) => post.key.includes('statuses/')).length, 3);
  assert.match(logs.join('\n'), /invalidated previous companion/);
});

test('invalidate previous companion covers every no-op guard', async () => {
  const cases = [
    { name: 'invalid sha', extra: {}, previous: 'bad' },
    { name: 'missing file', extra: {}, previous: PREVIOUS_SHA },
    { name: 'invalid file', extra: { [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content('bad') }, previous: PREVIOUS_SHA },
    { name: 'missing previous pull', extra: { [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content(companion(BACKEND_REPO, 35)) }, previous: PREVIOUS_SHA },
    { name: 'previous pull closed', extra: { [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content(companion(BACKEND_REPO, 35)), 'GET /repos/DFXswiss/backend/pulls/35': backendPull(35, { state: 'closed' }) }, previous: PREVIOUS_SHA },
    { name: 'previous base main', extra: { [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content(companion(BACKEND_REPO, 35)), 'GET /repos/DFXswiss/backend/pulls/35': backendPull(35, { base: 'main' }) }, previous: PREVIOUS_SHA },
    { name: 'previous invalid head', extra: { [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content(companion(BACKEND_REPO, 35)), 'GET /repos/DFXswiss/backend/pulls/35': backendPull(35, { sha: 'bad' }) }, previous: PREVIOUS_SHA },
    { name: 'previous files inactive', extra: { [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content(companion(BACKEND_REPO, 35)), 'GET /repos/DFXswiss/backend/pulls/35': backendPull(35, { sha: PREVIOUS_BACKEND_SHA }), 'GET /repos/DFXswiss/backend/pulls/35/files?per_page=100': [] }, previous: PREVIOUS_SHA },
    { name: 'previous back missing', extra: { [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content(companion(BACKEND_REPO, 35)), 'GET /repos/DFXswiss/backend/pulls/35': backendPull(35, { sha: PREVIOUS_BACKEND_SHA }), 'GET /repos/DFXswiss/backend/pulls/35/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }] }, previous: PREVIOUS_SHA },
    { name: 'previous back invalid', extra: { [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content(companion(BACKEND_REPO, 35)), 'GET /repos/DFXswiss/backend/pulls/35': backendPull(35, { sha: PREVIOUS_BACKEND_SHA }), 'GET /repos/DFXswiss/backend/pulls/35/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }], [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content('bad') }, previous: PREVIOUS_SHA },
    { name: 'previous back points elsewhere', extra: { [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${PREVIOUS_SHA}`]: content(companion(BACKEND_REPO, 35)), 'GET /repos/DFXswiss/backend/pulls/35': backendPull(35, { sha: PREVIOUS_BACKEND_SHA }), 'GET /repos/DFXswiss/backend/pulls/35/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }], [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${PREVIOUS_BACKEND_SHA}`]: content(companion(APP_REPO, 13)) }, previous: PREVIOUS_SHA },
  ];
  for (const item of cases) {
    const fake = new FakeGitHub({
      ...validPairRoutes(),
      ...item.extra,
      ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/pr.yml' }),
      ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, path: '.github/workflows/api-pr.yaml' }),
      [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
      [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    });
    const { deps: injected } = deps(fake);
    assert.equal(await main(['invalidate'], { ...injected, env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', PREVIOUS_SHA: item.previous, RUN_URL } }), 0, item.name);
  }
});

test('rerunLocalWorkflow covers selection, missing jobs and non-completed runs', async () => {
  const missingSha = await rerunLocalWorkflow({ paginateList: async () => [] }, APP_REPO, '');
  assert.equal(missingSha, false);

  const noRun = { paginateList: async () => [] };
  assert.equal(await rerunLocalWorkflow(noRun, APP_REPO, APP_SHA), false);

  const wrongPath = new FakeGitHub(localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/other.yml' }));
  const { GitHubClient } = await import('./github.mjs');
  assert.equal(await rerunLocalWorkflow(new GitHubClient({ token: 't', fetchImpl: wrongPath.fetch.bind(wrongPath) }), APP_REPO, APP_SHA), false);

  const noPath = new FakeGitHub(localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: undefined }));
  assert.equal(await rerunLocalWorkflow(new GitHubClient({ token: 't', fetchImpl: noPath.fetch.bind(noPath) }), APP_REPO, APP_SHA), false);

  const noCandidateName = {
    async paginateList(url) {
      if (url.includes('&event=')) {
        return [{ id: 10, status: 'completed', conclusion: 'success', event: 'pull_request', head_sha: APP_SHA, path: '.github/workflows/pr.yml' }];
      }
      return [null, { name: undefined }];
    },
  };
  await assert.rejects(() => rerunLocalWorkflow(noCandidateName, APP_REPO, APP_SHA), /job not found/);

  const warnings = [];
  const notCompleted = new FakeGitHub({
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/pr.yml', runStatus: 'in_progress' }),
    'GET /repos/DFXswiss/app/actions/runs/10': run('in_progress'),
  });
  assert.equal(
    await rerunLocalWorkflow(new GitHubClient({ token: 't', fetchImpl: notCompleted.fetch.bind(notCompleted) }), APP_REPO, APP_SHA, {
      sleep: async () => {},
      now: () => 0,
      pollTimeoutMs: 0,
      warn: (message) => warnings.push(message),
    }),
    false,
  );
  assert.match(warnings[0], /still in_progress after 0 minutes/);

  const noJob = new FakeGitHub(localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, path: '.github/workflows/pr.yml', jobs: [] }));
  await assert.rejects(() => rerunLocalWorkflow(new GitHubClient({ token: 't', fetchImpl: noJob.fetch.bind(noJob) }), APP_REPO, APP_SHA), /job not found/);
});

test('rerunLocalWorkflow waits for an active run, then reruns its Full-stack E2E job', async () => {
  const statuses = ['requested', 'waiting', 'pending', 'queued', 'in_progress', 'completed'];
  let clock = 0;
  const sleeps = [];
  const calls = [];
  const client = {
    async paginateList(url) {
      if (url.includes('&event=')) {
        return [{ id: 10, status: 'in_progress', event: 'pull_request', head_sha: APP_SHA, path: '.github/workflows/pr.yml' }];
      }
      calls.push(url);
      return [{ id: 205, name: 'Build / Full-stack E2E' }];
    },
    async getOptional(url) {
      calls.push(url);
      return { status: 200, data: { status: statuses.shift() } };
    },
    async getJson(url) {
      calls.push(url);
      return { status: 'completed', conclusion: 'success' };
    },
    async postRerun(repo, jobId) {
      calls.push(`${repo}:${jobId}`);
    },
  };
  assert.equal(
    await rerunLocalWorkflow(client, APP_REPO, APP_SHA, {
      sleep: async (milliseconds) => {
        sleeps.push(milliseconds);
        clock += milliseconds;
      },
      now: () => clock,
      warn: () => assert.fail('unexpected warning'),
    }),
    true,
  );
  assert.deepEqual(sleeps, [30_000, 30_000, 30_000, 30_000, 30_000]);
  assert.equal(calls.at(-1), `${APP_REPO}:205`);
});

test('rerunLocalWorkflow returns false when the run disappears during the wait', async () => {
  const warnings = [];
  const client = {
    async paginateList() {
      return [{ id: 10, status: 'queued', event: 'pull_request', head_sha: APP_SHA, path: '.github/workflows/pr.yml' }];
    },
    async getOptional() {
      return { status: 404, data: null };
    },
    async postRerun() {
      assert.fail('must not rerun a missing run');
    },
  };
  assert.equal(
    await rerunLocalWorkflow(client, APP_REPO, APP_SHA, {
      sleep: async () => {},
      now: () => 0,
      warn: (message) => warnings.push(message),
    }),
    false,
  );
  assert.match(warnings[0], /disappeared while waiting/);
});

test('rerunLocalWorkflow reruns immediately when the first poll is completed', async () => {
  const calls = [];
  const client = {
    async paginateList(url) {
      if (url.includes('&event=')) {
        return [{ id: 10, status: 'queued', event: 'pull_request', head_sha: APP_SHA, path: '.github/workflows/pr.yml' }];
      }
      calls.push(url);
      return [{ id: 206, name: 'Full-stack E2E' }];
    },
    async getOptional() {
      return { status: 200, data: { status: 'completed' } };
    },
    async getJson() {
      return { status: 'completed', conclusion: 'success' };
    },
    async postRerun(repo, jobId) {
      calls.push(`${repo}:${jobId}`);
    },
  };
  assert.equal(
    await rerunLocalWorkflow(client, APP_REPO, APP_SHA, {
      sleep: () => assert.fail('must not sleep after a completed poll'),
      now: () => 0,
      warn: () => assert.fail('unexpected warning'),
    }),
    true,
  );
  assert.equal(calls.at(-1), `${APP_REPO}:206`);
});

test('rerunLocalWorkflow reruns a whole run that did not succeed', async () => {
  const { GitHubClient } = await import('./github.mjs');
  const posts = (fake) => fake.calls.filter((call) => call.key.startsWith('POST ')).map((call) => call.key);
  // A run an invalidation cancelled: rerunning Full-stack E2E alone would be skipped
  // (needs: [build]) and count as passing, so the whole run runs again.
  const cancelled = new FakeGitHub(
    localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml', runConclusion: 'cancelled' }),
  );
  assert.equal(
    await rerunLocalWorkflow(new GitHubClient({ token: 't', fetchImpl: cancelled.fetch.bind(cancelled) }), BACKEND_REPO, BACKEND_SHA),
    true,
  );
  assert.deepEqual(posts(cancelled), ['POST /repos/DFXswiss/backend/actions/runs/20/rerun']);
  assert.equal(cancelled.calls.some((call) => call.key.includes('/jobs?filter=latest')), false);

  // Only lint failed; Build and test and Full-stack E2E succeeded. Rerunning just the
  // failed jobs would keep that stale Full-stack E2E success, so the whole run reruns.
  const lintFailed = new FakeGitHub(
    localRunRoutes({
      repo: APP_REPO,
      sha: APP_SHA,
      runId: 10,
      jobId: 101,
      path: '.github/workflows/pr.yml',
      runConclusion: 'failure',
      jobs: [
        { id: 100, name: 'Lint and Markdown format', conclusion: 'failure' },
        { id: 102, name: 'Build and test', conclusion: 'success' },
        { id: 101, name: 'Build / Full-stack E2E', conclusion: 'success' },
      ],
    }),
  );
  assert.equal(
    await rerunLocalWorkflow(new GitHubClient({ token: 't', fetchImpl: lintFailed.fetch.bind(lintFailed) }), APP_REPO, APP_SHA),
    true,
  );
  assert.deepEqual(posts(lintFailed), ['POST /repos/DFXswiss/app/actions/runs/10/rerun']);

  // A run that was still going is read again once it completed; a failed run takes the same path.
  const failed = new FakeGitHub({
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml', runStatus: 'in_progress' }),
    'GET /repos/DFXswiss/app/actions/runs/10': run('completed', 'failure'),
  });
  assert.equal(
    await rerunLocalWorkflow(new GitHubClient({ token: 't', fetchImpl: failed.fetch.bind(failed) }), APP_REPO, APP_SHA, {
      sleep: () => assert.fail('must not sleep after a completed poll'),
      now: () => 0,
      warn: () => assert.fail('unexpected warning'),
    }),
    true,
  );
  assert.deepEqual(posts(failed), ['POST /repos/DFXswiss/app/actions/runs/10/rerun']);

  // A successful run keeps the single-job rerun.
  const succeeded = new FakeGitHub(
    localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
  );
  assert.equal(
    await rerunLocalWorkflow(new GitHubClient({ token: 't', fetchImpl: succeeded.fetch.bind(succeeded) }), APP_REPO, APP_SHA),
    true,
  );
  assert.deepEqual(posts(succeeded), ['POST /repos/DFXswiss/app/actions/jobs/101/rerun']);
});

test('rerunLocalWorkflow warns and stops after the wait deadline', async () => {
  let clock = 0;
  const sleeps = [];
  const warnings = [];
  const client = {
    async paginateList() {
      return [{ id: 10, status: 'queued', event: 'pull_request', head_sha: APP_SHA, path: '.github/workflows/pr.yml' }];
    },
    async getOptional() {
      return { status: 200, data: { status: 'queued' } };
    },
    async postRerun() {
      assert.fail('must not rerun before the run completes');
    },
  };
  assert.equal(
    await rerunLocalWorkflow(client, APP_REPO, APP_SHA, {
      // Model the real clock advancing by each injected poll interval.
      sleep: async (milliseconds) => {
        sleeps.push(milliseconds);
        clock += milliseconds;
      },
      now: () => clock,
      pollTimeoutMs: 60_000,
      pollIntervalMs: 30_000,
      warn: (message) => warnings.push(message),
    }),
    false,
  );
  assert.deepEqual(sleeps, [30_000, 30_000]);
  assert.match(warnings[0], /still queued after 1 minutes/);
});

test('rerunLocalWorkflow waits up to the default 60-minute deadline', async () => {
  let clock = 0;
  const sleeps = [];
  const warnings = [];
  const client = {
    async paginateList() {
      return [{ id: 10, status: 'queued', event: 'pull_request', head_sha: APP_SHA, path: '.github/workflows/pr.yml' }];
    },
    async getOptional() {
      return { status: 200, data: { status: 'queued' } };
    },
    async postRerun() {
      assert.fail('must not rerun before the run completes');
    },
  };
  assert.equal(
    await rerunLocalWorkflow(client, APP_REPO, APP_SHA, {
      sleep: async (milliseconds) => {
        sleeps.push(milliseconds);
        clock += milliseconds;
      },
      now: () => clock,
      warn: (message) => warnings.push(message),
    }),
    false,
  );
  assert.equal(sleeps.length, 120);
  assert.equal(sleeps.every((milliseconds) => milliseconds === 30_000), true);
  assert.match(warnings[0], /still queued after 60 minutes/);
});

test('rerunLocalWorkflow has a bounded poll count when the clock stalls', async () => {
  let reads = 0;
  const sleeps = [];
  const warnings = [];
  const client = {
    async paginateList() {
      return [{ id: 10, status: 'queued', event: 'pull_request', head_sha: APP_SHA, path: '.github/workflows/pr.yml' }];
    },
    async getOptional() {
      reads += 1;
      return { status: 200, data: { status: 'queued' } };
    },
    async postRerun() {
      assert.fail('must not rerun before the run completes');
    },
  };
  assert.equal(
    await rerunLocalWorkflow(client, APP_REPO, APP_SHA, {
      sleep: async (milliseconds) => sleeps.push(milliseconds),
      now: () => 0,
      pollTimeoutMs: 60_000,
      pollIntervalMs: 30_000,
      warn: (message) => warnings.push(message),
    }),
    false,
  );
  assert.equal(reads, 3);
  assert.deepEqual(sleeps, [30_000, 30_000]);
  assert.match(warnings[0], /still queued after 1 minutes/);
});

test('rerunLocalWorkflow stops when the wait expires during a poll', async () => {
  let reads = 0;
  const times = [0, 0, Number.MAX_SAFE_INTEGER];
  const warnings = [];
  const client = {
    async paginateList() {
      return [{ id: 10, status: 'queued', event: 'pull_request', head_sha: APP_SHA, path: '.github/workflows/pr.yml' }];
    },
    async getOptional() {
      reads += 1;
      return { status: 200, data: { status: 'queued' } };
    },
    async postRerun() {
      assert.fail('must not rerun before the run completes');
    },
  };
  assert.equal(
    await rerunLocalWorkflow(client, APP_REPO, APP_SHA, {
      sleep: async () => {},
      now: () => times.shift(),
      pollTimeoutMs: 60_000,
      pollIntervalMs: 30_000,
      warn: (message) => warnings.push(message),
    }),
    false,
  );
  assert.equal(reads, 2);
  assert.deepEqual(times, []);
  assert.match(warnings[0], /still queued after 1 minutes/);
});

test('runIsActive treats every non-completed workflow status as active', async () => {
  for (const status of ['requested', 'waiting', 'pending', 'queued', 'in_progress', 'mystery']) {
    const client = { getOptional: async () => ({ status: 200, data: { status } }) };
    assert.equal(await runIsActive(client, APP_REPO, 88), true, status);
  }
  const completed = { getOptional: async () => ({ status: 200, data: { status: 'completed' } }) };
  assert.equal(await runIsActive(completed, APP_REPO, 88), false);
  const missing = { getOptional: async () => ({ status: 404, data: null }) };
  assert.equal(await runIsActive(missing, APP_REPO, 88), false);
  const invalid = { getOptional: async () => ({ status: 200, data: [] }) };
  await assert.rejects(() => runIsActive(invalid, APP_REPO, 88), /is not an object/);
});

test('rerunLocalWorkflow picks the newest matching run and accepts a path without a ref', async () => {
  const calls = [];
  const client = {
    async paginateList(url) {
      if (url.includes('&event=')) {
        return [
          null,
          { id: 9, status: 'completed', event: 'push', head_sha: APP_SHA, path: '.github/workflows/pr.yml', created_at: '2026-01-03T00:00:00Z' },
          { id: 1, status: 'completed', conclusion: 'success', event: 'pull_request', head_sha: APP_SHA, path: '.github/workflows/pr.yml', created_at: '2026-01-01T00:00:00Z' },
          { id: 2, status: 'completed', conclusion: 'success', event: 'pull_request', head_sha: APP_SHA, path: '.github/workflows/pr.yml', created_at: '2026-01-02T00:00:00Z' },
        ];
      }
      calls.push(url);
      return [{ id: 202, name: 'Full-stack E2E' }];
    },
    async postRerun(repo, jobId) {
      calls.push(`${repo}:${jobId}`);
    },
  };
  assert.equal(await rerunLocalWorkflow(client, APP_REPO, APP_SHA), true);
  assert.equal(calls.at(-1), `${APP_REPO}:202`);

  const tiedCalls = [];
  const tiedClient = {
    async paginateList(url) {
      if (url.includes('&event=')) {
        return [
          { id: 1, status: 'completed', conclusion: 'success', event: 'pull_request', head_sha: APP_SHA, path: '.github/workflows/pr.yml', created_at: '2026-01-01T00:00:00Z' },
          { id: 2, status: 'completed', conclusion: 'success', event: 'pull_request', head_sha: APP_SHA, path: '.github/workflows/pr.yml', created_at: '2026-01-01T00:00:00Z' },
        ];
      }
      tiedCalls.push(url);
      return [{ id: 203, name: 'Build / Full-stack E2E' }];
    },
    async postRerun() {},
  };
  assert.equal(await rerunLocalWorkflow(tiedClient, APP_REPO, APP_SHA), true);
  assert.match(tiedCalls[0], /actions\/runs\/2\/jobs/);

  const fallbackCalls = [];
  const fallbackClient = {
    async paginateList(url) {
      if (url.includes('&event=')) {
        return [
          { status: 'completed', conclusion: 'success', event: 'pull_request', head_sha: APP_SHA, path: '.github/workflows/pr.yml' },
          { status: 'completed', conclusion: 'success', event: 'pull_request', head_sha: APP_SHA, path: '.github/workflows/pr.yml' },
        ];
      }
      fallbackCalls.push(url);
      return [{ id: 204, name: 'Full-stack E2E' }];
    },
    async postRerun(repo, jobId) {
      fallbackCalls.push(`${repo}:${jobId}`);
    },
  };
  assert.equal(await rerunLocalWorkflow(fallbackClient, APP_REPO, APP_SHA), true);
  assert.match(fallbackCalls[0], /actions\/runs\/undefined\/jobs/);
  assert.equal(fallbackCalls.at(-1), `${APP_REPO}:204`);
});

test('finalizeResolution handles an already-handled result without a reason', async () => {
  const writes = [];
  const logs = [];
  const code = await finalizeResolution(
    {},
    { already_handled: true },
    {},
    { writeOutputs: (values) => writes.push(values), log: (message) => logs.push(message) },
  );
  assert.equal(code, 0);
  assert.equal(writes.length, 1);
  assert.match(logs[0], /no action needed/);
});

test('verify-attestation accepts a matching App status', async () => {
  const fake = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content(companion(BACKEND_REPO, 34)),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
  });
  const { deps: injected, logs, errors } = deps(fake);
  const code = await main(['verify-attestation'], {
    ...injected,
    env: { ...injected.env, APP_PR: '12', E2E_PAIR_APP_SLUG: SLUG },
  });
  assert.equal(code, 0);
  assert.equal(errors.length, 0);
  assert.equal(logs[0], `Paired attestation: ${RUN_URL}`);

  const stale = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(12, { sha: 'f'.repeat(40) }),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${'f'.repeat(40)}`]: content(companion(BACKEND_REPO, 34)),
    [`GET /repos/DFXswiss/app/commits/${'f'.repeat(40)}/statuses?per_page=100`]: [status({ description: pairDescription() })],
  });
  const { deps: staleDeps, errors: staleErrors } = deps(stale);
  assert.equal(
    await main(['verify-attestation'], { ...staleDeps, env: { ...staleDeps.env, APP_PR: '12', APP_SHA } }),
    1,
  );
  assert.match(staleErrors[0], /head moved/);
});

test('verify-attestation selects only the newest App Bot status', async () => {
  const newerFailure = status({ id: 2, state: 'failure', description: pairDescription(), createdAt: '2026-01-02T00:00:00Z' });
  const olderSuccess = status({ id: 1, description: pairDescription(), createdAt: '2026-01-01T00:00:00Z' });
  const fake = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content(companion(BACKEND_REPO, 34)),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [olderSuccess, newerFailure],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
  });
  const { deps: injected, errors } = deps(fake);
  assert.equal(await main(['verify-attestation'], { ...injected, env: { ...injected.env, APP_PR: '12' } }), 1);
  assert.match(errors[0], /paired status is failure/);

  const otherRepository = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content(companion(BACKEND_REPO, 34)),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [
      status({ description: pairDescription(), creator: { login: 'other[bot]', type: 'Bot' } }),
    ],
  });
  const { deps: otherDeps, errors: otherErrors } = deps(otherRepository);
  assert.equal(await main(['verify-attestation'], { ...otherDeps, env: { ...otherDeps.env, APP_PR: '12' } }), 1);
  assert.match(otherErrors[0], /no status from the pairing app/);
});

test('verify-attestation rejects an app pull request that does not target develop', async () => {
  const fake = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(12, { base: 'main' }),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content(companion(BACKEND_REPO, 34)),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
  });
  const { deps: injected, errors } = deps(fake);
  assert.equal(await main(['verify-attestation'], { ...injected, env: { ...injected.env, APP_PR: '12' } }), 1);
  assert.match(errors[0], /base is not develop/);
});

test('verify-attestation rejects every stale or malformed input', async () => {
  const base = {
    'GET /repos/DFXswiss/app/pulls/12': appPull(),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content(companion(BACKEND_REPO, 34)),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: pairDescription() })],
  };
  const cases = [
    ['not open', { ...base, 'GET /repos/DFXswiss/app/pulls/12': appPull(12, { state: 'closed' }) }, APP_SHA, /app pull request is not open/],
    ['invalid head', { ...base, 'GET /repos/DFXswiss/app/pulls/12': appPull(12, { sha: 'bad' }) }, APP_SHA, /app head is invalid/],
    ['moved head', { ...base, 'GET /repos/DFXswiss/app/pulls/12': appPull(12, { sha: 'f'.repeat(40) }) }, APP_SHA, /head moved/],
    ['truncated file list', { ...base, 'GET /repos/DFXswiss/app/pulls/12': appPull(12, { changedFiles: 2 }) }, APP_SHA, /truncated/],
    ['inactive file', { ...base, 'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [] }, APP_SHA, /is not active/],
    ['missing companion', { ...base, [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: { status: 404 } }, APP_SHA, /invalid e2e-companion\.json/],
    ['invalid companion', { ...base, [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content(companion('DFXswiss/other', 34)) }, APP_SHA, /invalid e2e-companion\.json/],
    ['no statuses', { ...base, [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [] }, APP_SHA, /no status from the pairing app/],
    ['wrong status', { ...base, [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [status({ description: `pair app#13@${APP_SHA} backend#34@${BACKEND_SHA} run 77` })] }, APP_SHA, /different app pull request/],
  ];
  for (const [name, routes, appSha, expected] of cases) {
    const fake = new FakeGitHub(routes);
    const { deps: injected, errors } = deps(fake);
    assert.equal(await main(['verify-attestation'], { ...injected, env: { ...injected.env, APP_PR: '12', APP_SHA: appSha } }), 1, name);
    assert.match(errors[0], /::error::waiting for paired attestation:/, name);
    assert.match(errors[0], expected, name);
  }

  const noSlug = new FakeGitHub(base);
  const { deps: noSlugDeps, errors: noSlugErrors } = deps(noSlug, { env: { E2E_PAIR_APP_SLUG: '' } });
  assert.equal(await main(['verify-attestation'], { ...noSlugDeps, env: { ...noSlugDeps.env, APP_PR: '12', E2E_PAIR_APP_SLUG: '' } }), 1);
  assert.match(noSlugErrors[0], /pairing app slug unavailable/);

  const inactive = new FakeGitHub({
    ...base,
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [],
  });
  const { deps: inactiveDeps, errors: inactiveErrors } = deps(inactive);
  assert.equal(await main(['verify-attestation'], { ...inactiveDeps, env: { ...inactiveDeps.env, APP_PR: '12', APP_SHA: '' } }), 1);
  assert.match(inactiveErrors[0], /is not active/);

  const missing = new FakeGitHub({});
  const { deps: missingDeps, errors: missingErrors } = deps(missing);
  assert.equal(await main(['verify-attestation'], { ...missingDeps, env: { ...missingDeps.env, APP_PR: '12' } }), 1);
  assert.match(missingErrors[0], /app pull request is not open/);
});

test('unknown commands and missing token fail loudly without leaking the token', async () => {
  const fake = new FakeGitHub({});
  const { deps: injected, errors } = deps(fake);
  assert.equal(await main(['unknown'], injected), 1);
  assert.match(errors[0], /unknown command/);
  assert.equal(await main([], injected), 1);
  assert.match(errors.at(-1), /unknown command \(missing\)/);

  const { deps: noToken } = deps(fake, { env: { GH_TOKEN: '' } });
  assert.equal(await main(['resolve'], { ...noToken, env: { GH_TOKEN: '' } }), 1);

  const thrownFake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: thrownDeps } = deps(thrownFake, {
    reviewGate: async () => {
      throw 'plain failure';
    },
  });
  assert.equal(await main(['resolve'], { ...thrownDeps, env: { ...thrownDeps.env, ...resolveEnv() } }), 0);
  assert.equal(
    thrownFake.statusPosts().filter((post) => /review gate error: plain failure/.test(post.body.description)).length,
    2,
  );

  const { deps: bareDeps } = deps(fake);
  assert.equal(
    await main(['resolve'], {
      ...bareDeps,
      env: { ...bareDeps.env, ...resolveEnv(), GH_TOKEN: 0 },
      error: () => {},
    }),
    1,
  );
});

test('main defaults environment, fetch and review-gate dependencies', async () => {
  const error = () => {};
  assert.equal(await main(['bogus'], { client: {}, error }), 1);
  assert.equal(await main(['bogus'], { env: { GH_TOKEN: 'tok' }, error }), 1);
});

test('main redacts the token and uses default sinks', async () => {
  const fake = new FakeGitHub({
    ...openPairWithLocalRuns(),
    [`GET /repos/DFXswiss/app/commits/${APP_SHA}/statuses?per_page=100`]: [],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [],
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const originalLog = console.log;
  const originalError = console.error;
  const redirects = [];
  const reviewGate = async () => ({ ok: true, reasons: [] });
  console.log = (message) => redirects.push(['log', message]);
  console.error = (message) => redirects.push(['error', message]);
  try {
    assert.equal(await main(['resolve'], { fetch: fake.fetch.bind(fake), reviewGate, env: { GH_TOKEN: 'tok', START_REPO: APP_REPO, START_PR: '12', GITHUB_RUN_ID: '77', RUN_URL } }), 0);
    assert.equal(await main(['publish'], { fetch: fake.fetch.bind(fake), env: { GH_TOKEN: 'tok' } }), 1);
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
  console.log = (message) => redirects.push(['log', message]);
  console.error = (message) => redirects.push(['error', message]);
  try {
    assert.equal(
      await main(['resolve'], { fetch: fake.fetch.bind(fake), reviewGate, env: { GH_TOKEN: 'tok', START_REPO: APP_REPO, START_PR: '12', GITHUB_RUN_ID: '77', RUN_URL } }),
      0,
    );
    assert.equal(await main(['bogus'], { env: {} }), 1);
    assert.equal(await main(['resolve'], { fetch: fake.fetch.bind(fake), reviewGate, env: { GH_TOKEN: 'tok', START_REPO: APP_REPO, START_PR: '12', GITHUB_RUN_ID: '77', RUN_URL } }), 0);
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
  assert.equal(redirects.filter(([kind]) => kind === 'log').length, 3);
  assert.equal(redirects.filter(([kind]) => kind === 'error').length, 2);
});

test('defaultWriteOutputs writes GitHub output lines and tolerates a missing path', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-pair-output-'));
  const outputPath = path.join(directory, 'output');
  try {
    defaultWriteOutputs({ valid: 'true', reason: 'line\nbreak', empty: null }, { GITHUB_OUTPUT: outputPath });
    assert.equal(fs.readFileSync(outputPath, 'utf8'), 'valid=true\nreason=line break\nempty=\n');
    assert.equal(defaultWriteOutputs({ valid: 'true' }, {}), undefined);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('defaultReviewGate maps spawn output and errors to verdicts', () => {
  const env = { GH_TOKEN: 'tok', REVIEW_GATE_PYTHON: 'py' };
  const calls = [];
  const gate = defaultReviewGate({
    env,
    spawn: (command, args, options) => {
      calls.push({ command, args, options });
      return { status: 0, stdout: 'noise\n{"ok":false,"reasons":[1,true]}\n', stderr: '' };
    },
  });
  assert.deepEqual(gate({ repo: APP_REPO, pr: 12, head: APP_SHA }), { ok: false, reasons: ['1', 'true'] });
  assert.equal(calls[0].command, 'py');
  assert.equal(calls[0].args[0], new URL('./review-gate.py', import.meta.url).pathname);

  assert.deepEqual(
    defaultReviewGate({ env: { ...env, REVIEW_GATE_PYTHON_BACKEND: 'bpy', REVIEW_GATE_SCRIPT: 's.py' }, spawn: () => ({ status: 0, stdout: '{"ok":true,"reasons":[]}' }) })({ repo: BACKEND_REPO }),
    { ok: true, reasons: [] },
  );
  assert.equal(
    defaultReviewGate({ env: { ...env, REVIEW_GATE_PYTHON_APP: 'apy' }, spawn: () => ({ status: 0, stdout: '{"ok":true,"reasons":[]}' }) })({ repo: APP_REPO }).ok,
    true,
  );
  assert.deepEqual(
    defaultReviewGate({ env: { ...env, REVIEW_GATE_PYTHON: '' }, spawn: () => ({ status: 0, stdout: '{"ok":true,"reasons":[]}' }) })({ repo: APP_REPO }),
    { ok: true, reasons: [] },
  );

  const failures = [
    [{ error: new Error('nope') }, /could not start/],
    [{ status: 2, stderr: 'bad' }, /exited 2: bad/],
    [{ status: 0, stdout: '' }, /no verdict/],
    [{ status: 0, stdout: 'not json' }, /invalid JSON/],
    [{ status: 0, stdout: 'null' }, /verdict is invalid/],
    [{ status: 0, stdout: '{"ok":"yes","reasons":[]}' }, /verdict is invalid/],
    [{ status: 0, stdout: '{"ok":true}' }, /verdict is invalid/],
    [{ status: 0, stdout: '{"ok":true,"reasons":[]}' }, null],
    [{ status: 2 }, /exited 2:/],
    [{ status: 0, stdout: '{"ok":false,"error":"yes","reasons":[]}' }, /verdict is invalid/],
    [
      { status: 0, stdout: '{"ok":false,"error":true,"reasons":["review gate error: boom"]}' },
      /review gate error: review gate error: boom/,
    ],
  ];
  for (const [result, pattern] of failures) {
    if (pattern) {
      assert.throws(() => defaultReviewGate({ env, spawn: () => result })({ repo: APP_REPO }), pattern);
    } else {
      assert.deepEqual(defaultReviewGate({ env, spawn: () => result })({ repo: APP_REPO }), { ok: true, reasons: [] });
    }
  }

  const inherited = [];
  defaultReviewGate({
    env: { REVIEW_GATE_PYTHON_APP: 'apy' },
    spawn: (command, args, options) => {
      inherited.push({ command, args, options });
      return { status: 0, stdout: '{"ok":true,"reasons":[]}' };
    },
  })({ repo: APP_REPO, pr: 12, head: APP_SHA });
  assert.equal(inherited[0].options.env.GH_TOKEN, '');
  assert.equal(inherited[0].args.includes('12'), true);
  assert.deepEqual(
    defaultReviewGate({ env, spawn: () => ({ status: 0, stdout: '{"ok":true,"error":false,"reasons":[]}' }) })({
      repo: APP_REPO,
    }),
    { ok: true, reasons: [] },
  );
});

test('runEntry only executes for the entry module and assigns the exit code', async () => {
  assert.equal(runEntry('file:///a.mjs', '', () => Promise.resolve(0)), null);
  assert.equal(runEntry(undefined, '/tmp/other.mjs', () => Promise.resolve(0)), null);
  assert.equal(runEntry('file:///a.mjs', '/tmp/other.mjs', () => Promise.resolve(0)), null);
  const processRef = {};
  const promise = runEntry('file:///tmp/cli.mjs', '/tmp/cli.mjs', () => 7, { processRef });
  assert.equal(typeof promise.then, 'function');
  assert.equal(await promise, 7);
  assert.equal(processRef.exitCode, 7);

  const originalLog = console.log;
  const originalError = console.error;
  const originalToken = process.env.GH_TOKEN;
  const originalArgs = process.argv.slice(2);
  const originalExitCode = process.exitCode;
  const redirects = [];
  console.log = (message) => redirects.push(['log', message]);
  console.error = (message) => redirects.push(['error', message]);
  try {
    delete process.env.GH_TOKEN;
    process.argv.splice(2, process.argv.length - 2);
    const defaultProcess = {};
    const defaultRun = runEntry('file:///tmp/cli.mjs', '/tmp/cli.mjs', undefined, { processRef: defaultProcess });
    assert.equal(typeof defaultRun.then, 'function');
    assert.equal(await defaultRun, 1);
    assert.equal(defaultProcess.exitCode, 1);
    assert.equal(await runEntry('file:///tmp/cli.mjs', '/tmp/cli.mjs'), 1);
    assert.equal(process.exitCode, 1);
  } finally {
    console.log = originalLog;
    console.error = originalError;
    if (originalToken === undefined) {
      delete process.env.GH_TOKEN;
    } else {
      process.env.GH_TOKEN = originalToken;
    }
    process.argv.splice(2, process.argv.length - 2, ...originalArgs);
    process.exitCode = originalExitCode;
  }
  assert.equal(redirects.filter(([kind]) => kind === 'log').length, 0);
  assert.match(redirects.find(([kind]) => kind === 'error')[1], /GitHub token unavailable/);
});

test('outputValues is stable and stringifies defaults', () => {
  assert.deepEqual(outputValues({}), {
    app_pr: '',
    app_sha: '',
    backend_pr: '',
    backend_sha: '',
    backend_merged: 'false',
    app_merged: 'false',
    valid: 'false',
    reason: '',
    paired: 'false',
    mutual: 'false',
    review_pending: 'false',
  });
  const values = outputValues({
    app_pr: 12,
    app_sha: APP_SHA,
    backend_pr: 34,
    backend_sha: BACKEND_SHA,
    app_merged: false,
    backend_merged: true,
    valid: true,
    reason: '',
    paired: true,
    mutual: true,
    review_pending: false,
  });
  assert.deepEqual(values, {
    app_pr: 12,
    app_sha: APP_SHA,
    backend_pr: 34,
    backend_sha: BACKEND_SHA,
    backend_merged: 'true',
    app_merged: 'false',
    valid: 'true',
    reason: '',
    paired: 'true',
    mutual: 'true',
    review_pending: 'false',
  });
});

function reconcileEnv(extra = {}) {
  return { GH_TOKEN: 'secret-token', E2E_PAIR_APP_SLUG: SLUG, RUN_URL, ...extra };
}

function openPulls(numbers, backendNumbers = []) {
  return {
    'GET /repos/DFXswiss/app/pulls?state=open&per_page=100': numbers.map((item) =>
      typeof item === 'number' ? appPull(item) : item,
    ),
    'GET /repos/DFXswiss/backend/pulls?state=open&per_page=100': backendNumbers.map((item) =>
      typeof item === 'number' ? backendPull(item) : item,
    ),
  };
}

function appStatuses(sha, statuses) {
  return { [`GET /repos/DFXswiss/app/commits/${sha}/statuses?per_page=100`]: statuses };
}

function backendStatuses(sha, statuses) {
  return { [`GET /repos/DFXswiss/backend/commits/${sha}/statuses?per_page=100`]: statuses };
}

test('reconcile leaves a valid pair untouched without posting or rerunning', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
  });
  const { deps: injected, logs } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  assert.equal(fake.statusPosts().length, 0);
  assert.equal(fake.reruns().length, 0);
  assert.equal(fake.calls.filter((call) => call.key.includes('/actions/')).length, 0);
  assert.match(logs.join('\n'), /pair is valid/);

});

test('reconcile invalidates a pair whose backend was retargeted away from develop', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes({ backend: backendPull(34, { base: 'release' }) }),
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(34, { base: 'release' }),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 4);
  assert.equal(posted[0].body.state, 'pending');
  assert.equal(posted[0].body.description, 'pair re-evaluation pending');
  assert.equal(posted[1].body.state, 'pending');
  assert.equal(posted[1].body.description, 'pair re-evaluation pending');
  assert.equal(posted[2].body.state, 'failure');
  assert.match(posted[2].body.description, /base is release/);
  assert.equal(posted[3].body.state, 'failure');
  assert.match(posted[3].body.description, /base is release/);
  assert.equal(fake.reruns().length, 2);
});

test('reconcile discovers an app-side pair retargeted away from develop', async () => {
  const app = appPull(12, { base: 'release' });
  const fake = new FakeGitHub({
    ...openPulls([app]),
    ...validPairRoutes({ app }),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, logs } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  const posted = fake.statusPosts();
  assert.equal(posted.filter((post) => post.body.state === 'pending').length, 2);
  assert.equal(posted.filter((post) => post.body.state === 'failure').length, 2);
  assert.match(posted[2].body.description, /app#12 base is release/);
  assert.equal(fake.reruns().length, 2);
  assert.match(logs.join('\n'), /reconcile app#12: invalidated/);
});

test('reconcile fails the open app head when the backend closed without merging', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes({ backend: backendPull(34, { state: 'closed', merged: false }) }),
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: content(companion(APP_REPO, 12)),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
  });
  const { deps: injected, logs } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 2);
  assert.equal(posted[0].key, `POST /repos/DFXswiss/app/statuses/${APP_SHA}`);
  assert.equal(posted[0].body.state, 'pending');
  assert.equal(posted[1].key, `POST /repos/DFXswiss/app/statuses/${APP_SHA}`);
  assert.equal(posted[1].body.state, 'failure');
  assert.equal(posted[1].body.description, 'companion closed without merge');
  assert.match(logs.join('\n'), /failed open companion/);
  assert.equal(fake.reruns().length, 1);
});

test('reconcile invalidates the visited pair after failing a switched companion', async () => {
  const otherBackendSha = '9'.repeat(40);
  const fake = new FakeGitHub({
    ...openPulls([12], [34]),
    'GET /repos/DFXswiss/app/pulls/12': appPull(12, { state: 'closed', merged: false }),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: content(companion(BACKEND_REPO, 35)),
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(34),
    'GET /repos/DFXswiss/backend/pulls/34/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: content(companion(APP_REPO, 12)),
    'GET /repos/DFXswiss/backend/pulls/35': backendPull(35, { sha: otherBackendSha }),
    'GET /repos/DFXswiss/backend/pulls/35/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${otherBackendSha}`]: content(companion(APP_REPO, 12)),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(otherBackendSha, [status({ description: `pair app#12@${APP_SHA} backend#35@${otherBackendSha} run 78` })]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: otherBackendSha, runId: 30, jobId: 301, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    [`POST /repos/DFXswiss/backend/statuses/${otherBackendSha}`]: { id: 3 },
  });
  const { deps: injected, logs } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  const posted = fake.statusPosts();
  assert.deepEqual(
    posted.map((post) => `${post.key} ${post.body.state}`),
    [
      `POST /repos/DFXswiss/backend/statuses/${otherBackendSha} pending`,
      `POST /repos/DFXswiss/backend/statuses/${otherBackendSha} failure`,
      `POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA} pending`,
      `POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA} failure`,
    ],
  );
  assert.equal(posted[1].body.description, 'companion closed without merge');
  assert.match(posted[3].body.description, /companion closed without merge/);
  assert.deepEqual(fake.reruns().map((call) => call.key), [
    'POST /repos/DFXswiss/backend/actions/jobs/301/rerun',
    'POST /repos/DFXswiss/backend/actions/jobs/201/rerun',
  ]);
  assert.match(logs.join('\n'), /failed companion backend#35 belongs to another pair/);
});

test('reconcile invalidates a stale success when a head moved and never starts a shared run', async () => {
  const movedBackendSha = 'e'.repeat(40);
  const movedStatus = status({
    description: `pair app#12@${APP_SHA} backend#34@${movedBackendSha} run 77`,
  });
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [movedStatus]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 2);
  assert.equal(posted[0].body.state, 'pending');
  assert.equal(posted[0].body.description, 'pair re-evaluation pending');
  assert.equal(fake.reruns().length, 2);

  const unparseable = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ description: 'pair re-evaluation pending' })]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: unparseableDeps } = deps(unparseable, { now: () => Date.parse('2026-01-01T00:10:00Z') });
  assert.equal(await main(['reconcile'], { ...unparseableDeps, env: reconcileEnv() }), 0);
  assert.equal(unparseable.statusPosts().length, 2);
  assert.equal(unparseable.reruns().length, 2);
});

test('reconcile posts the dispatch failure for an invalid mutual pair without a closed companion', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: content(companion(APP_REPO, 13)),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
  });
  const { deps: injected } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 2);
  assert.equal(posted[0].key, `POST /repos/DFXswiss/app/statuses/${APP_SHA}`);
  assert.equal(posted[0].body.state, 'pending');
  assert.equal(posted[1].key, `POST /repos/DFXswiss/app/statuses/${APP_SHA}`);
  assert.equal(posted[1].body.state, 'failure');
  assert.match(posted[1].body.description, /do not point/);
  // Without mutual companions only the start side is attestable, so the
  // dispatch path permits status writes and local reruns on the App head only.
  assert.equal(fake.statusPosts().some((post) => post.key.includes('/backend/statuses/')), false);
  assert.equal(fake.reruns().length, 1);
  assert.equal(fake.reruns()[0].key, `POST /repos/DFXswiss/app/actions/jobs/101/rerun`);
});

test('reconcile treats a malformed pending marker as stale instead of running', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ state: 'pending', description: null })]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected } = deps(fake, { now: () => Date.parse('2026-01-03T00:00:00Z') });
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 2);
  assert.equal(posted.every((post) => post.body.state === 'failure'), true);
  assert.equal(posted.every((post) => post.body.description === 'pair evaluation did not finish'), true);
  assert.equal(fake.reruns().length, 2);
});

test('reconcile skips an app pull request without an active companion', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12]),
    'GET /repos/DFXswiss/app/pulls/12': appPull(12),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'README.md', status: 'modified' }],
    ...appStatuses(APP_SHA, []),
  });
  const { deps: injected } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  assert.equal(fake.statusPosts().length, 0);
  assert.equal(fake.reruns().length, 0);

  const closed = new FakeGitHub({
    ...openPulls([appPull(12, { state: 'closed' })]),
    'GET /repos/DFXswiss/app/pulls/12': appPull(12, { state: 'closed' }),
  });
  const { deps: closedDeps } = deps(closed);
  assert.equal(await main(['reconcile'], { ...closedDeps, env: reconcileEnv() }), 0);
  assert.equal(closed.statusPosts().length, 0);
});

test('reconcile fails an App success when the companion is no longer active', async () => {
  const inactive = new FakeGitHub({
    ...openPulls([12]),
    'GET /repos/DFXswiss/app/pulls/12': appPull(12),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'removed' }],
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
  });
  const { deps: inactiveDeps, logs } = deps(inactive);
  assert.equal(await main(['reconcile'], { ...inactiveDeps, env: reconcileEnv() }), 0);
  assert.deepEqual(
    inactive.statusPosts().map((post) => `${post.key} ${post.body.state} ${post.body.description}`),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA} failure e2e-companion.json is not active in this pull request`],
  );
  assert.deepEqual(
    inactive.reruns().map((call) => call.key),
    ['POST /repos/DFXswiss/app/actions/jobs/101/rerun'],
  );
  assert.match(logs.join('\n'), /failed inactive companion status/);

  const pending = new FakeGitHub({
    ...openPulls([12]),
    'GET /repos/DFXswiss/app/pulls/12': appPull(12),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'unchanged' }],
    ...appStatuses(APP_SHA, [status({ state: 'pending', description: pairDescription() })]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
  });
  const { deps: pendingDeps } = deps(pending);
  assert.equal(await main(['reconcile'], { ...pendingDeps, env: reconcileEnv() }), 0);
  assert.equal(pending.statusPosts().length, 1);
  assert.equal(pending.statusPosts()[0].body.state, 'failure');
  assert.equal(pending.reruns().length, 1);

  for (const state of ['failure', 'error']) {
    const terminal = new FakeGitHub({
      ...openPulls([12]),
      'GET /repos/DFXswiss/app/pulls/12': appPull(12),
      'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'removed' }],
      ...appStatuses(APP_SHA, [status({ state, description: pairDescription() })]),
    });
    const { deps: terminalDeps } = deps(terminal);
    assert.equal(await main(['reconcile'], { ...terminalDeps, env: reconcileEnv() }), 0, state);
    assert.equal(terminal.statusPosts().length, 0, state);
    assert.equal(terminal.reruns().length, 0, state);
  }

  const noStatus = new FakeGitHub({
    ...openPulls([12]),
    'GET /repos/DFXswiss/app/pulls/12': appPull(12),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [],
    ...appStatuses(APP_SHA, []),
  });
  const { deps: noStatusDeps } = deps(noStatus);
  assert.equal(await main(['reconcile'], { ...noStatusDeps, env: reconcileEnv() }), 0);
  assert.equal(noStatus.statusPosts().length, 0);
  assert.equal(noStatus.reruns().length, 0);
});

test('resolve and push invalidation fail an App success when the companion is inactive', async () => {
  const missingSlug = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(12),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [],
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
  });
  const { deps: missingSlugDeps, errors: missingSlugErrors } = deps(missingSlug, { env: { E2E_PAIR_APP_SLUG: '' } });
  assert.equal(
    await main(['resolve'], {
      ...missingSlugDeps,
      env: { ...missingSlugDeps.env, E2E_PAIR_APP_SLUG: '', ...resolveEnv(), START_REPO: APP_REPO, START_PR: '12' },
    }),
    1,
  );
  assert.match(missingSlugErrors.at(-1), /pairing app slug unavailable/);

  for (const [name, command, extraEnv] of [
    ['resolve', 'resolve', { EVENT_NAME: 'workflow_dispatch' }],
    ['push invalidation', 'invalidate', { EVENT_NAME: 'pull_request_target', ACTION: 'synchronize' }],
  ]) {
    const fake = new FakeGitHub({
      'GET /repos/DFXswiss/app/pulls/12': appPull(12),
      'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'removed' }],
      ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
      ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
      [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    });
    const { deps: injected, writes } = deps(fake);
    assert.equal(
      await main([command], {
        ...injected,
        env: { ...injected.env, ...resolveEnv(), START_REPO: APP_REPO, START_PR: '12', ...extraEnv },
      }),
      0,
      name,
    );
    if (command === 'resolve') {
      assert.equal(writes[0][0].paired, 'false', name);
    }
    assert.deepEqual(
      fake.statusPosts().map((post) => `${post.body.state} ${post.body.description}`),
      ['failure e2e-companion.json is not active in this pull request'],
      name,
    );
    assert.deepEqual(
      fake.reruns().map((call) => call.key),
      ['POST /repos/DFXswiss/app/actions/jobs/101/rerun'],
      name,
    );

    const noStatus = new FakeGitHub({
      'GET /repos/DFXswiss/app/pulls/12': appPull(12),
      'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [],
      ...appStatuses(APP_SHA, []),
    });
    const { deps: noStatusDeps } = deps(noStatus);
    assert.equal(
      await main([command], {
        ...noStatusDeps,
        env: { ...noStatusDeps.env, ...resolveEnv(), START_REPO: APP_REPO, START_PR: '12', ...extraEnv },
      }),
      0,
      `${name} without status`,
    );
    assert.equal(noStatus.statusPosts().length, 0, name);
    assert.equal(noStatus.reruns().length, 0, name);
  }

  const invalidHead = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(12, { sha: 'bad' }),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [],
  });
  const { deps: invalidHeadDeps } = deps(invalidHead);
  assert.equal(
    await main(['resolve'], {
      ...invalidHeadDeps,
      env: { ...invalidHeadDeps.env, ...resolveEnv(), EVENT_NAME: 'workflow_dispatch', START_REPO: APP_REPO, START_PR: '12' },
    }),
    0,
  );
  assert.equal(invalidHead.statusPosts().length, 0);

  const noTarget = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(12),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [],
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
  });
  const { deps: noTargetDeps, errors: noTargetErrors } = deps(noTarget);
  assert.equal(
    await main(['resolve'], {
      ...noTargetDeps,
      env: {
        ...noTargetDeps.env,
        ...resolveEnv(),
        EVENT_NAME: 'workflow_dispatch',
        START_REPO: APP_REPO,
        START_PR: '12',
        RUN_URL: '',
        GITHUB_SERVER_URL: '',
        GITHUB_RUN_ID: '',
      },
    }),
    1,
  );
  assert.match(noTargetErrors.at(-1), /status target URL unavailable/);

  const backendStart = new FakeGitHub({
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(34),
    'GET /repos/DFXswiss/backend/pulls/34/files?per_page=100': [],
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    ...localRunRoutes({
      repo: BACKEND_REPO,
      sha: BACKEND_SHA,
      runId: 20,
      jobId: 201,
      path: '.github/workflows/api-pr.yaml',
    }),
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 1 },
  });
  const { deps: backendStartDeps } = deps(backendStart);
  assert.equal(
    await main(['resolve'], {
      ...backendStartDeps,
      env: { ...backendStartDeps.env, ...resolveEnv(), EVENT_NAME: 'workflow_dispatch', START_REPO: BACKEND_REPO, START_PR: '34' },
    }),
    0,
  );
  assert.equal(backendStart.statusPosts().length, 1);
  assert.equal(backendStart.reruns().length, 1);
});

test('resolve fails a matching App status on an open inactive companion', async () => {
  const fake = new FakeGitHub({
    ...validPairRoutes({
      backendFiles: [{ filename: 'e2e-companion.json', status: 'unchanged' }],
    }),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
  });
  const { deps: injected, writes } = deps(fake);
  assert.equal(
    await main(['resolve'], {
      ...injected,
      env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'workflow_dispatch' },
    }),
    0,
  );
  assert.equal(writes[0][0].paired, 'true');
  assert.equal(writes[0][0].valid, 'false');
  assert.deepEqual(
    fake.statusPosts().map((post) => `${post.key} ${post.body.state} ${post.body.description}`),
    [
      `POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA} failure e2e-companion.json is not active in this pull request`,
      `POST /repos/DFXswiss/app/statuses/${APP_SHA} failure e2e-companion.json is not active for DFXswiss/backend#34`,
    ],
  );
  assert.deepEqual(
    fake.reruns().map((call) => call.key),
    [
      'POST /repos/DFXswiss/backend/actions/jobs/201/rerun',
      'POST /repos/DFXswiss/app/actions/jobs/101/rerun',
    ],
  );
});

test('resolve leaves an unrelated, unparseable or missing App status on an open inactive companion untouched', async () => {
  const cases = [
    ['another pair', status({ description: `pair app#13@${APP_SHA} backend#34@${BACKEND_SHA} run 78` })],
    ['another backend', status({ description: `pair app#12@${APP_SHA} backend#35@${BACKEND_SHA} run 78` })],
    ['unparseable', status({ description: 'pair re-evaluation pending' })],
    ['non-object', 'not a status'],
    ['no status', null],
  ];
  for (const [name, companionStatus] of cases) {
    const fake = new FakeGitHub({
      ...validPairRoutes({
        backendFiles: [{ filename: 'e2e-companion.json', status: 'unchanged' }],
      }),
      ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
      ...backendStatuses(BACKEND_SHA, companionStatus === null ? [] : [companionStatus]),
      [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
      [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
      ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
      ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    });
    const { deps: injected } = deps(fake);
    assert.equal(
      await main(['resolve'], {
        ...injected,
        env: { ...injected.env, ...resolveEnv(), EVENT_NAME: 'workflow_dispatch' },
      }),
      0,
      name,
    );
    assert.deepEqual(
      fake.statusPosts().map((post) => `${post.body.state} ${post.body.description}`),
      ['failure e2e-companion.json is not active for DFXswiss/backend#34'],
      name,
    );
    assert.deepEqual(
      fake.reruns().map((call) => call.key),
      ['POST /repos/DFXswiss/app/actions/jobs/101/rerun'],
      name,
    );
  }

  const invalidHead = new FakeGitHub({
    ...validPairRoutes({
      backend: backendPull(34, { sha: 'bad' }),
      backendFiles: [{ filename: 'e2e-companion.json', status: 'unchanged' }],
    }),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
  });
  const { deps: invalidHeadDeps } = deps(invalidHead);
  assert.equal(
    await main(['resolve'], {
      ...invalidHeadDeps,
      env: { ...invalidHeadDeps.env, ...resolveEnv(), EVENT_NAME: 'workflow_dispatch' },
    }),
    0,
  );
  assert.deepEqual(
    invalidHead.statusPosts().map((post) => `${post.body.state} ${post.body.description}`),
    ['failure e2e-companion.json is not active for DFXswiss/backend#34'],
  );
  assert.deepEqual(
    invalidHead.reruns().map((call) => call.key),
    ['POST /repos/DFXswiss/app/actions/jobs/101/rerun'],
  );

  const missingSlug = new FakeGitHub({
    ...validPairRoutes({
      backendFiles: [{ filename: 'e2e-companion.json', status: 'unchanged' }],
    }),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
  });
  const { deps: missingSlugDeps, errors } = deps(missingSlug, { env: { E2E_PAIR_APP_SLUG: '' } });
  assert.equal(
    await main(['resolve'], {
      ...missingSlugDeps,
      env: { ...missingSlugDeps.env, E2E_PAIR_APP_SLUG: '', ...resolveEnv(), EVENT_NAME: 'workflow_dispatch' },
    }),
    1,
  );
  assert.match(errors.at(-1), /pairing app slug unavailable/);
  assert.equal(missingSlug.statusPosts().length, 0);

  const backendStart = new FakeGitHub({
    ...validPairRoutes({
      appFiles: [{ filename: 'e2e-companion.json', status: 'unchanged' }],
    }),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
  });
  const { deps: backendStartDeps } = deps(backendStart);
  assert.equal(
    await main(['resolve'], {
      ...backendStartDeps,
      env: {
        ...backendStartDeps.env,
        ...resolveEnv(),
        EVENT_NAME: 'workflow_dispatch',
        START_REPO: BACKEND_REPO,
        START_PR: '34',
      },
    }),
    0,
  );
  assert.deepEqual(
    backendStart.statusPosts().map((post) => `${post.key} ${post.body.state} ${post.body.description}`),
    [
      `POST /repos/DFXswiss/app/statuses/${APP_SHA} failure e2e-companion.json is not active in this pull request`,
      `POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA} failure e2e-companion.json is not active for DFXswiss/app#12`,
    ],
  );
  assert.deepEqual(
    backendStart.reruns().map((call) => call.key),
    [
      'POST /repos/DFXswiss/app/actions/jobs/101/rerun',
      'POST /repos/DFXswiss/backend/actions/jobs/201/rerun',
    ],
  );
});

test('invalidation fails a matching App status on an open inactive companion', async () => {
  const fake = new FakeGitHub({
    ...validPairRoutes({
      backendFiles: [{ filename: 'e2e-companion.json', status: 'unchanged' }],
    }),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
  });
  const { deps: injected } = deps(fake);
  assert.equal(
    await main(['invalidate'], {
      ...injected,
      env: {
        ...injected.env,
        START_REPO: APP_REPO,
        START_PR: '12',
        EVENT_NAME: 'pull_request_target',
        EVENT_ACTION: 'synchronize',
      },
    }),
    0,
  );
  assert.deepEqual(
    fake.statusPosts().map((post) => `${post.key} ${post.body.state} ${post.body.description}`),
    [
      `POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA} failure e2e-companion.json is not active in this pull request`,
      `POST /repos/DFXswiss/app/statuses/${APP_SHA} pending pair re-evaluation pending`,
    ],
  );
  assert.deepEqual(
    fake.reruns().map((call) => call.key),
    [
      'POST /repos/DFXswiss/backend/actions/jobs/201/rerun',
      'POST /repos/DFXswiss/app/actions/jobs/101/rerun',
    ],
  );
});

test('reconcile skips a pull request whose newest status is terminal', async () => {
  for (const state of ['failure', 'error']) {
    const fake = new FakeGitHub({
      ...openPulls([12]),
      ...validPairRoutes(),
      ...appStatuses(APP_SHA, [status({ state, description: pairDescription() })]),
    });
    const { deps: injected } = deps(fake);
    assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0, state);
    assert.equal(fake.statusPosts().length, 0, state);
    assert.equal(fake.calls.filter((call) => call.key.includes('/contents/')).length, 0, state);
  }
});

test('reconcile logs an error for one pull request and continues with the next', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12, appPull(13, { sha: OTHER_APP_SHA })]),
    'GET /repos/DFXswiss/app/pulls/12': appPull(12),
    'GET /repos/DFXswiss/app/pulls/13': appPull(13, { sha: OTHER_APP_SHA }),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': { status: 500 },
    'GET /repos/DFXswiss/app/pulls/13/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${OTHER_APP_SHA}`]: content(companion(BACKEND_REPO, 34, 13)),
    [`GET /repos/DFXswiss/app/commits/${OTHER_APP_SHA}/statuses?per_page=100`]: [
      status({ description: `pair app#13@${OTHER_APP_SHA} backend#34@${BACKEND_SHA} run 78` }),
    ],
    [`GET /repos/DFXswiss/backend/commits/${BACKEND_SHA}/statuses?per_page=100`]: [
      status({ description: `pair app#13@${OTHER_APP_SHA} backend#34@${BACKEND_SHA} run 78` }),
    ],
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(34),
    'GET /repos/DFXswiss/backend/pulls/34/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: content(companion(APP_REPO, 13)),
  });
  const { deps: injected, errors, logs } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 1);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /::error::reconcile app#12:/);
  assert.match(logs.join('\n'), /reconciled 2 open pull requests across both repositories; 1 failed/);
  assert.ok(fake.calls.some((call) => call.key.includes('/repos/DFXswiss/app/pulls/13/files')), 'the next pull request ran');
});

test('reconcile handles a running marker, a missing status and an invalid app head', async () => {
  const noStatus = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, []),
  });
  const { deps: noStatusDeps } = deps(noStatus);
  assert.equal(await main(['reconcile'], { ...noStatusDeps, env: reconcileEnv() }), 0);
  assert.equal(noStatus.statusPosts().length, 0);

  const running = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ state: 'pending', description: runningDescription() })]),
    'GET /repos/DFXswiss/app/actions/runs/77': run('in_progress'),
  });
  const { deps: runningDeps } = deps(running);
  assert.equal(await main(['reconcile'], { ...runningDeps, env: reconcileEnv() }), 0);
  assert.equal(running.statusPosts().length, 0);
  assert.equal(running.reruns().length, 0);

  const malformedPending = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ state: 'pending', description: 'pair re-evaluation pending' })]),
  });
  const { deps: malformedPendingDeps } = deps(malformedPending, { now: () => Date.parse('2026-01-01T00:10:00Z') });
  assert.equal(await main(['reconcile'], { ...malformedPendingDeps, env: reconcileEnv() }), 0);
  assert.equal(malformedPending.statusPosts().length, 0);

  const invalidHead = new FakeGitHub({
    ...openPulls([appPull(12, { sha: 'bad' })]),
    'GET /repos/DFXswiss/app/pulls/12': appPull(12, { sha: 'bad' }),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [{ filename: 'e2e-companion.json', status: 'modified' }],
  });
  const { deps: invalidHeadDeps, errors } = deps(invalidHead);
  assert.equal(await main(['reconcile'], { ...invalidHeadDeps, env: reconcileEnv() }), 1);
  assert.match(errors[0], /head is invalid/);
});

test('reconcile fails a running marker whose shared run already ended and reruns local jobs', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ state: 'pending', description: runningDescription() })]),
    ...backendStatuses(BACKEND_SHA, []),
    'GET /repos/DFXswiss/app/actions/runs/77': run('completed'),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, logs } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 2);
  assert.equal(posted[0].body.state, 'failure');
  assert.equal(posted[0].body.description, 'paired run ended without a result');
  assert.equal(posted[1].body.state, 'failure');
  assert.equal(posted[1].body.description, 'paired run ended without a result');
  assert.equal(fake.reruns().length, 2);
  assert.match(logs.join('\n'), /paired run ended without a result, reran local jobs/);
});

test('reconcile treats a review-gate rejection as an invalid pair', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, []),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, logs } = deps(fake, {
    reviewGate: async ({ repo }) => ({ ok: repo !== BACKEND_REPO, reasons: ['second review comment missing'] }),
  });
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 4);
  assert.equal(posted[0].body.state, 'pending');
  assert.equal(posted[1].body.state, 'pending');
  assert.equal(posted[2].body.state, 'pending');
  assert.match(posted[2].body.description, /review gate not satisfied/);
  assert.equal(posted[3].body.state, 'pending');
  assert.match(posted[3].body.description, /review gate not satisfied/);
  assert.equal(fake.reruns().length, 2);
  assert.match(logs.join('\n'), /reconcile app#12: invalidated/);
});

test('reconcile requires a slug and rejects non-object list entries', async () => {
  const fake = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls?state=open&per_page=100': [null],
    'GET /repos/DFXswiss/backend/pulls?state=open&per_page=100': [],
  });
  const { deps: injected, errors } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv({ E2E_PAIR_APP_SLUG: '' }) }), 1);
  assert.match(errors[0], /pairing app slug unavailable/);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 1);
  assert.match(errors.at(-1), /pull request number/);

  const missing = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls?state=open&per_page=100': [appPull(12)],
    'GET /repos/DFXswiss/backend/pulls?state=open&per_page=100': [],
  });
  const { deps: missingDeps } = deps(missing);
  assert.equal(await main(['reconcile'], { ...missingDeps, env: reconcileEnv() }), 0);
  assert.equal(missing.statusPosts().length, 0);
});

test('invalidate fails the open companion of a merged start on another base', async () => {
  const mergedApp = appPull(12, { state: 'closed', merged: true, base: 'release' });
  const fake = new FakeGitHub({
    ...validPairRoutes({ app: mergedApp }),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${MERGE_SHA}`]: content(companion(BACKEND_REPO, 34)),
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: content(companion(APP_REPO, 12)),
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 1 },
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
  });
  const { deps: injected, logs } = deps(fake);
  assert.equal(
    await main(['invalidate'], {
      ...injected,
      env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', CLOSED: 'true', MERGED: 'true', RUN_URL },
    }),
    0,
  );
  const posted = fake.statusPosts();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].body.state, 'failure');
  assert.equal(posted[0].body.description, 'companion closed without merge');
  assert.equal(fake.reruns().length, 1);
  assert.match(logs.join('\n'), /failed open companion/);
});

test('invalidate skips a merged start into develop only', async () => {
  const mergedApp = appPull(12, { state: 'closed', merged: true, base: 'develop' });
  const fake = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': mergedApp,
  });
  const { deps: injected, logs } = deps(fake);
  assert.equal(
    await main(['invalidate'], {
      ...injected,
      env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', CLOSED: 'true', MERGED: 'true' },
    }),
    0,
  );
  assert.equal(fake.statusPosts().length, 0);
  assert.match(logs[0], /no invalidation/);
});

test('invalidate fails the open companion of a merged start into main', async () => {
  const mergedApp = appPull(12, { state: 'closed', merged: true, base: 'main' });
  const fake = new FakeGitHub({
    ...validPairRoutes({ app: mergedApp }),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${MERGE_SHA}`]: content(companion(BACKEND_REPO, 34)),
    [`GET /repos/DFXswiss/backend/contents/e2e-companion.json?ref=${BACKEND_SHA}`]: content(companion(APP_REPO, 12)),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 1 },
  });
  const { deps: injected, logs } = deps(fake);
  assert.equal(
    await main(['invalidate'], {
      ...injected,
      env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', CLOSED: 'true', MERGED: 'true', RUN_URL },
    }),
    0,
  );
  const posted = fake.statusPosts();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].key, `POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`);
  assert.equal(posted[0].body.state, 'failure');
  assert.equal(fake.reruns().length, 1);
  assert.match(logs.join('\n'), /failed open companion/);
});

test('reconcile discovers an open backend pair on any base and ignores a closed start', async () => {
  const backend = backendPull(34, { base: 'release' });
  const fake = new FakeGitHub({
    ...openPulls([], [34]),
    ...validPairRoutes({ backend }),
    'GET /repos/DFXswiss/backend/pulls/34': backend,
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, logs } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  assert.ok(fake.calls.some((call) => call.key === 'GET /repos/DFXswiss/backend/pulls?state=open&per_page=100'));
  assert.equal(fake.statusPosts().filter((post) => post.body.state === 'pending').length, 2);
  assert.equal(fake.reruns().length, 2);
  assert.match(logs.join('\n'), /reconcile backend#34: invalidated/);
});

test('reconcile handles a pair from both sides only once in one sweep', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12], [34]),
    ...validPairRoutes({ backend: backendPull(34, { base: 'release' }) }),
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(34, { base: 'release' }),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, logs } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  assert.equal(fake.statusPosts().filter((post) => post.body.state === 'pending').length, 2);
  assert.equal(fake.reruns().length, 2);
  assert.match(logs.join('\n'), /pair already handled in this sweep/);
});

test('reconcile invalidates a valid pair when the companion status diverges', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [status({ state: 'failure', description: pairDescription() })]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, logs } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  const pending = fake.statusPosts().filter((post) => post.body.description === 'pair re-evaluation pending');
  assert.equal(pending.length, 2);
  assert.equal(fake.reruns().length, 2);
  assert.match(logs.join('\n'), /companion status diverged/);
});

test('reconcile fails a stale non-running pending after 140 minutes and reruns local jobs', async () => {
  const stale = status({
    state: 'pending',
    description: 'pair re-evaluation pending',
    createdAt: '2026-01-01T00:00:00Z',
  });
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [stale]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, logs } = deps(fake, { now: () => Date.parse('2026-01-01T03:00:00Z') });
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 2);
  assert.equal(posted.every((post) => post.body.state === 'failure'), true);
  assert.equal(posted.every((post) => post.body.description === 'pair evaluation did not finish'), true);
  assert.equal(fake.reruns().length, 2);
  assert.match(logs.join('\n'), /pending evaluation was stale/);
});

test('reconcile fails a stale non-running companion pending after visiting the successful head', async () => {
  const staleCompanion = status({
    state: 'pending',
    description: 'pair re-evaluation pending',
    createdAt: '2026-01-01T00:00:00Z',
  });
  const fake = new FakeGitHub({
    ...openPulls([12], [34]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [staleCompanion]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, logs } = deps(fake, { now: () => Date.parse('2026-01-01T03:00:00Z') });
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 2);
  assert.equal(posted.every((post) => post.body.state === 'failure'), true);
  assert.equal(posted.every((post) => post.body.description === 'pair evaluation did not finish'), true);
  assert.deepEqual(
    fake.reruns().map((call) => call.key),
    [
      'POST /repos/DFXswiss/app/actions/jobs/101/rerun',
      'POST /repos/DFXswiss/backend/actions/jobs/201/rerun',
    ],
  );
  assert.match(logs.join('\n'), /reconcile app#12: pending evaluation was stale/);
  assert.match(logs.join('\n'), /pair already handled in this sweep/);
});

test('reconcile keeps generic divergence for a young companion pending', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [status({ state: 'pending', description: 'pair re-evaluation pending' })]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, logs } = deps(fake, { now: () => Date.parse('2026-01-01T00:10:00Z') });
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  const pending = fake.statusPosts().filter((post) => post.body.description === 'pair re-evaluation pending');
  assert.equal(pending.length, 2);
  assert.match(logs.join('\n'), /companion status diverged/);
});

test('reconcile leaves an active companion running marker untouched', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [status({ state: 'pending', description: runningDescription(88) })]),
    'GET /repos/DFXswiss/app/actions/runs/88': run('in_progress'),
  });
  const { deps: injected, logs } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  assert.equal(fake.statusPosts().length, 0);
  assert.equal(fake.reruns().length, 0);
  assert.match(logs.join('\n'), /companion paired run is still active/);
});

test('reconcile fails an ended companion running marker and reruns local jobs', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [status({ state: 'pending', description: runningDescription(88) })]),
    'GET /repos/DFXswiss/app/actions/runs/88': run('completed'),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, logs } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  const posted = fake.statusPosts();
  assert.equal(posted.length, 2);
  assert.equal(posted.every((post) => post.body.state === 'failure'), true);
  assert.equal(posted.every((post) => post.body.description === 'paired run ended without a result'), true);
  assert.deepEqual(
    fake.reruns().map((call) => call.key),
    [
      'POST /repos/DFXswiss/app/actions/jobs/101/rerun',
      'POST /repos/DFXswiss/backend/actions/jobs/201/rerun',
    ],
  );
  assert.match(logs.join('\n'), /companion paired run ended without a result/);
});

test('reconcile leaves a young pending and an unsatisfied review-gate pending alone', async () => {
  const young = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ state: 'pending', description: 'pair re-evaluation pending' })]),
  });
  const { deps: youngDeps } = deps(young, { now: () => Date.parse('2026-01-01T01:00:00Z') });
  assert.equal(await main(['reconcile'], { ...youngDeps, env: reconcileEnv() }), 0);
  assert.equal(young.statusPosts().length, 0);
  assert.equal(young.calls.filter((call) => call.key.includes('/contents/')).length, 0);

  const staleReview = status({
    state: 'pending',
    description: 'review gate not satisfied: backend#34: missing review',
    createdAt: '2026-01-01T00:00:00Z',
  });
  const review = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [staleReview]),
    ...backendStatuses(BACKEND_SHA, [staleReview]),
  });
  let gateCalls = 0;
  const { deps: reviewDeps, logs } = deps(review, {
    now: () => Date.parse('2026-01-01T03:00:00Z'),
    reviewGate: async () => {
      gateCalls += 1;
      return { ok: false, reasons: ['missing review'] };
    },
  });
  assert.equal(await main(['reconcile'], { ...reviewDeps, env: reconcileEnv() }), 0);
  assert.equal(gateCalls, 2);
  assert.equal(review.statusPosts().length, 0);
  assert.match(logs.join('\n'), /review gate is still not satisfied/);

  const otherStale = status({
    state: 'pending',
    description: 'pair re-evaluation pending',
    createdAt: '2026-01-01T00:00:00Z',
  });
  const staleOtherPending = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [otherStale]),
    ...backendStatuses(BACKEND_SHA, [otherStale]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: staleOtherDeps, logs: staleOtherLogs } = deps(staleOtherPending, {
    now: () => Date.parse('2026-01-01T03:00:00Z'),
    reviewGate: async () => {
      throw new Error('gate failed');
    },
  });
  assert.equal(await main(['reconcile'], { ...staleOtherDeps, env: reconcileEnv() }), 0);
  assert.equal(staleOtherPending.statusPosts().filter((post) => post.body.state === 'failure').length, 2);
  assert.equal(staleOtherPending.reruns().length, 2);
  assert.match(staleOtherLogs.join('\n'), /invalidated/);
});

test('reconcile invalidates a stale review-gate pending on the companion when the visited head succeeded', async () => {
  const staleReview = status({
    state: 'pending',
    description: 'review gate not satisfied: DFXswiss/backend#34: missing review',
    createdAt: '2026-01-01T00:00:00Z',
  });
  for (const name of ['app first', 'backend first']) {
    const fake = new FakeGitHub({
      ...openPulls([12], [34]),
      ...validPairRoutes(),
      ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
      ...backendStatuses(BACKEND_SHA, [staleReview]),
      ...localRunRoutes({
        repo: APP_REPO,
        sha: APP_SHA,
        runId: 10,
        jobId: 101,
        path: '.github/workflows/pr.yml',
      }),
      ...localRunRoutes({
        repo: BACKEND_REPO,
        sha: BACKEND_SHA,
        runId: 20,
        jobId: 201,
        path: '.github/workflows/api-pr.yaml',
      }),
      [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
      [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    });
    if (name === 'backend first') {
      fake.routes['GET /repos/DFXswiss/app/pulls?state=open&per_page=100'] = [];
      fake.routes['GET /repos/DFXswiss/app/pulls/12'] = appPull(12);
    }
    const { deps: injected, logs } = deps(fake, {
      now: () => Date.parse('2026-01-01T03:00:00Z'),
      reviewGate: async ({ repo }) => ({ ok: repo !== BACKEND_REPO, reasons: ['missing review'] }),
    });
    assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0, name);
    const posted = fake.statusPosts();
    assert.equal(posted.filter((post) => post.body.description === 'pair re-evaluation pending').length, 2, name);
    assert.equal(new Set(posted.map((post) => post.key)).size, 2, name);
    assert.deepEqual(
      fake.reruns().map((call) => call.key).sort(),
      [
        'POST /repos/DFXswiss/app/actions/jobs/101/rerun',
        'POST /repos/DFXswiss/backend/actions/jobs/201/rerun',
      ],
      name,
    );
    assert.match(logs.join('\n'), /invalidated/, name);
  }
});

test('reconcile leaves both stale review-gate pendings unchanged', async () => {
  const staleReview = status({
    state: 'pending',
    description: 'review gate not satisfied: missing review',
    createdAt: '2026-01-01T00:00:00Z',
  });
  const fake = new FakeGitHub({
    ...openPulls([12], [34]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [staleReview]),
    ...backendStatuses(BACKEND_SHA, [staleReview]),
  });
  const { deps: injected, logs } = deps(fake, {
    now: () => Date.parse('2026-01-01T03:00:00Z'),
    reviewGate: async () => ({ ok: false, reasons: ['missing review'] }),
  });
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  assert.equal(fake.statusPosts().length, 0);
  assert.equal(fake.reruns().length, 0);
  assert.match(logs.join('\n'), /review gate is still not satisfied/);
});

test('reconcile invalidates when another open head has no App status', async () => {
  const staleReview = status({
    state: 'pending',
    description: 'review gate not satisfied: missing review',
    createdAt: '2026-01-01T00:00:00Z',
  });
  const fake = new FakeGitHub({
    ...openPulls([12], [34]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [staleReview]),
    ...backendStatuses(BACKEND_SHA, []),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, logs } = deps(fake, {
    now: () => Date.parse('2026-01-01T03:00:00Z'),
    reviewGate: async ({ repo }) => ({ ok: repo !== BACKEND_REPO, reasons: ['missing review'] }),
  });
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  assert.equal(fake.statusPosts().filter((post) => post.body.description === 'pair re-evaluation pending').length, 2);
  assert.equal(fake.reruns().length, 2);
  assert.match(logs.join('\n'), /invalidated/);
});

test('reconcile leaves a stale review-gate pending when the other side has no open head', async () => {
  const mergedBackend = backendPull(34, { state: 'closed', merged: true });
  const staleReview = status({
    state: 'pending',
    description: 'review gate not satisfied: DFXswiss/app#12: missing review',
    createdAt: '2026-01-01T00:00:00Z',
  });
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes({ backend: mergedBackend }),
    ...appStatuses(APP_SHA, [staleReview]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
  });
  const { deps: injected, logs } = deps(fake, {
    now: () => Date.parse('2026-01-01T03:00:00Z'),
    reviewGate: async () => ({ ok: false, reasons: ['missing review'] }),
  });
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  assert.equal(fake.statusPosts().length, 0);
  assert.equal(fake.reruns().length, 0);
  assert.match(logs.join('\n'), /review gate is still not satisfied/);
});

test('reconcile invalidates a generic stale companion pending when the review gate is not satisfied', async () => {
  const staleCompanion = status({
    state: 'pending',
    description: 'pair re-evaluation pending',
    createdAt: '2026-01-01T00:00:00Z',
  });
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [staleCompanion]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, logs } = deps(fake, {
    now: () => Date.parse('2026-01-01T03:00:00Z'),
    reviewGate: async () => ({ ok: false, reasons: ['missing review'] }),
  });
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  assert.equal(fake.statusPosts().filter((post) => post.body.state === 'pending').length, 4);
  assert.equal(fake.reruns().length, 2);
  assert.match(logs.join('\n'), /invalidated/);
});

test('reconcile invalidates an invalid pair from a stale non-running pending', async () => {
  const stale = status({
    state: 'pending',
    description: 'pair re-evaluation pending',
    createdAt: '2026-01-01T00:00:00Z',
  });
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes({ backend: backendPull(34, { base: 'release' }) }),
    'GET /repos/DFXswiss/backend/pulls/34': backendPull(34, { base: 'release' }),
    ...appStatuses(APP_SHA, [stale]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected, logs } = deps(fake, { now: () => Date.parse('2026-01-01T03:00:00Z') });
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  const posted = fake.statusPosts();
  assert.equal(posted.filter((post) => post.body.state === 'pending').length, 2);
  assert.equal(posted.filter((post) => post.body.state === 'failure').length, 2);
  assert.equal(fake.reruns().length, 2);
  assert.match(logs.join('\n'), /invalidated/);
});

test('reconcile repairs stale pending statuses that are not review-gate markers', async () => {
  for (const description of ['pair re-evaluation pending', null]) {
    const stale = status({
      state: 'pending',
      description,
      createdAt: '2026-01-01T00:00:00Z',
    });
    const fake = new FakeGitHub({
      ...openPulls([12]),
      ...validPairRoutes(),
      ...appStatuses(APP_SHA, [stale]),
      ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
      ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
      ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
      [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
      [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
    });
    const { deps: injected, logs } = deps(fake, {
      now: () => Date.parse('2026-01-01T03:00:00Z'),
      reviewGate: async () => ({ ok: false, reasons: ['missing review'] }),
    });
    assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0, String(description));
    const posted = fake.statusPosts();
    assert.equal(posted.filter((post) => post.body.state === 'pending').length, 4, String(description));
    assert.equal(
      posted.filter(
        (post) =>
          post.body.description ===
          'review gate not satisfied: DFXswiss/app#12: missing review | DFXswiss/backend#34: missing review',
      ).length,
      2,
    );
    assert.equal(fake.reruns().length, 2, String(description));
    assert.match(logs.join('\n'), /invalidated/);
  }
});

test('reconcile ages a pending from updated_at when created_at is absent', async () => {
  const { created_at, ...stale } = status({
    state: 'pending',
    description: 'pair re-evaluation pending',
    updatedAt: '2026-01-01T00:00:00Z',
  });
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [stale]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: injected } = deps(fake, { now: () => Date.parse('2026-01-01T03:00:00Z') });
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  assert.equal(fake.reruns().length, 2);
  assert.equal(fake.statusPosts().length, 2);
  assert.equal(fake.statusPosts()[0].body.description, 'pair evaluation did not finish');
});

test('reconcile treats a missing or older companion status as divergent', async () => {
  const missing = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, []),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: missingDeps } = deps(missing);
  assert.equal(await main(['reconcile'], { ...missingDeps, env: reconcileEnv() }), 0);
  assert.equal(missing.statusPosts().filter((post) => post.body.state === 'pending').length, 2);

  const older = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    ...backendStatuses(BACKEND_SHA, [
      status({ description: `pair app#12@${APP_SHA} backend#34@${'9'.repeat(40)} run 70` }),
    ]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: olderDeps } = deps(older);
  assert.equal(await main(['reconcile'], { ...olderDeps, env: reconcileEnv() }), 0);
  assert.equal(older.statusPosts().filter((post) => post.body.state === 'pending').length, 2);
});

test('reconcile handles a stale undated or malformed pending without a run marker', async () => {
  const undated = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ state: 'pending', description: 'pair re-evaluation pending', createdAt: 'bad' })]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: undatedDeps } = deps(undated, { now: () => Date.parse('2026-01-03T00:00:00Z') });
  assert.equal(await main(['reconcile'], { ...undatedDeps, env: reconcileEnv() }), 0);
  assert.equal(undated.statusPosts().length, 0);
  assert.equal(undated.calls.filter((call) => call.key.includes('/contents/')).length, 0);

  const malformed = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ state: 'pending', description: 'pair running marker without digits' })]),
    ...backendStatuses(BACKEND_SHA, [status({ description: pairDescription() })]),
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    ...localRunRoutes({ repo: BACKEND_REPO, sha: BACKEND_SHA, runId: 20, jobId: 201, path: '.github/workflows/api-pr.yaml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
    [`POST /repos/DFXswiss/backend/statuses/${BACKEND_SHA}`]: { id: 2 },
  });
  const { deps: malformedDeps } = deps(malformed, { now: () => Date.parse('2026-01-03T00:00:00Z') });
  assert.equal(await main(['reconcile'], { ...malformedDeps, env: reconcileEnv() }), 0);
  assert.equal(malformed.statusPosts().length, 2);
  assert.equal(malformed.statusPosts()[0].body.description, 'pair evaluation did not finish');
});

test('reconcile tolerates an invalid pair without a resolvable companion number', async () => {
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [status({ description: pairDescription() })]),
    [`GET /repos/DFXswiss/app/contents/e2e-companion.json?ref=${APP_SHA}`]: { status: 404 },
    ...localRunRoutes({ repo: APP_REPO, sha: APP_SHA, runId: 10, jobId: 101, path: '.github/workflows/pr.yml' }),
    [`POST /repos/DFXswiss/app/statuses/${APP_SHA}`]: { id: 1 },
  });
  const { deps: injected, logs } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  assert.equal(fake.statusPosts().filter((post) => post.body.state === 'failure').length, 1);
  assert.match(logs.join('\n'), /invalidated/);
});

test('reconcile leaves a valid pair alone when the companion is already merged', async () => {
  const backend = backendPull(34, { state: 'closed', merged: true });
  const mergedPair = `pair app#12@${APP_SHA} backend#34@${MERGE_SHA} run 77`;
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes({ backend }),
    ...appStatuses(APP_SHA, [status({ description: mergedPair })]),
  });
  const { deps: injected, logs } = deps(fake);
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  assert.equal(fake.statusPosts().length, 0);
  assert.match(logs.join('\n'), /pair is valid/);
});

test('reconcile leaves a pending without any timestamp alone', async () => {
  const { created_at, ...undated } = status({ state: 'pending', description: 'pair re-evaluation pending' });
  const fake = new FakeGitHub({
    ...openPulls([12]),
    ...validPairRoutes(),
    ...appStatuses(APP_SHA, [undated]),
  });
  const { deps: injected } = deps(fake, { now: () => Date.parse('2026-01-03T00:00:00Z') });
  assert.equal(await main(['reconcile'], { ...injected, env: reconcileEnv() }), 0);
  assert.equal(fake.statusPosts().length, 0);
});

test('invalidate on a merged start tolerates a missing pull response', async () => {
  const fake = new FakeGitHub({});
  const { deps: injected } = deps(fake);
  assert.equal(
    await main(['invalidate'], {
      ...injected,
      env: { ...injected.env, START_REPO: APP_REPO, START_PR: '12', CLOSED: 'true', MERGED: 'true' },
    }),
    0,
  );
  assert.equal(fake.statusPosts().length, 0);

  const noBase = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(12, { state: 'closed', merged: true, base: null }),
    'GET /repos/DFXswiss/app/pulls/12/files?per_page=100': [],
  });
  const { deps: noBaseDeps, logs } = deps(noBase);
  assert.equal(
    await main(['invalidate'], {
      ...noBaseDeps,
      env: { ...noBaseDeps.env, START_REPO: APP_REPO, START_PR: '12', CLOSED: 'true', MERGED: 'true' },
    }),
    0,
  );
  assert.equal(noBase.statusPosts().length, 0);
  assert.doesNotMatch(logs.join('\n'), /no invalidation/);

  const reopened = new FakeGitHub({
    'GET /repos/DFXswiss/app/pulls/12': appPull(12, { state: 'open', merged: true }),
  });
  const { deps: reopenedDeps, logs: reopenedLogs } = deps(reopened);
  assert.equal(
    await main(['invalidate'], {
      ...reopenedDeps,
      env: { ...reopenedDeps.env, START_REPO: APP_REPO, START_PR: '12', CLOSED: 'true', MERGED: 'true' },
    }),
    0,
  );
  assert.equal(reopened.statusPosts().length, 0);
  assert.doesNotMatch(reopenedLogs.join('\n'), /no invalidation/);
});
