import type { WalletBitcoinOutgoing } from '@dfx.swiss/core';
import {
  PASSKEY_ERROR_CANCEL_DESCENDANTS,
  PASSKEY_ERROR_SPEED_UP_ALREADY_SPENT,
  PASSKEY_ERROR_SPEED_UP_NO_FUNDS,
  PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
  PASSKEY_ERROR_SPEED_UP_SENDER_REPLACED,
  PASSKEY_ERROR_SPEED_UP_TOO_SMALL,
  PASSKEY_ERROR_UNCONFIRMED_CHAIN,
} from '../components/home/wallet/passkey-error-text';
import {
  childOf,
  isCancellationRow,
  isChildRow,
  isSpeedUpRow,
  offersSpeedUp,
  paymentOfRow,
  speedingUp,
  speedUpOf,
  speedUpReasonText,
} from '../components/home/wallet/passkey-speed-up-state';
import { FeatureFlags } from '../config/feature-flags';

const flags = FeatureFlags as { walletBitcoinSpeedUp: boolean };
const initial = flags.walletBitcoinSpeedUp;
afterEach(() => {
  flags.walletBitcoinSpeedUp = initial;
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

describe('the rows of a speed-up (switch walletBitcoinSpeedUp)', () => {
  it('tells speed-ups, cancellations and children apart only with the switch on', () => {
    flags.walletBitcoinSpeedUp = true;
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

    flags.walletBitcoinSpeedUp = false;
    // With the switch off every replacement is a cancellation, as before, and there is no child.
    expect([isSpeedUpRow(faster), isCancellationRow(faster)]).toEqual([false, true]);
    expect(isChildRow(child)).toBe(false);
  });

  it('offers Speed up only on wallet-api’s word and with the switch on', () => {
    flags.walletBitcoinSpeedUp = true;
    expect(offersSpeedUp({ possible: true })).toBe(true);
    expect(offersSpeedUp({ possible: false, reason: 'PaymentAlreadyConfirmed' })).toBe(false);
    expect(offersSpeedUp(undefined)).toBe(false);
    flags.walletBitcoinSpeedUp = false;
    expect(offersSpeedUp({ possible: true })).toBe(false);
  });

  it('names a reason only where it helps the customer', () => {
    flags.walletBitcoinSpeedUp = true;
    const text = (reason: string) => speedUpReasonText({ possible: false, reason });
    expect(text('SpeedUpSendsEverything')).toBe(PASSKEY_ERROR_SPEED_UP_NO_FUNDS);
    expect(text('InsufficientFunds')).toBe(PASSKEY_ERROR_SPEED_UP_NO_FUNDS);
    expect(text('OutputBelowCost')).toBe(PASSKEY_ERROR_SPEED_UP_TOO_SMALL);
    expect(text('TooManyUnconfirmedAncestors')).toBe(PASSKEY_ERROR_UNCONFIRMED_CHAIN);
    expect(text('PaymentNotReplaceable')).toBe(PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE);
    expect(text('PaymentSpentOnward')).toBe(PASSKEY_ERROR_CANCEL_DESCENDANTS);
    expect(text('ParentReplaced')).toBe(PASSKEY_ERROR_SPEED_UP_SENDER_REPLACED);
    expect(text('OutputAlreadySpent')).toBe(PASSKEY_ERROR_SPEED_UP_ALREADY_SPENT);
    // Nothing for a confirmed one, a cancellation on its way, an unknown reason, a property of every object.
    for (const reason of ['PaymentAlreadyConfirmed', 'ParentConfirmed', 'CancelPending', 'Brand new', 'toString']) {
      expect(text(reason)).toBeUndefined();
    }
    expect(speedUpReasonText({ possible: false })).toBeUndefined();
    expect(speedUpReasonText({ possible: true, reason: 'OutputBelowCost' })).toBeUndefined();
    expect(speedUpReasonText(undefined)).toBeUndefined();
    flags.walletBitcoinSpeedUp = false;
    expect(text('OutputBelowCost')).toBeUndefined();
  });
});

describe('the state of a speed-up', () => {
  beforeEach(() => {
    flags.walletBitcoinSpeedUp = true;
  });

  it('is pending while the newest faster version is on its way', () => {
    const older = speedUp(S1, 'rejected', '2026-12-15T00:01:00.000Z');
    const newer = speedUp(S2, 'broadcast', '2026-12-15T00:02:00.000Z');
    expect(speedUpOf(row(), [row(), newer, older])).toMatchObject({ state: 'pending', replacement: { txid: S2 } });
    expect(speedUpOf(row(), [row(), older, newer])).toMatchObject({ state: 'pending', replacement: { txid: S2 } });
    expect(speedUpOf(row(), [row(), speedUp(S1, 'queued', '2026-12-15T00:01:00.000Z')])?.state).toBe('pending');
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

  it('failed when the node refused the newest faster version', () => {
    expect(speedUpOf(row(), [speedUp(S1, 'rejected', '2026-12-15T00:01:00.000Z')])?.state).toBe('failed');
    expect(speedUpOf(row(), [speedUp(S1, 'failed', '2026-12-15T00:01:00.000Z')])?.state).toBe('failed');
  });

  it('is none for a payment without one, for a replacement, or with the switch off', () => {
    expect(speedUpOf(undefined, [])).toBeUndefined();
    expect(speedUpOf(row(), [row()])).toBeUndefined();
    const faster = speedUp(S1, 'broadcast', '2026-12-15T00:01:00.000Z');
    expect(speedUpOf(faster, [faster])).toBeUndefined();
    expect(speedUpOf(row(), [{ ...faster, replacesTxid: S2 }])).toBeUndefined();
    flags.walletBitcoinSpeedUp = false;
    expect(speedUpOf(row(), [faster])).toBeUndefined();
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
    flags.walletBitcoinSpeedUp = false;
    expect(speedingUp(row({ currentTxid: S1 }))).toBe(false);
  });
});

describe('the child of an incoming payment', () => {
  beforeEach(() => {
    flags.walletBitcoinSpeedUp = true;
  });

  const child = (txid: string, status: WalletBitcoinOutgoing['status'], createdAt: string) =>
    row({ txid, status, createdAt, parentTxid: P, destination: 'bcrt1qown', amount: 59_000, fee: 600 });

  it('reads the newest child and its state', () => {
    expect(childOf(P, [child(S1, 'broadcast', '2026-12-15T00:01:00.000Z')])?.state).toBe('pending');
    expect(childOf(P, [child(S1, 'queued', '2026-12-15T00:01:00.000Z')])?.state).toBe('pending');
    expect(childOf(P, [child(S1, 'confirmed', '2026-12-15T00:01:00.000Z')])?.state).toBe('confirmed');
    expect(childOf(P, [child(S1, 'rejected', '2026-12-15T00:01:00.000Z')])?.state).toBe('failed');
    expect(childOf(P, [child(S1, 'failed', '2026-12-15T00:01:00.000Z')])?.state).toBe('failed');
    const view = childOf(P, [
      child(S1, 'rejected', '2026-12-15T00:01:00.000Z'),
      child(S2, 'broadcast', '2026-12-15T00:02:00.000Z'),
    ]);
    expect(view).toMatchObject({ state: 'pending', child: { txid: S2 } });
  });

  it('is none without a child of that parent or with the switch off', () => {
    expect(childOf(P, [row()])).toBeUndefined();
    expect(childOf(S2, [child(S1, 'broadcast', '2026-12-15T00:01:00.000Z')])).toBeUndefined();
    flags.walletBitcoinSpeedUp = false;
    expect(childOf(P, [child(S1, 'broadcast', '2026-12-15T00:01:00.000Z')])).toBeUndefined();
  });
});
