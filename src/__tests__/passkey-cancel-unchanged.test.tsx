const mockGetConfig = jest.fn();
const mockReceiveAccount = jest.fn();
const mockPrepare = jest.fn();
const mockRelease = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useWalletApi: () => ({ getConfig: mockGetConfig }),
}));
// cancelPayment as @dfx.swiss/wallet's BitcoinSend.cancelPayment: prepare, confirm; a declined confirm releases the
// prepared cancellation and throws `send-cancelled`.
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    walletSettings: jest.fn(),
    bitcoinSend: () => ({
      receiveAccount: mockReceiveAccount,
      cancel: mockRelease,
      fees: async () => ({ rates: { fast: 3, normal: 2, slow: 1 } }),
      cancelPayment: async (txid: string, confirm: (prepared: unknown) => Promise<boolean>) => {
        const prepared = (await mockPrepare(txid)) as { prepare: { prepareId: string } };
        if (!(await confirm(prepared))) {
          await mockRelease(prepared.prepare.prepareId);
          throw Object.assign(new Error('declined'), { code: 'send-cancelled' });
        }
        return undefined;
      },
    }),
  }),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));

// The cancellation of a payment that was never sped up shows exactly as before the speed-up (develop): the same title,
// note, card labels and states, also when wallet-api's switch bitcoinSpeedUp is on and its rows carry its fields
// (`currentTxid` its own txid, `replacementKind` null, `speedUp`), and in the same moment («Cancelled» only once
// wallet-api's outbox says so). This file imports only what develop has, so it runs unchanged on develop as the oracle.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { publishLiveVersion } from '../components/home/wallet/passkey-live';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { historyWithPayments, paymentRow } from '../components/home/wallet/passkey-outgoing';
import PasskeyTxDetail, { CANCELLATION_TEXTS, TX_REFRESH_MS } from '../components/home/wallet/passkey-tx-detail';
import { FeatureFlags } from '../config/feature-flags';

const P = 'a'.repeat(64);
const X = 'b'.repeat(64);
const flags = FeatureFlags as { walletBitcoinCancel: boolean };
const initial = flags.walletBitcoinCancel;

type State = 'pending' | 'cancelled' | 'confirmedFirst' | 'failed';

// `speedUp` of the payment as wallet-api's speedUpRefusal answers it (src/bitcoin/bitcoin-speed-up.ts, develop): in a
// block PaymentAlreadyConfirmed, replaced or its cancellation in a block PaymentCancelled, a cancellation on its way
// CancelPending, a refused cancellation leaves the payment open to a speed-up. A replacement is never sped up.
function speedUpOf(paymentStatus: string, cancelStatus: string): { possible: boolean; reason?: string } {
  if (paymentStatus === 'confirmed') return { possible: false, reason: 'PaymentAlreadyConfirmed' };
  if (paymentStatus === 'replaced' || cancelStatus === 'confirmed')
    return { possible: false, reason: 'PaymentCancelled' };
  if (cancelStatus === 'queued' || cancelStatus === 'broadcast') return { possible: false, reason: 'CancelPending' };
  return { possible: true };
}

function rows(state: State, paymentStatus: string, replacementStatus: string, speedUpFields: boolean) {
  const fields = (txid: string, replacement: boolean) =>
    speedUpFields
      ? {
          currentTxid: txid,
          replacementKind: replacement ? 'cancel' : null,
          parentTxid: null,
          speedUp: replacement
            ? { possible: false, reason: 'SpeedUpNotPossible' }
            : speedUpOf(paymentStatus, replacementStatus),
        }
      : {};
  const base = {
    prepareId: 'prep',
    destination: 'bcrt1qdestination',
    createdAt: '2026-12-08T00:00:00.000Z',
    broadcastAt: '2026-12-08T00:00:01.000Z',
    confirmedAt: null,
    blockHeight: null,
    attempts: 1,
    reason: null,
  };
  return [
    {
      ...base,
      txid: P,
      status: paymentStatus,
      amount: 40_000,
      fee: 282,
      replacesTxid: null,
      cancellable: state === 'failed',
      cancellation: { txid: X, state, fee: 392, refund: 99_608, reason: null },
      ...fields(P, false),
    },
    {
      ...base,
      txid: X,
      prepareId: 'prep-x',
      status: replacementStatus,
      amount: 99_608,
      fee: 392,
      createdAt: '2026-12-08T00:05:00.000Z',
      replacesTxid: P,
      cancellable: false,
      cancellation: null,
      ...fields(X, true),
    },
  ];
}

