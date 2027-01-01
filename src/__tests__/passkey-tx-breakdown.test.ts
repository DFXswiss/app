import type { WalletBitcoinOutgoing } from '@dfx.swiss/core';
import {
  cancelPair,
  childPair,
  REPLACED_BY_FASTER,
  speedUpPair,
  txAmounts,
  txRecipients,
} from '../components/home/wallet/passkey-tx-breakdown';

// A real cancelled payment (testnet fixture): 2000 sats plus a 141 sats fee, replaced by a cancellation with a 251 sats
// fee that paid 38181 sats back to the wallet.
const ORIGINAL_TXID = '49f1771699ef77d96ef9ff9e5e2336e2c48c7f5f506c8b238b4360edce491361';
const REPLACEMENT_TXID = '34e76aa229157f3b81d62c68ae3c5f334832fd9b1e7aac3157296d9e0cf25746';
const DESTINATION = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';

function payment(patch: Partial<WalletBitcoinOutgoing> = {}): WalletBitcoinOutgoing {
  return {
    txid: ORIGINAL_TXID,
    prepareId: 'prep-original',
    status: 'replaced',
    amount: 2000,
    fee: 141,
    destination: DESTINATION,
    createdAt: '2026-12-08T10:00:00.000Z',
    broadcastAt: '2026-12-08T10:00:05.000Z',
    confirmedAt: null,
    blockHeight: null,
    attempts: 1,
    reason: null,
    replacesTxid: null,
    cancellable: false,
    cancellation: { txid: REPLACEMENT_TXID, state: 'cancelled', fee: 251, refund: 38_181, reason: null },
    ...patch,
  };
}

function replacement(patch: Partial<WalletBitcoinOutgoing> = {}): WalletBitcoinOutgoing {
  return payment({
    txid: REPLACEMENT_TXID,
    prepareId: 'prep-replacement',
    status: 'confirmed',
    amount: 38_181,
    fee: 251,
    destination: 'bc1qownaddress',
    createdAt: '2026-12-08T10:20:00.000Z',
    broadcastAt: '2026-12-08T10:20:02.000Z',
    confirmedAt: '2026-12-08T10:30:00.000Z',
    blockHeight: 980_199,
    replacesTxid: ORIGINAL_TXID,
    cancellation: null,
    ...patch,
  });
}

const row = (patch: Partial<Parameters<typeof txAmounts>[0]> = {}): Parameters<typeof txAmounts>[0] => ({
  txid: ORIGINAL_TXID,
  confirmed: false,
  netAmount: -2141,
  fee: 141,
  direction: 'outgoing',
  ...patch,
});

const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);

describe('txAmounts: payment amount, network fee and total apart', () => {
  it("takes the outbox row's exact amount and fee for a sent payment", () => {
    expect(txAmounts(row(), payment())).toEqual({ amount: 2000, fee: 141, total: 2141 });
    // The outbox row wins over the history row's net amount.
    expect(txAmounts(row({ netAmount: -9999, fee: 1 }), payment())).toEqual({ amount: 2000, fee: 141, total: 2141 });
  });

  it('splits the net amount of a history row without an outbox row into payment and fee', () => {
    expect(txAmounts(row())).toEqual({ amount: 2000, fee: 141, total: 2141 });
    // A cancelling replacement as the outbox row: the history row decides.
    expect(txAmounts(row(), replacement())).toEqual({ amount: 2000, fee: 141, total: 2141 });
  });

  it('gives no split where payment and fee cannot be told apart', () => {
    expect(txAmounts(row({ direction: 'incoming', netAmount: 5000 }))).toBeUndefined();
    expect(txAmounts(row({ direction: 'self', netAmount: -251, fee: 251 }), replacement())).toBeUndefined();
    expect(txAmounts(row({ fee: null }))).toBeUndefined();
    expect(txAmounts(row({ fee: undefined }))).toBeUndefined();
    expect(txAmounts(row({ netAmount: -141 }))).toBeUndefined();
    expect(txAmounts(row({ netAmount: -100 }))).toBeUndefined();
  });
});

describe('txRecipients: the exact address and amount of each recipient', () => {
  it("names the outbox row's destination with the amount it got", () => {
    expect(txRecipients(row(), payment())).toEqual([{ address: DESTINATION, amount: 2000 }]);
  });

  it('names none without an outbox row, for a replacement, a received or self payment, or no destination', () => {
    expect(txRecipients(row())).toEqual([]);
    expect(txRecipients(row(), replacement())).toEqual([]);
    expect(txRecipients(row({ direction: 'incoming' }), payment())).toEqual([]);
    expect(txRecipients(row({ direction: 'self' }), payment())).toEqual([]);
    expect(txRecipients(row(), payment({ destination: '' }))).toEqual([]);
  });
});

