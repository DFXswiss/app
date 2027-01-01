jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => `«${text}»` }),
}));

import { fireEvent, render, screen, within } from '@testing-library/react';
import {
  accountPayment,
  CANCEL_PAYMENT,
  CANCELLING_TITLE,
  cancelTxid,
  NOT_CONFIRMED,
  OUTGOING_TITLES,
  historyWithPayments,
  offersCancel,
  outcomeOpen,
  outgoingOfHistoryRow,
  outgoingTitle,
  paymentRow,
  pendingBitcoinRow,
  saleOutgoingTitle,
  shownByChain,
  shownOutgoing,
} from '../components/home/wallet/passkey-outgoing';
import { SALE_SPEEDING_UP } from '../components/home/wallet/passkey-sale';
import { followWalletConfig, SPEEDING_UP_TITLE } from '../components/home/wallet/passkey-speed-up-state';
import PasskeyWalletHistory, { type PasskeyTx } from '../components/home/wallet/passkey-wallet-history';
import { FeatureFlags } from '../config/feature-flags';

// A payment wallet-api received, as its account answer lists it.
function payment(txid: string, status: 'queued' | 'broadcast' | 'confirmed' | 'rejected' | 'failed') {
  return {
    txid,
    prepareId: status === 'failed' ? null : `prep-${txid}`,
    status,
    amount: 5000,
    fee: 141,
    destination: `bcrt1q${'d'.repeat(38)}`,
    createdAt: '2026-12-08T00:00:00.000Z',
    broadcastAt: null,
    confirmedAt: null,
    blockHeight: null,
    attempts: 0,
    reason: null,
  };
}

type Payment = ReturnType<typeof payment>;

const t = (key: string) => `«${key}»`;
const byTxid = (row: { txid: string }) => row.txid;

// A row of the Bitcoin history (historyItems), as the desk shows it.
function chainRow(txid: string, pending: boolean): PasskeyTx {
  return {
    txid,
    type: 'send',
    title: '«Sent Bitcoin»',
    date: pending ? '' : '08.12.2026',
    amount: '-0.00005 BTC',
    direction: 'out',
    fiatValue: '',
    pending,
    pendingLabel: 'Unconfirmed',
  };
}

// The history list with wallet-api's payments merged in, as the desk renders it.
function renderHistory(items: PasskeyTx[], payments: Payment[], onOpen = jest.fn(), pageId = byTxid) {
  const merged = historyWithPayments(
    items,
    items.map((tx) => ({ id: tx.txid, txids: tx.txid ? [tx.txid] : [] })),
    shownOutgoing(undefined, payments as never),
    pageId as never,
    t,
  );
  render(<PasskeyWalletHistory history={{ items: merged, hasMore: false }} onOpen={onOpen} />);
  return { merged, onOpen };
}

