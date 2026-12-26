/**
 * The sell wallet lists of two partner modes for a visitor without a session: the tiles offered after Alby's removal.
 * Moved unchanged from sell-swap.spec.ts.
 *
 * The partner modes (?mode=bitcoinonly, ?mode=kevinsoell) are app configuration (src/config/feature-tree.ts); the tile
 * pages read only the start reads the lists already name. Nothing is signed or connected: the tests stop at the
 * hardware-wallet selection. The switch walletEntryPoints is read from the switch set of the environment the run tests
 * (fixtures/environment.ts, featureSwitch): the switch set of the run in `ci`, as sell-swap.spec.ts read it.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: `/` is claimed by auth.spec.ts (registry/auth-account.ts), whose other cases open it.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import type { Page } from '@playwright/test';
import { expect, featureSwitch, test } from '../fixtures/environment';

/**
 * The visible tiles of the page are exactly `expected` (in any order), polled with a limit: a tile whose picture is
 * still loading has no size yet and is not `:visible`, so a list read once right after the first tile showed can miss
 * one (seen on dev for "ledger" and "dfx-passkey-wallet").
 */
async function expectVisibleTiles(page: Page, expected: string[], message: string): Promise<void> {
  await expect
    .poll(
      async () =>
        (
          await page
            .locator('[data-dfx-tile]:visible')
            .evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('data-dfx-tile') ?? ''))
        ).sort(),
      { message, timeout: 15000 },
    )
    .toEqual([...expected].sort());
}

test.describe('Partner sell wallet lists', () => {
  test(
    'bitcoinonly sell offers the hardware-wallet tile, the DFX Wallet tile with walletEntryPoints, and opens the hardware wallets',
    {
      annotation: [
        { type: 'topic-group', description: 'Sell / Wallet partners' },
        { type: 'topic-label', description: 'Bitcoin-only partner: sell with a hardware wallet' },
      ],
    },
    async ({ page }) => {
      test.setTimeout(90000);

      await page.goto('/?mode=bitcoinonly&lang=en');
      // Ready when the sell tile shows and the app has read the address (it takes `lang` out after its start,
      // src/contexts/app-handling.context.tsx), so the partner mode is applied before the tile is tapped.
      await expect(page.locator('img[src$="/verkaufen_en.jpg"]')).toBeVisible({ timeout: 15000 });
      await expect.poll(() => new URL(page.url()).searchParams.has('lang'), { timeout: 15000 }).toBe(false);
      await page.locator('img[src$="/verkaufen_en.jpg"]').click();

      // bitcoinonly-sell has a single Bitcoin tile, so the app descends into its wallet list, which offers the DFX
      // Wallet and the hardware-wallet tile. The DFX Wallet tile shows on this page host only with the switch
      // walletEntryPoints (the environment's switch set decides). With it, the list holds exactly these two tiles and
      // the hardware-wallet tile opens the hardware wallets; without it, the hardware-wallet tile is the only one left
      // and the app descends into the hardware-wallet selection right away (as in the kevinsoell case below).
      if (featureSwitch('walletEntryPoints')) {
        await expect(page.locator('[data-dfx-tile="hw-wallet"]')).toBeVisible({ timeout: 15000 });
        await expectVisibleTiles(page, ['dfx-passkey-wallet', 'hw-wallet'], 'the bitcoinonly sell wallet list');
        await page.locator('[data-dfx-tile="hw-wallet"]').click();
      }
      await expect(page.locator('[data-dfx-tile="bitbox"]')).toBeVisible({ timeout: 15000 });
      await expectVisibleTiles(page, ['bitbox', 'ledger', 'trezor'], 'the hardware-wallet list');
      await expect(page.locator('[data-dfx-tile="alby"]')).toHaveCount(0);
    },
  );

  test(
    'kevinsoell sell offers only the hardware-wallet tile and opens the hardware wallets',
    {
      annotation: [
        { type: 'topic-group', description: 'Sell / Wallet partners' },
        { type: 'topic-label', description: 'Bitcoin and token partner: sell with a hardware wallet' },
      ],
    },
    async ({ page }) => {
      test.setTimeout(90000);

      await page.goto('/?mode=kevinsoell&lang=en');
      // Ready as in the case above: the sell tile shows and the app has read the address.
      await expect(page.locator('img[src$="/verkaufen_en.jpg"]')).toBeVisible({ timeout: 15000 });
      await expect.poll(() => new URL(page.url()).searchParams.has('lang'), { timeout: 15000 }).toBe(false);
      await page.locator('img[src$="/verkaufen_en.jpg"]').click();

      // kevinsoell-sell also offers an ERC20 tile, so Bitcoin has to be selected explicitly.
      await expect(page.locator('img[src$="/bitcoinlightning_en.jpg"]')).toBeVisible({ timeout: 15000 });
      await page.locator('img[src$="/bitcoinlightning_en.jpg"]').click();

      // This partner allows only the hardware-wallet tile, whose page is the only tile on the list,
      // so the app descends one step further into the hardware-wallet selection right away.
      await expect(page.locator('[data-dfx-tile="bitbox"]')).toBeVisible({ timeout: 15000 });
      // The hardware-wallet list is exactly these three tiles.
      await expectVisibleTiles(page, ['bitbox', 'ledger', 'trezor'], 'the hardware-wallet list');
      await expect(page.locator('[data-dfx-tile="alby"]')).toHaveCount(0);
    },
  );
});