describe('cancelPair: the faster version standing first', () => {
  it('dates and prices the first card by the faster version that stands there, not by the payment', () => {
    const faster = payment({
      txid: 'f'.repeat(64),
      prepareId: 'prep-faster',
      status: 'broadcast',
      fee: 1_410,
      createdAt: '2026-12-08T10:10:00.000Z',
      broadcastAt: '2026-12-08T10:10:04.000Z',
      replacesTxid: ORIGINAL_TXID,
      replacementKind: 'speedUp',
      cancellation: null,
    });
    const waiting = payment({
      status: 'broadcast',
      cancellation: { txid: REPLACEMENT_TXID, state: 'pending', fee: 251, refund: 38_181, reason: null },
    });
    const pair = cancelPair(waiting, [waiting, faster, replacement({ status: 'broadcast' })], 'pending', faster, true);
    expect(pair?.original).toMatchObject({ txid: faster.txid, fee: 1_410, sent: at('2026-12-08T10:10:04.000Z') });
  });

  // The second card: next to a faster version a cancellation the outbox has queued and the chain view does not list
  // reads «Being sent», one that ended without being sent «Could not be sent», as its own page; a payment never sped up
  // keeps develop's card («Unconfirmed», «Refused by the Bitcoin network»).
  it.each([
    ['queued, not listed', 'pending', 'queued', [], 'Being sent', 'Unconfirmed'],
    ['queued, listed', 'pending', 'queued', [{ txid: REPLACEMENT_TXID }], 'Unconfirmed', 'Unconfirmed'],
    ['broadcast', 'pending', 'broadcast', [], 'Unconfirmed', 'Unconfirmed'],
    ['not sent', 'failed', 'failed', [], 'Could not be sent', 'Refused by the Bitcoin network'],
    ['refused', 'failed', 'rejected', [], 'Refused by the Bitcoin network', 'Refused by the Bitcoin network'],
    ['beaten, still queued', 'confirmedFirst', 'queued', [], 'Could not be sent', 'Could not be sent'],
  ] as const)('names a cancellation %s on its card', (_name, state, status, chain, spedUp, never) => {
    const paid = payment({
      status: 'broadcast',
      cancellation: { txid: REPLACEMENT_TXID, state, fee: 251, refund: 38_181, reason: null },
    });
    const rows = [paid, replacement({ status })];
    expect(cancelPair(paid, rows, state, undefined, true, chain)?.replacement.status).toBe(spedUp);
    expect(cancelPair(paid, rows, state, undefined, false, chain)?.replacement.status).toBe(never);
    expect(cancelPair(paid, rows, state)?.replacement.status).toBe(never);
  });

  it("names a refused cancellation whose outbox row the answer does not hold by wallet-api's state", () => {
    const paid = payment({
      status: 'broadcast',
      cancellation: { txid: REPLACEMENT_TXID, state: 'failed', fee: 251, refund: 38_181, reason: null },
    });
    expect(cancelPair(paid, [paid], 'failed', undefined, true)?.replacement.status).toBe(
      'Refused by the Bitcoin network',
    );
  });
});

