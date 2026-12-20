import type { Page } from '@playwright/test';
import { expect, imagesLoaded, test } from './visual/fixtures';
import { openCameraFixture, openSettings, walletPage } from './helpers/passkey-spec';
import {
  BITCOIN_ONLY,
  DESK_ACCOUNT_ID,
  fulfillJson,
  openDesk,
  registerThroughGuidance,
  type WalletConfigFixture,
} from './helpers/passkey-wallet';
import { DEV_ORIGIN, installWaystoneRoutes, serveDevHost, WAYSTONE_CONFIG } from './helpers/passkey-waystone';

// Expert mode of the passkey wallet (switch walletExpertMode, on in test.json): the choice in the settings, the home
// page of Testnet, and the one Receive flow of every network (passkey-network-receive.tsx) with the network choice of
// Mainnet and Testnet, on the phone and on the desktop. The gate's other specs show the wallet with the switch off
// (visual/fixtures.ts switches it off at runtime); this spec lifts that switch-off. wallet-api's settings (GET and POST
// /v1/wallet/settings) are answered by the gate (helpers/passkey-wallet.ts, `settings`); a POST changes only the field
// it names. On the gate's local host Mutinynet, Lightning and Waystone show the unavailable state every network shares;
// Waystone itself runs on the DEV host, where the wallet offers it (helpers/passkey-waystone.ts). Every state is listed
// in e2e/visual/passkey-catalog.json.

test.describe.configure({ mode: 'parallel' });

const SIZES = {
  desk: { width: 1280, height: 720 },
  phone: { width: 390, height: 844 },
} as const;
type Size = keyof typeof SIZES;

// The networks of each mode, as the choice names them. The gate's Bitcoin is the regtest chain of a build that never
// deploys, named by its chain.
const GATE_BITCOIN = 'Bitcoin Regtest';
const MAINNET_CHOICES = [GATE_BITCOIN, 'Spark', 'Lightning'];
const TESTNET_CHOICES = ['Bitcoin Testnet (Mutinynet)', 'Waystone'];

// Bitcoin and Spark, as wallet-api's config of the gate enables them; the Lightning address is off on the local host
// (LIGHTNING_ADDRESS_DOMAINS of @dfx.swiss/wallet names none for it), so its choice shows the unavailable state.
const BITCOIN_AND_SPARK: WalletConfigFixture = {
  ...BITCOIN_ONLY,
  families: { bitcoin: true, evm: false, spark: true },
};

const MAINNET = { currency: 'CHF' };
const TESTNET = { currency: 'CHF', expertMode: true, networkMode: 'testnet' };

/** The switch walletExpertMode as test.json has it: on, without the gate's runtime switch-off. */
async function switchOn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    delete (window as unknown as { __dfxWalletExpertModeOff?: boolean }).__dfxWalletExpertModeOff;
  });
}

// The first line of the Spark identity proof (SPARK_IDENTITY_PROOF_TITLE of @dfx.swiss/wallet, which Playwright's Node
// cannot import); a device that finds another title refuses the challenge, so a change of the package shows here.
const SPARK_IDENTITY_PROOF_TITLE = 'DFX wallet: prove Spark identity';

/**
 * wallet-api's challenge of the Spark identity proof (`POST /v1/wallet/spark/identity-challenge`), which the device
 * signs before it stores its Spark address: the message of the session's account, as wallet-api builds it
 * (sparkIdentityProofMessage of @dfx.swiss/wallet), so the address sync of a wallet with Spark ends without a refusal.
 */
async function answerSparkChallenge(page: Page): Promise<void> {
  await page.route('**/v1/wallet/spark/identity-challenge', (route) => {
    const { identityPublicKey, purpose } = JSON.parse(route.request().postData() ?? '{}') as {
      identityPublicKey: string;
      purpose: string;
    };
    const challenge = 'c'.repeat(64);
    const message = [
      SPARK_IDENTITY_PROOF_TITLE,
      `purpose: ${purpose}`,
      `account: ${DESK_ACCOUNT_ID}`,
      `identity: ${identityPublicKey}`,
      `challenge: ${challenge}`,
    ].join('\n');
    return fulfillJson(route, { challenge, message, purpose, identityPublicKey });
  });
}

