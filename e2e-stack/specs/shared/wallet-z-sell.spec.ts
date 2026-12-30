/**
 * The sale of the DFX Web Wallet for a new customer, end to end against the environment's own services: the sale opens
 * from the run's open passkey wallet (fixture `runWallet`, fixtures/environment.ts: one wallet per run, created
 * through the screens on a virtual passkey device by the first test that asks for it), and its form shows what a
 * customer without a balance and without a bank account gets: the asset of the wallet's network, the balance line, the
 * notice of the missing bank account and a Continue that stays disabled. Back leads to the desk again.
 *
 * It goes no further on purpose. The sale sells Bitcoin on Mainnet, where a new wallet holds nothing and no test coins
 * exist, so no offer is asked for and nothing is sent; the test adds no bank account, so the run stores no payout
 * data. What it stores is the DFX sign-in of the run's wallet, which opens its DFX account at the first sign-in of the
 * run (owner decision of 2026-12-27 for dev; docs/test-environments.md, "The passkey wallet on dev"). The wallet itself
 * is the fixture's.
 *
 * The sale is the one tile of the run's wallet that depends on more than wallet-api: the DFX sign-in of the wallet and
 * the code of the sale flow, which the app loads only on /wallet/sell. Where one of them fails, the page shows a failure
 * state instead of the form (SALE_FAILED below), and the test fails at once with that state and the failed answers,
 * failed loads and console errors of the page since Send, instead of waiting for a form that will not come; where the
 * page shows neither within its wait, the failure names the same. A failed
 * test ends Playwright's worker and the run's wallet with it (the fixture skips every later test of the run's wallet),
 * so the file's name sorts after every other file of the run's wallet (`wallet-z-`) but the total balance
 * (wallet-z-total.spec.ts, which depends on wallet-api's prices and comes last): a failed sale takes only that last
 * check with it, and no tile depends on the sale.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json. The switches walletTradePages and walletSellFlow are read from the switch set of
 * the environment the run tests (fixtures/environment.ts, featureSwitch): without both the wallet has no sale of its
 * own, and the test is skipped - no sale was checked, so it does not pass.
 *
 * A passkey belongs to its relying party, so the run's wallet opens at the address whose passkeys the wallet-api of the
 * run takes (runEnvironment().passkeyAppUrl): the app itself on dev, http://localhost:3001 in the test stack
 * (compose.yml, PASSKEY_ORIGIN; global.setup.ts forwards it to the stack's app), where the wallet's network is the
 * stack's Bitcoin regtest and the new wallet holds nothing either. Owns no route: /wallet and its pages belong to the
 * ci-only passkey specs, which walk the sale itself with a balance and a bank account.
 *
 * What the test plants: nothing. No database, no test data.
 */

import type { ConsoleMessage, Request, Response } from '@playwright/test';
import { expect, featureSwitch, test } from '../fixtures/environment';
import { deskAction, newWalletDesk, openSelection } from '../fixtures/run-wallet-desk';
import { redactText } from '../fixtures/test-environments';

/**
 * The states /wallet/sell shows instead of the form when the sale cannot open, by their test id:
 * - wallet-trade-code-failed: the code of the sale flow did not load (TradeCodeFailed, components/home/wallet-trade.tsx);
 * - passkey-trade-dfx: the DFX sign-in of the wallet failed ("DFX could not be reached", wallet/passkey-desk.tsx);
 * - passkey-trade-locked: the passkey has no keys to sign in to DFX;
 * - wallet-trade-unavailable: the sale is not available for the wallet (wallet-sell/wallet-sell-flow.tsx);
 * - wallet-sell-load-failed: the lists the form needs did not load (wallet-sell/wallet-sell-flow.tsx).
 */
const SALE_FAILED = [
  'wallet-trade-code-failed',
  'passkey-trade-dfx',
  'passkey-trade-locked',
  'wallet-trade-unavailable',
  'wallet-sell-load-failed',
];

