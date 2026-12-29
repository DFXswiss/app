import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { chooseDeskAction, backToDesk, expectDesk } from './passkey-wallet';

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
 * the set of the run). It never switches it on where that set has it off.
 */
export async function switchExpertModeOn(page: Page): Promise<void> {
  await page.context().addInitScript(() => {
    delete (window as unknown as { __dfxWalletExpertModeOff?: boolean }).__dfxWalletExpertModeOff;
  });
}

/**
 * Settings -> Expert mode -> Testnet, as a visitor does (DFXswiss/app#2315): each choice shows as made only once
 * wallet-api stored it (POST /v1/wallet/settings, DFXswiss/wallet-api#232); the desk then shows Testnet's one notice and
 * the asset list of Testnet's networks.
 */
export async function enterTestnet(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  const expert = sheet.getByRole('group', { name: 'Expert mode' });
  await expert.scrollIntoViewIfNeeded();
  await expert.getByRole('button', { name: 'On', exact: true }).click();
  await expect(expert.getByRole('button', { name: 'On', exact: true })).toHaveAttribute('aria-pressed', 'true', {
    timeout: 60_000,
  });
  const network = sheet.getByRole('group', { name: 'Network' });
  await network.getByRole('button', { name: 'Testnet', exact: true }).click();
  await expect(network.getByRole('button', { name: 'Testnet', exact: true })).toHaveAttribute('aria-pressed', 'true', {
    timeout: 60_000,
  });
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expectTestnet(page);
}

/**
 * The desk on Testnet: the one Testnet notice and the one asset list with exactly the test networks wallet-api offers
 * (`networks` of GET /v1/wallet/config: Mutinynet where BitcoinMutinynet is true, Waystone where Waystone is), in
 * their order; no Waystone section of its own. The harness's wallet-api decides which ones; Waystone is one of them in
 * every case that calls this.
 */
export async function expectTestnet(page: Page): Promise<void> {
  await expect(page.getByTestId('passkey-testnet-notice')).toHaveCount(1, { timeout: 60_000 });
  const rows = page.getByRole('region', { name: 'Your assets' }).getByTestId('passkey-asset-row');
  await expect(rows.last()).toHaveAttribute('data-network', 'waystone', { timeout: 60_000 });
  const networks = await rows.evaluateAll((items) => items.map((item) => item.getAttribute('data-network')));
  expect([['waystone'], ['mutinynet', 'waystone']]).toContainEqual(networks);
  await expect(page.getByTestId('waystone')).toHaveCount(0);
}

/** The row of a network in the one asset list of Testnet (data-state: loading, ready, unavailable or error). */
export function testnetRow(page: Page, network: 'mutinynet' | 'waystone'): Locator {
  return page.locator(`[data-testid="passkey-asset-row"][data-network="${network}"]`);
}

export async function expandHistory(history: Locator): Promise<void> {
  const more = history.getByRole('button', { name: /^Show (more|all)$/ });
  if (await more.isVisible()) await more.click();
}

/**
 * The rows of a network in the common history, with or without a link to its explorer: `kind` (Waystone: welcomeGrant,
 * received, change, payment) and `status` (queued, confirmed, rejected, a grant's pending, queued, failed or retired)
 * narrow them. The history shows a preview until Show more or Show all lists all of them; this opens it first.
 */
export async function historyRows(
  page: Page,
  network: string,
  filter: { kind?: string; status?: string } = {},
): Promise<Locator> {
  const history = page.getByRole('region', { name: 'History' });
  await expandHistory(history);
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
  if (await choice.isVisible()) await choice.getByRole('button', { name: network, exact: true }).click();
  await expect(page.getByTestId('passkey-deposit-network')).toHaveText(network);
  const card = page.getByTestId('passkey-receive-address');
  await expect(card).toHaveAttribute('aria-label', /.+/, { timeout: 120_000 });
  const address = (await card.getAttribute('aria-label')) ?? '';
  await backToDesk(page, 'Receive');
  await expectDesk(page);
  return address;
}
