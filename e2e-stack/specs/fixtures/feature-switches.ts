/**
 * The feature switches of every app build of the harness, and the record of the position each case ran in.
 *
 * The harness builds with one switch set, chosen by `E2E_SWITCH_SET` (scripts/up.sh; the input `switch_set` of
 * .github/workflows/full-stack-e2e.yml):
 * - `test` (the default): the tests' own set src/config/features/test.json, every switch on;
 * - `prd`: the file of Production, src/config/features/prd.json, of the same commit (stg.json equals it by
 *   src/__tests__/feature-flags.test.ts), so a run tests exactly the switch set that commit would ship.
 * images/frontend/Dockerfile, images/frontend-widget/Dockerfile and images/frontend-pages/Dockerfile build `frontend`,
 * `frontend-widget`, `frontend-stg`, `frontend-dev`, `frontend-locdev`, `frontend-locstg` and every build of
 * `frontend-pages` alike with it; each serves the name of its set as /e2e-switch-set.txt, and the setup project refuses
 * a run whose images and tests disagree (global.setup.ts). No case copies the value of a switch: it reads the
 * set the build used here and follows it (CONTRIBUTING.md, "Feature configuration").
 *
 * The tests image copies the files to /work/app-source/features (images/playwright/Dockerfile), from the same checkout
 * the frontend images build; from a repository checkout the helper reads src/config/features.
 */

import type { BrowserContext } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { test } from '@playwright/test';

/** The switch sets the harness builds with: the tests' own set, or the file of Production. */
export const SWITCH_SETS = ['test', 'prd'] as const;
export type SwitchSet = (typeof SWITCH_SETS)[number];

/** The switch set of this run (E2E_SWITCH_SET, default `test`); any other value is an error, never a default. */
export function switchSet(): SwitchSet {
  const value = process.env.E2E_SWITCH_SET ?? '';
  if (value === '') return 'test';
  if ((SWITCH_SETS as readonly string[]).includes(value)) return value as SwitchSet;
  throw new Error(`E2E_SWITCH_SET must be one of ${SWITCH_SETS.join(', ')} (got '${value}')`);
}

function setFile(set: SwitchSet): string {
  const name = `${set}.json`;
  const candidates = [
    path.join('/work/app-source/features', name),
    path.join(__dirname, '../../../src/config/features', name),
    path.join(process.cwd(), 'src/config/features', name),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error(`No switch set ${set} (looked in ${candidates.join(', ')})`);
  return found;
}

/** Every switch of the harness builds, as the switch set of this run holds it. */
export function appSwitches(): Readonly<Record<string, boolean>> {
  const file = setFile(switchSet());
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

/** One switch of the harness builds; a switch the set does not hold is an error, never a default. */
export function appSwitch(name: string): boolean {
  const value = appSwitches()[name];
  if (value === undefined) throw new Error(`The switch set ${switchSet()} holds no switch ${name}`);
  return value;
}

/** The annotation type of a recorded position (scripts/switch-report.mjs reads it from the report). */
export const SWITCH_ANNOTATION = 'switch';

/**
 * The position of an app switch for the running case, recorded on the case (annotation `switch`, `<name>=on|off`), so
 * the run lists per switch which cases ran in which position (scripts/switch-report.mjs). A case that depends on a
 * switch asks here, not appSwitch, and runs its function while it is on and proves the off position the switch defines
 * while it is off (a feature unreachable, an option absent, or the earlier behaviour); it never skips.
 */
export function followSwitch(name: string): boolean {
  const on = appSwitch(name);
  test.info().annotations.push({ type: SWITCH_ANNOTATION, description: `${name}=${on ? 'on' : 'off'}` });
  return on;
}

/** The annotation type of the build environment a case followed (followBuildEnvironment). */
export const BUILD_ANNOTATION = 'build';

/**
 * The build environment of every app build of the run, `REACT_APP_FEATURE_ENV` (FEATURE_ENVIRONMENT in the app): the
 * harness builds with the name of its switch set (images/frontend/Dockerfile, images/frontend-pages/Dockerfile).
 * Recorded on the running case (annotation `build`, `REACT_APP_FEATURE_ENV=<env>`) for a case whose outcome the app
 * decides by its build environment, as it records the position of a switch; the case derives that outcome from it with
 * the app's own rule, never from a copied value.
 */
export function followBuildEnvironment(): SwitchSet {
  const env = switchSet();
  test.info().annotations.push({ type: BUILD_ANNOTATION, description: `REACT_APP_FEATURE_ENV=${env}` });
  return env;
}

/**
 * Runs every page of `context` as a build whose switch set holds `walletPasskeyOnOpen` off runs it: the runtime
 * switch-off `window.__dfxWalletPasskeyOnOpenOff`, set before the first load of each page, which only a development
 * build and a build of the test switch set read (`passkeyOnOpen` in src/components/home/wallet/passkey-opening.ts;
 * CONTRIBUTING.md, "Feature configuration"). It can only switch off, never on.
 */
export async function switchPasskeyOnOpenOff(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    (window as unknown as { __dfxWalletPasskeyOnOpenOff?: boolean }).__dfxWalletPasskeyOnOpenOff = true;
  });
}

