import type { WalletBitcoinOutgoing, WalletConfig } from '@dfx.swiss/core';
import { act, renderHook } from '@testing-library/react';
import {
  PASSKEY_ERROR_SPEED_UP_ALREADY_SPENT,
  PASSKEY_ERROR_SPEED_UP_ANCESTRY,
  PASSKEY_ERROR_SPEED_UP_CHAIN,
  PASSKEY_ERROR_SPEED_UP_NOT_FOUND,
  PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
  PASSKEY_ERROR_SPEED_UP_SENDER_REPLACED,
  PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD,
} from '../components/home/wallet/passkey-error-text';
import {
  childOf,
  childOutcome,
  confirmedVersion,
  childOwnText,
  childState,
  CHILD_OWN_TEXTS,
  CHILD_TEXTS,
  SPEED_UP_TEXTS,
  followWalletConfig,
  isCancellationRow,
  isChildRow,
  isSpeedUpRow,
  offersSpeedUp,
  paymentOfRow,
  speedingUp,
  speedUpEnabled,
  speedUpOf,
  speedUpReasonText,
  SPEED_UP_REASON_TEXTS,
  SPEED_UP_REASONS_SHOWN,
  subscribeSpeedUp,
  useSpeedUpEnabled,
} from '../components/home/wallet/passkey-speed-up-state';

// wallet-api's config (`GET /v1/wallet/config`) with its switch bitcoinSpeedUp on or off; the app has none of its own.
const config = (features?: Record<string, boolean>): WalletConfig =>
  ({ families: { bitcoin: true, spark: false, evm: false }, ...(features ? { features } : {}) }) as WalletConfig;
const setSpeedUp = (on: boolean) => followWalletConfig(config({ bitcoinSpeedUp: on }));
afterEach(() => {
  followWalletConfig(undefined);
});

const P = 'a'.repeat(64);
const S1 = 'b'.repeat(64);
const S2 = 'c'.repeat(64);

function row(change: Partial<WalletBitcoinOutgoing> = {}): WalletBitcoinOutgoing {
  return {
    txid: P,
    prepareId: 'prep',
    status: 'broadcast',
    amount: 40_000,
    fee: 282,
    destination: 'bcrt1qdestination',
    createdAt: '2026-12-15T00:00:00.000Z',
    broadcastAt: '2026-12-15T00:00:01.000Z',
    confirmedAt: null,
    blockHeight: null,
    attempts: 1,
    reason: null,
    replacesTxid: null,
    ...change,
  };
}

const speedUp = (txid: string, status: WalletBitcoinOutgoing['status'], createdAt: string) =>
  row({ txid, status, createdAt, replacesTxid: P, replacementKind: 'speedUp', fee: 1_410 });

