jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => `«${text}»` }),
}));

import { fireEvent, render, screen } from '@testing-library/react';
import PasskeyOutgoing, {
  CANCEL_PAYMENT,
  CANCELLING_TITLE,
  OUTGOING_HEADING,
  OUTGOING_TITLES,
  offersCancel,
  outgoingOfHistoryRow,
  outgoingTitle,
  pendingBitcoinRow,
  shownOutgoing,
} from '../components/home/wallet/passkey-outgoing';
import { SPEEDING_UP_TITLE } from '../components/home/wallet/passkey-speed-up-state';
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

describe('PasskeyOutgoing', () => {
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

  it("shows each payment with wallet-api's status, its destination and amount, and opens its page", () => {
    const onOpen = jest.fn();
    render(
      <PasskeyOutgoing
        unresolved={payment('q', 'queued')}
        outgoing={[payment('b', 'broadcast'), payment('f', 'failed')]}
        onOpen={onOpen}
      />,
    );
    expect(screen.getByRole('heading', { name: `«${OUTGOING_HEADING}»` })).toBeInTheDocument();
    const rows = screen.getAllByRole('button');
    expect(rows.map((row) => row.querySelector('b')?.textContent)).toEqual([
      '«Being sent»',
      '«Sent, waiting for confirmation»',
      '«Could not be sent»',
    ]);
    expect(rows[0]).toHaveTextContent('-0.00005 BTC');
    expect(rows[0]).toHaveTextContent('bcrt1qdddd…dddddddd');
    fireEvent.click(rows[1]);
    expect(onOpen).toHaveBeenCalledWith('b');
  });

  it('opens a payment by the page id the caller names and shows one without a page id without a link', () => {
    const onOpen = jest.fn();
    const historyId = `h-${'B'.repeat(22)}`;
    render(
      <PasskeyOutgoing
        unresolved={payment('q', 'queued')}
        outgoing={[{ ...payment('b', 'broadcast'), historyId } as ReturnType<typeof payment>]}
        pageId={(row) => (row as { historyId?: string }).historyId}
        onOpen={onOpen}
      />,
    );
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    // The queued payment has no history id: its row is no button and opens nothing.
    expect(rows[0]).toHaveTextContent('«Being sent»');
    expect(rows[0].querySelector('button')).toBeNull();
    expect(rows[0].firstElementChild?.tagName).toBe('DIV');
    fireEvent.click(screen.getByRole('button'));
    expect(onOpen).toHaveBeenCalledWith(historyId);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('finds the shown payment a history row names by its page id or its chain transactions', () => {
    const queued = payment('q', 'queued');
    const outgoing = [payment('b', 'broadcast'), payment('c', 'confirmed')];
    const page = (row: { txid: string }) => `page-${row.txid}`;
    // By the page id (a row of the Bitcoin history, or a merged entry with wallet-api's opaque id).
    expect(outgoingOfHistoryRow(queued, outgoing, page, 'page-b')?.txid).toBe('b');
    expect(outgoingOfHistoryRow(queued, outgoing, page, 'page-q')?.txid).toBe('q');
    // By a chain transaction of a merged entry.
    expect(outgoingOfHistoryRow(queued, outgoing, page, 'c-bitcoin-b', ['x', 'b'])?.txid).toBe('b');
    // A confirmed payment is the history's own entry; an unknown id or txid names no payment.
    expect(outgoingOfHistoryRow(queued, outgoing, page, 'page-c', ['c'])).toBeUndefined();
    expect(outgoingOfHistoryRow(queued, outgoing, page, 'page-x', ['x'])).toBeUndefined();
    expect(outgoingOfHistoryRow(undefined, [], page, 'page-b')).toBeUndefined();
  });

  it('renders nothing while wallet-api sends nothing', () => {
    const { container } = render(<PasskeyOutgoing outgoing={[payment('c', 'confirmed')]} onOpen={jest.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('PasskeyOutgoing with Cancel payment (walletBitcoinCancel)', () => {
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

    render(<PasskeyOutgoing outgoing={[cancelling, replaced]} onOpen={jest.fn()} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('button')).toHaveTextContent(`«${CANCELLING_TITLE}»`);
    expect(screen.queryByText('«Cancelled»')).not.toBeInTheDocument();
  });

  it('offers no Cancel payment on the home page: a cancellable payment opens its transaction page', () => {
    flags.walletBitcoinCancel = true;
    const onOpen = jest.fn();
    render(
      <PasskeyOutgoing
        outgoing={[{ ...payment('b', 'broadcast'), cancellable: true }, payment('r', 'rejected')]}
        onOpen={onOpen}
      />,
    );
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

describe('PasskeyOutgoing with Speed up (walletBitcoinSpeedUp)', () => {
  const flags = FeatureFlags as { walletBitcoinSpeedUp: boolean };
  const initial = flags.walletBitcoinSpeedUp;
  afterEach(() => {
    flags.walletBitcoinSpeedUp = initial;
  });

  // The payment `b` while its faster version `s` is on its way (wallet-api names `s` as the live version), the speed-up
  // row itself, and a child that pays for the incoming transaction `in`.
  const original = { ...payment('b', 'broadcast'), currentTxid: 's', replacesTxid: null, replacementKind: null };
  const speedUp = { ...payment('s', 'broadcast'), replacesTxid: 'b', replacementKind: 'speedUp' as const };
  const child = { ...payment('k', 'broadcast'), replacesTxid: null, parentTxid: 'in' };
  const page = (row: { txid: string }) => `page-${row.txid}`;

  it('reads «Speeding up…» while a faster version is on its way, and «Confirmed» once it is in a block', () => {
    flags.walletBitcoinSpeedUp = true;
    expect(outgoingTitle(original)).toBe(SPEEDING_UP_TITLE);
    // wallet-api marks the payment replaced once its faster version is in a block: the payment reached its recipient.
    expect(outgoingTitle({ ...original, status: 'replaced' as never })).toBe('Confirmed');
    // Replaced by itself (no other live version): a cancellation, as before.
    expect(outgoingTitle({ ...original, status: 'replaced' as never, currentTxid: 'b' })).toBe('Cancelled');
    expect(outgoingTitle({ ...original, currentTxid: 'b' })).toBe('Sent, waiting for confirmation');
    // A cancellation decides the title before a speed-up.
    expect(
      outgoingTitle({
        ...original,
        cancellation: { txid: 'r'.repeat(64), state: 'pending', fee: 392, refund: 1, reason: null },
      }),
    ).toBe(CANCELLING_TITLE);
  });

  it('changes no title with the switch off', () => {
    flags.walletBitcoinSpeedUp = false;
    expect(outgoingTitle(original)).toBe('Sent, waiting for confirmation');
    expect(outgoingTitle({ ...original, status: 'replaced' as never })).toBe('Cancelled');
  });

  it('lists a sped-up payment once and a child not at all', () => {
    flags.walletBitcoinSpeedUp = true;
    expect(shownOutgoing(undefined, [original, speedUp, child]).map((row) => row.txid)).toEqual(['b']);
    expect(shownOutgoing(child, [])).toEqual([]);
    render(<PasskeyOutgoing outgoing={[original, speedUp, child]} onOpen={jest.fn()} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('button')).toHaveTextContent(`«${SPEEDING_UP_TITLE}»`);
    expect(screen.getByRole('button')).toHaveTextContent('-0.00005 BTC');
  });

  it('opens the payment for a history row of its faster version, by page id or chain transaction', () => {
    flags.walletBitcoinSpeedUp = true;
    const rows = [original, speedUp];
    expect(outgoingOfHistoryRow(undefined, rows, page, 'page-s')?.txid).toBe('b');
    // wallet-api has not named the faster version as live yet: the speed-up row itself names its payment.
    expect(outgoingOfHistoryRow(speedUp, [{ ...original, currentTxid: 'b' }], page, 'entry', ['x', 's'])?.txid).toBe(
      'b',
    );
    // The live version a merged entry names while it is on its way.
    expect(outgoingOfHistoryRow(undefined, [original], page, 'entry', ['s'])?.txid).toBe('b');
    // A faster version whose payment is no longer listed (in a block) opens nothing of Outgoing payments.
    expect(outgoingOfHistoryRow(undefined, [speedUp], page, 'page-s')).toBeUndefined();
    // A row that is no speed-up names no payment through this path.
    expect(outgoingOfHistoryRow(undefined, [original, child], page, 'page-k', ['k'])).toBeUndefined();
  });

  it('opens nothing for a faster version with the switch off: its row is a replacement as before', () => {
    flags.walletBitcoinSpeedUp = false;
    expect(outgoingOfHistoryRow(undefined, [original, speedUp], page, 'page-s')).toBeUndefined();
    expect(outgoingOfHistoryRow(undefined, [original], page, 'entry', ['s'])).toBeUndefined();
  });

  it('hands a pending incoming or self entry of the merged history to its Bitcoin row, only with the switch on', () => {
    const history = [
      { txid: 'out', confirmed: false, direction: 'outgoing' },
      { txid: 'old', confirmed: true, direction: 'incoming' },
      { txid: 'in', confirmed: false, direction: 'incoming' },
      { txid: 'self', confirmed: false, direction: 'self' },
    ];
    flags.walletBitcoinSpeedUp = false;
    expect(pendingBitcoinRow(history, ['in'])).toBeUndefined();
    flags.walletBitcoinSpeedUp = true;
    expect(pendingBitcoinRow(history, ['x', 'in'])?.txid).toBe('in');
    expect(pendingBitcoinRow(history, ['self'])?.txid).toBe('self');
    // An outgoing row has its own path (Outgoing payments); a confirmed row has nothing to speed up.
    expect(pendingBitcoinRow(history, ['out'])).toBeUndefined();
    expect(pendingBitcoinRow(history, ['old'])).toBeUndefined();
    expect(pendingBitcoinRow(history, [])).toBeUndefined();
    // No account answer yet, or an entry without chain transactions.
    expect(pendingBitcoinRow(undefined, ['in'])).toBeUndefined();
    expect(pendingBitcoinRow(history, undefined)).toBeUndefined();
  });
});
