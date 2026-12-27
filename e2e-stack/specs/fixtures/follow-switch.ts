/**
 * The switches a case follows, recorded on the case. Not part of feature-switches.ts: the specs that may run on a real
 * environment import that file, and they may take `test` only from environment.ts (test-environments.ts).
 */

import { test } from '@playwright/test';
import { testSwitch } from './feature-switches';

/** Records the position of a switch on the running case, as the annotation `switch` with `<name>=on|off`. */
function record(name: string, isOn: boolean): boolean {
  test.info().annotations.push({ type: 'switch', description: `${name}=${isOn ? 'on' : 'off'}` });
  return isOn;
}

/**
 * `testSwitch` for the running case, recorded on it, so the report of a run names the cases of each position. A case
 * that follows a switch never skips: while the switch is off it proves what the switch then defines. Call it only inside
 * a running case or hook; at the top of a file no case runs yet.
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