describe('wallet-api payments in the history', () => {
  it('lists what wallet-api still sends or could not send, and leaves confirmed payments to the history', () => {
    const queued = payment('q', 'queued');
    expect(
      shownOutgoing(queued, [
        queued,
        payment('b', 'broadcast'),
        payment('c', 'confirmed'),
        payment('r', 'rejected'),
      ]).map((row) => row.txid),
    ).toEqual(['q', 'b', 'r']);
    // The unresolved payment is shown also when the answer has no outgoing list with it.
    expect(shownOutgoing(queued, []).map((row) => row.txid)).toEqual(['q']);
    expect(shownOutgoing(undefined, [payment('c', 'confirmed')])).toEqual([]);
  });

  it('leaves out a payment that was only prepared: nothing of it was sent', () => {
    const prepared = { ...payment('p', 'queued'), status: 'prepared', expiresAt: '2026-12-08T00:10:00.000Z' };
    expect(shownOutgoing(undefined, [prepared, payment('b', 'broadcast')] as never).map((row) => row.txid)).toEqual([
      'b',
    ]);
    expect(shownOutgoing(prepared as never, [])).toEqual([]);
    // Among the versions of the answer it names no row of the history either.
    const merged = historyWithPayments(
      [chainRow('old', false)],
      [{ id: 'old', txids: ['old'] }],
      shownOutgoing(undefined, [prepared] as never),
      byTxid as never,
      t,
      [prepared] as never,
    );
    expect(merged).toEqual([chainRow('old', false)]);
  });

  it("shows each payment the history does not hold as a row of its own with wallet-api's status, and opens its page", () => {
    const { onOpen } = renderHistory(
      [chainRow('old', false)],
      [payment('q', 'queued'), payment('b', 'broadcast'), payment('r', 'rejected'), payment('f', 'failed')],
    );
    const rows = screen.getAllByRole('button');
    expect(rows).toHaveLength(5);
    // Queued, and sent but not yet seen by the chain sync: pending, with wallet-api's status.
    expect(rows[0]).toHaveTextContent('«Sent Bitcoin»');
    expect(rows[0]).toHaveTextContent('«Being sent»');
    expect(rows[0]).toHaveTextContent('-0.00005 BTC');
    expect(rows[1]).toHaveTextContent('«Sent, waiting for confirmation»');
    // Refused by the network, or not sent as far as wallet-api knows: still open, so in yellow like the others.
    for (const row of [rows[2], rows[3]]) {
      expect(within(row).getByText('«Payment sent, outcome open»')).toHaveClass('text-dfxYellow-700');
      expect(row.querySelector('.text-dfxRedBlue-400')).toBeNull();
      expect(row).not.toHaveTextContent(/Refused by the Bitcoin network|Could not be sent/);
    }
    expect(rows[0].querySelector('.text-dfxYellow-700')).not.toBeNull();
    // The history's own row stays below them.
    expect(rows[4]).toHaveTextContent('08.12.2026');
    fireEvent.click(rows[1]);
    expect(onOpen).toHaveBeenCalledWith('b');
    fireEvent.click(rows[3]);
    expect(onOpen).toHaveBeenCalledWith('f');
  });

  it("names the payment's state on its pending history row instead of adding a second row", () => {
    const cancelling = {
      ...payment('b', 'broadcast'),
      cancellation: { txid: 'r'.repeat(64), state: 'pending' as const, fee: 392, refund: 99_608, reason: null },
    };
    const { merged } = renderHistory([chainRow('b', true), chainRow('old', false)], [cancelling as Payment]);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({ txid: 'b', pending: true, pendingLabel: CANCELLING_TITLE });
    expect(screen.getAllByRole('button')[0]).toHaveTextContent(`«${CANCELLING_TITLE}»`);
    expect(screen.queryByText('«Unconfirmed»')).not.toBeInTheDocument();
  });

  it('matches an entry of the merged history by a chain transaction and keeps a row that has ended', () => {
    const entry: PasskeyTx = { ...chainRow('c-bitcoin-b', true), pendingLabel: 'Pending' };
    const done: PasskeyTx = { ...chainRow('c-bitcoin-r', false), statusLabel: undefined };
    const merged = historyWithPayments(
      [entry, done],
      [
        { id: 'c-bitcoin-b', txids: ['b'] },
        { id: 'c-bitcoin-r', txids: ['r'] },
      ],
      [payment('b', 'broadcast'), payment('r', 'rejected')] as never,
      byTxid as never,
      t,
    );
    expect(merged).toEqual([{ ...entry, pendingLabel: 'Sent, waiting for confirmation' }, done]);
  });

  it('shows a payment without a page id (opaque links, no historyId) without a link', () => {
    const historyId = `h-${'B'.repeat(22)}`;
    const pageId = (row: { historyId?: string }) => row.historyId;
    renderHistory(
      [],
      [payment('q', 'queued'), { ...payment('b', 'broadcast'), historyId } as Payment],
      jest.fn(),
      pageId as never,
    );
    expect(screen.getByText('«Being sent»')).toBeInTheDocument();
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveTextContent('«Sent, waiting for confirmation»');
    expect(paymentRow(payment('q', 'queued') as never, undefined, t)).toMatchObject({ txid: undefined, pending: true });
  });

  it('leaves the history as it is while wallet-api sends nothing', () => {
    const items = [chainRow('old', false)];
    expect(historyWithPayments(items, [{ id: 'old', txids: ['old'] }], [], byTxid as never, t)).toBe(items);
  });

  it('finds the shown payment a history row names by its page id or its chain transactions', () => {
    const queued = payment('q', 'queued');
    const outgoing = [payment('b', 'broadcast'), payment('c', 'confirmed')];
    const page = (row: { txid: string }) => `page-${row.txid}`;
    // By the page id (its own row, a row of the Bitcoin history, or a merged entry with wallet-api's opaque id).
    expect(outgoingOfHistoryRow(queued, outgoing, page, 'page-b')?.txid).toBe('b');
    expect(outgoingOfHistoryRow(queued, outgoing, page, 'page-q')?.txid).toBe('q');
    // By a chain transaction of a merged entry.
    expect(outgoingOfHistoryRow(queued, outgoing, page, 'c-bitcoin-b', ['x', 'b'])?.txid).toBe('b');
    // A confirmed payment is the history's own entry; an unknown id or txid names no payment.
    expect(outgoingOfHistoryRow(queued, outgoing, page, 'page-c', ['c'])).toBeUndefined();
    expect(outgoingOfHistoryRow(queued, outgoing, page, 'page-x', ['x'])).toBeUndefined();
    expect(outgoingOfHistoryRow(undefined, [], page, 'page-b')).toBeUndefined();
  });

  it('reads no row without replacesTxid as a faster version, even one marked replacementKind speedUp', () => {
    // An inconsistent answer: X carries `replacementKind: 'speedUp'` without `replacesTxid` (wallet-api sends the kind
    // only together with `replacesTxid`). It comes first, and the entry names both X and the real speed-up S of P.
    const inconsistent = { ...payment('x', 'confirmed'), replacementKind: 'speedUp' } as Payment;
    const fasterOfP = { ...payment('s', 'broadcast'), replacesTxid: 'p', replacementKind: 'speedUp' } as Payment;
    const outgoing = [inconsistent, fasterOfP, payment('p', 'broadcast')];
    const page = (row: { txid: string }) => `page-${row.txid}`;
    expect(outgoingOfHistoryRow(undefined, outgoing as never, page, 'c-bitcoin-x', ['x', 's'])?.txid).toBe('p');
  });
});

