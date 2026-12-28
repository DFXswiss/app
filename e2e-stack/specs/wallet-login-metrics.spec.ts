/**
 * Browser wallet login with the switches walletLoginResilience and walletLoginMetrics, both followed in the switch set of
 * the run and recorded on every case (followSwitch) — owns the record the login sends to `POST
 * /v1/telemetry/wallet-login`, answered by front-api (its switch walletLoginMetrics) without reaching the API. The record
 * exists only while both are on (connect-injected.tsx); while one is off each case proves that the same login sends no
 * record, and ends.
 *
 * The browser drives the real frontend through the real front-api and the real API; the injected wallet stands in for
 * the wallet extension, an external provider (fixtures/injected-wallet.ts).
 *
 * Wallet indices 8600004–8600005 belong to metrics and 8600001–8600003 plus 8600006–8600014 and 8600016–8600021 to
 * wallet-login.spec.ts; 8600015 is kept for the swap case of #2261.
 */

import type { Page, Request } from '@playwright/test';
import { expect, normPath, test, testWallet, waitForRow } from './fixtures';
import { injectWallet, walletAnswers } from './fixtures/injected-wallet';
import { followSwitch } from './fixtures/follow-switch';

const METRICS_PATH = '/v1/telemetry/wallet-login';

/** Both switches of the record in the switch set of the run, each recorded on the case: whether the login records. */
function metricsOn(): boolean {
  const resilience = followSwitch('walletLoginResilience');
  const metrics = followSwitch('walletLoginMetrics');
  return resilience && metrics;
}

function recordMetrics(page: Page): Request[] {
  const sent: Request[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith(METRICS_PATH)) sent.push(request);
  });
  return sent;
}

test.describe('wallet login metrics', () => {
  test('a browser wallet login sends one allowlisted record that front-api answers locally', async ({ page }) => {
    test.setTimeout(90000);
    const recorded = metricsOn();

    // Dedicated index: a fresh address, so the address can be looked for in the record.
    const wallet = testWallet(8600004);
    const calls = await injectWallet(
      page,
      walletAnswers(wallet, { connected: () => true, requestAccounts: () => ({ result: [wallet.address] }) }),
    );
    const sent = recordMetrics(page);
    if (!recorded) {
      // One switch off: the login signs in as before and sends no record.
      await page.goto('/login?blockchain=Ethereum');
      await page.waitForLoadState('networkidle');
      await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
      await page.locator('[data-dfx-tile="metamask"]').click();
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
      await waitForRow<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [wallet.address]);
      await page.waitForTimeout(3000);
      expect(sent).toEqual([]);
      return;
    }
    const answered = page.waitForResponse(
      (response) => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith(METRICS_PATH),
      { timeout: 30000 },
    );

    await page.goto('/login?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');
    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await page.locator('[data-dfx-tile="metamask"]').click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    await waitForRow<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [wallet.address]);

    const response = await answered;
    expect(response.status()).toBe(204);
    expect(response.headers()['x-front-api']).toBe('local');
    // #2225, login metrics: one login is one record, also once the account has loaded, and the screen did not start
    // the login over after the sign-in (one account request)
    await page.waitForTimeout(3000);
    expect(sent).toHaveLength(1);
    expect(calls.filter((method) => method === 'eth_requestAccounts')).toHaveLength(1);

    const body = sent[0].postData() ?? '';
    const record = JSON.parse(body);
    expect(record).toMatchObject({
      v: 1,
      outcome: 'success',
      phase: 'session',
      walletSource: 'legacy',
      walletFamily: 'metamask',
      walletCount: 1,
      flow: 'login',
      retry: 0,
    });
    expect(record.attemptId).toMatch(/^[0-9a-f]{16}$/);
    // no address, no signature, no user agent and no wallet name in the record
    expect(body.toLowerCase()).not.toContain(wallet.address.toLowerCase().slice(2));
    expect(body).not.toMatch(/Mozilla|0x[0-9a-f]{40}/i);
    expect(sent[0].headers()['authorization'] ?? '').toBe('');
  });

  test('a cancelled browser wallet login is counted as rejected and still answered locally', async ({ page }) => {
    test.setTimeout(90000);
    const recorded = metricsOn();

    const wallet = testWallet(8600005);
    const calls = await injectWallet(
      page,
      walletAnswers(wallet, {
        connected: () => false,
        requestAccounts: () => ({ error: { code: 4001, message: 'User rejected the request.' } }),
      }),
    );
    if (!recorded) {
      // One switch off: the wallet is asked and refuses, the wallet selection is back, and no record is sent.
      const sent = recordMetrics(page);
      await page.goto('/login?blockchain=Ethereum');
      await page.waitForLoadState('networkidle');
      await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
      await page.locator('[data-dfx-tile="metamask"]').click();
      await expect
        .poll(() => calls.filter((method) => method === 'eth_requestAccounts').length, { timeout: 20000 })
        .toBe(1);
      await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
      await page.waitForTimeout(3000);
      expect(sent).toEqual([]);
      expect(normPath(new URL(page.url()).pathname)).not.toBe('/buy');
      return;
    }
    const answered = page.waitForResponse(
      (response) => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith(METRICS_PATH),
      { timeout: 30000 },
    );

    await page.goto('/login?blockchain=Ethereum');
    await page.waitForLoadState('networkidle');
    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    await page.locator('[data-dfx-tile="metamask"]').click();

    const response = await answered;
    expect(response.status()).toBe(204);
    expect(JSON.parse(response.request().postData() ?? '{}')).toMatchObject({
      outcome: 'rejected',
      phase: 'permission',
    });
    await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
  });
});
