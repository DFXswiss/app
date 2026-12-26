/**
 * Trezor sign-in through Trezor Connect 10 and Trezor Suite, against the real API and database.
 *
 * Trezor Suite is an external program, so it is the one part replaced (fixtures/trezor-suite.ts): a stand-in Suite
 * desktop answers Connect's local WebSocket with the keys of a test seed, and a stand-in Suite Web refuses the handshake
 * of its bootstrap frame. The visitor's clicks, the app, the real Trezor Connect 10 in the page, the API's signature
 * check and the user rows are real. Routes opened here (/login and its wallet pages) are claimed by auth.spec.ts.
 */
import type { Page } from '@playwright/test';
import { expect, normPath, queryOne, test, waitForRow } from './fixtures';
import { followSwitch } from './fixtures/feature-switches';
import {
  serveSuiteDesktop,
  serveSuiteWebRefusingHandshake,
  SLOW_CONFIRM_MS,
  trezorBitcoinAddress,
  trezorEthereumAddress,
} from './fixtures/trezor-suite';

const btcPath = (index: number) => `m/84'/0'/0'/0/${index}`;
const ethPath = (index: number) => `m/44'/60'/0'/0/${index}`;

/** From /login to the Trezor screen for `blockchain`: crypto wallet, hardware wallet, Trezor. */
async function openTrezor(page: Page, blockchain: string): Promise<void> {
  await page.goto(`/login?blockchain=${blockchain}`);
  await page.waitForLoadState('networkidle');
  await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
  await page.locator('[data-dfx-tile="hw-wallet"]').click();
  await page.locator('[data-dfx-tile="trezor"]').click();
  await expect(page.getByRole('button', { name: 'Continue in Trezor Suite' })).toBeVisible({ timeout: 20000 });
}

/**
 * Opens a StyledDropdown by its field label and picks an option by its text (the label is not linked to the button;
 * see account.spec.ts).
 */
async function choose(page: Page, fieldLabel: string, optionText: string): Promise<void> {
  await page.getByText(fieldLabel, { exact: true }).first().locator('xpath=following::button[1]').click();
  await page.getByRole('button', { name: optionText }).click();
}

/**
 * Records the sign-in and client-error POSTs of the Trezor flow: those the page sends until the API accepts its sign-in.
 * After the sign-in the app opens /buy, where a new, unverified user gets the KYC notice, which the buy screen reports as
 * a client error (`QuoteError`) a moment later; that report belongs to the buy screen, not to the Trezor flow, and
 * whether it arrives before an assertion depends only on timing. The browser sends it only after it has read the answer
 * to the sign-in, and Playwright reports the events of a page in order, so it is never recorded here.
 */
function recordTrezorFlowReports(page: Page): string[] {
  const sent: string[] = [];
  let signedIn = false;
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (!signedIn && request.method() === 'POST' && /\/v1\/(auth|log\/clientError)$/.test(pathname))
      sent.push(pathname);
  });
  page.on('response', (response) => {
    const { pathname } = new URL(response.url());
    if (response.request().method() === 'POST' && /\/v1\/auth$/.test(pathname) && response.ok()) signedIn = true;
  });
  return sent;
}

async function expectSignedIn(page: Page, address: string): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')), { timeout: 30000 })
    .toBeTruthy();
  const user = await waitForRow<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [address]);
  expect(user.id).toBeGreaterThan(0);
}