/**
 * Until when, counted from the start of the test body, the sale page may take to reach /wallet/sell and show its form
 * or a failure state: below the test timeout of 60 s (playwright.environments.config.ts), so a wait that runs out
 * still fails with its own message and what failed on the page, not with Playwright's test timeout.
 */
const SALE_DEADLINE_MS = 50_000;

test.describe('Passkey wallet: the sale for a new customer', () => {
  test(
    'a fresh passkey wallet opens the sale form, which asks for a bank account and sells nothing without a balance',
    {
      annotation: [
        { type: 'topic-group', description: 'Sell / Passkey wallet' },
        { type: 'topic-label', description: 'New passkey wallet: the sale form opens' },
      ],
    },
    async ({ runWallet, request: api }) => {
      const deadline = Date.now() + SALE_DEADLINE_MS;
      const left = (): number => Math.max(1, deadline - Date.now());
      // The wallet's own sale needs both switches: walletTradePages opens /wallet/sell from "To bank", walletSellFlow
      // shows the two steps there (fixtures/wallet-sell.ts, walletSellFlowOn). Without them the environment has no
      // sale to check: the test is skipped and never passes as a sale check.
      const tradePages = featureSwitch('walletTradePages');
      const sellFlow = featureSwitch('walletSellFlow');
      test.skip(!tradePages || !sellFlow, 'walletTradePages or walletSellFlow is off in this environment: no sale');
      const { page } = runWallet;

      // The open wallet: its settings and its two actions.
      const settings = page.getByRole('button', { name: 'Settings' });
      await expect(settings).toBeVisible();
      const send = deskAction(page, 'Send');
      // The glass design (switch walletGlassDesign) welcomes a wallet that is known to be empty and offers it no sale;
      // where wallet-api cannot know that, its desk keeps the actions (fixtures/run-wallet-desk.ts).
      const glass = featureSwitch('walletGlassDesign');
      const desk = glass ? await newWalletDesk(page, api) : undefined;
      if (!glass) {
        await expect(deskAction(page, 'Receive')).toBeVisible();
        await expect(send).toBeVisible();
      }

      // What went wrong on the page from Send on, for the message of a sale that does not open: answers of 4xx and 5xx
      // (method, path and the API's code, never a query or a body otherwise), loads that failed, and console errors,
      // which also name a load the browser failed without a request event (net::ERR_FAILED of a script).
      const failures: { line: string; code?: string }[] = [];
      const pathOf = (url: string): string => {
        try {
          const parsed = new URL(url);
          return `${parsed.host}${parsed.pathname}`;
        } catch {
          return url.split('?')[0];
        }
      };
      const onResponse = (response: Response): void => {
        const status = response.status();
        if (status < 400) return;
        const request = response.request();
        const entry: { line: string; code?: string } = {
          line: `${request.method()} ${pathOf(response.url())} answered ${status}`,
        };
        failures.push(entry);
        void response
          .json()
          .then((body: unknown) => {
            const code = (body as { code?: unknown } | null)?.code;
            if (typeof code === 'string' || typeof code === 'number') entry.code = String(code);
          })
          .catch(() => undefined);
      };
      const onFailed = (request: Request): void => {
        const reason = request.failure()?.errorText ?? 'no answer';
        failures.push({ line: `${request.method()} ${pathOf(request.url())} failed: ${reason}` });
      };
      const onConsole = (message: ConsoleMessage): void => {
        if (message.type() !== 'error') return;
        const source = message.location().url;
        const text = redactText(message.text().split('\n')[0]);
        failures.push({ line: `console error: ${text}${source ? ` (${pathOf(source)})` : ''}` });
      };
      const named = (): string =>
        failures.length > 0
          ? failures.map(({ line, code }) => (code ? `${line} ${code}` : line)).join('; ')
          : 'nothing the page reported';
      page.on('response', onResponse);
      page.on('requestfailed', onFailed);
      page.on('console', onConsole);
      const form = page.getByTestId('wallet-sell-form');
      try {
        // Into the sale as a customer goes: Send, then "To bank" of the Send page, which signs the wallet in at DFX and
        // opens /wallet/sell; in the glass design it is Sell of the selection behind "Send or sell". Where the welcome
        // view stands in place of the actions, the page of the sale opens by its address inside the running app (a page
        // load would open the wallet anew) and signs in itself.
        if (desk === 'actions') {
          const selection = await openSelection(page, 'Send');
          await selection.getByRole('button', { name: /^Sell / }).click();
        } else if (desk === 'welcome') {
          await page.evaluate(() => {
            window.history.pushState({}, '', '/wallet/sell');
            window.dispatchEvent(new PopStateEvent('popstate'));
          });
        } else {
          await send.click();
          await page.getByRole('button', { name: 'To bank', exact: true }).click({ timeout: 30_000 });
        }
        // A wait that runs out (the page stays on its spinner, for example a DFX sign-in that never ends) names what
        // failed on the page as well, not only Playwright's timeout.
        const orNamed = (step: string) => (error: unknown) => {
          const first = String(error instanceof Error ? error.message : error).split('\n')[0];
          throw new Error(`The sale did not open: ${step} (${first}). What failed on the page since Send: ${named()}.`);
        };
        await expect(page)
          .toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: left() })
          .catch(orNamed('the page did not reach /wallet/sell'));

        // The form, or a state that says it will not come: the test ends as soon as either shows.
        const failed = SALE_FAILED.map((id) => page.getByTestId(id)).reduce((all, state) => all.or(state));
        await expect(form.or(failed).first())
          .toBeVisible({ timeout: left() })
          .catch(orNamed('/wallet/sell showed neither its form nor a failure state'));
        if (!(await form.isVisible())) {
          const shown: string[] = [];
          for (const id of SALE_FAILED) if (await page.getByTestId(id).isVisible()) shown.push(id);
          const notice = await failed
            .first()
            .innerText()
            .catch(() => '');
          const text = notice.replace(/\s+/g, ' ').trim();
          throw new Error(
            `The sale did not open: /wallet/sell shows ${shown.join(', ') || 'a failure state'} ("${text}") ` +
              `instead of its form. What failed on the page since Send: ${named()}.`,
          );
        }
      } finally {
        page.off('response', onResponse);
        page.off('requestfailed', onFailed);
        page.off('console', onConsole);
      }
      await expect(form.getByRole('textbox', { name: 'You sell' })).toBeVisible();
      await expect(form.getByTestId('wallet-sell-spend')).toContainText('BTC');

      // A new customer has no bank account: the notice with its way to add one, and no payout row.
      await expect(page.getByTestId('wallet-sell-no-account')).toContainText('No bank account yet');
      await expect(page.getByTestId('wallet-sell-iban')).toHaveCount(0);

      // An amount the new wallet does not hold: the page says so and nothing can be sold.
      await form.getByRole('textbox', { name: 'You sell' }).fill('0.001');
      if (glass) {
        await expect(page.locator('#wallet-sell-amount-note')).toHaveText("You don't have that much available");
        await expect(page.getByTestId('wallet-sell-limit')).toHaveText('Available 0 BTC');
      } else {
        await expect(page.getByTestId('wallet-sell-limit')).toHaveText('More than your balance of 0 BTC');
      }
      await expect(page.getByTestId('wallet-sell-primary')).toBeDisabled();

      // Back leaves the sale for the page it came from (the Send page, or with the glass design the selection of Send) and from
      // there to the desk, where the next test of the run's wallet starts.
      await page.getByRole('region', { name: 'Sell' }).getByRole('button', { name: 'Back' }).first().click();
      const sendPage = page.getByRole('region', { name: 'Send' });
      await expect(settings.or(sendPage).first()).toBeVisible({ timeout: 30_000 });
      if (!(await settings.isVisible())) await sendPage.getByRole('button', { name: 'Back' }).first().click();
      await expect(settings).toBeVisible({ timeout: 30_000 });
    },
  );
});
