/**
 * Auth / session area e2e — owns:
 *   /, /login, /login/mail, /login/wallet, /login/key-pair, /wallet, /wallet/receive, /wallet/receive/address,
 *   /wallet/buy, /wallet/send, /wallet/send/address, /wallet/sell, /wallet/swap, /wallet/ultra, /wallet/new,
 *   /wallet/tx/:txid, /wallet/receive/choice, /wallet/send/choice, /wallet/wallets, /wallet/words, /wallet/other-app,
 *   /wallet/block-passkey, /wallet/hardware, /connect, /mail-login, /2fa, /account-merge
 *
 * Browser drives the real frontend; Postgres proves login, 2FA, and merge side-effects.
 *
 * Not covered (by design / environment limits):
 * - Staff sessionMode on /2fa (requires support-dashboard elevated sessions).
 * - First enrollment on the app/TOTP authenticator branch of /2fa (only staff / non-mail accounts). The branch is
 *   covered for an account without mail whose authenticator is already enrolled: the code is computed with
 *   node:crypto (no authenticator dependency). Customer accounts with mail use the mail-code branch.
 */

import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser, type CDPSession, type Page } from '@playwright/test';
import { ethers } from 'ethers';
import {
  completeMailLogin,
  decryptPii,
  expect,
  gotoWithSession,
  headerBackButton,
  isolateContextFromExternalHosts,
  isolateFromExternalHosts,
  loginSignature,
  normPath,
  openScreen,
  PARTNER_RETURN_URI,
  queryOne,
  queryRows,
  requestMailLogin,
  required,
  signatureLogin,
  test,
  testEmail,
  testWallet,
  trackRow,
  waitForRow,
  withDb,
} from './fixtures';
import { injectWallet, recordAuthAndErrorReports, USER_REJECTION, walletAnswers } from './fixtures/injected-wallet';
import { cleanupCreatedData, createUser, e2eMail } from './fixtures/factories';
import {
  createInvitationWallet,
  expectInvitationIgnored,
  expectInviteKey,
  expectNoWalletInvitation,
  expectWalletInvitation,
  recordInvitationTraffic,
  storedInvite,
  storedInviteKey,
} from './fixtures/invitation';
import {
  followInviteSwitches,
  followSwitch,
  followWalletApiFeature,
  switchEntryPointsOff,
} from './fixtures/follow-switch';
import { expectUnknownPage, expectWalletApiSideOff, recordRequests } from './fixtures/switch-off';
import { walletApiFeatures } from './fixtures/wallet-api';
import {
  ensurePasskeyPage,
  installVirtualPasskey,
  PASSKEY_PAGE_ORIGIN,
  SIGN_IN,
} from './passkey-virtual-authenticator';

/** The switch rootLoginRedirect in the switch set of the run, followed and recorded for the running case. */
function rootLoginRedirect(): boolean {
  return followSwitch('rootLoginRedirect');
}

/** Where a bare `/` ends for a visitor without a session: the login card, or the home screen with the switch off. */
async function expectSignedOutRoot(page: Page): Promise<void> {
  if (rootLoginRedirect()) {
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/login');
    await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.locator('[data-dfx-tile="login-with-mail"]')).toBeVisible();
  } else {
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/');
    await expect(page.getByText(/Access\s*DFX/i)).toBeVisible({ timeout: 15000 });
    await expect(page.locator('img[src$="/kaufen_en.jpg"]')).toBeVisible();
    await expect(page.locator('img[src$="/verkaufen_en.jpg"]')).toBeVisible();
  }
}

// A synthetic authenticator secret (base32) of the /2fa app-branch case.
const E2E_TOTP_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

/** The current 6-digit code of a base32 TOTP secret (RFC 6238: HMAC-SHA1, 30-second steps), as an authenticator app shows it. */
function totpCode(base32Secret: string, now = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...base32Secret.replace(/=+$/, '').toUpperCase()]
    .map((char) => alphabet.indexOf(char).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30000)));
  const hmac = createHmac('sha1', key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  return ((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}

/** Parse a 6-digit verification code from a notification row (VerificationMail / EmailVerification). */
function codeFromNotificationData(data: string): string {
  let parsed: { texts?: Array<{ params?: { code?: string } }> };
  try {
    parsed = JSON.parse(data) as typeof parsed;
  } catch (e) {
    throw new Error(`codeFromNotificationData: failed to JSON.parse notification.data: ${e}`);
  }
  const texts = parsed.texts;
  if (!Array.isArray(texts)) {
    throw new Error('codeFromNotificationData: notification.data.texts is not an array');
  }
  for (const entry of texts) {
    const code = entry?.params?.code;
    if (typeof code === 'string' && code.length > 0) return code;
  }
  throw new Error('codeFromNotificationData: no texts[].params.code found');
}

/** Full login link from a Login notification. The first non-empty texts[].params.url wins. */
function loginUrlFromNotification(data: string): string {
  let parsed: { texts?: Array<{ params?: { url?: string } }> };
  try {
    parsed = JSON.parse(data) as typeof parsed;
  } catch (e) {
    throw new Error(`loginUrlFromNotification: failed to JSON.parse notification.data: ${e}`);
  }
  const texts = parsed.texts;
  if (!Array.isArray(texts)) {
    throw new Error('loginUrlFromNotification: notification.data.texts is not an array');
  }
  for (const entry of texts) {
    const url = entry?.params?.url;
    if (typeof url === 'string' && url.length > 0) return url;
  }
  throw new Error('loginUrlFromNotification: no texts[].params.url');
}

async function waitForVerificationCode(
  userDataId: number,
  context: 'VerificationMail' | 'EmailVerification',
  timeoutMs = 20000,
): Promise<string> {
  const row = await waitForRow<{ data: string }>(
    `SELECT n.data FROM notification n
     WHERE n."userDataId" = $1 AND n.context = $2
     ORDER BY n.id DESC LIMIT 1`,
    [userDataId, context],
    timeoutMs,
  );
  return codeFromNotificationData(decryptPii(row.data));
}

/** Complete the mail-based /2fa screen for a customer account (same browser IP for later check2fa). */
async function completeMail2faOnPage(page: Page, userDataId: number): Promise<void> {
  await expect(
    page.getByText('We have emailed you a 6-digit code. Please enter it here.', { exact: true }),
  ).toBeVisible({ timeout: 20000 });
  await expect(page.getByPlaceholder('Email code')).toBeVisible();

  const code = await waitForVerificationCode(userDataId, 'VerificationMail');
  await page.getByPlaceholder('Email code').fill(code);
  await page.getByRole('button', { name: 'Next' }).click();

  await waitForRow<{ id: number }>(
    `SELECT id FROM kyc_log WHERE "userDataId" = $1 AND type = 'TfaLog' ORDER BY id DESC LIMIT 1`,
    [userDataId],
    20000,
  );
}

/**
 * Installs `script` as an init script that puts an injected Solana or Tron wallet on `window`, which stands in for the
 * wallet extension (an external provider), then opens the wallet selection at `path` and clicks the tile with
 * `tileId`. Returns the sign-in and client-error POSTs the page sends.
 */
async function openInjectedWallet(
  page: Page,
  script: () => void,
  tileId: string,
  path = '/login/wallet',
): Promise<string[]> {
  await page.addInitScript(script);
  const sent = recordAuthAndErrorReports(page);

  await page.goto(path);
  await page.waitForLoadState('networkidle');
  await page.locator(`[data-dfx-tile="${tileId}"]`).click();
  return sent;
}

/** The page is back at the wallet selection, shows no error and sent no sign-in and no client-error report. */
async function expectCancelledAtSelection(
  page: Page,
  tileId: string,
  sent: string[],
  path = '/login/wallet',
): Promise<void> {
  await expect(page.locator(`[data-dfx-tile="${tileId}"]`)).toBeVisible({ timeout: 20000 });
  await expect(page.getByText('Connection failed!')).toHaveCount(0);
  await page.waitForTimeout(2000);
  await expect(page.locator(`[data-dfx-tile="${tileId}"]`)).toBeVisible();
  await expect(page.getByText('Connection failed!')).toHaveCount(0);
  expect(sent).toEqual([]);
  expect(normPath(new URL(page.url()).pathname)).toBe(normPath(new URL(path, 'http://x').pathname));
}

/** What `GET /v1/auth/signMessage` answers: the static message and, from a backend that issues one, the challenge. */
interface SignInfo {
  message: string;
  challenge?: string;
}

/** Records the sign infos the page reads and the bodies of the sign-ins it sends. */
function recordSignInExchange(page: Page): { infos: SignInfo[]; bodies: Record<string, unknown>[] } {
  const exchange = { infos: [] as SignInfo[], bodies: [] as Record<string, unknown>[] };
  page.on('response', async (response) => {
    const { pathname } = new URL(response.url());
    if (response.request().method() === 'GET' && pathname.endsWith('/v1/auth/signMessage') && response.ok()) {
      exchange.infos.push((await response.json()) as SignInfo);
    }
  });
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/v1\/auth$/.test(new URL(request.url()).pathname)) {
      exchange.bodies.push(request.postDataJSON() as Record<string, unknown>);
    }
  });
  return exchange;
}

/**
 * SEC-084: the visitor signed the text the API issued for this login, its single-use challenge when it issues one,
 * and the sign-in sends that challenge back unchanged. The harness backend (`develop`) issues no challenge yet, so a
 * run against it covers the static message without a `challenge` in the body.
 */
async function expectSignedAsIssued(
  exchange: { infos: SignInfo[]; bodies: Record<string, unknown>[] },
  signedText: string,
): Promise<void> {
  await expect.poll(() => exchange.infos.length, { timeout: 10000 }).toBeGreaterThan(0);
  await expect.poll(() => exchange.bodies.length, { timeout: 10000 }).toBe(1);
  const info = exchange.infos[exchange.infos.length - 1];
  expect(signedText).toBe(info.challenge ?? info.message);
  expect(exchange.bodies[0].challenge).toBe(info.challenge);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function appManifest(value: unknown): { url: string; data: string } {
  if (!isRecord(value) || typeof value.url !== 'string' || typeof value.data !== 'string') {
    throw new Error('Page.getAppManifest returned no url and data');
  }
  return { url: value.url, data: value.data };
}

function manifestLinkHref(html: string): string {
  const tags = html.match(/<link\b[^>]*>/gi) ?? [];
  const hrefs: Array<string | undefined> = [];
  for (const tag of tags) {
    const rel = /(?:^|\s)rel\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    if ((rel?.[1] ?? rel?.[2]) !== 'manifest') continue;
    const href = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    hrefs.push(href?.[1] ?? href?.[2]);
  }
  if (hrefs.length !== 1) {
    throw new Error(`expected exactly one rel="manifest" link, found ${hrefs.length}`);
  }
  const href = hrefs[0];
  if (href === undefined) throw new Error('the manifest link has no href');
  return href;
}

function manifestIdFrom(data: string, manifestUrl: string): string {
  const parsed: unknown = JSON.parse(data);
  if (!isRecord(parsed)) throw new Error('wallet manifest is not an object');
  const id = typeof parsed.id === 'string' ? parsed.id : undefined;
  const startUrl = typeof parsed.start_url === 'string' ? parsed.start_url : undefined;
  const relative = id ?? startUrl;
  if (relative === undefined) throw new Error('wallet manifest has neither id nor start_url');
  return new URL(relative, manifestUrl).href;
}

function walletPageTargetIds(value: unknown): readonly string[] {
  if (!isRecord(value)) return [];
  const infos = value.targetInfos;
  if (!isUnknownArray(infos)) return [];
  const ids: string[] = [];
  infos.forEach((info: unknown) => {
    if (!isRecord(info) || info.type !== 'page' || typeof info.url !== 'string' || typeof info.targetId !== 'string') {
      return;
    }
    try {
      if (normPath(new URL(info.url).pathname) === '/wallet') ids.push(info.targetId);
    } catch {
      // A target with an unparsable URL is not the launched app.
    }
  });
  return ids;
}

async function installAndLaunchAtWallet(page: Page, browser: Browser): Promise<void> {
  // Safari reads the manifest from the HTML at load, so the server must send the wallet manifest link in the document itself.
  const response = await page.request.get(page.url());
  expect(response.ok(), `GET ${page.url()} returned ${response.status()}`).toBe(true);
  expect(response.headers()['content-type'] ?? '').toContain('text/html');
  expect(manifestLinkHref(await response.text())).toBe('/wallet-manifest.json');
  const pageSession: CDPSession = await page.context().newCDPSession(page);
  const manifest = appManifest(await pageSession.send('Page.getAppManifest'));
  expect(manifest.url).toBe(`${PASSKEY_PAGE_ORIGIN}/wallet-manifest.json`);
  const manifestId = manifestIdFrom(manifest.data, manifest.url);
  const browserSession = await browser.newBrowserCDPSession();
  try {
    await browserSession.send('PWA.install', { manifestId, installUrlOrBundleUrl: page.url() });
    // The installing page may itself be at /wallet. Only a target that was not there yet can be the app PWA.launch
    // opened at the manifest start URL.
    const already = new Set(walletPageTargetIds(await browserSession.send('Target.getTargets')));
    await browserSession.send('PWA.launch', { manifestId });
    await expect
      .poll(
        async () => walletPageTargetIds(await browserSession.send('Target.getTargets')).some((id) => !already.has(id)),
        { timeout: 15000 },
      )
      .toBe(true);
  } finally {
    try {
      await browserSession.send('PWA.uninstall', { manifestId });
    } catch {
      // A failed install leaves nothing to remove.
    }
  }
}

async function withOwnChromium(run: (page: Page, browser: Browser) => Promise<void>): Promise<void> {
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await isolateFromExternalHosts(page);
    await installVirtualPasskey(page);
    await run(page, browser);
  } finally {
    await browser.close();
  }
}

test.describe.configure({ mode: 'serial' });

