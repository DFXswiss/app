/**
 * #2225 test 6B: a signature request left open in the wallet survives a reload of the page. The wallet double keeps it
 * open in the test process, as the extension does. Kept apart from the open account request (-32002), which the wallet
 * itself refuses a second time.
 */
import { METAMASK, expect, expectSignedIn, installWallets, openBrowserWalletLogin, settle, test } from './fixtures';

test.describe('a signature request still open after a reload', () => {
  test('@strict #2225-F2 a new login after a reload sends no second signature request while the first is open', async ({
    page,
    context,
  }) => {
    const wallets = await installWallets(context, [METAMASK]);
    wallets.hold('personal_sign');
    await openBrowserWalletLogin(page);
    await expect.poll(() => wallets.open('personal_sign').length, { timeout: 30_000 }).toBe(1);

    const [first] = wallets.open('personal_sign');
    await page.reload();
    await openBrowserWalletLogin(page);
    // The restarted login of the reloaded page must reach a defined state: it asked the wallet for its accounts again,
    // and then either sent its own signature request or tells the visitor about the request still open. A login that
    // stalls or breaks before that fails here, without the F2 diagnostic, so it never counts as the finding or as fixed.
    const restarted = () => wallets.calls.filter((c) => c.load > first.load);
    await expect
      .poll(() => restarted().some((c) => c.method === 'eth_requestAccounts'), {
        timeout: 30_000,
        message: 'the restarted login asked the wallet for its accounts',
      })
      .toBe(true);
    await expect
      .poll(
        async () =>
          restarted().some((c) => c.method === 'personal_sign') ||
          /pending|still open|already/i.test(
            [
              ...(await page.getByRole('alert').allInnerTexts()),
              ...(await page.getByRole('status').allInnerTexts()),
            ].join(' '),
          ),
        { timeout: 30_000, message: 'the restarted login reached the signature step or a hint on the open request' },
      )
      .toBe(true);

    const open = wallets.open('personal_sign');
    expect(
      open.map((c) => `load ${c.load}`),
      `#2225-F2: the wallet holds ${open.length} signature requests of this page at once ` +
        '(the one of the earlier page load is still open, and the restarted login sent another)',
    ).toHaveLength(1);
  });

  test('control: the answer to the request of the earlier page load signs nothing in; a new login signs in once', async ({
    page,
    context,
    api,
  }) => {
    const wallets = await installWallets(context, [METAMASK]);
    wallets.hold('personal_sign');
    await openBrowserWalletLogin(page);
    await expect.poll(() => wallets.open('personal_sign').length, { timeout: 30_000 }).toBe(1);
    const [stale] = wallets.open('personal_sign');

    await page.reload();
    wallets.release(stale);
    await settle(page, 3000);
    expect(api.count('POST /v1/auth'), 'the stale signature reaches no sign-in').toBe(0);
    expect(new URL(page.url()).pathname).toBe('/login');

    wallets.stopHolding('personal_sign');
    await openBrowserWalletLogin(page);
    await expectSignedIn(page);
    expect(api.signIns.map((s) => s.accepted)).toEqual([true]);
  });
});

test.describe('an account request still open in the wallet (-32002)', () => {
  test('control: a second connect shows the pending-request hint, sends nothing twice and recovers', async ({
    page,
    context,
    api,
  }) => {
    const wallets = await installWallets(context, [METAMASK]);
    wallets.hold('eth_requestAccounts');
    await openBrowserWalletLogin(page);
    await expect.poll(() => wallets.open('eth_requestAccounts').length, { timeout: 30_000 }).toBe(1);

    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.locator('[data-dfx-tile="metamask"]').click();

    const alert = page.getByRole('alert');
    await expect(alert).toContainText(/pending request/i, { timeout: 30_000 });
    expect(wallets.open('eth_requestAccounts'), 'the wallet still holds exactly the first request').toHaveLength(1);
    expect(page.url()).not.toContain('reload');

    wallets.stopHolding('eth_requestAccounts');
    wallets.release(wallets.open('eth_requestAccounts')[0]);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expectSignedIn(page);
    expect(api.count('POST /v1/auth')).toBe(1);
  });
});
