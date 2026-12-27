/**
 * The feature switches of every app build of the harness. The builds take one switch set of src/config/features, the
 * switch set of the run (E2E_SWITCH_SET, scripts/up.sh): `test` (the default), the tests' own set test.json, or `prd`,
 * the file of Production prd.json of the same checkout. images/frontend/Dockerfile, images/frontend-widget/Dockerfile and
 * images/frontend-pages/Dockerfile build every app alike with it, and global.setup.ts stops a run whose images were built
 * with another set. A run with `test`, which every gate asks for, reads the file of no environment, so switching a feature
 * there changes no case (CONTRIBUTING.md, "Switching a feature on or off is a one-line change"). A case that depends on a
 * switch reads it here and follows the state it finds; it copies no value.
 *
 * A run on a real environment (dev, stg, prd; playwright.environments.config.ts) tests the build that environment
 * serves, so its cases read that environment's file instead (`switchSet`, through fixtures/environment.ts).
 *
 * The tests image copies the files to /work/app-source/features (images/playwright/Dockerfile), from the same checkout
 * the frontend images build; from a repository checkout the helper reads src/config/features.
 */

import { test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

/** The switch set of the run; another value than `test` or `prd` is an error, never a default. */
export function runSwitchSet(): 'test' | 'prd' {
  const value = process.env.E2E_SWITCH_SET || 'test';
  if (value !== 'test' && value !== 'prd') throw new Error(`E2E_SWITCH_SET must be test or prd (got '${value}')`);
  return value;
}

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

/** Every switch of the harness builds, as the switch set of the run holds it. */
export function testSwitches(): Readonly<Record<string, boolean>> {
  return switchSet(runSwitchSet());
}

/** One switch of the harness builds; a switch the set does not hold is an error, never a default. */
export function testSwitch(name: string): boolean {
  const value = testSwitches()[name];
  if (value === undefined) throw new Error(`The switch set ${runSwitchSet()} holds no switch ${name}`);
  return value;
}

/** Records the position of a switch on the running case, as the annotation `switch` with `<name>=on|off`. */
function record(name: string, isOn: boolean): boolean {
  test.info().annotations.push({ type: 'switch', description: `${name}=${isOn ? 'on' : 'off'}` });
  return isOn;
}

/**
 * `testSwitch` for the running case, recorded on it, so the report of a run names the cases of each position. A case
 * that follows a switch never skips: while the switch is off it proves what the switch then defines.
 */
export function followSwitch(name: string): boolean {
  return record(name, testSwitch(name));
}

/**
 * The same for a feature of wallet-api, recorded as `wallet-api:<name>`. `features` is what the wallet-api of the case
 * answers in GET /v1/wallet/config, never a copy; a feature it does not name is an error.
 */
export function followWalletApiFeature(features: Readonly<Record<string, unknown>>, name: string): boolean {
  const value = features[name];
  if (typeof value !== 'boolean') throw new Error(`wallet-api names no feature ${name} in GET /v1/wallet/config`);
  return record(`wallet-api:${name}`, value);
}
