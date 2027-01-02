/**
 * The API process with the API switch hardwareKeyLogin off (compose.yml, api-switch-off), on the same database as the
 * api service, which runs the switch as backend src/config/environments/loc.ts sets it. The switch-off cases of
 * hardware-key.spec.ts log in there (a staff login gives the role token itself, no pending token) and send the API
 * requests of their page there.
 */
import type { Page, Route } from '@playwright/test';
import { loginStaff, StaffSession } from './hardware-key';
import type { HardwareKeyStaffWallet } from './test-data';

/** The API process with the switch hardwareKeyLogin off. */
export const SWITCH_OFF_API_URL = process.env.E2E_SWITCH_OFF_API_URL ?? 'http://api-switch-off:3000';
/** The API base the app bundle calls (images/frontend/Dockerfile, REACT_APP_API_URL). */
const PAGE_API_ORIGIN = 'http://localhost:3000';

/**
 * Sends the API requests of this page to the API process with the switch off instead of front-api, whose API (the api
 * service) has it on. Both processes share the database. /v1/wallet stays on front-api (wallet-api).
 */
export async function useSwitchOffApi(page: Page): Promise<void> {
  await page.route(`${PAGE_API_ORIGIN}/**`, async (route: Route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/v1/wallet')) return route.continue();
    return route.continue({ url: `${SWITCH_OFF_API_URL}${url.pathname}${url.search}` });
  });
}

/** A staff login at the API process with the switch off: the role token, unproven. */
export async function loginStaffSwitchOff(walletIndex: HardwareKeyStaffWallet): Promise<StaffSession> {
  return loginStaff(walletIndex, SWITCH_OFF_API_URL);
}

/** GET auth/hardwareKey/status of the session at the API process with the switch off. */
export async function switchOffStatus(
  jwt: string,
): Promise<{ required: boolean; proven: boolean; keySelfApproval?: unknown }> {
  const response = await fetch(`${SWITCH_OFF_API_URL}/v1/auth/hardwareKey/status`, {
    headers: { Authorization: `Bearer ${jwt}` },
  });
  if (!response.ok) throw new Error(`status at api-switch-off failed: ${response.status} ${await response.text()}`);
  return (await response.json()) as { required: boolean; proven: boolean; keySelfApproval?: unknown };
}
