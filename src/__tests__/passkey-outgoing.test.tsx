jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => `«${text}»` }),
}));

import { fireEvent, render, screen } from '@testing-library/react';
import {
  CANCEL_PAYMENT,
  CANCELLING_TITLE,
  OUTGOING_TITLES,
  historyWithPayments,
  offersCancel,
  outgoingOfHistoryRow,
  outgoingTitle,
  paymentRow,
  shownOutgoing,
} from '../components/home/wallet/passkey-outgoing';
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
    // Refused by the network, or not sent at all: ended, the state in red.
    expect(rows[2]).toHaveTextContent('«Refused by the Bitcoin network»');
    expect(rows[3]).toHaveTextContent('«Could not be sent»');
    expect(rows[3].querySelector('.text-dfxRedBlue-400')).toHaveTextContent('«Could not be sent»');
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