describe("wallet-api's switch bitcoinSpeedUp", () => {
  it('is on only while the last read config says true; absent, not read and a failed read count as off', () => {
    // Not read yet.
    expect(speedUpEnabled()).toBe(false);
    setSpeedUp(true);
    expect(speedUpEnabled()).toBe(true);
    setSpeedUp(false);
    expect(speedUpEnabled()).toBe(false);
    setSpeedUp(true);
    // A wallet-api without the switch, without `features`, and a failed read.
    followWalletConfig(config({ liveUpdates: true }));
    expect(speedUpEnabled()).toBe(false);
    setSpeedUp(true);
    followWalletConfig(config());
    expect(speedUpEnabled()).toBe(false);
    setSpeedUp(true);
    followWalletConfig(undefined);
    expect(speedUpEnabled()).toBe(false);
  });

  it('renders a component again when a read config switches it, and not for the same state', () => {
    let renders = 0;
    const { result, unmount } = renderHook(() => {
      renders += 1;
      return useSpeedUpEnabled();
    });
    expect(result.current).toBe(false);
    act(() => setSpeedUp(true));
    expect(result.current).toBe(true);
    const seen = renders;
    act(() => setSpeedUp(true));
    expect(renders).toBe(seen);
    act(() => followWalletConfig(undefined));
    expect(result.current).toBe(false);
    unmount();
    // After the unmount the component renders no more.
    act(() => setSpeedUp(true));
    expect(speedUpEnabled()).toBe(true);
    expect(renders).toBe(seen + 1);
  });

  // The subscription of useSpeedUpEnabled: a listener ends with its unsubscribe, so an unmounted screen keeps no
  // listener (its hook unsubscribes on unmount, which a render count cannot show).
  it('calls a listener on each switch until it unsubscribes, and never after', () => {
    const listener = jest.fn();
    const other = jest.fn();
    const unsubscribe = subscribeSpeedUp(listener);
    const stays = subscribeSpeedUp(other);
    setSpeedUp(true);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    setSpeedUp(false);
    setSpeedUp(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(other).toHaveBeenCalledTimes(3);
    stays();
  });
});

describe("the rows of a speed-up (wallet-api's bitcoinSpeedUp)", () => {
  it('tells speed-ups, cancellations and children apart by the row alone, whatever the last config read says', () => {
    setSpeedUp(true);
    const faster = speedUp(S1, 'broadcast', '2026-12-15T00:01:00.000Z');
    const cancel = row({ txid: S1, replacesTxid: P, replacementKind: 'cancel' });
    const legacyCancel = row({ txid: S1, replacesTxid: P });
    const child = row({ txid: S1, parentTxid: P });
    expect([isSpeedUpRow(faster), isCancellationRow(faster), isChildRow(faster)]).toEqual([true, false, false]);
    expect([isSpeedUpRow(cancel), isCancellationRow(cancel)]).toEqual([false, true]);
    expect(isCancellationRow(legacyCancel)).toBe(true);
    expect([isChildRow(child), isCancellationRow(child)]).toEqual([true, false]);
    expect(isChildRow(row({ parentTxid: '' }))).toBe(false);
    expect(isChildRow(row({ parentTxid: null }))).toBe(false);
    expect(isChildRow(row({ txid: S1, replacesTxid: P, parentTxid: P }))).toBe(false);
    expect(isCancellationRow(row())).toBe(false);
    // `replacementKind` without `replacesTxid` (an inconsistent answer): no faster version.
    expect(isSpeedUpRow(row({ txid: S1, replacementKind: 'speedUp' }))).toBe(false);

    // A failed or off read re-labels nothing of an answer already read.
    for (const read of [() => setSpeedUp(false), () => followWalletConfig(undefined)]) {
      read();
      expect([isSpeedUpRow(faster), isCancellationRow(faster)]).toEqual([true, false]);
      expect(isChildRow(child)).toBe(true);
    }
    // wallet-api with its switch off sends no `replacementKind` or `parentTxid`: every replacement is a cancellation and
    // there is no child, as on develop.
    expect([isSpeedUpRow(legacyCancel), isCancellationRow(legacyCancel), isChildRow(row())]).toEqual([
      false,
      true,
      false,
    ]);
  });

  it('offers Speed up only on wallet-api’s word and with the switch on', () => {
    setSpeedUp(true);
    expect(offersSpeedUp({ possible: true })).toBe(true);
    expect(offersSpeedUp({ possible: false, reason: 'PaymentAlreadyConfirmed' })).toBe(false);
    expect(offersSpeedUp(undefined)).toBe(false);
    setSpeedUp(false);
    expect(offersSpeedUp({ possible: true })).toBe(false);
  });

  it('names a reason only where it helps the customer', () => {
    setSpeedUp(true);
    const text = (reason: string) => speedUpReasonText({ possible: false, reason });
    expect(text('TooManyUnconfirmedAncestors')).toBe(PASSKEY_ERROR_SPEED_UP_CHAIN);
    expect(text('PaymentNotReplaceable')).toBe(PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE);
    expect(text('PaymentSpentOnward')).toBe(PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD);
    expect(text('ParentReplaced')).toBe(PASSKEY_ERROR_SPEED_UP_SENDER_REPLACED);
    expect(text('OutputAlreadySpent')).toBe(PASSKEY_ERROR_SPEED_UP_ALREADY_SPENT);
    // A payment that is not broadcast or has more than 25 versions, and one this app did not send.
    expect(text('SpeedUpNotPossible')).toBe(PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE);
    expect(text('PaymentNotFound')).toBe(PASSKEY_ERROR_SPEED_UP_NOT_FOUND);
    // wallet-api develop, since DFXswiss/wallet-api#204: a fee or ancestry not stored yet.
    expect(text('AncestryUnknown')).toBe(PASSKEY_ERROR_SPEED_UP_ANCESTRY);
    // Nothing where the page says why itself (confirmed, cancelled, a cancellation or the payment on its way).
    for (const reason of [
      'PaymentAlreadyConfirmed',
      'ParentConfirmed',
      'PaymentCancelled',
      'CancelPending',
      'PaymentNotBroadcast',
    ]) {
      expect(text(reason)).toBeUndefined();
    }
    // A reason this app does not know (a later wallet-api), a property of every object and no reason at all: wallet-api
    // said no, so the general sentence, never nothing.
    for (const reason of ['Brand new', 'toString', 'hasOwnProperty', '']) {
      expect(text(reason)).toBe(PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE);
    }
    expect(speedUpReasonText({ possible: false })).toBe(PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE);
    expect(speedUpReasonText({ possible: false, reason: 7 } as never)).toBe(PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE);
    expect(speedUpReasonText({ possible: true, reason: 'PaymentSpentOnward' })).toBeUndefined();
    expect(speedUpReasonText(undefined)).toBeUndefined();
    // wallet-api may send `speedUp: null`: no reason, no offer, no failure.
    expect(speedUpReasonText(null)).toBeUndefined();
    expect(offersSpeedUp(null)).toBe(false);
    setSpeedUp(false);
    expect(text('PaymentSpentOnward')).toBeUndefined();
    expect(text('Brand new')).toBeUndefined();
    expect(speedUpReasonText({ possible: false })).toBeUndefined();
  });

  // Every reason wallet-api answers on a row, copied literally: on an outgoing row speedUpRefusal and the version limit
  // of outgoingView (src/bitcoin/bitcoin-speed-up.ts, bitcoin-send.service.ts), on a history row historyWithSpeedUp
  // (src/bitcoin/bitcoin-speed-up.ts) - DFXswiss/wallet-api develop, where DFXswiss/wallet-api#204 (merged) added
  // ParentReplaced, TooManyUnconfirmedAncestors and AncestryUnknown to the history row. Each has its own sentence or is one the page shows itself. The
  // list is a copy: a reason wallet-api adds later is not in it, and the copy must be brought up to date by hand.
  it('knows every reason wallet-api answers on a row', () => {
    setSpeedUp(true);
    const rowReasons = [
      // speedUpRefusal and the version limit.
      'SpeedUpNotPossible',
      'PaymentAlreadyConfirmed',
      'PaymentCancelled',
      'PaymentNotBroadcast',
      'CancelPending',
      'PaymentSpentOnward',
      'PaymentNotReplaceable',
      // historyWithSpeedUp.
      'ParentConfirmed',
      'PaymentNotFound',
      'OutputAlreadySpent',
      'ParentReplaced',
      'AncestryUnknown',
      // Since DFXswiss/wallet-api#204: an incoming or self row whose unconfirmed ancestors exceed the limits even for the
      // smallest child, after OutputAlreadySpent and before AncestryUnknown.
      'TooManyUnconfirmedAncestors',
    ];
    // No sentence for a reason no row carries (the refusals of a prepare's plan, SpeedUpSendsEverything,
    // InsufficientFunds and OutputBelowCost, come only from the routes).
    expect(new Set([...Object.keys(SPEED_UP_REASON_TEXTS), ...SPEED_UP_REASONS_SHOWN])).toEqual(new Set(rowReasons));
    const unknown = rowReasons.filter(
      (reason) =>
        !SPEED_UP_REASONS_SHOWN.includes(reason) &&
        !Object.prototype.hasOwnProperty.call(SPEED_UP_REASON_TEXTS, reason),
    );
    expect(unknown).toEqual([]);
    for (const reason of rowReasons) {
      const shown = speedUpReasonText({ possible: false, reason });
      expect([reason, shown === undefined]).toEqual([reason, SPEED_UP_REASONS_SHOWN.includes(reason)]);
    }
  });
});

describe('the state of a speed-up', () => {
  beforeEach(() => {
    setSpeedUp(true);
  });

  it('is pending while the newest faster version is on its way', () => {
    const older = speedUp(S1, 'rejected', '2026-12-15T00:01:00.000Z');
    const newer = speedUp(S2, 'broadcast', '2026-12-15T00:02:00.000Z');
    expect(speedUpOf(row(), [row(), newer, older])).toMatchObject({ state: 'pending', replacement: { txid: S2 } });
    expect(speedUpOf(row(), [row(), older, newer])).toMatchObject({ state: 'pending', replacement: { txid: S2 } });
    expect(speedUpOf(row(), [row(), speedUp(S1, 'queued', '2026-12-15T00:01:00.000Z')])?.state).toBe('pending');
  });

  // wallet-api lists its rows newest first and rows of the same time by txid (outgoingOfAccount): of two versions
  // written in the same millisecond the first of its answer counts, so one answer always shows the same version.
  it('takes the first of two faster versions of the same time, in the order of the answer', () => {
    const first = speedUp(S1, 'broadcast', '2026-12-15T00:01:00.000Z');
    const second = speedUp(S2, 'broadcast', '2026-12-15T00:01:00.000Z');
    expect(speedUpOf(row(), [row(), first, second])?.replacement.txid).toBe(S1);
    expect(speedUpOf(row(), [row(), second, first])?.replacement.txid).toBe(S2);
  });

  it('is sped up once a faster version is in a block, by the outbox or by the chain row shown', () => {
    const confirmed = speedUp(S1, 'confirmed', '2026-12-15T00:01:00.000Z');
    expect(speedUpOf(row({ status: 'replaced' }), [confirmed])).toMatchObject({ state: 'spedUp' });
    const waiting = speedUp(S1, 'broadcast', '2026-12-15T00:01:00.000Z');
    expect(speedUpOf(row(), [waiting], S1)).toMatchObject({ state: 'spedUp', replacement: { txid: S1 } });
  });

  it('is confirmed first when the payment itself is in a block', () => {
    const refused = speedUp(S1, 'rejected', '2026-12-15T00:01:00.000Z');
    expect(speedUpOf(row({ status: 'confirmed' }), [refused])?.state).toBe('confirmedFirst');
    const waiting = speedUp(S1, 'broadcast', '2026-12-15T00:01:00.000Z');
    expect(speedUpOf(row(), [waiting], P)?.state).toBe('confirmedFirst');
  });

  it('offers nothing and says nothing of the switch before a config is read', () => {
    jest.isolateModules(() => {
      // A fresh module, as when the app starts: no config read yet.
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const fresh = require('../components/home/wallet/passkey-speed-up-state');
      expect(fresh.speedUpEnabled()).toBe(false);
      expect(fresh.speedUpReadAsOff()).toBe(false);
      // A read config decides: off only when it was read and says off (also without the feature); a failed read says
      // nothing of wallet-api's switch.
      const read = (features?: WalletConfig['features']) =>
        fresh.followWalletConfig({ families: { bitcoin: true }, ...(features ? { features } : {}) } as WalletConfig);
      read({ bitcoinSpeedUp: false });
      expect([fresh.speedUpEnabled(), fresh.speedUpReadAsOff()]).toEqual([false, true]);
      read();
      expect(fresh.speedUpReadAsOff()).toBe(true);
      read({ bitcoinSpeedUp: true });
      expect([fresh.speedUpEnabled(), fresh.speedUpReadAsOff()]).toEqual([true, false]);
      fresh.followWalletConfig(undefined);
      expect([fresh.speedUpEnabled(), fresh.speedUpReadAsOff()]).toEqual([false, false]);
      read({ bitcoinSpeedUp: false });
      fresh.followWalletConfig(undefined);
      expect(fresh.speedUpReadAsOff()).toBe(false);
    });
  });

  // After a reorg the outbox may still name the version of before in a block: the chain row shown decides.
  it('follows the chain row in a block over an outbox that names another version in one', () => {
    const outboxWinner = speedUp(S1, 'confirmed', '2026-12-15T00:01:00.000Z');
    const chainWinner = speedUp(S2, 'replaced', '2026-12-15T00:02:00.000Z');
    expect(speedUpOf(row({ status: 'replaced' }), [outboxWinner, chainWinner], S2)).toMatchObject({
      state: 'spedUp',
      replacement: { txid: S2 },
    });
    expect(speedUpOf(row({ status: 'replaced' }), [outboxWinner], P)).toMatchObject({
      state: 'confirmedFirst',
      replacement: { txid: S1 },
    });
  });

  it('failed when the node refused the newest faster version, not sent when wallet-api could not send it', () => {
    expect(speedUpOf(row(), [speedUp(S1, 'rejected', '2026-12-15T00:01:00.000Z')])?.state).toBe('failed');
    expect(speedUpOf(row(), [speedUp(S1, 'failed', '2026-12-15T00:01:00.000Z')])?.state).toBe('notSent');
    expect(SPEED_UP_TEXTS.failed).toContain('refused');
    expect(SPEED_UP_TEXTS.notSent).toContain('could not be sent');
  });

  it('says nothing of a refused faster version once the payment itself ended', () => {
    for (const status of ['rejected', 'failed', 'replaced'] as const) {
      expect(speedUpOf(row({ status }), [speedUp(S1, 'rejected', '2026-12-15T00:01:00.000Z')])).toBeUndefined();
      expect(speedUpOf(row({ status }), [speedUp(S1, 'failed', '2026-12-15T00:01:00.000Z')])).toBeUndefined();
    }
    expect(speedUpOf(row({ status: 'queued' }), [speedUp(S1, 'failed', '2026-12-15T00:01:00.000Z')])?.state).toBe(
      'notSent',
    );
  });

  it('finds a version of a payment in a block in the chain view, also a faster one', () => {
    const faster = speedUp(S1, 'broadcast', '2026-12-15T00:01:00.000Z');
    const other = speedUp(S2, 'broadcast', '2026-12-15T00:01:00.000Z');
    const versions = [row(), faster, { ...other, replacesTxid: S2 }];
    expect(confirmedVersion(row(), versions, [{ txid: S1, confirmed: true }])).toBe(S1);
    expect(confirmedVersion(row(), versions, [{ txid: P, confirmed: true }])).toBe(P);
    expect(confirmedVersion(row(), versions, [{ txid: S1, confirmed: false }])).toBeUndefined();
    // A transaction that is no version of this payment decides nothing.
    expect(confirmedVersion(row(), versions, [{ txid: S2, confirmed: true }])).toBeUndefined();
    expect(confirmedVersion(undefined, versions, [{ txid: P, confirmed: true }])).toBeUndefined();
    // The payment's cancellation in a block is no version of it: the cancellation decides, not a version.
    const cancel = row({ txid: S2, replacesTxid: P, replacementKind: 'cancel' });
    expect(confirmedVersion(row(), [row(), cancel], [{ txid: S2, confirmed: true }])).toBeUndefined();
  });

  it('stays pending while an earlier faster version waits and a newer one was refused', () => {
    const earlier = speedUp(S1, 'broadcast', '2026-12-15T00:01:00.000Z');
    const refused = speedUp(S2, 'rejected', '2026-12-15T00:02:00.000Z');
    expect(speedUpOf(row(), [row(), earlier, refused])).toMatchObject({ state: 'pending', replacement: { txid: S1 } });
  });

  it('says nothing of a faster version replaced by something neither on its way nor in a block', () => {
    expect(speedUpOf(row(), [speedUp(S1, 'replaced', '2026-12-15T00:01:00.000Z')])).toBeUndefined();
  });

  it('is none for a payment without one or for a replacement, and the same after an off or failed read', () => {
    expect(speedUpOf(undefined, [])).toBeUndefined();
    expect(speedUpOf(row(), [row()])).toBeUndefined();
    const faster = speedUp(S1, 'broadcast', '2026-12-15T00:01:00.000Z');
    expect(speedUpOf(faster, [faster])).toBeUndefined();
    expect(speedUpOf(row(), [{ ...faster, replacesTxid: S2 }])).toBeUndefined();
    setSpeedUp(false);
    expect(speedUpOf(row(), [faster])?.state).toBe('pending');
    followWalletConfig(undefined);
    expect(speedUpOf(row(), [faster])?.state).toBe('pending');
    // A replacement without `replacementKind` (wallet-api's switch off) is a cancellation: no speed-up.
    expect(speedUpOf(row(), [{ ...faster, replacementKind: undefined }])).toBeUndefined();
  });

  it('stands a faster version for its payment', () => {
    const faster = speedUp(S1, 'broadcast', '2026-12-15T00:01:00.000Z');
    expect(paymentOfRow(faster, [row(), faster])?.txid).toBe(P);
    // Without its payment in the answer the faster version stands for itself.
    expect(paymentOfRow(faster, [faster])?.txid).toBe(S1);
    expect(paymentOfRow(row(), [row()])?.txid).toBe(P);
    expect(paymentOfRow(undefined, [])).toBeUndefined();
  });

  it('says a payment is being sped up while its live version is another transaction on its way', () => {
    expect(speedingUp(row({ currentTxid: S1 }))).toBe(true);
    expect(speedingUp(row({ currentTxid: P }))).toBe(false);
    expect(speedingUp(row())).toBe(false);
    expect(speedingUp(row({ currentTxid: S1, status: 'replaced' }))).toBe(false);
    // The row decides, not the last config read.
    setSpeedUp(false);
    expect(speedingUp(row({ currentTxid: S1 }))).toBe(true);
  });
});

describe('the child of an incoming payment', () => {
  beforeEach(() => {
    setSpeedUp(true);
  });

  const child = (txid: string, status: WalletBitcoinOutgoing['status'], createdAt: string) =>
    row({ txid, status, createdAt, parentTxid: P, destination: 'bcrt1qown', amount: 59_000, fee: 600 });

  it('reads the newest child and its state', () => {
    expect(childOf(P, [child(S1, 'broadcast', '2026-12-15T00:01:00.000Z')])?.state).toBe('pending');
    expect(childOf(P, [child(S1, 'queued', '2026-12-15T00:01:00.000Z')])?.state).toBe('pending');
    expect(childOf(P, [child(S1, 'confirmed', '2026-12-15T00:01:00.000Z')])?.state).toBe('confirmed');
    expect(childOf(P, [child(S1, 'rejected', '2026-12-15T00:01:00.000Z')])?.state).toBe('refused');
    expect(childOf(P, [child(S1, 'failed', '2026-12-15T00:01:00.000Z')])?.state).toBe('notSent');
    // A child that was itself replaced (cancelled) pays for nothing: the newest other one, or none.
    expect(childOf(P, [child(S1, 'replaced', '2026-12-15T00:01:00.000Z')])).toBeUndefined();
    expect(
      childOf(P, [
        child(S1, 'rejected', '2026-12-15T00:01:00.000Z'),
        child(S2, 'replaced', '2026-12-15T00:02:00.000Z'),
      ]),
    ).toMatchObject({ state: 'refused', child: { txid: S1 } });
    const view = childOf(P, [
      child(S1, 'rejected', '2026-12-15T00:01:00.000Z'),
      child(S2, 'broadcast', '2026-12-15T00:02:00.000Z'),
    ]);
    expect(view).toMatchObject({ state: 'pending', child: { txid: S2 } });
  });

  // The live version of a child: its faster version that waits or is in a block, its cancellation, or the child itself.
  it('reads the live version of a child: a faster version, a cancellation, or the child', () => {
    const at = '2026-12-15T00:01:00.000Z';
    const S3 = 'e'.repeat(64);
    const X = '9'.repeat(64);
    const kid = (change: Partial<WalletBitcoinOutgoing> = {}) => ({ ...child(S1, 'broadcast', at), ...change });
    const kidFaster = (change: Partial<WalletBitcoinOutgoing> = {}) =>
      row({
        txid: S3,
        status: 'broadcast',
        createdAt: '2026-12-15T00:02:00.000Z',
        replacesTxid: S1,
        replacementKind: 'speedUp',
        fee: 3_000,
        ...change,
      });
    const cancellation = (state: 'pending' | 'cancelled' | 'confirmedFirst' | 'failed') => ({
      txid: X,
      state,
      fee: 2_000,
      refund: 57_000,
      reason: null,
    });
    // A faster version that waits, or that is in a block (by the outbox or by the chain view).
    expect(childOf(P, [kid(), kidFaster()])).toMatchObject({
      state: 'pending',
      child: { txid: S1 },
      version: { txid: S3 },
    });
    expect(childOf(P, [kid({ status: 'replaced' }), kidFaster({ status: 'confirmed' })])).toMatchObject({
      state: 'confirmed',
      version: { txid: S3 },
    });
    expect(childOf(P, [kid(), kidFaster()], [{ txid: S3, confirmed: true }])).toMatchObject({
      state: 'confirmed',
      version: { txid: S3 },
    });
    // A refused or unsent faster version leaves the child as it is; the child in a block by its chain row.
    expect(childOf(P, [kid(), kidFaster({ status: 'rejected' })])).toMatchObject({
      state: 'pending',
      version: { txid: S1 },
    });
    expect(childOf(P, [kid(), kidFaster({ status: 'failed' })], [{ txid: S1, confirmed: true }])).toMatchObject({
      state: 'confirmed',
      version: { txid: S1 },
    });
    // A cancellation that waits or is done; the chain view decides before the outbox (either way).
    expect(childOf(P, [kid({ cancellation: cancellation('pending') })])?.state).toBe('cancelling');
    expect(childOf(P, [kid({ status: 'replaced', cancellation: cancellation('cancelled') })])?.state).toBe('cancelled');
    expect(childOf(P, [kid({ cancellation: cancellation('pending') })], [{ txid: X, confirmed: true }])?.state).toBe(
      'cancelled',
    );
    // After a reorg the chain view may hold the child in a block while the outbox still says its cancellation is in one
    // (the two follow in separate jobs): the chain row decides, so the page never says «cancelled» for a child that is
    // confirmed.
    expect(
      childOf(
        P,
        [kid({ status: 'replaced', cancellation: cancellation('cancelled') })],
        [{ txid: S1, confirmed: true }],
      ),
    ).toMatchObject({ state: 'confirmed', version: { txid: S1 } });
    expect(childOf(P, [kid({ cancellation: cancellation('pending') })], [{ txid: X, confirmed: false }])?.state).toBe(
      'cancelling',
    );
    expect(childOf(P, [kid({ cancellation: cancellation('pending') })], [{ txid: S1, confirmed: true }])).toMatchObject(
      {
        state: 'confirmed',
        version: { txid: S1 },
      },
    );
    expect(childOf(P, [kid({ status: 'confirmed', cancellation: cancellation('confirmedFirst') })])?.state).toBe(
      'confirmed',
    );
    expect(childOf(P, [kid({ cancellation: cancellation('failed') })])?.state).toBe('pending');
    // What the incoming payment's page says of a cancelled child: the incoming payment's own state, nothing else.
    expect(childOutcome({ confirmed: false }, 'cancelling', null)).toBe('cancelling');
    expect(childOutcome({ confirmed: true, height: 120 }, 'cancelling', null)).toBe('cancellingAfter');
    expect(childOutcome({ confirmed: true, height: 120 }, 'cancelled', 121)).toBe('cancelled');
    expect(childOutcome(undefined, 'cancelled', null)).toBe('cancelled');
    expect(childOf(P, [])).toBeUndefined();
  });

  it('reads the state of one child, which its own page says in words of its own', () => {
    expect(childState({ status: 'queued' })).toBe('pending');
    expect(childState({ status: 'broadcast' })).toBe('pending');
    expect(childState({ status: 'confirmed' })).toBe('confirmed');
    expect(childState({ status: 'rejected' })).toBe('refused');
    expect(childState({ status: 'failed' })).toBe('notSent');
    expect(childState({ status: 'replaced' })).toBeUndefined();
    // The child's own page never speaks of «this payment»: that is the incoming payment's page (CHILD_TEXTS).
    for (const text of Object.values(CHILD_OWN_TEXTS)) {
      expect(text).toMatch(/this transfer/i);
      expect(text).toContain('incoming payment');
      expect(text).not.toContain('this payment');
    }
  });

  // {incoming unconfirmed, confirmed at 120, unknown} x {child on its way, confirmed at 120, at 121, without a height,
  // refused, not sent}: what both pages say. A missing height never says «together» or «after».
  it('reads what a child and its incoming payment did together, for every combination', () => {
    const unconfirmed = { confirmed: false, height: null };
    const at120 = { confirmed: true, height: 120 };
    const noHeight = { confirmed: true };
    const cases: [Parameters<typeof childOutcome>[0], Parameters<typeof childOutcome>[1], number | null, string][] = [
      [unconfirmed, 'pending', null, 'pending'],
      [at120, 'pending', null, 'before'],
      [undefined, 'pending', null, 'pending'],
      [at120, 'confirmed', 120, 'together'],
      [at120, 'confirmed', 121, 'after'],
      [at120, 'confirmed', null, 'confirmed'],
      [at120, 'confirmed', 119, 'confirmed'],
      [noHeight, 'confirmed', 121, 'confirmed'],
      [unconfirmed, 'confirmed', 121, 'confirmed'],
      [undefined, 'confirmed', 121, 'confirmed'],
      [unconfirmed, 'refused', null, 'refused'],
      [unconfirmed, 'notSent', null, 'notSent'],
      [undefined, 'refused', null, 'refused'],
      [at120, 'refused', null, 'without'],
      [at120, 'notSent', null, 'without'],
    ];
    for (const [incoming, state, height, outcome] of cases) {
      expect(childOutcome(incoming, state, height)).toBe(outcome);
    }
    // The incoming payment's page: «together» only for one block, «before» whenever it was confirmed first.
    expect(CHILD_TEXTS.together).toBe('This payment was confirmed together with the transaction that sped it up.');
    expect(CHILD_TEXTS.before).toBe(CHILD_TEXTS.after);
    expect(CHILD_TEXTS.before).toContain('confirmed without the speed-up');
    expect(CHILD_TEXTS.confirmed).not.toMatch(/together|before|sped it up/);
    expect(CHILD_TEXTS.without).toBe('This payment was confirmed without the speed-up.');
    // The child's own page: a refused or unsent child says so whatever the incoming payment did.
    expect(childOwnText('without', 'refused')).toBe(CHILD_OWN_TEXTS.refused);
    expect(childOwnText('without', 'notSent')).toBe(CHILD_OWN_TEXTS.notSent);
    expect(childOwnText('before', 'pending')).toBe(CHILD_OWN_TEXTS.before);
    expect(CHILD_OWN_TEXTS.pending).not.toMatch(/speeds up an incoming/);
    expect(CHILD_OWN_TEXTS.confirmed).not.toMatch(/sped up an incoming/);
  });

  it('is none without a child of that parent, and read from the rows whatever the last config read says', () => {
    expect(childOf(P, [row()])).toBeUndefined();
    expect(childOf(S2, [child(S1, 'broadcast', '2026-12-15T00:01:00.000Z')])).toBeUndefined();
    setSpeedUp(false);
    expect(childOf(P, [child(S1, 'broadcast', '2026-12-15T00:01:00.000Z')])?.state).toBe('pending');
  });
});

describe('the reads of the switch and of the rows: guards', () => {
  it('tells its listeners only of a change, never of a config read that keeps the switch as it is', () => {
    const listener = jest.fn();
    const stop = subscribeSpeedUp(listener);
    setSpeedUp(true);
    setSpeedUp(true);
    followWalletConfig(config({ bitcoinSpeedUp: true, liveUpdates: true }));
    expect(listener).toHaveBeenCalledTimes(1);
    setSpeedUp(false);
    setSpeedUp(false);
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
  });

  it('takes the newest faster version on its way, in the order wallet-api answers them (newest first)', () => {
    const older = speedUp(S1, 'broadcast', '2026-12-15T00:01:00.000Z');
    const newer = speedUp(S2, 'broadcast', '2026-12-15T00:02:00.000Z');
    expect(speedUpOf(row({ currentTxid: S2 }), [row({ currentTxid: S2 }), newer, older])?.replacement.txid).toBe(S2);
    expect(speedUpOf(row({ currentTxid: S2 }), [row({ currentTxid: S2 }), older, newer])?.replacement.txid).toBe(S2);
  });

  it('names the payment a faster version replaces, never another payment listed before it', () => {
    const other = row({ txid: 'e'.repeat(64) });
    const faster = speedUp(S1, 'broadcast', '2026-12-15T00:01:00.000Z');
    expect(paymentOfRow(faster, [other, row(), faster])?.txid).toBe(P);
    // A faster version whose payment the answer does not hold stands for itself.
    expect(paymentOfRow(faster, [other, faster])?.txid).toBe(S1);
    // A row of that txid that is itself a replacement is no payment it could stand for.
    const replacing = row({ replacesTxid: 'f'.repeat(64), replacementKind: 'cancel' });
    expect(paymentOfRow(faster, [replacing, faster])?.txid).toBe(S1);
  });
});