describe('cancelPair: the original and the cancellation transaction of a cancelled payment', () => {
  it('pairs the real cancelled payment with its replacement, with fees, statuses, dates and the refund', () => {
    expect(cancelPair(payment(), [payment(), replacement()])).toEqual({
      state: 'cancelled',
      original: { txid: ORIGINAL_TXID, fee: 141, status: 'Cancelled', sent: at('2026-12-08T10:00:05.000Z') },
      replacement: { txid: REPLACEMENT_TXID, fee: 251, status: 'Confirmed', sent: at('2026-12-08T10:20:02.000Z') },
      refund: 38_181,
    });
  });

  it('finds the same pair from the page of the replacement', () => {
    expect(cancelPair(replacement(), [payment(), replacement()])).toEqual(
      cancelPair(payment(), [payment(), replacement()]),
    );
  });

  it.each([
    ['pending', 'Cancelling…', 'Unconfirmed', 38_181],
    ['cancelled', 'Cancelled', 'Confirmed', 38_181],
    ['confirmedFirst', 'Confirmed', 'Could not be sent', undefined],
    ['failed', 'Sent, waiting for confirmation', 'Refused by the Bitcoin network', undefined],
  ] as const)(
    'names the statuses of a cancellation %s: %s and %s, refund %s',
    (state, original, cancellation, refund) => {
      const paid = payment({
        status: 'broadcast',
        cancellation: { txid: REPLACEMENT_TXID, state, fee: 251, refund: 38_181, reason: null },
      });
      const pair = cancelPair(paid, [paid]);
      expect(pair?.state).toBe(state);
      expect(pair?.original.status).toBe(original);
      expect(pair?.replacement.status).toBe(cancellation);
      // Only a waiting or confirmed cancellation pays anything back.
      expect(pair?.refund).toBe(refund);
      // The replacement's outbox row is not in the answer: its date is unknown, its fee is the cancellation's.
      expect(pair?.replacement).toEqual(expect.objectContaining({ fee: 251, sent: null }));
    },
  );

  it('shows the state the page names instead of a lagging one of the answer, without a refund', () => {
    // The outbox still says the cancellation waits; the chain view has the payment in a block, so the page names
    // `confirmedFirst`: the payment Confirmed, the cancellation never sent, nothing comes back.
    const waiting = payment({
      status: 'broadcast',
      cancellation: { txid: REPLACEMENT_TXID, state: 'pending', fee: 251, refund: 38_181, reason: null },
    });
    const pair = cancelPair(waiting, [waiting, replacement({ status: 'broadcast' })], 'confirmedFirst');
    expect(pair).toEqual(
      expect.objectContaining({
        state: 'confirmedFirst',
        original: expect.objectContaining({ status: 'Confirmed' }),
        replacement: expect.objectContaining({ status: 'Could not be sent' }),
        refund: undefined,
      }),
    );
    // Without it the answer's own state stands.
    expect(cancelPair(waiting, [waiting])?.state).toBe('pending');
  });

  // wallet-api's bitcoinSpeedUp off: a faster version has no `replacementKind`, and its payment names no cancellation.
  it.each(['queued', 'broadcast', 'confirmed', 'replaced'] as const)(
    'makes no cancellation of a faster version that is %s and that wallet-api does not name as one',
    (status) => {
      const faster = replacement({ status });
      const paid = payment({ status: status === 'confirmed' ? 'replaced' : 'broadcast', cancellation: null });
      expect(cancelPair(faster, [paid, faster])).toBeUndefined();
      expect(cancelPair(faster, [faster])).toBeUndefined();
      // Named by its payment or by its own kind it is one.
      expect(cancelPair(faster, [payment(), faster])?.state).toBe('cancelled');
      const named = replacement({ status, replacementKind: 'cancel' });
      expect(cancelPair(named, [named])?.state).toBe(status === 'confirmed' ? 'cancelled' : 'pending');
    },
  );

  it('names the payment of an older refused cancellation by what replaced it', () => {
    const refused = replacement({ txid: 'd'.repeat(64), status: 'rejected' });
    const spedUp = payment({ cancellation: null });
    expect(cancelPair(refused, [spedUp, refused])?.original.status).toBe('Confirmed');
    expect(cancelPair(refused, [payment(), refused, replacement()])?.original.status).toBe('Cancelled');
  });

  it('keeps the payment status of a refused cancellation', () => {
    const queued = payment({
      status: 'queued',
      cancellation: { txid: REPLACEMENT_TXID, state: 'failed', fee: 251, refund: 38_181, reason: 'x' },
    });
    expect(cancelPair(queued, [])?.original.status).toBe('Being sent');
  });

  it('names a payment refused after its cancellation with an open outcome, a sale in its own words', () => {
    const refused = payment({
      status: 'rejected',
      cancellation: { txid: REPLACEMENT_TXID, state: 'failed', fee: 251, refund: 38_181, reason: 'x' },
    });
    expect(cancelPair(refused, [])?.original.status).toBe('Payment sent, outcome open');
    const sale = { currency: 'EUR', amount: '1', payoutAccount: null };
    expect(cancelPair({ ...refused, sale } as never, [])?.original.status).toBe('Sale sent, outcome open');
  });

  it('derives the cancellation from the replacement when the answer lacks its payment', () => {
    const cancelling = (patch: Partial<WalletBitcoinOutgoing> = {}) =>
      replacement({ replacementKind: 'cancel', ...patch });
    expect(cancelPair(cancelling(), [cancelling()])).toEqual({
      state: 'cancelled',
      original: { txid: ORIGINAL_TXID, fee: undefined, status: 'Cancelled', sent: null },
      replacement: { txid: REPLACEMENT_TXID, fee: 251, status: 'Confirmed', sent: at('2026-12-08T10:20:02.000Z') },
      refund: 38_181,
    });
    expect(cancelPair(cancelling({ status: 'broadcast' }), [])).toEqual(
      expect.objectContaining({ state: 'pending', refund: 38_181 }),
    );
    expect(cancelPair(cancelling({ status: 'queued' }), [])?.state).toBe('pending');
    expect(cancelPair(replacement({ status: 'rejected' }), [])).toEqual(
      expect.objectContaining({ state: 'failed', refund: undefined }),
    );
    expect(cancelPair(replacement({ status: 'failed' }), [])?.state).toBe('failed');
    // A refused cancellation without its payment in the answer: the payment reads as still on its way.
    expect(cancelPair(replacement({ status: 'rejected' }), [])?.original.status).toBe('Sent, waiting for confirmation');
    // A payment whose newest cancellation is another replacement: this replacement's own state.
    const other = payment({
      cancellation: { txid: 'f'.repeat(64), state: 'pending', fee: 300, refund: 38_000, reason: null },
    });
    expect(cancelPair(replacement({ status: 'rejected' }), [other])).toEqual(
      expect.objectContaining({ state: 'failed', refund: undefined, original: expect.objectContaining({ fee: 141 }) }),
    );
  });

  it('dates a transaction by its broadcast, else its creation, else not at all', () => {
    const unsent = payment({ broadcastAt: null });
    expect(cancelPair(unsent, [unsent])?.original.sent).toBe(at('2026-12-08T10:00:00.000Z'));
    const broken = payment({ broadcastAt: null, createdAt: 'not a date' });
    expect(cancelPair(broken, [broken])?.original.sent).toBeNull();
  });

  it('gives no pair without a payment or without a cancellation', () => {
    expect(cancelPair(undefined, [])).toBeUndefined();
    expect(cancelPair(payment({ cancellation: null }), [])).toBeUndefined();
    expect(cancelPair(payment({ cancellation: undefined }), [])).toBeUndefined();
  });
});

