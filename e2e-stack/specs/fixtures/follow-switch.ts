/**
 * The switches a case follows, recorded on the case. Not part of feature-switches.ts: the specs that may run on a real
 * environment import that file, and they may take `test` only from environment.ts (test-environments.ts).
 */

import { test, type Page } from '@playwright/test';
import { runSwitchSet, testSwitch } from './feature-switches';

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
 * answers in GET /v1/wallet/config, never a copy; a feature it does not name is an error, except with `absentIsOff`: for
 * a constant that an older wallet-api does not name yet, and that the app then takes as off.
 */
export function followWalletApiFeature(
  features: Readonly<Record<string, unknown>>,
  name: string,
  { absentIsOff = false }: { absentIsOff?: boolean } = {},
): boolean {
  const value = features[name] ?? (absentIsOff ? false : undefined);
  if (typeof value !== 'boolean') throw new Error(`wallet-api names no feature ${name} in GET /v1/wallet/config`);
  return record(`wallet-api:${name}`, value);
}

/**
 * Switches `walletEntryPoints` off for every later load of `page`, where the build can do that: the runtime switch-off
 * `window.__dfxWalletEntryPointsOff` is read only by a development build and a build of the test switch set
 * (src/hooks/feature-flag.hook.ts). The position of the set is recorded either way (followSwitch), the switch-off beside
 * it as the annotation `runtime-switch-off`. Returns the position the pages of the case then run in.
 */
export async function switchEntryPointsOff(page: Page): Promise<boolean> {
  if (!followSwitch('walletEntryPoints')) return false;
  if (runSwitchSet() !== 'test') return true;
  await page.addInitScript(() => {
    (window as unknown as { __dfxWalletEntryPointsOff?: boolean }).__dfxWalletEntryPointsOff = true;
  });
  test.info().annotations.push({ type: 'runtime-switch-off', description: 'walletEntryPoints=off' });
  return false;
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
    return record(`api:${name}`, value);
  };
  const invitation = read('invitation');
  const pendingInvite = read('pendingInvite');
  return { invitation, pending: invitation && pendingInvite, pendingInvite };
}

/**
 * Whether the API process of the case lets staff approve a YubiKey they registered on the dashboard themselves:
 * `keySelfApproval` of its GET /v1/auth/hardwareKey/status, read as the app reads it (only a literal true counts, an API
 * without the field is off). Recorded as `api:keySelfApproval=on|off`.
 */
export function followSelfApproval(status: { keySelfApproval?: unknown }): boolean {
  return record('api:keySelfApproval', status.keySelfApproval === true);
}

/**
 * The wallet type the sign-in of the passkey wallet sends: `WebWallet` while the DFX API names it in `walletTypes` of
 * GET /v1/auth/signMessage, else none, read as the app reads it (src/util/wallet-type-capability.util.ts: an API
 * without the field names none). Recorded as `api:webWalletType=on|off`.
 */
export async function followWebWalletType(address: string): Promise<'WebWallet' | undefined> {
  const base = (process.env.E2E_API_URL ?? 'http://api:3000').replace(/\/$/, '');
  const response = await fetch(`${base}/v1/auth/signMessage?address=${encodeURIComponent(address)}`);
  if (response.status !== 200) throw new Error(`GET /v1/auth/signMessage of the DFX API: HTTP ${response.status}`);
  const { walletTypes } = (await response.json()) as { walletTypes?: unknown };
  const named = Array.isArray(walletTypes) && walletTypes.includes('WebWallet');
  return record('api:webWalletType', named) ? 'WebWallet' : undefined;
}

/**
 * Whether the DFX API takes wallet-api's statement about the address with the sign-in of the passkey wallet:
 * `webWalletProof` of GET /v1/auth/signMessage, read as the app reads it (src/util/wallet-type-capability.util.ts: only a
 * literal true counts, an API without the field is off). Recorded as `api:webWalletProof=on|off`.
 */
export async function followWebWalletProof(address: string): Promise<boolean> {
  const base = (process.env.E2E_API_URL ?? 'http://api:3000').replace(/\/$/, '');
  const response = await fetch(`${base}/v1/auth/signMessage?address=${encodeURIComponent(address)}`);
  if (response.status !== 200) throw new Error(`GET /v1/auth/signMessage of the DFX API: HTTP ${response.status}`);
  const { webWalletProof } = (await response.json()) as { webWalletProof?: unknown };
  return record('api:webWalletProof', webWalletProof === true);
}

/**
 * Whether the DFX API takes support tickets of the type SecurityIssue: `capabilities.canCreateSecurityIssue` of its
 * GET /v2/user, read as the app reads it (src/util/customer-kyc-capability.util.ts: only a literal true counts, a DFX API
 * without the field is off). Recorded as `api:canCreateSecurityIssue=on|off`.
 */
export async function followSecurityIssue(token: string): Promise<boolean> {
  const base = (process.env.E2E_API_URL ?? 'http://api:3000').replace(/\/$/, '');
  const response = await fetch(`${base}/v2/user`, { headers: { Authorization: `Bearer ${token}` } });
  if (response.status !== 200) throw new Error(`GET /v2/user of the DFX API: HTTP ${response.status}`);
  const { capabilities } = (await response.json()) as { capabilities?: Record<string, unknown> };
  return record('api:canCreateSecurityIssue', capabilities?.canCreateSecurityIssue === true);
}

/**
 * Whether the DFX API lets the account of this session take a further login address: `capabilities.canAddLoginAddress` of
 * its GET /v2/user, read as the app reads it (src/util/login-address.util.ts: only a literal true counts, a DFX API
 * without the field is off). Recorded as `api:canAddLoginAddress=on|off`. `question` is what the wallet then asks before
 * the first DFX sign-in of a wallet DFX does not know over that session, `own` its button for an account of the wallet's
 * own.
 */
export async function followAccountChoice(token: string): Promise<{ offered: boolean; question: string; own: string }> {
  const base = (process.env.E2E_API_URL ?? 'http://api:3000').replace(/\/$/, '');
  const response = await fetch(`${base}/v2/user`, { headers: { Authorization: `Bearer ${token}` } });
  if (response.status !== 200) throw new Error(`GET /v2/user of the DFX API: HTTP ${response.status}`);
  const { capabilities } = (await response.json()) as { capabilities?: Record<string, unknown> };
  return record('api:canAddLoginAddress', capabilities?.canAddLoginAddress === true)
    ? { offered: true, question: 'Which DFX account should this wallet use?', own: 'Open a separate account' }
    : { offered: false, question: 'Switch your DFX login?', own: 'Continue' };
}
