'use strict';

/*
 * The spec files of a partial run of the full-stack E2E (.github/workflows/full-stack-e2e.yml, input `specs`).
 *
 *   node scripts/test-runs/specs.js --root <app checkout> <names>
 *
 * <names> is one argument: file names of e2e-stack/specs/, separated by spaces or commas. Each name must be a bare file
 * name (a letter or digit first, then only letters, digits, '.', '_' and '-', ending in `.spec.ts`; no slash and no
 * '..') or `shared/` followed by such a name (a file of e2e-stack/specs/shared/; no other folder, no deeper path), a
 * regular file (no symlink, no directory) at that place in e2e-stack/specs/ of that checkout, and a spec of the browser
 * project (route-coverage.spec.ts and the *.unit.spec.ts belong to the project coverage-gate, which a partial run does
 * not run). A name given twice is run once.
 *
 * On success it prints the lines the workflow appends to $GITHUB_OUTPUT and ends with 0:
 *
 *   specs=<the names as a JSON array>
 *   files=<the names, separated by single spaces>
 *
 * Otherwise it prints nothing to stdout, names every refused name as an `::error::` line on stderr and ends with 1; a
 * call without exactly `--root <directory> <names>` ends with 2. A refused name is shown as a JSON string, so no text
 * of the input reaches the log unquoted.
 */

const fs = require('node:fs');
const path = require('node:path');

const SPECS = 'e2e-stack/specs';
// A bare name, or shared/ and a bare name; the workflow's step "Run the named spec files" checks the same pattern.
const NAME = /^(shared\/)?[A-Za-z0-9][A-Za-z0-9._-]*\.spec\.ts$/;
// As playwright.config.ts: the project coverage-gate takes route-coverage.spec.ts in any folder and every *.unit.spec.ts.
const NOT_BROWSER = /(^|\/)route-coverage\.spec\.ts$|\.unit\.spec\.ts$/;

const isFile = (file) => fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() === true;

// The names of a text, or the reasons it is refused.
function parseSpecs(text, root) {
  const names = [
    ...new Set(
      String(text)
        .split(/[\s,]+/)
        .filter(Boolean),
    ),
  ];
  if (!names.length)
    return { errors: ['no spec file named: give file names of e2e-stack/specs/, or leave specs empty'] };
  const errors = [];
  for (const name of names) {
    const shown = JSON.stringify(name);
    if (!NAME.test(name) || name.includes('..')) {
      errors.push(
        `${shown} is no spec file name (a bare name of letters, digits, '.', '_' and '-', ending in .spec.ts, or shared/ and such a name)`,
      );
    } else if (NOT_BROWSER.test(name)) {
      errors.push(`${shown} is no spec of the browser project (route coverage and unit specs are not run alone)`);
    } else if (!isFile(path.join(root, SPECS, name))) {
      errors.push(`${shown} is no file in ${SPECS}/ of this app commit`);
    }
  }
  return errors.length ? { errors } : { names };
}

function main(args, { log = console.log, error = console.error } = {}) {
  const [option, root, text] = args;
  if (args.length !== 3 || option !== '--root' || !fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    error('usage: specs.js --root <app checkout> <names>');
    return 2;
  }
  const { names, errors } = parseSpecs(text, root);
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
