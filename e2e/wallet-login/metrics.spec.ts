/**
 * #2225 login metrics: one login intent is one record (`POST /v1/telemetry/wallet-login`) with its true outcome. Every
 * record the browser sends is collected by the API double, also after the app navigated away from the login and
 * across reloads; the counts are taken only after the late records of an ended attempt had time to arrive.
 */
import {
  ADDRESS_A,
  METAMASK,
  METRICS_PATH,
  type ApiDouble,
  type WalletDouble,
  expect,
  expectSignedIn,
  installWallets,
  openBrowserWalletLogin,
  settle,
  test,
} from './fixtures';

const ALLOWED_FIELDS = [
  'v',
  'attemptId',
  'outcome',
  'phase',
  'timings',
  'walletFamily',
  'walletSource',
  'walletCount',
  'browserFamily',
  'browserVersion',
  'mobile',
  'flow',
  'retry',
  'apiCode',
];

function summary(api: ApiDouble): string {
  return JSON.stringify(
    api.metrics.map(({ record }) => ({
      outcome: record.outcome,
      phase: record.phase,
      retry: record.retry,
      timed: Object.keys((record.timings as object) ?? {}),
    })),
  );
}

/** The privacy rules of the record (CONTRIBUTING.md, wallet login metrics): allowlisted fields, nothing personal. */
function expectSanitized(api: ApiDouble, wallets: WalletDouble): void {
  expect(api.metrics.length).toBeGreaterThan(0);
  const signatures = wallets
    .requests('personal_sign')
    .map((c) => (c.answer as { result?: string } | undefined)?.result)
    .filter((s): s is string => !!s);
  for (const { body, record, headers } of api.metrics) {
    expect(Object.keys(record).filter((field) => !ALLOWED_FIELDS.includes(field))).toEqual([]);
    expect(record.attemptId).toMatch(/^[0-9a-f]{16}$/);
    expect(body.toLowerCase()).not.toContain(ADDRESS_A.slice(2).toLowerCase());
    for (const signature of signatures) expect(body).not.toContain(signature.slice(2, 40));
    // the challenge the double issued, a token, the user agent (the phase name "challenge" is an allowed timing key)
    expect(body).not.toMatch(/wallet-login-regression-challenge|Bearer|eyJ|Mozilla/i);
    expect(headers['authorization'] ?? '').toBe('');
  }
}

const TIMINGS: { name: string; delays: Record<string, number> }[] = [
  { name: 'immediate API answers', delays: {} },
  { name: 'user refresh 1.5 s', delays: { 'GET /v2/user': 1500 } },
  { name: 'sign-in 1.5 s', delays: { 'POST /v1/auth': 1500 } },
  { name: 'challenge 0.8 s and user refresh 3 s', delays: { 'GET /v1/auth/signMessage': 800, 'GET /v2/user': 3000 } },
];

test.describe('one login intent is one record', () => {
  for (const { name, delays } of TIMINGS) {
    test(`@strict #2225-F3 a successful login sends exactly one record, success at session (${name})`, async ({
      page,
      context,
      api,
    }) => {
      Object.entries(delays).forEach(([key, ms]) => api.delay(key, ms));
      const wallets = await installWallets(context, [METAMASK]);
      await openBrowserWalletLogin(page);
      await expectSignedIn(page);
      await settle(page, 3000 + Math.max(0, ...Object.values(delays)));

      // a login that sends no record at all is a broken metrics feature, not this finding: it fails without the F3 id
      expect(api.metrics.length, 'the login sent at least one metrics record').toBeGreaterThan(0);
      expect(
        api.metrics.map(({ record }) => `${record.outcome}@${record.phase}`),
        `#2225-F3: one login sent ${summary(api)}; the login screen is unmounted while the user loads ` +
          '(home.screen.tsx shows its spinner), its attempt is counted as cancelled, and the remounted screen ' +
          'counts a second attempt that never signed',
      ).toEqual(['success@session']);
      expect(
        wallets.requests('eth_requestAccounts').length,
        '#2225-F3: the wallet was asked for its accounts again after the sign-in (the login screen started over)',
      ).toBe(1);
      expectSanitized(api, wallets);
    });
  }
});

test.describe('content of the records', () => {
  test('control: every record of a successful login is allowlisted and free of address, signature and token', async ({
    page,
    context,
    api,
  }) => {
    const wallets = await installWallets(context, [METAMASK]);
    await openBrowserWalletLogin(page);
    await expectSignedIn(page);
    await settle(page);
    expectSanitized(api, wallets);
  });
});

test.describe('records of an attempt that does not sign in', () => {
  test('control: a rejected signature sends exactly one record, rejected at signing', async ({
    page,
    context,
    api,
  }) => {
    const wallets = await installWallets(context, [METAMASK]);
    wallets.reject('personal_sign', { code: 4001, message: 'User rejected the request.' });
    await openBrowserWalletLogin(page);

    await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 30_000 });
    await settle(page);
    expect(api.metrics.map(({ record }) => `${record.outcome}@${record.phase}`)).toEqual(['rejected@signing']);
    expect(api.count('POST /v1/auth')).toBe(0);
    expectSanitized(api, wallets);
  });

  test('control: Cancel while the signature is open sends exactly one record, cancelled at signing', async ({
    page,
    context,
    api,
  }) => {
    const wallets = await installWallets(context, [METAMASK]);
    wallets.hold('personal_sign');
    await openBrowserWalletLogin(page);
    await expect.poll(() => wallets.open('personal_sign').length, { timeout: 30_000 }).toBe(1);

    await page.getByRole('button', { name: 'Cancel' }).click();
    await settle(page);
    expect(api.metrics.map(({ record }) => `${record.outcome}@${record.phase}`)).toEqual(['cancelled@signing']);
    // the late answer of the cancelled attempt signs nothing in
    wallets.release(wallets.open('personal_sign')[0]);
    await settle(page, 2000);
    expect(api.count('POST /v1/auth')).toBe(0);
  });

  test('control: a blocked metrics request does not stop the login', async ({ page, context, api }) => {
    api.block(`POST ${METRICS_PATH}`);
    await installWallets(context, [METAMASK]);
    await openBrowserWalletLogin(page);

    await expectSignedIn(page);
    await settle(page);
    expect(api.count(`POST ${METRICS_PATH}`)).toBeGreaterThan(0);
    expect(api.signIns.map((s) => s.accepted)).toEqual([true]);
  });
});
