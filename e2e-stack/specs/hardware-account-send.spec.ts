/**
 * Payments of a device account of /wallet/hardware: prepared by the real wallet-api from the coins of the BitBox02,
 * confirmed with the passkey or the password of the wallet, signed by the firmware simulator, broadcast by wallet-api's
 * sync service and mined by the node. Every payment runs with a passkey wallet, a password wallet and an e-mail wallet;
 * the titles carry the scenarios of docs/passkey-wallet-scenarios.md. The account itself (proof, receive address,
 * removal) is hardware-account.spec.ts; what a case does where wallet-api carries no `device` is in
 * fixtures/device-account.ts.
 *
 * What the device printed is compared with the page, and the recipient, a wallet of the node, holds the amount. A held
 * request (fixtures/bitbox02-relay.ts) is a device whose user has not pressed yet.
 *
 * Planted: the payments of the regtest node, and in the case of the queued payment a trigger in the database of wallet-api
 * that keeps its state for the length of the removal, which the broadcaster would else change within a second. Owns two
 * routes, both in PW-HW-034: every submit reaches wallet-api and its answers are lost, and the reads of the device
 * account fail, so the page learns nothing of the payment until Try again is answered.
 */
import type { Browser } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  CONFIRMATION_LIFETIME_MS,
  DEVICE_FAILED,
  DeviceDesk,
  FOREIGN_DEVICE,
  mine,
  OFFLINE,
  pause,
  PAYMENT_EXPIRED,
  PAYMENT_PENDING,
  PROOF_REQUIRED,
  SEND_SESSIONS,
  SESSIONS,
  SIGN_CHECK_REFUSED,
  type Session,
} from './fixtures/device-account';
import { HOSTED_RESOLVER_ARGS, pageApiFetch } from './fixtures/hosted-wallet';
import { btcOf, outbox, preparedPayments } from './fixtures/passkey-send-flow';
import { countPaymentConfirmations, isSubmit, setWalletApiReachable, waitFor, walletDb } from './fixtures/wallet-api';
import { sendAmountStep } from './fixtures/passkey-wallet';
import { receivedSats, receiverAddress } from './fixtures/regtest';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const NOT_CONFIRMED: Record<Session, string> = {
  prf: 'Not confirmed with your passkey. Nothing was sent.',
  password: 'Not confirmed with your passkey. Nothing was sent.',
  email: 'The payment was not confirmed. Nothing was sent.',
};

/** A second wallet in a browser of its own, with a cable of its own; a simulator serves one of the two at a time. */
async function openSecond(browser: Browser, session: Session): Promise<DeviceDesk> {
  const context = await browser.newContext();
  const desk = await DeviceDesk.open(await context.newPage(), session);
  if (!desk) throw new Error(`the switches of the first wallet are on, and those of the second (${session}) are not`);
  return desk;
}

