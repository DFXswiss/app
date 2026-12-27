/**
 * Passkey wallet lock and sign-out against the real wallet-api (measure M-07): the real frontend, wallet-api with
 * its own Postgres, front-api (which forwards `/v1/wallet/*` to it through wallet-link), and a Chromium virtual
 * authenticator with the PRF extension (fixtures/passkey-wallet.ts). Every closed session of the app must be ended on wallet-api (`POST
 * /v1/wallet/logout`), so the token the browser held is refused afterwards.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts). This file covers what
 * happens when an open wallet closes.
 *
 * Covered: Sign out from the settings, the idle lock after 15 minutes (decision E-07; the page clock runs the
 * idle check forward), one open wallet per browser with "Use here" (the first tab's session ends), and a new login
 * after each of them. Each case checks the screen first, then wallet-api: its `wallet_session` rows and the
 * answer to the token the browser used.
 *
 * What the tests plant: nothing in wallet-api. They read the session token the app sends to wallet-api from the
 * browser's own requests, and wallet-api's tables.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { followSwitch } from './fixtures/feature-switches';
import {
  expectDesk,
  installPrfAuthenticator,
  loginWallet,
  openSettingsGroup,
  openWallet,
  PASSKEY_PAGE_ORIGIN,
  registerWallet,
  SIGN_IN,
  type StoredPasskey,
} from './fixtures/passkey-wallet';
import {
  setPriceMockMode,
  setWalletApiReachable,
  waitFor,
  walletAccountOfCredential,
  walletDb,
} from './fixtures/wallet-api';

const WALLET_API_URL = process.env.E2E_WALLET_API_URL ?? 'http://wallet-api:3000';

/** Remembers the newest session token the page sends to wallet-api (`Authorization: Bearer …` below /v1/wallet/). */
function watchSessionToken(page: Page): () => string | undefined {
  let token: string | undefined;
  page.on('request', (request) => {
    if (!request.url().includes('/v1/wallet/')) return;
    const header = request.headers()['authorization'];
    if (header?.startsWith('Bearer ')) token = header.slice('Bearer '.length);
  });
  return () => token;
}

/** The answer of wallet-api to a token: a session route that requires a live session. */
async function tokenStatus(token: string): Promise<number> {
  const response = await fetch(`${WALLET_API_URL}/v1/wallet/credentials`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.status;
}

type SessionRow = { id: string; revoked_at: Date | null; expires_at: Date };

/** The wallet-api session rows of an account, oldest first. */
async function sessionsOf(accountId: string): Promise<SessionRow[]> {
  return walletDb<SessionRow>(
    'SELECT id, revoked_at, expires_at FROM wallet_session WHERE wallet_account_id = $1 ORDER BY issued_at, id',
    [accountId],
  );
}

const live = (rows: SessionRow[]): SessionRow[] => rows.filter((row) => row.revoked_at === null);

/** Waits until the account has exactly `count` live sessions (the app ends a session without waiting for it). */
async function waitForLiveSessions(accountId: string, count: number): Promise<SessionRow[]> {
  return waitFor(
    `${count} live wallet-api session(s)`,
    () => sessionsOf(accountId),
    (rows) => live(rows).length === count,
    30_000,
  );
}

/** The account the device's only passkey opens. */
async function accountOf(credentialId: string): Promise<string> {
  const account = await walletAccountOfCredential(credentialId);
  expect(account, 'wallet-api stored the passkey').toBeDefined();
  return account?.wallet_account_id ?? '';
}

/**
 * A synced passkey on two tabs. Chromium's virtual authenticator lives in one tab and cannot export the secret its
 * PRF output comes from, so a copy of the passkey in another tab answers another PRF output (another seed). A synced
 * passkey answers the same PRF output on every device: this page reports one fixed PRF result for every ceremony,
 * on both tabs. The signatures stay the authenticator's own, and wallet-api verifies them; the PRF output never
 * leaves the page.
 */
async function reportSyncedPrf(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const prf = new Uint8Array(32);
    for (let index = 0; index < prf.length; index += 1) prf[index] = (index * 11 + 5) & 255;
    const credentials = navigator.credentials;
    const withSyncedPrf = (credential: Credential | null): Credential | null => {
      const publicKey = credential as PublicKeyCredential | null;
      if (!publicKey || typeof publicKey.getClientExtensionResults !== 'function') return credential;
      const nativeResults = publicKey.getClientExtensionResults.bind(publicKey);
      publicKey.getClientExtensionResults = (() => {
        const results = nativeResults() as { prf?: Record<string, unknown> };
        return { ...results, prf: { ...(results.prf ?? {}), enabled: true, results: { first: new Uint8Array(prf) } } };
      }) as PublicKeyCredential['getClientExtensionResults'];
      return credential;
    };
    const nativeCreate = credentials.create.bind(credentials);
    const nativeGet = credentials.get.bind(credentials);
    credentials.create = (async (options?: CredentialCreationOptions) =>
      withSyncedPrf(await nativeCreate(options))) as CredentialsContainer['create'];
    credentials.get = (async (options?: CredentialRequestOptions) =>
      withSyncedPrf(await nativeGet(options))) as CredentialsContainer['get'];
  });
}

/** A virtual-authenticator passkey in the form `WebAuthn.addCredential` takes (credential id in base64). */
function asAddable(passkey: StoredPasskey): StoredPasskey {
  const base64 = passkey.credentialId.replace(/-/g, '+').replace(/_/g, '/');
  return { ...passkey, credentialId: base64 + '='.repeat((4 - (base64.length % 4)) % 4) };
}