/**
 * The annotation type of a switch a case switched off at runtime (`<name>=off`), beside the position of the set that
 * followSwitch records as `switch`: the switch report checks `switch` against the set, so the runtime position has a
 * type of its own.
 */
export const RUNTIME_SWITCH_OFF_ANNOTATION = 'runtime-switch-off';

/**
 * One run of a case whose outcome `walletPasskeyOnOpen` decides: `set`, the position of the switch set of the run, or
 * `runtime off`, the position off through switchPasskeyOnOpenOff.
 */
export type PasskeyOnOpenRun = 'set' | 'runtime off';

/**
 * The runs of such a case: while the build's switch is on and the build reads the runtime switch-off (the test switch
 * set), the position of the set and a second run with the switch off at runtime, so both positions run; otherwise the
 * position of the set alone (a set that holds the switch off; a build of prd.json reads no override). Call it where
 * the cases are declared.
 */
export function passkeyOnOpenRuns(): readonly PasskeyOnOpenRun[] {
  return appSwitch('walletPasskeyOnOpen') && switchSet() === 'test' ? ['set', 'runtime off'] : ['set'];
}

/** The part of a case's title that names its run of `walletPasskeyOnOpen` (none for the position of the set). */
export function passkeyOnOpenRunTitle(run: PasskeyOnOpenRun): string {
  return run === 'runtime off' ? ' [walletPasskeyOnOpen switched off at runtime]' : '';
}

/**
 * Follows `walletPasskeyOnOpen` for one run of the running case and returns whether the switch is on for its pages. The
 * position of the set is recorded in either run (followSwitch); the run `runtime off` switches it off for every page of
 * `context` before their first load (switchPasskeyOnOpenOff) and records that as `walletPasskeyOnOpen=off` of type
 * RUNTIME_SWITCH_OFF_ANNOTATION.
 */
export async function followPasskeyOnOpen(context: BrowserContext, run: PasskeyOnOpenRun): Promise<boolean> {
  const on = followSwitch('walletPasskeyOnOpen');
  if (run === 'set') return on;
  if (!on || switchSet() !== 'test') {
    throw new Error('The run "runtime off" of walletPasskeyOnOpen needs the test switch set with the switch on');
  }
  await switchPasskeyOnOpenOff(context);
  test.info().annotations.push({ type: RUNTIME_SWITCH_OFF_ANNOTATION, description: 'walletPasskeyOnOpen=off' });
  return false;
}

/**
 * The position of a wallet-api feature for the running case, recorded like an app switch as `wallet-api:<name>=on|off`.
 * `features` is the `features` object of that wallet-api's GET /v1/wallet/config, the set it really runs with.
 */
export function followWalletApiFeature(features: Readonly<Record<string, boolean>>, name: string): boolean {
  const value = features[name];
  if (typeof value !== 'boolean') throw new Error(`wallet-api names no feature ${name} in GET /v1/wallet/config`);
  test.info().annotations.push({ type: SWITCH_ANNOTATION, description: `wallet-api:${name}=${value ? 'on' : 'off'}` });
  return value;
}

/**
 * The switches of the invitation flow, which live in the DFX API (its service switches for invitation links and pending
 * invites) and which the app follows from GET /v1/auth/invite/config (src/util/invite-switches.ts); the app has no
 * switch of its own for them. Read from the API the harness runs (E2E_API_URL), never from a copy, and both recorded
 * on the running case in every position (`api:invitation=on|off`, `api:pendingInvite=on|off`), so the switch report
 * lists the cases of each. `pending` is true only together with `invitation`, as the app reads it; `pendingInvite` is
 * the DFX API's own position of that switch, which its invite routes follow also while `invitation` is off.
 */
export async function followInviteSwitches(): Promise<{
  invitation: boolean;
  pending: boolean;
  pendingInvite: boolean;
}> {
  const base = (process.env.E2E_API_URL ?? 'http://api:3000').replace(/\/$/, '');
  const response = await fetch(`${base}/v1/auth/invite/config`);
  if (response.status !== 200) throw new Error(`GET /v1/auth/invite/config of the DFX API: HTTP ${response.status}`);
  const body = (await response.json()) as Record<string, unknown>;
  const read = (name: 'invitation' | 'pendingInvite'): boolean => {
    const value = body[name];
    if (typeof value !== 'boolean') throw new Error(`GET /v1/auth/invite/config names no switch ${name}`);
    test.info().annotations.push({ type: SWITCH_ANNOTATION, description: `api:${name}=${value ? 'on' : 'off'}` });
    return value;
  };
  const invitation = read('invitation');
  const pendingInvite = read('pendingInvite');
  return { invitation, pending: invitation && pendingInvite, pendingInvite };
}