test.describe('Payments of a BitBox02 as a device account', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, 'locdev');
  });

  for (const session of SEND_SESSIONS) {
    test(`PW-HW-006, 013, 014: an amount and all of it are sent, the overview shows them, and a cancelled confirmation signs nothing (${session})`, async ({
      page,
    }) => {
      test.setTimeout(900_000);
      const desk = await DeviceDesk.open(page, session);
      if (!desk) return;
      const added = await desk.addAccount('a');
      if (!added) return;
      const { node, display } = added;
      await desk.expectScanned(node);
      await desk.fund(node, 2_000_000);

      const sent = await desk.send(await receiverAddress(), 123_456, display, node);
      expect(sent.change).toBeDefined();
      await desk.expectBalance(node);
      const rows = await desk.historyRows();
      await expect(rows.filter({ hasText: `-${btcOf(sent.amount + sent.fee)}` }).first()).toBeVisible({
        timeout: 60_000,
      });
      await expect(rows.filter({ hasText: `+${btcOf(2_000_000)}` }).first()).toBeVisible();
      for (const name of [/Cancel payment/, /Speed up/]) {
        await expect(page.getByRole('button', { name })).toHaveCount(0);
      }

      const held = await node.balance();
      const all = await desk.send(await receiverAddress(), 'max', display, node);
      expect(all.amount + all.fee).toBe(held);
      expect(all.change).toBeUndefined();
      await desk.expectBalance(node);

      // Last, because a virtual authenticator that refused a ceremony answers no further one in this page.
      await desk.fund(node, 500_000);
      if (!(await desk.confirmationOn())) return;
      const review = await desk.prepare(await receiverAddress(), 100_000);
      const payment = await desk.prepared();
      await display.shown();
      await desk.passkey?.setUserVerified(false);
      await review.getByRole('button', { name: 'Confirm and send' }).click();
      if (session === 'email') {
        await expect(desk.prompt).toBeVisible({ timeout: 30_000 });
        await page.keyboard.press('Escape');
      }
      await expect(page.getByText(NOT_CONFIRMED[session])).toBeVisible({ timeout: 60_000 });
      expect(await display.shown()).toEqual([]);
      await desk.expectReleased(payment);
    });

    test(`PW-HW-007, 008, 029: another BitBox02 signs nothing, an unplugged device and a reload end the payment, and the next one is sent (${session})`, async ({
      page,
    }) => {
      test.setTimeout(900_000);
      const desk = await DeviceDesk.open(page, session);
      if (!desk) return;
      const added = await desk.addAccount('a');
      if (!added) return;
      const { wallet, node, display } = added;
      await desk.expectScanned(node);
      await desk.fund(node, 500_000);

      const foreign = desk.plugIn('d');
      await desk.enterPayment(await receiverAddress(), 100_000);
      await desk.continuePayment();
      await expect(page.getByTestId('passkey-send-review-error')).toContainText(FOREIGN_DEVICE, { timeout: 60_000 });
      expect((await foreign.shown()).filter(({ type }) => type !== 'confirm' && type !== 'status')).toEqual([]);
      expect(await preparedPayments(desk.accountId)).toEqual([]);

      // With the device of the account the same entry goes on.
      desk.plugIn('a');
      await page.getByRole('button', { name: 'Try again' }).click();
      const unplugged = await desk.confirmHeld(await desk.review());
      await display.shown();
      desk.relay.unplug();
      await expect(page.getByText(DEVICE_FAILED)).toBeVisible({ timeout: 60_000 });
      desk.relay.release();
      expect(await display.shown()).toEqual([]);
      await desk.expectReleased(unplugged);

      await desk.reopen(wallet);
      desk.plugIn('a');
      const reloaded = await desk.confirmHeld(await desk.prepare(await receiverAddress(), 100_000));
      await page.reload();
      await expect.poll(() => desk.relay.connected).toBe(false);
      desk.relay.release();
      await desk.reopen(wallet);
      await desk.send(await receiverAddress(), 110_000, display, node);
      await desk.expectReleased(reloaded);
    });

    test(`PW-HW-019, 030: a lock and a lost connection end the payment the device holds, and the next one is sent (${session})`, async ({
      page,
    }) => {
      test.setTimeout(900_000);
      const desk = await DeviceDesk.open(page, session, { clock: true });
      if (!desk) return;
      const added = await desk.addAccount('a');
      if (!added) return;
      const { wallet, node, display } = added;
      await desk.expectScanned(node);
      await desk.fund(node, 500_000);

      const locked = await desk.confirmHeld(await desk.prepare(await receiverAddress(), 100_000));
      await display.shown();
      await desk.lock();
      await expect(page.getByText(SIGN_CHECK_REFUSED)).toBeVisible();
      await expect(page.getByText(DEVICE_FAILED)).toHaveCount(0);
      desk.relay.release();
      expect(await display.shown()).toEqual([]);
      await desk.expectReleased(locked);
      await desk.reopen(wallet);

      const offline = await desk.confirmHeld(await desk.prepare(await receiverAddress(), 100_000));
      await page.context().setOffline(true);
      await expect(page.getByText(OFFLINE)).toBeVisible();
      await expect.poll(() => desk.relay.connected).toBe(false);
      desk.relay.release();
      await page.context().setOffline(false);
      await desk.expectNotSent(offline);
      await display.shown();
      await desk.send(await receiverAddress(), 120_000, display, node);
      await desk.expectReleased(offline);
    });

    test(`PW-HW-016: a confirmation that expired at the device is asked for once more; declined, it is offered again (${session})`, async ({
      page,
    }) => {
      test.setTimeout(900_000);
      const desk = await DeviceDesk.open(page, session);
      if (!desk) return;
      const added = await desk.addAccount('a');
      if (!added) return;
      const { node, display } = added;
      await desk.expectScanned(node);
      await desk.fund(node, 500_000);
      // Without the confirmation of a payment nothing expires at the device; that position has the case above.
      if (!(await desk.confirmationOn())) return;

      const recipient = await receiverAddress();
      const ceremonies = countPaymentConfirmations(page);
      const kept = await desk.confirmHeld(await desk.prepare(recipient, 100_000));
      await display.shown();
      await pause(CONFIRMATION_LIFETIME_MS + 5_000);
      desk.relay.release();
      const again = page.getByTestId('hardware-send-again');
      if (session === 'email') {
        // The password is asked for again after wallet-api refused the submit; closed, the signed payment stays.
        await expect(desk.prompt).toBeVisible({ timeout: 60_000 });
        await page.keyboard.press('Escape');
        await expect(again).toContainText(NOT_CONFIRMED.email);
        await desk.expectNotSent(kept);
        expect((await desk.prepared()).live, 'the prepared payment is kept').toBe(true);
        await again.getByRole('button', { name: 'Confirm again' }).click();
        await desk.enterPassword();
      }
      await desk.finish(recipient, display, node);
      if (session !== 'email') expect(ceremonies()).toBe(2);

      const cancelled = await desk.confirmHeld(await desk.prepare(await receiverAddress(), 100_000));
      await pause(CONFIRMATION_LIFETIME_MS + 5_000);
      // Last, because a virtual authenticator that refused a ceremony answers no further one in this page.
      await desk.passkey?.setUserVerified(false);
      desk.relay.release();
      if (session === 'email') {
        await expect(desk.prompt).toBeVisible({ timeout: 60_000 });
        await page.keyboard.press('Escape');
      }
      await expect(again).toContainText(NOT_CONFIRMED[session], { timeout: 60_000 });
      expect((await desk.prepared()).live, 'the prepared payment is kept').toBe(true);
      await again.getByRole('button', { name: 'Cancel' }).click();
      await desk.expectReleased(cancelled);
    });

    test(`PW-HW-034: a payment whose submit was never answered is the only one after a reload, and only its transaction goes out (${session})`, async ({
      page,
    }) => {
      test.setTimeout(900_000);
      const desk = await DeviceDesk.open(page, session);
      if (!desk) return;
      const added = await desk.addAccount('a');
      if (!added) return;
      const { wallet, node } = added;
      await desk.expectScanned(node);
      await desk.fund(node, 500_000);

      const submits: { prepareId: string; transactionHex: string }[] = [];
      let answered = false;
      await page.route(isSubmit, async (route) => {
        const request = route.request();
        if (request.method() !== 'POST') return route.fallback();
        submits.push(request.postDataJSON());
        if (answered) return route.fallback();
        await route.fetch(pageApiFetch(request));
        return route.abort('connectionfailed');
      });
      let listed = false;
      await page.route(
        (url) => /\/v1\/wallet\/bitcoin\/[^/]+\/account$/.test(url.pathname),
        (route) => {
          const request = route.request();
          const own = request.method() === 'POST' && request.postDataJSON()?.importId === wallet.id;
          return own && !listed ? route.abort('connectionfailed') : route.fallback();
        },
      );

      const recipient = await receiverAddress();
      const review = await desk.prepare(recipient, 100_000);
      const payment = await desk.prepared();
      await desk.confirm(review);
      const unknown = page.getByTestId('passkey-send-confirmed-error');
      await expect(unknown).toContainText('The payment may have been sent.', { timeout: 120_000 });
      await waitFor(
        'wallet-api to broadcast the payment whose answer was lost',
        () => outbox(desk.accountId),
        (rows) => rows.length === 1 && rows[0].status === 'broadcast',
      );

      await page.reload();
      await desk.reopen(wallet);
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(unknown).toContainText('The payment may have been sent.', { timeout: 60_000 });
      await expect(sendAmountStep(page)).toHaveCount(0);
      const before = submits.length;
      answered = true;
      await page.getByRole('button', { name: 'Try again' }).click();
      const done = page.getByTestId('passkey-send-done');
      await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 90_000 });
      expect(submits.length).toBeGreaterThan(before);

      // One prepared payment, one transaction in every submit, and it alone reached the node.
      expect([...new Set(submits.map(({ prepareId }) => prepareId))]).toEqual([payment.id]);
      expect(new Set(submits.map(({ transactionHex }) => transactionHex)).size).toBe(1);
      expect((await preparedPayments(desk.accountId)).map(({ id }) => id)).toEqual([payment.id]);
      expect((await outbox(desk.accountId)).map(({ txid }) => txid)).toEqual([payment.txid]);
      await mine();
      expect(await receivedSats(recipient, 1)).toBe(100_000);

      // The account shows it in a block: the next payment starts with the form.
      listed = true;
      await done.getByRole('button', { name: 'Done' }).click();
      await desk.reopen(wallet);
      await desk.expectBalance(node);
      await desk.enterPayment(await receiverAddress(), 10_000);
    });

    test(`PW-HW-010, 018: a wallet that only watches the key prepares nothing, and a new proof moves the account to it (${session})`, async ({
      page,
      browser,
    }) => {
      test.setTimeout(900_000);
      const desk = await DeviceDesk.open(page, session);
      if (!desk) return;
      const added = await desk.addAccount('a');
      if (!added) return;
      const { wallet, node, display } = added;
      await desk.expectScanned(node);
      await desk.fund(node, 500_000);
      desk.relay.unplug();

      // The second wallet registers the same key and leaves the proof open.
      const second = await openSecond(browser, session === 'password' ? 'prf' : 'password');
      const asked = second.page.waitForRequest(
        (request) => new URL(request.url()).pathname === '/v1/wallet/wallets/xpub',
      );
      const watching = await second.addAccount('a', { hold: true, node });
      if (!watching) throw new Error('the same wallet-api carries the fields for the first wallet');
      const registration = await asked;
      await second.back();
      await expect.poll(() => second.relay.connected).toBe(false);
      second.relay.release();
      second.relay.unplug();

      // Its page offers no send; asked directly with its session, wallet-api refuses it the coins.
      await second.openAccount(watching.wallet);
      await second.expectWatchOnly();
      const refusal = await second.page
        .context()
        .request.post(`${new URL(registration.url()).origin}/v1/wallet/bitcoin/BitcoinRegtest/prepare`, {
          headers: { authorization: (await registration.allHeaders()).authorization },
          data: {
            importId: watching.wallet.id,
            destination: await receiverAddress(),
            amount: '100000',
            feeRate: 'normal',
            bip32Derivation: true,
          },
        });
      expect({ status: refusal.status(), code: ((await refusal.json()) as { code?: string }).code }).toEqual({
        status: 409,
        code: 'ProofRequired',
      });
      desk.plugIn('a');
      await desk.send(await receiverAddress(), 100_000, display, node);

      // The first wallet has the next payment on its review while the second one confirms the key.
      const review = await desk.prepare(await receiverAddress(), 100_000);
      const moved = await desk.prepared();
      desk.relay.unplug();
      await second.back();
      second.plugIn('a');
      await second.register('BitBox02');
      await second.expectBound();
      second.relay.unplug();
      await desk.expectReleased(moved);
      desk.plugIn('a');
      // The page closes Send with the first list that no longer names the key for this wallet: one it reads by itself
      // after an event of wallet-api, or the one it reads before the next payment.
      const closed = page.getByRole('alert').filter({ hasText: PROOF_REQUIRED });
      if (!(await closed.isVisible())) {
        if (session !== 'email' && (await desk.confirmationOn())) {
          // A passkey confirmation begins at wallet-api, which knows the payment is over. The password of an e-mail
          // wallet confirms on the device, and this page would ask the BitBox02 it no longer holds.
          await review.getByRole('button', { name: 'Confirm and send' }).click();
          await expect(page.getByText(PAYMENT_EXPIRED)).toBeVisible({ timeout: 60_000 });
        }
        await desk.back();
        await desk.continuePayment();
      }
      await expect(closed).toBeVisible({ timeout: 60_000 });
      await desk.expectWatchOnly();
      await desk.reopen(wallet);
      await desk.expectWatchOnly();
      await desk.expectNotSent(moved);
    });
  }

  for (const ends of ['lock', 'offline'] as const) {
    test(`PW-HW-033: ${ends === 'lock' ? 'a lock' : 'a lost connection'} while the second confirmation is open sends nothing, and the next payment is sent (email)`, async ({
      page,
    }) => {
      test.setTimeout(900_000);
      const desk = await DeviceDesk.open(page, 'email', { clock: true });
      if (!desk) return;
      const added = await desk.addAccount('a');
      if (!added) return;
      const { wallet, node, display } = added;
      await desk.expectScanned(node);
      await desk.fund(node, 500_000);
      if (!(await desk.confirmationOn())) return;

      const signed = await desk.confirmHeld(await desk.prepare(await receiverAddress(), 100_000));
      await pause(CONFIRMATION_LIFETIME_MS + 5_000);
      desk.relay.release();
      await expect(desk.prompt).toBeVisible({ timeout: 60_000 });
      if (ends === 'lock') {
        await desk.lock();
        await expect(page.getByText(SIGN_CHECK_REFUSED)).toBeVisible();
        await expect(desk.prompt).toHaveCount(0);
        await desk.reopen(wallet);
      } else {
        await page.context().setOffline(true);
        await expect(page.getByText(OFFLINE)).toBeVisible();
        await page.context().setOffline(false);
        // The prompt lies over the page until its owner closes it: the payment behind it is over.
        if (await desk.prompt.isVisible()) await page.keyboard.press('Escape');
      }
      await desk.expectNotSent(signed);
      await display.shown();
      await desk.send(await receiverAddress(), 120_000, display, node);
      await desk.expectReleased(signed);
    });
  }

  for (const session of SESSIONS) {
    test(`PW-HW-009: an account with a queued payment is not removed, and is removed once the payment is out (${session})`, async ({
      page,
    }) => {
      test.setTimeout(600_000);
      const desk = await DeviceDesk.open(page, session);
      if (!desk) return;
      const added = await desk.addAccount('a');
      if (!added) return;
      const { wallet, node } = added;
      await desk.expectScanned(node);
      await desk.fund(node, 500_000);

      // Planted: the row of this account's payment stays queued while the trigger is there.
      const name = `e2e_keep_queued_${desk.accountId.replaceAll('-', '')}`;
      await walletDb(
        `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
         CREATE TRIGGER ${name} BEFORE UPDATE ON btc_outgoing_transaction FOR EACH ROW
           WHEN (OLD.wallet_account_id = '${desk.accountId}') EXECUTE FUNCTION ${name}();`,
        undefined,
        'locdev',
      );
      try {
        await desk.confirm(await desk.prepare(await receiverAddress(), 100_000));
        const done = page.getByTestId('passkey-send-done');
        await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 90_000 });
        await done.getByRole('button', { name: 'Done' }).click();
        expect((await outbox(desk.accountId)).map(({ status }) => status)).toEqual(['queued']);
        await desk.remove();
        await expect(page.getByRole('alert')).toHaveText(PAYMENT_PENDING, { timeout: 30_000 });
      } finally {
        await walletDb(
          `DROP TRIGGER ${name} ON btc_outgoing_transaction; DROP FUNCTION ${name}();`,
          undefined,
          'locdev',
        );
      }
      await waitFor(
        'the payment to be broadcast',
        () => outbox(desk.accountId),
        ([payment]) => payment.status !== 'queued',
        120_000,
      );
      await mine();
      await page.getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(page.getByRole('group', { name: 'Devices' })).toBeVisible({ timeout: 30_000 });
      await expect(desk.row(wallet)).toHaveCount(0);
    });
  }

  test.fixme('PW-HW-020: the payment is refused on the BitBox02', async () => {
    // Waits for proof 6 of docs/own-key-wallets.md, section 8.2: the published simulator confirms every prompt, and
    // nothing the harness could reach is known that makes it refuse one. The case, for each session: the user refuses the
    // payment on the device; the page shows «You declined on the BitBox02. Nothing was signed or stored.», nothing is
    // sent, and wallet-api releases the payment. src/__tests__/passkey-hardware-send.test.tsx proves the page with a
    // stand-in.
  });
});
