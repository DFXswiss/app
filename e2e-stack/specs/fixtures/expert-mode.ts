import path from 'node:path';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { appSwitch, followSwitch, RUNTIME_SWITCH_OFF_ANNOTATION, runSwitchSet } from './feature-switches';
import { backToDesk, expectDesk } from './passkey-wallet';

/**
 * The spec files of the harness that test Expert mode itself (Testnet and its Waystone row): they get no runtime
 * switch-off and follow walletExpertMode of the switch set of the run in their cases.
 */
export const EXPERT_MODE_SPECS: readonly string[] = [
  'passkey-waystone-registration.spec.ts',
  'passkey-wallet-networks-dev.spec.ts',
];

/**
 * The annotation of a single case that tests Expert mode in a spec file that otherwise does not: declared in the details
 * of the case (`test(title, EXPERT_MODE_CASE, …)`), so the page fixture sets no runtime switch-off for it either, and
 * the case follows walletExpertMode itself.
 */
export const EXPERT_MODE_CASE = { annotation: { type: 'expert-mode', description: 'follows walletExpertMode' } };

/**
 * Whether the app builds of this run read the runtime switch-off `window.__dfxWalletExpertModeOff`: `expertModeOn` of
 * src/components/home/wallet/passkey-network-mode.ts reads it only in a development build and in a build whose
 * FEATURE_ENVIRONMENT is `test`. The harness builds production builds with the name of its switch set
 * (images/frontend/Dockerfile), so only a run of the set `test` reads it; a build of prd.json ignores it.
 */
export function expertModeOverrideRead(): boolean {
  return runSwitchSet() === 'test';
}

/**
 * Sets the runtime switch-off `window.__dfxWalletExpertModeOff` for every page of `context` before its first load: the
 * wallet then shows what a build with walletExpertMode off shows. It switches only off, never on.
 */
export async function switchExpertModeOff(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    (window as unknown as { __dfxWalletExpertModeOff?: boolean }).__dfxWalletExpertModeOff = true;
  });
}

/**
 * Keeps the specs that do not test Expert mode apart from that unrelated switch, as the page fixture of the harness
 * does for every case (fixtures/index.ts), and records what the case ran with:
 * - a spec of EXPERT_MODE_SPECS or a case with EXPERT_MODE_CASE: nothing here; its cases follow walletExpertMode
 *   themselves;
 * - while the set has walletExpertMode on and the build reads the runtime switch-off (expertModeOverrideRead): the
 *   switch-off for every page of `context`, recorded as `walletExpertMode=off` of type RUNTIME_SWITCH_OFF_ANNOTATION,
 *   which the switch report keeps apart from the position of the set (type `switch`);
 * - otherwise (the set has the switch off, or a build of prd.json, which ignores the switch-off): no switch-off is set
 *   or claimed, and the position of the set is recorded with followSwitch.
 */
export async function isolateFromExpertMode(context: BrowserContext, specFile: string): Promise<void> {
  if (EXPERT_MODE_SPECS.includes(path.basename(specFile))) return;
  if (test.info().annotations.some((entry) => entry.type === EXPERT_MODE_CASE.annotation.type)) return;
  if (appSwitch('walletExpertMode') && expertModeOverrideRead()) {
    await switchExpertModeOff(context);
    test.info().annotations.push({ type: RUNTIME_SWITCH_OFF_ANNOTATION, description: 'walletExpertMode=off' });
    return;
  }
  followSwitch('walletExpertMode');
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

/**
 * The rows of a network in the common history, with or without a link to its explorer: `kind` (Waystone: welcomeGrant,
 * received, change, payment) and `status` (queued, confirmed, rejected, a grant's pending, queued, failed or retired)
 * narrow them. The history shows five rows until Show more lists all of them; this opens it first.
 */
export async function historyRows(
  page: Page,
  network: string,
  filter: { kind?: string; status?: string } = {},
): Promise<Locator> {
  const history = page.getByRole('region', { name: 'History' });
  const more = history.getByRole('button', { name: 'Show more', exact: true });
  if (await more.isVisible()) await more.click();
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
  await page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name: 'Receive', exact: true }).click();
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
