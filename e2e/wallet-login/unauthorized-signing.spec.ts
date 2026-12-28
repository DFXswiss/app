/**
 * #2225 follow-up, measured with MetaMask 13.61 on DEV: after the wallet added a missing network (Gnosis), the
 * signature failed at once with "The requested account and/or method has not been authorized by the user." (4100), no
 * window opened, and the login showed that raw text. MetaMask grants a network it adds for a site without the site's
 * account, and checks personal_sign against the accounts of the current network. The wallet double refuses the
 * signature the same way until the account is confirmed again with wallet_requestPermissions.
 */
import { METAMASK, expect, expectSignedIn, installWallets, openBrowserWalletLogin, settle, test } from './fixtures';

const EXPLANATION =
  'MetaMask has not allowed DFX to use your account on Ethereum. Connect MetaMask again and confirm your account, then sign the message.';

test.describe('a signature the wallet has not authorized', () => {
  test('control: the refusal is explained, nothing is asked again on its own, and Connect again signs in once', async ({
    page,
    context,
    api,
  }) => {
    const wallets = await installWallets(context, [METAMASK]);
    wallets.refuseSigningUntilReconfirmed();
    await openBrowserWalletLogin(page);

    await expect(page.getByRole('alert')).toContainText(EXPLANATION, { timeout: 30_000 });
    await expect(page.getByText(/has not been authorized/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await settle(page, 1000);
    expect(wallets.requests('personal_sign'), 'the screen sends no second signature on its own').toHaveLength(1);
    expect(wallets.requests('wallet_requestPermissions'), 'nor asks for the account on its own').toHaveLength(0);
    expect(api.count('POST /v1/auth')).toBe(0);

    await page.getByRole('button', { name: 'Connect MetaMask again' }).click();

    await expectSignedIn(page);
    expect(wallets.requests('wallet_requestPermissions')).toHaveLength(1);
    expect(wallets.requests('personal_sign')).toHaveLength(2);
    expect(api.signIns.map((s) => s.accepted)).toEqual([true]);
  });

  test('control: a rejected confirmation goes back to the wallet selection without a signature', async ({
    page,
    context,
    api,
  }) => {
    const wallets = await installWallets(context, [METAMASK]);
    wallets.refuseSigningUntilReconfirmed();
    await openBrowserWalletLogin(page);
    await expect(page.getByRole('alert')).toContainText(EXPLANATION, { timeout: 30_000 });

    wallets.reject('wallet_requestPermissions', { code: 4001, message: 'User rejected the request.' });
    await page.getByRole('button', { name: 'Connect MetaMask again' }).click();

    await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 30_000 });
    await settle(page, 1000);
    expect(wallets.requests('personal_sign')).toHaveLength(1);
    expect(api.count('POST /v1/auth')).toBe(0);
  });
});