describe('wallet-api payments with Cancel payment (walletBitcoinCancel)', () => {
  const flags = FeatureFlags as { walletBitcoinCancel: boolean };
  const initial = flags.walletBitcoinCancel;
  afterEach(() => {
    flags.walletBitcoinCancel = initial;
  });

  const cancellation = (state: 'pending' | 'cancelled' | 'confirmedFirst' | 'failed') => ({
    txid: 'r'.repeat(64),
    state,
    fee: 392,
    refund: 99_608,
    reason: null,
  });

  it('leaves a replacement out and shows its payment with the state of the cancellation', () => {
    const replacement = { ...payment('x', 'broadcast'), replacesTxid: 'b' };
    expect(shownOutgoing(replacement, [replacement, payment('b', 'broadcast')]).map((row) => row.txid)).toEqual(['b']);
    expect(outgoingTitle({ ...payment('b', 'broadcast'), cancellation: cancellation('pending') })).toBe(
      CANCELLING_TITLE,
    );
    expect(outgoingTitle({ ...payment('b', 'broadcast'), cancellation: cancellation('cancelled') })).toBe('Cancelled');
    expect(outgoingTitle({ ...payment('b', 'replaced' as never), cancellation: cancellation('cancelled') })).toBe(
      'Cancelled',
    );
    expect(outgoingTitle({ ...payment('b', 'broadcast'), cancellation: cancellation('failed') })).toBe(
      'Sent, waiting for confirmation',
    );
    expect(OUTGOING_TITLES.replaced).toBe('Cancelled');
  });

  it.each(['rejected', 'failed'] as const)(
    'names a %s payment open until its cancellation decides, and a replacement or a child by its own refusal',
    (status) => {
      const row = { ...payment('b', status), replacesTxid: null };
      const own = OUTGOING_TITLES[status];
      for (const [shown, title] of [
        [row, 'Payment sent, outcome open'],
        [{ ...row, cancellation: cancellation('failed') }, 'Payment sent, outcome open'],
        [{ ...row, cancellation: cancellation('confirmedFirst') }, 'Payment sent, outcome open'],
        [{ ...row, cancellation: cancellation('pending') }, CANCELLING_TITLE],
        [{ ...row, cancellation: cancellation('cancelled') }, 'Cancelled'],
        [{ ...row, replacesTxid: 'a' }, own],
        [{ ...row, parentTxid: 'in' }, own],
      ] as const) {
        expect(outgoingTitle(shown)).toBe(title);
        expect(outcomeOpen(shown)).toBe(title === 'Payment sent, outcome open');
      }
      expect(saleOutgoingTitle(row)).toBe('Sale sent, outcome open');
      expect(outcomeOpen(undefined)).toBe(false);
    },
  );

  it('keeps a payment while its cancellation waits for a block, and leaves it out once it is cancelled', () => {
    const cancelling = { ...payment('p', 'broadcast'), cancellation: cancellation('pending') };
    const replaced = { ...payment('x', 'replaced' as never), cancellation: cancellation('cancelled') };
    // The cancellation is in a block but the sync has not marked the payment replaced yet.
    const cancelledFirst = { ...payment('y', 'broadcast'), cancellation: cancellation('cancelled') };
    const failed = { ...payment('f', 'broadcast'), cancellation: cancellation('failed') };
    expect(shownOutgoing(undefined, [cancelling, replaced, cancelledFirst, failed]).map((row) => row.txid)).toEqual([
      'p',
      'f',
    ]);
    // The same for the unresolved payment of the account answer.
    expect(shownOutgoing(replaced, [])).toEqual([]);
    expect(shownOutgoing(cancelledFirst, [])).toEqual([]);
    expect(shownOutgoing(cancelling, []).map((row) => row.txid)).toEqual(['p']);

    // A payment being cancelled that the chain sync has not seen yet: its own pending row, «Cancelling…».
    renderHistory([], [cancelling, replaced] as Payment[]);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button')).toHaveTextContent(`«${CANCELLING_TITLE}»`);
    expect(screen.queryByText('«Cancelled»')).not.toBeInTheDocument();
  });

  it('offers no Cancel payment on the home page: a cancellable payment opens its transaction page', () => {
    flags.walletBitcoinCancel = true;
    const { onOpen } = renderHistory([], [
      { ...payment('b', 'broadcast'), cancellable: true },
      payment('r', 'rejected'),
    ] as Payment[]);
    expect(screen.queryByRole('button', { name: `«${CANCEL_PAYMENT}»` })).not.toBeInTheDocument();
    expect(screen.queryByText(`«${CANCEL_PAYMENT}»`)).not.toBeInTheDocument();
    const rows = screen.getAllByRole('button');
    expect(rows).toHaveLength(2);
    fireEvent.click(rows[0]);
    // The page of the payment is the only place of Cancel payment (passkey-tx-detail.tsx).
    expect(onOpen).toHaveBeenCalledWith('b');
  });

  it('offers Cancel payment where wallet-api says the payment can be cancelled, and only with the switch on', () => {
    flags.walletBitcoinCancel = false;
    expect(offersCancel({ ...payment('b', 'broadcast'), cancellable: true })).toBe(false);
    flags.walletBitcoinCancel = true;
    expect(offersCancel({ ...payment('b', 'broadcast'), cancellable: true })).toBe(true);
    expect(offersCancel(payment('b', 'broadcast'))).toBe(false);
  });
});