test.describe('Trezor through Trezor Suite', () => {
  test('Bitcoin: connects, lists more addresses and signs in with the chosen one', async ({ page }) => {
    test.setTimeout(120000);

    const suite = await serveSuiteDesktop(page);
    const sent = recordTrezorFlowReports(page);
    const chosen = trezorBitcoinAddress(btcPath(3));

    await openTrezor(page, 'Bitcoin');
    await page.getByRole('button', { name: 'Continue in Trezor Suite' }).click();

    // the first address of the first account, chosen already
    await expect(page.getByText('Address index', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByText(trezorBitcoinAddress(btcPath(0))).first()).toBeVisible();

    await page.getByRole('button', { name: 'Load more addresses' }).click();
    await expect.poll(() => suite.calls.length, { timeout: 30000 }).toBe(2);
    await choose(page, 'Address index', chosen);
    await page.getByRole('button', { name: 'Continue in Trezor Suite' }).click();

    await expectSignedIn(page, chosen);
    expect(suite.calls).toEqual([`getAddress ${btcPath(0)}`, 'getAddress 10 paths', `signMessage ${btcPath(3)}`]);
    expect(sent).toEqual(['/v1/auth']);
  });

  test('EVM: signs in on the chosen EVM chain with the first address', async ({ page }) => {
    test.setTimeout(120000);

    const suite = await serveSuiteDesktop(page);
    const sent = recordTrezorFlowReports(page);
    const address = trezorEthereumAddress(ethPath(0));

    await openTrezor(page, 'Arbitrum');
    await page.getByRole('button', { name: 'Continue in Trezor Suite' }).click();
    await expect(page.getByText('Address index', { exact: true })).toBeVisible({ timeout: 30000 });
    // Ethereum has no address types
    await expect(page.getByText('Address type', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Continue in Trezor Suite' }).click();

    await expectSignedIn(page, address);
    expect(suite.calls).toEqual([`ethereumGetAddress ${ethPath(0)}`, `ethereumSignMessage ${ethPath(0)}`]);
    expect(sent).toEqual(['/v1/auth']);
  });

  // #2225, switch walletLoginResilience (followed; while it is off the case proves the earlier, unbounded path): the
  // signature runs out of time while Suite still holds it; the signing hint
  // gives way to the signature text, and Continue in Trezor Suite retries in the same screen. The retry's address
  // request supersedes the timed-out call in the Trezor hook (trezor.hook.ts, latest()), so Suite's late answer to it is
  // dropped there and signs nothing in; the retry signs in once. The guard of ConnectBase against a late answer that
  // reaches it during a retry is covered by connect-base.test.tsx. The browser clock runs past the 120 s deadline of the
  // signature; the API's clock stays where it is.
  test('a signature left open past its deadline shows the signature text, and a retry in the same screen signs in once', async ({
    page,
  }) => {
    test.setTimeout(180000);
    // The switch in the set of the run, recorded on the case (followSwitch); the case never skips.
    const bounded = followSwitch('walletLoginResilience');

    const suite = await serveSuiteDesktop(page, 'hold');
    const sent = recordTrezorFlowReports(page);
    // an address of its own: the closed-dialog case after this one asserts that btcPath(0) never signed in
    const address = trezorBitcoinAddress(btcPath(5));
    const signatures = () => suite.calls.filter((call) => call.startsWith('signMessage')).length;
    const loads = () => suite.calls.filter((call) => call === 'getAddress 10 paths').length;
    // the address choice: Load more addresses, then btcPath(5), then Continue in Trezor Suite to sign
    const signWithChosenAddress = async (load: number) => {
      await expect(page.getByText('Address index', { exact: true })).toBeVisible({ timeout: 30000 });
      await page.getByRole('button', { name: 'Load more addresses' }).click();
      await expect.poll(loads, { timeout: 30000 }).toBe(load);
      await choose(page, 'Address index', address);
      await page.getByRole('button', { name: 'Continue in Trezor Suite' }).click();
    };
    const cancel = page.getByRole('button', { name: 'Cancel' });
    const timeoutText = page.getByText(
      'Your wallet did not answer in time. Confirm or reject the signature request in your wallet, then try again.',
    );

    await page.clock.install();
    await openTrezor(page, 'Bitcoin');
    await page.getByRole('button', { name: 'Continue in Trezor Suite' }).click();
    await signWithChosenAddress(1);
    await expect.poll(signatures, { timeout: 30000 }).toBe(1);
    if (!bounded) {
      // Switch off: the earlier connect path (connect-base.tsx without its attempt): no Cancel under the signing hint and
      // no deadline, so the signature stays open past 120 s without the signature text, and Suite's answer signs in once.
      await expect(cancel).toHaveCount(0);
      await page.clock.fastForward(121_000);
      await page.waitForTimeout(2000);
      await expect(timeoutText).toHaveCount(0);
      expect(sent.filter((path) => path.endsWith('/auth'))).toEqual([]);
      await suite.confirmSignature(0);
      await expectSignedIn(page, address);
      expect(sent.filter((path) => path.endsWith('/auth'))).toEqual(['/v1/auth']);
      return;
    }
    await expect(cancel).toBeVisible();

    await page.clock.fastForward(121_000);
    await expect(timeoutText).toBeVisible({ timeout: 20000 });
    await expect(cancel).toHaveCount(0);

    // the retry in the same screen: Continue in Trezor Suite of the error reads the account again, and the address is
    // chosen again
    await page.getByRole('button', { name: 'Continue in Trezor Suite' }).click();
    await signWithChosenAddress(2);
    await expect.poll(signatures, { timeout: 30000 }).toBe(2);
    expect(suite.calls.filter((call) => call.startsWith('signMessage'))).toEqual([
      `signMessage ${btcPath(5)}`,
      `signMessage ${btcPath(5)}`,
    ]);
    await expect(cancel).toBeVisible();

    await suite.confirmSignature(0);
    await page.waitForTimeout(2000);
    await expect(cancel).toBeVisible();
    expect(sent.filter((path) => path.endsWith('/auth'))).toEqual([]);

    await suite.confirmSignature(1);
    await expectSignedIn(page, address);
    expect(sent.filter((path) => path.endsWith('/auth'))).toEqual(['/v1/auth']);
  });

  test('a closed Suite dialog is a cancel: back to the wallet selection, no error, no sign-in', async ({ page }) => {
    test.setTimeout(120000);

    const suite = await serveSuiteDesktop(page, 'close');
    const sent = recordTrezorFlowReports(page);

    await openTrezor(page, 'Bitcoin');
    await page.getByRole('button', { name: 'Continue in Trezor Suite' }).click();

    await expect(page.locator('[data-dfx-tile="trezor"]')).toBeVisible({ timeout: 30000 });
    await expect(page.getByText('Connection failed!')).toHaveCount(0);
    await expect(page.getByText('Popup closed')).toHaveCount(0);
    await page.waitForTimeout(2000);
    expect(suite.calls).toEqual([`getAddress ${btcPath(0)}`]);
    expect(sent).toEqual([]);
    expect(normPath(new URL(page.url()).pathname)).not.toBe('/buy');
    expect(
      await queryOne<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [
        trezorBitcoinAddress(btcPath(0)),
      ]),
    ).toBeUndefined();
  });

  test('a retry behind a call Suite leaves open signs in, although Suite confirms each call only after 25 s', async ({
    page,
  }) => {
    test.setTimeout(240000);

    // The user leaves the Suite dialog of the first call open, goes back and starts again; Suite then takes longer
    // than the 20 s Connect would wait for an answer to a cancel before closing the socket.
    const suite = await serveSuiteDesktop(page, 'slow');
    const sent = recordTrezorFlowReports(page);
    const address = trezorBitcoinAddress(btcPath(0));

    await openTrezor(page, 'Bitcoin');
    await page.getByRole('button', { name: 'Continue in Trezor Suite' }).click();
    await expect.poll(() => suite.calls.length, { timeout: 30000 }).toBe(1);

    // the wallet pages keep one URL: the header's Back button returns to the hardware wallets
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.locator('[data-dfx-tile="trezor"]').click();
    await page.getByRole('button', { name: 'Continue in Trezor Suite' }).click();

    await expect(page.getByText('Address index', { exact: true })).toBeVisible({ timeout: SLOW_CONFIRM_MS + 30000 });
    await expect(page.getByText('Connection failed!')).toHaveCount(0);
    await expect(page.getByText(address).first()).toBeVisible();
    await page.getByRole('button', { name: 'Continue in Trezor Suite' }).click();

    await expect.poll(() => sent, { timeout: SLOW_CONFIRM_MS + 30000 }).toContain('/v1/auth');
    await expectSignedIn(page, address);
    expect(suite.calls).toEqual([`getAddress ${btcPath(0)}`, `getAddress ${btcPath(0)}`, `signMessage ${btcPath(0)}`]);
    expect(suite.notices).not.toContain('core-call-cancel');
    expect(suite.closed).toBe(false);
    expect(sent).toEqual(['/v1/auth']);
  });

  test('without Suite desktop, a failed Suite Web handshake is shown and reported as an error', async ({ page }) => {
    test.setTimeout(120000);

    // no Suite desktop: nothing answers 127.0.0.1:21335, so Connect falls back to Suite Web, which refuses
    const requested = await serveSuiteWebRefusingHandshake(page);
    const sent = recordTrezorFlowReports(page);

    await openTrezor(page, 'Bitcoin');
    await page.getByRole('button', { name: 'Continue in Trezor Suite' }).click();

    await expect(page.getByText('Connection failed!')).toBeVisible({ timeout: 60000 });
    await expect(page.getByText('Trezor not connected: storage-access-denied')).toBeVisible();
    expect(requested.some((url) => url.startsWith('https://suite.trezor.io/web/connect-popup/bootstrap.html'))).toBe(
      true,
    );
    await expect.poll(() => sent, { timeout: 15000 }).toContain('/v1/log/clientError');
    expect(sent).not.toContain('/v1/auth');
  });
});