const chain = (txid: string, confirmed: boolean, fee: number) => ({
  txid,
  confirmed,
  height: confirmed ? 120 : null,
  time: confirmed ? 1_765_756_800 : null,
  netAmount: txid === P ? -40_282 : -fee,
  fee,
  direction: txid === P ? 'outgoing' : 'self',
});

beforeEach(() => {
  flags.walletBitcoinCancel = true;
  mockGetConfig.mockReset();
  mockReceiveAccount.mockReset();
  setOpenPasskey({
    token: 'wallet-token',
    credentialId: 'cred',
    keys: { wipe: jest.fn() } as unknown as OpenPasskey['keys'],
    bitcoinNetwork: 'regtest',
  });
});

afterEach(() => {
  flags.walletBitcoinCancel = initial;
  setOpenPasskey(undefined);
});

// [case, cancellation state, payment status, cancellation status, chain view, title, note, first card, second card]
const CASES: [string, State, string, string, ReturnType<typeof chain>[], string, State, string, string][] = [
  [
    'waits',
    'pending',
    'broadcast',
    'broadcast',
    [chain(X, false, 392)],
    'Cancelling…',
    'pending',
    'Cancelling…',
    'Unconfirmed',
  ],
  [
    'waits, the payment in a block (outbox behind)',
    'pending',
    'broadcast',
    'broadcast',
    [chain(P, true, 282)],
    'Sent Bitcoin',
    'confirmedFirst',
    'Confirmed',
    'Could not be sent',
  ],
  [
    'waits, the cancellation in a block (outbox behind)',
    'pending',
    'broadcast',
    'broadcast',
    [chain(X, true, 392)],
    'Cancelling…',
    'pending',
    'Cancelling…',
    'Unconfirmed',
  ],
  [
    'cancelled',
    'cancelled',
    'replaced',
    'confirmed',
    [chain(X, true, 392)],
    'Cancelled',
    'cancelled',
    'Cancelled',
    'Confirmed',
  ],
  [
    'refused',
    'failed',
    'broadcast',
    'rejected',
    [chain(P, false, 282)],
    'Sent Bitcoin',
    'failed',
    'Sent, waiting for confirmation',
    'Refused by the Bitcoin network',
  ],
  [
    'refused, the payment in a block (outbox behind)',
    'failed',
    'broadcast',
    'rejected',
    [chain(P, true, 282)],
    'Sent Bitcoin',
    'failed',
    'Sent, waiting for confirmation',
    'Refused by the Bitcoin network',
  ],
  [
    'confirmed first',
    'confirmedFirst',
    'confirmed',
    'rejected',
    [chain(P, true, 282)],
    'Sent Bitcoin',
    'confirmedFirst',
    'Confirmed',
    'Could not be sent',
  ],
];

// Every network wallet-api offers (`networks` of GET /v1/wallet/config), as develop's mocks give them: the transaction
// page shows nothing of a Bitcoin chain wallet-api does not offer.
const NETWORKS_ALL = {
  Bitcoin: true,
  BitcoinMutinynet: true,
  BitcoinTestnet4: true,
  BitcoinRegtest: true,
  Spark: true,
  Lightning: true,
  Ethereum: true,
  Waystone: true,
};

