/**
 * The switch files of src/config/features and the switch set of this run. This module only reads and imports nothing
 * that a spec of dev, stg or prd may not use, so fixtures/environment.ts takes it (ALLOWED_LOCAL_MODULES in
 * test-environments.ts); feature-switches.ts builds the record of the positions on it.
 *
 * The tests image copies the files to /work/app-source/features (images/playwright/Dockerfile), from the same checkout
 * the frontend images build; from a repository checkout the helper reads src/config/features.
 */

import * as fs from 'fs';
import * as path from 'path';

/** The switch sets the harness builds with: the tests' own set, or the file of Production. */
export const SWITCH_SETS = ['test', 'prd'] as const;
export type SwitchSet = (typeof SWITCH_SETS)[number];

/** The switch set of this run (E2E_SWITCH_SET, default `test`); any other value is an error, never a default. */
export function runSwitchSet(): SwitchSet {
  const value = process.env.E2E_SWITCH_SET ?? '';
  if (value === '') return 'test';
  if ((SWITCH_SETS as readonly string[]).includes(value)) return value as SwitchSet;
  throw new Error(`E2E_SWITCH_SET must be one of ${SWITCH_SETS.join(', ')} (got '${value}')`);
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