test.describe('Passkey wallet lock and sign-out with wallet-api (M-07)', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    await setPriceMockMode('ok');
  });

  test.afterEach(async ({ context }, testInfo) => {
    if (testInfo.status === testInfo.expectedStatus) return;
    for (const [index, open] of context.pages().entries()) {
      const text = await open
        .locator('body')
        .innerText()
        .catch(() => '(closed)');
      console.log(`--- page ${index} ${open.url()}\n${text.slice(0, 1500)}`);
    }
  });

  test('Sign out ends the session on wallet-api; a new login opens a new one', async ({ page }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    const sessionToken = watchSessionToken(page);
    await openWallet(page);
    await registerWallet(page, 'E2E sign-out wallet');
    const accountId = await accountOf(await device.onlyCredentialId());
    await waitForLiveSessions(accountId, 1);
    await expect.poll(sessionToken, { message: 'the app sent its session token to wallet-api' }).toBeDefined();
    const token = sessionToken() as string;
    expect(await tokenStatus(token)).toBe(200);

    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByText('You signed out of your wallet.', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Log in with your passkey')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);

    // wallet-api ended exactly that session: its row is revoked and the token is refused.
    const [ended] = await waitForLiveSessions(accountId, 0);
    expect(ended.revoked_at).not.toBeNull();
    expect(await tokenStatus(token)).toBe(401);

    await loginWallet(page);
    const rows = await waitForLiveSessions(accountId, 1);
    expect(rows).toHaveLength(2);
    await expect.poll(sessionToken).not.toBe(token);
    expect(await tokenStatus(sessionToken() as string)).toBe(200);
  });

  // Decision E-07: 15 minutes without activity. The page clock runs the 30-second idle check forward.
  test('the idle lock after 15 minutes ends the session on wallet-api; Unlock opens a new one', async ({ page }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    const sessionToken = watchSessionToken(page);
    await page.clock.install();
    await openWallet(page);
    await registerWallet(page, 'E2E idle wallet');
    const accountId = await accountOf(await device.onlyCredentialId());
    await waitForLiveSessions(accountId, 1);
    await expect.poll(sessionToken).toBeDefined();
    const token = sessionToken() as string;

    // 14 minutes, then a key: the wallet stays open.
    await page.clock.runFor('14:00');
    await page.keyboard.press('Shift');
    await page.clock.runFor('14:00');
    await expectDesk(page);
    expect(live(await sessionsOf(accountId))).toHaveLength(1);

    await page.clock.runFor('16:00');
    await expect(
      page.getByText('Your wallet was locked after 15 minutes without activity.', { exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    await waitForLiveSessions(accountId, 0);
    expect(await tokenStatus(token)).toBe(401);

    await page.getByRole('button', { name: 'Unlock' }).click();
    await expectDesk(page);
    await waitForLiveSessions(accountId, 1);
    expect(await tokenStatus(sessionToken() as string)).toBe(200);
  });

  // One open wallet per browser: a second tab asks for no passkey while the first holds the wallet; "Use here"
  // opens it there, locks the first tab and ends the first tab's session on wallet-api.
  test('Use here in a second tab ends the first tab session on wallet-api', async ({ page, context }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await reportSyncedPrf(page);
    const firstToken = watchSessionToken(page);
    await openWallet(page);
    await registerWallet(page, 'E2E one-tab wallet');
    const [passkey] = await device.passkeys();
    const accountId = await accountOf(passkey.credentialId);
    await waitForLiveSessions(accountId, 1);
    await expect.poll(firstToken).toBeDefined();
    const token = firstToken() as string;

    // The same passkey on the second tab's authenticator, as a synced passkey would be.
    const second = await context.newPage();
    const secondDevice = await installPrfAuthenticator(second);
    await secondDevice.addPasskey(asAddable(passkey));
    await reportSyncedPrf(second);
    const secondToken = watchSessionToken(second);
    // While the switch walletReload is on the second tab claims the tab already for the restore of a reload: while the
    // first tab holds the wallet it reopens nothing and shows the other-tab view at once. While it is off there is no
    // restore: the second tab shows the sign-in (after the prompt /wallet opens by itself, which the device refuses),
    // and its Log in meets the wallet open in the first tab before any ceremony.
    await second.goto(`${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`);
    if (!followSwitch('walletReload')) {
      await expect(second.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
      await second.getByRole('button', { name: 'Log in' }).click();
    }
    await expect(second.getByText('Your wallet is open in another tab.', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    // No ceremony and no restore ran: wallet-api has still only the first tab's session.
    expect(await sessionsOf(accountId)).toHaveLength(1);

    await second.getByRole('button', { name: 'Use here' }).click();
    await expectDesk(second);
    await page.bringToFront();
    await expect(page.getByText('Your wallet was opened in another tab.', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole('button', { name: 'Unlock' })).toBeVisible();

    // The first tab's session is ended, the second tab's is live.
    await waitFor(
      "the first tab's session to end",
      () => sessionsOf(accountId),
      (rows) => rows.length === 2 && rows[0].revoked_at !== null && rows[1].revoked_at === null,
      30_000,
    );
    expect(await tokenStatus(token)).toBe(401);
    await expect.poll(secondToken).toBeDefined();
    expect(await tokenStatus(secondToken() as string)).toBe(200);
    await second.close();
  });
});
