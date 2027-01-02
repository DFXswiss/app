// SEC-085: a deploy job that reads a secret runs only on its branch and in its GitHub Actions environment, so a
// run of the workflow on another branch (also one started by hand) can neither read the environment's secrets nor
// deploy. The deploy keeps the implicit success(): it never runs after a failed job.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const read = (file) => fs.readFileSync(new URL(file, root), 'utf8');

const deploys = {
  'dev.yml': { branch: 'develop', environment: 'development' },
  'stg.yml': { branch: 'staging', environment: 'staging' },
  'prd.yml': { branch: 'main', environment: 'production' },
  'handbook-deploy.yaml': { branch: 'develop', environment: 'handbook' },
};

// A job id as GitHub accepts it (letters, digits, `_` and `-`, starting with a letter or `_`), optionally followed
// by a comment.
const JOB_KEY = /^ {2}([A-Za-z_][A-Za-z0-9_-]*):\s*(#.*)?$/;

// Every way a workflow reads secrets: `secrets.X`, `secrets['X']`, `toJSON(secrets)`, `secrets: inherit`, in any
// letter case (expression contexts are case-insensitive). A comment line that mentions secrets does not count, but a
// `#` line holding an expression does: inside a `run: |` block it is a shell comment that GitHub still expands.
export function readsSecret(text) {
  return text.split('\n').some((line) => !(/^\s*#/.test(line) && !line.includes('${{')) && /\bsecrets\b/i.test(line));
}

// The text of each job: from its key at two spaces up to the next job key. Any other line at two spaces or less
// inside `jobs:` is a layout this parser does not know, so it throws instead of adding the line to a job.
export function jobs(workflow) {
  const [head, body] = workflow.split('\njobs:\n');
  if (body === undefined) return { head, jobs: {} };
  const result = {};
  let name;
  for (const line of body.split('\n')) {
    const key = JOB_KEY.exec(line);
    if (key) {
      name = key[1];
      result[name] = `${line}\n`;
    } else if (/^ {0,2}[^\s#]/.test(line)) {
      throw new Error(`unknown workflow layout: ${line}`);
    } else if (name) {
      result[name] += `${line}\n`;
    }
  }
  return { head, jobs: result };
}

test('jobs splits a workflow into its head and its jobs', () => {
  const parsed = jobs('on: push\njobs:\n  build:\n    steps: []\n  deploy:\n    if: x\n');
  assert.equal(parsed.head, 'on: push');
  assert.deepEqual(Object.keys(parsed.jobs), ['build', 'deploy']);
  assert.match(parsed.jobs.deploy, /^ {2}deploy:\n {4}if: x\n/);
  assert.deepEqual(jobs('on: push\n').jobs, {});
});

test('jobs finds job ids with capitals, underscores and a comment after the key', () => {
  const workflow = [
    'on: push',
    'jobs:',
    '  deploy:',
    "    if: github.ref == 'refs/heads/main'",
    '    environment: production',
    '  # a comment between jobs',
    '  deploy_Widget: # the widget',
    '    steps:',
    '      - run: echo ${{ secrets.CLOUDFLARE_API_TOKEN }}',
    '',
  ].join('\n');
  const parsed = jobs(workflow);
  assert.deepEqual(Object.keys(parsed.jobs), ['deploy', 'deploy_Widget']);
  assert.equal(readsSecret(parsed.jobs.deploy), false);
  assert.equal(readsSecret(parsed.jobs.deploy_Widget), true);
});

test('jobs refuses a layout it does not know', () => {
  assert.throws(() => jobs('on: push\njobs:\n  deploy.widget:\n    steps: []\n'), /unknown workflow layout/);
  assert.throws(() => jobs('on: push\njobs:\n  build:\n    steps: []\nenv:\n  A: b\n'), /unknown workflow layout/);
});

test('readsSecret finds every form of reading secrets and ignores comments', () => {
  assert.equal(readsSecret('    run: echo ${{ secrets.TOKEN }}'), true);
  assert.equal(readsSecret("    run: echo ${{ secrets['TOKEN'] }}"), true);
  assert.equal(readsSecret('    env:\n      ALL: ${{ toJSON(secrets) }}'), true);
  assert.equal(readsSecret('    secrets: inherit'), true);
  assert.equal(readsSecret('    run: echo ${{ SECRETS.TOKEN }}'), true);
  assert.equal(readsSecret('    run: echo ${{ Secrets.TOKEN }}'), true);
  assert.equal(readsSecret('      run: |\n        # ${{ secrets.TOKEN }}\n        true'), true);
  assert.equal(readsSecret('    # the deploy secrets live in the environment\n    runs-on: ubuntu-latest'), false);
});

// The jobs of a workflow that wait for others, as `needs: [a, b]` on one line. Without these a red check would leave the
// deploy green, and the smoke test would judge the deployment before.
const NEEDS = {
  'dev.yml': { deploy: '[lint, build]' },
  'stg.yml': { deploy: '[lint, build]', verify: '[deploy]' },
  'prd.yml': { deploy: '[verify, build-app, build-widget]' },
};

for (const [file, want] of Object.entries(NEEDS)) {
  test(`${file}: the deploy waits for every check and build, and a smoke test job for the deploy`, () => {
    const { jobs: all } = jobs(read(`.github/workflows/${file}`));
    const needs = Object.entries(all).flatMap(([name, text]) =>
      [...text.matchAll(/^ {4}needs:(.*)$/gm)].map(([, value]) => [name, value.trim()]),
    );
    assert.deepEqual(Object.fromEntries(needs), want);
    assert.equal(needs.length, Object.keys(want).length, `${file} names the needs of a job once`);
  });
}

// The packages PR CI saves (pr.yml, job types) serve the check alone: what is built and deployed comes from an installation
// of its own. GitHub finds a saved set only with the same key and the same paths, so both are those of pr.yml.
test('only the lint job of a deploy workflow restores the saved packages, with the key and the paths of PR CI', () => {
  // The steps that restore a set; those that save it take its key from them.
  const setsOf = (text) =>
    [...text.matchAll(/^ {10}(path: (?:\|\n(?: {12}.*\n)+|.*\n) {10}key: (?:packages|downloads)-.*)$/gm)].map(
      ([, set]) => set,
    );
  const saved = setsOf(jobs(read('.github/workflows/pr.yml')).jobs.types);
  assert.equal(saved.length, 2, 'the installed and the downloaded packages');
  for (const file of Object.keys(deploys)) {
    for (const [name, text] of Object.entries(jobs(read(`.github/workflows/${file}`)).jobs)) {
      const isLint = name === 'lint';
      assert.equal(text.includes('actions/cache'), isLint, `${file} ${name}`);
      if (!isLint) continue;
      assert.deepEqual(setsOf(text), saved, `${file} ${name}`);
      assert.match(
        text,
        /\n {8}if: steps\.packages\.outputs\.cache-hit != 'true'\n {8}run: npm ci /,
        `${file} ${name}`,
      );
    }
  }
});

for (const [file, { branch, environment }] of Object.entries(deploys)) {
  test(`${file}: every job that reads a secret runs only on ${branch} in the environment ${environment}`, () => {
    const { head, jobs: all } = jobs(read(`.github/workflows/${file}`));
    assert.equal(readsSecret(head), false, `${file} reads no secret outside a job`);
    const secretJobs = Object.entries(all).filter(([, text]) => readsSecret(text));
    assert.ok(secretJobs.length > 0, `${file} has a job that reads a secret`);
    for (const [name, text] of secretJobs) {
      assert.ok(
        text.includes(`\n    if: github.ref == 'refs/heads/${branch}'\n`),
        `${file} ${name} runs only on ${branch}, also on workflow_dispatch`,
      );
      assert.ok(
        text.includes(`\n    environment: ${environment}\n`),
        `${file} ${name} uses the environment ${environment}`,
      );
      assert.doesNotMatch(
        text,
        /always\(\)|failure\(\)|cancelled\(\)/,
        `${file} ${name} never runs after a failed job`,
      );
      const conditions = text.match(/\n {4}if:.*\n/g) ?? [];
      assert.deepEqual(
        conditions,
        [`\n    if: github.ref == 'refs/heads/${branch}'\n`],
        `${file} ${name} has the branch check as its only job condition`,
      );
    }
  });
}
