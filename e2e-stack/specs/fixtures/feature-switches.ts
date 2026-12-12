/**
 * The feature switches of an app build of the harness: the file src/config/features/<env>.json that the build reads
 * (REACT_APP_FEATURE_ENV, set by scripts/build.sh and images/frontend/Dockerfile; `dev` for the DEV build of
 * fixtures/hosted-wallet.ts). A full-stack case that depends on a switch reads it here and follows the state it finds,
 * so it never asserts the position a file holds (CONTRIBUTING.md, "Switch pull requests").
 *
 * The tests image copies the files to /work/app-source/features (images/playwright/Dockerfile), from the same checkout
 * the frontend images build; from a repository checkout the helper reads src/config/features.
 */

import * as fs from 'fs';
import * as path from 'path';

export type FeatureEnv = 'loc' | 'dev' | 'stg' | 'prd';

function featureFile(env: FeatureEnv): string {
  const candidates = [
    path.join('/work/app-source/features', `${env}.json`),
    path.join(__dirname, '../../../src/config/features', `${env}.json`),
    path.join(process.cwd(), 'src/config/features', `${env}.json`),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error(`No feature file of ${env} (looked in ${candidates.join(', ')})`);
  return found;
}

/** Every switch of the build of `env`, as its file sets it. */
export function buildSwitches(env: FeatureEnv): Readonly<Record<string, boolean>> {
  const file = featureFile(env);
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

/** One switch of the build of `env`; a switch the file does not set is an error, never a default. */
export function buildSwitch(env: FeatureEnv, name: string): boolean {
  const value = buildSwitches(env)[name];
  if (value === undefined) throw new Error(`The feature file of ${env} sets no switch ${name}`);
  return value;
}
