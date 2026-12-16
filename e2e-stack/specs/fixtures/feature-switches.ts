/**
 * The feature switches of every app build of the harness: the tests' own set src/config/features/test.json (every
 * switch on), which images/frontend/Dockerfile and images/frontend-widget/Dockerfile select for `frontend`,
 * `frontend-widget`, `frontend-stg` and `frontend-dev` alike. No build of the harness reads the file of an
 * environment (dev.json, stg.json, prd.json, loc.json), so switching a feature there changes no case
 * (CONTRIBUTING.md, "Switching a feature on or off is a one-line change"). A case that depends on a switch reads it
 * here and follows the state it finds.
 *
 * The tests image copies the files to /work/app-source/features (images/playwright/Dockerfile), from the same checkout
 * the frontend images build; from a repository checkout the helper reads src/config/features.
 */

import type { BrowserContext } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

function testSetFile(): string {
  const candidates = [
    path.join('/work/app-source/features', 'test.json'),
    path.join(__dirname, '../../../src/config/features', 'test.json'),
    path.join(process.cwd(), 'src/config/features', 'test.json'),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error(`No test switch set (looked in ${candidates.join(', ')})`);
  return found;
}

/** Every switch of the harness builds, as the test switch set holds it. */
export function testSwitches(): Readonly<Record<string, boolean>> {
  const file = testSetFile();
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

/** One switch of the harness builds; a switch the test set does not hold is an error, never a default. */
export function testSwitch(name: string): boolean {
  const value = testSwitches()[name];
  if (value === undefined) throw new Error(`The test switch set holds no switch ${name}`);
  return value;
}

/**
 * Runs every page of `context` as a build with the switch `walletPasskeyOnOpen` off has it: the runtime switch-off
 * `window.__dfxWalletPasskeyOnOpenOff`, set before the first load of each page, which only a development build and a
 * build of the test switch set read (`passkeyOnOpen` in src/components/home/wallet/passkey-opening.ts; CONTRIBUTING.md,
 * "Feature switches"). It can only switch off, never on. The test switch set has the switch on, so the cases run with it
 * on by default; a case calls this only for its variant with the switch off, where a step of it is an opening with the
 * switch on (a load of a wallet page, a new tab, a reload whose restore got no answer; CONTRIBUTING.md, "Passkey on every
 * opening"): passkey-reload-pages.spec.ts and passkey-load-reload-pages.spec.ts through setOnOpen of
 * fixtures/reload-pages.ts.
 */
export async function switchPasskeyOnOpenOff(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    (window as unknown as { __dfxWalletPasskeyOnOpenOff?: boolean }).__dfxWalletPasskeyOnOpenOff = true;
  });
}
