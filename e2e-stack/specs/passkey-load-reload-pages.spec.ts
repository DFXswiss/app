/**
 * A load and a reload of every wallet page, for a PRF and a kept password account, against the real wallet-api, in the
 * positions of the switch `walletPasskeyOnOpen` the run can reach (PW-RL-008 and PW-XI-001 of the passkey wallet catalogue, #1964): /wallet,
 * /wallet/receive, /wallet/receive/address, /wallet/send, /wallet/send/address, /wallet/buy, /wallet/sell and a
 * transaction page.
 * - Switch off (as the switch set of the run has it, or by the runtime switch-off): the load and the reload keep the open wallet on
 *   the same page, without a passkey prompt.
 * - Switch on (CONTRIBUTING.md, "Passkey on every opening"): each load is an opening, so it asks for the
 *   passkey, the entry goes and its session ends, and the ceremony opens the wallet on that page; the reload of the same
 *   tab after it keeps the wallet there without a passkey prompt. Playwright's clock runs the delay after which an
 *   opening ends the session it removed; it is installed with the real navigation timing kept (installClock of
 *   fixtures/passkey-open.ts), so every reload stays a reload.
 * The receive address after all of it is the wallet's own.
 *
 * These cases were part of passkey-reload-pages.spec.ts; they are a file of their own so that the two files can fall into
 * different shards of the full-stack run (Playwright's --shard deals whole files). Its header describes the builds, the
 * switches and the rest of the reload cases; the helpers both files use are in fixtures/reload-pages.ts. The cases run on
 * the build of the password pair (fixtures/password-wallet.ts, PASSWORD_ENV), the isolated loc build, against its wallet-api behind
 * front-api.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: a payment from the funding wallet and the block the tests mine (the transaction page).
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import { installClock, type OnOpen, onOpenPositions, setOnOpen } from './fixtures/passkey-open';
import { backToDesk, countPasskeySignIns, expectDesk, openReceiveAddress } from './fixtures/passkey-wallet';
import {
  ENV,
  expectOpenOn,
  keptEntry,
  logPagesAfterFailure,
  openedWithPasskey,
  openWalletOf,
  PAGES,
  transactionPage,
} from './fixtures/reload-pages';
import { setWalletApiReachable } from './fixtures/wallet-api';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build calls its local API.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** The body of each case: the wallet of `kind`, then a load and a reload of each page of `pages`. */
async function visitPages(
  page: Page,
  kind: 'prf' | 'password kept',
  group: 0 | 1,
  pages: typeof PAGES,
  onOpen: OnOpen,
): Promise<void> {
  const opened = await openWalletOf(page, kind, `E2E reload pages ${kind} ${group} ${onOpen}`);
  if (!opened) return;
  const { origin, accountId, address } = opened;
  let shownAddress = address;
  const visits = [...pages];
  if (group === 1) {
    const txPath = await transactionPage(page, address);
    visits.push({
      path: txPath,
      shows: async (open: Page) => {
        await expect(open.getByRole('heading', { level: 1, name: /^Received/ })).toBeVisible({ timeout: 30_000 });
      },
    });
    // The payment used the first receive address; the wallet now shows its next one.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectDesk(page);
    shownAddress = await openReceiveAddress(page);
    expect(shownAddress).not.toBe(address);
    await backToDesk(page, 'Receive');
  }
  // Off: no passkey prompt at all. On: one sign-in per load, two on /wallet, whose own prompt the device refuses (counted per load), none at a
  // reload.
  const signIns = countPasskeySignIns(page);
  let ceremonies = 0;
  // A load of `path`: with the switch off the open wallet shows; with it on the passkey is asked and opens it there.
  const load = async (path: string, shows: (open: Page) => Promise<void>): Promise<void> => {
    const loadSignIns = countPasskeySignIns(page);
    await page.goto(`${origin}${path}`);
    if (onOpen === 'off') {
      await expectOpenOn(page, path, shows);
      return;
    }
    await openedWithPasskey(page, kind, accountId, loadSignIns, path, shows);
    // /wallet asks by itself first (the device refuses it), then the click.
    ceremonies += path === '/wallet' ? 2 : 1;
    // The sign-in stores the kept entry of its new session only after the desk shows (keepTask of passkey-reload.ts),
    // so the reload of this tab waits for it, as openNewWallet of fixtures/passkey-open.ts does: these cases are about the
    // reload of each page. A reload right after a sign-in stays the subject of the unchanged cases of
    // passkey-reload.spec.ts and of DFXswiss/app#2154.
    await expect.poll(() => keptEntry(page), { timeout: 30_000 }).toBeDefined();
  };
  for (const { path, shows } of visits) {
    await load(path, shows);
    const reloadSignIns = countPasskeySignIns(page);
    await page.reload();
    await expectOpenOn(page, path, shows);
    expect(reloadSignIns()).toBe(0);
  }
  // The receive address after all of it is the wallet's own: the keys came back with the restore and, with the switch
  // on, with each passkey sign-in.
  await load('/wallet', PAGES[0].shows);
  expect(signIns()).toBe(ceremonies);
  expect(await openReceiveAddress(page)).toBe(shownAddress);
}

test.describe('Passkey wallet: a load and a reload of every page, PRF and password', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test.afterEach(async ({ context }, testInfo) => {
    await logPagesAfterFailure(context, testInfo);
  });

  // The pages in two groups, each on a wallet of its own: wallet-api's documented budget answers at most 30 seed reads of
  // an account per hour, and a kept password wallet reads its seed once per load (DFXswiss/app#2088). Each group stays
  // well below that; passkey-reload-pages.spec.ts proves twenty reloads of one wallet within the hour.
  // With walletPasskeyOnOpen on, each load of a page is an opening: it asks for the passkey and the ceremony opens the
  // wallet on that page; the reload after it keeps it without a passkey prompt. With it off, the load keeps it as well.
  for (const onOpen of onOpenPositions()) {
    for (const kind of ['prf', 'password kept'] as const) {
      for (const group of [0, 1] as const) {
        const pages = group === 0 ? PAGES.slice(0, 4) : PAGES.slice(4);
        const paths = pages.map((item) => item.path).join(', ') + (group === 1 ? ' and a transaction page' : '');
        const outcome =
          onOpen === 'on'
            ? 'ask for the passkey at the load, then keep the open wallet on that page at the reload'
            : 'keep the open wallet on that page, without a passkey prompt';
        test(`${kind}, walletPasskeyOnOpen ${onOpen}: a load and a reload of ${paths} ${outcome}`, async ({
          page,
          context,
        }) => {
          test.setTimeout(600_000);
          await setOnOpen(context, onOpen);
          // On: Playwright's clock with the real navigation timing kept (installClock), so each opening can run the delay
          // after which it ends the session it removed (expectAsksForPasskey), and every reload stays a reload.
          if (onOpen === 'on') await installClock(context);
          await visitPages(page, kind, group, pages, onOpen);
        });
      }
    }
  }
});
