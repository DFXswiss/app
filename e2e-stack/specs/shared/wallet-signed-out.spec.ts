/**
 * The DFX Web Wallet before any wallet is open, against the environment's own services: what a device without a wallet
 * of this site sees on /wallet and on the direct entry for a new wallet, /wallet/new.
 *
 * - /wallet asks for the passkey by itself; the virtual passkey device of the fixture `virtualPasskey`
 *   (fixtures/environment.ts) holds none of this site, so the choice shows: open an existing wallet or create a new
 *   one. Create a new wallet leads to the welcome step with its name field and Create wallet, which the test does not
 *   press.
 * - /wallet/new (switch walletNewEntry) opens the welcome step at once and asks for no passkey before Create wallet:
 *   no POST /v1/wallet/authenticate/begin leaves from before the page opens until the welcome step shows.
 *
 * Neither test creates a wallet: the run's one wallet is the fixture `runWallet` (the other files of the area Wallet).
 * The prompt of /wallet stores a challenge at wallet-api (POST /v1/wallet/authenticate/begin, a write of the dev list);
 * nothing else is written. Not covered: a passkey the device holds but wallet-api does not know (the virtual device of
 * the run holds no passkey of another wallet), the platform hints of other browsers (the run uses Chromium), and the
 * screen of an unknown path below /wallet, which reports itself with POST /v1/log/clientError, a write the lists never
 * take (docs/test-environments.md, "The DFX Web Wallet on dev").
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"); its line of
 * e2e-stack/test-environments.json says where it runs. Owns no route: /wallet and /wallet/new belong to the ci-only
 * passkey specs. What the tests plant: nothing.
 */

import type { Request } from '@playwright/test';
import { expect, featureSwitch, runEnvironment, test } from '../fixtures/environment';

/** The label of the wallet name on the welcome step, without and with the glass design (switch walletGlassDesign). */
const WALLET_NAME = /Wallet name|Give your wallet a name/;

test.describe('DFX Web Wallet: signed out', () => {
  test(
    'a device without a wallet is asked whether it has one and can start a new wallet',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Signed out' },
        { type: 'topic-label', description: 'Wallet offers to open or create a wallet' },
      ],
    },
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    async ({ page, virtualPasskey }) => {
      const app = runEnvironment().passkeyAppUrl;
      await page.goto(`${app}/wallet?lang=en`);

      await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('button', { name: 'Log in with existing wallet' })).toBeVisible();
      await page.getByRole('button', { name: 'Create a new wallet' }).click();

      // The welcome step of a new wallet; Create wallet would register one, so the test stops here.
      await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toBeVisible();
      await expect(page.getByLabel(WALLET_NAME)).toBeEditable();
      await expect(page.getByRole('button', { name: 'Create wallet' })).toBeEnabled();
    },
  );

  test(
    'the direct entry for a new wallet opens its welcome step without asking for a passkey',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Signed out' },
        { type: 'topic-label', description: 'New wallet link opens the welcome step' },
      ],
    },
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    async ({ page, virtualPasskey }) => {
      test.skip(!featureSwitch('walletNewEntry'), 'walletNewEntry is off in this environment: /wallet/new is no page');
      const app = runEnvironment().passkeyAppUrl;

      // A passkey prompt starts with POST …/wallet/authenticate/begin: watched from before the page opens until the
      // welcome step and its controls show.
      const prompts: string[] = [];
      const watch = (request: Request): void => {
        if (/\/wallet\/authenticate\/begin$/.test(new URL(request.url()).pathname)) {
          prompts.push(`${request.method()} ${request.url()}`);
        }
      };
      page.on('request', watch);
      try {
        await page.goto(`${app}/wallet/new?lang=en`);

        await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toBeVisible({
          timeout: 30_000,
        });
        await expect(page.getByLabel(WALLET_NAME)).toBeEditable();
        await expect(page.getByRole('button', { name: 'Create wallet' })).toBeEnabled();
        await expect(page.getByText('Do you already have a DFX Web Wallet?')).toHaveCount(0);
      } finally {
        page.off('request', watch);
      }
      expect(prompts, 'no passkey prompt before Create wallet').toEqual([]);
    },
  );
});
