'use strict';

/*
 * The spec files of a partial run: of the full-stack E2E (.github/workflows/full-stack-e2e.yml, input `specs`) or, with
 * --visual, of the visual regression (.github/workflows/visual.yml, input `specs`).
 *
 *   node scripts/test-runs/specs.js --root <app checkout> <names>
 *   node scripts/test-runs/specs.js --visual --root <app checkout> <names>
 *
 * Both workflows run this file of their own commit (github.workflow_sha) and check the files of <app checkout> with it,
 * so a checkout that holds an older version of this file, or none, can still run single files.
 *
 * <names> is one argument: file names separated by spaces or commas. A name given twice is run once.
 * - Full-stack E2E: each name must be a bare file name (a letter or digit first, then only letters, digits, '.', '_' and
 *   '-', ending in `.spec.ts`; no slash and no '..') or `shared/` followed by such a name (a file of
 *   e2e-stack/specs/shared/; no other folder, no deeper path), a regular file (no symlink, no directory) at that place in
 *   e2e-stack/specs/ of that checkout, and a spec of the browser project (route-coverage.spec.ts and the *.unit.spec.ts
 *   belong to the project coverage-gate, which a partial run does not run).
 * - Visual regression: each name must be such a bare file name, a regular file directly in e2e/ of that checkout, and a
 *   spec of the visual gate (scripts/visual/gate.cjs: the project `chromium` of playwright.config.ts).
 *
 * On success it prints the lines the workflow appends to $GITHUB_OUTPUT and ends with 0:
 *
 *   specs=<the names as a JSON array>
 *   files=<the names, separated by single spaces>
 *
 * Otherwise it prints nothing to stdout, names every refused name as an `::error::` line on stderr and ends with 1; a
 * call without exactly `[--visual] --root <directory> <names>` ends with 2. A refused name is shown as a JSON string, so
 * no text of the input reaches the log unquoted.
 */

const fs = require('node:fs');
const path = require('node:path');

const SPECS = 'e2e-stack/specs';
const VISUAL = 'e2e';
// A bare name, or shared/ and a bare name; the step "Run the named spec files" of full-stack-e2e.yml checks the same
// pattern.
const NAME = /^(shared\/)?[A-Za-z0-9][A-Za-z0-9._-]*\.spec\.ts$/;
// A bare name only; the step "Compare the named screenshots" of visual.yml checks the same pattern.
const BARE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.spec\.ts$/;
// As playwright.config.ts: the project coverage-gate takes route-coverage.spec.ts in any folder and every *.unit.spec.ts.
const NOT_BROWSER = /(^|\/)route-coverage\.spec\.ts$|\.unit\.spec\.ts$/;

const isFile = (file) => fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() === true;

// The gate specs of the checkout, or the reason they cannot be read. The gate rule is that of this file's own commit.
function gateOf(root) {
  const { gateSpecs, liveBackendSpecs } = require('../visual/gate.cjs');
  const dir = path.join(root, VISUAL);
  try {
    return { gate: gateSpecs(dir, liveBackendSpecs(path.join(dir, 'visual/live-backend-specs.json'))) };
  } catch (error) {
    return { reason: `the visual gate of this commit cannot be read: ${JSON.stringify(error.message)}` };
  }
}

const SUITES = {
  e2e: {
    folder: SPECS,
    name: NAME,
    nameText: `a bare name of letters, digits, '.', '_' and '-', ending in .spec.ts, or shared/ and such a name`,
    refusal: (name) =>
      NOT_BROWSER.test(name)
        ? 'is no spec of the browser project (route coverage and unit specs are not run alone)'
        : '',
  },
  visual: {
    folder: VISUAL,
    name: BARE,
    nameText: `a bare name of letters, digits, '.', '_' and '-', ending in .spec.ts`,
    gate: true,
  },
};

// The names of a text, or the reasons it is refused.
function parseSpecs(text, root, suiteName = 'e2e') {
  const suite = SUITES[suiteName];
  const names = [
    ...new Set(
      String(text)
        .split(/[\s,]+/)
        .filter(Boolean),
    ),
  ];
  if (!names.length)
    return { errors: [`no spec file named: give file names of ${suite.folder}/, or leave specs empty`] };
  const errors = [];
  let gate;
  for (const name of names) {
    const shown = JSON.stringify(name);
    if (!suite.name.test(name) || name.includes('..')) {
      errors.push(`${shown} is no spec file name (${suite.nameText})`);
      continue;
    }
    const refusal = suite.refusal?.(name);
    if (refusal) {
      errors.push(`${shown} ${refusal}`);
    } else if (!isFile(path.join(root, suite.folder, name))) {
      errors.push(`${shown} is no file in ${suite.folder}/ of this app commit`);
    } else if (suite.gate) {
      gate ??= gateOf(root);
      if (gate.reason) errors.push(`${shown}: ${gate.reason}`);
      else if (!gate.gate.includes(name)) {
        errors.push(
          `${shown} is no spec of the visual gate (a spec of e2e/ that takes a screenshot, scripts/visual/gate.cjs)`,
        );
      }
    }
  }
  return errors.length ? { errors } : { names };
}

function main(args, { log = console.log, error = console.error } = {}) {
  const suite = args[0] === '--visual' ? 'visual' : 'e2e';
  const [option, root, text] = suite === 'visual' ? args.slice(1) : args;
  const count = suite === 'visual' ? 4 : 3;
  if (args.length !== count || option !== '--root' || !fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    error('usage: specs.js [--visual] --root <app checkout> <names>');
    return 2;
  }
  const { names, errors } = parseSpecs(text, root, suite);
  if (errors) {
    for (const reason of errors) error(`::error::specs: ${reason}`);
    return 1;
  }
  log(`specs=${JSON.stringify(names)}`);
  log(`files=${names.join(' ')}`);
  return 0;
}

module.exports = { main, parseSpecs };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
