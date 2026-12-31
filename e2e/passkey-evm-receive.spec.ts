import { expect, test } from './visual/fixtures';
import { openDesk, walletNetworks } from './helpers/passkey-wallet';
import {
  chooseDeskAction,
  expectWholeInViewport,
  registerThroughGuidance,
  waitForGlassRest,
  walletPage,
} from './helpers/passkey-spec';

// Baselines of the EVM address on the Receive page (src/components/home/wallet/passkey-evm-receive.tsx): the page with
// EVM as a further choice, the choice of the EVM network, and the address with the warning that names the networks it
// receives on, on a phone and on a desktop. Every state is listed in e2e/visual/passkey-catalog.json. The wallet-api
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
  await expect(page.getByTestId('passkey-evm-warning')).toContainText('Ethereum, BNB Smart Chain, Polygon');
  await shot('passkey-receive-evm.png');

  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(address).toBeVisible();
  await shot('passkey-receive-evm-desktop.png');
});