describe("a faster version as the page's payment (wallet-api's bitcoinSpeedUp) is the payment, never a cancellation", () => {
  // A speed-up row replaces the payment (`replacesTxid`) as a speed-up (`replacementKind`): it still pays the
  // recipient the same amount, with its own fee; only a cancelling replacement pays the wallet itself.
  const faster = replacement({
    status: 'broadcast',
    amount: 2000,
    fee: 420,
    destination: DESTINATION,
    replacementKind: 'speedUp',
    confirmedAt: null,
    blockHeight: null,
  });
  // A history row without a fee of its own: the figures can only come from the outbox row.
  const fasterRow = row({ txid: REPLACEMENT_TXID, netAmount: -2420, fee: null as never });

  it('takes its exact amount and fee and names its recipient', () => {
    expect(txAmounts(fasterRow, faster)).toEqual({ amount: 2000, fee: 420, total: 2420 });
    expect(txRecipients(fasterRow, faster)).toEqual([{ address: DESTINATION, amount: 2000 }]);
  });

  it('names a faster version still queued next to a refused cancellation by its status, not «Unconfirmed»', () => {
    // A cancellation refused earlier, then a faster version wallet-api still sends (queued): the first card is that
    // version, «Being sent», as the speed-up pair calls the same queued version (a broadcast one is «Unconfirmed» in both).
    const refused = payment({
      status: 'broadcast',
      cancellation: { txid: 'f'.repeat(64), state: 'failed', fee: 251, refund: 38_181, reason: 'refused' },
    });
    const queued = { ...faster, status: 'queued' as const };
    expect(cancelPair(refused, [refused, queued], undefined, queued, true)?.original).toMatchObject({
      txid: REPLACEMENT_TXID,
      status: 'Being sent',
    });
    expect(cancelPair(refused, [refused, faster], undefined, faster, true)?.original.status).toBe('Unconfirmed');
    // The speed-up pair names the queued version the same way, and a sale's in the words of a sale.
    const view = { state: 'pending' as const, original: refused, replacement: queued };
    expect(speedUpPair(view).replacement.status).toBe('Being sent');
    expect(speedUpPair(view, true).replacement.status).toBe('Sale is being sent to DFX');
    expect(speedUpPair({ ...view, replacement: faster }).replacement.status).toBe('Unconfirmed');
    // Once the payment is in a block, a faster version the outbox still names queued is «Not confirmed», as every faster
    // version the payment beat.
    expect(speedUpPair({ ...view, state: 'confirmedFirst' }).replacement.status).toBe('Not confirmed');
  });

  it('reads a refused cancellation of a sped-up payment without its payment and faster version as «Unconfirmed»', () => {
    // The cancellation row alone, neither its payment nor a faster version in the answer: the first card has no
    // transaction of its own, so neither fee nor time, and reads as the speed-up cards call a waiting one.
    expect(cancelPair(replacement({ status: 'rejected' }), [], undefined, undefined, true)).toEqual({
      state: 'failed',
      original: { txid: ORIGINAL_TXID, fee: undefined, status: 'Unconfirmed', sent: null },
      replacement: expect.objectContaining({ txid: REPLACEMENT_TXID, fee: 251 }),
      refund: undefined,
    });
  });

  it('has no cancellation pair of its own', () => {
    expect(cancelPair(faster, [payment({ status: 'broadcast', cancellation: null }), faster])).toBeUndefined();
  });
});

