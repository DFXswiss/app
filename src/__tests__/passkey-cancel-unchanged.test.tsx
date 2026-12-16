const mockGetConfig = jest.fn();
const mockReceiveAccount = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useWalletApi: () => ({ getConfig: mockGetConfig }),
}));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    walletSettings: jest.fn(),
    bitcoinSend: () => ({ receiveAccount: mockReceiveAccount, cancel: jest.fn() }),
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
import { act, render, screen, within } from '@testing-library/react';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import PasskeyTxDetail, { CANCELLATION_TEXTS } from '../components/home/wallet/passkey-tx-detail';
import { FeatureFlags } from '../config/feature-flags';

const P = 'a'.repeat(64);
const X = 'b'.repeat(64);
const flags = FeatureFlags as { walletBitcoinCancel: boolean };
const initial = flags.walletBitcoinCancel;

type State = 'pending' | 'cancelled' | 'confirmedFirst' | 'failed';

function rows(state: State, paymentStatus: string, replacementStatus: string, speedUpFields: boolean) {
  const fields = (txid: string, replacement: boolean) =>
    speedUpFields
      ? {
          currentTxid: txid,
          replacementKind: replacement ? 'cancel' : null,
          parentTxid: null,
          speedUp: replacement
            ? { possible: false, reason: 'SpeedUpNotPossible' }
            : { possible: false, reason: 'CancelPending' },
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

describe.each([
  ['switch off, rows without its fields', false, false],
  ['switch on, rows with its fields, never sped up', true, true],
])('a cancellation never sped up shows as before the speed-up (%s)', (_name, on, fields) => {
  it.each(CASES)('%s', async (_case, state, paymentStatus, replacementStatus, history, title, note, first, second) => {
    mockGetConfig.mockResolvedValue({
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
});
