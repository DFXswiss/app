import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { chooseDeskAction, backToDesk, expectDesk, glassOn, openHistory } from './passkey-wallet';
import { walletApiConfig } from './wallet-api';

export type TestnetNetwork = 'mutinynet' | 'waystone';

/**
 * The harness builds every app with the switch set of the run; in the test switch set (src/config/features/test.json) the
 * switch walletExpertMode is on. Its specs show the wallet as a build with the switch off has it: this sets the runtime
 * switch-off `window.__dfxWalletExpertModeOff` of passkey-network-mode.ts (`expertModeOn`), which only a development
 * build and a build of the test switch set read and which switches only off. The visual gate does the same
 * (e2e/visual/fixtures.ts); e2e/passkey-expert-mode.spec.ts, the Waystone registration suite and the opt-in Waystone
 * DEV acceptance cover the switch on.
 */
export async function switchExpertModeOff(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    (window as unknown as { __dfxWalletExpertModeOff?: boolean }).__dfxWalletExpertModeOff = true;
  });
}

/**
 * Lifts the runtime switch-off of the page fixture (registered after it, so it runs after it on every load of the
 * context): Expert mode then follows the switch walletExpertMode of the build's switch set (src/config/features/*.json,
 * the set of the run). It never switches it on where that set has it off. With the switch on, the settings offer Expert
 * mode only while wallet-api offers a network of Testnet (`networks` of its config answer, testnetNetworks;
 * expertModeOffered of passkey-network-mode.ts).
 */
export async function switchExpertModeOn(page: Page): Promise<void> {
  await page.context().addInitScript(() => {
    delete (window as unknown as { __dfxWalletExpertModeOff?: boolean }).__dfxWalletExpertModeOff;
  });
}

/**
 * The choice Off and On of Expert mode in the open settings: the glass design unfolds it below a row of that name, without
 * it the choice stands in the group Display.
 */
export async function expertModeChoice(sheet: Locator): Promise<Locator> {
  if (!glassOn()) return sheet.getByRole('group', { name: 'Expert mode', exact: true });
  await sheet.getByRole('button', { name: 'Expert mode' }).click();
  return sheet.getByRole('group', { name: 'Additional features' });
}

/**
 * Settings -> Expert mode -> Testnet, as a visitor does (DFXswiss/app#2315): each choice shows as made only once
 * wallet-api stored it (POST /v1/wallet/settings, DFXswiss/wallet-api#232); the desk then shows Testnet's one notice and
 * the asset list of Testnet's networks. Returns those networks, as wallet-api in DEV offers them. Call it only where
 * wallet-api offers one: without any the settings have no Expert mode.
 */