describe.each([
  ['switch off, rows without its fields', false, false],
  ['switch on, rows with its fields, never sped up', true, true],
])('a cancellation never sped up shows as before the speed-up (%s)', (_name, on, fields) => {
  it.each(CASES)('%s', async (_case, state, paymentStatus, replacementStatus, history, title, note, first, second) => {
    mockGetConfig.mockResolvedValue({
      networks: NETWORKS_ALL,
      families: { bitcoin: true },
      ...(on ? { features: { bitcoinSpeedUp: true } } : {}),
    });
    mockReceiveAccount.mockResolvedValue({
      history,
      historyComplete: true,
      outgoing: rows(state, paymentStatus, replacementStatus, fields),
    });
    render(<PasskeyTxDetail id={P} onBack={jest.fn()} onUnknown={jest.fn()} />);
    for (let i = 0; i < 4; i += 1) await act(async () => undefined);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(title);
    expect(screen.getByText(CANCELLATION_TEXTS[note].split('{{')[0], { exact: false })).toBeInTheDocument();
    const cards = screen.getByTestId('passkey-cancel-txs');
    expect(within(cards).getByTestId('passkey-tx-original')).toHaveTextContent('Original transaction');
    expect(within(cards).getByTestId('passkey-tx-original')).toHaveTextContent(P);
    expect(within(cards).getByTestId('passkey-tx-original-status')).toHaveTextContent(first);
    expect(within(cards).getByTestId('passkey-tx-replacement-status')).toHaveTextContent(second);
    expect(screen.queryByTestId('passkey-speed-up-state')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-txs')).not.toBeInTheDocument();
  });

  // The page of the cancellation itself (opened by its own id): the same pair, its states read from wallet-api's answer
  // (this page does not read the payment's chain row, so a payment in a block while the outbox says the cancellation
  // waits still reads «Cancelling…» there, as on develop).
  it.each(CASES)(
    "%s: the cancellation's own page",
    async (_case, state, paymentStatus, replacementStatus, history, _title, _note, first, second) => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true },
        ...(on ? { features: { bitcoinSpeedUp: true } } : {}),
      });
      mockReceiveAccount.mockResolvedValue({
        history,
        historyComplete: true,
        outgoing: rows(state, paymentStatus, replacementStatus, fields),
      });
      render(<PasskeyTxDetail id={X} onBack={jest.fn()} onUnknown={jest.fn()} />);
      for (let i = 0; i < 4; i += 1) await act(async () => undefined);
      const cards = screen.getByTestId('passkey-cancel-txs');
      const shown =
        _case === 'waits, the payment in a block (outbox behind)' ? ['Cancelling…', 'Unconfirmed'] : [first, second];
      expect(within(cards).getByTestId('passkey-tx-original')).toHaveTextContent('Original transaction');
      expect(within(cards).getByTestId('passkey-tx-original')).toHaveTextContent(P);
      expect(within(cards).getByTestId('passkey-tx-original')).toHaveTextContent('0.00000282 BTC');
      expect(within(cards).getByTestId('passkey-tx-original-status')).toHaveTextContent(shown[0]);
      expect(within(cards).getByTestId('passkey-tx-replacement')).toHaveTextContent(X);
      expect(within(cards).getByTestId('passkey-tx-replacement-status')).toHaveTextContent(shown[1]);
      expect(screen.queryByTestId('passkey-speed-up-state')).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-speed-up-txs')).not.toBeInTheDocument();
    },
  );

  // The cancellation's own page opened by its id while the chain view does not list it: titled by its outbox status,
  // while its card reads the cancellation's state, as on develop (a queued one «Being sent» above the card
  // «Unconfirmed»; one not sent «Could not be sent» above «Refused by the Bitcoin network»).
  it.each([
    ['queued', 'pending', 'queued', 'Being sent', 'Unconfirmed'],
    ['not sent', 'failed', 'failed', 'Could not be sent', 'Refused by the Bitcoin network'],
    ['refused', 'failed', 'rejected', 'Refused by the Bitcoin network', 'Refused by the Bitcoin network'],
  ] as const)(
    "a cancellation %s, not in the chain view: the cancellation's own page",
    async (_case, state, replacementStatus, title, second) => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true },
        ...(on ? { features: { bitcoinSpeedUp: true } } : {}),
      });
      mockReceiveAccount.mockResolvedValue({
        history: [chain(P, false, 282)],
        historyComplete: true,
        outgoing: rows(state, 'broadcast', replacementStatus, fields),
      });
      render(<PasskeyTxDetail id={X} onBack={jest.fn()} onUnknown={jest.fn()} />);
      for (let i = 0; i < 4; i += 1) await act(async () => undefined);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(title);
      const cards = screen.getByTestId('passkey-cancel-txs');
      expect(within(cards).getByTestId('passkey-tx-replacement-status')).toHaveTextContent(second);
    },
  );
});

