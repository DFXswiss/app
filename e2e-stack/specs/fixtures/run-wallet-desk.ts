/**
 * The desk of the run's new wallet (fixture `runWallet` of fixtures/environment.ts) in the glass design (switch
 * walletGlassDesign), for the shared specs of the DFX Web Wallet.
 *
 * The app greets a new wallet with its welcome view only once every source of its balance and history said that it holds
 * nothing (walletEmpty, src/components/home/wallet/passkey-empty-wallet.ts). wallet-api's Bitcoin account is one of
 * them, and it is `complete` only where wallet-api's sync service syncs the wallet's Bitcoin chain. Which chains it syncs
 * belongs to the deployment (SYNC_BITCOIN_BLOCKCHAINS of wallet-api): the test stack syncs its regtest, while a
 * deployment may offer the network Bitcoin and sync no chain. There nobody knows that the wallet is empty, so the app
 * keeps its normal desk with Actions, total and history, for as long as the wallet is open.
 *
 * So a test asks wallet-api first and then demands the one desk that belongs to the answer: never either of both, and
 * the welcome view again by itself as soon as the deployment syncs the chain.
 *
 * A listed module (ALLOWED_LOCAL_MODULES of test-environments.ts): it reads the page and one public GET of wallet-api.
 */

import type { APIRequestContext, Locator, Page, Response } from '@playwright/test';
import { expect, runEnvironment, test } from './environment';
import { syncsChain } from './run-wallet';

/** How long a desk may take to show; below the 60 s of a test, so a wait that runs out ends with its own reason. */
const DESK_MS = 30_000;

/** The desk of the new wallet: greeted as empty, or the normal one of a wallet whose state wallet-api cannot know. */
export type NewWalletDesk = 'welcome' | 'actions';

/** Whether wallet-api of the run syncs the Bitcoin chain of the run's wallet; recorded on the case. */
async function bitcoinSynced(request: APIRequestContext): Promise<boolean> {
  const { ci, name, apiUrl } = runEnvironment();
  // The test stack syncs the chain of its wallets (compose.yml, SYNC_BITCOIN_BLOCKCHAINS), so there is nothing to ask.
  if (ci) return true;
  const response = await request.get(`${apiUrl}/v1/wallet/esplora/Bitcoin/blocks/tip/height`);
  const synced = syncsChain(response.status(), await response.text());
  test.info().annotations.push({
    type: 'wallet-api chain',
    description: synced
      ? `wallet-api of ${name} syncs Bitcoin: an empty wallet is greeted`
      : `wallet-api of ${name} syncs no Bitcoin chain (503 ChainNotSynced): the desk of a wallet whose state is unknown`,
  });
  return synced;
}

/** One of the two actions of the desk; where it leads to a selection its name says so ("Receive or buy"). */
export function deskAction(page: Page, action: 'Receive' | 'Send'): Locator {
  return page
    .getByRole('navigation', { name: 'Actions' })
    .getByRole('button', { name: action === 'Receive' ? /^Receive( or buy)?$/ : /^Send( or sell)?$/ });
}

/**
 * Waits for the welcome view. Where it does not come, the failure names what wallet-api last said about the two sources
 * that hold it back most: whether the Bitcoin account is complete, and the state of the portfolio.
 */
