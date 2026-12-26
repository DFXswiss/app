/**
 * The feature switches of every app build of the harness: the tests' own set src/config/features/test.json (every
 * switch on), which images/frontend/Dockerfile and images/frontend-widget/Dockerfile select for `frontend`,
 * `frontend-widget`, `frontend-stg` and `frontend-dev` alike. No build of the harness reads the file of an
 * environment (dev.json, stg.json, prd.json, loc.json), so switching a feature there changes no case
 * (CONTRIBUTING.md, "Switching a feature on or off is a one-line change"). A case that depends on a switch reads it
 * here and follows the state it finds.
 *
 * A run on a real environment (dev, stg, prd; playwright.environments.config.ts) tests the build that environment
 * serves, so its cases read that environment's file instead (`switchSet`, through fixtures/environment.ts).
 *
 * The tests image copies the files to /work/app-source/features (images/playwright/Dockerfile), from the same checkout
 * the frontend images build; from a repository checkout the helper reads src/config/features.
 */

import * as fs from 'fs';
import * as path from 'path';

function switchSetFile(name: string): string {
  if (!/^[a-z]+$/.test(name)) throw new Error(`No switch set ${JSON.stringify(name)}`);
  const candidates = [
    path.join('/work/app-source/features', `${name}.json`),
    path.join(__dirname, '../../../src/config/features', `${name}.json`),
    path.join(process.cwd(), 'src/config/features', `${name}.json`),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error(`No switch set ${name} (looked in ${candidates.join(', ')})`);
  return found;
}

/** Every switch of one switch set of src/config/features (`test`, `dev`, `stg`, `prd`). */
export function switchSet(name: string): Readonly<Record<string, boolean>> {
  const file = switchSetFile(name);
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${file} is no object of switches`);
  }
  const switches: Record<string, boolean> = {};
  for (const [name, value] of Object.entries(parsed)) {
    if (typeof value !== 'boolean') throw new Error(`${file} sets ${name} to something other than true or false`);
    switches[name] = value;
  }
  return Object.freeze(switches);
}

/** Every switch of the harness builds, as the test switch set holds it. */
export function testSwitches(): Readonly<Record<string, boolean>> {
  return switchSet('test');
}

/** One switch of the harness builds; a switch the test set does not hold is an error, never a default. */
export function testSwitch(name: string): boolean {
  const value = testSwitches()[name];
  if (value === undefined) throw new Error(`The test switch set holds no switch ${name}`);
  return value;
}