// Launches the app with a new random address and signature, as a partner wallet does, and returns the wallet and the
// key of a pending invite the sign-up sent and the account it created.
async function launchVisitor(page: Page): Promise<{ wallet: unknown; inviteKey: unknown; userDataId: number }> {
  const visitor = ethers.Wallet.createRandom();
  const signature = await loginSignature({
    address: visitor.address,
    privateKey: visitor.privateKey,
    mnemonic: visitor.mnemonic.phrase,
  });
  const signUp = page.waitForResponse((response) => {
    const request = response.request();
    return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth';
  });
  await page.goto(`/?address=${encodeURIComponent(visitor.address)}&signature=${encodeURIComponent(signature)}`);
  const response = await signUp;
  expect(response.ok(), `POST /v1/auth returned ${response.status()}`).toBe(true);
  await expect
    .poll(async () => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')).catch(() => null), {
      timeout: 30000,
    })
    .toBeTruthy();
  const user = await waitForRow<{ userDataId: number }>(
    `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
    [visitor.address],
    20000,
  );
  const body = response.request().postDataJSON() as { wallet?: unknown; inviteKey?: unknown };
  return { wallet: body.wallet, inviteKey: body.inviteKey, userDataId: user.userDataId };
}

// Signs in an existing customer by mail through the invitation link of `walletName`: the login sends the key of the
// pending invite the DFX API keeps (and, on the page of the link itself, the invitation wallet), and the account is
// signed in once the mail link is opened. `start`: the mail login page, by default the invitation link itself; a page
// that already holds the key of the invitation opens it without one.
async function signInByMailThroughInvitation(
  page: Page,
  walletName: string,
  email: string,
  start = `/login/mail?invite=${encodeURIComponent(walletName)}`,
): Promise<void> {
  await page.goto(start);
  await page.waitForLoadState('networkidle');
  const inviteKey = await expectInviteKey(page);
  await expect(page.getByPlaceholder('example@mail.com')).toBeVisible({ timeout: 15000 });
  await page.getByPlaceholder('example@mail.com').fill(email);
  const mailPost = page.waitForResponse((response) => {
    const request = response.request();
    return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth/mail';
  });
  await page.getByRole('button', { name: 'Next' }).click();
  const response = await mailPost;
  expect(response.ok(), `POST /v1/auth/mail returned ${response.status()}`).toBe(true);
  const body = response.request().postDataJSON() as { wallet?: unknown; inviteKey?: unknown };
  expect(body.inviteKey).toBe(inviteKey);
  // the invite of the link stays in the memory of its page only
  expect(body.wallet).toBe(new URL(start, 'http://app').searchParams.has('invite') ? walletName : undefined);

  const row = await waitForRow<{ data: string }>(
    `SELECT n.data
     FROM notification n
     JOIN user_data ud ON ud.id = n."userDataId"
     WHERE ud.mail = $1 AND n.context = 'Login'
     ORDER BY n.id DESC LIMIT 1`,
    [email],
    20000,
  );
  await page.goto(loginUrlFromNotification(decryptPii(row.data)));
  await expect
    .poll(async () => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')).catch(() => null), {
      timeout: 30000,
    })
    .toBeTruthy();
}

/**
 * The switches of the invitation link, which the DFX API reports at GET /v1/auth/invite/config and the app follows
 * (fixtures/follow-switch.ts, followInviteSwitches): invitation, and pendingInvite, which acts only together with
 * it. The invitation cases below are cases of the pending invite (the DFX API keeps the invite, the device only its
 * key) and run while both are on. Otherwise this proves the position the API has and returns false:
 * - invitation off: the app reads no invite from the link; nothing reaches the invite routes or the device, and
 *   the sign-up of a visitor who came through the link names no invitation wallet and becomes no invitation;
 * - invitation on, pendingInvite off: the app keeps the invite of the link on the device as before, asks
 *   the invite routes nothing, and the sign-up names the invitation wallet without a key; the account becomes the
 *   referrer's invitation.
 */
async function pendingInviteOn(page: Page, walletName: string, referrer: { userDataId: number }): Promise<boolean> {
  // Both are recorded in every position (no short circuit), so the switch report sees pendingInvite also while
  // invitation is off.
  const { invitation, pending } = await followInviteSwitches();
  if (invitation && pending) return true;
  const traffic = recordInvitationTraffic(page);
  await page.goto(`/?invite=${encodeURIComponent(walletName)}`);
  await page.waitForLoadState('networkidle');
  expect(traffic.invite, 'requests to the invite routes').toEqual([]);
  expect(await storedInviteKey(page)).toBeNull();
  if (!invitation) {
    expect(await storedInvite(page)).toBeUndefined();
    const visitor = await launchVisitor(page);
    trackRow('user_data', visitor.userDataId);
    expect(visitor.wallet).toBeUndefined();
    expect(visitor.inviteKey).toBeUndefined();
    await expectInvitationIgnored(page, traffic, walletName);
    await expectNoWalletInvitation(visitor.userDataId);
    return false;
  }
  expect(await storedInvite(page)).toBe(walletName);
  const visitor = await launchVisitor(page);
  trackRow('user_data', visitor.userDataId);
  expect(visitor.wallet).toBe(walletName);
  expect(visitor.inviteKey).toBeUndefined();
  await expectWalletInvitation(visitor.userDataId, referrer.userDataId);
  return false;
}

test.describe('Auth area e2e', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  // ---------------------------------------------------------------------------
  // / — bare top-level root follows rootLoginRedirect (its case without a session is shared/app-start.spec.ts, and the
  // cases of a root query are shared/start-page.spec.ts, which test-environments.json may switch on for dev, stg and
  // prd as well)
  // ---------------------------------------------------------------------------

  test('/ follows rootLoginRedirect for a visitor who signed in through the UI', async ({ page }) => {
    test.setTimeout(90000);

    const { walletName } = await createInvitationWallet('root-account-redirect');
    const customer = await createUser({ tag: 'root-account-redirect', language: 'EN' });
    await signInByMailThroughInvitation(page, walletName, required(customer.mail, 'existing customer mail'));

    await page.goto('/');

    if (rootLoginRedirect()) {
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/account');
      await expect(page.getByText('Account', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    } else {
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/');
      await expect(page.locator('[data-dfx-tile="buy"]')).toBeVisible({ timeout: 15000 });
    }
  });

  // A sign-in that completes inside the page runs start() of the home screen, which pushes `/` and then the login
  // target, so the history is [/login/wallet, /, /buy]. Back from /buy therefore loads the bare root, which follows
  // rootLoginRedirect. The sign-in must not be a loaded login link: that is a new page load and skips start().
  // The command line shows its sign message only for a selected blockchain, so the page opens with
  // ?blockchain=Ethereum like every other command-line case. The pushed `/` is still bare: 'blockchain' is in
  // urlParamsToRemove, so the app replaces the entry with the parameter removed (removeUrlParams, router.navigate
  // with replace), and the app keeps the blockchain in its params. A launch counts as a root launch with a query
  // only at `/` with a query (launch-url.ts), and this one starts at /login/wallet.
  test('Back after a sign-in through the UI goes through the root, which follows rootLoginRedirect', async ({
    page,
  }) => {
    test.setTimeout(90000);

    const wallet = testWallet();
    await page.goto('/login/wallet?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/login/wallet');
    // A query left in the address would be carried into the pushed `/` and keep the home screen there. The app
    // removes the parameter after its start, so wait for that before the sign-in begins.
    await expect
      .poll(() => new URL(page.url()).search, {
        message: 'no query is left on /login/wallet, so the pushed root is bare',
        timeout: 15000,
      })
      .toBe('');

    await page.locator('[data-dfx-tile="cli"]').click();
    const address = page.locator('input[name="address"]');
    await address.fill(wallet.address);
    await address.blur();

    const messageNode = page.locator('p.text-dfxBlue-800.min-w-0.break-words');
    await expect(messageNode).toBeVisible({ timeout: 20000 });
    const message = await messageNode.textContent();
    if (message == null || message.length === 0) {
      throw new Error('command-line sign message was empty');
    }
    const signatureInput = page.locator('input[name="signature"]');
    await signatureInput.fill(await new ethers.Wallet(wallet.privateKey).signMessage(message));
    await signatureInput.blur();
    await page.getByRole('button', { name: 'Login' }).click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');

    await page.goBack();

    if (rootLoginRedirect()) {
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/account');
      await expect(page.getByText('Account', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    } else {
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/');
      await expect(page.locator('[data-dfx-tile="buy"]')).toBeVisible({ timeout: 15000 });
    }
  });

  // ---------------------------------------------------------------------------
  // /login — HomeScreen special mode Login → page id 'login'
  // ---------------------------------------------------------------------------

  test('/login shows login description and crypto/mail tiles, the passkey tile only with the switch', async ({
    page,
  }) => {
    // The switch walletEntryPoints shows the passkey tile without ?feature=Passkey. A build of the test switch set is
    // switched off here at runtime (switchEntryPointsOff); any other build keeps the position of its set, which the
    // case follows. wallet-entry-points.spec.ts covers the switch on.
    const tile = await switchEntryPointsOff(page);
    await page.goto('/login');
    await page.waitForLoadState('networkidle');

    expect(normPath(new URL(page.url()).pathname)).toBe('/login');
    await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.locator('[data-dfx-tile="login-with-crypto-wallet"]')).toBeVisible();
    await expect(page.locator('[data-dfx-tile="login-with-mail"]')).toBeVisible();
    await expect(page.locator('[data-dfx-tile="login-with-passkey"]')).toHaveCount(tile ? 1 : 0);
  });

  test('/login?feature=Passkey shows the passkey tile beside crypto and mail', async ({ page }) => {
    // The switch walletEntryPoints, where the switch set of the run holds it on, would show the tile without the flag;
    // switched off (here at runtime, in a build that reads the override), only ?feature=Passkey can
    // (src/hooks/feature-flag.hook.ts). The tile shows in either position, so the case asserts it either way.
    await switchEntryPointsOff(page);
    await page.goto('/login?feature=Passkey');
    await page.waitForLoadState('networkidle');

    expect(normPath(new URL(page.url()).pathname)).toBe('/login');
    await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.locator('[data-dfx-tile="login-with-crypto-wallet"]')).toBeVisible();
    await expect(page.locator('[data-dfx-tile="login-with-mail"]')).toBeVisible();
    await expect(page.locator('[data-dfx-tile="login-with-passkey"]')).toBeVisible();
  });

  // Back on /login, /login/wallet and /connect: shared/login.spec.ts.

  test('command-line wallet login on /login signs the text the API issues and continues to /buy', async ({ page }) => {
    test.setTimeout(90000);

    const wallet = testWallet();
    const exchange = recordSignInExchange(page);
    await page.goto('/login?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');

    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await page.locator('[data-dfx-tile="cli"]').click();

    // The list names every supported blockchain (none with an empty label) and not Arweave, which DFX does not support.
    const blockchainButton = page.locator('button#dropDownButton');
    await blockchainButton.click();
    const blockchainOptions = blockchainButton.locator('xpath=following-sibling::div[1]').getByRole('button');
    await expect(blockchainOptions.first()).toBeVisible();
    const blockchainNames = (await blockchainOptions.allInnerTexts()).map((name) => name.trim());
    expect(blockchainNames).toEqual(expect.arrayContaining(['Bitcoin', 'Lightning', 'Ethereum', 'Solana', 'Tron']));
    expect(blockchainNames).not.toContain('');
    expect(blockchainNames).not.toContain('Arweave');
    await blockchainOptions.filter({ hasText: /^Ethereum$/ }).click();
    await expect(blockchainOptions).toHaveCount(0);

    const address = page.locator('input[name="address"]');
    await address.fill(wallet.address);
    await address.blur();

    const messageNode = page.locator('p.text-dfxBlue-800.min-w-0.break-words');
    await expect(messageNode).toBeVisible({ timeout: 20000 });
    const message = await messageNode.textContent();
    if (message == null || message.length === 0) {
      throw new Error('command-line sign message was empty');
    }
    const signature = await new ethers.Wallet(wallet.privateKey).signMessage(message);

    const signatureInput = page.locator('input[name="signature"]');
    await signatureInput.fill(signature);
    await signatureInput.blur();

    // No password field: a password manager must not save the address and the signature as a login of this origin
    // (it later offered to update that login with the password of a passkey wallet). The signature is masked by style.
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await expect(signatureInput).toHaveAttribute('type', 'text');
    const masking = await signatureInput.evaluate((field) =>
      getComputedStyle(field).getPropertyValue('-webkit-text-security'),
    );
    expect(masking).toBe('disc');
    for (const field of [address, signatureInput]) {
      await expect(field).toHaveAttribute('autocomplete', 'off');
      await expect(field).toHaveAttribute('data-1p-ignore', 'true');
      await expect(field).toHaveAttribute('data-lpignore', 'true');
      await expect(field).toHaveAttribute('data-form-type', 'other');
    }

    const login = page.getByRole('button', { name: 'Login' });
    await expect(login).toBeEnabled();
    await login.click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    await expectSignedAsIssued(exchange, message);
    expect(exchange.bodies[0].signature).toBe(signature);
  });

  // The prompt names only what looks like an address the app signs in with (src/components/url-login-gate.tsx).
  test('a login link with an Arweave address names an unknown account and keeps the current one', async ({ page }) => {
    const visitor = await createUser({ tag: 'auth-unsupported-link', language: 'EN' });
    const arweaveAddress = 'vh-NTHVvlKZqRxc8LyyTNok65yQ55a_PJ1zWLb9G2JI';
    const exchange = recordSignInExchange(page);
    await gotoWithSession(page, '/', visitor.jwt);

    await page.goto(`/?address=${encodeURIComponent(arweaveAddress)}&signature=${'A'.repeat(88)}`);

    const prompt = page.getByRole('heading', { name: 'Switch account?' });
    await expect(prompt).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Unknown account', { exact: true })).toBeVisible();
    await expect(page.getByText(visitor.address)).toBeVisible();
    await expect(page.getByText(arweaveAddress)).toHaveCount(0);

    await page.getByRole('button', { name: 'Keep current account' }).click();

    await expect(prompt).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'))).toBe(visitor.jwt);
    expect(exchange.bodies, 'the link signs in nowhere').toEqual([]);
  });

  // SEC-084: the API compares the signature of a custodial Lightning login (LNURL, LNDHUB, Lightning address) with the
  // one stored at sign-up, which was made over the static message (DFXswiss/backend#6214). The command line therefore
  // shows that message, also when the API issues a challenge, and the sign-in sends no challenge.
  test('command-line Lightning address login signs the static message and signs in again with the stored signature', async ({
    page,
  }) => {
    test.setTimeout(120000);

    const lightningAddress = `e2e-cli-ln-${Date.now()}@lightning.example`;
    // the shape of a custodial wallet's signature: 140 lowercase letters and digits
    const signature = Array.from({ length: 140 }, (_, i) => 'abcdefghijklmnopqrstuvwxyz0123456789'[(i * 7) % 36]).join(
      '',
    );
    const exchange = recordSignInExchange(page);

    for (const attempt of [1, 2]) {
      await page.goto('/login?blockchain=Lightning');
      await page.waitForLoadState('networkidle');
      await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
      await page.locator('[data-dfx-tile="cli"]').click();

      const address = page.locator('input[name="address"]');
      await address.fill(lightningAddress);
      await address.blur();

      const messageNode = page.locator('p.text-dfxBlue-800.min-w-0.break-words');
      await expect(messageNode).toBeVisible({ timeout: 20000 });
      await expect.poll(() => exchange.infos.length, { timeout: 10000 }).toBe(attempt);
      const info = exchange.infos[attempt - 1];
      await expect(messageNode).toHaveText(info.message);

      const signatureInput = page.locator('input[name="signature"]');
      await signatureInput.fill(signature);
      await signatureInput.blur();
      const login = page.getByRole('button', { name: 'Login' });
      await expect(login).toBeEnabled();
      await login.click();

      // the first attempt signs up and stores the signature; the second one signs in against it
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
      await expect.poll(() => exchange.bodies.length, { timeout: 10000 }).toBe(attempt);
      const body = exchange.bodies[attempt - 1];
      expect(body.signature).toBe(signature);
      expect(body).not.toHaveProperty('challenge');

      // a fresh visit without the session of the first attempt
      await page.evaluate(() => window.localStorage.clear());
    }
  });

  // SEC-084: a failed sign-in may have spent the challenge, so the command line loads a new text and clears the
  // signature made for the old one; the next attempt signs the new text.
  test('command-line wallet login after a failed sign-in signs the newly issued text', async ({ page }) => {
    test.setTimeout(90000);

    const wallet = testWallet(59);
    const stranger = testWallet(60);
    const exchange = recordSignInExchange(page);
    await page.goto('/login?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');
    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await page.locator('[data-dfx-tile="cli"]').click();

    const address = page.locator('input[name="address"]');
    await address.fill(wallet.address);
    await address.blur();

    const messageNode = page.locator('p.text-dfxBlue-800.min-w-0.break-words');
    await expect(messageNode).toBeVisible({ timeout: 20000 });
    const firstText = required(await messageNode.textContent(), 'command-line sign message');
    const signatureInput = page.locator('input[name="signature"]');
    const login = page.getByRole('button', { name: 'Login' });

    // signed by another key: the API rejects it
    await signatureInput.fill(await new ethers.Wallet(stranger.privateKey).signMessage(firstText));
    await signatureInput.blur();
    await login.click();
    await expect(page.getByText('Connection failed!')).toBeVisible({ timeout: 20000 });

    const firstInfo = exchange.infos[0];
    if (firstInfo.challenge) {
      // an API with the challenge: a new one replaces the old text, and the old signature is gone
      await expect.poll(() => exchange.infos.length, { timeout: 10000 }).toBe(2);
      await expect(messageNode).not.toHaveText(firstText);
      await expect(signatureInput).toHaveValue('');
    } else {
      // an API without the challenge keeps the static message
      await page.waitForTimeout(1000);
      expect(exchange.infos).toHaveLength(1);
    }
    const text = required(await messageNode.textContent(), 'command-line sign message');
    expect(text).toBe(exchange.infos[exchange.infos.length - 1].challenge ?? firstInfo.message);

    await signatureInput.fill(await new ethers.Wallet(wallet.privateKey).signMessage(text));
    await signatureInput.blur();
    await login.click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    expect(exchange.bodies).toHaveLength(2);
    expect(exchange.bodies[1].challenge).toBe(exchange.infos[exchange.infos.length - 1].challenge);
  });

  // SEC-084: the challenge is valid for a few minutes only. At its expiry the command line loads a new one and clears
  // the signature made for the old one. The page clock is moved forward instead of waiting.
  test('command-line wallet login loads a new challenge at the expiry of the shown one', async ({ page }) => {
    test.setTimeout(90000);

    const wallet = testWallet(61);
    await page.clock.install();
    const exchange = recordSignInExchange(page);
    await page.goto('/login?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');
    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await page.locator('[data-dfx-tile="cli"]').click();

    const address = page.locator('input[name="address"]');
    await address.fill(wallet.address);
    await address.blur();

    const messageNode = page.locator('p.text-dfxBlue-800.min-w-0.break-words');
    await expect(messageNode).toBeVisible({ timeout: 20000 });
    await expect.poll(() => exchange.infos.length, { timeout: 10000 }).toBe(1);
    const firstText = required(await messageNode.textContent(), 'command-line sign message');
    const signatureInput = page.locator('input[name="signature"]');
    await signatureInput.fill(await new ethers.Wallet(wallet.privateKey).signMessage(firstText));

    const firstInfo = exchange.infos[0];
    await page.clock.fastForward('10:00');
    if (firstInfo.challenge) {
      await expect.poll(() => exchange.infos.length, { timeout: 10000 }).toBe(2);
      await expect(messageNode).not.toHaveText(firstText);
      await expect(signatureInput).toHaveValue('');
    } else {
      // the static message does not expire
      await page.waitForTimeout(1000);
      expect(exchange.infos).toHaveLength(1);
      await expect(messageNode).toHaveText(firstText);
    }

    const text = required(await messageNode.textContent(), 'command-line sign message');
    await signatureInput.fill(await new ethers.Wallet(wallet.privateKey).signMessage(text));
    await signatureInput.blur();
    await page.getByRole('button', { name: 'Login' }).click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    await expectSignedAsIssued(exchange, text);
  });

  test('command-line wallet login from a guarded /buy returns to /buy', async ({ page }) => {
    test.setTimeout(90000);

    const wallet = testWallet();
    await page.goto('/buy?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');

    await expect(page.locator('[data-dfx-tile="login-with-crypto-wallet"]')).toBeVisible({ timeout: 15000 });
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).not.toBe('/buy');

    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await page.locator('[data-dfx-tile="cli"]').click();

    const address = page.locator('input[name="address"]');
    await address.fill(wallet.address);
    await address.blur();

    const messageNode = page.locator('p.text-dfxBlue-800.min-w-0.break-words');
    await expect(messageNode).toBeVisible({ timeout: 20000 });
    const message = await messageNode.textContent();
    if (message == null || message.length === 0) {
      throw new Error('command-line sign message was empty');
    }
    const signature = await new ethers.Wallet(wallet.privateKey).signMessage(message);

    const signatureInput = page.locator('input[name="signature"]');
    await signatureInput.fill(signature);
    await signatureInput.blur();

    const login = page.getByRole('button', { name: 'Login' });
    await expect(login).toBeEnabled();
    await login.click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    await page.waitForTimeout(3000);
    expect(normPath(new URL(page.url()).pathname)).toBe('/buy');
  });

  test('command-line wallet login on /connect continues to /account', async ({ page }) => {
    test.setTimeout(90000);

    const wallet = testWallet();
    await page.goto('/connect?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');

    await page.locator('[data-dfx-tile="cli"]').click();

    const address = page.locator('input[name="address"]');
    await address.fill(wallet.address);
    await address.blur();

    const messageNode = page.locator('p.text-dfxBlue-800.min-w-0.break-words');
    await expect(messageNode).toBeVisible({ timeout: 20000 });
    const message = await messageNode.textContent();
    if (message == null || message.length === 0) {
      throw new Error('command-line sign message was empty');
    }
    const signature = await new ethers.Wallet(wallet.privateKey).signMessage(message);

    const signatureInput = page.locator('input[name="signature"]');
    await signatureInput.fill(signature);
    await signatureInput.blur();

    const login = page.getByRole('button', { name: 'Login' });
    await expect(login).toBeEnabled();
    await login.click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/account');
    await page.waitForTimeout(3000);
    expect(normPath(new URL(page.url()).pathname)).toBe('/account');
  });

  // /login/key-pair. The switch agentWalletLogin shows the page (without it the address shows the login choices); the DFX
  // API says whether it has the login (keyPairLogin of GET /v1/auth/invite/config).
  const KEY_PAIR_TILE = '[data-dfx-tile="login-with-agent"]';

  async function keyPairLoginOffered(): Promise<boolean> {
    const response = await fetch(`${process.env.E2E_API_URL ?? 'http://api:3000'}/v1/auth/invite/config`);
    expect(response.status, 'GET /v1/auth/invite/config of the DFX API').toBe(200);
    const offered = ((await response.json()) as { keyPairLogin?: unknown }).keyPairLogin === true;
    test.info().annotations.push({ type: 'switch', description: `api:keyPairLogin=${offered ? 'on' : 'off'}` });
    return offered;
  }

  // The tile, the way back and the page without the login of the API: shared/key-pair-login.spec.ts.

  /**
   * The key pair login of /login/key-pair in the positions of the run, recorded on the case: while the switch
   * agentWalletLogin is off the address shows the login choices and no form; while the DFX API does not have the login
   * (keyPairLoginOffered) the page says only that the login is not available. Returns whether the case goes on with the
   * login.
   */
  async function keyPairLoginOn(page: Page): Promise<boolean> {
    if (!followSwitch('agentWalletLogin')) {
      await page.goto('/login/key-pair?lang=en');
      await expect(page.getByRole('button', { name: 'Email', exact: true })).toBeVisible({ timeout: 15000 });
      await expect(page.locator('form[name="key-pair-login"]')).toHaveCount(0);
      return false;
    }
    if (await keyPairLoginOffered()) return true;
    await page.goto('/login/key-pair?lang=en');
    await expect(page.getByRole('status')).toHaveText('This login method is not available.', { timeout: 15000 });
    await expect(page.locator('form[name="key-pair-login"]')).toHaveCount(0);
    return false;
  }

  test('an agent logs in twice with its key pair and reaches the same account', async ({ page, browser }) => {
    test.setTimeout(90000);
    if (!(await keyPairLoginOn(page))) return;
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const key = required(publicKey.export({ format: 'jwk' }).x, 'the public key');
    const signatureOf = (text: string) => sign(null, Buffer.from(text, 'utf8'), privateKey).toString('base64url');
    const sql = 'SELECT id, "userDataId" FROM key_pair WHERE "publicKey" = $1';
    expect(await queryRows(sql, [key])).toHaveLength(0);

    async function open(tab: Page): Promise<string> {
      await tab.getByRole('textbox', { name: 'Public key' }).fill(key);
      return newChallenge(tab, '');
    }

    async function newChallenge(tab: Page, previous: string): Promise<string> {
      const challenge = tab.getByRole('textbox', { name: 'Challenge' });
      await expect(challenge).toHaveValue(/\nchallenge: /, { timeout: 15000 });
      await expect(challenge).not.toHaveValue(previous);
      return challenge.inputValue();
    }

    async function logIn(tab: Page, message: string, status: number): Promise<void> {
      await tab.getByRole('textbox', { name: 'Signature' }).fill(signatureOf(message));
      const response = tab.waitForResponse(
        (res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/v1/auth/keyPair',
      );
      await tab.getByRole('button', { name: 'Login', exact: true }).click();
      const answer = await response;
      expect(answer.status()).toBe(status);
      expect(Object.keys(answer.request().postDataJSON() as object).sort()).toEqual([
        'challenge',
        'publicKey',
        'signature',
      ]);
    }

    function visitedPaths(tab: Page): string[] {
      const visited: string[] = [];
      tab.on('framenavigated', (frame) => {
        if (frame === tab.mainFrame()) visited.push(normPath(new URL(frame.url()).pathname));
      });
      return visited;
    }

    // Like every sign-in without a target the login goes to /buy (loginTarget, src/util/login-redirect.ts); an account
    // without an address goes on from there to /connect (useAddressGuard), as after the mail login.
    async function arrives(tab: Page, visited: string[]): Promise<void> {
      await expect.poll(() => visited.includes('/buy'), { timeout: 20000 }).toBe(true);
      await expect.poll(() => normPath(new URL(tab.url()).pathname), { timeout: 20000 }).toBe('/connect');
    }

    await page.goto('/login?lang=en&feature=Agent');
    await page.locator(KEY_PAIR_TILE).click();
    const first = await open(page);
    // the signature of another text is refused, opens no account and costs the challenge
    await logIn(page, `${first} `, 401);
    await expect(page.getByRole('alert')).toHaveText('Login failed. Sign the new challenge and try again.');
    expect(await queryRows(sql, [key])).toHaveLength(0);
    const visited = visitedPaths(page);
    await logIn(page, await newChallenge(page, first), 201);
    await arrives(page, visited);
    const account = await waitForRow<{ id: number; userDataId: number }>(sql, [key], 20000);
    trackRow('user_data', account.userDataId);
    trackRow('key_pair', account.id);

    const fresh = await browser.newContext();
    try {
      const returning = await fresh.newPage();
      await isolateFromExternalHosts(returning);
      await returning.goto(new URL('/login/key-pair?lang=en', page.url()).href);
      const visitedAgain = visitedPaths(returning);
      await logIn(returning, await open(returning), 201);
      await arrives(returning, visitedAgain);
      expect(await queryRows(sql, [key])).toEqual([account]);
    } finally {
      await fresh.close();
    }
  });

  test('command-line wallet login trims a signature pasted with surrounding whitespace', async ({ page }) => {
    test.setTimeout(90000);

    // Dedicated index so the user row below can only come from this login, not from testWallet() / index 0.
    const wallet = testWallet(52);
    const signInBodies: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && /\/v1\/auth$/.test(new URL(request.url()).pathname)) {
        signInBodies.push(request.postData() ?? '');
      }
    });

    await page.goto('/login?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');

    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await page.locator('[data-dfx-tile="cli"]').click();

    const address = page.locator('input[name="address"]');
    await address.fill(wallet.address);
    await address.blur();

    const messageNode = page.locator('p.text-dfxBlue-800.min-w-0.break-words');
    await expect(messageNode).toBeVisible({ timeout: 20000 });
    const message = await messageNode.textContent();
    if (message == null || message.length === 0) {
      throw new Error('command-line sign message was empty');
    }
    const signature = await new ethers.Wallet(wallet.privateKey).signMessage(message);

    const signatureInput = page.locator('input[name="signature"]');
    await signatureInput.fill(`  ${signature}\n `);
    await signatureInput.blur();

    await expect(page.getByText('Invalid pattern')).toHaveCount(0);
    const login = page.getByRole('button', { name: 'Login' });
    await expect(login).toBeEnabled();
    await login.click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    expect(signInBodies.length).toBeGreaterThan(0);
    for (const body of signInBodies) expect(JSON.parse(body).signature).toBe(signature);
    const user = await queryOne<{ address: string }>('SELECT address FROM "user" WHERE LOWER(address) = LOWER($1)', [
      wallet.address,
    ]);
    expect(user?.address.toLowerCase()).toBe(wallet.address.toLowerCase());
  });

  test('command-line wallet login shows a field error for a malformed signature and sends nothing', async ({
    page,
  }) => {
    test.setTimeout(90000);

    // Dedicated index that no other test logs in with, so the absent user row is meaningful.
    const wallet = testWallet(53);
    const sentRequests: string[] = [];
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (request.method() === 'POST' && /\/v1\/(auth|log\/clientError)$/.test(pathname)) sentRequests.push(pathname);
    });

    await page.goto('/login?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');

    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await page.locator('[data-dfx-tile="cli"]').click();

    const address = page.locator('input[name="address"]');
    await address.fill(wallet.address);
    await address.blur();

    const messageNode = page.locator('p.text-dfxBlue-800.min-w-0.break-words');
    await expect(messageNode).toBeVisible({ timeout: 20000 });
    const message = await messageNode.textContent();
    if (message == null || message.length === 0) {
      throw new Error('command-line sign message was empty');
    }
    const signature = await new ethers.Wallet(wallet.privateKey).signMessage(message);

    const signatureInput = page.locator('input[name="signature"]');
    const login = page.getByRole('button', { name: 'Login' });
    for (const malformed of [
      ['-----BEGIN ETHEREUM SIGNED MESSAGE-----', message, '-----BEGIN SIGNATURE-----', signature].join('\n'),
      `signature ${signature}`,
    ]) {
      await signatureInput.fill(malformed);
      await signatureInput.blur();

      await expect(page.getByText('Invalid pattern')).toBeVisible();
      await expect(login).toBeDisabled();
      await login.click({ force: true });
    }

    await page.waitForTimeout(2000);
    expect(sentRequests).toEqual([]);
    await expect(page.getByText('Connection failed!')).toHaveCount(0);
    expect(normPath(new URL(page.url()).pathname)).toBe('/login');
    const user = await queryOne<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [
      wallet.address,
    ]);
    expect(user).toBeUndefined();
  });

  test('command-line login on /login with a deleted address reactivates and continues to /buy', async ({ page }) => {
    test.setTimeout(90000);

    // Dedicated index so marking this address Deleted does not affect testWallet() / index 0.
    const wallet = testWallet(51);
    await signatureLogin(wallet);
    const deleted = await queryOne<{ id: number; status: string }>(
      `UPDATE "user" SET status = 'Deleted', "deactivationDate" = NOW() WHERE address = $1 RETURNING id, status`,
      [wallet.address],
    );
    if (deleted == null || deleted.status !== 'Deleted') {
      throw new Error(`failed to mark address ${wallet.address} as Deleted`);
    }

    await page.goto('/login?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');

    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await page.locator('[data-dfx-tile="cli"]').click();

    const address = page.locator('input[name="address"]');
    await address.fill(wallet.address);
    await address.blur();

    const messageNode = page.locator('p.text-dfxBlue-800.min-w-0.break-words');
    await expect(messageNode).toBeVisible({ timeout: 20000 });
    const message = await messageNode.textContent();
    if (message == null || message.length === 0) {
      throw new Error('command-line sign message was empty');
    }
    const signature = await new ethers.Wallet(wallet.privateKey).signMessage(message);

    const signatureInput = page.locator('input[name="signature"]');
    await signatureInput.fill(signature);
    await signatureInput.blur();

    const login = page.getByRole('button', { name: 'Login' });
    await expect(login).toBeEnabled();
    await login.click();

    await expect(page.getByRole('button', { name: 'Activate address' })).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Activate address' }).click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    await page.waitForTimeout(3000);
    expect(normPath(new URL(page.url()).pathname)).toBe('/buy');
    await expect
      .poll(async () => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')), {
        timeout: 20000,
      })
      .toBeTruthy();
  });

  // The same reactivation for the verification-call link of the mails: the guard of /settings kept /settings?a=call as
  // the sign-in target (LOGIN_RETURN_ANCHORS of src/util/login-return.ts). Activate address continues there, the screen
  // scrolls to the section, and the reactivation consumes the target as every other sign-in does, so a later reader of
  // it - Back of /connect, which goes to the waiting target or else /account - no longer leads to the section.
  test('command-line login from /settings?a=call with a deleted address reactivates and opens the Verification Call section once', async ({
    page,
  }) => {
    test.setTimeout(90000);

    // an index of its own, away from the 50-61 of this file and the 9320 and 9321 of account.spec.ts: marking this
    // address Deleted affects no other case
    const wallet = testWallet(9322);
    await signatureLogin(wallet);
    const deleted = await queryOne<{ id: number; status: string }>(
      `UPDATE "user" SET status = 'Deleted', "deactivationDate" = NOW() WHERE address = $1 RETURNING id, status`,
      [wallet.address],
    );
    if (deleted == null || deleted.status !== 'Deleted') {
      throw new Error(`failed to mark address ${wallet.address} as Deleted`);
    }
    await page.setViewportSize({ width: 1280, height: 400 });

    await page.goto('/settings?a=call&blockchain=Ethereum');
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), { message: 'the guard sends to the sign-in', timeout: 15000 })
      .toBe('/login');

    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await page.locator('[data-dfx-tile="cli"]').click();
    const address = page.locator('input[name="address"]');
    await address.fill(wallet.address);
    await address.blur();
    const messageNode = page.locator('p.text-dfxBlue-800.min-w-0.break-words');
    await expect(messageNode).toBeVisible({ timeout: 20000 });
    const message = required(await messageNode.textContent(), 'command-line sign message');
    const signatureInput = page.locator('input[name="signature"]');
    await signatureInput.fill(await new ethers.Wallet(wallet.privateKey).signMessage(message));
    await signatureInput.blur();
    const login = page.getByRole('button', { name: 'Login' });
    await expect(login).toBeEnabled();
    await login.click();

    await expect(page.getByRole('button', { name: 'Activate address' })).toBeVisible({ timeout: 20000 });
    // Every address the page commits to after the click (the screen removes a=call about 100 ms after it scrolled, so a
    // poll of the current address could miss it): the return must arrive on /settings with a=call.
    const committed: URL[] = [];
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) committed.push(new URL(frame.url()));
    });
    await page.getByRole('button', { name: 'Activate address' }).click();

    await expect
      .poll(
        () => committed.some((url) => normPath(url.pathname) === '/settings' && url.searchParams.get('a') === 'call'),
        { message: 'the reactivation continues to /settings?a=call', timeout: 20000 },
      )
      .toBe(true);
    await expect
      .poll(() => new URL(page.url()).searchParams.get('a'), {
        message: 'the screen removes a=call once it has scrolled',
        timeout: 20000,
      })
      .toBeNull();
    const heading = page.getByRole('heading', { name: 'Verification Call', exact: true });
    await expect(heading).toBeInViewport({ timeout: 15000 });
    await expect
      .poll(
        () =>
          heading.evaluate((element) => {
            let total = 0;
            for (let node = element.parentElement; node; node = node.parentElement) total += node.scrollTop;
            return total;
          }),
        { message: 'the scroll area must have scrolled to the section', timeout: 10000 },
      )
      .toBeGreaterThan(0);
    const active = await queryOne<{ status: string }>('SELECT status FROM "user" WHERE id = $1', [deleted.id]);
    expect(active?.status, 'the address is active again').not.toBe('Deleted');

    // A later reader of the target, without a page load: Back of /connect goes to /account, not to the section.
    await page.evaluate(() => {
      window.history.pushState(null, '', '/connect');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/connect');
    const back = headerBackButton(page);
    await expect(back).toBeVisible({ timeout: 15000 });
    await back.click();
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'Back of /connect finds no waiting target any more',
        timeout: 15000,
      })
      .toBe('/account');
  });

  // ---------------------------------------------------------------------------
  // /login — injected wallet (MetaMask) cancel and failure
  // ---------------------------------------------------------------------------

  test('a cancelled injected-wallet connection returns to the wallet selection, and a retry logs in', async ({
    page,
  }) => {
    test.setTimeout(90000);

    // Dedicated index so the user row below can only come from the retry.
    const wallet = testWallet(54);
    let accept = false;
    const calls = await injectWallet(
      page,
      walletAnswers(wallet, {
        connected: () => accept,
        requestAccounts: () => (accept ? { result: [wallet.address] } : { error: USER_REJECTION }),
      }),
    );
    const sent = recordAuthAndErrorReports(page);

    await page.goto('/login?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');
    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await page.locator('[data-dfx-tile="metamask"]').click();

    await expect.poll(() => calls.includes('eth_requestAccounts'), { timeout: 20000 }).toBe(true);
    await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Please confirm the connection in your MetaMask.')).toHaveCount(0);
    await expect(page.getByText('Connection failed!')).toHaveCount(0);
    await expect(page.getByText('User rejected the request.')).toHaveCount(0);
    await page.waitForTimeout(2000);
    expect(sent).toEqual([]);
    expect(normPath(new URL(page.url()).pathname)).toBe('/login');
    expect(
      await queryOne<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [wallet.address]),
    ).toBeUndefined();

    accept = true;
    await page.locator('[data-dfx-tile="metamask"]').click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    const user = await waitForRow<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [
      wallet.address,
    ]);
    expect(user.id).toBeGreaterThan(0);
    expect(sent).toEqual(['/v1/auth']);
  });

  test('an injected-wallet login signs the text the API issues and sends its challenge back', async ({ page }) => {
    test.setTimeout(90000);

    // Dedicated index: a fresh address, so the login signs up and the user row comes from this login.
    const wallet = testWallet(58);
    const answers = walletAnswers(wallet, {
      connected: () => true,
      requestAccounts: () => ({ result: [wallet.address] }),
    });
    const signed: string[] = [];
    await injectWallet(page, (method, params) => {
      if (method === 'personal_sign') {
        const data = String(params[0]);
        signed.push(ethers.utils.isHexString(data) ? ethers.utils.toUtf8String(data) : data);
      }
      return answers(method, params);
    });
    const exchange = recordSignInExchange(page);

    await page.goto('/login?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');
    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await page.locator('[data-dfx-tile="metamask"]').click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    expect(signed).toHaveLength(1);
    await expectSignedAsIssued(exchange, signed[0]);
    const user = await waitForRow<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [
      wallet.address,
    ]);
    expect(user.id).toBeGreaterThan(0);
  });

  test('a cancelled injected-wallet login signature returns to the wallet selection without a report', async ({
    page,
  }) => {
    test.setTimeout(90000);

    const wallet = testWallet(55);
    const calls = await injectWallet(
      page,
      walletAnswers(wallet, {
        connected: () => true,
        requestAccounts: () => ({ result: [wallet.address] }),
        sign: () => ({
          error: { code: 4001, message: 'User rejected the request.', data: { location: 'confirmation' } },
        }),
      }),
    );
    const sent = recordAuthAndErrorReports(page);

    await page.goto('/login?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');
    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await page.locator('[data-dfx-tile="metamask"]').click();

    await expect.poll(() => calls.includes('personal_sign'), { timeout: 20000 }).toBe(true);
    await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Connection failed!')).toHaveCount(0);
    await expect(page.getByText('User rejected the request.')).toHaveCount(0);
    await page.waitForTimeout(2000);
    expect(sent).toEqual([]);
    expect(normPath(new URL(page.url()).pathname)).toBe('/login');
  });

  test('a failing injected-wallet connection still shows the error and reports it', async ({ page }) => {
    test.setTimeout(90000);

    const wallet = testWallet(56);
    await injectWallet(
      page,
      walletAnswers(wallet, {
        connected: () => false,
        requestAccounts: () => ({ error: { code: -32603, message: 'Internal JSON-RPC error.' } }),
      }),
    );
    const sent = recordAuthAndErrorReports(page);

    await page.goto('/login?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');
    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();

    const report = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/v1/log/clientError'),
      { timeout: 20000 },
    );
    await page.locator('[data-dfx-tile="metamask"]').click();

    await expect(page.getByText('Connection failed!')).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Internal JSON-RPC error.')).toBeVisible();
    const response = await report;
    expect(response.ok()).toBe(true);
    expect(JSON.parse(response.request().postData() ?? '{}').message).toContain('Internal JSON-RPC error.');
    expect(sent).toEqual(['/v1/log/clientError']);
  });

  test('an injected-wallet connect MetaMask reports as already pending shows and reports the pending-request hint', async ({
    page,
  }) => {
    test.setTimeout(90000);

    // MetaMask answers a second account request while the first is still open with code -32002; the data on the
    // rejection is what web3 would otherwise append to the message
    const wallet = testWallet(58);
    await injectWallet(
      page,
      walletAnswers(wallet, {
        connected: () => false,
        requestAccounts: () => ({
          error: {
            code: -32002,
            message: 'Already processing eth_requestAccounts. Please wait.',
            data: { origin: 'http://localhost' },
          },
        }),
      }),
    );
    const sent = recordAuthAndErrorReports(page);

    await page.goto('/login?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');
    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();

    const report = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/v1/log/clientError'),
      { timeout: 20000 },
    );
    await page.locator('[data-dfx-tile="metamask"]').click();

    await expect(page.getByText('Connection failed!')).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Please confirm or close the pending request in your wallet.')).toBeVisible();
    await expect(page.getByText('Already processing eth_requestAccounts. Please wait.')).toHaveCount(0);
    const response = await report;
    expect(response.ok()).toBe(true);
    expect(JSON.parse(response.request().postData() ?? '{}').message).toBe(
      'Please confirm or close the pending request in your wallet.',
    );
    expect(sent).toEqual(['/v1/log/clientError']);
  });

  test('a cancelled Phantom connection returns to the wallet selection without a report', async ({ page }) => {
    test.setTimeout(90000);

    // Phantom rejects a cancelled connect with code 4001; the Solana wallet adapter keeps it as `error`.
    const sent = await openInjectedWallet(
      page,
      () => {
        (window as unknown as { phantom: unknown }).phantom = {
          solana: {
            isPhantom: true,
            isConnected: false,
            publicKey: null,
            connect: () => Promise.reject({ code: 4001, message: 'User rejected the request.' }),
            disconnect: () => Promise.resolve(),
            on: () => undefined,
            off: () => undefined,
            removeListener: () => undefined,
          },
        };
      },
      'phantom-sol',
    );

    await expectCancelledAtSelection(page, 'phantom-sol', sent);
  });

  test('a failing Phantom connection still shows the error and reports it', async ({ page }) => {
    test.setTimeout(90000);

    const report = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/v1/log/clientError'),
      { timeout: 20000 },
    );
    const sent = await openInjectedWallet(
      page,
      () => {
        (window as unknown as { phantom: unknown }).phantom = {
          solana: {
            isPhantom: true,
            isConnected: false,
            publicKey: null,
            connect: () => Promise.reject({ code: -32603, message: 'Phantom could not connect.' }),
            disconnect: () => Promise.resolve(),
            on: () => undefined,
            off: () => undefined,
            removeListener: () => undefined,
          },
        };
      },
      'phantom-sol',
    );

    await expect(page.getByText('Connection failed!')).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Phantom could not connect.')).toBeVisible();
    expect((await report).ok()).toBe(true);
    expect(sent).toEqual(['/v1/log/clientError']);
  });

  test('a Phantom connect the wallet is still processing shows and reports the pending-request hint', async ({
    page,
  }) => {
    test.setTimeout(90000);

    const report = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/v1/log/clientError'),
      { timeout: 20000 },
    );
    // The extension rejects a second connect while the first one is still open in its popup
    const sent = await openInjectedWallet(
      page,
      () => {
        (window as unknown as { phantom: unknown }).phantom = {
          solana: {
            isPhantom: true,
            isConnected: false,
            publicKey: null,
            connect: () => Promise.reject({ code: -32603, message: 'Already processing connect. Please wait.' }),
            disconnect: () => Promise.resolve(),
            on: () => undefined,
            off: () => undefined,
            removeListener: () => undefined,
          },
        };
      },
      'phantom-sol',
    );

    await expect(page.getByText('Connection failed!')).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Please confirm or close the pending request in your wallet.')).toBeVisible();
    await expect(page.getByText('Already processing connect. Please wait.')).toHaveCount(0);
    const response = await report;
    expect(response.ok()).toBe(true);
    expect(JSON.parse(response.request().postData() ?? '{}').message).toBe(
      'Please confirm or close the pending request in your wallet.',
    );
    expect(sent).toEqual(['/v1/log/clientError']);
  });

  test('an injected-wallet connect the wallet is still unlocking shows and reports the pending-request hint', async ({
    page,
  }) => {
    test.setTimeout(90000);

    const wallet = testWallet(57);
    await injectWallet(
      page,
      walletAnswers(wallet, {
        connected: () => false,
        requestAccounts: () => ({ error: { code: -32603, message: 'Already processing unlock. Please wait.' } }),
      }),
    );
    const sent = recordAuthAndErrorReports(page);

    await page.goto('/login?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');
    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();

    const report = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/v1/log/clientError'),
      { timeout: 20000 },
    );
    await page.locator('[data-dfx-tile="metamask"]').click();

    await expect(page.getByText('Connection failed!')).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Please confirm or close the pending request in your wallet.')).toBeVisible();
    await expect(page.getByText('Already processing unlock. Please wait.')).toHaveCount(0);
    const response = await report;
    expect(response.ok()).toBe(true);
    expect(JSON.parse(response.request().postData() ?? '{}').message).toBe(
      'Please confirm or close the pending request in your wallet.',
    );
    expect(sent).toEqual(['/v1/log/clientError']);
  });

  test('a cancelled TronLink connection returns to the wallet selection without a report', async ({ page }) => {
    test.setTimeout(90000);

    // Older TronLink protocol (window.tronLink): the wallet answers a cancel with code 4001, and the adapter keeps only
    // its own message "The user rejected connection." without the code.
    const sent = await openInjectedWallet(
      page,
      () => {
        (window as unknown as { tronLink: unknown }).tronLink = {
          ready: false,
          tronWeb: { defaultAddress: { base58: false } },
          request: async ({ method }: { method: string }) =>
            method === 'tron_requestAccounts' ? { code: 4001, message: 'User rejected' } : null,
        };
      },
      'tronlink-trx',
    );

    await expectCancelledAtSelection(page, 'tronlink-trx', sent);
  });

  test('a cancelled TronLink connection on the new protocol returns to the wallet selection', async ({ page }) => {
    test.setTimeout(90000);

    // New TronLink protocol (window.tron): the wallet rejects with code 4001, which the adapter keeps as `error`.
    const sent = await openInjectedWallet(
      page,
      () => {
        (window as unknown as { tron: unknown }).tron = {
          isTronLink: true,
          request: async ({ method }: { method: string }) => {
            if (method === 'eth_requestAccounts') throw { code: 4001, message: 'User rejected the request.' };
            return null;
          },
          on: () => undefined,
          removeListener: () => undefined,
        };
      },
      'tronlink-trx',
    );

    await expectCancelledAtSelection(page, 'tronlink-trx', sent);
  });

  test('a cancelled Trust (Solana) connection returns to the wallet selection without a report', async ({ page }) => {
    test.setTimeout(90000);

    // Trust rejects a cancelled connect with code 4001; the Solana wallet adapter keeps it as `error`.
    const sent = await openInjectedWallet(
      page,
      () => {
        (window as unknown as { trustwallet: unknown }).trustwallet = {
          solana: {
            isTrust: true,
            isConnected: false,
            publicKey: null,
            connect: () => Promise.reject({ code: 4001, message: 'User rejected the request.' }),
            disconnect: () => Promise.resolve(),
            on: () => undefined,
            off: () => undefined,
            removeListener: () => undefined,
          },
        };
      },
      'trust-sol',
    );

    await expectCancelledAtSelection(page, 'trust-sol', sent);
  });

  test('a cancelled Trust (Tron) connection returns to the Tron wallet selection without a report', async ({
    page,
  }) => {
    test.setTimeout(90000);

    // The Trust Tron adapter answers code 4001 with only its own message "The user rejected connection.".
    const sent = await openInjectedWallet(
      page,
      () => {
        (window as unknown as { trustwallet: unknown }).trustwallet = {
          tronLink: {
            ready: false,
            tronWeb: { defaultAddress: { base58: false } },
            request: async ({ method }: { method: string }) =>
              method === 'tron_requestAccounts' ? { code: 4001, message: 'User rejected' } : null,
          },
        };
      },
      'trust-trx',
      '/?mode=tron-wallets',
    );

    await expectCancelledAtSelection(page, 'trust-trx', sent, '/?mode=tron-wallets');
  });

  test('a TronLink connection the wallet refuses for another reason still shows the error and reports it', async ({
    page,
  }) => {
    test.setTimeout(90000);

    const report = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/v1/log/clientError'),
      { timeout: 20000 },
    );
    // code 4000: a connection request of the same page is still open in the wallet
    const sent = await openInjectedWallet(
      page,
      () => {
        (window as unknown as { tronLink: unknown }).tronLink = {
          ready: false,
          tronWeb: { defaultAddress: { base58: false } },
          request: async ({ method }: { method: string }) =>
            method === 'tron_requestAccounts' ? { code: 4000, message: 'Request pending' } : null,
        };
      },
      'tronlink-trx',
    );

    await expect(page.getByText('Connection failed!')).toBeVisible({ timeout: 20000 });
    expect((await report).ok()).toBe(true);
    expect(sent).toEqual(['/v1/log/clientError']);
  });

  test('/wallet asks for the passkey by itself without the feature flag and rests on the choice once refused', async ({
    page,
  }) => {
    await ensurePasskeyPage();
    await installVirtualPasskey(page);
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`);

    expect(normPath(new URL(page.url()).pathname)).toBe('/wallet');
    await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('button', { name: 'Log in with existing wallet' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create a new wallet' })).toBeVisible();
    await expect(page.getByText('Log in with your passkey')).toHaveCount(0);
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    await expect(page.getByText('Log in to DFX', { exact: true })).toHaveCount(0);
  });

  // /wallet/new (switch walletNewEntry, followed in the switch set of the run): the direct entry for a new wallet. With
  // an invitation of a synthetic referrer it shows the welcome step at once, asks the authenticator nothing before Create
  // wallet, keeps the invitation of its link as the DFX API's switches invitation and pendingInvite say
  // (followInviteSwitches: with invitation off the app keeps nothing of it), and its switch leads to the login card of
  // /wallet. While walletNewEntry is off the route shows what the app shows for a path it does not know and asks the
  // authenticator nothing. Nothing is registered here: the registration and the invitation's sign-in run in the passkey
  // wallet cases of this harness.
  test('/wallet/new opens the welcome step of a new wallet without a passkey prompt and keeps the invitation', async ({
    page,
  }) => {
    const { walletName } = await createInvitationWallet('wallet-new-referrer');
    const invite = await followInviteSwitches();
    await ensurePasskeyPage();
    await installVirtualPasskey(page);
    await page.addInitScript(() => {
      const target = window as unknown as { __e2eWebAuthnCalls: number };
      target.__e2eWebAuthnCalls = 0;
      const credentials = navigator.credentials;
      if (!credentials) return;
      for (const method of ['create', 'get'] as const) {
        const native = credentials[method].bind(credentials);
        credentials[method] = ((options?: CredentialCreationOptions & CredentialRequestOptions) => {
          if (options?.publicKey) target.__e2eWebAuthnCalls += 1;
          return native(options);
        }) as never;
      }
    });
    const webAuthnCalls = () =>
      page.evaluate(() => (window as unknown as { __e2eWebAuthnCalls: number }).__e2eWebAuthnCalls);

    if (!followSwitch('walletNewEntry')) {
      await expectUnknownPage(page, PASSKEY_PAGE_ORIGIN, '/wallet/new');
      await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Log in with existing wallet' })).toHaveCount(0);
      expect(await webAuthnCalls()).toBe(0);
      return;
    }

    await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet/new?invite=${encodeURIComponent(walletName)}&lang=en`);

    expect(normPath(new URL(page.url()).pathname)).toBe('/wallet/new');
    await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toBeVisible({
      timeout: 20000,
    });
    await expect(page.getByRole('button', { name: 'Create wallet' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in', exact: true })).toHaveCount(0);
    // the invitation of the link is kept on this device: as the invite itself, or as the key of the DFX API's pending
    // invite; with the DFX API's switch invitation off the app reads no invite and keeps nothing of it
    const kept = async () =>
      (await storedInvite(page)) === walletName || /^[A-Za-z0-9_-]{43}$/.test((await storedInviteKey(page)) ?? '');
    if (invite.invitation) {
      await expect.poll(kept, { timeout: 20000 }).toBe(true);
    } else {
      expect(await kept()).toBe(false);
    }

    // a reload stays on the welcome step and still asks the authenticator nothing
    await page.reload();
    await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toBeVisible({
      timeout: 20000,
    });
    expect(await webAuthnCalls()).toBe(0);

    await page.getByRole('button', { name: 'Log in with existing wallet' }).click();
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 20000 });
    expect(await webAuthnCalls()).toBe(0);
  });

  // /wallet/hardware (switch hardwareWallets). Before a wallet is open the page offers the device selection and sends the
  // visitor to open the wallet first, where wallet-api has `walletManagement`; where it has not, it says that hardware
  // wallets are not available and offers no device (PW-OFF-012). hardware-wallet.spec.ts covers the page of an open
  // wallet. While the switch is off the route shows what the app shows for a path it does not know, and wallet-api
  // refuses the wallet list the page needs.
  test('/wallet/hardware sends a visitor without an open wallet to open it first', async ({ page }) => {
    await ensurePasskeyPage();
    await installVirtualPasskey(page);
    if (!followSwitch('hardwareWallets')) {
      const requests = recordRequests(page, ['/v1/wallet/wallets']);
      await expectUnknownPage(page, PASSKEY_PAGE_ORIGIN, '/wallet/hardware');
      await expect(page.getByRole('heading', { name: 'Hardware wallets' })).toHaveCount(0);
      expect(requests).toEqual([]);
      await expectWalletApiSideOff('hardwareWallets', 'loc');
      return;
    }
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet/hardware?lang=en`);

    await expect(page.getByRole('heading', { name: 'Hardware wallets' })).toBeVisible({ timeout: 20000 });
    const devices = page.getByRole('group', { name: 'Devices' });
    if (!followWalletApiFeature(await walletApiFeatures(), 'walletManagement')) {
      await expect(page.getByText('Hardware wallets are not available for this wallet right now.')).toBeVisible({
        timeout: 20000,
      });
      await expect(devices).toHaveCount(0);
      await page.getByRole('button', { name: 'Back' }).click();
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
      return;
    }
    for (const device of ['Ledger', 'Trezor', 'BitBox02']) {
      await expect(devices.getByRole('button', { name: device })).toBeVisible();
    }
    await expect(page.getByText('Open your wallet first to add a hardware wallet.')).toBeVisible();
    await page.getByRole('button', { name: 'Open wallet' }).click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 20000 });
  });

  // The old page /wallet/waystone is gone (owner decision of 2026-12-18): Waystone is a network of the main wallet
  // (passkey-waystone.tsx), with no page, experiment or offline demo of its own. Its old address answers like any unknown
  // path: the wallet's error page.
  // Ci only: the error screen reports the route error to the API (POST /v1/log/clientError), a write.
  test('/wallet/waystone answers like an unknown path, with no Waystone page or offline demo', async ({ page }) => {
    await page.goto('/wallet/waystone?lang=en');

    await expect(page.getByText('Oh, sorry, something went wrong', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('heading', { name: /Waystone/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Run the offline demo' })).toHaveCount(0);
  });

  test('Add to Home Screen on a wallet page installs an app that launches at /wallet', async () => {
    test.setTimeout(120000);
    await ensurePasskeyPage();
    await withOwnChromium(async (page, browser) => {
      await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet/send?lang=en&feature=Passkey`);
      await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 20000 });
      await installAndLaunchAtWallet(page, browser);
    });
  });

  test('/wallet/tx/:txid opened directly asks for the passkey and stays on the transaction URL', async ({ page }) => {
    // A fresh browser keeps no wallet session, so a direct visit runs the unlock flow on this same URL.
    const txid = 'a'.repeat(64);
    await ensurePasskeyPage();
    await installVirtualPasskey(page);
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet/tx/${txid}?lang=en`);

    expect(normPath(new URL(page.url()).pathname)).toBe(`/wallet/tx/${txid}`);
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
    await expect(page.getByText('Log in to DFX', { exact: true })).toHaveCount(0);
  });

  test('/?feature=Passkey: the home Wallet tile and the menu entry Wallet open the sign-in of the wallet', async ({
    page,
  }) => {
    await ensurePasskeyPage();
    await installVirtualPasskey(page);
    // The switch walletEntryPoints, where the set of the run holds it on, would show both entries without the flag;
    // switched off, only ?feature=Passkey can. Neither entry opens on a test host by itself, so the page host decides nothing here.
    await switchEntryPointsOff(page);

    // The home Wallet tile (feature-tree tile `wallet`, link /wallet).
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/?feature=Passkey&lang=en`);
    const tile = page.getByAltText('Wallet', { exact: true });
    await expect(tile).toBeVisible({ timeout: 20000 });
    await tile.click();
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
    expect(new URL(page.url()).searchParams.get('feature')).toBe('Passkey');
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 20000 });

    // The menu entry Wallet, opened from the start page.
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/?feature=Passkey&lang=en`);
    await expect(page.getByAltText('Wallet', { exact: true })).toBeVisible({ timeout: 20000 });
    await page.locator('div.absolute.right-4').click();
    const menu = page.getByRole('navigation');
    await expect(menu.getByText('Swap', { exact: true })).toBeVisible();
    await menu.getByText('Wallet', { exact: true }).click();
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 20000 });
  });

  test('a third-party page that frames the app never gets the passkey wallet, also after in-app navigation', async ({
    page,
  }) => {
    test.setTimeout(120000);
    const frontend = process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test';
    const user = await createUser({ tag: 'wallet-frame' });

    // The embedding site: a page on another origin that frames the URL given in ?src and hands WebAuthn to the
    // frame, the strongest delegation an embedder can give. It is a real server on loopback: Chromium's private
    // network checks refuse a frame of the stack's private address inside a page they consider public.
    const server = createServer((request, response) => {
      const src = new URL(request.url ?? '/', 'http://embedder').searchParams.get('src') ?? '';
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(
        `<!doctype html><html><body><iframe id="app" src="${src.replace(/"/g, '&quot;')}" allow="publickey-credentials-get *; publickey-credentials-create *" style="width:480px;height:900px;border:0"></iframe></body></html>`,
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const embedder = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    page.once('close', () => server.close());

    // Counts every WebAuthn request of every document, the framed app included.
    await page.addInitScript(() => {
      const target = window as unknown as { __e2eWebAuthnCalls: number };
      target.__e2eWebAuthnCalls = 0;
      const credentials = navigator.credentials;
      if (!credentials) return;
      for (const method of ['create', 'get'] as const) {
        const native = credentials[method].bind(credentials);
        credentials[method] = ((options?: CredentialCreationOptions & CredentialRequestOptions) => {
          if (options?.publicKey) target.__e2eWebAuthnCalls += 1;
          return native(options);
        }) as never;
      }
    });
    const framed = async (src: string) => {
      await page.goto(`${embedder}/embed?src=${encodeURIComponent(src)}`);
      return page.frameLocator('#app');
    };
    const appFrame = () => required(page.frame({ url: (url) => url.origin === new URL(frontend).origin }), 'app frame');
    const expectFrameNote = async (app: ReturnType<typeof page.frameLocator>) => {
      const link = app.getByRole('link', { name: 'Open in its own tab' });
      await expect(link).toBeVisible({ timeout: 20000 });
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('href', `${new URL(frontend).origin}/wallet`);
      await expect(app.getByText('Log in with your passkey', { exact: true })).toHaveCount(0);
      await expect(app.getByRole('button', { name: 'Log in' })).toHaveCount(0);
    };

    // The same start page outside a frame offers the Wallet tile.
    await page.goto(`${frontend}/?feature=Passkey&lang=en`);
    await expect(page.getByAltText('Wallet', { exact: true })).toBeVisible({ timeout: 20000 });

    // A bare root in a frame stays on the start page instead of redirecting to login.
    let app = await framed(`${frontend}/`);
    await expect(app.locator('img[src*="dfx.swiss/images/app/"]').first()).toBeAttached({ timeout: 20000 });
    await expect(app.getByText('Log in to DFX', { exact: true })).toHaveCount(0);
    expect(normPath(new URL(appFrame().url()).pathname)).toBe('/');

    // Framed: the start page shows its services but neither the Wallet tile nor the menu entry Wallet.
    app = await framed(`${frontend}/?feature=Passkey&lang=en`);
    // The service tiles load their pictures from dfx.swiss, which this harness answers empty: attached, not visible.
    await expect(app.locator('img[src*="dfx.swiss/images/app/"]').first()).toBeAttached({ timeout: 20000 });
    await expect(app.getByAltText('Wallet', { exact: true })).toHaveCount(0);
    await app.locator('div.absolute.right-4').click();
    const menu = app.getByRole('navigation');
    await expect(menu.getByText('Swap', { exact: true })).toBeVisible();
    await expect(menu.getByText('Wallet', { exact: true })).toHaveCount(0);

    // In-app navigation: a URL session with ?redirect=/wallet moves the framed app to /wallet without a new
    // document load, past the /wallet frame headers. Only the note with the link to its own tab appears.
    app = await framed(`${frontend}/?session=${user.jwt}&redirect=/wallet&lang=en`);
    await expect.poll(() => normPath(new URL(appFrame().url()).pathname), { timeout: 20000 }).toBe('/wallet');
    await expectFrameNote(app);

    // A wallet page loaded straight into the frame (this stack serves no public/_headers) shows the same note.
    app = await framed(`${frontend}/wallet/send?lang=en`);
    await expectFrameNote(app);
    expect(
      await appFrame().evaluate(() => (window as unknown as { __e2eWebAuthnCalls: number }).__e2eWebAuthnCalls),
    ).toBe(0);

    // The link opens the wallet in its own tab, where it is no longer framed.
    const [tab] = await Promise.all([
      page.context().waitForEvent('page'),
      app.getByRole('link', { name: 'Open in its own tab' }).click(),
    ]);
    await tab.waitForLoadState('domcontentloaded');
    expect(normPath(new URL(tab.url()).pathname)).toBe('/wallet');
    // Top-level, the wallet entry runs (on this stack host the platform check decides what it offers).
    await expect(
      tab.getByText(/Log in with your passkey|This browser has no passkey support|Preparing your login/).first(),
    ).toBeVisible({ timeout: 20000 });
    await expect(tab.getByRole('link', { name: 'Open in its own tab' })).toHaveCount(0);
    await tab.close();
  });

  // The wallet of a framed app opens in its own tab, which does not see the frame's storage: the link carries the
  // invitation the frame came with, and a sign-in in that tab sends it.
  test("the framed wallet's own tab keeps the invitation of the link the frame came with", async ({ page }) => {
    test.setTimeout(120000);
    const frontend = process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test';
    const { referrer, walletName } = await createInvitationWallet('invite-frame-referrer');
    if (!(await pendingInviteOn(page, walletName, referrer))) return;
    const customer = await createUser({ tag: 'invite-frame-customer', language: 'EN' });

    // the embedding site, as in the case above: a page on loopback that frames the URL given in ?src
    const server = createServer((request, response) => {
      const src = new URL(request.url ?? '/', 'http://embedder').searchParams.get('src') ?? '';
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(
        `<!doctype html><html><body><iframe id="app" src="${src.replace(/"/g, '&quot;')}" style="width:480px;height:900px;border:0"></iframe></body></html>`,
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const embedder = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    page.once('close', () => server.close());

    const src = `${frontend}/wallet?invite=${encodeURIComponent(walletName)}&lang=en`;
    await page.goto(`${embedder}/embed?src=${encodeURIComponent(src)}`);
    const link = page.frameLocator('#app').getByRole('link', { name: 'Open in its own tab' });
    await expect(link).toBeVisible({ timeout: 20000 });
    const href = required(await link.getAttribute('href'), 'own tab link');
    expect(new URL(href).searchParams.get('invite')).toBe(walletName);

    // A real browser keeps the frame's storage apart from the app's own tab. Playwright switches that partitioning
    // off, so the key of the invitation the frame kept is removed: the tab can only have it from the link. A tab loaded
    // after that finds none.
    await isolateContextFromExternalHosts(page.context());
    const probe = await page.context().newPage();
    await probe.goto(`${frontend}/?feature=Passkey&lang=en`);
    await expect(probe.getByAltText('Wallet', { exact: true })).toBeVisible({ timeout: 20000 });
    await probe.evaluate(() => {
      window.localStorage.removeItem('dfx.srv.queryParams');
      window.localStorage.removeItem('dfx.srv.inviteKey');
    });
    await probe.reload();
    await expect(probe.getByAltText('Wallet', { exact: true })).toBeVisible({ timeout: 20000 });
    expect(await storedInvite(probe)).toBeUndefined();
    expect(await storedInviteKey(probe)).toBeNull();
    await probe.close();

    // The visitor clicks the link, which opens the wallet in its own top-level tab.
    const [tab] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
    await tab.waitForLoadState('domcontentloaded');
    expect(normPath(new URL(tab.url()).pathname)).toBe('/wallet');
    // the tab handed the invitation of its link to the DFX API and kept its key: a mail login there without an invite
    // in its URL sends the key
    await expectInviteKey(tab);
    await signInByMailThroughInvitation(
      tab,
      walletName,
      required(customer.mail, 'frame customer mail'),
      `${frontend}/login/mail?lang=en`,
    );

    await expectWalletInvitation(customer.userDataId, referrer.userDataId);
    await tab.close();
  });

  // ---------------------------------------------------------------------------
  // /wallet/* — passkey wallet subpages. Without an open passkey (a reload ends it, keys live in tab
  // memory only) each one shows the unlock form and keeps its own route, so the desk opens that same
  // page after the unlock. The language query is a one-shot configuration parameter and is removed
  // after setup; `feature` stays. The unlocked wallet runs against the real wallet-api in
  // passkey-wallet.spec.ts.
  // ---------------------------------------------------------------------------

  // The selections and the settings pages belong to the glass design (switch `walletGlassDesign`), which wallet-api
  // knows nothing of.
  const glassPages = [
    '/wallet/receive/choice',
    '/wallet/send/choice',
    '/wallet/wallets',
    '/wallet/words',
    '/wallet/other-app',
    '/wallet/block-passkey',
  ];
  for (const subpage of [
    '/wallet/receive',
    '/wallet/receive/address',
    '/wallet/buy',
    '/wallet/send',
    '/wallet/send/address',
    '/wallet/sell',
    '/wallet/swap',
    '/wallet/ultra',
    ...glassPages,
  ]) {
    test(`${subpage} opens the passkey unlock form and keeps the route`, async ({ page }) => {
      await ensurePasskeyPage();
      await installVirtualPasskey(page);
      // /wallet/ultra is a route of the switch `ultra` (featureRoute in src/App.tsx): while it is off the route shows
      // what the app shows for a path it does not know, before any unlock, and wallet-api refuses DFX Ultra.
      if (subpage === '/wallet/ultra' && !followSwitch('ultra')) {
        await expectUnknownPage(page, PASSKEY_PAGE_ORIGIN, subpage);
        await expect(page.getByText('Log in with your passkey')).toHaveCount(0);
        await expectWalletApiSideOff('ultra', 'loc');
        return;
      }
      if (glassPages.includes(subpage) && !followSwitch('walletGlassDesign')) {
        await expectUnknownPage(page, PASSKEY_PAGE_ORIGIN, subpage);
        await expect(page.getByText('Log in with your passkey')).toHaveCount(0);
        return;
      }
      await page.goto(`${PASSKEY_PAGE_ORIGIN}${subpage}?lang=en&feature=Passkey`);

      await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 20000 });
      await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
      const url = new URL(page.url());
      expect(normPath(url.pathname)).toBe(subpage);
      // `lang` is a one-shot parameter the app strips after start-up (urlParamsToRemove); `feature` stays.
      expect(url.searchParams.get('feature')).toBe('Passkey');
      // Init strips one-shot params after paint, so the address bar can still show lang briefly.
      await expect
        .poll(() => new URL(page.url()).searchParams.get('lang'), {
          message: `expected lang to be removed from ${subpage} after setup`,
          timeout: 15000,
        })
        .toBeNull();
    });
  }

  // ---------------------------------------------------------------------------
  // /login/wallet — page id 'wallets' (icon grid, no description text)
  // ---------------------------------------------------------------------------

  // The wallet tiles of /login/wallet without a session: shared/login.spec.ts.

  test('/login/wallet?feature=Passkey offers no DFX Wallet tile, /connect?feature=Passkey offers it and it opens /wallet', async ({
    page,
  }) => {
    // The switch walletEntryPoints, where the set of the run holds it on, would show the tile without the flag; switched
    // off, only ?feature=Passkey can, because the harness's page host frontend.e2e.test is no test host (a test host shows
    // this tile anyway, openOnTestNetwork).
    await switchEntryPointsOff(page);
    await page.goto('/login/wallet?feature=Passkey');
    await page.waitForLoadState('networkidle');

    // The login's wallet selection: without the tile.
    await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(0);

    // The wallet selection of /connect offers it.
    await page.goto('/connect?feature=Passkey');
    await page.waitForLoadState('networkidle');

    const dfxWallet = page.getByRole('button', { name: 'DFX Web Wallet', exact: true });
    await expect(dfxWallet).toBeVisible({ timeout: 15000 });
    await expect(dfxWallet).toHaveAttribute('data-dfx-tile', 'dfx-passkey-wallet');

    await dfxWallet.click();
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
    expect(new URL(page.url()).searchParams.get('feature')).toBe('Passkey');
  });

  // ---------------------------------------------------------------------------
  // /connect — same wallets page id when logged out; address widget only when
  // logged in without session.address
  // ---------------------------------------------------------------------------

  // /connect logged out (the wallets tile grid): shared/login.spec.ts.

  test('/connect with signature session (session.address set) keeps wallets grid', async ({ page }) => {
    const wallet = testWallet(50);
    const jwt = await signatureLogin(wallet);
    await gotoWithSession(page, '/connect', jwt);
    await page.waitForLoadState('networkidle');

    expect(normPath(new URL(page.url()).pathname)).toBe('/connect');
    // Auto-open of ConnectAddress requires isLoggedIn && !session.address — signature JWT has address.
    await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Please select an address or add a new one to continue.', { exact: true })).toHaveCount(
      0,
    );
  });

  test('/connect with a mail session sends a rejected address switch once and shows the rejection', async ({
    page,
  }) => {
    test.setTimeout(90000);

    const user = await createUser({ tag: 'auth-switch' });
    const mail = required(user.mail, 'created user must have a mail address');
    await requestMailLogin(mail);
    const jwt = await completeMailLogin(mail);

    // SQL: no customer API puts an account into this state while keeping a valid session.
    await queryRows(`UPDATE user_data SET status = 'Deactivated' WHERE id = $1`, [user.userDataId]);

    let switchCalls = 0;
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/v1/user/change') switchCalls++;
    });

    await gotoWithSession(page, '/connect', jwt);

    await expect(page.getByText('Please select an address or add a new one to continue.', { exact: true })).toBeVisible(
      {
        timeout: 20000,
      },
    );
    await expect(
      page.getByText('This address could not be selected. Please use another address or contact our support.', {
        exact: true,
      }),
    ).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('User is deactivated or blocked')).toHaveCount(0);

    // A retrying screen would keep sending during the wait.
    await page.waitForTimeout(3000);
    expect(switchCalls).toBe(1);
    expect(normPath(new URL(page.url()).pathname)).toBe('/connect');
  });

  // ---------------------------------------------------------------------------
  // Stored wallet — a returning browser that still remembers the removed Alby wallet
  // ---------------------------------------------------------------------------

  test('a stored Alby wallet is dropped and a signed-in visitor can continue buying Bitcoin', async ({ page }) => {
    test.setTimeout(90000);

    // Dedicated index that no other test signs in with, so the session below only comes from here.
    const wallet = testWallet(57);
    const jwt = await signatureLogin(wallet);

    // The removed wallet is still in the browser storage of a returning visitor.
    await page.addInitScript(() => {
      window.localStorage.setItem('dfx.srv.activeWallet', 'Alby');
    });

    await gotoWithSession(page, '/', jwt);

    // App initialisation strips the one-shot session parameter; waiting for that keeps the clicks
    // below away from the remount it triggers.
    await expect.poll(() => new URL(page.url()).searchParams.has('session'), { timeout: 15000 }).toBe(false);
    await page.waitForLoadState('networkidle');

    // The app no longer knows Alby, so initialisation must drop the stored key instead of keeping
    // a wallet type it cannot resolve (or failing on it).
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem('dfx.srv.activeWallet')), { timeout: 15000 })
      .toBeNull();

    // The visitor can continue a real flow: home → buy → Bitcoin → wallet selection.
    await page.locator('img[src$="/kaufen_en.jpg"]').click();
    await expect(page.locator('img[src$="/bitcoinlightning_en.jpg"]')).toBeVisible({ timeout: 15000 });
    await page.locator('img[src$="/bitcoinlightning_en.jpg"]').click();

    await expect(page.locator('[data-dfx-tile="hw-wallet"]')).toBeVisible({ timeout: 15000 });
    // A Bitcoin-capable non-Alby wallet proves the selection rendered for this flow.
    await expect(page.locator('[data-dfx-tile="cli"]')).toBeVisible();
    await expect(page.locator('[data-dfx-tile="alby"]')).toHaveCount(0);
    await expect(page.getByText('Oh, sorry, something went wrong')).toHaveCount(0);

    // The wallet list also renders for a logged-out visitor, so it does not prove the session
    // survived. Reload the guarded account page from the browser's stored token: it must not
    // redirect to /login, and the user data the real API returns must belong to this wallet.
    const userResponsePromise = page.waitForResponse(
      (response) => response.request().method() === 'GET' && /\/v[12]\/user$/.test(new URL(response.url()).pathname),
      { timeout: 20000 },
    );
    await page.goto('/account');
    const userResponse = await userResponsePromise;
    expect(userResponse.ok(), `GET /v2/user returned ${userResponse.status()}`).toBe(true);
    const account = (await userResponse.json()) as { addresses?: Array<{ address?: string }> };
    expect(
      account.addresses?.map((entry) => entry.address?.toLowerCase()),
      'the account API response must contain the signed-in wallet address',
    ).toContain(wallet.address.toLowerCase());

    await expect(page.getByText('Account', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Active address', { exact: true })).toBeVisible();
    await expect(page.getByText(wallet.address, { exact: false }).first()).toBeVisible();
    expect(normPath(new URL(page.url()).pathname)).toBe('/account');
  });

  // ---------------------------------------------------------------------------
  // /login/mail — ConnectMail form + real mail-login sequence
  // ---------------------------------------------------------------------------

  test('/login/mail mail form → confirmation → login link visits /buy → session on /connect', async ({ page }) => {
    test.setTimeout(90000);

    const email = testEmail('auth-mail');

    await page.goto('/login/mail');
    await page.waitForLoadState('networkidle');
    expect(normPath(new URL(page.url()).pathname)).toBe('/login/mail');

    // ConnectMail auto-selected: email field + Next.
    await expect(page.getByPlaceholder('example@mail.com')).toBeVisible({ timeout: 15000 });
    // The disabled mail-login action keeps its grey label in the wallet design.
    const disabledNext = page
      .locator('.dfx-wallet-shell .dfx-wallet-auth-content')
      .getByRole('button', { name: 'Next' });
    await expect(disabledNext).toBeVisible();
    await expect(disabledNext).toBeDisabled();
    await expect(disabledNext).toHaveCSS('color', 'rgb(116, 128, 149)');
    await page.getByPlaceholder('example@mail.com').fill(email);

    const mailPost = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth/mail';
    });
    await page.getByRole('button', { name: 'Next' }).click();
    const response = await mailPost;
    expect(response.ok(), `POST /v1/auth/mail returned ${response.status()}`).toBe(true);

    const sent: unknown = response.request().postDataJSON();
    if (sent === null || typeof sent !== 'object' || Array.isArray(sent)) {
      throw new Error('POST /v1/auth/mail body is not an object');
    }
    const redirectUri = (sent as { redirectUri?: unknown }).redirectUri;
    if (typeof redirectUri !== 'string') throw new Error('the login page should send redirectUri');
    expect(new URL(redirectUri).pathname).toBe('/buy');

    await expect(
      page.getByText('We have sent an email with further instructions to the address provided.', { exact: true }),
    ).toBeVisible({ timeout: 20000 });
    await expect(
      page.getByRole('region', { name: 'Log in to DFX' }).getByRole('button', { name: 'Back', exact: true }),
    ).toBeVisible();

    const row = await waitForRow<{ data: string }>(
      `SELECT n.data
       FROM notification n
       JOIN user_data ud ON ud.id = n."userDataId"
       WHERE ud.mail = $1 AND n.context = 'Login'
       ORDER BY n.id DESC LIMIT 1`,
      [email],
      20000,
    );
    // A mail session has no address. After the link lands on /buy, useAddressGuard sends it on to
    // /connect. Record main-frame paths so a pass still proves the link went through /buy.
    const visited: string[] = [];
    page.on('framenavigated', (frame) => {
      if (frame !== page.mainFrame()) return;
      visited.push(normPath(new URL(frame.url()).pathname));
    });
    await page.goto(loginUrlFromNotification(decryptPii(row.data)));

    await expect.poll(() => visited.includes('/buy'), { timeout: 30000 }).toBe(true);
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 30000 }).toBe('/connect');
    // The mail-login page may still be navigating; a destroyed context counts as "not yet" and the poll retries.
    await expect
      .poll(async () => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')).catch(() => null), {
        timeout: 20000,
      })
      .toBeTruthy();
    await page.waitForTimeout(3000);
    expect(normPath(new URL(page.url()).pathname)).toBe('/connect');

    await waitForRow<{ id: number; mail: string }>(`SELECT id, mail FROM user_data WHERE mail = $1`, [email], 20000);
  });

  // Back of the "mail sent" step (connect-mail.tsx goBack) navigates to the bare root; /login/mail has no query left to
  // clear, so the root follows rootLoginRedirect: the login card at /login, or the home screen with the switch off.
  test('/login/mail: Back after the mail was sent follows rootLoginRedirect', async ({ page }) => {
    test.setTimeout(60000);

    await page.goto('/login/mail');
    await page.waitForLoadState('networkidle');
    expect(normPath(new URL(page.url()).pathname)).toBe('/login/mail');

    await expect(page.getByPlaceholder('example@mail.com')).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder('example@mail.com').fill(testEmail('auth-mail-back'));

    const mailPost = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth/mail';
    });
    await page.getByRole('button', { name: 'Next' }).click();
    const response = await mailPost;
    expect(response.ok(), `POST /v1/auth/mail returned ${response.status()}`).toBe(true);

    await expect(
      page.getByText('We have sent an email with further instructions to the address provided.', { exact: true }),
    ).toBeVisible({ timeout: 20000 });
    expect(new URL(page.url()).search, 'no query is left on /login/mail, so the root is bare').toBe('');

    await page
      .getByRole('region', { name: 'Log in to DFX' })
      .getByRole('button', { name: 'Back', exact: true })
      .click();

    await expectSignedOutRoot(page);
  });

  // The header logo of /login/mail loads the root: shared/login.spec.ts.

  // An invitation link (?invite=<wallet name>) goes to the DFX API, which keeps it as a pending invite; the mail login
  // sends its key (and, on the page of the link, that wallet). The account the login creates belongs to the wallet's
  // referrer: a confirmed wallet invitation and the trade approval it brings, without any recommendation step of its
  // own. The referrer and the invitation wallet are the starting state.
  test('/login/mail?invite=… makes the new account an invitation of the wallet referrer', async ({ page }) => {
    test.setTimeout(90000);

    const { referrer, walletName } = await createInvitationWallet('invite-referrer');
    if (!(await pendingInviteOn(page, walletName, referrer))) return;

    const email = testEmail('auth-invite');
    await page.goto(`/login/mail?invite=${encodeURIComponent(walletName)}`);
    await expect(page.getByPlaceholder('example@mail.com')).toBeVisible({ timeout: 15000 });
    await expect.poll(() => new URL(page.url()).searchParams.get('invite')).toBeNull();
    const inviteKey = await expectInviteKey(page);
    await page.getByPlaceholder('example@mail.com').fill(email);

    const mailPost = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth/mail';
    });
    await page.getByRole('button', { name: 'Next' }).click();
    const response = await mailPost;
    expect(response.ok(), `POST /v1/auth/mail returned ${response.status()}`).toBe(true);
    const body = response.request().postDataJSON() as { wallet?: unknown; inviteKey?: unknown };
    expect(body.wallet).toBe(walletName);
    expect(body.inviteKey).toBe(inviteKey);

    const row = await waitForRow<{ data: string }>(
      `SELECT n.data
       FROM notification n
       JOIN user_data ud ON ud.id = n."userDataId"
       WHERE ud.mail = $1 AND n.context = 'Login'
       ORDER BY n.id DESC LIMIT 1`,
      [email],
      20000,
    );
    await page.goto(loginUrlFromNotification(decryptPii(row.data)));
    await expect
      .poll(async () => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')).catch(() => null), {
        timeout: 30000,
      })
      .toBeTruthy();
    // the opened mail link has redeemed the invite: the mail-login return finds it redeemed and deletes the key
    await expect.poll(() => storedInviteKey(page), { timeout: 20000 }).toBeNull();
    expect(await storedInvite(page)).toBeUndefined();

    const account = await waitForRow<{ id: number }>(`SELECT id FROM user_data WHERE mail = $1`, [email], 20000);
    trackRow('user_data', account.id);
    // a mail login creates an account without a wallet, so without a user
    await expectWalletInvitation(account.id, referrer.userDataId, false);
  });

  // A partner wallet that launches the app with address and signature after the visitor opened an invitation link
  // signs the new account up with the key of the pending invite: the DFX API takes the invitation wallet, and the
  // account is the referrer's confirmed wallet invitation. The key outlives the launch until that sign-up.
  test('an address launch after an invitation link signs the new account up as an invitation of the referrer', async ({
    page,
  }) => {
    test.setTimeout(90000);

    const { referrer, walletName } = await createInvitationWallet('invite-launch-referrer');
    if (!(await pendingInviteOn(page, walletName, referrer))) return;

    await page.goto(`/?invite=${encodeURIComponent(walletName)}`);
    await page.waitForLoadState('networkidle');
    const inviteKey = await expectInviteKey(page);

    const visitor = ethers.Wallet.createRandom();
    const signature = await loginSignature({
      address: visitor.address,
      privateKey: visitor.privateKey,
      mnemonic: visitor.mnemonic.phrase,
    });
    const signUp = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth';
    });
    await page.goto(`/?address=${encodeURIComponent(visitor.address)}&signature=${encodeURIComponent(signature)}`);
    const response = await signUp;
    expect(response.ok(), `POST /v1/auth returned ${response.status()}`).toBe(true);
    const body = response.request().postDataJSON() as { wallet?: unknown; inviteKey?: unknown };
    expect(body.inviteKey).toBe(inviteKey);
    // the invite itself was never kept on the device
    expect(body.wallet).toBeUndefined();
    // the sign-up has redeemed the invite: the device deletes the key
    await expect.poll(() => storedInviteKey(page), { timeout: 20000 }).toBeNull();

    const user = await waitForRow<{ userDataId: number }>(
      `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
      [visitor.address],
      20000,
    );
    trackRow('user_data', user.userDataId);
    await expectWalletInvitation(user.userDataId, referrer.userDataId);
  });

  // The DFX API keeps the invite until the first sign-in: that sign-up redeems it, and after a logout the next
  // sign-up on the same device carries no invitation any more.
  test('the first sign-up after an invitation link redeems it, and the next one after a logout carries none', async ({
    page,
  }) => {
    test.setTimeout(120000);

    const { referrer, walletName } = await createInvitationWallet('invite-logout-referrer');
    if (!(await pendingInviteOn(page, walletName, referrer))) return;
    await page.goto(`/?invite=${encodeURIComponent(walletName)}`);
    await page.waitForLoadState('networkidle');
    const inviteKey = await expectInviteKey(page);

    const first = await launchVisitor(page);
    expect(first.inviteKey).toBe(inviteKey);
    trackRow('user_data', first.userDataId);
    await expectWalletInvitation(first.userDataId, referrer.userDataId);
    await expect.poll(() => storedInviteKey(page), { timeout: 20000 }).toBeNull();

    await page.locator('div.absolute.right-4').click();
    await page.getByRole('button', { name: 'Logout' }).click();
    await expect
      .poll(async () => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')), { timeout: 15000 })
      .toBeFalsy();
    expect(await storedInvite(page)).toBeUndefined();
    expect(await storedInviteKey(page)).toBeNull();

    const second = await launchVisitor(page);
    expect(second.wallet).toBeUndefined();
    expect(second.inviteKey).toBeUndefined();
    trackRow('user_data', second.userDataId);
    const recommendations = await queryRows<{ id: number }>(
      `SELECT id FROM recommendation WHERE "recommendedId" = $1`,
      [second.userDataId],
    );
    expect(recommendations).toEqual([]);
  });

  // A link with invite, address and signature at once: the launch sign-up starts while the app is still handing the
  // invite to the DFX API, waits for the key and sends it; the sign-up redeems the invite, and after a logout the next
  // sign-up carries none.
  test('a link with invite, address and signature signs up with the key of the invite and redeems it', async ({
    page,
  }) => {
    test.setTimeout(120000);

    const { referrer, walletName } = await createInvitationWallet('invite-one-link-referrer');
    if (!(await pendingInviteOn(page, walletName, referrer))) return;
    const visitor = ethers.Wallet.createRandom();
    const signature = await loginSignature({
      address: visitor.address,
      privateKey: visitor.privateKey,
      mnemonic: visitor.mnemonic.phrase,
    });
    const registration = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth/invite';
    });
    const signUp = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth';
    });
    await page.goto(
      `/?invite=${encodeURIComponent(walletName)}&address=${encodeURIComponent(visitor.address)}` +
        `&signature=${encodeURIComponent(signature)}`,
    );
    const registered = await registration;
    expect(registered.ok(), `POST /v1/auth/invite returned ${registered.status()}`).toBe(true);
    const { key } = (await registered.json()) as { key: string };
    const response = await signUp;
    expect(response.ok(), `POST /v1/auth returned ${response.status()}`).toBe(true);
    const body = response.request().postDataJSON() as { wallet?: unknown; inviteKey?: unknown };
    expect(body.inviteKey).toBe(key);
    expect(body.wallet).toBe(walletName);
    // the sign-up has redeemed the invite: the device deletes the key
    await expect.poll(() => storedInviteKey(page), { timeout: 20000 }).toBeNull();
    expect(await storedInvite(page)).toBeUndefined();

    const user = await waitForRow<{ userDataId: number }>(
      `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
      [visitor.address],
      20000,
    );
    trackRow('user_data', user.userDataId);
    await expectWalletInvitation(user.userDataId, referrer.userDataId);

    await page.locator('div.absolute.right-4').click();
    await page.getByRole('button', { name: 'Logout' }).click();
    await expect
      .poll(async () => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')), { timeout: 15000 })
      .toBeFalsy();

    const second = await launchVisitor(page);
    expect(second.wallet).toBeUndefined();
    expect(second.inviteKey).toBeUndefined();
    trackRow('user_data', second.userDataId);
    const recommendations = await queryRows<{ id: number }>(
      `SELECT id FROM recommendation WHERE "recommendedId" = $1`,
      [second.userDataId],
    );
    expect(recommendations).toEqual([]);
  });

  // SEC-275: a logout ends the invitation. The key of a link opened while another account was signed in does not
  // reach the next account that signs up on the same device. The pending invite follows the DFX API's switch
  // pendingInvite (GET /v1/auth/invite/config; pendingInviteOn proves its off position).
  test('a logout ends a pending invite, so the next sign-up on the device carries none', async ({ page }) => {
    test.setTimeout(120000);

    const { referrer, walletName } = await createInvitationWallet('invite-key-logout-referrer');
    if (!(await pendingInviteOn(page, walletName, referrer))) return;
    const signedIn = await launchVisitor(page);
    trackRow('user_data', signedIn.userDataId);

    // a link opened while signed in keeps its key until the session changes
    await page.goto(`/?invite=${encodeURIComponent(walletName)}`);
    await page.waitForLoadState('networkidle');
    await expectInviteKey(page);

    await page.locator('div.absolute.right-4').click();
    await page.getByRole('button', { name: 'Logout' }).click();
    await expect
      .poll(async () => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')), { timeout: 15000 })
      .toBeFalsy();
    await expect.poll(() => storedInviteKey(page), { timeout: 15000 }).toBeNull();
    expect(await storedInvite(page)).toBeUndefined();

    const next = await launchVisitor(page);
    expect(next.inviteKey).toBeUndefined();
    expect(next.wallet).toBeUndefined();
    trackRow('user_data', next.userDataId);
    const recommendations = await queryRows<{ id: number }>(
      `SELECT id FROM recommendation WHERE "recommendedId" = $1`,
      [next.userDataId],
    );
    expect(recommendations).toEqual([]);
  });

  // A later link that names another wallet does not take the place of the invitation: the mail login sends the key of
  // the pending invite, whose invitation wallet the DFX API takes in place of the link's wallet.
  test('a later link with another wallet keeps the invitation at the mail login', async ({ page }) => {
    test.setTimeout(90000);

    const { referrer, walletName } = await createInvitationWallet('invite-later-link-referrer');
    if (!(await pendingInviteOn(page, walletName, referrer))) return;
    await page.goto(`/?invite=${encodeURIComponent(walletName)}`);
    await page.waitForLoadState('networkidle');
    const inviteKey = await expectInviteKey(page);

    const email = testEmail('auth-invite-later-link');
    await page.goto('/login/mail?wallet=E2E-Other-Wallet');
    await page.waitForLoadState('networkidle');
    await expect(page.getByPlaceholder('example@mail.com')).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder('example@mail.com').fill(email);
    const mailPost = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth/mail';
    });
    await page.getByRole('button', { name: 'Next' }).click();
    const response = await mailPost;
    expect(response.ok(), `POST /v1/auth/mail returned ${response.status()}`).toBe(true);
    const body = response.request().postDataJSON() as { wallet?: unknown; inviteKey?: unknown };
    expect(body.inviteKey).toBe(inviteKey);
    expect(body.wallet).toBe('E2E-Other-Wallet');

    const account = await waitForRow<{ id: number }>(`SELECT id FROM user_data WHERE mail = $1`, [email], 20000);
    trackRow('user_data', account.id);
  });

  // The control of the case above: an existing customer without another referrer, trades or recommendation takes the
  // invitation of the link at the mail login, the same as a new account.
  test('an existing customer without a referrer becomes an invitation when signing in through an invitation link', async ({
    page,
  }) => {
    test.setTimeout(90000);

    const { referrer, walletName } = await createInvitationWallet('invite-existing-plain-referrer');
    if (!(await pendingInviteOn(page, walletName, referrer))) return;
    const customer = await createUser({ tag: 'invite-existing-plain-customer', language: 'EN' });

    await signInByMailThroughInvitation(page, walletName, required(customer.mail, 'existing customer mail'));

    await expectWalletInvitation(customer.userDataId, referrer.userDataId);
  });

  // An existing customer that already trades keeps its own standing: no invitation and no ref code of the wallet. The
  // buy volume is starting state written by SQL.
  test('an existing customer with trades is not taken over when signing in through an invitation link', async ({
    page,
  }) => {
    test.setTimeout(90000);

    const { referrer, walletName } = await createInvitationWallet('invite-trading-referrer');
    if (!(await pendingInviteOn(page, walletName, referrer))) return;
    const customer = await createUser({ tag: 'invite-trading-customer', language: 'EN' });
    const before = required(
      await queryOne<{ usedRef: string }>(`SELECT "usedRef" AS "usedRef" FROM "user" WHERE id = $1`, [customer.userId]),
      'trading customer user',
    ).usedRef;
    await withDb(async (client) => {
      await client.query(`UPDATE user_data SET "buyVolume" = 1000 WHERE id = $1`, [customer.userDataId]);
    });

    await signInByMailThroughInvitation(page, walletName, required(customer.mail, 'existing customer mail'));

    const recommendations = await queryRows<{ id: number }>(
      `SELECT id FROM recommendation WHERE "recommendedId" = $1`,
      [customer.userDataId],
    );
    expect(recommendations).toEqual([]);
    const user = await queryOne<{ usedRef: string }>(`SELECT "usedRef" AS "usedRef" FROM "user" WHERE id = $1`, [
      customer.userId,
    ]);
    expect(user?.usedRef).toBe(before);
  });

  // An existing customer that already has another referrer keeps it: the invitation link sends the invitation wallet,
  // and the API gives the account neither the invitation nor the wallet's ref code. The other referrer's code on the
  // customer's user is starting state written by SQL.
  test('an existing customer with another referrer keeps it when signing in through an invitation link', async ({
    page,
  }) => {
    test.setTimeout(90000);

    const { referrer, walletName } = await createInvitationWallet('invite-existing-referrer');
    if (!(await pendingInviteOn(page, walletName, referrer))) return;
    const otherReferrer = await createUser({ tag: 'invite-other-referrer', language: 'EN' });
    const otherRef = required(
      await queryOne<{ ref: string | null }>(`SELECT ref FROM "user" WHERE id = $1`, [otherReferrer.userId]),
      'other referrer user',
    ).ref;
    const customer = await createUser({ tag: 'invite-existing-customer', language: 'EN' });
    const email = required(customer.mail, 'existing customer mail');
    const customerRef = otherRef ?? `e2e-${otherReferrer.userId}`;
    await withDb(async (client) => {
      await client.query(`UPDATE "user" SET ref = $1 WHERE id = $2`, [customerRef, otherReferrer.userId]);
      await client.query(`UPDATE "user" SET "usedRef" = $1 WHERE id = $2`, [customerRef, customer.userId]);
    });

    await signInByMailThroughInvitation(page, walletName, email);

    const recommendations = await queryRows<{ id: number }>(
      `SELECT id FROM recommendation WHERE "recommendedId" = $1`,
      [customer.userDataId],
    );
    expect(recommendations).toEqual([]);
    const user = await queryOne<{ usedRef: string }>(`SELECT "usedRef" AS "usedRef" FROM "user" WHERE id = $1`, [
      customer.userId,
    ]);
    expect(user?.usedRef).toBe(customerRef);
  });

  // A mail login leaves the page and returns as a new launch with a session. The partner redirect-uri
  // the visitor arrived with must survive that round trip, so the order can still be handed back.
  test('/login/mail keeps the partner redirect-uri through the mail-login return', async ({ page }) => {
    test.setTimeout(90000);

    const email = testEmail('auth-mail-redirect');

    await page.goto('/login/mail?redirect-uri=' + encodeURIComponent(PARTNER_RETURN_URI));
    await page.waitForFunction(
      (expected) => window.sessionStorage.getItem('dfx.srv.redirectUri') === expected,
      PARTNER_RETURN_URI,
      { timeout: 15000 },
    );

    await expect(page.getByPlaceholder('example@mail.com')).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder('example@mail.com').fill(email);

    const mailPost = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth/mail';
    });
    await page.getByRole('button', { name: 'Next' }).click();
    const response = await mailPost;
    expect(response.ok(), `POST /v1/auth/mail returned ${response.status()}`).toBe(true);

    const sent: unknown = response.request().postDataJSON();
    if (sent === null || typeof sent !== 'object' || Array.isArray(sent)) {
      throw new Error('POST /v1/auth/mail body is not an object');
    }
    const redirectUri = (sent as { redirectUri?: unknown }).redirectUri;
    if (typeof redirectUri !== 'string') throw new Error('the login page should send redirectUri');
    const callback = new URL(redirectUri);
    expect(callback.pathname).toBe('/buy');
    expect(callback.searchParams.get('redirect-uri')).toBe(PARTNER_RETURN_URI);

    const row = await waitForRow<{ data: string }>(
      `SELECT n.data
       FROM notification n
       JOIN user_data ud ON ud.id = n."userDataId"
       WHERE ud.mail = $1 AND n.context = 'Login'
       ORDER BY n.id DESC LIMIT 1`,
      [email],
      20000,
    );
    await page.goto(loginUrlFromNotification(decryptPii(row.data)));

    // The return is a new launch with a session: the boot clear ran, and the callback's redirect-uri
    // stored the partner target again. The mail-login page may still be navigating; a destroyed context
    // counts as "not yet" and the poll retries.
    await expect
      .poll(async () => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')).catch(() => null), {
        timeout: 30000,
      })
      .toBeTruthy();
    await page.waitForFunction(
      (expected) => window.sessionStorage.getItem('dfx.srv.redirectUri') === expected,
      PARTNER_RETURN_URI,
      { timeout: 15000 },
    );

    // Visitor-visible: the home screen still offers the way back, and it leads to the partner.
    await page.goto('/');
    const back = headerBackButton(page);
    await expect(back).toBeVisible({ timeout: 15000 });
    await back.click();
    await page.waitForURL((url) => url.href === PARTNER_RETURN_URI, { timeout: 15000 });
  });

  // A mail login opened from the home screen has no login target, so its callback goes to /account.
  test('mail login from the home screen keeps the partner redirect-uri through the return', async ({ page }) => {
    test.setTimeout(90000);

    const email = testEmail('auth-mail-home-redirect');

    await page.goto('/?mode=login&redirect-uri=' + encodeURIComponent(PARTNER_RETURN_URI));
    await page.waitForFunction(
      (expected) => window.sessionStorage.getItem('dfx.srv.redirectUri') === expected,
      PARTNER_RETURN_URI,
      { timeout: 15000 },
    );

    await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 15000 });
    await page.locator('[data-dfx-tile="login-with-mail"]').first().click();

    await expect(page.getByPlaceholder('example@mail.com')).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder('example@mail.com').fill(email);

    const mailPost = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth/mail';
    });
    await page.getByRole('button', { name: 'Next' }).click();
    const response = await mailPost;
    expect(response.ok(), `POST /v1/auth/mail returned ${response.status()}`).toBe(true);

    const sent: unknown = response.request().postDataJSON();
    if (sent === null || typeof sent !== 'object' || Array.isArray(sent)) {
      throw new Error('POST /v1/auth/mail body is not an object');
    }
    const redirectUri = (sent as { redirectUri?: unknown }).redirectUri;
    if (typeof redirectUri !== 'string') throw new Error('the login page should send redirectUri');
    const callback = new URL(redirectUri);
    expect(callback.pathname).toBe('/account');
    expect(callback.searchParams.get('redirect-uri')).toBe(PARTNER_RETURN_URI);

    const row = await waitForRow<{ data: string }>(
      `SELECT n.data
       FROM notification n
       JOIN user_data ud ON ud.id = n."userDataId"
       WHERE ud.mail = $1 AND n.context = 'Login'
       ORDER BY n.id DESC LIMIT 1`,
      [email],
      20000,
    );
    await page.goto(loginUrlFromNotification(decryptPii(row.data)));

    // The return is a new launch with a session: the boot clear ran, and the callback's redirect-uri
    // stored the partner target again. The mail-login page may still be navigating; a destroyed context
    // counts as "not yet" and the poll retries.
    await expect
      .poll(async () => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')).catch(() => null), {
        timeout: 30000,
      })
      .toBeTruthy();
    await page.waitForFunction(
      (expected) => window.sessionStorage.getItem('dfx.srv.redirectUri') === expected,
      PARTNER_RETURN_URI,
      { timeout: 15000 },
    );

    // Visitor-visible: the home screen still offers the way back, and it leads to the partner.
    await page.goto('/');
    const back = headerBackButton(page);
    await expect(back).toBeVisible({ timeout: 15000 });
    await back.click();
    await page.waitForURL((url) => url.href === PARTNER_RETURN_URI, { timeout: 15000 });
  });

  // The mail client often opens the link in a new tab, which starts with an empty sessionStorage, so there the
  // partner redirect-uri can only come from the callback.
  test('/login/mail keeps the partner redirect-uri when the login link opens in a new tab', async ({ page }) => {
    test.setTimeout(90000);

    const email = testEmail('auth-mail-tab-redirect');

    await page.goto('/login/mail?redirect-uri=' + encodeURIComponent(PARTNER_RETURN_URI));
    await page.waitForFunction(
      (expected) => window.sessionStorage.getItem('dfx.srv.redirectUri') === expected,
      PARTNER_RETURN_URI,
      { timeout: 15000 },
    );

    await expect(page.getByPlaceholder('example@mail.com')).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder('example@mail.com').fill(email);

    const mailPost = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth/mail';
    });
    await page.getByRole('button', { name: 'Next' }).click();
    const response = await mailPost;
    expect(response.ok(), `POST /v1/auth/mail returned ${response.status()}`).toBe(true);

    const row = await waitForRow<{ data: string }>(
      `SELECT n.data
       FROM notification n
       JOIN user_data ud ON ud.id = n."userDataId"
       WHERE ud.mail = $1 AND n.context = 'Login'
       ORDER BY n.id DESC LIMIT 1`,
      [email],
      20000,
    );

    const next = await page.context().newPage();
    try {
      await isolateFromExternalHosts(next);
      await next.goto(loginUrlFromNotification(decryptPii(row.data)));
      // The mail-login page may still be navigating; a destroyed context counts as "not yet" and the poll retries.
      const nextToken = () =>
        next.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')).catch(() => null);
      await expect.poll(nextToken, { timeout: 30000 }).toBeTruthy();
      await next.waitForFunction(
        (expected) => window.sessionStorage.getItem('dfx.srv.redirectUri') === expected,
        PARTNER_RETURN_URI,
        { timeout: 15000 },
      );

      // Visitor-visible: the home screen of the new tab offers the way back, and it leads to the partner.
      await next.goto('/');
      const back = headerBackButton(next);
      await expect(back).toBeVisible({ timeout: 15000 });
      await back.click();
      await next.waitForURL((url) => url.href === PARTNER_RETURN_URI, { timeout: 15000 });
    } finally {
      await next.close();
    }
  });

  // ---------------------------------------------------------------------------
  // /mail-login
  // ---------------------------------------------------------------------------

  // /mail-login without otp: shared/email-links.spec.ts.

  test('/mail-login?otp=… completes browser redirect into a session', async ({ page }) => {
    test.setTimeout(90000);

    const email = testEmail('auth-mail-otp');
    // Trigger login mail via API so we can read the raw OTP before the redirect exchange consumes it.
    await requestMailLogin(email);

    const row = await waitForRow<{ data: string }>(
      `SELECT n.data
       FROM notification n
       JOIN user_data ud ON ud.id = n."userDataId"
       WHERE ud.mail = $1 AND n.context = 'Login'
       ORDER BY n.id DESC LIMIT 1`,
      [email],
      20000,
    );

    let otp: string | null = null;
    const parsed = JSON.parse(decryptPii(row.data)) as { texts?: Array<{ params?: { url?: string } }> };
    for (const entry of parsed.texts ?? []) {
      const url = entry?.params?.url;
      if (typeof url === 'string') {
        try {
          otp = new URL(url, process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test').searchParams.get('otp');
          if (otp) break;
        } catch {
          /* next */
        }
      }
    }
    expect(otp, 'OTP should be extractable from Login notification').toBeTruthy();

    await page.goto(
      `/mail-login?otp=${encodeURIComponent(required(otp, 'OTP must be extractable from the Login notification'))}`,
    );
    // Full window.location navigation after GET /auth/mail/redirect — land on /account (default).
    await page.waitForURL((url) => normPath(url.pathname) === '/account' || url.searchParams.has('session'), {
      timeout: 30000,
    });
    await page.waitForLoadState('networkidle');

    // Session must be established (either via redirect query handling or already applied). The page may
    // still be navigating; a destroyed context counts as "not yet" and the poll retries.
    await expect
      .poll(async () => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')).catch(() => null), {
        timeout: 20000,
      })
      .toBeTruthy();

    await waitForRow<{ id: number }>(`SELECT id FROM user_data WHERE mail = $1`, [email], 15000);
  });

  // ---------------------------------------------------------------------------
  // /error — only the texts of the API's mail-login redirect are shown from the URL
  // ---------------------------------------------------------------------------

  // The API answers an unknown or used login link with a redirect to /error?msg=Login%20link%20expired.
  // The error screen shows that known text as the app's own translation; this runs the real redirect.
  test('/mail-login with an unknown otp shows the API reason on the error screen', async ({ page }) => {
    await page.goto('/mail-login?otp=e2e-unknown-mail-login-code');

    await page.waitForURL((url) => normPath(url.pathname) === '/error', { timeout: 30000 });
    await expect(page.getByText('Oh, sorry, something went wrong', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Login link expired', { exact: true })).toBeVisible();
    await expect(page.getByText(/Please return to the previous page/)).toHaveCount(0);
  });

  // The cases of /error stay ci only: the error screen reports the message it shows to the API
  // (POST /v1/log/clientError, src/screens/error.screen.tsx), a write; and for an unknown code the API answers the case
  // above with a redirect to its own frontend address, which a run against the local stand-in cannot follow.

  // The three texts the API's mail-login redirect puts into /error?msg=; each is shown to the visitor.
  for (const known of ['Login link expired', 'User data is merged', 'The country of IP address is not allowed']) {
    test(`/error with the API text "${known}" shows that text`, async ({ page }) => {
      await page.goto(`/error?msg=${encodeURIComponent(known)}`);

      await expect(page.getByText('Oh, sorry, something went wrong', { exact: true })).toBeVisible({ timeout: 15000 });
      await expect(page.getByText(known, { exact: true })).toBeVisible();
      await expect(page.getByText(/Please return to the previous page/)).toHaveCount(0);
    });
  }

  // Anyone can link to /error?msg=…; a text the app does not own must never be shown as the error.
  test('/error with a foreign message shows the generic text, not the message', async ({ page }) => {
    const foreign = 'Your account is locked. Call +41 00 000 00 00 to unlock it.';
    await page.goto(`/error?msg=${encodeURIComponent(foreign)}`);

    await expect(page.getByText('Oh, sorry, something went wrong', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/Please return to the previous page/)).toBeVisible();
    await expect(page.getByText(foreign)).toHaveCount(0);
    await expect(page.getByText(/account is locked/)).toHaveCount(0);
  });

  // ---------------------------------------------------------------------------
  // /2fa — kyc-code / mail branch for customer accounts
  // ---------------------------------------------------------------------------

  test('/2fa mail branch: enter emailed code and create TfaLog', async ({ page }) => {
    test.setTimeout(90000);

    const user = await createUser({ tag: 'auth-2fa-ok', language: 'EN' });

    await openScreen(page, '/2fa', user.jwt);

    await expect(page.getByText('2FA', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(
      page.getByText('We have emailed you a 6-digit code. Please enter it here.', { exact: true }),
    ).toBeVisible({ timeout: 20000 });
    // Mail branch: no authenticator QR / "Authenticator code" path.
    await expect(page.getByPlaceholder('Authenticator code')).toHaveCount(0);
    await expect(page.getByPlaceholder('Email code')).toBeVisible();

    const code = await waitForVerificationCode(user.userDataId, 'VerificationMail');
    await page.getByPlaceholder('Email code').fill(code);
    await page.getByRole('button', { name: 'Next' }).click();

    await waitForRow<{ id: number }>(
      `SELECT id FROM kyc_log WHERE "userDataId" = $1 AND type = 'TfaLog' ORDER BY id DESC LIMIT 1`,
      [user.userDataId],
      20000,
    );
  });

  test('/2fa wrong code shows invalid error and does not create TfaLog', async ({ page }) => {
    test.setTimeout(90000);

    const user = await createUser({ tag: 'auth-2fa-bad', language: 'EN' });
    await openScreen(page, '/2fa', user.jwt);

    await expect(page.getByPlaceholder('Email code')).toBeVisible({ timeout: 20000 });
    const realCode = await waitForVerificationCode(user.userDataId, 'VerificationMail');
    // Guaranteed wrong: flip last digit of the real 6-digit code.
    const wrong = realCode.slice(0, 5) + (realCode[5] === '0' ? '1' : '0');

    const before = await queryOne<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM kyc_log WHERE "userDataId" = $1 AND type = 'TfaLog'`,
      [user.userDataId],
    );
    expect(Number(before?.c ?? 0)).toBe(0);

    await page.getByPlaceholder('Email code').fill(wrong);
    await page.getByRole('button', { name: 'Next' }).click();

    await expect(page.getByText('Invalid or expired code', { exact: true })).toBeVisible({ timeout: 15000 });

    const after = await queryOne<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM kyc_log WHERE "userDataId" = $1 AND type = 'TfaLog'`,
      [user.userDataId],
    );
    expect(Number(after?.c ?? 0)).toBe(0);
  });

  // An account without mail is on the app branch of /2fa. With an authenticator already enrolled, the API answers the
  // setup with the code TFA_ALREADY_SET_UP; the screen shows no error and asks for the authenticator code, which the
  // API verifies against the enrolled secret.
  test('/2fa app branch with an enrolled authenticator: no error, the authenticator code creates a TfaLog', async ({
    page,
  }) => {
    test.setTimeout(90000);

    const user = await createUser({ tag: 'auth-2fa-app', language: 'EN' });
    // Starting state: an account without mail whose authenticator is enrolled (the TOTP secret a former setup stored).
    await queryRows(`UPDATE user_data SET mail = NULL, "totpSecret" = $2 WHERE id = $1`, [
      user.userDataId,
      E2E_TOTP_SECRET,
    ]);

    await openScreen(page, '/2fa', user.jwt);

    await expect(
      page.getByText('Enter the 6-digit dynamic code from your authenticator app', { exact: true }),
    ).toBeVisible({ timeout: 20000 });
    await expect(page.getByPlaceholder('Authenticator code')).toBeVisible();
    // no new enrollment is offered, and the refused setup shows no error
    await expect(page.getByText('Set up the 2FA authenticator')).toHaveCount(0);
    await expect(page.getByText('2FA already set up')).toHaveCount(0);

    await page.getByPlaceholder('Authenticator code').fill(totpCode(E2E_TOTP_SECRET));
    await page.getByRole('button', { name: 'Next' }).click();

    await waitForRow<{ id: number }>(
      `SELECT id FROM kyc_log WHERE "userDataId" = $1 AND type = 'TfaLog' ORDER BY id DESC LIMIT 1`,
      [user.userDataId],
      20000,
    );
    const stored = await queryOne<{ totpSecret: string }>(
      `SELECT "totpSecret" AS "totpSecret" FROM user_data WHERE id = $1`,
      [user.userDataId],
    );
    expect(stored?.totpSecret, 'the enrolled secret is never replaced').toBe(E2E_TOTP_SECRET);
  });

  // ---------------------------------------------------------------------------
  // /account-merge
  // ---------------------------------------------------------------------------

  // /account-merge with a code the API does not know: shared/email-links.spec.ts.

  /** Lets B request A's mail after 2FA — the way the product creates a merge request — and returns its code. */
  async function requestMerge(
    page: Page,
    tag: string,
    beforeRequest: (slaveId: number) => Promise<void> = () => Promise.resolve(),
  ) {
    const mailA = e2eMail(`${tag}-master`);
    const mailB = e2eMail(`${tag}-slave`);
    const userA = await createUser({ tag: `${tag}-a`, mail: mailA, language: 'EN' });
    const userB = await createUser({ tag: `${tag}-b`, mail: mailB, language: 'EN' });
    await beforeRequest(userB.userDataId);

    await openScreen(page, '/2fa', userB.jwt);
    await completeMail2faOnPage(page, userB.userDataId);

    await page.goto('/account/mail');
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('textbox', { name: 'Email address' })).toBeVisible({
      timeout: 20000,
    });

    const mailInput = page.getByRole('textbox', { name: 'Email address' });
    await mailInput.fill(mailA);
    await page.getByRole('button', { name: 'Save' }).click();

    await expect(page.getByText('It looks like you already have an account with DFX.')).toBeVisible({
      timeout: 20000,
    });

    const mergeRow = await waitForRow<{ code: string }>(
      `SELECT code FROM account_merge
       WHERE "masterId" = $1 AND "slaveId" = $2
       ORDER BY id DESC LIMIT 1`,
      [userA.userDataId, userB.userDataId],
      20000,
    );
    expect(mergeRow.code).toBeTruthy();

    return { userA, userB, code: mergeRow.code };
  }

  /** Opens the confirmation link and checks that the page only previewed the request: nothing merged or rejected. */
  async function openPreview(page: Page, code: string, slaveId: number) {
    await page.goto(`/account-merge?otp=${encodeURIComponent(code)}`);

    await expect(page.getByRole('heading', { name: 'Account merge request', exact: true })).toBeVisible({
      timeout: 30000,
    });
    await expect(page.getByText(/will be added to the account .+:$/)).toBeVisible();
    await expect(page.getByText('Both accounts use the same email address.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add wallet address', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Reject wallet address', exact: true })).toBeEnabled();

    const untouched = await queryOne<{ isCompleted: boolean; rejectedAt: Date | null }>(
      `SELECT "isCompleted" AS "isCompleted", "rejectedAt" AS "rejectedAt" FROM account_merge
       WHERE code = $1`,
      [code],
    );
    expect(untouched).toEqual({ isCompleted: false, rejectedAt: null });

    const slave = await queryOne<{ status: string }>(`SELECT status FROM user_data WHERE id = $1`, [slaveId]);
    expect(slave?.status).not.toBe('Merged');
  }

  test('/account-merge?otp=… previews, then adds the wallet address on the click (UI + Postgres)', async ({ page }) => {
    test.setTimeout(120000);

    const { userA, userB, code } = await requestMerge(page, 'merge');
    await openPreview(page, code, userB.userDataId);

    // The same link open in a second tab, still showing the preview when the first tab adds the address.
    const secondTab = await page.context().newPage();
    await secondTab.goto(`/account-merge?otp=${encodeURIComponent(code)}`);
    await expect(secondTab.getByRole('button', { name: 'Add wallet address', exact: true })).toBeEnabled({
      timeout: 30000,
    });

    await page.getByRole('button', { name: 'Add wallet address', exact: true }).click();

    await expect(page.getByText('Wallet address added', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByText('You can now access your account.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'My account' })).toBeVisible();

    // The code is used up: the second tab's click is refused and ends on a final state.
    await secondTab.getByRole('button', { name: 'Add wallet address', exact: true }).click();
    await expect(secondTab.getByText('Link already used', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(secondTab.getByRole('button', { name: 'Add wallet address', exact: true })).toHaveCount(0);
    await secondTab.close();

    // Opening the link again shows the completed request instead of the buttons.
    await page.goto(`/account-merge?otp=${encodeURIComponent(code)}`);
    await expect(page.getByText('Request already confirmed', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole('button', { name: 'Add wallet address', exact: true })).toHaveCount(0);

    const completed = await waitForRow<{ isCompleted: boolean }>(
      `SELECT "isCompleted" AS "isCompleted" FROM account_merge
       WHERE "masterId" = $1 AND "slaveId" = $2
       ORDER BY id DESC LIMIT 1`,
      [userA.userDataId, userB.userDataId],
      20000,
    );
    expect(completed.isCompleted).toBe(true);

    const slave = await waitForRow<{ status: string }>(
      `SELECT status FROM user_data WHERE id = $1 AND status = 'Merged'`,
      [userB.userDataId],
      20000,
    );
    expect(slave.status).toBe('Merged');
  });

  // The key is written to the added account in SQL: through the product a key opens an account of its own only. The
  // preview, the merge and the login with the key afterwards are real.
  test('/account-merge?otp=… names a login key, which opens the remaining account after the click (UI + Postgres)', async ({
    page,
  }) => {
    test.setTimeout(120000);
    // A DFX API without the key pair login (keyPairLoginOffered, recorded on the case) has no login key to name: the
    // answer of GET /v1/auth/invite/config proves that, and the case ends there.
    if (!(await keyPairLoginOffered())) return;
    const keyPair = generateKeyPairSync('ed25519');
    const publicKey = required(keyPair.publicKey.export({ format: 'jwk' }).x, 'the public key');

    const { userA, userB, code } = await requestMerge(page, 'merge-login-key', async (slaveId) => {
      const row = required(
        await queryOne<{ id: number }>(
          `INSERT INTO key_pair ("publicKey", "userDataId", created, updated) VALUES ($1, $2, NOW(), NOW()) RETURNING id`,
          [publicKey, slaveId],
        ),
        'the key_pair row',
      );
      trackRow('key_pair', row.id);
    });
    await openPreview(page, code, userB.userDataId);
    await expect(
      page.getByText(/^One of the two accounts has a login key\. Whoever holds this key can log in/),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Add wallet address', exact: true }).click();
    await expect(page.getByText('Wallet address added', { exact: true })).toBeVisible({ timeout: 30000 });

    async function post<T>(path: string, data: object): Promise<T> {
      const response = await fetch(`${process.env.E2E_API_URL ?? 'http://api:3000'}/v1/auth/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(data),
      });
      expect(response.status, `POST /v1/auth/${path}`).toBe(201);
      return (await response.json()) as T;
    }
    const { challenge, message } = await post<{ challenge: string; message: string }>('keyPair/challenge', {
      publicKey,
    });
    const signature = sign(null, Buffer.from(message, 'utf8'), keyPair.privateKey).toString('base64url');
    const { accessToken } = await post<{ accessToken: string }>('keyPair', { publicKey, challenge, signature });
    const session = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString('utf8')) as {
      account: number;
    };
    expect(session.account).toBe(userA.userDataId);
  });

  test('/account-merge?otp=… rejects the wallet address on the click and merges nothing (UI + Postgres)', async ({
    page,
  }) => {
    test.setTimeout(120000);

    const { userB, code } = await requestMerge(page, 'merge-reject');
    await openPreview(page, code, userB.userDataId);

    await page.getByRole('button', { name: 'Reject wallet address', exact: true }).click();

    await expect(page.getByText('Request rejected', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByText('Nothing was merged. The accounts stay separate.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add wallet address', exact: true })).toHaveCount(0);

    const rejected = await waitForRow<{ isCompleted: boolean }>(
      `SELECT "isCompleted" AS "isCompleted" FROM account_merge
       WHERE code = $1 AND "rejectedAt" IS NOT NULL`,
      [code],
      20000,
    );
    expect(rejected.isCompleted).toBe(false);

    const slave = await queryOne<{ status: string }>(`SELECT status FROM user_data WHERE id = $1`, [userB.userDataId]);
    expect(slave?.status).not.toBe('Merged');

    // The link is used up: opening it again shows the final state instead of the buttons.
    await page.goto(`/account-merge?otp=${encodeURIComponent(code)}`);
    await expect(page.getByText('Request rejected', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole('button', { name: 'Reject wallet address', exact: true })).toHaveCount(0);
  });

  /** The merge log rows of an account that carry the possible-abuse signal of a rejected request. */
  async function abuseSignals(userDataId: number): Promise<number> {
    const row = await queryOne<{ c: string }>(
      `SELECT COUNT(*) AS c FROM kyc_log
       WHERE "userDataId" = $1 AND type = 'MergeLog' AND comment LIKE 'Possible abuse:%'`,
      [userDataId],
    );
    return Number(row?.c ?? 0);
  }

  test('/account-merge?otp=…&action=reject only opens the prompt, rejects on the explicit click, one signal (UI + Postgres)', async ({
    page,
  }) => {
    test.setTimeout(120000);

    // the mail is read on a phone
    await page.setViewportSize({ width: 375, height: 812 });
    const { userA, userB, code } = await requestMerge(page, 'merge-reject-link');
    const rejectLink = `/account-merge?otp=${encodeURIComponent(code)}&action=reject`;

    // A mail scanner, a prefetch and repeated opens: the page only reads the request.
    for (let i = 0; i < 2; i++) {
      await page.goto(rejectLink);
      await expect(page.getByRole('button', { name: 'Reject request', exact: true })).toBeEnabled({ timeout: 30000 });
    }
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Account merge request', exact: true })).toBeVisible({
      timeout: 30000,
    });
    await expect(
      page.getByText('If you did not make this request, reject it. Never confirm it.', { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Review request', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Add wallet address', exact: true })).toHaveCount(0);

    // both buttons fit the phone width
    for (const name of ['Reject request', 'Review request']) {
      const box = await page.getByRole('button', { name, exact: true }).boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= 375).toBe(true);
    }

    const untouched = await queryOne<{ isCompleted: boolean; rejectedAt: Date | null }>(
      `SELECT "isCompleted" AS "isCompleted", "rejectedAt" AS "rejectedAt" FROM account_merge WHERE code = $1`,
      [code],
    );
    expect(untouched).toEqual({ isCompleted: false, rejectedAt: null });
    expect(await abuseSignals(userA.userDataId)).toBe(0);
    expect(await abuseSignals(userB.userDataId)).toBe(0);

    // the explicit final action, by keyboard
    await page.getByRole('button', { name: 'Reject request', exact: true }).focus();
    await page.keyboard.press('Enter');

    await expect(page.getByText('Request rejected', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByText('Nothing was merged. The accounts stay separate.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reject request', exact: true })).toHaveCount(0);

    const rejected = await waitForRow<{ isCompleted: boolean }>(
      `SELECT "isCompleted" AS "isCompleted" FROM account_merge WHERE code = $1 AND "rejectedAt" IS NOT NULL`,
      [code],
      20000,
    );
    expect(rejected.isCompleted).toBe(false);

    // B set A's mail, so B initiated the request: one signal on B, none on A, and no code or link in the log
    expect(await abuseSignals(userB.userDataId)).toBe(1);
    expect(await abuseSignals(userA.userDataId)).toBe(0);
    const logged = await queryRows<{ result: string; comment: string | null }>(
      `SELECT result, comment FROM kyc_log WHERE "userDataId" IN ($1, $2) AND type = 'MergeLog' AND result LIKE '%rejected%'`,
      [userA.userDataId, userB.userDataId],
    );
    expect(logged).toHaveLength(2);
    for (const { result, comment } of logged) {
      expect(`${result} ${comment ?? ''}`).not.toContain(code);
      expect(`${result} ${comment ?? ''}`).not.toMatch(/@|account-merge/);
    }

    // Opening either link again shows the rejected request: no confirmation, no second signal.
    await page.goto(rejectLink);
    await expect(page.getByText('Request rejected', { exact: true })).toBeVisible({ timeout: 30000 });
    await page.goto(`/account-merge?otp=${encodeURIComponent(code)}`);
    await expect(page.getByText('Request rejected', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole('button', { name: 'Add wallet address', exact: true })).toHaveCount(0);
    expect(await abuseSignals(userB.userDataId)).toBe(1);
    const slave = await queryOne<{ status: string }>(`SELECT status FROM user_data WHERE id = $1`, [userB.userDataId]);
    expect(slave?.status).not.toBe('Merged');
  });

  test('/account-merge?otp=…&action=reject leads to the review and confirms there only on the click (UI + Postgres)', async ({
    page,
  }) => {
    test.setTimeout(120000);

    const { userB, code } = await requestMerge(page, 'merge-reject-review');
    await page.goto(`/account-merge?otp=${encodeURIComponent(code)}&action=reject`);
    await page.getByRole('button', { name: 'Review request', exact: true }).click({ timeout: 30000 });

    await expect(page.getByRole('button', { name: 'Add wallet address', exact: true })).toBeEnabled({ timeout: 30000 });
    const untouched = await queryOne<{ isCompleted: boolean; rejectedAt: Date | null }>(
      `SELECT "isCompleted" AS "isCompleted", "rejectedAt" AS "rejectedAt" FROM account_merge WHERE code = $1`,
      [code],
    );
    expect(untouched).toEqual({ isCompleted: false, rejectedAt: null });

    await page.getByRole('button', { name: 'Add wallet address', exact: true }).click();
    await expect(page.getByText('Wallet address added', { exact: true })).toBeVisible({ timeout: 30000 });
    await waitForRow(`SELECT status FROM user_data WHERE id = $1 AND status = 'Merged'`, [userB.userDataId], 20000);
    expect(await abuseSignals(userB.userDataId)).toBe(0);
  });

  test('/account-merge?otp=… shows an expired request as final and merges nothing (UI + Postgres)', async ({
    page,
  }) => {
    test.setTimeout(120000);

    const { userB, code } = await requestMerge(page, 'merge-expired');
    // Starting state: the request's validity ran out before the visitor opens the link.
    await queryRows(`UPDATE account_merge SET expiration = NOW() - INTERVAL '1 minute' WHERE code = $1`, [code]);

    await page.goto(`/account-merge?otp=${encodeURIComponent(code)}`);

    await expect(page.getByText('Link expired', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByText('Nothing was merged. Please request the merge again.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add wallet address', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Reject wallet address', exact: true })).toHaveCount(0);

    const untouched = await queryOne<{ isCompleted: boolean; rejectedAt: Date | null }>(
      `SELECT "isCompleted" AS "isCompleted", "rejectedAt" AS "rejectedAt" FROM account_merge WHERE code = $1`,
      [code],
    );
    expect(untouched).toEqual({ isCompleted: false, rejectedAt: null });

    const slave = await queryOne<{ status: string }>(`SELECT status FROM user_data WHERE id = $1`, [userB.userDataId]);
    expect(slave?.status).not.toBe('Merged');
  });

  // The API refuses a click on a request that expired while its preview was open with the code MERGE_REQUEST_EXPIRED;
  // the page ends on the expired state for both buttons.
  test('/account-merge?otp=… ends on "Link expired" when the request expires while the preview is open (UI + Postgres)', async ({
    page,
  }) => {
    test.setTimeout(150000);

    const { userB, code } = await requestMerge(page, 'merge-expired-click');
    await openPreview(page, code, userB.userDataId);

    // The same link in a second tab, for the reject click.
    const rejectTab = await page.context().newPage();
    await rejectTab.goto(`/account-merge?otp=${encodeURIComponent(code)}`);
    await expect(rejectTab.getByRole('button', { name: 'Reject wallet address', exact: true })).toBeEnabled({
      timeout: 30000,
    });

    // Starting state: the request's validity runs out while both previews are open.
    await queryRows(`UPDATE account_merge SET expiration = NOW() - INTERVAL '1 minute' WHERE code = $1`, [code]);

    await page.getByRole('button', { name: 'Add wallet address', exact: true }).click();
    await expect(page.getByText('Link expired', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByText('Nothing was merged. Please request the merge again.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add wallet address', exact: true })).toHaveCount(0);

    await rejectTab.getByRole('button', { name: 'Reject wallet address', exact: true }).click();
    await expect(rejectTab.getByText('Link expired', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(rejectTab.getByRole('button', { name: 'Reject wallet address', exact: true })).toHaveCount(0);
    await rejectTab.close();

    const untouched = await queryOne<{ isCompleted: boolean; rejectedAt: Date | null }>(
      `SELECT "isCompleted" AS "isCompleted", "rejectedAt" AS "rejectedAt" FROM account_merge WHERE code = $1`,
      [code],
    );
    expect(untouched).toEqual({ isCompleted: false, rejectedAt: null });

    const slave = await queryOne<{ status: string }>(`SELECT status FROM user_data WHERE id = $1`, [userB.userDataId]);
    expect(slave?.status).not.toBe('Merged');
  });

  // The direction of a merge is decided when the request is sent. When the accounts change so that the other one
  // would now be the master, the API refuses the add click with the code MERGE_ACCOUNTS_CHANGED.
  test('/account-merge?otp=… ends on "Accounts changed" when the merge direction flips after the preview (UI + Postgres)', async ({
    page,
  }) => {
    test.setTimeout(150000);

    const { userA, userB, code } = await requestMerge(page, 'merge-changed');
    await openPreview(page, code, userB.userDataId);

    const stored = await queryOne<{ masterId: number; slaveId: number }>(
      `SELECT "masterId" AS "masterId", "slaveId" AS "slaveId" FROM account_merge WHERE code = $1`,
      [code],
    );
    expect(stored).toEqual({ masterId: userA.userDataId, slaveId: userB.userDataId });

    // Starting state: the requesting account (the slave) reaches KYC level 20 after the preview, so the ranking of
    // the pair (AccountMergeService.masterFirst) now puts it first and the stored direction no longer holds.
    await queryRows(`UPDATE user_data SET "kycLevel" = 20 WHERE id = $1`, [userB.userDataId]);

    await page.getByRole('button', { name: 'Add wallet address', exact: true }).click();

    await expect(page.getByText('Accounts changed', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(
      page.getByText(
        'The accounts have changed since the request. Nothing was merged. Please request the merge again.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add wallet address', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Reject wallet address', exact: true })).toHaveCount(0);

    const untouched = await queryOne<{ isCompleted: boolean; rejectedAt: Date | null }>(
      `SELECT "isCompleted" AS "isCompleted", "rejectedAt" AS "rejectedAt" FROM account_merge WHERE code = $1`,
      [code],
    );
    expect(untouched).toEqual({ isCompleted: false, rejectedAt: null });
    for (const id of [userA.userDataId, userB.userDataId]) {
      const account = await queryOne<{ status: string }>(`SELECT status FROM user_data WHERE id = $1`, [id]);
      expect(account?.status).not.toBe('Merged');
    }
  });
});
