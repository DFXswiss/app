/**
 * A load and a reload of every wallet page, for a PRF and a kept password account, against the real wallet-api, in the
 * positions of the switch `walletPasskeyOnOpen` a run can reach (PW-RL-008 and PW-XI-001 of the passkey wallet
 * catalogue, #1964): /wallet, /wallet/receive, /wallet/receive/address, /wallet/send, /wallet/send/address,
 * /wallet/buy, /wallet/sell and a transaction page.
 * - Switch off: the load and the reload keep the open wallet on the same page, without a passkey prompt.
 * - Switch on (CONTRIBUTING.md, "Passkey on every opening"): each load is an opening, so it asks for the passkey, the
 *   entry goes and its session ends, and the ceremony opens the wallet on that page; the reload of the same tab after it
 *   keeps the wallet there without a passkey prompt. Playwright's clock runs the delay after which an opening ends the
 *   session it removed; it is installed with the real navigation timing kept (installClock of fixtures/page-clock.ts),
 *   so every reload stays a reload.
 * The receive address after all of it is the wallet's own.
 *
 * Every case follows walletPasskeyOnOpen in the switch set of the run and records it (followPasskeyOnOpen of
 * fixtures/feature-switches.ts), and runs in both positions where a run can reach them (passkeyOnOpenRuns): while the
 * test switch set holds the switch on, once in that position and once with the runtime switch-off
 * `window.__dfxWalletPasskeyOnOpenOff`, the position of a build whose switch set holds it off (title suffix
 * "[walletPasskeyOnOpen switched off at runtime]", annotation `runtime-switch-off` `walletPasskeyOnOpen=off`); in a set
 * that holds the switch off, and in a build of prd.json, which reads no override, once in the position of the set. The
 * title names the position the case runs in. The switches of the reload itself (walletReload, wallet-api's
 * sessionReloadSecret, the password wallet on both sides) are followed by openWalletOf of fixtures/reload-pages.ts;
 * while one is off the case proves that position and ends. No case is skipped.
 *
 * These cases were part of passkey-reload-pages.spec.ts; they are a file of their own so that the two files can fall into
 * different shards of the full-stack run (Playwright's --shard deals whole files). Its header describes the builds, the
 * switches and the rest of the reload cases; the helpers both files use are in fixtures/reload-pages.ts. The cases run on
 * the build of the password pair (fixtures/password-wallet.ts, PASSWORD_ENV) against its wallet-api behind front-api.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: a payment from the funding wallet and the block the tests mine (the transaction page).
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  appSwitch,
  followPasskeyOnOpen,
  type PasskeyOnOpenRun,
  passkeyOnOpenRuns,
  passkeyOnOpenRunTitle,
} from './fixtures/feature-switches';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import { installClock } from './fixtures/page-clock';
import { backToDesk, countPasskeySignIns, expectDesk, openReceiveAddress } from './fixtures/passkey-wallet';
import {
  ENV,
  expectOpenOn,
  loadOpen,
  logPagesAfterFailure,
  openWalletOf,
  PAGES,
  transactionPage,
} from './fixtures/reload-pages';
import { setWalletApiReachable } from './fixtures/wallet-api';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build calls its local API.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** The runs of walletPasskeyOnOpen of these cases (see the header). */
const ON_OPEN_RUNS = passkeyOnOpenRuns();

/** The position of walletPasskeyOnOpen a run of these cases has: the set's, or off at runtime. */
function positionOf(run: PasskeyOnOpenRun): boolean {
  return run === 'set' && appSwitch('walletPasskeyOnOpen');
}

/** The body of each case: the wallet of `kind`, then a load and a reload of each page of `pages`. */
async function visitPages(
  page: Page,
  kind: 'prf' | 'password kept',
  group: 0 | 1,
  pages: typeof PAGES,
  opening: boolean,
): Promise<void> {
  const opened = await openWalletOf(page, kind, `E2E reload pages ${kind} ${group} ${opening ? 'on' : 'off'}`);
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
  // Off: no passkey prompt at all. On: one sign-in per load, two on /wallet, whose own prompt the device refuses, none
  // at a reload.
  const signIns = countPasskeySignIns(page);
  for (const { path, shows } of visits) {
    await loadOpen(page, `${origin}${path}`, path, shows, kind, opening, accountId);
    const before = signIns();
    await page.reload();
    await expectOpenOn(page, path, shows);
    // The reload of the tab that holds the wallet keeps it without a passkey prompt, in both positions.
    expect(signIns()).toBe(before);
  }
  // The receive address after all of it is the wallet's own: the keys came back with the restore and, with the switch
  // on, with each passkey sign-in.
  await loadOpen(page, `${origin}/wallet`, '/wallet', PAGES[0].shows, kind, opening, accountId);
  // /wallet asks by itself first (the device refuses it), then the click; every other page asks once.
  const asked = [...visits.map(({ path }) => path), '/wallet'].reduce(
    (sum, path) => sum + (path === '/wallet' ? 2 : 1),
    0,
  );
  expect(signIns()).toBe(opening ? asked : 0);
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
  for (const run of ON_OPEN_RUNS) {
    const on = positionOf(run);
    for (const kind of ['prf', 'password kept'] as const) {
      for (const group of [0, 1] as const) {
        const pages = group === 0 ? PAGES.slice(0, 4) : PAGES.slice(4);
        const paths = pages.map((item) => item.path).join(', ') + (group === 1 ? ' and a transaction page' : '');
        const outcome = on
          ? 'ask for the passkey at the load, then keep the open wallet on that page at the reload'
          : 'keep the open wallet on that page, without a passkey prompt';
        test(`${kind}, walletPasskeyOnOpen ${on ? 'on' : 'off'}: a load and a reload of ${paths} ${outcome}${passkeyOnOpenRunTitle(run)}`, async ({
          page,
          context,
        }) => {
          test.setTimeout(600_000);
          // Followed and recorded before any other switch; the run `runtime off` switches it off for every page of this
          // browser before the first load.
          const opening = await followPasskeyOnOpen(context, run);
          expect(opening, 'the position the title names').toBe(on);
          // On: Playwright's clock with the real navigation timing kept (installClock), so each opening can run the delay
          // after which it ends the session it removed (expectAsksForPasskey), and every reload stays a reload.
          if (opening) await installClock(context);
          await visitPages(page, kind, group, pages, opening);
        });
      }
    }
  }
});