describe("wallet-api payments with Speed up (wallet-api's bitcoinSpeedUp)", () => {
  // wallet-api's config with its switch bitcoinSpeedUp; the app has none of its own.
  const setSpeedUp = (on: boolean) =>
    followWalletConfig({ families: { bitcoin: true }, features: { bitcoinSpeedUp: on } } as never);
  afterEach(() => {
    followWalletConfig(undefined);
  });

  // The payment `b` while its faster version `s` is on its way (wallet-api names `s` as the live version), the speed-up
  // row itself, and a child that pays for the incoming transaction `in`.
  const original = { ...payment('b', 'broadcast'), currentTxid: 's', replacesTxid: null, replacementKind: null };
  const speedUp = { ...payment('s', 'broadcast'), replacesTxid: 'b', replacementKind: 'speedUp' as const };
  const child = { ...payment('k', 'broadcast'), replacesTxid: null, parentTxid: 'in' };
  const page = (row: { txid: string }) => `page-${row.txid}`;

  it('reads «Speeding up…» while a faster version is on its way, and «Confirmed» once it is in a block', () => {
    setSpeedUp(true);
    expect(outgoingTitle(original)).toBe(SPEEDING_UP_TITLE);
    // wallet-api marks the payment replaced once its faster version is in a block: the payment reached its recipient.
    expect(outgoingTitle({ ...original, status: 'replaced' as never })).toBe('Confirmed');
    expect(outgoingTitle({ ...original, currentTxid: 'b' })).toBe('Sent, waiting for confirmation');
    // A payment the network refused, or that could not be sent, while wallet-api still names its faster version as the
    // live one (the broadcaster sends the payment again once it left the mempool, and the node may refuse it): its
    // outcome is open, never «Confirmed».
    expect(outgoingTitle({ ...original, status: 'rejected' as never })).toBe('Payment sent, outcome open');
    expect(outgoingTitle({ ...original, status: 'failed' as never })).toBe('Payment sent, outcome open');
    // A cancellation decides the title before a speed-up.
    expect(
      outgoingTitle({
        ...original,
        cancellation: { txid: 'r'.repeat(64), state: 'pending', fee: 392, refund: 1, reason: null },
      }),
    ).toBe(CANCELLING_TITLE);
  });

  it('names a replaced payment cancelled only when wallet-api names its cancellation', () => {
    const cancellation = (state: 'cancelled' | 'confirmedFirst' | 'failed') => ({
      txid: 'r'.repeat(64),
      state,
      fee: 392,
      refund: 1,
      reason: null,
    });
    // wallet-api's bitcoinSpeedUp on and off: with the live version, and without the field.
    for (const row of [original, { ...payment('b', 'broadcast'), replacesTxid: null }]) {
      const replaced = { ...row, status: 'replaced' as never };
      expect(outgoingTitle(replaced)).toBe('Confirmed');
      expect(outgoingTitle({ ...replaced, cancellation: null })).toBe('Confirmed');
      expect(outgoingTitle({ ...replaced, cancellation: cancellation('confirmedFirst') })).toBe('Confirmed');
      expect(outgoingTitle({ ...replaced, cancellation: cancellation('failed') })).toBe('Confirmed');
      expect(outgoingTitle({ ...replaced, cancellation: cancellation('cancelled') })).toBe('Cancelled');
    }
    // A replacement that lost to a newer version: its row does not say whether that one is a cancellation.
    expect(outgoingTitle({ ...plainReplacement, status: 'replaced' as never })).toBe(NOT_CONFIRMED);
  });

  it('names a replaced payment of a sale cancelled only when wallet-api names its cancellation', () => {
    const cancellation = (state: 'pending' | 'cancelled' | 'failed') => ({
      txid: 'r'.repeat(64),
      state,
      fee: 392,
      refund: 1,
      reason: null,
    });
    const replaced = { ...payment('b', 'replaced' as never), replacesTxid: null };
    const confirmed = 'Sale confirmed, DFX is processing it';
    expect(saleOutgoingTitle({ ...replaced, cancellation: cancellation('cancelled') })).toBe('Sale cancelled');
    expect(saleOutgoingTitle({ ...replaced, currentTxid: 's' })).toBe(confirmed);
    // wallet-api's bitcoinSpeedUp off: the row names no live version.
    expect(saleOutgoingTitle(replaced)).toBe(confirmed);
    expect(saleOutgoingTitle({ ...replaced, cancellation: cancellation('failed') })).toBe(confirmed);
    // Every other state as the history names it, also while the row names no sale.
    expect(saleOutgoingTitle(original)).toBe(SALE_SPEEDING_UP);
    expect(saleOutgoingTitle({ ...original, cancellation: cancellation('pending') })).toBe('Sale is being cancelled…');
    expect(saleOutgoingTitle(payment('b', 'broadcast'))).toBe('Sale waits for confirmation');
  });

  // A row wallet-api answers while its switch is off (or an older wallet-api): no `currentTxid`, `replacementKind`,
  // `parentTxid` or `speedUp`.
  const plain = { ...payment('b', 'broadcast'), replacesTxid: null };
  const plainReplacement = { ...payment('s', 'broadcast'), replacesTxid: 'b' };

  it('cancels a sped-up payment by its live version, read from the row whatever the last config read says', () => {
    for (const read of [() => setSpeedUp(true), () => setSpeedUp(false), () => followWalletConfig(undefined)]) {
      read();
      expect(cancelTxid(original)).toBe('s');
      expect(cancelTxid({ ...original, currentTxid: 'b' })).toBe('b');
      expect(cancelTxid({ ...original, currentTxid: '' })).toBe('b');
      // A row without the field (wallet-api's switch off): the payment's own txid, as on develop.
      expect(cancelTxid(plain as never)).toBe('b');
    }
  });

  it('reads the titles from the row: a switch off, absent or a failed read re-labels nothing', () => {
    for (const read of [
      () => setSpeedUp(false),
      () => followWalletConfig({ families: { bitcoin: true }, features: {} } as never),
      () => followWalletConfig(undefined),
    ]) {
      read();
      expect(outgoingTitle(original)).toBe(SPEEDING_UP_TITLE);
      expect(outgoingTitle({ ...original, status: 'replaced' as never })).toBe('Confirmed');
      // The rows of wallet-api with its switch off: without a named cancellation the payment reached its recipient.
      expect(outgoingTitle(plain as never)).toBe('Sent, waiting for confirmation');
      expect(outgoingTitle({ ...plain, status: 'replaced' } as never)).toBe('Confirmed');
    }
  });

  it('lists a sped-up payment once and a child not at all', () => {
    setSpeedUp(true);
    expect(shownOutgoing(undefined, [original, speedUp, child]).map((row) => row.txid)).toEqual(['b']);
    expect(shownOutgoing(child, [])).toEqual([]);
    renderHistory([], [original, speedUp, child] as Payment[]);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button')).toHaveTextContent(`«${SPEEDING_UP_TITLE}»`);
    expect(screen.getByRole('button')).toHaveTextContent('-0.00005 BTC');
  });

  it("names the payment's state on the pending history row of its faster version instead of adding a second row", () => {
    setSpeedUp(true);
    const { merged } = renderHistory([chainRow('s', true), chainRow('old', false)], [original, speedUp] as Payment[]);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({ txid: 's', pending: true, pendingLabel: SPEEDING_UP_TITLE });
    // A failed or off config read changes nothing of rows already answered: still one row.
    const merge = (rows: unknown[]) =>
      historyWithPayments(
        [chainRow('s', true)],
        [{ id: 's', txids: ['s'] }],
        shownOutgoing(undefined, rows as never),
        byTxid as never,
        t,
      );
    setSpeedUp(false);
    expect(merge([original, speedUp])).toHaveLength(1);
    followWalletConfig(undefined);
    expect(merge([original, speedUp])).toHaveLength(1);
    // Rows of wallet-api with its switch off: the replacement is a cancellation, the payment keeps a row of its own.
    expect(merge([plain, plainReplacement])).toHaveLength(2);
  });

  it('opens the payment for a history row of its faster version, by page id or chain transaction', () => {
    setSpeedUp(true);
    const rows = [original, speedUp];
    expect(outgoingOfHistoryRow(undefined, rows, page, 'page-s')?.txid).toBe('b');
    // wallet-api has not named the faster version as live yet: the speed-up row itself names its payment.
    expect(outgoingOfHistoryRow(speedUp, [{ ...original, currentTxid: 'b' }], page, 'entry', ['x', 's'])?.txid).toBe(
      'b',
    );
    // The live version a merged entry names while it is on its way.
    expect(outgoingOfHistoryRow(undefined, [original], page, 'entry', ['s'])?.txid).toBe('b');
    // Only a faster version on its way stands for its payment by the live version's txid: a payment that ended (refused,
    // not sent) is found by its own txid, not by `currentTxid`.
    for (const status of ['rejected', 'failed'] as const) {
      const ended = { ...original, status };
      expect(outgoingOfHistoryRow(undefined, [ended], page, 'entry', ['s'])).toBeUndefined();
      expect(outgoingOfHistoryRow(undefined, [ended], page, 'entry', ['b'])?.txid).toBe('b');
    }
    // A faster version whose payment is no longer listed (in a block) opens no payment.
    expect(outgoingOfHistoryRow(undefined, [speedUp], page, 'page-s')).toBeUndefined();
    // A row that is no speed-up names no payment through this path.
    expect(outgoingOfHistoryRow(undefined, [original, child], page, 'page-k', ['k'])).toBeUndefined();
  });

  it('opens the payment of exactly the faster version a row names, and none for a row of another transaction', () => {
    setSpeedUp(true);
    const other = { ...payment('o', 'broadcast'), currentTxid: 'o', replacesTxid: null, replacementKind: null };
    // A row of another transaction names no payment, also while a faster version of a listed payment exists.
    expect(outgoingOfHistoryRow(undefined, [original, speedUp], page, 'page-z', ['z'])).toBeUndefined();
    // The payment the faster version replaces, not the first payment listed.
    expect(outgoingOfHistoryRow(undefined, [other, original, speedUp], page, 'page-s')?.txid).toBe('b');
  });

  it('names a payment on the pending row that names it by page id alone, or by one of several chain transactions', () => {
    setSpeedUp(true);
    // By the page id alone (wallet-api's opaque history ids): the row's own txids do not name the payment.
    const byId = historyWithPayments([chainRow('h1', true)], [{ id: 'page-b', txids: [] }], [original], page, t);
    expect(byId).toHaveLength(1);
    expect(byId[0]).toMatchObject({ txid: 'h1', pendingLabel: SPEEDING_UP_TITLE });
    // An entry of the merged history whose chain transactions include the payment's among others.
    const bySome = historyWithPayments([chainRow('e1', true)], [{ id: 'e1', txids: ['x', 'b'] }], [original], page, t);
    expect(bySome).toHaveLength(1);
    expect(bySome[0]).toMatchObject({ txid: 'e1', pendingLabel: SPEEDING_UP_TITLE });
  });

  // wallet-api syncs each address on its own (`saveAddressSync` of src/sync/bitcoin/bitcoin-store.ts): until the address
  // that still holds P (`b`) is synced again, one answer lists P and its faster version S (`s`) as unconfirmed together
  // (`history` of src/bitcoin/chain/chain.store.ts reads every stored row of the addresses). In order: the row of S
  // takes the payment's state; the row of P is the same payment and no row of its own; another payment (`o`) after it is
  // merged into its own row; a row in a block stays.
  it('lists a payment once when the chain view lists its replaced and its faster version as unconfirmed together', () => {
    setSpeedUp(true);
    const other = { ...payment('o', 'broadcast'), currentTxid: 'o', replacesTxid: null, replacementKind: null };
    const rows = [original, speedUp, other];
    const items = [chainRow('s', true), chainRow('b', true), chainRow('o', true), chainRow('old', false)];
    const merged = historyWithPayments(
      items,
      items.map((tx) => ({ id: tx.txid, txids: [tx.txid as string] })),
      shownOutgoing(undefined, rows as never),
      byTxid as never,
      t,
      rows as never,
    );
    expect(merged.map((row) => row.txid)).toEqual(['s', 'o', 'old']);
    expect(merged[0]).toMatchObject({ txid: 's', pending: true, pendingLabel: SPEEDING_UP_TITLE });
    // `o` is merged into its own row: the payment's state, not the chain row's «Unconfirmed».
    expect(merged[1]).toMatchObject({ txid: 'o', pending: true, pendingLabel: OUTGOING_TITLES.broadcast });
    expect(merged[2]).toMatchObject({ txid: 'old', pending: false });
  });

  // One version for every figure: of the pending rows that name versions of one payment, the row of its live version
  // (wallet-api's `currentTxid` while a faster version is on its way) stays, with that version's chain figures and the
  // payment's state, at the place of the first of them, whatever order the chain view lists the versions in; without a
  // row of the live version the first of them stays. A row in a block (`x`) between them keeps its place. The same on
  // the desk's fallback (rows named by their txid) and on the business history (wallet-api's entry ids, each naming
  // its chain transaction), for a payment and for a sale.
  describe('the one row of a payment whose versions the chain view lists together', () => {
    const SALE = { currency: 'EUR', amount: '10.53', payoutAccount: 'CH…2957' };
    const versionRow = (txid: string, amount: string, fiatValue: string): PasskeyTx => ({
      ...chainRow(txid, true),
      amount,
      fiatValue,
    });
    const FIGURES: Record<string, PasskeyTx> = {
      b: versionRow('b', '-0.00005141 BTC', '≈ -4.10 CHF'),
      s: versionRow('s', '-0.00005300 BTC', '≈ -4.22 CHF'),
      t: versionRow('t', '-0.00005500 BTC', '≈ -4.38 CHF'),
      x: chainRow('x', false),
    };
    const LISTS = {
      'the desk fallback': (txid: string) => txid,
      'the business history': (txid: string) => `c-bitcoin-${txid}`,
    };
    const KINDS = {
      payment: { change: {}, label: SPEEDING_UP_TITLE, type: 'send' },
      sale: { change: { sale: SALE }, label: SALE_SPEEDING_UP, type: 'sell' },
    };
    const cases = Object.keys(LISTS).flatMap((list) => Object.keys(KINDS).map((kind) => [list, kind]));
    const viaT = { ...payment('t', 'broadcast'), replacesTxid: 'b', replacementKind: 'speedUp' as const };
    // The history as `list` shows the chain rows `order`, merged with the outbox `rows` of `kind`.
    const merge = (list: keyof typeof LISTS, kind: keyof typeof KINDS, order: string[], rows: unknown[]) => {
      const rowId = LISTS[list];
      const outbox = rows.map((row) => ({ ...(row as object), ...KINDS[kind].change }));
      return historyWithPayments(
        order.map((txid) => ({ ...FIGURES[txid], txid: rowId(txid) })),
        order.map((txid) => ({ id: rowId(txid), txids: [txid] })),
        shownOutgoing(undefined, outbox as never),
        byTxid as never,
        t,
        outbox as never,
      );
    };
    // The kept row: the chain figures of `txid` under the payment's state.
    const keptRow = (list: keyof typeof LISTS, kind: keyof typeof KINDS, txid: string) => ({
      txid: LISTS[list](txid),
      amount: FIGURES[txid].amount,
      fiatValue: FIGURES[txid].fiatValue,
      pending: true,
      pendingLabel: KINDS[kind].label,
      type: KINDS[kind].type,
    });

    it.each(cases)('keeps the row of S, listed after or before P, on %s for a %s', (list, kind) => {
      setSpeedUp(true);
      const l = list as keyof typeof LISTS;
      const k = kind as keyof typeof KINDS;
      const pFirst = merge(l, k, ['b', 'x', 's'], [original, speedUp]);
      const sFirst = merge(l, k, ['s', 'x', 'b'], [original, speedUp]);
      expect(pFirst).toEqual(sFirst);
      expect(pFirst).toHaveLength(2);
      expect(pFirst[0]).toMatchObject(keptRow(l, k, 's'));
      expect(pFirst[1]).toMatchObject({ txid: LISTS[l]('x'), pending: false });
    });

    it.each(cases)('keeps the row of T of P, S and T listed together, on %s for a %s', (list, kind) => {
      setSpeedUp(true);
      const l = list as keyof typeof LISTS;
      const k = kind as keyof typeof KINDS;
      const outbox = [{ ...original, currentTxid: 't' }, speedUp, viaT];
      // Each order with the place of the kept row: the place of the first row of the payment.
      for (const [order, place] of [
        [['b', 'x', 's', 't'], 0],
        [['t', 's', 'x', 'b'], 0],
        [['x', 's', 't', 'b'], 1],
      ] as const) {
        const merged = merge(l, k, [...order], outbox);
        expect(merged).toHaveLength(2);
        expect(merged[place]).toMatchObject(keptRow(l, k, 't'));
        expect(merged[1 - place]).toMatchObject({ txid: LISTS[l]('x'), pending: false });
      }
    });

    it.each(cases)(
      'keeps the first row when the live version is not listed, or only P is, on %s for a %s',
      (list, kind) => {
        setSpeedUp(true);
        const l = list as keyof typeof LISTS;
        const k = kind as keyof typeof KINDS;
        // Only P listed: its row with the payment's state, as before.
        const onlyP = merge(l, k, ['b', 'x'], [original, speedUp]);
        expect(onlyP).toHaveLength(2);
        expect(onlyP[0]).toMatchObject(keptRow(l, k, 'b'));
        // P and S listed while T is the live version: the first of them.
        const outbox = [{ ...original, currentTxid: 't' }, speedUp, viaT];
        expect(merge(l, k, ['b', 'x', 's'], outbox)[0]).toMatchObject(keptRow(l, k, 'b'));
        expect(merge(l, k, ['s', 'x', 'b'], outbox)[0]).toMatchObject(keptRow(l, k, 's'));
      },
    );
  });

  // A second speed-up of the same payment: P (`b`) was sped up to S (`s`), then S to T (`t`). wallet-api's outbox names
  // the payment it speeds up as `replacesTxid` on every speed-up row (`b` for both S and T) and the live version as the
  // payment's `currentTxid` (`t`). The intermediate version S is the same payment wherever the chain sync still lists it.
  describe('a payment sped up twice (P to S to T)', () => {
    const live = { ...original, currentTxid: 't' };
    const viaS = { ...speedUp };
    const viaT = { ...payment('t', 'broadcast'), replacesTxid: 'b', replacementKind: 'speedUp' as const };
    const outbox = [live, viaS, viaT];
    const merge = (items: PasskeyTx[], rows: unknown[] = outbox) =>
      historyWithPayments(
        items,
        items.map((tx) => ({ id: tx.txid, txids: tx.txid ? [tx.txid] : [] })),
        shownOutgoing(undefined, rows as never),
        byTxid as never,
        t,
        rows as never,
      );

    it('names the payment on the pending row of S while wallet-api already names T as live: one entry', () => {
      setSpeedUp(true);
      const merged = merge([chainRow('s', true), chainRow('old', false)]);
      expect(merged).toHaveLength(2);
      expect(merged[0]).toMatchObject({ txid: 's', pending: true, pendingLabel: SPEEDING_UP_TITLE });
      expect(merged[1]).toMatchObject({ txid: 'old', pending: false });
      // The row of S opens the payment.
      expect(outgoingOfHistoryRow(undefined, outbox as never, page, 'entry', ['s'])?.txid).toBe('b');
    });

    it('adds no second entry when S is in a block before the outbox follows: the row of S keeps its own state', () => {
      setSpeedUp(true);
      const inBlock = chainRow('s', false);
      for (const rows of [
        outbox,
        [live, { ...viaS, status: 'confirmed' }, viaT],
        [live, { ...viaS, status: 'replaced' }, viaT],
      ]) {
        const merged = merge([inBlock], rows);
        expect(merged).toEqual([inBlock]);
      }
    });

    it('takes no version that never reached the chain, and no speed-up of another payment, as the payment', () => {
      setSpeedUp(true);
      for (const status of ['rejected', 'failed'] as const) {
        expect(merge([chainRow('s', true)], [live, { ...viaS, status }, viaT])).toHaveLength(2);
      }
      const ofOther = { ...viaS, replacesTxid: 'o' };
      expect(merge([chainRow('s', true)], [live, ofOther, viaT])).toHaveLength(2);
    });
  });

  it('opens the payment for its faster version whatever the last config read says, and nothing for rows without the fields', () => {
    setSpeedUp(false);
    expect(outgoingOfHistoryRow(undefined, [original, speedUp], page, 'page-s')?.txid).toBe('b');
    followWalletConfig(undefined);
    expect(outgoingOfHistoryRow(undefined, [original], page, 'entry', ['s'])?.txid).toBe('b');
    // wallet-api's switch off: the replacement is a cancellation as on develop and names no payment.
    expect(outgoingOfHistoryRow(undefined, [plain, plainReplacement] as never, page, 'page-s')).toBeUndefined();
    expect(outgoingOfHistoryRow(undefined, [plain] as never, page, 'entry', ['s'])).toBeUndefined();
  });

  it('hands a pending incoming or self entry of the merged history to its Bitcoin row, only with the switch on', () => {
    const history = [
      { txid: 'out', confirmed: false, direction: 'outgoing' },
      { txid: 'old', confirmed: true, direction: 'incoming' },
      { txid: 'in', confirmed: false, direction: 'incoming' },
      { txid: 'self', confirmed: false, direction: 'self' },
    ];
    setSpeedUp(false);
    expect(pendingBitcoinRow(history, ['in'])).toBeUndefined();
    setSpeedUp(true);
    expect(pendingBitcoinRow(history, ['x', 'in'])?.txid).toBe('in');
    expect(pendingBitcoinRow(history, ['self'])?.txid).toBe('self');
    // An outgoing row has its own path (wallet-api's payments); a confirmed row has nothing to speed up.
    expect(pendingBitcoinRow(history, ['out'])).toBeUndefined();
    expect(pendingBitcoinRow(history, ['old'])).toBeUndefined();
    expect(pendingBitcoinRow(history, [])).toBeUndefined();
    // No account answer yet, or an entry without chain transactions.
    expect(pendingBitcoinRow(undefined, ['in'])).toBeUndefined();
    expect(pendingBitcoinRow(history, undefined)).toBeUndefined();
  });
});