async function expectWelcome(page: Page): Promise<void> {
  const last: { account?: string; portfolio?: string } = {};
  const onResponse = (response: Response): void => {
    const { pathname } = new URL(response.url());
    const source = /\/v1\/wallet\/bitcoin\/[^/]+\/account$/.test(pathname)
      ? 'account'
      : pathname.endsWith('/v1/wallet/portfolio')
        ? 'portfolio'
        : undefined;
    if (!source || response.request().method() === 'OPTIONS') return;
    void response
      .json()
      .catch(() => null)
      .then((body: { complete?: unknown; historyComplete?: unknown; state?: unknown; code?: unknown } | null) => {
        last[source] =
          `${response.status()}` +
          (body?.code === undefined ? '' : ` ${String(body.code)}`) +
          (source === 'account'
            ? ` complete ${String(body?.complete)}, historyComplete ${String(body?.historyComplete)}`
            : ` state ${String(body?.state)}`);
      });
  };
  page.on('response', onResponse);
  try {
    await expect(page.getByTestId('passkey-welcome')).toBeVisible({ timeout: DESK_MS });
  } catch (error) {
    const none = 'none during the wait';
    throw new Error(
      `The new wallet was not greeted within ${DESK_MS} ms, although wallet-api syncs its Bitcoin chain. ` +
        `wallet-api's last answers during the wait: Bitcoin account ${last.account ?? none}; ` +
        `portfolio ${last.portfolio ?? none}. ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    page.off('response', onResponse);
  }
}

/**
 * Checks the desk the glass design owes the run's new wallet and says which one it is:
 * - `welcome`, where wallet-api syncs the wallet's Bitcoin chain: the welcome view must show, in place of the Actions;
 * - `actions`, where it syncs none: Receive and Send must show, and no welcome view.
 */
export async function newWalletDesk(page: Page, request: APIRequestContext): Promise<NewWalletDesk> {
  if (await bitcoinSynced(request)) {
    await expectWelcome(page);
    await expect(page.getByRole('navigation', { name: 'Actions' })).toHaveCount(0);
    return 'welcome';
  }
  await expect(deskAction(page, 'Receive')).toBeEnabled({ timeout: DESK_MS });
  await expect(deskAction(page, 'Send')).toBeEnabled();
  await expect(page.getByTestId('passkey-welcome')).toHaveCount(0);
  return 'actions';
}

/** The welcome view's rows to start with: Buy Bitcoin where a bank purchase is offered, and Transfer to your wallet. */
export function welcomeStart(page: Page, row: 'Buy Bitcoin' | 'Transfer to your wallet'): Locator {
  return page
    .getByRole('region', { name: 'How would you like to start?' })
    .getByRole('button', { name: row === 'Buy Bitcoin' ? /^Buy Bitcoin / : /^Transfer to your wallet / });
}

/** Opens the selection behind an action of the desk that also buys or sells, and returns it. */
export async function openSelection(page: Page, action: 'Receive' | 'Send'): Promise<Locator> {
  await page
    .getByRole('navigation', { name: 'Actions' })
    .getByRole('button', { name: action === 'Receive' ? 'Receive or buy' : 'Send or sell', exact: true })
    .click();
  const selection = page.getByRole('region', { name: action }).locator('.passkey-action-choice');
  await expect(selection).toBeVisible({ timeout: DESK_MS });
  return selection;
}

/**
 * Opens Receive, or the camera of Send, from the Actions as a customer does: directly, or through the row of the
 * selection where the action also buys or sells. Only the glass design has such an action, named "Receive or buy" or
 * "Send or sell" by its aria-label; the buttons of the other design have none.
 */
export async function openFromActions(page: Page, action: 'Receive' | 'Send'): Promise<void> {
  const button = deskAction(page, action);
  await expect(button).toBeEnabled({ timeout: DESK_MS });
  if (!/ or (buy|sell)$/.test((await button.getAttribute('aria-label')) ?? '')) {
    return button.click({ timeout: DESK_MS });
  }
  const selection = await openSelection(page, action);
  await selection.getByRole('button', { name: action === 'Receive' ? /^Receive / : /^Scan QR code / }).click();
}

/** After Back on a page opened from the desk: over the selection of its action, where it was opened there, to the desk. */
export async function backOverSelection(page: Page, action: 'Receive' | 'Send'): Promise<void> {
  const settings = page.getByRole('button', { name: 'Settings' });
  const opened = page.getByRole('region', { name: action });
  await expect(settings.or(opened.locator('.passkey-action-choice')).first()).toBeVisible({ timeout: DESK_MS });
  if (!(await settings.isVisible())) await opened.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(settings).toBeVisible({ timeout: DESK_MS });
}