describe("speedUpPair and childPair: the two transactions of a speed-up (wallet-api's bitcoinSpeedUp)", () => {
  const original = payment({ status: 'broadcast', cancellation: null });
  const faster = replacement({ amount: 2000, fee: 420, destination: DESTINATION, replacementKind: 'speedUp' });

  it.each([
    ['pending', 'Unconfirmed', 'Unconfirmed'],
    ['spedUp', REPLACED_BY_FASTER, 'Confirmed'],
    ['confirmedFirst', 'Confirmed', 'Not confirmed'],
    ['notSent', 'Unconfirmed', 'Could not be sent'],
    ['failed', 'Unconfirmed', 'Refused by the Bitcoin network'],
  ] as const)('names both transactions of a %s speed-up with their fees and dates', (state, first, second) => {
    expect(speedUpPair({ state, original, replacement: faster })).toEqual({
      original: { txid: ORIGINAL_TXID, fee: 141, status: first, sent: at('2026-12-08T10:00:05.000Z') },
      replacement: { txid: REPLACEMENT_TXID, fee: 420, status: second, sent: at('2026-12-08T10:20:02.000Z') },
    });
  });

  it("shows the incoming payment without the sender's fee or time and the child with its own fee, state and time", () => {
    // Unconfirmed: wallet-api's history row has no block time yet.
    const parent = { ...row({ direction: 'incoming', netAmount: 50_000, fee: undefined }), time: undefined };
    const child = replacement({ txid: 'c'.repeat(64), fee: 300, status: 'broadcast', replacesTxid: null });
    expect(childPair(parent as never, { state: 'pending', child, version: child })).toEqual({
      original: { txid: ORIGINAL_TXID, status: 'Unconfirmed', sent: null },
      replacement: { txid: 'c'.repeat(64), fee: 300, status: 'Unconfirmed', sent: at('2026-12-08T10:20:02.000Z') },
    });
    // Confirmed: its `time` is the block's (the page's «Date»), never shown as the time it was sent.
    const confirmed = childPair({ ...parent, confirmed: true, height: 412, time: 1_795_860_600 } as never, {
      state: 'confirmed',
      child,
      version: child,
    });
    expect(confirmed.original).toEqual({ txid: ORIGINAL_TXID, status: 'Confirmed', sent: null });
    expect(confirmed.replacement.status).toBe('Confirmed');
    expect(childPair(parent as never, { state: 'refused', child, version: child }).replacement.status).toBe(
      'Refused by the Bitcoin network',
    );
    expect(childPair(parent as never, { state: 'notSent', child, version: child }).replacement.status).toBe(
      'Could not be sent',
    );
    // A faster version of the child: its txid, fee and date (the version that pays for the incoming payment), and the
    // states of a child's cancellation.
    const version = replacement({
      txid: 'e'.repeat(64),
      fee: 3_000,
      status: 'broadcast',
      replacesTxid: 'c'.repeat(64),
      replacementKind: 'speedUp',
      broadcastAt: '2026-12-08T10:25:00.000Z',
    });
    expect(childPair(parent as never, { state: 'pending', child, version }).replacement).toEqual({
      txid: 'e'.repeat(64),
      fee: 3_000,
      status: 'Unconfirmed',
      sent: at('2026-12-08T10:25:00.000Z'),
    });
    expect(childPair(parent as never, { state: 'cancelling', child, version: child }).replacement.status).toBe(
      'Cancelling…',
    );
    expect(childPair(parent as never, { state: 'cancelled', child, version: child }).replacement.status).toBe(
      'Cancelled',
    );
  });
});