async function openExpert(page: Page, size: Size, settings: Record<string, unknown>): Promise<void> {
  await page.setViewportSize(SIZES[size]);
  await switchOn(page);
  await openCameraFixture(page);
  // The session names its account (slotKey), which the Spark identity proof binds.
  await openDesk(page, 'unlocked', true, { config: BITCOIN_AND_SPARK, settings, slotKey: true });
  await answerSparkChallenge(page);
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  await expect(page.getByTestId('passkey-mode-loading')).toHaveCount(0);
}

async function shot(page: Page, name: string): Promise<void> {
  // No refusal of a background request of the wallet lies over a baseline.
  await expect(page.getByText('Something went wrong. Your bitcoin is safe. Please try again.')).toHaveCount(0);
  await imagesLoaded(page);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot(name, { fullPage: false });
}

function choices(page: Page) {
  return page.getByRole('group', { name: 'Network' });
}

/** Chooses a network of the Receive or Send page and waits until it is the chosen one. */
async function chooseNetwork(page: Page, name: string): Promise<void> {
  const choice = choices(page).getByRole('button', { name, exact: true });
  if ((await choice.getAttribute('aria-pressed')) !== 'true') await choice.click();
  await expect(choice).toHaveAttribute('aria-pressed', 'true');
}

for (const size of Object.keys(SIZES) as Size[]) {
  test.describe(`Expert mode on the ${size}`, () => {
    test('turns Expert mode on in the settings and chooses Testnet, then the home page shows only Testnet', async ({
      page,
    }) => {
      await openExpert(page, size, MAINNET);
      await expect(page.getByText('Received Bitcoin', { exact: true })).toBeVisible();
      await openSettings(page);
      const sheet = page.getByRole('dialog', { name: 'Settings' });
      const expert = sheet.getByRole('group', { name: 'Expert mode' });
      await expect(expert.getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
      await expert.scrollIntoViewIfNeeded();
      await shot(page, `passkey-expert-${size}-settings-off.png`);

      await expert.getByRole('button', { name: 'On' }).click();
      const network = sheet.getByRole('group', { name: 'Network' });
      await expect(network.getByRole('button', { name: 'Mainnet' })).toHaveAttribute('aria-pressed', 'true');
      await network.getByRole('button', { name: 'Testnet' }).click();
      await expect(network.getByRole('button', { name: 'Testnet' })).toHaveAttribute('aria-pressed', 'true');
      await shot(page, `passkey-expert-${size}-settings-testnet.png`);

      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      const testnet = page.getByRole('region', { name: 'Testnet' });
      await expect(testnet).toBeVisible();
      await expect(page.getByText('Received Bitcoin', { exact: true })).toHaveCount(0);
      await expect(testnet.getByTestId('passkey-testnet-network')).toHaveCount(2);
      await shot(page, `passkey-expert-${size}-testnet-home.png`);
    });

    test('Receive on Mainnet: the three networks, then the same deposit view for each', async ({ page }) => {
      await openExpert(page, size, MAINNET);
      await page.getByRole('button', { name: 'Receive', exact: true }).click();
      const receive = walletPage(page, 'Receive');
      await expect(receive.getByRole('heading', { level: 1, name: 'Receive' })).toBeVisible();
      await expect(choices(page).getByRole('button')).toHaveText(MAINNET_CHOICES);
      await expect(page.getByTestId('passkey-network-hint')).toBeVisible();
      await shot(page, `passkey-expert-${size}-receive-mainnet.png`);

      for (const [network, name] of [
        [GATE_BITCOIN, 'bitcoin'],
        ['Spark', 'spark'],
      ] as const) {
        await chooseNetwork(page, network);
        await expect(page.getByTestId('passkey-deposit-network')).toHaveText(network);
        await expect(page.getByTestId('passkey-receive-qr').locator('svg')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Copy' })).toBeEnabled();
        await shot(page, `passkey-expert-${size}-receive-${name}.png`);
      }
      await chooseNetwork(page, 'Lightning');
      await expect(page.getByTestId('passkey-deposit-unavailable')).toHaveText(
        /Lightning is not available for this wallet right now\./,
      );
      await shot(page, `passkey-expert-${size}-receive-lightning-unavailable.png`);
    });

    test('Receive and Send on Testnet: the two networks and their unavailable state, no Bank purchase', async ({
      page,
    }) => {
      await openExpert(page, size, TESTNET);
      await expect(page.getByRole('region', { name: 'Testnet' })).toBeVisible();
      await page.getByRole('button', { name: 'Receive', exact: true }).click();
      await expect(choices(page).getByRole('button')).toHaveText(TESTNET_CHOICES);
      await chooseNetwork(page, 'Bitcoin Testnet (Mutinynet)');
      await expect(page.getByTestId('passkey-deposit-test')).toHaveText('TEST NETWORK – no value');
      await expect(page.getByTestId('passkey-deposit-unavailable')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Bank purchase' })).toHaveCount(0);
      await shot(page, `passkey-expert-${size}-receive-mutinynet-unavailable.png`);

      await walletPage(page, 'Receive').getByRole('button', { name: 'Back' }).click();
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(choices(page).getByRole('button')).toHaveText(TESTNET_CHOICES);
      await expect(page.getByTestId('passkey-network-hint')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Paste', exact: true })).toHaveCount(0);
      await shot(page, `passkey-expert-${size}-send-testnet.png`);
    });

    test('Waystone of Testnet on the DEV host: its section, its deposit view and its Send', async ({ page }) => {
      await page.setViewportSize(SIZES[size]);
      await switchOn(page);
      await openCameraFixture(page);
      await serveDevHost(page);
      await openDesk(page, 'unlocked', true, { origin: DEV_ORIGIN, config: WAYSTONE_CONFIG, settings: TESTNET });
      const routes = await installWaystoneRoutes(page);
      await registerThroughGuidance(page);
      const section = page.getByTestId('waystone');
      await expect(section.getByTestId('waystone-network-name')).toHaveText(
        'Official public test network of waystone.info',
      );
      await expect(section.getByTestId('waystone-balance')).toHaveText('13000 sats');
      await shot(page, `passkey-expert-${size}-testnet-home-waystone.png`);

      // Receive of the section is the wallet's Receive page with Waystone chosen: the deposit view of every network.
      await section.getByRole('button', { name: 'Receive', exact: true }).click();
      await expect(page).toHaveURL(/\/wallet\/receive\?(?:.*&)?network=waystone(?:&|$)/);
      await expect(page.getByTestId('passkey-deposit-network')).toHaveText(/^Waystone/);
      await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', routes.own() ?? '');
      await expect(page.getByTestId('passkey-receive-qr').locator('svg')).toBeVisible();
      await shot(page, `passkey-expert-${size}-receive-waystone.png`);

      // Send of the section is the wallet's Send page with Waystone chosen, whose sheet holds the payment.
      await walletPage(page, 'Receive').getByRole('button', { name: 'Back' }).click();
      await section.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page).toHaveURL(/\/wallet\/send\?(?:.*&)?network=waystone(?:&|$)/);
      const send = page.getByRole('dialog', { name: 'Send on Waystone' });
      await expect(send.getByRole('button', { name: 'Enter', exact: true })).toBeVisible();
      await shot(page, `passkey-expert-${size}-send-waystone.png`);
      await send.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(send).toHaveCount(0);
      await expect(choices(page).getByRole('button')).toHaveText(TESTNET_CHOICES);
    });
  });
}