// The payment in a block by its chain row and by the outbox while the outbox still says its cancellation waits: the page
// reads wallet-api again until the outbox follows, as on develop (`overOf`).
describe.each([
  ['switch off, rows without its fields', false, false],
  ['switch on, rows with its fields, never sped up', true, true],
])('a cancellation the outbox still says waits keeps the page reading (%s)', (_name, on, fields) => {
  it('reads wallet-api again after the refresh interval', async () => {
    jest.useFakeTimers();
    try {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true },
        ...(on ? { features: { bitcoinSpeedUp: true } } : {}),
      });
      mockReceiveAccount.mockResolvedValue({
        history: [chain(P, true, 282)],
        historyComplete: true,
        outgoing: rows('pending', 'confirmed', 'broadcast', fields),
      });
      render(<PasskeyTxDetail id={P} onBack={jest.fn()} onUnknown={jest.fn()} />);
      for (let i = 0; i < 4; i += 1) await act(async () => undefined);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sent Bitcoin');
      const reads = mockReceiveAccount.mock.calls.length;
      await act(async () => {
        jest.advanceTimersByTime(TX_REFRESH_MS);
      });
      for (let i = 0; i < 4; i += 1) await act(async () => undefined);
      expect(mockReceiveAccount.mock.calls.length).toBeGreaterThan(reads);
    } finally {
      jest.useRealTimers();
    }
  });
});

