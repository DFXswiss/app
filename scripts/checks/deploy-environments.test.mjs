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

// The text of one job: from its key at two spaces up to the next job key or the end of the file.
export function jobs(workflow) {
  const [head, body] = workflow.split('\njobs:\n');
  if (body === undefined) return { head, jobs: {} };
  const result = {};
  let name;
  for (const line of body.split('\n')) {
    const key = /^ {2}([a-z][a-z0-9-]*):$/.exec(line);
    if (key) {
      name = key[1];
      result[name] = `${line}\n`;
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

for (const [file, { branch, environment }] of Object.entries(deploys)) {
  test(`${file}: every job that reads a secret runs only on ${branch} in the environment ${environment}`, () => {
    const { head, jobs: all } = jobs(read(`.github/workflows/${file}`));
    assert.doesNotMatch(head, /secrets\./, `${file} reads no secret outside a job`);
    const secretJobs = Object.entries(all).filter(([, text]) => /secrets\./.test(text));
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
