'use strict';

/*
 * Runs the light checks of PR CI as one run of the list (`tooling/light checks`): every step of the jobs `lint` and
 * `types` in .github/workflows/pr.yml that runs in every run, read from the workflow itself, so a new check is part of it.
 *
 *   node scripts/test-runs/light-checks.js
 *
 * Left out: a step with a condition (the first step, and the checks of the rows, which
 * need a base branch), a step with an id and the installation of the packages, which the start of a run does.
 * A value GitHub would fill in is empty here, as in a run without a base branch. Every check runs, also after a red one.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { parse } = require('yaml');
const { ROOT } = require('./list');

const INSTALL = 'npm ci --ignore-scripts --no-audit --no-fund';

function lightChecks(root) {
  const { lint, types } = parse(fs.readFileSync(path.join(root, '.github/workflows/pr.yml'), 'utf8')).jobs;
  return [lint, types].flatMap(({ steps }) =>
    steps.filter((step) => step.run && !step.if && !step.id && step.run !== INSTALL),
  );
}

function main({ root = ROOT, log = console.log } = {}) {
  const checks = lightChecks(root);
  const red = checks.filter((step) => {
    log(`## ${step.name}`);
    const env = { ...process.env };
    for (const [name, value] of Object.entries(step.env ?? {})) env[name] = String(value).includes('${{') ? '' : value;
    const cwd = path.join(root, step['working-directory'] ?? '.');
    // The shell GitHub starts a step with.
    return spawnSync('bash', ['-e', '-c', step.run], { cwd, env, stdio: 'inherit' }).status !== 0;
  });
  log(`${checks.length} light checks, ${red.length} red${red.map((step) => `\n- ${step.name}`).join('')}`);
  return checks.length && !red.length ? 0 : 1;
}

module.exports = { lightChecks, main };

if (require.main === module) process.exitCode = main();