export async function enterTestnet(page: Page): Promise<readonly TestnetNetwork[]> {
  await page.getByRole('button', { name: 'Settings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  const on = (await expertModeChoice(sheet)).getByRole('button', { name: 'On', exact: true });
  await on.click({ timeout: 60_000 });
  await expect(on).toHaveAttribute('aria-pressed', 'true', { timeout: 60_000 });
  const network = sheet.getByRole('group', { name: 'Network' });
  await network.getByRole('button', { name: 'Testnet', exact: true }).click();
  await expect(network.getByRole('button', { name: 'Testnet', exact: true })).toHaveAttribute('aria-pressed', 'true', {
    timeout: 60_000,
  });
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  const offered = await testnetNetworks();
  await expectTestnet(page, offered);
  return offered;
}

/** The test networks wallet-api in DEV offers: `networks` of its GET /v1/wallet/config, in the order the app lists them. */
export async function testnetNetworks(): Promise<readonly TestnetNetwork[]> {
  const { networks } = (await walletApiConfig('dev')) as { networks?: Record<string, unknown> };
  if (!networks) throw new Error('GET /v1/wallet/config of wallet-api dev names no networks');
  const offered: TestnetNetwork[] = [];
  if (networks.BitcoinMutinynet === true) offered.push('mutinynet');
  if (networks.Waystone === true) offered.push('waystone');
  return offered;
}

/**
 * Whether the wallet shows Testnet by itself, without a stored mode and also with the switch walletExpertMode off:
 * wallet-api in DEV offers no network of Mainnet and no Ethereum address (its family `evm` with the network Ethereum,
 * enabledFamilies of passkey-desk.tsx), but a test network (offeredMode and offersMode of passkey-network-mode.ts). For a
 * hosted build, whose session runs on Bitcoin mainnet.
 */
export async function opensOnTestnet(): Promise<boolean> {
  const { families, networks } = (await walletApiConfig('dev')) as {
    families?: Record<string, unknown>;
    networks?: Record<string, unknown>;
  };
  const mainnet = ['Bitcoin', 'Spark', 'Lightning'].some((id) => networks?.[id] === true);
  const ethereum = families?.evm === true && networks?.Ethereum === true;
  return !mainnet && !ethereum && (await testnetNetworks()).length > 0;
}

/**
 * The desk of an account that chose Testnet: the one Testnet notice and exactly the `offered` test networks, in their
 * order; no row names a network, and there is no Waystone section of its own. Where wallet-api offers no test network, the
 * wallet shows Mainnet (offeredMode of passkey-network-mode.ts): no notice and no test network.
 */
export async function expectTestnet(page: Page, offered: readonly TestnetNetwork[]): Promise<void> {
  if (offered.length === 0) {
    await expectDesk(page);
    await expect(page.getByTestId('passkey-testnet-notice')).toHaveCount(0);
    for (const network of ['mutinynet', 'waystone'] as const) await expectNoTestnetNetwork(page, network);
    return;
  }
  await expect(page.getByTestId('passkey-testnet-notice')).toHaveCount(1, { timeout: 60_000 });
  await expect(page.getByTestId('passkey-testnet')).toHaveAttribute(
    'data-networks',
    new RegExp(`^${offered.map((network) => `${network}=[a-z]+`).join(' ')}$`),
    { timeout: 60_000 },
  );
  await expect(page.getByRole('region', { name: 'Your assets' }).locator('[data-network]')).toHaveCount(0);
  await expect(page.getByTestId('waystone')).toHaveCount(0);
}

/** Waits until a test network of the home page has the state: the asset list names assets, never a network. */
export async function expectTestnetNetwork(
  page: Page,
  network: TestnetNetwork,
  state: 'loading' | 'ready' | 'unavailable' | 'error',
  options: { timeout?: number } = {},
): Promise<void> {
  await expect(page.locator(`[data-testid="passkey-testnet"][data-networks~="${network}=${state}"]`)).toHaveCount(
    1,
    options,
  );
}

/** The home page has no such test network: no state, no notice. */
export async function expectNoTestnetNetwork(page: Page, network: TestnetNetwork): Promise<void> {
  await expect(page.locator(`[data-testid="passkey-testnet"][data-networks*="${network}="]`)).toHaveCount(0);
  await expect(testnetNotice(page, network)).toHaveCount(0);
}

/** The notice of a test network that is not available or failed (its sentence, Try again), beside the asset list. */
export function testnetNotice(page: Page, network: TestnetNetwork): Locator {
  return page.locator(`[data-testid="passkey-testnet-network-notice"][data-network="${network}"]`);
}

/** Shows every loaded entry of the desk's history: unfolds it (glass design) or asks for more than its preview. */
export async function expandHistory(page: Page): Promise<void> {
  await openHistory(page);
  const more = page.getByRole('region', { name: 'History' }).getByRole('button', { name: 'Show more', exact: true });
  if (await more.isVisible()) await more.click();
}

/**
 * The rows of a network in the common history, with or without a link to its explorer: `kind` (Waystone: welcomeGrant,
 * received, change, payment) and `status` (queued, confirmed, rejected, a grant's pending, queued, failed or retired)
 * narrow them. The history is folded (glass design) or shows a preview until Show more; this shows all of it first.
 */
export async function historyRows(
  page: Page,
  network: string,
  filter: { kind?: string; status?: string } = {},
): Promise<Locator> {
  const history = page.getByRole('region', { name: 'History' });
  await expandHistory(page);
  let marks = `[data-network="${network}"]`;
  if (filter.kind) marks += `[data-kind="${filter.kind}"]`;
  if (filter.status) marks += `[data-status="${filter.status}"]`;
  return history.locator(`[data-testid="passkey-history-link"]${marks}, [data-testid="passkey-history-row"]${marks}`);
}

/**
 * The deposit address of a network, as the one Receive flow shows it: the desk's Receive, the network choice where the
 * mode offers several networks (with one, the page opens it at once without a choice), the deposit view (its card
 * names the address that Copy and Share carry and its QR code holds; for a Lightning address the QR code holds the https
 * payment link `https://<app host>/pl?lightning=LNURL1…` instead), then back to the desk.
 */
export async function depositAddress(page: Page, network: string): Promise<string> {
  await chooseDeskAction(page, 'Receive');
  const choice = page.getByRole('group', { name: 'Network' });
  const direct = page.getByTestId('passkey-deposit-network');
  await expect(choice.or(direct).first()).toBeVisible({ timeout: 120_000 });
  if (await choice.isVisible()) {
    const name = glassOn() && network === 'Bitcoin Onchain' ? 'On-Chain' : network;
    const button = choice.getByRole('button', { name, exact: true });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    // On Mainnet the glass design names the chosen network by its button alone.
    const mainnet = page.locator('[data-testid="passkey-receive-stage"][data-mode="mainnet"]');
    if (glassOn() && (await mainnet.count()) > 0) await expect(direct).toHaveCount(0);
    else await expect(direct).toHaveText(network);
  } else await expect(direct).toHaveText(network);
  const card = page.getByTestId('passkey-receive-address');
  await expect(card).toHaveAttribute('aria-label', /.+/, { timeout: 120_000 });
  const address = (await card.getAttribute('aria-label')) ?? '';
  await backToDesk(page, 'Receive');
  await expectDesk(page);
  return address;
}