// With wallet-api's switch bitcoinSpeedUp off (absent here) a closed review of Cancel payment reloads wallet-api's
// answer; a live read that starts while that reload is on its way and fails keeps the answer of before the review, and
// the page offers Cancel payment from it again, as on develop (it counts the failed read as read). With the switch on the
// page waits for a read that succeeds (passkey-cancel-payment.test.tsx).
describe('Cancel payment after a closed review and a failed live read, switch off', () => {
  it('offers Cancel payment again from the answer of before the review, as develop does', async () => {
    mockGetConfig.mockResolvedValue({ networks: NETWORKS_ALL, families: { bitcoin: true } });
    const sent = rows('failed', 'broadcast', 'rejected', false)[0];
    mockReceiveAccount.mockResolvedValue({
      history: [chain(P, false, 282)],
      historyComplete: true,
      outgoing: [{ ...sent, cancellation: null, cancellable: true }],
    });
    mockPrepare.mockResolvedValue({
      blockchain: 'BitcoinRegtest',
      prepare: { prepareId: 'cancel-prep', replacesTxid: P, refund: 99_608, fee: 392, originalFee: 282 },
      summary: {
        inputs: [{ txid: 'c'.repeat(64), vout: 1, amount: BigInt(100_000) }],
        outputs: [{ address: `bcrt1q${'r'.repeat(38)}` }],
        fee: BigInt(392),
      },
    });
    const settle = async () => {
      for (let i = 0; i < 4; i += 1) await act(async () => undefined);
    };
    render(<PasskeyTxDetail id={P} onBack={jest.fn()} onUnknown={jest.fn()} />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel payment' }));
    await settle();
    // The reload after the close stays on its way; a live read starts and fails.
    mockReceiveAccount.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: 'Keep payment' }));
    await settle();
    mockReceiveAccount.mockRejectedValueOnce(new Error('offline'));
    await act(async () => publishLiveVersion());
    await settle();
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel payment' })).toBeInTheDocument();
    // The focus of the closed review goes to Cancel payment at the failed read, as on develop.
    expect(screen.getByRole('button', { name: 'Cancel payment' })).toHaveFocus();
  });

  it('keeps the focus on the heading after a failed reload and Try again, as develop does', async () => {
    mockGetConfig.mockResolvedValue({ networks: NETWORKS_ALL, families: { bitcoin: true } });
    const sent = rows('failed', 'broadcast', 'rejected', false)[0];
    mockReceiveAccount.mockResolvedValue({
      history: [chain(P, false, 282)],
      historyComplete: true,
      outgoing: [{ ...sent, cancellation: null, cancellable: true }],
    });
    mockPrepare.mockResolvedValue({
      blockchain: 'BitcoinRegtest',
      prepare: { prepareId: 'cancel-prep', replacesTxid: P, refund: 99_608, fee: 392, originalFee: 282 },
      summary: {
        inputs: [{ txid: 'c'.repeat(64), vout: 1, amount: BigInt(100_000) }],
        outputs: [{ address: `bcrt1q${'r'.repeat(38)}` }],
        fee: BigInt(392),
      },
    });
    const settle = async () => {
      for (let i = 0; i < 4; i += 1) await act(async () => undefined);
    };
    render(<PasskeyTxDetail id={P} onBack={jest.fn()} onUnknown={jest.fn()} />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel payment' }));
    await settle();
    // The reload after the close fails: the error page, its heading focused.
    mockReceiveAccount.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(screen.getByRole('button', { name: 'Keep payment' }));
    await settle();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    // Try again is no closed review: its answer leaves the focus on the heading.
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    expect(screen.getByRole('button', { name: 'Cancel payment' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });
});

// The history with wallet-api's payments merged in, for rows without wallet-api's version fields (its switch
// bitcoinSpeedUp off: no `currentTxid`, `replacementKind` or `speedUp`), exactly as develop merges them. develop's
// historyWithPayments (src/components/home/wallet/passkey-outgoing.tsx:138-161) gives the payment's state to the first
// pending row that names it by its page id or its own txid (`findIndex`, :150-153; the state, :155), leaves every
// further pending row of the same payment as it is (a row of its own), adds a payment no row names as a row of its own
// on top (:156-157) and returns `[...own, ...merged]` (:160). A cancelling replacement (`replacesTxid` without
// `replacementKind`) is no version of the payment. Its sixth argument (the outbox rows) does not exist on develop.
describe('the history with payments merged in, rows without version fields, as develop merges them', () => {
  const t = (key: string) => key;
  const row = (txid: string, status: string, change: Record<string, unknown> = {}) => ({
    txid,
    prepareId: `prep-${txid}`,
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
    replacesTxid: null,
    ...change,
  });
  const payment = row('b', 'broadcast');
  const queued = row('q', 'queued');
  const cancelling = row('r', 'broadcast', { replacesTxid: 'b' });
  const outbox = [payment, queued, cancelling];
  const chainRow = (txid: string, pending: boolean) => ({
    txid,
    type: 'send' as const,
    title: 'Sent Bitcoin',
    date: pending ? '' : '08.12.2026',
    amount: '-0.00005 BTC',
    direction: 'out' as const,
    fiatValue: '',
    pending,
    pendingLabel: 'Unconfirmed',
  });
  // develop's state of the payment `b` on its row (paymentState): pending, wallet-api's status.
  const STATE = { pending: true, pendingLabel: 'Sent, waiting for confirmation', statusLabel: undefined };

  it('on the desk fallback: the first row of the payment gets its state, a second row of its own txid stays', () => {
    const items = [chainRow('b', true), chainRow('b', true), chainRow('r', true), chainRow('old', false)];
    const refs = items.map((item) => ({ id: item.txid, txids: [item.txid] }));
    const byTxid = (outgoing: { txid: string }) => outgoing.txid;
    const merged = historyWithPayments(items, refs, [payment, queued] as never, byTxid as never, t, outbox as never);
    expect(merged).toEqual([
      paymentRow(queued as never, 'q', t),
      { ...items[0], ...STATE },
      items[1],
      items[2],
      items[3],
    ]);
  });

  it('on the business history: the row of its page id gets its state, a further row of its own txid stays', () => {
    // The fourth row is in a block: a row that has ended is never merged.
    const items = ['c-bitcoin-b', 'c-bitcoin-2', 'c-bitcoin-3', 'c-bitcoin-4'].map((id, i) => chainRow(id, i < 3));
    const refs = [
      { id: 'c-bitcoin-b', txids: [] },
      { id: 'c-bitcoin-2', txids: ['b'] },
      { id: 'c-bitcoin-3', txids: ['r'] },
      { id: 'c-bitcoin-4', txids: ['b'] },
    ];
    const pageId = (outgoing: { txid: string }) => `c-bitcoin-${outgoing.txid}`;
    const merged = historyWithPayments(items, refs, [payment, queued] as never, pageId as never, t, outbox as never);
    expect(merged).toEqual([
      paymentRow(queued as never, 'c-bitcoin-q', t),
      { ...items[0], ...STATE },
      items[1],
      items[2],
      items[3],
    ]);
    // The same rows in another order: the first row naming the payment (here by its own txid) gets the state.
    const swapped = historyWithPayments(
      [items[1], items[0], items[2]],
      [refs[1], refs[0], refs[2]],
      [payment] as never,
      pageId as never,
      t,
      outbox as never,
    );
    expect(swapped).toEqual([{ ...items[1], ...STATE }, items[0], items[2]]);
  });
});