// What the account answer says of a submitted payment: the chain by its transaction, wallet-api's word on a submit by the
// prepared payment alone.
describe('the row of a submitted payment of a device account', () => {
  const T = 'a'.repeat(64);
  type Account = Parameters<typeof accountPayment>[0];
  const row = (prepareId: string | null, status: string) => ({ ...payment(T, 'queued'), prepareId, status });
  const found = (outgoing: object[], history: object[] = [], own: { prepareId?: string } = { prepareId: 'own' }) =>
    accountPayment({ outgoing, history } as unknown as Account, { ...own, txid: T });

  // `landed`: the network has it, or a block holds its end, so another payment may be sent beside it.
  it.each([
    ['queued', 'queued', false],
    ['broadcast', 'broadcast', true],
    ['confirmed', 'confirmed', true],
    ['replaced', 'replaced', true],
    ['rejected', 'rejected', false],
    ['failed', 'failed', false],
    ['prepared', undefined, false],
  ])('is its own row %s with the status %s, landed: %s', (status, answer, landed) => {
    const own = found([row('own', status)]);
    expect(own?.status).toBe(answer);
    expect(shownByChain(own)).toBe(landed);
  });

  it.each([
    ['queued', undefined],
    ['rejected', undefined],
    ['failed', undefined],
    ['broadcast', 'broadcast'],
    ['confirmed', 'confirmed'],
    ['replaced', 'replaced'],
  ])('of the row %s of another payment with the same transaction has the status %s', (status, answer) => {
    expect(found([row('other', status)])?.status).toBe(answer);
    expect(found([row('other', status), row('own', 'prepared')])?.status).toBe(answer);
    expect(found([row(null, status)], [], {})?.status).toBe(answer);
  });

  it('is what the chain shows before a refusal of its submit', () => {
    expect(found([row('own', 'rejected'), row('other', 'confirmed')])?.status).toBe('confirmed');
    expect(found([row('own', 'rejected')], [{ txid: T, confirmed: true }])).toEqual({ txid: T, status: 'confirmed' });
    expect(found([row('own', 'failed')], [{ txid: T, confirmed: false }])).toEqual({ txid: T, status: 'broadcast' });
    expect(found([], [{ txid: T, confirmed: false }])).toEqual({ txid: T, status: 'broadcast' });
    expect(found([], [{ txid: 'b'.repeat(64), confirmed: true }])).toBeUndefined();
  });
});
