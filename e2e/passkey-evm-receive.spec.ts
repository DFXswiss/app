import { expect, test } from './visual/fixtures';
import { fulfillJson, openDesk, walletNetworks } from './helpers/passkey-wallet';
import {
  chooseDeskAction,
  expectWholeInViewport,
  registerThroughGuidance,
  waitForGlassRest,
  walletPage,
} from './helpers/passkey-spec';

// Baselines of the EVM address on the Receive page (src/components/home/wallet/passkey-evm-receive.tsx): the page with
// EVM as a further choice, the choice of the EVM network, the address with its warning on a phone and on a desktop, and
// the refusal in its place while wallet-api has not stored it. The pages run on localhost, no Production environment, so
// the warning is the one of the simulated networks; the wording of the real ones is tested in
// src/__tests__/passkey-evm-receive.test.tsx. Every state is listed in e2e/visual/passkey-catalog.json. The wallet-api
// answers are fixtures (see helpers/passkey-wallet.ts): they show no payment on any of the networks.

const MOBILE = { width: 390, height: 844 };

test('shows the EVM address of the receive page: network choice, address and warning', async ({ page }) => {
  const shot = async (name: string): Promise<void> => {
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot(name, { fullPage: true });
  };
  await page.setViewportSize(MOBILE);
  await openDesk(page, 'unlocked', true, {
    config: {
      networks: {
        ...walletNetworks('BitcoinRegtest', 'Ethereum'),
        BinanceSmartChain: true,
        Polygon: true,
        Arbitrum: true,
        Optimism: true,
        Base: true,
      },
      families: { bitcoin: true, evm: true, spark: false },
    },
  });
  await registerThroughGuidance(page);
  await chooseDeskAction(page, 'Receive');

  const receive = walletPage(page, 'Receive');
  const evm = receive.getByRole('button', { name: 'EVM', exact: true });
  const address = page.getByTestId('passkey-receive-address');
  await expect(evm).toBeVisible();
  await expect(address).toHaveCount(1);
  await shot('passkey-receive-choose.png');

  await evm.click();
  const networks = receive.getByRole('group', { name: 'EVM network' });
  await expect(networks.getByRole('button')).toHaveText([
    'Ethereum',
    'BNB Smart Chain',
    'Polygon',
    'Arbitrum',
    'Optimism',
    'Base',
  ]);
  await expect(address).toHaveCount(0);
  // The rows wrap: no network leaves the page, also not on the narrowest phone.
  for (const viewport of [{ width: 320, height: 568 }, MOBILE]) {
    await page.setViewportSize(viewport);
    for (const network of await networks.getByRole('button').all()) await expectWholeInViewport(network);
  }
  await shot('passkey-receive-evm-choose.png');

  await networks.getByRole('button', { name: 'Base', exact: true }).click();
  await expect(address).toHaveAttribute('aria-label', /^0x[0-9a-fA-F]{40}$/);
  await expect(page.getByTestId('passkey-evm-warning')).toContainText(
    'simulated networks: Ethereum, BNB Smart Chain, Polygon, Arbitrum, Optimism, Base.',
  );
  await shot('passkey-receive-evm.png');

  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(address).toBeVisible();
  await shot('passkey-receive-evm-desktop.png');
});

test('shows no EVM address until its registration is confirmed: the refusal, then Try again', async ({ page }) => {
  await page.setViewportSize(MOBILE);
  await openDesk(page, 'unlocked', true, {
    config: {
      networks: walletNetworks('BitcoinRegtest', 'Ethereum'),
      families: { bitcoin: true, evm: true, spark: false },
    },
  });
  // wallet-api first refuses the EVM address, then takes it without storing it (200 `{}`, and its list stays empty), then
  // stores it. The route comes after the ones of the desk, so it answers first.
  let evmAnswer: 'refused' | 'not stored' | 'stored' = 'refused';
  const asked: string[] = [];
  await page.route('**/v1/wallet/addresses', (route) => {
    asked.push(route.request().method());
    const evm = route.request().postData()?.includes('"ethereum"') === true;
    if (!evm || evmAnswer === 'stored') return route.fallback();
    if (evmAnswer === 'not stored') return fulfillJson(route, {});
    return fulfillJson(route, { statusCode: 503, message: 'Service Unavailable' }, 503);
  });
  await registerThroughGuidance(page);
  await chooseDeskAction(page, 'Receive');
  const receive = walletPage(page, 'Receive');
  const address = page.getByTestId('passkey-receive-address');
  await receive.getByRole('button', { name: 'EVM', exact: true }).click();
  await expect(page.getByTestId('passkey-deposit-error')).toContainText('Your EVM address could not be confirmed.');
  await expect(address).toHaveCount(0);
  await expect(page.getByTestId('passkey-evm-warning')).toHaveCount(0);
  // The toast of the failed registration of the sign-in leaves by itself.
  await expect(page.getByText('Something went wrong. Your bitcoin is safe. Please try again.')).toHaveCount(0);
  await waitForGlassRest(page);
  await expect(page).toHaveScreenshot('passkey-receive-evm-unconfirmed.png', { fullPage: true });

  // A registration that succeeds is no confirmation while wallet-api's own list does not hold the address.
  evmAnswer = 'not stored';
  asked.length = 0;
  await receive.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect.poll(() => asked).toEqual(['GET', 'PUT', 'GET']);
  await expect(page.getByTestId('passkey-deposit-error')).toContainText('Your EVM address could not be confirmed.');
  await expect(address).toHaveCount(0);
  await expect(page.getByTestId('passkey-evm-warning')).toHaveCount(0);

  evmAnswer = 'stored';
  await receive.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(address).toHaveAttribute('aria-label', /^0x[0-9a-fA-F]{40}$/);
  await expect(page.getByTestId('passkey-evm-warning')).toContainText('simulated networks: Ethereum');
});
