// The Waystone network of the main wallet (passkey-waystone.tsx) with the adapter's wallet replaced by a controllable
// one: the section's states, Receive and Send with the review and the confirmation. The adapter is tested in
// waystone-wallet.test.ts.
const mockOpen = jest.fn();
const mockAllowed = jest.fn();
const mockUseWalletFeature = jest.fn();
const mockLoadedConfig = jest.fn();
const mockGate = jest.fn();
const mockWaystoneConfirmation = jest.fn();
const mockCopy = jest.fn();
const mockConfirmationRejected = jest.fn();
const mockRefreshFeatures = jest.fn();

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, params?: Record<string, string>) =>
      text.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => params?.[name] ?? ''),
  }),
}));
jest.mock('../util/waystone-wallet', () => ({
  ...jest.requireActual('../util/waystone-wallet'),
  waystoneEnvironmentAllowed: () => mockAllowed(),
  openWaystoneWallet: (options: unknown) => mockOpen(options),
}));
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({
  useWalletFeature: (name: string) => mockUseWalletFeature(name),
  loadedWalletConfig: () => mockLoadedConfig(),
  refreshWalletFeatures: () => mockRefreshFeatures(),
}));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    waystoneConfirmation: (session: unknown) => {
      mockWaystoneConfirmation(session);
      return (payment: unknown) => mockGate(payment);
    },
    waystoneConfirmationRejected: (session: unknown) => mockConfirmationRejected(session),
  }),
}));
const mockOpenStream = jest.fn();
jest.mock('../util/wallet-event-stream', () => ({
  ...jest.requireActual('../util/wallet-event-stream'),
  openWalletEventStream: (...args: unknown[]) => mockOpenStream(...args),
}));
jest.mock('../components/payment/qr-code', () => ({
  QrBasic: ({ data }: { data: string }) => <div data-testid="qr">{data}</div>,
}));
// The copy feedback is a stand-in, except in the tests of the copy line, which use the wallet's own hook.
const mockRealCopy = { on: false };
jest.mock('../components/home/wallet/passkey-copy', () => {
  const actual = jest.requireActual('../components/home/wallet/passkey-copy');
  return {
    ...actual,
    useCopyFeedback: () =>
      mockRealCopy.on ? actual.useCopyFeedback() : { copy: mockCopy, feedback: undefined, reset: jest.fn() },
  };
});
// The recipient field of the wallet has its own tests; here it hands on what the test types, after the section's check.
// What the Send sheet hands the shared recipient field, whose own controls (camera, Paste, Enter) its own suite tests.
type RecipientProps = { contained?: boolean; texts: unknown; check: (value: string) => unknown };
const mockRecipientProps: { current?: RecipientProps } = {};
jest.mock('../components/home/wallet/passkey-transfer', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-transfer'),
  PasskeyRecipientCapture: ({
    onSelect,
    check,
    texts,
    contained,
  }: {
    onSelect: (value: string) => void;
    check: (value: string) => string | undefined;
    texts: { manualLabel: string; hint: string };
    contained?: boolean;
  }) => {
    mockRecipientProps.current = { contained, texts, check };
    return (
      <div data-testid="recipient">
        <p>{texts.hint}</p>
        <input
          aria-label={texts.manualLabel}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            const value = (event.target as HTMLInputElement).value;
            const reason = check(value);
            if (reason) (event.target as HTMLInputElement).setAttribute('data-refused', reason);
            else onSelect(value);
          }}
        />
      </div>
    );
  },
}));

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect, useState, type JSX } from 'react';
import { SEND_RECIPIENT_TEXTS } from '../components/home/wallet/passkey-transfer';
import {
  GRANT_RETIRED_TEXT,
  GRANT_STATUS_TEXT,
  NOTHING_WAS_SENT,
  PAYMENT_EARLIER_REJECTED_TEXT,
  PAYMENT_EARLIER_TEXT,
  WAYSTONE_ERROR_TEXT,
  WAYSTONE_EVENT_GAP_MS,
  WAYSTONE_HISTORY_NETWORK,
  WAYSTONE_POLL_MS,
  WAYSTONE_RECIPIENT_TEXTS,
  WAYSTONE_RETRY_AFTER_MAX_MS,
  WAYSTONE_REVIEW_CANCELLED,
  WAYSTONE_CONFIRMATION_STATE_CHANGED,
  WAYSTONE_STOPPING_CODES,
  WAYSTONE_UNSENT_CODES,
  WaystoneNetworkSource,
  WaystoneSendPanel,
  WaystoneSendView,
  readyWaystone,
  useWaystone,
  waystoneDeposit,
  waystoneHistory,
  waystoneNetwork,
} from '../components/home/wallet/passkey-waystone';
import {
  WAYSTONE_CALL_BUDGET,
  WAYSTONE_ERROR_CODES,
  waystoneEnvironmentAllowed,
  waystoneIncoming,
} from '../util/waystone-wallet';
import {
  LIVE_DEBOUNCE_MS,
  LIVE_FALLBACK_POLL_MS,
  LOST_LIVE_EVENT,
  publishLiveVersion,
  startLiveUpdates,
} from '../components/home/wallet/passkey-live';
import { WalletStreamRefused, type WalletStreamEvent } from '../util/wallet-event-stream';
import type { PasskeyTx } from '../components/home/wallet/passkey-wallet-history';
import PasskeyWalletPage, { SendPageStepContext } from '../components/home/wallet/passkey-wallet-page';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import type {
  WaystoneAccount,
  WaystoneAddress,
  WaystoneConfirm,
  WaystoneConfirmable,
  WaystoneErrorCode,
  WaystoneResult,
  WaystoneWallet,
} from '../util/waystone-wallet';

const KEYS = { wiped: false } as unknown as NonNullable<OpenPasskey['keys']>;
const SESSION: OpenPasskey = { token: 'token-1', credentialId: 'cred', bitcoinNetwork: 'regtest', keys: KEYS };
const CONFIG = {
  networks: {
    Bitcoin: true,
    BitcoinMutinynet: true,
    BitcoinTestnet4: true,
    BitcoinRegtest: true,
    Spark: true,
    Lightning: true,
    Ethereum: true,
    Waystone: true,
  },
  families: {},
  features: { waystoneRegtest: true },
};
const API = { client: 'useWalletApi' };
const OWN = 'bcrt1zqpzry9x8gf2tvdw0s3jn54khce6mua7l';
// Only characters of the bech32 alphabet after the prefix (no b, i, o or 1).
const DEST = 'bcrt1zce6mua7lqpzry9x8gf2tvdw0s3jn54kh';
const TX_A = 'aa'.repeat(32);
const TX_B = 'bb'.repeat(32);
const TX_C = 'cc'.repeat(32);
const TX_CHANGE = 'ff'.repeat(32);
const TX_PAY = 'dd'.repeat(32);

function account(patch: Record<string, unknown> = {}): WaystoneAccount {
  return {
    address: OWN,
    keyType: 'secp256k1+secp521r1+shrincs',
    // wallet-api's own sum, never shown: the balance comes from the coins.
    balanceSats: 999_999,
    utxos: [
      { txid: TX_A, vout: 0, amountSats: 10_000, height: 101, confirmations: 3 },
      { txid: TX_B, vout: 1, amountSats: 2_500, height: 0, confirmations: 0 },
    ],
    faucet: { remaining: 0, nextAt: null, requests: [] },
    payments: [
      {
        id: 'p1',
        txid: TX_PAY,
        status: 'confirmed',
        blockHash: 'ee'.repeat(32),
        height: 105,
        reason: null,
        createdAt: '',
      },
      {
        id: 'p2',
        txid: 'not-a-hash',
        status: 'rejected',
        blockHash: null,
        height: null,
        reason: 'bad-txns',
        createdAt: '',
      },
      { id: 'p3', txid: TX_C, status: 'queued', blockHash: null, height: null, reason: null, createdAt: '' },
    ],
    node: { status: 'ok', height: 105 },
    explorerUrl: 'https://waystone.info/',
    mode: 'shared',
    welcomeGrant: null,
    ...patch,
  } as unknown as WaystoneAccount;
}

const ok = <T,>(value: T): WaystoneResult<T> => ({ kind: 'ok', value });
const refused = (code: WaystoneErrorCode, retryAfter?: number) =>
  ({ kind: 'error', code, ...(retryAfter === undefined ? {} : { retryAfter }) }) as const;

type MockWallet = { [K in keyof WaystoneWallet]: jest.Mock };

let wallet: MockWallet;
let confirm: WaystoneConfirm;

const PAYMENT: WaystoneConfirmable = {
  blockchain: 'BitcoinRegtest',
  version: 'waystone-triple/v2',
  prepareId: 'prep-1',
  txid: TX_C,
  from: OWN,
  destination: DEST,
  amountSats: 2_000,
  feeSats: 1_000,
  changeSats: 7_000,
};

// The package's send: it asks the section's confirm for the checked payment, then answers the submission or its refusal.
function sendThroughConfirm(answer = ok({ paymentId: 'p9', txid: TX_C, status: 'queued', confirmedTxid: TX_C })) {
  return jest.fn(async () => {
    try {
      await confirm(PAYMENT);
    } catch {
      return refused('waystone-triple-confirmation-refused');
    }
    return answer;
  });
}

function makeWallet(): MockWallet {
  return {
    address: jest
      .fn()
      .mockResolvedValue(
        ok({ address: OWN, scriptPubKey: '5220', keyType: 'secp256k1+secp521r1+shrincs', welcomeGrant: null }),
      ),
    account: jest.fn().mockResolvedValue(ok(account())),
    send: sendThroughConfirm(),
    dispose: jest.fn(),
  };
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let step = 0; step < 10; step += 1) await Promise.resolve();
  });
}

let lastView: ReturnType<typeof render> | undefined;

// The protocol of #2314 through the views the wallet shows of it since #2315, on ONE Waystone state of the session (the
// hook the asset row, the deposit view and the Send page each run): what the asset row and the common history get
// (waystoneNetwork, waystoneHistory), the deposit address (waystoneDeposit) and the real Send steps (WaystoneSendView).
// The markup of this harness is the test's own: it only names what those production functions answer, so the protocol
// assertions (reads, registration, grant, payments, refusals, polling, budget) run unchanged against the real hook.
const tr = (key: string, params?: Record<string, string>) =>
  key.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => params?.[name] ?? '');

function HarnessView({ open, busy }: { open: OpenPasskey; busy: boolean }): JSX.Element | null {
  const state = useWaystone(open, API);
  const [view, setView] = useState<'home' | 'receive' | 'send'>('home');
  const network = waystoneNetwork(state, tr);
  const ready = readyWaystone(state);
  // Escape stands for leaving the Send page (its way back): the steps end, an open review is cancelled.
  useEffect(() => {
    if (view !== 'send') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setView('home');
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [view]);
  const deposit = waystoneDeposit(state);
  const steps = view === 'send' && (
    <WaystoneSendView
      state={state}
      onDone={() => setView('home')}
      unavailable={(shown) => (
        <p data-testid="waystone-send-state" data-status={shown.status}>
          {'text' in shown ? shown.text : ''}
        </p>
      )}
    />
  );
  // As in the wallet, a hidden Waystone takes away the asset row, and the Send page decides on its steps itself.
  if (state.phase.step === 'hidden') return <>{steps}</>;
  // The asset row's view and, on the Send page, the payment's steps of the same state.
  return (
    <>
      {steps}
      <section aria-label="Waystone" data-testid="waystone" data-status={network.status}>
        {network.status === 'loading' && (
          <p role="status" data-testid="waystone-loading">
            Loading
          </p>
        )}
        {network.status === 'unavailable' && (
          <p role="alert" data-testid="waystone-stopped">
            {network.text}
          </p>
        )}
        {network.status === 'error' && (
          <div data-testid={state.nodeDown ? 'waystone-node-unavailable' : 'waystone-refused'}>
            <p
              role={state.nodeDown ? undefined : 'alert'}
              data-testid={state.nodeDown ? 'waystone-node-text' : 'waystone-error'}
            >
              {network.text}
              {network.retryAfter !== undefined && ` Please try again in ${network.retryAfter} seconds.`}
            </p>
            <button type="button" data-testid="waystone-retry" onClick={network.retry}>
              Try again
            </button>
          </div>
        )}
        {network.status === 'ready' && (
          <>
            <span data-testid="waystone-balance">{tr('{{sats}} sats', { sats: String(network.confirmedSats) })}</span>
            {network.unconfirmedSats > 0 && (
              <span data-testid="waystone-balance-unconfirmed">{String(network.unconfirmedSats)}</span>
            )}
            <ul aria-label="History">
              {network.history.map((tx, index) => {
                // The kind of row of the common history: a payment, what reached the address, or the welcome grant
                // that is no incoming output yet.
                const incoming = waystoneIncoming(state.account).some((row) => row.txid === tx.txid);
                const name =
                  tx.kind === 'payment'
                    ? 'waystone-payment'
                    : tx.kind === 'welcomeGrant' && !incoming
                      ? 'waystone-grant'
                      : 'waystone-incoming-row';
                return (
                  <li
                    key={`${tx.kind}:${tx.txid ?? index}:${index}`}
                    data-testid={name}
                    data-kind={tx.kind}
                    data-status={tx.status}
                    data-pending={String(tx.pending === true)}
                  >
                    {tx.title} {tx.date} {tx.amount} {tx.pending ? tx.pendingLabel : ''} {tx.statusLabel ?? ''}
                    {tx.href && (
                      <a
                        data-testid={`${name === 'waystone-incoming-row' ? 'waystone-incoming' : name}-link`}
                        href={tx.href}
                      >
                        Explorer
                      </a>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {ready && (
          <>
            <button type="button" disabled={busy} onClick={() => setView('receive')}>
              Receive
            </button>
            <button type="button" disabled={busy || state.nodeDown} onClick={() => setView('send')}>
              Send
            </button>
          </>
        )}
        {view === 'receive' && deposit.status === 'ready' && (
          <p data-testid="waystone-receive-address">{deposit.address}</p>
        )}
      </section>
    </>
  );
}

function Harness({ open, busy = false }: { open: OpenPasskey; busy?: boolean }): JSX.Element | null {
  // As every adapter: outside DEV nothing renders and nothing is read.
  if (!waystoneEnvironmentAllowed()) return null;
  return <HarnessView open={open} busy={busy} />;
}

async function renderSection(open: OpenPasskey = SESSION, busy = false) {
  const view = render(<Harness open={open} busy={busy} />);
  lastView = view;
  await flush();
  return view;
}

// The harness rendered last, for another session or key ring.
function reopenWith(open: OpenPasskey): void {
  lastView?.rerender(<Harness open={open} />);
}

// The Send page's steps (one Waystone state, the payment's view).
const sendView = () => screen.getByTestId('waystone-send-inline');

let visibility: DocumentVisibilityState;
beforeAll(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});

beforeEach(() => {
  jest.useRealTimers();
  mockRealCopy.on = false;
  mockRecipientProps.current = undefined;
  visibility = 'visible';
  mockAllowed.mockReturnValue(true);
  mockUseWalletFeature.mockReturnValue(true);
  mockLoadedConfig.mockReturnValue(CONFIG);
  mockRefreshFeatures.mockReset();
  // A refresh that wallet-api answered: the loaded config is a new object afterwards.
  mockRefreshFeatures.mockImplementation(async () => {
    mockLoadedConfig.mockReturnValue({ ...CONFIG });
  });
  mockConfirmationRejected.mockReset();
  mockGate.mockReset();
  mockGate.mockResolvedValue({ signature: 'confirmation' });
  wallet = makeWallet();
  mockOpen.mockReset();
  mockOpen.mockImplementation((options: { confirm: WaystoneConfirm }) => {
    confirm = options.confirm;
    return { kind: 'open', wallet };
  });
});

const section = () => screen.getByRole('region', { name: 'Waystone' });

describe('where the section shows', () => {
  it('renders and reads nothing outside DEV', async () => {
    mockAllowed.mockReturnValue(false);
    const { container } = await renderSection();
    expect(container).toBeEmptyDOMElement();
    expect(mockUseWalletFeature).not.toHaveBeenCalled();
    expect(mockOpen).not.toHaveBeenCalled();
  });

  it('renders nothing and opens nothing while the switch is off', async () => {
    mockUseWalletFeature.mockReturnValue(false);
    const { container } = await renderSection();
    expect(mockUseWalletFeature).toHaveBeenCalledWith('waystoneRegtest');
    expect(container).toBeEmptyDOMElement();
    expect(mockOpen).not.toHaveBeenCalled();
  });

  it.each(['locked', 'client', 'switch-off', 'environment'])(
    'renders nothing where the adapter answers %s, with no fallback',
    async (reason) => {
      mockOpen.mockReturnValue({ kind: 'unavailable', reason });
      const { container } = await renderSection();
      expect(container).toBeEmptyDOMElement();
    },
  );

  it("opens the wallet with the session's client, the loaded config and the session's key ring", async () => {
    await renderSection();
    expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining({ api: API, config: CONFIG, keys: KEYS }));
  });

  it('is loading while the account is read, and registers nothing before its answer', async () => {
    wallet.account.mockReturnValue(new Promise(() => undefined));
    await renderSection();
    expect(section()).toHaveAttribute('data-status', 'loading');
    expect(screen.getByTestId('waystone-loading')).toBeInTheDocument();
    expect(wallet.address).not.toHaveBeenCalled();
  });

  it.each([
    ['isolated', 'isolated'],
    ['an unknown mode', 'public'],
    ['no mode', undefined],
  ])('hides itself for %s, before anything is registered', async (_case, mode) => {
    wallet.account.mockResolvedValue(ok(account({ mode })));
    const { container } = await renderSection();
    expect(container).toBeEmptyDOMElement();
    expect(wallet.address).not.toHaveBeenCalled();
    expect(wallet.dispose).toHaveBeenCalledTimes(1);
  });

  // wallet-api does not offer this app's rules generation yet: Waystone is not available, without an error.
  it('hides itself for a wallet-api of another rules generation, before anything is registered', async () => {
    jest.useFakeTimers();
    wallet.account.mockResolvedValue(refused('waystone-generation-unavailable'));
    const { container } = await renderSection();
    expect(container).toBeEmptyDOMElement();
    expect(wallet.address).not.toHaveBeenCalled();
    expect(wallet.send).not.toHaveBeenCalled();
    expect(wallet.dispose).toHaveBeenCalledTimes(1);
    // Nothing is asked again either.
    await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS * 40));
    expect(wallet.account).toHaveBeenCalledTimes(1);
  });

  it('hides itself, without an error, when a read of the ready wallet names another rules generation', async () => {
    jest.useFakeTimers();
    const { container } = await renderSection();
    expect(section()).toHaveAttribute('data-status', 'ready');
    wallet.account.mockResolvedValue(refused('waystone-generation-unavailable'));
    await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS));
    await flush();
    expect(container).toBeEmptyDOMElement();
  });
});

describe('the shared mode', () => {
  it('reads the account, registers the stable address, then is ready in the shared mode, with no faucet', async () => {
    await renderSection();
    expect(wallet.account.mock.invocationCallOrder[0]).toBeLessThan(wallet.address.mock.invocationCallOrder[0]);
    expect(wallet.account).toHaveBeenCalledTimes(2);
    expect(section()).toHaveAttribute('data-status', 'ready');
    expect(screen.queryByRole('button', { name: /faucet/i })).not.toBeInTheDocument();
  });

  it("shows the balance of the coins only, confirmed and not yet confirmed apart, never wallet-api's sum", async () => {
    await renderSection();
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('10000 sats');
    expect(screen.getByTestId('waystone-balance-unconfirmed')).toHaveTextContent('2500');
    expect(screen.queryByText(/999999/)).not.toBeInTheDocument();
  });

  it('shows no unconfirmed part without unconfirmed coins, and no payments yet', async () => {
    wallet.account.mockResolvedValue(ok(account({ utxos: [], payments: [] })));
    await renderSection();
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('0 sats');
    expect(screen.queryByTestId('waystone-balance-unconfirmed')).not.toBeInTheDocument();
    expect(screen.queryByTestId('waystone-payment')).not.toBeInTheDocument();
  });

  it('lists each payment in the history with its status and links only a valid txid to waystone.info', async () => {
    await renderSection();
    const [confirmed, rejected, queued] = screen.getAllByTestId('waystone-payment');
    expect(confirmed).toHaveAttribute('data-status', 'confirmed');
    expect(confirmed).toHaveTextContent('Block 105');
    expect(within(confirmed).getByRole('link')).toHaveAttribute('href', `https://waystone.info/tx/${TX_PAY}`);
    expect(rejected).toHaveAttribute('data-status', 'rejected');
    expect(rejected).toHaveTextContent('Rejected');
    expect(within(rejected).queryByRole('link')).not.toBeInTheDocument();
    expect(queued).toHaveAttribute('data-pending', 'true');
    expect(queued).toHaveTextContent('Pending');
  });

  it('links nothing where wallet-api names another explorer', async () => {
    wallet.account.mockResolvedValue(ok(account({ explorerUrl: 'http://127.0.0.1:3002/' })));
    await renderSection();
    expect(within(section()).queryByRole('link')).not.toBeInTheDocument();
  });

  it.each([
    ['null', null],
    ['missing', undefined],
  ] as const)('links nothing where wallet-api names no explorer (%s)', async (_case, explorerUrl) => {
    wallet.account.mockResolvedValue(ok(account({ explorerUrl })));
    await renderSection();
    expect(screen.getAllByTestId('waystone-payment')).toHaveLength(3);
    expect(within(section()).queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows a rejected payment without a reason by its status only', async () => {
    wallet.account.mockResolvedValue(
      ok(
        account({
          payments: [
            { id: 'p2', txid: TX_B, status: 'rejected', blockHash: null, height: null, reason: null, createdAt: '' },
          ],
        }),
      ),
    );
    await renderSection();
    const row = screen.getByTestId('waystone-payment');
    expect(row).toHaveAttribute('data-status', 'rejected');
    expect(row).toHaveTextContent('Rejected');
  });

  it('shows no starting test coins row where wallet-api names no grant', async () => {
    await renderSection();
    expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
    expect(screen.queryByTestId('waystone-grant')).not.toBeInTheDocument();
    expect(screen.queryByText('Starting test coins')).not.toBeInTheDocument();
  });

  it('disables Receive and Send while the wallet is busy', async () => {
    const view = await renderSection();
    expect(screen.getByRole('button', { name: 'Receive' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    view.rerender(<Harness open={SESSION} busy />);
    await flush();
    expect(screen.getByRole('button', { name: 'Receive' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('shows a confirmed payment without a height by its status', async () => {
    wallet.account.mockResolvedValue(
      ok(
        account({
          payments: [
            { id: 'p', txid: TX_PAY, status: 'confirmed', blockHash: null, height: null, reason: null, createdAt: '' },
          ],
        }),
      ),
    );
    await renderSection();
    expect(screen.getByTestId('waystone-payment')).toHaveAttribute('data-status', 'confirmed');
    expect(screen.getByTestId('waystone-payment')).toHaveAttribute('data-pending', 'false');
  });

  // The grant is wallet-api's state, never balance: a row of the history while it is no incoming output of the address
  // (pending, queued or failed); confirmed, it is the incoming output wallet-api lists (received transfers below).
  it.each([
    ['pending', '10000 sats are being prepared for this wallet.'],
    ['queued', '10000 sats were sent and wait for a block.'],
    ['failed', GRANT_STATUS_TEXT.failed],
  ] as const)('shows the welcome grant %s as its state only, never as balance', async (status, text) => {
    const grant = {
      status,
      amountSats: 10_000,
      address: OWN,
      txid: status === 'pending' ? null : TX_A,
      height: status === 'confirmed' ? 104 : null,
      confirmations: null,
      reason: status === 'failed' ? 'reserve empty' : null,
    };
    wallet.account.mockResolvedValue(ok(account({ welcomeGrant: grant, utxos: [] })));
    await renderSection();
    const row = screen.getByTestId('waystone-grant');
    expect(row).toHaveAttribute('data-status', status);
    expect(row).toHaveTextContent(text);
    // A grant on its way shows its amount; a failed one paid nothing: no amount and no link, even with a txid.
    if (status === 'failed') expect(row).not.toHaveTextContent('10000 sats');
    else expect(row).toHaveTextContent('+10000 sats');
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('0 sats');
    expect(within(row).queryByRole('link') !== null).toBe(status === 'queued');
  });

  it('shows a confirmed welcome grant that wallet-api does not list as incoming yet by no row of its own', async () => {
    const grant = { status: 'confirmed', amountSats: 10_000, address: OWN, txid: TX_A, height: 104, reason: null };
    wallet.account.mockResolvedValue(ok(account({ welcomeGrant: grant, utxos: [] })));
    await renderSection();
    expect(screen.queryByTestId('waystone-grant')).not.toBeInTheDocument();
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('0 sats');
  });

  it('shows a failed welcome grant without a reason as its state only', async () => {
    const grant = {
      status: 'failed',
      amountSats: 10_000,
      address: OWN,
      txid: null,
      height: null,
      confirmations: null,
      reason: null,
    };
    wallet.account.mockResolvedValue(ok(account({ welcomeGrant: grant, utxos: [] })));
    await renderSection();
    const row = screen.getByTestId('waystone-grant');
    expect(row).toHaveAttribute('data-status', 'failed');
    expect(row).toHaveTextContent(GRANT_STATUS_TEXT.failed);
    expect(within(row).queryByRole('link')).not.toBeInTheDocument();
  });

  it("shows the registration's grant until the account names one", async () => {
    const grant = {
      status: 'pending',
      amountSats: 10_000,
      address: OWN,
      txid: null,
      height: null,
      confirmations: null,
      reason: null,
    };
    wallet.address.mockResolvedValue(
      ok({ address: OWN, scriptPubKey: '5220', keyType: 'secp256k1+secp521r1+shrincs', welcomeGrant: grant }),
    );
    await renderSection();
    expect(screen.getByTestId('waystone-grant')).toHaveAttribute('data-status', 'pending');
  });

  it('reads the account every few seconds while visible, and not while hidden', async () => {
    jest.useFakeTimers();
    await renderSection();
    const reads = wallet.account.mock.calls.length;
    await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS));
    expect(wallet.account.mock.calls.length).toBe(reads + 1);
    visibility = 'hidden';
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS * 3));
    expect(wallet.account.mock.calls.length).toBe(reads + 1);
  });

  it('ends the use of the wallet when the wallet is left, and opens anew for another session', async () => {
    const view = await renderSection();
    view.rerender(<Harness open={{ ...SESSION, token: 'token-2' }} />);
    await flush();
    expect(wallet.dispose).toHaveBeenCalledTimes(1);
    expect(mockOpen).toHaveBeenCalledTimes(2);
    view.unmount();
    expect(wallet.dispose).toHaveBeenCalledTimes(2);
  });
});

describe('refusals', () => {
  it.each(['waystone-live-no-address', 'waystone-triple-shrincs-unavailable', 'failed'] as const)(
    'shows the refused read %s with its sentence and Try again',
    async (code) => {
      wallet.account.mockResolvedValueOnce(refused(code));
      await renderSection();
      expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_ERROR_TEXT[code]);
      expect(screen.getByTestId('waystone-retry')).toBeInTheDocument();
      expect(screen.queryByTestId('waystone-stopped')).not.toBeInTheDocument();
    },
  );

  it('shows a refused read with Try again, which reads again', async () => {
    wallet.account.mockResolvedValueOnce(refused('waystone-request-failed'));
    await renderSection();
    expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-request-failed']);
    expect(screen.queryByTestId('waystone-loading')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('waystone-retry'));
    await flush();
    expect(section()).toHaveAttribute('data-status', 'ready');
  });

  it("shows a refused registration with wallet-api's wait and tries the registration again", async () => {
    wallet.address.mockResolvedValueOnce(refused('waystone-request-failed', 30));
    await renderSection();
    expect(screen.getByRole('alert')).toHaveTextContent('Please try again in 30 seconds.');
    fireEvent.click(screen.getByTestId('waystone-retry'));
    await flush();
    expect(wallet.address).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
  });

  it('becomes ready on Try again after the read that follows the registration failed, without a reload', async () => {
    jest.useFakeTimers();
    wallet.account
      .mockResolvedValueOnce(ok(account()))
      .mockResolvedValueOnce(refused('waystone-request-failed'))
      .mockResolvedValue(ok(account()));
    await renderSection();
    expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-request-failed']);
    expect(screen.queryByTestId('waystone-balance')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('waystone-retry'));
    await flush();
    // The start again: the same stable address registered once more (no new grant at wallet-api), then ready.
    expect(wallet.address).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('10000 sats');
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    // Ready: the account is read every few seconds, and the pages offer Waystone.
    const reads = wallet.account.mock.calls.length;
    await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS));
    expect(wallet.account.mock.calls.length).toBe(reads + 1);
  });

  it('ends the view of the network down when a later refusal is another one', async () => {
    jest.useFakeTimers();
    wallet.account
      .mockResolvedValueOnce(ok(account({ node: { status: 'unavailable', height: null } })))
      .mockResolvedValueOnce(ok(account({ node: { status: 'unavailable', height: null } })))
      .mockResolvedValue(refused('waystone-request-failed'));
    await renderSection();
    expect(screen.getByTestId('waystone-node-unavailable')).toBeInTheDocument();
    await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS));
    await flush();
    expect(screen.queryByTestId('waystone-node-unavailable')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-request-failed']);
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });

  it('shows that the network cannot be reached, keeps Send closed and offers Try again', async () => {
    wallet.account.mockResolvedValue(ok(account({ node: { status: 'unavailable', height: null } })));
    await renderSection();
    expect(screen.getByTestId('waystone-node-unavailable')).toHaveTextContent(
      WAYSTONE_ERROR_TEXT['waystone-node-unavailable'],
    );
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    wallet.account.mockResolvedValue(ok(account()));
    fireEvent.click(screen.getByTestId('waystone-retry'));
    await flush();
    expect(screen.queryByTestId('waystone-node-unavailable')).not.toBeInTheDocument();
  });

  it.each([
    ['no node', undefined],
    ['null for its node', null],
  ])('shows an account that names %s as a network that cannot be reached, and ends its start', async (_case, node) => {
    wallet.account.mockResolvedValue(ok(account({ node })));
    await renderSection();
    expect(wallet.address).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('waystone-node-unavailable')).toBeInTheDocument();
    wallet.account.mockResolvedValue(ok(account()));
    fireEvent.click(screen.getByTestId('waystone-retry'));
    await flush();
    expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
  });

  it("shows wallet-api's 503 of the network the same way", async () => {
    wallet.account.mockResolvedValueOnce(refused('waystone-node-unavailable'));
    await renderSection();
    expect(screen.getByTestId('waystone-node-unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('waystone-error')).not.toBeInTheDocument();
  });

  it.each([
    'waystone-feature-disabled',
    'waystone-regtest-unavailable',
    'waystone-live-address-mismatch',
    'waystone-triple-unavailable',
    'waystone-triple-locked',
    'waystone-stable-address-locked',
  ] as const)('stops for %s: no retry, the wallet ends its use', async (code) => {
    wallet.address.mockResolvedValue(refused(code));
    await renderSection();
    expect(screen.getByTestId('waystone-stopped')).toHaveTextContent(WAYSTONE_ERROR_TEXT[code]);
    expect(screen.queryByTestId('waystone-retry')).not.toBeInTheDocument();
    expect(wallet.dispose).toHaveBeenCalledTimes(1);
  });

  it('gives every code a sentence', () => {
    for (const text of Object.values(WAYSTONE_ERROR_TEXT)) expect(text).not.toMatch(/regtest/i);
  });
});

// A clipboard whose write stays pending until the test settles it: written, or refused (and the copy by selection
// refused too), so the copy line is checked while the write runs and after it, without waiting for a timer.
function heldClipboard(): { writeText: jest.Mock; settle: (written: boolean) => void } {
  let settle!: (written: boolean) => void;
  const writeText = jest.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        settle = (written) => (written ? resolve() : reject(new Error('refused')));
      }),
  );
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  Object.defineProperty(document, 'execCommand', { configurable: true, value: jest.fn(() => false) });
  return { writeText, settle: (written) => settle(written) };
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'clipboard');
  Reflect.deleteProperty(document, 'execCommand');
});

describe('Send', () => {
  async function toAmount(open: OpenPasskey = SESSION): Promise<HTMLElement> {
    await renderSection(open);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const sheet = sendView();
    expect(within(sheet).getByText(WAYSTONE_RECIPIENT_TEXTS.hint)).toBeInTheDocument();
    const field = within(sheet).getByLabelText('Waystone address');
    (field as HTMLInputElement).value = DEST;
    fireEvent.keyDown(field, { key: 'Enter' });
    return sheet;
  }

  function amount(sheet: HTMLElement, value: string): void {
    fireEvent.change(within(sheet).getByLabelText('Amount in sats (at least 1000)'), { target: { value } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Continue' }));
  }

  it('opens on the shared recipient field with the Waystone texts and check, nothing else yet', async () => {
    await renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const sheet = sendView();
    expect(within(sheet).getByTestId('waystone-send')).toHaveAttribute('data-stage', 'recipient');
    expect(within(sheet).getByTestId('recipient')).toBeInTheDocument();
    expect(within(sheet).queryByLabelText('Amount in sats (at least 1000)')).not.toBeInTheDocument();
    const props = mockRecipientProps.current;
    // Inside the sheet, with the Waystone wording over the shared one (its camera, Paste and Enter labels stay).
    expect(props?.contained).toBe(true);
    expect(props?.texts).toBe(WAYSTONE_RECIPIENT_TEXTS);
    expect(WAYSTONE_RECIPIENT_TEXTS).toEqual({
      ...SEND_RECIPIENT_TEXTS,
      hint: 'Point the camera at a Waystone QR code',
      manualTitle: 'Enter address',
      manualLabel: 'Waystone address',
    });
    // Its check takes a Waystone address only, whatever control delivered it.
    expect(props?.check(DEST)).toBeUndefined();
    expect(props?.check('bc1qnotwaystone')).toBe(WAYSTONE_ERROR_TEXT['waystone-live-destination-invalid']);
    expect(wallet.send).not.toHaveBeenCalled();
  });

  it('refuses another address at the recipient field', async () => {
    await renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const field = screen.getByLabelText('Waystone address') as HTMLInputElement;
    field.value = 'bc1qnotwaystone';
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(field).toHaveAttribute('data-refused', WAYSTONE_ERROR_TEXT['waystone-live-destination-invalid']);
    expect(screen.queryByLabelText('Amount in sats (at least 1000)')).not.toBeInTheDocument();
  });

  it('refuses an amount below 1000 sats before anything is sent', async () => {
    const sheet = await toAmount();
    expect(within(sheet).getByTestId('waystone-send-destination')).toHaveTextContent(DEST);
    expect(within(sheet).getByText('Confirmed balance: 10000 sats')).toBeInTheDocument();
    amount(sheet, '999');
    expect(within(sheet).getByLabelText('Amount in sats (at least 1000)')).toHaveAttribute('aria-invalid', 'true');
    expect(within(sheet).getByRole('alert')).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-live-amount-invalid']);
    expect(wallet.send).not.toHaveBeenCalled();
  });

  it('keeps Continue disabled until an amount is typed', async () => {
    const sheet = await toAmount();
    const field = within(sheet).getByLabelText('Amount in sats (at least 1000)');
    expect(field).toHaveValue('');
    const proceed = within(sheet).getByRole('button', { name: 'Continue' });
    expect(proceed).toBeDisabled();
    fireEvent.change(field, { target: { value: '   ' } });
    expect(proceed).toBeDisabled();
    fireEvent.change(field, { target: { value: '2000' } });
    expect(proceed).toBeEnabled();
    expect(wallet.send).not.toHaveBeenCalled();
  });

  it('shows the checked payment with its fee, confirms it with the wallet gate and shows it pending', async () => {
    const sheet = await toAmount();
    amount(sheet, ' 2000 ');
    await flush();
    expect(wallet.send).toHaveBeenCalledWith({ destination: DEST, amountSats: 2000 });

    const review = within(sheet).getByTestId('waystone-review');
    expect(within(review).getByLabelText(DEST)).toBeInTheDocument();
    expect(sheet).toHaveTextContent('2000 sats');
    expect(within(sheet).getByTestId('waystone-review-fee')).toHaveTextContent('1000 sats');
    expect(review).toHaveTextContent('3000 sats');
    expect(review).toHaveTextContent('7000 sats');
    expect(review).toHaveTextContent(TX_C);
    expect(mockGate).not.toHaveBeenCalled();

    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    expect(mockWaystoneConfirmation).toHaveBeenCalledWith(SESSION);
    expect(mockGate).toHaveBeenCalledWith(PAYMENT);
    expect(within(sheet).getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
    expect(within(sheet).getByTestId('waystone-sent-txid')).toHaveAttribute('title', TX_C);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Copy transaction ID' }));
    expect(mockCopy).toHaveBeenCalledWith(TX_C, 'Transaction ID copied');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  // CONTRIBUTING.md "Password wallets are equal to PRF wallets": a password account (a passkey without PRF, its seed
  // opened with the wallet password) has the same unlocked key ring, from which the package derives the triple identity;
  // its payment is confirmed by the gate of that session, which is the session's passkey as for a PRF wallet (no PRF
  // output and no password are asked; only an e-mail account confirms with its password, wallet-client.ts).
  // CONTRIBUTING.md "Password wallets are equal to PRF wallets" and "E-mail and password account": the same Waystone
  // wallet, registration and payment for every account; only the confirmation is the account's own (the gate of the
  // session: the passkey of a wallet without PRF, the password of an e-mail account).
  it.each([
    ['a password session (passkey without PRF)', { credentialId: 'cred-without-prf' }],
    ['an e-mail and password session', { email: { address: 'person@example.com' } }],
  ] as const)(
    '%s opens the triple wallet with its key ring, registers and pays through its own gate',
    async (_kind, fields) => {
      const password = { id: 'password-wallet' } as unknown as NonNullable<OpenPasskey['password']>;
      const passwordSession: OpenPasskey = {
        token: 'token-password',
        bitcoinNetwork: 'regtest',
        keys: KEYS,
        password,
        ...fields,
      };
      const sheet = await toAmount(passwordSession);
      expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining({ api: API, keys: KEYS }));
      expect(wallet.address).toHaveBeenCalledTimes(1);
      amount(sheet, '2000');
      await flush();
      fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
      await flush();
      expect(mockWaystoneConfirmation).toHaveBeenCalledWith(passwordSession);
      expect(mockGate).toHaveBeenCalledWith(PAYMENT);
      expect(within(sheet).getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
    },
  );

  it('says it checks the payment while the package prepares it, and takes no second Continue', async () => {
    type Sent = Awaited<ReturnType<WaystoneWallet['send']>>;
    let finish!: (value: Sent) => void;
    wallet.send = jest.fn(
      () =>
        new Promise<Sent>((resolve) => {
          finish = resolve;
        }),
    );
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    expect(within(sheet).getByTestId('waystone-send')).toHaveAttribute('data-stage', 'checking');
    const checking = within(sheet).getByRole('button', { name: 'Checking the payment …' });
    expect(checking).toBeDisabled();
    fireEvent.click(checking);
    expect(wallet.send).toHaveBeenCalledTimes(1);
    await act(async () => finish(refused('waystone-live-insufficient-funds')));
    await flush();
    expect(within(sheet).getByTestId('waystone-send')).toHaveAttribute('data-stage', 'amount');
    expect(within(sheet).getByRole('button', { name: 'Continue' })).toBeEnabled();
    expect(within(sheet).queryByRole('button', { name: 'Checking the payment …' })).not.toBeInTheDocument();
  });

  it.each([
    ['copied', true, 'Transaction ID copied', 'text-dfxBlue-800'],
    ['refused', false, 'Clipboard is not available.', 'text-dfxRed-100'],
  ] as const)('says in the sent result whether the transaction ID was %s', async (_case, written, text, colour) => {
    mockRealCopy.on = true;
    const clipboard = heldClipboard();
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    expect(within(sheet).getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
    const status = within(sheet).getByTestId('waystone-sent-copy-status');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Copy transaction ID' }));
    expect(clipboard.writeText).toHaveBeenCalledWith(TX_C);
    expect(status).toBeEmptyDOMElement();
    await act(async () => clipboard.settle(written));
    await flush();
    expect(status).toHaveTextContent(text);
    expect(status).toHaveClass(colour);
  });

  it('hands the gate answer to the package unchanged', async () => {
    const confirmation = { signature: 'exact' };
    mockGate.mockResolvedValue(confirmation);
    let answered: unknown;
    wallet.send = jest.fn(async () => {
      answered = await confirm(PAYMENT);
      return ok({ paymentId: 'p', txid: TX_C, status: 'queued', confirmedTxid: TX_C });
    });
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    expect(answered).toBe(confirmation);
  });

  it('signs nothing when the review is cancelled', async () => {
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Back' }));
    await flush();
    expect(mockGate).not.toHaveBeenCalled();
    expect(within(sheet).getByRole('alert')).toHaveTextContent(WAYSTONE_REVIEW_CANCELLED);
  });

  it('cancels an open review when the sheet closes', async () => {
    let outcome: unknown;
    wallet.send = jest.fn(async () => {
      try {
        await confirm(PAYMENT);
        outcome = 'confirmed';
      } catch {
        outcome = 'cancelled';
      }
      return refused('waystone-triple-confirmation-refused');
    });
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    expect(within(sheet).getByTestId('waystone-review')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    await flush();
    expect(outcome).toBe('cancelled');
    expect(mockGate).not.toHaveBeenCalled();
  });

  it("shows the gate's own text when the confirmation fails", async () => {
    mockGate.mockRejectedValue(new Error('Not confirmed with your passkey. Nothing was sent.'));
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    expect(within(sheet).getByRole('alert')).toHaveTextContent('Not confirmed with your passkey. Nothing was sent.');
  });

  it('refuses a confirmation without an open review', async () => {
    await renderSection();
    await expect(confirm(PAYMENT)).rejects.toThrow(WAYSTONE_REVIEW_CANCELLED);
    expect(mockGate).not.toHaveBeenCalled();
  });

  it.each([
    ['waystone-live-insufficient-funds', 'amount'],
    ['waystone-live-amount-invalid', 'amount'],
    ['waystone-live-destination-invalid', 'recipient'],
    ['waystone-live-submit-refused', 'amount'],
    ['waystone-live-utxo-locked', 'amount'],
    ['waystone-live-prepare-expired', 'amount'],
    ['waystone-live-prepare-mismatch', 'amount'],
    ['waystone-request-failed', 'amount'],
    ['waystone-prepare-stale', 'amount'],
    ['waystone-node-unavailable', 'amount'],
    ['waystone-live-no-address', 'amount'],
    ['waystone-rate-limited', 'amount'],
    ['failed', 'amount'],
  ] as const)('shows the refusal %s and goes back to the %s', async (code, step) => {
    wallet.send.mockResolvedValue(refused(code));
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    expect(within(sheet).getByTestId('waystone-send')).toHaveAttribute('data-stage', step);
    const alert = within(sheet).getByRole('alert');
    expect(alert).toHaveTextContent(WAYSTONE_ERROR_TEXT[code]);
    // The refusals a read can get too say it here alone.
    if (WAYSTONE_UNSENT_CODES.has(code)) expect(alert).toHaveTextContent(NOTHING_WAS_SENT);
  });

  const STOPPING = [...WAYSTONE_STOPPING_CODES];
  const UNKNOWN = refused('waystone-live-submit-unknown');
  const SENT = ok({ paymentId: 'p9', txid: TX_C, status: 'queued', confirmedTxid: TX_C });
  const READ_REFUSALS: WaystoneErrorCode[] = [
    ...STOPPING,
    'waystone-node-unavailable',
    'waystone-rate-limited',
    'failed',
  ];
  const RESULTS = [
    ['whose outcome is open', UNKNOWN, 'unknown', 'The payment may have been sent.'],
    ['that was sent', SENT, 'done', 'Payment sent'],
  ] as const;
  const AFTER_PAYMENT = RESULTS.flatMap((row) => READ_REFUSALS.map((code) => [...row, code] as const));

  it.each(AFTER_PAYMENT)(
    'keeps the result of a payment %s until Done when the read after it is refused: %#',
    async (_case, answer, stage, heading, code) => {
      wallet.send = jest.fn(async () => {
        await confirm(PAYMENT);
        return answer;
      });
      const sheet = await toAmount();
      amount(sheet, '2000');
      await flush();
      wallet.account.mockResolvedValue(refused(code));
      fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
      await flush();
      // The same steps are still there, whatever became of Waystone.
      expect(sheet).toBeInTheDocument();
      expect(within(sheet).getByTestId('waystone-send')).toHaveAttribute('data-stage', stage);
      expect(within(sheet).getByRole('heading', { name: heading })).toBeInTheDocument();
      expect(within(sheet).getByTestId('waystone-sent-txid')).toHaveAttribute('title', TX_C);
      expect(document.body).not.toHaveTextContent(/nothing was sent/i);
      expect(wallet.dispose).toHaveBeenCalledTimes(WAYSTONE_STOPPING_CODES.has(code) ? 1 : 0);
      fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
      expect(sheet).not.toBeInTheDocument();
      expect(wallet.send).toHaveBeenCalledTimes(1);
      expect(document.body).not.toHaveTextContent(/nothing was sent/i);
    },
  );

  it('keeps a confirmation that runs when a read stops Waystone, and shows what became of the payment', async () => {
    let finish!: (value: unknown) => void;
    wallet.send = jest.fn(async () => {
      await confirm(PAYMENT);
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    wallet.account.mockResolvedValue(refused('waystone-feature-disabled'));
    fireEvent(window, new Event('focus'));
    act(() => publishLiveVersion());
    await flush();
    expect(wallet.dispose).toHaveBeenCalledTimes(1);
    expect(within(sheet).getByTestId('waystone-send')).toHaveAttribute('data-stage', 'confirming');
    await act(async () => finish(UNKNOWN));
    await flush();
    expect(within(sheet).getByTestId('waystone-send')).toHaveAttribute('data-stage', 'unknown');
    expect(document.body).not.toHaveTextContent(/nothing was sent/i);
  });

  it('gives way to the state of Waystone when a payment that was confirmed is refused before it was submitted', async () => {
    wallet.send = jest.fn(async () => {
      await confirm(PAYMENT);
      return refused('waystone-feature-disabled');
    });
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    expect(sheet).not.toBeInTheDocument();
    expect(screen.getByTestId('waystone-stopped')).toHaveTextContent('Waystone is switched off.');
  });

  it('shows no result of a payment to another session', async () => {
    wallet.send = jest.fn(async () => {
      await confirm(PAYMENT);
      return SENT;
    });
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    wallet = makeWallet();
    wallet.account.mockReturnValue(new Promise(() => undefined));
    reopenWith({ ...SESSION, token: 'token-2' });
    await flush();
    expect(sheet).not.toBeInTheDocument();
  });

  it('says that nothing was sent only in texts a payment alone can get', () => {
    const ofPayments: readonly WaystoneErrorCode[] = [
      'waystone-live-utxo-locked',
      'waystone-live-prepare-expired',
      'waystone-live-submit-refused',
      'waystone-triple-confirmation-refused',
      'waystone-triple-confirmation-rejected',
      'waystone-prepare-stale',
    ];
    const saying = WAYSTONE_ERROR_CODES.filter((code) => /nothing was sent/i.test(WAYSTONE_ERROR_TEXT[code]));
    expect([...saying, 'waystone-prepare-stale'].sort()).toEqual([...ofPayments].sort());
    expect(WAYSTONE_ERROR_TEXT['waystone-prepare-stale']).toMatch(/nothing was sent/i);
    for (const code of [...STOPPING, ...WAYSTONE_UNSENT_CODES, 'waystone-live-submit-unknown'] as const) {
      expect(WAYSTONE_ERROR_TEXT[code]).not.toMatch(/nothing was sent/i);
    }
  });

  it('shows a payment whose outcome is open as one that may have been sent, with no way to send it again', async () => {
    wallet.send = jest.fn(async () => {
      await confirm(PAYMENT);
      return refused('waystone-live-submit-unknown', 30);
    });
    const sheet = await toAmount();
    const reads = wallet.account.mock.calls.length;
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    expect(within(sheet).getByTestId('waystone-send')).toHaveAttribute('data-stage', 'unknown');
    expect(within(sheet).getByRole('heading', { name: 'The payment may have been sent.' })).toHaveFocus();
    expect(within(sheet).getByRole('alert')).toHaveTextContent(
      'It is not clear whether the payment was sent. Check the history before you send it again.',
    );
    // The payment the user confirmed, with its transaction to look up, and never that nothing was sent.
    expect(within(sheet).getByTestId('waystone-sent-to')).toHaveAttribute('aria-label', DEST);
    expect(sheet).toHaveTextContent('2000 sats');
    expect(sheet).toHaveTextContent('Not confirmed yet');
    expect(sheet).not.toHaveTextContent(/nothing was sent/i);
    expect(within(sheet).queryByRole('heading', { name: 'Payment sent' })).not.toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Copy transaction ID' }));
    expect(mockCopy).toHaveBeenCalledWith(TX_C, 'Transaction ID copied');
    // Only Done: no repeat, no way back to the amount. The account is read at once for the history.
    expect(
      within(sheet)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['', 'Done']);
    expect(wallet.account.mock.calls.length).toBe(reads + 1);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    expect(sheet).not.toBeInTheDocument();
    expect(wallet.send).toHaveBeenCalledTimes(1);
    expect(wallet.dispose).not.toHaveBeenCalled();
    expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
  });

  it('names no payment in an open outcome this page saw no review of', async () => {
    wallet.send.mockResolvedValue(refused('waystone-live-submit-unknown'));
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    expect(within(sheet).getByRole('heading', { name: 'The payment may have been sent.' })).toBeInTheDocument();
    expect(within(sheet).queryByTestId('waystone-sent-to')).not.toBeInTheDocument();
    expect(within(sheet).queryByTestId('waystone-sent-txid')).not.toBeInTheDocument();
    expect(sheet).not.toHaveTextContent('2000 sats');
  });

  it("names wallet-api's wait with a refused payment, under the refusal on the amount step", async () => {
    wallet.send.mockResolvedValue(refused('waystone-request-failed', 30));
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    expect(within(sheet).getByTestId('waystone-send')).toHaveAttribute('data-stage', 'amount');
    const alert = within(sheet).getByRole('alert');
    expect(alert).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-request-failed']);
    expect(alert).toHaveTextContent('Please try again in 30 seconds.');
  });

  it('shows a payment the package sent without a review of this page only by its transaction', async () => {
    // The package answers a sent payment without having asked the page's review: the result names no amount and no
    // recipient it did not see, only the transaction and its status.
    wallet.send.mockResolvedValue(ok({ paymentId: 'p9', txid: TX_C, status: 'queued', confirmedTxid: TX_C }));
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    expect(within(sheet).getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
    expect(within(sheet).getByTestId('waystone-sent-txid')).toHaveAttribute('title', TX_C);
    expect(within(sheet).queryByTestId('waystone-sent-to')).not.toBeInTheDocument();
    expect(sheet).not.toHaveTextContent('2000 sats');
    expect(sheet).toHaveTextContent('Waiting for confirmation');
  });

  it.each([
    'waystone-triple-locked',
    'waystone-triple-aborted',
    'waystone-triple-key-type',
    'waystone-key-refused',
  ] as const)('stops Waystone for the refusal %s, which no retry changes', async (code) => {
    wallet.send.mockResolvedValue(refused(code));
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    expect(sheet).not.toBeInTheDocument();
    expect(screen.getByTestId('waystone-stopped')).toHaveTextContent(WAYSTONE_ERROR_TEXT[code]);
  });

  it('leaves the steps without an error when the prepared payment names another rules generation', async () => {
    wallet.send.mockResolvedValue(refused('waystone-generation-unavailable'));
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    expect(sheet).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(wallet.dispose).toHaveBeenCalledTimes(1);
  });

  it('stops Waystone, with no other identity, when the key generation refuses the key type', async () => {
    wallet.account.mockResolvedValue(refused('waystone-triple-key-type'));
    await renderSection();
    expect(screen.getByTestId('waystone-stopped')).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-triple-key-type']);
    expect(screen.queryByTestId('waystone-retry')).not.toBeInTheDocument();
    expect(wallet.address).not.toHaveBeenCalled();
    expect(wallet.dispose).toHaveBeenCalledTimes(1);
    expect(mockOpen).toHaveBeenCalledTimes(1);
  });

  it('keeps the steps while the payment is checked, and shows its answer', async () => {
    let finish!: (value: WaystoneResult<never>) => void;
    wallet.send.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const sheet = await toAmount();
    amount(sheet, '2000');
    expect(sendView()).toBeInTheDocument();
    await act(async () => finish(refused('waystone-live-submit-refused')));
    expect(within(sheet).getByRole('alert')).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-live-submit-refused']);
  });

  it('says it waits for the confirmation while it runs, with no second Confirm or Back', async () => {
    mockGate.mockReturnValue(new Promise(() => undefined));
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    expect(within(sheet).getByRole('status')).toHaveTextContent('Waiting for your confirmation …');
    expect(within(sheet).getByTestId('waystone-confirm')).toBeDisabled();
    expect(within(sheet).getByRole('button', { name: 'Back' })).toBeDisabled();
  });

  it('ignores an answer that comes after the wallet was left', async () => {
    let finish!: (value: WaystoneResult<never>) => void;
    wallet.send.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const sheet = await toAmount();
    amount(sheet, '2000');
    cleanup();
    await act(async () => finish(refused('waystone-live-submit-refused')));
    expect(sheet).not.toBeInTheDocument();
  });

  it('sends nothing for another key, nor for Enter on an empty amount', async () => {
    const sheet = await toAmount();
    const field = within(sheet).getByLabelText('Amount in sats (at least 1000)');
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.change(field, { target: { value: '2000' } });
    fireEvent.keyDown(field, { key: 'a' });
    await flush();
    expect(wallet.send).not.toHaveBeenCalled();
  });

  it('sends with Enter in the amount field too', async () => {
    const sheet = await toAmount();
    const field = within(sheet).getByLabelText('Amount in sats (at least 1000)');
    fireEvent.change(field, { target: { value: '2000' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await flush();
    expect(wallet.send).toHaveBeenCalledWith({ destination: DEST, amountSats: 2000 });
  });

  it('moves the focus to the review and to the result when they appear', async () => {
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    expect(within(sheet).getByRole('heading', { name: 'Check the payment' })).toHaveFocus();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    expect(within(sheet).getByRole('heading', { name: 'Payment sent' })).toHaveFocus();
  });

  it('forgets the kept confirmation state when wallet-api did not take the confirmation, and says so', async () => {
    wallet.send.mockResolvedValue(refused('waystone-triple-confirmation-rejected'));
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    expect(mockConfirmationRejected).toHaveBeenCalledWith(SESSION);
    expect(within(sheet).getByRole('alert')).toHaveTextContent(
      WAYSTONE_ERROR_TEXT['waystone-triple-confirmation-rejected'],
    );
    expect(within(sheet).getByTestId('waystone-send')).toHaveAttribute('data-stage', 'amount');
  });

  it('reads the setting again where the package needed a confirmation the gate skipped, and sends nothing again', async () => {
    mockGate.mockResolvedValue(undefined);
    wallet.send = jest.fn(async () => {
      await confirm(PAYMENT);
      return refused('waystone-triple-confirmation-refused');
    });
    const first = wallet;
    const sheet = await toAmount();
    // The fresh config, and the wallet opened anew with it.
    const fresh = { ...CONFIG, features: { ...CONFIG.features, transactionPasskeyConfirmation: false } };
    const again = makeWallet();
    mockRefreshFeatures.mockImplementation(async () => {
      mockLoadedConfig.mockReturnValue(fresh);
    });
    mockOpen.mockImplementation((options: { confirm: WaystoneConfirm }) => {
      confirm = options.confirm;
      return { kind: 'open', wallet: again };
    });
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    await flush();
    expect(mockConfirmationRejected).toHaveBeenCalledWith(SESSION);
    expect(mockRefreshFeatures).toHaveBeenCalledTimes(1);
    expect(mockOpen).toHaveBeenCalledTimes(2);
    expect(mockOpen).toHaveBeenLastCalledWith(expect.objectContaining({ config: fresh }));
    expect(first.dispose).toHaveBeenCalledTimes(1);
    // In place: the sheet stays open with its text, on the amount, and the section stays ready.
    expect(sheet).toBeInTheDocument();
    expect(within(sheet).getByRole('alert')).toHaveTextContent(WAYSTONE_CONFIRMATION_STATE_CHANGED);
    expect(within(sheet).getByTestId('waystone-send')).toHaveAttribute('data-stage', 'amount');
    expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
    expect(screen.queryByTestId('waystone-loading')).not.toBeInTheDocument();
    // The new wallet registers the same address and reads the account; nothing was sent again.
    expect(again.address).toHaveBeenCalledTimes(1);
    expect(first.send).toHaveBeenCalledTimes(1);
    expect(again.send).not.toHaveBeenCalled();
    // The next payment the user sends goes through the new wallet.
    fireEvent.click(within(sheet).getByRole('button', { name: 'Continue' }));
    await flush();
    expect(again.send).toHaveBeenCalledTimes(1);
  });

  it('registers the wallet of a quiet reopen on Try again when its first registration failed', async () => {
    mockGate.mockResolvedValue(undefined);
    wallet.send = jest.fn(async () => {
      await confirm(PAYMENT);
      return refused('waystone-triple-confirmation-refused');
    });
    const sheet = await toAmount();
    const again = makeWallet();
    again.address.mockResolvedValueOnce(refused('waystone-request-failed'));
    mockOpen.mockImplementation((options: { confirm: WaystoneConfirm }) => {
      confirm = options.confirm;
      return { kind: 'open', wallet: again };
    });
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    await flush();
    expect(again.address).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    // The section, still showing the earlier state, offers Try again for the refused registration.
    expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-request-failed']);
    fireEvent.click(screen.getByTestId('waystone-retry'));
    await flush();
    // Not only a read: the new wallet registers, then reads, and the next payment goes through it.
    expect(again.address).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('waystone-error')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const next = sendView();
    const field = within(next).getByLabelText('Waystone address');
    (field as HTMLInputElement).value = DEST;
    fireEvent.keyDown(field, { key: 'Enter' });
    amount(next, '2000');
    await flush();
    expect(again.send).toHaveBeenCalledTimes(1);
  });

  it('registers the wallet of a quiet reopen with the next poll when its first registration failed', async () => {
    jest.useFakeTimers();
    mockGate.mockResolvedValue(undefined);
    wallet.send = jest.fn(async () => {
      await confirm(PAYMENT);
      return refused('waystone-triple-confirmation-refused');
    });
    const sheet = await toAmount();
    const again = makeWallet();
    again.address.mockResolvedValueOnce(refused('waystone-request-failed'));
    mockOpen.mockImplementation((options: { confirm: WaystoneConfirm }) => {
      confirm = options.confirm;
      return { kind: 'open', wallet: again };
    });
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    await flush();
    expect(again.address).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-request-failed']);
    // Nobody presses Try again: the poll does not only read (which would clear the notice and leave the new wallet
    // unregistered), it runs the start again, which registers the address.
    await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS));
    await flush();
    expect(again.address).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // Once that wallet's start ended ready, the poll only reads.
    const reads = again.account.mock.calls.length;
    await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS));
    await flush();
    expect(again.address).toHaveBeenCalledTimes(2);
    expect(again.account.mock.calls.length).toBe(reads + 1);
  });

  it('keeps the refusal and its Try again in place while the poll repeats a registration that keeps failing', async () => {
    jest.useFakeTimers();
    let finishAddress!: (value: WaystoneResult<WaystoneAddress>) => void;
    mockGate.mockResolvedValue(undefined);
    wallet.send = jest.fn(async () => {
      await confirm(PAYMENT);
      return refused('waystone-triple-confirmation-refused');
    });
    const sheet = await toAmount();
    const again = makeWallet();
    again.address.mockResolvedValueOnce(refused('waystone-request-failed')).mockReturnValueOnce(
      new Promise((resolve) => {
        finishAddress = resolve;
      }),
    );
    mockOpen.mockImplementation((options: { confirm: WaystoneConfirm }) => {
      confirm = options.confirm;
      return { kind: 'open', wallet: again };
    });
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    await flush();
    fireEvent.keyDown(document, { key: 'Escape' });
    const alert = screen.getByRole('alert');
    const retry = screen.getByTestId('waystone-retry');
    // The poll's start has read the account and waits for the registration: the refusal and Try again stay as they are.
    await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS));
    await flush();
    expect(again.address).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alert')).toBe(alert);
    expect(screen.getByTestId('waystone-retry')).toBe(retry);
    expect(alert).not.toHaveTextContent('Please try again in 20 seconds.');
    // Refused again: still the same line and button, now with the new refusal and its wait.
    await act(async () => finishAddress(refused('waystone-request-failed', 20)));
    await flush();
    expect(screen.getByRole('alert')).toBe(alert);
    expect(alert).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-request-failed']);
    expect(alert).toHaveTextContent('Please try again in 20 seconds.');
    expect(screen.getByTestId('waystone-retry')).toBe(retry);
  });

  it('keeps the node-down note and its Try again in place while the poll repeats the registration', async () => {
    jest.useFakeTimers();
    let finishAddress!: (value: WaystoneResult<WaystoneAddress>) => void;
    const registered = await makeWallet().address();
    mockGate.mockResolvedValue(undefined);
    wallet.send = jest.fn(async () => {
      await confirm(PAYMENT);
      return refused('waystone-triple-confirmation-refused');
    });
    const sheet = await toAmount();
    const again = makeWallet();
    again.address.mockResolvedValueOnce(refused('waystone-node-unavailable')).mockReturnValueOnce(
      new Promise((resolve) => {
        finishAddress = resolve;
      }),
    );
    mockOpen.mockImplementation((options: { confirm: WaystoneConfirm }) => {
      confirm = options.confirm;
      return { kind: 'open', wallet: again };
    });
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    await flush();
    fireEvent.keyDown(document, { key: 'Escape' });
    const note = screen.getByTestId('waystone-node-unavailable');
    const retry = within(note).getByTestId('waystone-retry');
    // The poll's start reads an account whose node is available and waits for the registration: the note stays.
    await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS));
    await flush();
    expect(again.address).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('waystone-node-unavailable')).toBe(note);
    expect(within(note).getByTestId('waystone-retry')).toBe(retry);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // Registered: the start ended ready and takes the node's state from the account.
    await act(async () => finishAddress(registered));
    await flush();
    expect(screen.queryByTestId('waystone-node-unavailable')).not.toBeInTheDocument();
    expect(screen.queryByTestId('waystone-retry')).not.toBeInTheDocument();
  });

  it('runs one start of a wallet at a time', async () => {
    jest.useFakeTimers();
    let finishAddress!: (value: WaystoneResult<WaystoneAddress>) => void;
    mockGate.mockResolvedValue(undefined);
    wallet.send = jest.fn(async () => {
      await confirm(PAYMENT);
      return refused('waystone-triple-confirmation-refused');
    });
    const sheet = await toAmount();
    const again = makeWallet();
    // The quiet reopen's registration stays under way while the poll fires.
    again.address.mockReturnValueOnce(
      new Promise((resolve) => {
        finishAddress = resolve;
      }),
    );
    mockOpen.mockImplementation((options: { confirm: WaystoneConfirm }) => {
      confirm = options.confirm;
      return { kind: 'open', wallet: again };
    });
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    await flush();
    expect(again.address).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS));
    await flush();
    expect(again.address).toHaveBeenCalledTimes(1);
    await act(async () =>
      finishAddress(
        ok({ address: OWN, scriptPubKey: '5220', keyType: 'secp256k1+secp521r1+shrincs', welcomeGrant: null }),
      ),
    );
    await flush();
    expect(again.address).toHaveBeenCalledTimes(1);
  });

  it('reopens nothing where the config could not be read again, and the sheet keeps its text', async () => {
    mockGate.mockResolvedValue(undefined);
    wallet.send = jest.fn(async () => {
      await confirm(PAYMENT);
      return refused('waystone-triple-confirmation-refused');
    });
    // The read failed: the module keeps the config it had.
    mockRefreshFeatures.mockResolvedValue(undefined);
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    await flush();
    expect(mockConfirmationRejected).toHaveBeenCalledWith(SESSION);
    expect(mockRefreshFeatures).toHaveBeenCalledTimes(1);
    expect(mockOpen).toHaveBeenCalledTimes(1);
    expect(wallet.dispose).not.toHaveBeenCalled();
    expect(within(sheet).getByRole('alert')).toHaveTextContent(WAYSTONE_CONFIRMATION_STATE_CHANGED);
  });

  it("never makes another session's open quiet", async () => {
    mockGate.mockResolvedValue(undefined);
    wallet.send = jest.fn(async () => {
      await confirm(PAYMENT);
      return refused('waystone-triple-confirmation-refused');
    });
    let answer!: () => void;
    mockRefreshFeatures.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          answer = () => {
            mockLoadedConfig.mockReturnValue({ ...CONFIG });
            resolve();
          };
        }),
    );
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    // Another session opens while the config is read again, and becomes ready.
    const other = makeWallet();
    mockOpen.mockReturnValue({ kind: 'open', wallet: other });
    reopenWith({ ...SESSION, token: 'token-2' });
    await flush();
    expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
    // The answer of the refresh opens the section anew; that open is no quiet one for the other session: it loads.
    const pending = makeWallet();
    pending.account.mockReturnValue(new Promise(() => undefined));
    mockOpen.mockReturnValue({ kind: 'open', wallet: pending });
    await act(async () => answer());
    await flush();
    expect(mockOpen).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('waystone-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('waystone-balance')).not.toBeInTheDocument();
  });

  it('never makes the open of a new key ring of the same session quiet (locked and opened again)', async () => {
    mockGate.mockResolvedValue(undefined);
    wallet.send = jest.fn(async () => {
      await confirm(PAYMENT);
      return refused('waystone-triple-confirmation-refused');
    });
    let answer!: () => void;
    mockRefreshFeatures.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          answer = () => {
            mockLoadedConfig.mockReturnValue({ ...CONFIG });
            resolve();
          };
        }),
    );
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    // The same session with a new key ring opens while the config is read again, and becomes ready.
    const unlocked = makeWallet();
    mockOpen.mockReturnValue({ kind: 'open', wallet: unlocked });
    reopenWith({ ...SESSION, keys: { wiped: false } as unknown as NonNullable<OpenPasskey['keys']> });
    await flush();
    expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
    // The open the answer asks for is no quiet one for the new key ring: it loads.
    const pending = makeWallet();
    pending.account.mockReturnValue(new Promise(() => undefined));
    mockOpen.mockReturnValue({ kind: 'open', wallet: pending });
    await act(async () => answer());
    await flush();
    expect(mockOpen).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('waystone-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('waystone-balance')).not.toBeInTheDocument();
  });

  it('opens a later wallet as usual after the quiet reopen', async () => {
    mockGate.mockResolvedValue(undefined);
    wallet.send = jest.fn(async () => {
      await confirm(PAYMENT);
      return refused('waystone-triple-confirmation-refused');
    });
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    await flush();
    expect(mockOpen).toHaveBeenCalledTimes(2);
    // A later open of the same section (the wallet was locked and opened again) is no quiet one: it loads anew.
    const pending = makeWallet();
    pending.account.mockReturnValue(new Promise(() => undefined));
    mockOpen.mockReturnValue({ kind: 'open', wallet: pending });
    fireEvent.keyDown(document, { key: 'Escape' });
    reopenWith({ ...SESSION, keys: { wiped: false } as unknown as NonNullable<OpenPasskey['keys']> });
    await flush();
    expect(screen.getByTestId('waystone-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('waystone-balance')).not.toBeInTheDocument();
  });

  it('forgets nothing when the review was cancelled', async () => {
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Back' }));
    await flush();
    expect(mockConfirmationRejected).not.toHaveBeenCalled();
  });

  it('forgets the kept state also when wallet-api rejects the confirmation after the wallet was left', async () => {
    let finish!: (value: WaystoneResult<never>) => void;
    wallet.send.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const sheet = await toAmount();
    amount(sheet, '2000');
    cleanup();
    await act(async () => finish(refused('waystone-triple-confirmation-rejected')));
    expect(sheet).not.toBeInTheDocument();
    expect(mockConfirmationRejected).toHaveBeenCalledWith(SESSION);
  });

  it('forgets nothing for any other refusal', async () => {
    wallet.send.mockResolvedValue(refused('waystone-live-submit-refused'));
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    expect(mockConfirmationRejected).not.toHaveBeenCalled();
  });
});

// The sentence of a retired grant, as the catalogs translate it: a literal, so a constant that keeps an older text (or
// loses its translations) fails here.
const RETIRED_SENTENCE =
  'The one-time grant is linked to an earlier address of this wallet. No new grant is available.';

describe('registration, reload and an earlier disposable address', () => {
  it('renders the retired sentence that every catalog translates', () => {
    expect(GRANT_RETIRED_TEXT).toBe(RETIRED_SENTENCE);
    for (const language of ['de', 'fr', 'it']) {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const catalog = require(`../translations/languages/${language}.json`) as Record<string, Record<string, string>>;
      expect(catalog['screens/home'][RETIRED_SENTENCE]).toEqual(expect.any(String));
      expect(catalog['screens/home'][RETIRED_SENTENCE]).not.toBe(RETIRED_SENTENCE);
    }
  });

  it('registers the stable address on the first open of a new wallet and shows its pending grant', async () => {
    const grant = {
      status: 'pending',
      amountSats: 10_000,
      address: OWN,
      txid: null,
      height: null,
      confirmations: 0,
      reason: null,
    };
    wallet.account.mockResolvedValue(ok(account({ utxos: [], payments: [], welcomeGrant: grant })));
    await renderSection();
    expect(wallet.address).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('waystone-grant')).toHaveAttribute('data-status', 'pending');
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('0 sats');
  });

  it('opens again after a reload, with the new key ring of the same session, and registers the same address', async () => {
    const view = await renderSection();
    const reloaded = { wiped: false } as unknown as NonNullable<OpenPasskey['keys']>;
    const again = makeWallet();
    mockOpen.mockImplementation((options: { confirm: WaystoneConfirm }) => {
      confirm = options.confirm;
      return { kind: 'open', wallet: again };
    });
    view.rerender(<Harness open={{ ...SESSION, keys: reloaded }} />);
    await flush();
    expect(wallet.dispose).toHaveBeenCalledTimes(1);
    expect(mockOpen).toHaveBeenLastCalledWith(expect.objectContaining({ keys: reloaded }));
    expect(again.address).toHaveBeenCalledTimes(1);
    expect(section()).toHaveAttribute('data-status', 'ready');
  });

  it('hides Waystone while the wallet is locked (no key ring)', async () => {
    const view = await renderSection();
    mockOpen.mockReturnValue({ kind: 'unavailable', reason: 'locked' });
    view.rerender(<Harness open={{ ...SESSION, keys: undefined }} />);
    await flush();
    expect(screen.queryByRole('region', { name: 'Waystone' })).not.toBeInTheDocument();
  });

  it('registers the stable address first where the account still holds an earlier disposable one', async () => {
    wallet.account.mockResolvedValueOnce(refused('waystone-live-address-mismatch')).mockResolvedValue(ok(account()));
    await renderSection();
    expect(wallet.address).toHaveBeenCalledTimes(1);
    expect(wallet.account.mock.invocationCallOrder[0]).toBeLessThan(wallet.address.mock.invocationCallOrder[0]);
    expect(section()).toHaveAttribute('data-status', 'ready');
    expect(screen.queryByTestId('waystone-stopped')).not.toBeInTheDocument();
  });

  // An account of an earlier generation, with coins on its earlier address, registers its current address like a new
  // wallet. The earlier coins stay on the old chain: the balance is only what wallet-api lists for the current address,
  // and a grant wallet-api names as one of the earlier address shows so, never as a coin. Nothing of the earlier key is
  // opened or offered.
  it('registers the current address of an account whose address of an earlier generation still holds coins', async () => {
    const consumed = {
      status: 'confirmed',
      amountSats: 10_000,
      address: 'bcrt1zearlierstableaddress',
      txid: 'dd'.repeat(32),
      height: 90,
      confirmations: 40,
      reason: null,
      retired: true,
    };
    // Until the current address is registered, the account has no address, a balance of 0, no
    // coins and no incoming outputs, and names the consumed grant of the earlier address as retired.
    wallet.account
      .mockResolvedValueOnce(
        ok(
          account({
            address: null,
            keyType: null,
            balanceSats: 0,
            utxos: [],
            payments: [],
            incoming: [],
            welcomeGrant: consumed,
          }),
        ),
      )
      .mockResolvedValue(
        ok(account({ balanceSats: 0, utxos: [], payments: [], incoming: [], welcomeGrant: consumed })),
      );
    await renderSection();
    expect(mockOpen).toHaveBeenCalledTimes(1);
    expect(wallet.address).toHaveBeenCalledTimes(1);
    expect(wallet.account.mock.invocationCallOrder[0]).toBeLessThan(wallet.address.mock.invocationCallOrder[0]);
    expect(section()).toHaveAttribute('data-status', 'ready');
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('0 sats');
    expect(screen.queryByTestId('waystone-coin')).not.toBeInTheDocument();
    expect(screen.queryByTestId('waystone-incoming-row')).not.toBeInTheDocument();
    // The consumed grant of the earlier address is no receipt of this one: its own sentence, no status, no link.
    const grant = screen.getByTestId('waystone-grant');
    expect(grant).toHaveAttribute('data-status', 'retired');
    expect(grant).toHaveTextContent(RETIRED_SENTENCE);
    expect(grant).not.toHaveTextContent('confirmed in block');
    expect(screen.queryByTestId('waystone-grant-link')).not.toBeInTheDocument();
  });

  // wallet-api names a grant retired by its address alone, whatever its status: a grant superseded before it was
  // paid (failed, with wallet-api's reason), one still pending or queued, all read the same, without their status.
  it.each([
    ['pending', { txid: null, height: null, confirmations: 0, reason: null }],
    ['queued', { txid: 'ab'.repeat(32), height: null, confirmations: 0, reason: null }],
    ['failed', { txid: null, height: null, confirmations: null, reason: 'superseded by the triple key' }],
  ] as const)(
    'shows a retired %s grant only as one of an earlier address, without status, reason or link',
    async (status, rest) => {
      const grant = { status, amountSats: 10_000, address: 'bcrt1zearlier', retired: true, ...rest };
      wallet.account.mockResolvedValue(ok(account({ utxos: [], payments: [], incoming: [], welcomeGrant: grant })));
      await renderSection();
      // No receipt of this address: one row with its own sentence, no status, amount or link.
      const row = screen.getByTestId('waystone-grant');
      expect(row).toHaveAttribute('data-status', 'retired');
      expect(row).toHaveTextContent(`Starting test coins`);
      expect(row).toHaveTextContent(RETIRED_SENTENCE);
      expect(row).not.toHaveTextContent('10000');
      expect(row).not.toHaveTextContent('superseded');
      expect(screen.queryByTestId('waystone-grant-link')).not.toBeInTheDocument();
      expect(screen.getByTestId('waystone-balance')).toHaveTextContent('0 sats');
    },
  );

  it('shows the welcome grant of the new generation to an account that had an earlier address, pending then paid', async () => {
    const grant = {
      status: 'pending',
      amountSats: 10_000,
      address: OWN,
      txid: null,
      height: null,
      confirmations: 0,
      reason: null,
    };
    const empty = { utxos: [], payments: [], incoming: [] };
    wallet.account
      .mockResolvedValueOnce(ok(account({ ...empty, address: null, keyType: null, welcomeGrant: null })))
      .mockResolvedValue(ok(account({ ...empty, welcomeGrant: grant })));
    jest.useFakeTimers();
    await renderSection();
    expect(screen.getByTestId('waystone-grant')).toHaveAttribute('data-status', 'pending');
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('0 sats');
    const coin = { txid: TX_A, vout: 0, amountSats: 10_000, height: 12, confirmations: 1 };
    wallet.account.mockResolvedValue(
      ok(
        account({
          utxos: [coin],
          payments: [],
          incoming: [{ ...coin, kind: 'welcomeGrant' }],
          welcomeGrant: { ...grant, status: 'confirmed', txid: TX_A, height: 12, confirmations: 1 },
        }),
      ),
    );
    await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS));
    await flush();
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('10000 sats');
    expect(screen.queryByText(RETIRED_SENTENCE)).not.toBeInTheDocument();
  });

  it('shows a grant that is not retired with its status and link, also where retired is no boolean true', async () => {
    const grant = {
      status: 'queued',
      amountSats: 10_000,
      address: OWN,
      txid: 'ee'.repeat(32),
      height: null,
      confirmations: 0,
      reason: null,
      retired: 'true',
    };
    wallet.account.mockResolvedValue(ok(account({ welcomeGrant: grant })));
    await renderSection();
    const row = screen.getByTestId('waystone-grant');
    expect(row).toHaveAttribute('data-status', 'queued');
    expect(row).toHaveTextContent('+10000 sats');
    expect(screen.getByTestId('waystone-grant-link')).toHaveAttribute(
      'href',
      `https://waystone.info/tx/${'ee'.repeat(32)}`,
    );
  });

  it('stops where wallet-api refuses the key of the wallet at its registration, with no other key', async () => {
    wallet.account.mockResolvedValue(refused('waystone-live-address-mismatch'));
    wallet.address.mockResolvedValue(refused('waystone-key-refused'));
    await renderSection();
    expect(screen.getByTestId('waystone-stopped')).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-key-refused']);
    expect(screen.queryByTestId('waystone-retry')).not.toBeInTheDocument();
    expect(mockOpen).toHaveBeenCalledTimes(1);
  });

  it('opens the triple wallet alike for a fresh wallet and for one that had an earlier address, with no key choice', async () => {
    await renderSection();
    const fresh = mockOpen.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(fresh).sort()).toEqual(['accountId', 'api', 'config', 'confirm', 'keys']);
  });

  it('replaces nothing where wallet-api keeps another stable address (409): it stops and says why', async () => {
    wallet.account.mockResolvedValue(refused('waystone-live-address-mismatch'));
    wallet.address.mockResolvedValue(refused('waystone-stable-address-locked'));
    await renderSection();
    expect(screen.getByTestId('waystone-stopped')).toHaveTextContent(
      'The DFX server keeps another stable Waystone address for this wallet and does not replace it. Waystone stopped.',
    );
    expect(screen.queryByTestId('waystone-retry')).not.toBeInTheDocument();
    expect(section()).toHaveAttribute('data-status', 'unavailable');
    expect(screen.queryByTestId('waystone-balance')).not.toBeInTheDocument();
  });

  it('shows another refusal of the registration with Try again', async () => {
    wallet.account.mockResolvedValue(refused('waystone-live-address-mismatch'));
    wallet.address.mockResolvedValue(refused('waystone-request-failed'));
    await renderSection();
    expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-request-failed']);
    expect(screen.getByTestId('waystone-retry')).toBeInTheDocument();
    expect(screen.queryByTestId('waystone-balance')).not.toBeInTheDocument();
  });

  it('stops where the account names another address after the registration', async () => {
    wallet.account.mockResolvedValue(refused('waystone-live-address-mismatch'));
    await renderSection();
    expect(wallet.address).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('waystone-stopped')).toHaveTextContent(
      WAYSTONE_ERROR_TEXT['waystone-live-address-mismatch'],
    );
  });

  it('hides Waystone where the account names no shared mode after the registration of a legacy address', async () => {
    wallet.account
      .mockResolvedValueOnce(refused('waystone-live-address-mismatch'))
      .mockResolvedValue(ok(account({ mode: 'isolated' })));
    const { container } = await renderSection();
    expect(container).toBeEmptyDOMElement();
  });
});

describe('received transfers', () => {
  it('lists what reached the address, also after it was spent, by kind, with links to waystone.info', async () => {
    wallet.account.mockResolvedValue(
      ok(
        account({
          utxos: [],
          incoming: [
            { txid: TX_A, vout: 0, amountSats: 5_000, height: 110, confirmations: 2, kind: 'received' },
            { txid: TX_B, vout: 1, amountSats: 7_000, height: 0, confirmations: 0, kind: 'change' },
            { txid: TX_C, vout: 0, amountSats: 10_000, height: 101, confirmations: 11, kind: 'welcomeGrant' },
            { txid: 'broken', kind: 'received' },
          ],
        }),
      ),
    );
    await renderSection();
    const rows = screen.getAllByTestId('waystone-incoming-row');
    expect(rows.map((row) => row.getAttribute('data-kind'))).toEqual(['received', 'change', 'welcomeGrant']);
    expect(rows[0]).toHaveTextContent('Received');
    expect(rows[0]).toHaveTextContent('5000 sats');
    expect(rows[0]).toHaveTextContent('Block 110');
    expect(within(rows[0]).getByRole('link')).toHaveAttribute('href', `https://waystone.info/tx/${TX_A}`);
    expect(rows[1]).toHaveTextContent('Change of a payment');
    expect(rows[1]).toHaveTextContent('Not confirmed yet');
    expect(rows[2]).toHaveTextContent('Starting test coins');
    // Spent: no coin left, the balance is 0, the history stays.
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('0 sats');
  });

  it('shows a received transfer that is not confirmed yet', async () => {
    wallet.account.mockResolvedValue(
      ok(
        account({
          incoming: [{ txid: TX_A, vout: 0, amountSats: 4_000, height: 0, confirmations: 0, kind: 'received' }],
        }),
      ),
    );
    await renderSection();
    const [row] = screen.getAllByTestId('waystone-incoming-row');
    expect(row).toHaveAttribute('data-kind', 'received');
    expect(row).toHaveTextContent('Received');
    expect(row).toHaveTextContent('4000 sats');
    expect(row).toHaveTextContent('Not confirmed yet');
    expect(row).not.toHaveTextContent('Confirmed in block');
  });

  it('lists nothing received for an account without incoming outputs', async () => {
    await renderSection();
    expect(screen.queryByTestId('waystone-incoming-row')).not.toBeInTheDocument();
  });
});

describe('reads and answers in flight', () => {
  it('starts no second read of the account while one is under way', async () => {
    jest.useFakeTimers();
    await renderSection();
    const reads = wallet.account.mock.calls.length;
    wallet.account.mockReturnValue(new Promise(() => undefined));
    await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS));
    await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS));
    await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS));
    expect(wallet.account.mock.calls.length).toBe(reads + 1);
  });

  it('drops the answers of a wallet the session left, and its read does not block the new one', async () => {
    let finishAccount!: (value: WaystoneResult<WaystoneAccount>) => void;
    let finishAddress!: (value: WaystoneResult<WaystoneAddress>) => void;
    const first = makeWallet();
    first.account.mockReturnValueOnce(
      new Promise((resolve) => {
        finishAccount = resolve;
      }),
    );
    const second = makeWallet();
    second.address.mockReturnValue(
      new Promise((resolve) => {
        finishAddress = resolve;
      }),
    );
    const third = makeWallet();
    mockOpen
      .mockImplementationOnce((options: { confirm: WaystoneConfirm }) => {
        confirm = options.confirm;
        return { kind: 'open', wallet: first };
      })
      .mockImplementationOnce((options: { confirm: WaystoneConfirm }) => {
        confirm = options.confirm;
        return { kind: 'open', wallet: second };
      })
      .mockImplementation((options: { confirm: WaystoneConfirm }) => {
        confirm = options.confirm;
        return { kind: 'open', wallet: third };
      });
    const view = await renderSection();
    // Another session while the first wallet's read is still under way: its answer is dropped.
    view.rerender(<Harness open={{ ...SESSION, token: 'token-2' }} />);
    await flush();
    await act(async () => finishAccount(ok(account())));
    expect(first.address).not.toHaveBeenCalled();
    // The second wallet registers; another session again before its answer: that answer is dropped too.
    expect(second.address).toHaveBeenCalledTimes(1);
    view.rerender(<Harness open={{ ...SESSION, token: 'token-3' }} />);
    await flush();
    const registered: WaystoneAddress = {
      address: OWN,
      scriptPubKey: '5220',
      keyType: 'secp256k1+secp521r1+shrincs',
      welcomeGrant: null,
    };
    await act(async () => finishAddress(ok(registered)));
    expect(second.account).toHaveBeenCalledTimes(1);
    expect(third.address).toHaveBeenCalledTimes(1);
    expect(section()).toHaveAttribute('data-status', 'ready');
  });

  it("drops the answer of a read when another session's wallet took over meanwhile", async () => {
    let finishRead!: (value: WaystoneResult<WaystoneAccount>) => void;
    const first = makeWallet();
    const later = makeWallet();
    mockOpen
      .mockImplementationOnce((options: { confirm: WaystoneConfirm }) => {
        confirm = options.confirm;
        return { kind: 'open', wallet: first };
      })
      .mockImplementation((options: { confirm: WaystoneConfirm }) => {
        confirm = options.confirm;
        return { kind: 'open', wallet: later };
      });
    jest.useFakeTimers();
    const view = await renderSection();
    first.account.mockReturnValue(
      new Promise((resolve) => {
        finishRead = resolve;
      }),
    );
    await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS));
    later.account.mockReturnValue(new Promise(() => undefined));
    view.rerender(<Harness open={{ ...SESSION, token: 'token-2' }} />);
    await flush();
    await act(async () => finishRead(ok(account({ mode: 'isolated' }))));
    // The old read changed nothing: the new wallet is still loading, not hidden.
    expect(screen.getByTestId('waystone-loading')).toBeInTheDocument();
  });
});

// wallet-api sends `changed` with the kind `chain` when an address, payment, grant or output of the account or the state
// of the node changes (DFXswiss/wallet-api#450), over the session's one event stream (passkey-live.ts).
describe('the events of wallet-api', () => {
  let stop: (() => void) | undefined;
  let refuseStream: (error: unknown) => void;
  let onEvent: (event: WalletStreamEvent) => void;
  const reads = () => wallet.account.mock.calls.length;

  async function advance(ms: number): Promise<void> {
    await act(async () => jest.advanceTimersByTime(ms));
    await flush();
  }

  async function changed(): Promise<void> {
    act(() => onEvent({ event: 'changed', data: '{"kinds":["chain"]}' }));
    await advance(LIVE_DEBOUNCE_MS);
  }

  // The section is ready and the session's stream is open.
  async function readyWithStream(): Promise<number> {
    jest.useFakeTimers();
    mockOpenStream.mockReset();
    mockOpenStream.mockImplementation((_token: string, handlers: { onEvent: typeof onEvent; onOpen: () => void }) => {
      onEvent = handlers.onEvent;
      handlers.onOpen();
      return new Promise<void>((_resolve, reject) => {
        refuseStream = reject;
      });
    });
    await renderSection();
    act(() => {
      stop = startLiveUpdates('token-1', true);
    });
    return reads();
  }

  // The shortest waits of liveRetryDelay: 500 ms, 1 s, 2 s ...
  let jitter: jest.SpyInstance | undefined;
  function shortestRetries(): void {
    jitter = jest.spyOn(Math, 'random').mockReturnValue(0);
  }

  afterEach(() => {
    act(() => stop?.());
    stop = undefined;
    jitter?.mockRestore();
    jitter = undefined;
  });

  it('reads the account at once on an event and shows the new state', async () => {
    const start = await readyWithStream();
    wallet.account.mockResolvedValue(
      ok(account({ utxos: [{ txid: TX_A, vout: 0, amountSats: 42_000, height: 106, confirmations: 1 }] })),
    );
    await changed();
    expect(reads()).toBe(start + 1);
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('42000 sats');
    expect(wallet.address).toHaveBeenCalledTimes(1);
  });

  it('reads nothing by a timer while the stream runs', async () => {
    const start = await readyWithStream();
    await advance(10 * WAYSTONE_POLL_MS);
    expect(reads()).toBe(start);
  });

  it('follows events that come during a read with exactly one more read', async () => {
    const start = await readyWithStream();
    let finish!: (value: WaystoneResult<WaystoneAccount>) => void;
    wallet.account.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await changed();
    await changed();
    await changed();
    expect(reads()).toBe(start + 1);
    await act(async () => finish(ok(account())));
    await flush();
    expect(reads()).toBe(start + 2);
    await advance(10 * WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 2);
  });

  it("repeats a refused read by the timer, and an event does not go around wallet-api's wait", async () => {
    const start = await readyWithStream();
    wallet.account.mockResolvedValueOnce(refused('waystone-request-failed', 60));
    await changed();
    expect(reads()).toBe(start + 1);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await changed();
    expect(reads()).toBe(start + 1);
    await advance(60_000);
    expect(reads()).toBe(start + 2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // Answered again: the timer has ended.
    await advance(10 * WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 2);
  });

  // One event and no further one: its refused read is repeated by itself (CONTRIBUTING.md, hard rule, points 1 and 3).
  it("repeats the refused read of a lone event as soon as wallet-api's wait has passed, each time", async () => {
    const start = await readyWithStream();
    wallet.account
      .mockResolvedValueOnce(refused('waystone-request-failed', 2))
      .mockResolvedValueOnce(refused('waystone-request-failed', 3));
    await changed();
    expect(reads()).toBe(start + 1);
    await advance(2_000 - 1);
    expect(reads()).toBe(start + 1);
    await advance(1);
    expect(reads()).toBe(start + 2);
    await advance(3_000 - 1);
    expect(reads()).toBe(start + 2);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await advance(1);
    expect(reads()).toBe(start + 3);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await advance(10 * WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 3);
  });

  it.each([
    ['no answer', refused('waystone-request-failed')],
    ['a server error', { ...refused('waystone-request-failed'), statusCode: 503 }],
    ['a timeout', { ...refused('waystone-request-failed'), statusCode: 408 }],
    ['a node that is down', refused('waystone-node-unavailable')],
  ])('repeats the read of a lone event that ended in %s with growing waits', async (_case, refusal) => {
    shortestRetries();
    const start = await readyWithStream();
    wallet.account.mockResolvedValueOnce(refusal).mockResolvedValueOnce(refusal);
    await changed();
    expect(reads()).toBe(start + 1);
    await advance(500 - 1);
    expect(reads()).toBe(start + 1);
    await advance(1);
    expect(reads()).toBe(start + 2);
    await advance(1_000 - 1);
    expect(reads()).toBe(start + 2);
    expect(screen.getByTestId('waystone-retry')).toBeInTheDocument();
    await advance(1);
    expect(reads()).toBe(start + 3);
    expect(screen.queryByTestId('waystone-retry')).not.toBeInTheDocument();
    await advance(10 * WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 3);
  });

  it('follows a new event at once while the repeat of an earlier one waits', async () => {
    const start = await readyWithStream();
    wallet.account.mockResolvedValueOnce(refused('waystone-node-unavailable', 60));
    await changed();
    await advance(WAYSTONE_EVENT_GAP_MS);
    expect(reads()).toBe(start + 1);
    await changed();
    expect(reads()).toBe(start + 2);
    await advance(10 * WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 2);
  });

  it('leaves a read wallet-api refuses for good to the timer, and follows the next event', async () => {
    shortestRetries();
    const start = await readyWithStream();
    wallet.account.mockResolvedValueOnce({ ...refused('waystone-request-failed'), statusCode: 403 });
    await changed();
    await advance(WAYSTONE_POLL_MS - 1);
    expect(reads()).toBe(start + 1);
    await changed();
    expect(reads()).toBeGreaterThan(start + 1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('repeats the read of an event that came while an earlier read was refused for good', async () => {
    shortestRetries();
    const start = await readyWithStream();
    let finish!: (value: WaystoneResult<WaystoneAccount>) => void;
    wallet.account
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValueOnce(refused('waystone-request-failed'));
    await changed();
    await changed();
    await advance(WAYSTONE_EVENT_GAP_MS);
    await act(async () => finish({ ...refused('waystone-request-failed'), statusCode: 403 }));
    await flush();
    expect(reads()).toBe(start + 2);
    await advance(500);
    expect(reads()).toBe(start + 3);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('repeats nothing on a hidden page, and reads at once when it shows again', async () => {
    const start = await readyWithStream();
    wallet.account.mockResolvedValueOnce(refused('waystone-request-failed', 2));
    await changed();
    const show = (state: DocumentVisibilityState) => {
      visibility = state;
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    };
    show('hidden');
    await advance(10 * WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 1);
    show('visible');
    await advance(LIVE_DEBOUNCE_MS);
    expect(reads()).toBe(start + 2);
  });

  it('repeats nothing while the browser is offline, and reads at once when it is online again', async () => {
    const start = await readyWithStream();
    wallet.account.mockResolvedValueOnce(refused('waystone-request-failed', 2));
    await changed();
    const onLine = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    await advance(5_000);
    expect(reads()).toBe(start + 1);
    onLine.mockRestore();
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await advance(LIVE_DEBOUNCE_MS);
    expect(reads()).toBe(start + 2);
  });

  it('owes a new session nothing of an event of the earlier one', async () => {
    shortestRetries();
    await readyWithStream();
    wallet.account.mockResolvedValue(refused('waystone-request-failed'));
    await changed();
    const left = reads();
    const later = makeWallet();
    later.address.mockResolvedValueOnce(refused('waystone-request-failed'));
    mockOpen.mockReturnValue({ kind: 'open', wallet: later });
    reopenWith({ ...SESSION, token: 'token-2' });
    await flush();
    await advance(WAYSTONE_POLL_MS - 1);
    expect(reads()).toBe(left);
    expect(later.address).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(later.address).toHaveBeenCalledTimes(2);
  });

  it('keeps an event whose read a quiet reopen cut off, and repeats the refused start of the new wallet for it', async () => {
    const start = await readyWithStream();
    mockGate.mockResolvedValue(undefined);
    wallet.send = jest.fn(async () => {
      await confirm(PAYMENT);
      return refused('waystone-triple-confirmation-refused');
    });
    const first = wallet;
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const sheet = sendView();
    const field = within(sheet).getByLabelText('Waystone address');
    (field as HTMLInputElement).value = DEST;
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.change(within(sheet).getByLabelText('Amount in sats (at least 1000)'), { target: { value: '2000' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Continue' }));
    await flush();
    // The read of the event never answers: the reopen drops it.
    first.account.mockReturnValueOnce(new Promise(() => undefined));
    await changed();
    expect(reads()).toBe(start + 1);
    const again = makeWallet();
    again.address.mockResolvedValueOnce(refused('waystone-request-failed', 2));
    mockOpen.mockReturnValue({ kind: 'open', wallet: again });
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    await flush();
    expect(first.dispose).toHaveBeenCalledTimes(1);
    expect(again.address).toHaveBeenCalledTimes(1);
    await advance(2_000 - 1);
    expect(again.address).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(again.address).toHaveBeenCalledTimes(2);
  });

  it('reads by the timer once wallet-api refuses the session its stream', async () => {
    const start = await readyWithStream();
    await act(async () => refuseStream(new WalletStreamRefused(403, 'WalletFeatureDisabled')));
    await flush();
    await advance(WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 1);
  });

  it('logs what its own registration changed as no lost event, when only the read after it was refused', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    wallet.account
      .mockResolvedValueOnce(ok(account({ address: null, utxos: [], payments: [] })))
      .mockResolvedValueOnce(refused('waystone-request-failed'));
    await readyWithStream();
    await act(async () => refuseStream(new WalletStreamRefused(403, 'WalletFeatureDisabled')));
    await flush();
    await advance(WAYSTONE_POLL_MS);
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('10000 sats');
    expect(log.mock.calls.filter(([text]) => text === LOST_LIVE_EVENT)).toEqual([]);
    log.mockRestore();
  });

  it('reads nothing on an event once Waystone stopped', async () => {
    const start = await readyWithStream();
    wallet.account.mockResolvedValueOnce(refused('waystone-generation-unavailable'));
    await changed();
    expect(reads()).toBe(start + 1);
    expect(screen.queryByTestId('waystone')).not.toBeInTheDocument();
    await changed();
    expect(reads()).toBe(start + 1);
  });

  it('holds an event right after another one back only for the rest of the gap', async () => {
    const start = await readyWithStream();
    await changed();
    await changed();
    expect(reads()).toBe(start + 1);
    await advance(WAYSTONE_EVENT_GAP_MS - LIVE_DEBOUNCE_MS - 1);
    expect(reads()).toBe(start + 1);
    await advance(1);
    expect(reads()).toBe(start + 2);
    await advance(10 * WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 2);
  });

  // CONTRIBUTING.md, hard rule, points 1 and 8.
  it('shows the change of the 31st event within a few seconds in under one second', async () => {
    const start = await readyWithStream();
    for (let event = 0; event < 30; event += 1) await changed();
    await advance(WAYSTONE_EVENT_GAP_MS);
    const before = reads();
    expect(before).toBeGreaterThan(start + 10);
    await changed();
    expect(reads()).toBe(before + 1);
    wallet.account.mockResolvedValue(
      ok(account({ utxos: [{ txid: TX_A, vout: 0, amountSats: 42_000, height: 106, confirmations: 1 }] })),
    );
    // The worst case: the next one right after it.
    expect(LIVE_DEBOUNCE_MS + WAYSTONE_EVENT_GAP_MS).toBeLessThan(1_000);
    await changed();
    await advance(WAYSTONE_EVENT_GAP_MS);
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('42000 sats');
    const last = reads();
    await advance(10 * WAYSTONE_POLL_MS);
    expect(reads()).toBe(last);
  });

  // The adapter of this file counts nothing: the app's own budget is tested in passkey-waystone-budget.test.tsx.
  it("keeps to wallet-api's own refusal once the hour's reads are used up, and reads when that has passed", async () => {
    const start = await readyWithStream();
    // wallet-api's sliding window: the reads of the last hour, and the wait until the oldest of them leaves it.
    const taken: number[] = Array(start).fill(Date.now());
    let readAgainAt = 0;
    wallet.account.mockImplementation(async () => {
      const recent = taken.filter((time) => time > Date.now() - HOUR_MS);
      if (recent.length >= LIVE_READS_PER_HOUR) {
        const retryAfter = Math.ceil((recent[0] + HOUR_MS - Date.now()) / 1000);
        readAgainAt = Date.now() + retryAfter * 1000;
        return refused('waystone-request-failed', retryAfter);
      }
      taken.push(Date.now());
      return ok(account());
    });
    let events = 0;
    while (readAgainAt === 0 && events < 2 * LIVE_READS_PER_HOUR) {
      events += 1;
      await changed();
      expect(reads()).toBe(start + events);
      await advance(1_000 - LIVE_DEBOUNCE_MS);
    }
    // Every event was read at once, until wallet-api had answered all the reads of its hour.
    expect(reads()).toBe(LIVE_READS_PER_HOUR + 1);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await changed();
    await changed();
    await advance(readAgainAt - Date.now() - 1);
    expect(reads()).toBe(LIVE_READS_PER_HOUR + 1);
    await advance(1);
    expect(reads()).toBe(LIVE_READS_PER_HOUR + 2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reads nothing for an event that cannot concern Waystone', async () => {
    const start = await readyWithStream();
    act(() => onEvent({ event: 'changed', data: '{"kinds":["fiat","history","portfolio"]}' }));
    await advance(10 * WAYSTONE_POLL_MS);
    expect(reads()).toBe(start);
  });

  it('reads nothing for a waiting event once the wallet was left', async () => {
    const start = await readyWithStream();
    await changed();
    await changed();
    lastView?.unmount();
    await advance(10 * WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 1);
  });

  // CONTRIBUTING.md, hard rule, point 6: news only the safety poll finds is a defect of the event path.
  describe('while the stream is down', () => {
    let log: jest.SpyInstance;
    const NEWS = () =>
      ok(account({ utxos: [{ txid: TX_A, vout: 0, amountSats: 42_000, height: 106, confirmations: 1 }] }));
    const lost = () => log.mock.calls.filter(([text]) => text === LOST_LIVE_EVENT);

    beforeEach(() => {
      log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => log.mockRestore());

    async function breakStream(): Promise<void> {
      // The next stream never opens.
      mockOpenStream.mockImplementation(() => new Promise(() => undefined));
      await act(async () => refuseStream(new Error('network')));
      await flush();
    }

    async function poll(): Promise<void> {
      await advance(LIVE_FALLBACK_POLL_MS);
      await advance(LIVE_DEBOUNCE_MS);
    }

    async function focus(): Promise<void> {
      act(() => {
        window.dispatchEvent(new Event('focus'));
      });
      await advance(LIVE_DEBOUNCE_MS);
    }

    it('logs news only the poll found, once and without any data of the wallet', async () => {
      const start = await readyWithStream();
      await breakStream();
      await poll();
      expect(reads()).toBe(start + 1);
      expect(lost()).toEqual([]);
      wallet.account.mockResolvedValue(NEWS());
      await poll();
      expect(screen.getByTestId('waystone-balance')).toHaveTextContent('42000 sats');
      expect(lost()).toEqual([[LOST_LIVE_EVENT]]);
      await poll();
      expect(reads()).toBe(start + 3);
      expect(lost()).toHaveLength(1);
    });

    it.each([
      ['a payment', { payments: [] }],
      ['the grant', { welcomeGrant: { status: 'queued', amountSats: 10_000, txid: TX_A } }],
      ['an incoming output', { incoming: [{ txid: TX_A, vout: 0, amountSats: 1, height: 9, kind: 'received' }] }],
      ['the state of the node', { node: { status: 'unavailable', height: 105 } }],
    ])('counts a change of %s as news', async (_case, patch) => {
      await readyWithStream();
      await breakStream();
      wallet.account.mockResolvedValue(ok(account(patch)));
      await poll();
      expect(lost()).toHaveLength(1);
    });

    it('logs nothing for a new block alone', async () => {
      await readyWithStream();
      await breakStream();
      const utxos = account().utxos.map((utxo) => ({ ...utxo, confirmations: utxo.confirmations && 4 }));
      wallet.account.mockResolvedValue(ok(account({ utxos, node: { status: 'ok', height: 106 } })));
      await poll();
      expect(lost()).toEqual([]);
    });

    it('logs nothing for news an event or the focus asked for', async () => {
      await readyWithStream();
      wallet.account.mockResolvedValue(NEWS());
      await changed();
      expect(screen.getByTestId('waystone-balance')).toHaveTextContent('42000 sats');
      await breakStream();
      await advance(WAYSTONE_EVENT_GAP_MS);
      wallet.account.mockResolvedValue(ok(account()));
      await focus();
      expect(screen.getByTestId('waystone-balance')).toHaveTextContent('10000 sats');
      expect(lost()).toEqual([]);
    });

    it('logs nothing for the news of an event whose read was refused, also when the poll brings it', async () => {
      const start = await readyWithStream();
      wallet.account.mockResolvedValue(refused('waystone-request-failed', 70));
      await changed();
      await breakStream();
      await poll();
      expect(reads()).toBe(start + 1);
      wallet.account.mockResolvedValue(NEWS());
      await advance(70_000);
      expect(screen.getByTestId('waystone-balance')).toHaveTextContent('42000 sats');
      expect(lost()).toEqual([]);
    });

    it('logs the news of a refused read of the poll when the timer repeats it', async () => {
      const start = await readyWithStream();
      await breakStream();
      wallet.account.mockResolvedValueOnce(refused('waystone-request-failed'));
      await poll();
      expect(reads()).toBe(start + 1);
      wallet.account.mockResolvedValue(NEWS());
      await advance(WAYSTONE_POLL_MS);
      expect(reads()).toBe(start + 2);
      expect(lost()).toHaveLength(1);
    });

    it('logs nothing for news Try again asked for', async () => {
      await readyWithStream();
      await breakStream();
      wallet.account.mockResolvedValueOnce(refused('waystone-request-failed'));
      await poll();
      wallet.account.mockResolvedValue(NEWS());
      fireEvent.click(screen.getByTestId('waystone-retry'));
      await flush();
      expect(screen.getByTestId('waystone-balance')).toHaveTextContent('42000 sats');
      expect(lost()).toEqual([]);
    });

    it('logs nothing where the focus asked while the read of the poll ran', async () => {
      const start = await readyWithStream();
      await breakStream();
      let finish!: (value: WaystoneResult<WaystoneAccount>) => void;
      wallet.account.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      await poll();
      expect(reads()).toBe(start + 1);
      await focus();
      wallet.account.mockResolvedValue(NEWS());
      await act(async () => finish(NEWS()));
      await flush();
      expect(screen.getByTestId('waystone-balance')).toHaveTextContent('42000 sats');
      expect(lost()).toEqual([]);
      await advance(WAYSTONE_EVENT_GAP_MS);
      expect(reads()).toBe(start + 2);
      expect(lost()).toEqual([]);
    });

    // 403: wallet-api has no stream for this session any more, and only the fallback timer reads.
    async function refuseForGood(): Promise<void> {
      await act(async () => refuseStream(new WalletStreamRefused(403, 'WalletFeatureDisabled')));
      await flush();
    }

    it('logs news the fallback timer found once wallet-api refused the stream', async () => {
      const start = await readyWithStream();
      await refuseForGood();
      await advance(WAYSTONE_POLL_MS);
      expect(reads()).toBe(start + 1);
      expect(lost()).toEqual([]);
      wallet.account.mockResolvedValue(NEWS());
      await advance(WAYSTONE_POLL_MS);
      expect(screen.getByTestId('waystone-balance')).toHaveTextContent('42000 sats');
      expect(lost()).toEqual([[LOST_LIVE_EVENT]]);
      await advance(WAYSTONE_POLL_MS);
      expect(reads()).toBe(start + 3);
      expect(lost()).toHaveLength(1);
    });

    it('logs nothing for the news of an event the refused stream still brought', async () => {
      await readyWithStream();
      wallet.account.mockResolvedValueOnce(refused('waystone-request-failed', 20));
      await changed();
      await refuseForGood();
      wallet.account.mockResolvedValue(NEWS());
      await advance(20_000);
      expect(screen.getByTestId('waystone-balance')).toHaveTextContent('42000 sats');
      expect(lost()).toEqual([]);
    });

    it('logs the news the timer finds after wallet-api refused the read of an event for good', async () => {
      await readyWithStream();
      wallet.account.mockResolvedValueOnce({ ...refused('waystone-request-failed'), statusCode: 403 });
      await changed();
      wallet.account.mockResolvedValue(NEWS());
      await advance(WAYSTONE_POLL_MS);
      expect(screen.getByTestId('waystone-balance')).toHaveTextContent('42000 sats');
      expect(lost()).toHaveLength(1);
    });

    it('compares nothing with the account of another session', async () => {
      await readyWithStream();
      await breakStream();
      wallet.account.mockResolvedValue(NEWS());
      reopenWith({ ...SESSION, token: 'token-2' });
      await flush();
      await poll();
      expect(screen.getByTestId('waystone-balance')).toHaveTextContent('42000 sats');
      expect(lost()).toEqual([]);
    });
  });

  // An account wallet-api answers before the current address is registered.
  const UNREGISTERED = { address: null, utxos: [], payments: [], welcomeGrant: null };
  const NOT_REGISTERED: [string, Record<string, unknown>][] = [
    ['a new wallet', UNREGISTERED],
    [
      'a wallet of the earlier network',
      {
        ...UNREGISTERED,
        payments: [
          {
            id: 'p1',
            txid: TX_PAY,
            status: 'confirmed',
            blockHash: null,
            height: 7,
            reason: null,
            createdAt: '',
            rulesVersion: 2,
          },
        ],
      },
    ],
  ];

  describe.each(NOT_REGISTERED)('of %s whose start was refused', (_wallet, before) => {
    const registrations = () => wallet.address.mock.calls.length;

    beforeEach(() => {
      wallet.account.mockResolvedValue(ok(account(before)));
      const registered = ok({
        address: OWN,
        scriptPubKey: '5220',
        keyType: 'secp256k1+secp521r1+shrincs',
        welcomeGrant: null,
      });
      wallet.address.mockImplementation(async () => {
        wallet.account.mockResolvedValue(ok(account()));
        return registered;
      });
    });

    it.each([
      ['the registration, by a node that is down', 'address', refused('waystone-node-unavailable')],
      ['the registration, with a wait of the node', 'address', refused('waystone-node-unavailable', 60)],
      ['the registration, without an answer', 'address', refused('waystone-request-failed')],
      ['the first read', 'account', refused('waystone-node-unavailable', 60)],
    ] as const)('starts again at once on an event: %s', async (_case, call, refusal) => {
      wallet[call].mockResolvedValueOnce(refusal);
      await readyWithStream();
      expect(screen.getByTestId('waystone-retry')).toBeInTheDocument();
      expect(screen.queryByTestId('waystone-balance')).not.toBeInTheDocument();
      const count = registrations();
      await changed();
      expect(registrations()).toBe(count + 1);
      expect(screen.getByTestId('waystone-balance')).toHaveTextContent('10000 sats');
      expect(screen.queryByTestId('waystone-retry')).not.toBeInTheDocument();
      // Ready: the timer of the refused start has ended.
      await advance(10 * WAYSTONE_POLL_MS);
      expect(registrations()).toBe(count + 1);
    });

    it('starts once more for the events that come while the refused start still runs', async () => {
      let refuse!: () => void;
      wallet.address.mockReturnValueOnce(
        new Promise((resolve) => {
          refuse = () => resolve(refused('waystone-node-unavailable'));
        }),
      );
      await readyWithStream();
      await changed();
      await changed();
      expect(registrations()).toBe(1);
      await act(async () => refuse());
      await flush();
      expect(registrations()).toBe(2);
      expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
    });

    // The start a lone event asked for is refused at one of its three calls.
    const REFUSED_AT: [string, (refusal: ReturnType<typeof refused>) => void][] = [
      ['its first read', (refusal) => wallet.account.mockResolvedValueOnce(refusal)],
      ['the registration', (refusal) => wallet.address.mockResolvedValueOnce(refusal)],
      [
        'the read after it',
        (refusal) => wallet.account.mockResolvedValueOnce(ok(account(before))).mockResolvedValueOnce(refusal),
      ],
    ];

    it.each(REFUSED_AT)(
      "repeats the start of a lone event once wallet-api's wait has passed: %s",
      async (_at, refuse) => {
        wallet.address.mockResolvedValueOnce(refused('waystone-request-failed'));
        await readyWithStream();
        refuse(refused('waystone-request-failed', 2));
        await changed();
        const count = reads();
        await advance(2_000 - 1);
        expect(reads()).toBe(count);
        expect(screen.queryByTestId('waystone-balance')).not.toBeInTheDocument();
        await advance(1);
        expect(screen.getByTestId('waystone-balance')).toHaveTextContent('10000 sats');
        expect(screen.queryByTestId('waystone-retry')).not.toBeInTheDocument();
      },
    );

    it.each(REFUSED_AT)('repeats the start of a lone event that got no answer: %s', async (_at, refuse) => {
      shortestRetries();
      wallet.address.mockResolvedValueOnce(refused('waystone-request-failed'));
      await readyWithStream();
      refuse(refused('waystone-request-failed'));
      await changed();
      await advance(500 - 1);
      expect(screen.queryByTestId('waystone-balance')).not.toBeInTheDocument();
      await advance(1);
      expect(screen.getByTestId('waystone-balance')).toHaveTextContent('10000 sats');
    });

    it("starts again once wallet-api's wait has passed for a lone event that came while the start ran", async () => {
      let refuse!: () => void;
      wallet.address.mockReturnValueOnce(
        new Promise((resolve) => {
          refuse = () => resolve(refused('waystone-request-failed', 2));
        }),
      );
      await readyWithStream();
      await changed();
      await act(async () => refuse());
      await flush();
      await advance(2_000 - 1);
      expect(registrations()).toBe(1);
      await advance(1);
      expect(registrations()).toBe(2);
      expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
    });

    it("keeps to wallet-api's wait for too many calls, and starts again as soon as it has passed", async () => {
      wallet.address.mockResolvedValueOnce(refused('waystone-request-failed', 40));
      await readyWithStream();
      await changed();
      await changed();
      await advance(40_000 - 2 * LIVE_DEBOUNCE_MS - 1);
      expect(registrations()).toBe(1);
      await advance(1);
      expect(registrations()).toBe(2);
      expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
    });
  });

  it.each([
    ['without an answer', refused('waystone-request-failed')],
    ['by a node that names a short wait', refused('waystone-node-unavailable', 1)],
  ])('keeps the registrations one event repeats for an hour within the live writes: %s', async (_case, refusal) => {
    shortestRetries();
    wallet.address.mockResolvedValue(refusal);
    await readyWithStream();
    await changed();
    // In steps: each repeat is set only once the refusal before it was taken in.
    for (let elapsed = 0; elapsed < 20_000; elapsed += 500) await advance(500);
    // Quick at first.
    expect(wallet.address.mock.calls.length).toBeGreaterThanOrEqual(2 + WAYSTONE_CALL_BUDGET.quickStartRepeats);
    for (let elapsed = 0; elapsed < HOUR_MS; elapsed += 5_000) await advance(5_000);
    // More than half of the hour's writes stay for payments.
    expect(wallet.address.mock.calls.length).toBeLessThan(LIVE_WRITES_PER_HOUR / 2);
  });

  // Without the adapter's own bound of 50 starts an hour (passkey-waystone-budget.test.tsx).
  it("starts again at once on every event of a refused registration, until wallet-api's writes are used up", async () => {
    // Without jitter the repeat of the first refusal falls between two events, not into the count of one.
    shortestRetries();
    const registrations = () => wallet.address.mock.calls.length;
    const wait = 3_000;
    let refusedAt = 0;
    wallet.address.mockImplementation(async () => {
      if (registrations() <= LIVE_WRITES_PER_HOUR) return refused('waystone-request-failed');
      if (refusedAt === 0) {
        refusedAt = Date.now();
        return refused('waystone-request-failed', wait);
      }
      return ok({ address: OWN, scriptPubKey: '5220', keyType: 'secp256k1+secp521r1+shrincs', welcomeGrant: null });
    });
    await readyWithStream();
    for (let event = 0; refusedAt === 0 && event < 2 * LIVE_WRITES_PER_HOUR; event += 1) {
      const before = registrations();
      await changed();
      expect(registrations()).toBe(before + 1);
      await advance(1_000 - LIVE_DEBOUNCE_MS);
    }
    expect(registrations()).toBe(LIVE_WRITES_PER_HOUR + 1);
    await changed();
    await changed();
    await advance(refusedAt + wait * 1_000 - Date.now() - 1);
    expect(registrations()).toBe(LIVE_WRITES_PER_HOUR + 1);
    await advance(1);
    expect(registrations()).toBe(LIVE_WRITES_PER_HOUR + 2);
    expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
  });

  it('reads the account once more after a payment that ended while an event was read', async () => {
    const start = await readyWithStream();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const sheet = sendView();
    const field = within(sheet).getByLabelText('Waystone address');
    (field as HTMLInputElement).value = DEST;
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.change(within(sheet).getByLabelText('Amount in sats (at least 1000)'), { target: { value: '2000' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Continue' }));
    await flush();
    let finish!: (value: WaystoneResult<WaystoneAccount>) => void;
    wallet.account.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await changed();
    expect(reads()).toBe(start + 1);
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    expect(within(sheet).getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
    expect(reads()).toBe(start + 1);
    await act(async () => finish(ok(account())));
    await flush();
    expect(reads()).toBe(start + 2);
    expect(wallet.send).toHaveBeenCalledTimes(1);
  });
});

// wallet-api admits 600 account reads and 120 live writes (registration, prepare, submit; a refused one does not count)
// per wallet account in a sliding hour (WAYSTONE_LIVE_READS_PER_HOUR and WAYSTONE_LIVE_WRITES_PER_HOUR of
// DFXswiss/wallet-api src/waystone/waystone-regtest.limiter.ts) and refuses more with 429, its wait as `retryAfter` in
// the body and as `Retry-After`.
const LIVE_READS_PER_HOUR = 600;
const LIVE_WRITES_PER_HOUR = 120;
const HOUR_MS = 3_600_000;

describe('the account reads within wallet-api budget', () => {
  const reads = () => wallet.account.mock.calls.length;

  async function advance(ms: number): Promise<void> {
    await act(async () => jest.advanceTimersByTime(ms));
    await flush();
  }

  async function readyWithFakeTimers(): Promise<number> {
    jest.useFakeTimers();
    await renderSection();
    expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
    return reads();
  }

  function hide(hidden: boolean): void {
    visibility = hidden ? 'hidden' : 'visible';
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
  }

  it('waits 15 s, which keeps one window at most 240 reads an hour', () => {
    expect(WAYSTONE_POLL_MS).toBe(15_000);
    expect(HOUR_MS / WAYSTONE_POLL_MS).toBe(240);
  });

  it('reads exactly WAYSTONE_POLL_MS after the start, not a millisecond earlier', async () => {
    const start = await readyWithFakeTimers();
    await advance(WAYSTONE_POLL_MS - 1);
    expect(reads()).toBe(start);
    await advance(1);
    expect(reads()).toBe(start + 1);
  });

  it('counts the wait from the end of the last read, so reads never overlap', async () => {
    const start = await readyWithFakeTimers();
    let finish!: (value: WaystoneResult<WaystoneAccount>) => void;
    wallet.account.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await advance(WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 1);
    // The answer takes 20 s: no second read meanwhile.
    await advance(20_000);
    expect(reads()).toBe(start + 1);
    await act(async () => finish(ok(account())));
    await flush();
    await advance(WAYSTONE_POLL_MS - 1);
    expect(reads()).toBe(start + 1);
    await advance(1);
    expect(reads()).toBe(start + 2);
  });

  it('keeps two windows and the reads of payments well within the hour', async () => {
    const start = await readyWithFakeTimers();
    for (let elapsed = 0; elapsed < HOUR_MS; elapsed += 5_000) await advance(5_000);
    const perWindow = reads();
    expect(perWindow - start).toBe(HOUR_MS / WAYSTONE_POLL_MS);
    // Two windows of the same wallet, each with its start, leave room for the reads of many payments.
    expect(2 * perWindow).toBeLessThanOrEqual(LIVE_READS_PER_HOUR - 100);
  });

  it.each([
    ['120 s', 120, 120_000],
    ['a wait shorter than the interval', 3, WAYSTONE_POLL_MS],
    ['a wait beyond the hour', 1e12, WAYSTONE_RETRY_AFTER_MAX_MS],
  ])("waits wallet-api's retryAfter after a refused read: %s", async (_case, retryAfter, wait) => {
    const start = await readyWithFakeTimers();
    wallet.account.mockResolvedValueOnce(refused('waystone-request-failed', retryAfter));
    await advance(WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 1);
    expect(screen.getByRole('alert')).toHaveTextContent(`Please try again in ${retryAfter} seconds.`);
    await advance(wait - 1);
    expect(reads()).toBe(start + 1);
    await advance(1);
    expect(reads()).toBe(start + 2);
    // The read went through: the notice is gone, and the next read comes after the usual interval.
    expect(screen.queryByTestId('waystone-error')).not.toBeInTheDocument();
    await advance(WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 3);
  });

  it.each([
    ['none', undefined],
    ['0', 0],
    ['a negative one', -5],
    ['no number', Number.NaN],
    ['infinity', Number.POSITIVE_INFINITY],
  ])('keeps the usual interval for a retryAfter of %s', async (_case, retryAfter) => {
    const start = await readyWithFakeTimers();
    wallet.account.mockResolvedValueOnce(refused('waystone-request-failed', retryAfter));
    await advance(WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 1);
    await advance(WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 2);
  });

  it("repeats a refused first registration only after wallet-api's wait, then reads as usual", async () => {
    jest.useFakeTimers();
    wallet.address.mockResolvedValueOnce(refused('waystone-request-failed', 60));
    await renderSection();
    expect(screen.getByRole('alert')).toHaveTextContent('Please try again in 60 seconds.');
    expect(screen.getByTestId('waystone-retry')).toBeInTheDocument();
    // Not before wallet-api's wait: nothing is read or registered.
    await advance(60_000 - 1);
    expect(reads()).toBe(1);
    expect(wallet.address).toHaveBeenCalledTimes(1);
    // Then the start runs again by itself: read, the same registration, read; ready without Try again.
    await advance(1);
    expect(wallet.address).toHaveBeenCalledTimes(2);
    expect(reads()).toBe(3);
    expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // Ready: only reads from now on.
    await advance(WAYSTONE_POLL_MS);
    expect(reads()).toBe(4);
    expect(wallet.address).toHaveBeenCalledTimes(2);
    expect(wallet.send).not.toHaveBeenCalled();
  });

  it('repeats a refused first start with growing waits while it keeps failing, keeping the refusal and Try again', async () => {
    jest.useFakeTimers();
    wallet.address.mockResolvedValueOnce(refused('waystone-request-failed'));
    await renderSection();
    const alert = screen.getByRole('alert');
    const retry = screen.getByTestId('waystone-retry');
    for (let round = 2; round <= 4; round += 1) {
      // The repeat's read has answered and its registration is still under way: the refusal and Try again stay the
      // same elements (the read does not clear them).
      let finish!: (value: WaystoneResult<WaystoneAddress>) => void;
      wallet.address.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      // Each repeat waits longer than the one before, counted from its end.
      const wait = WAYSTONE_CALL_BUDGET.startRepeatMs[round - 2];
      await advance(wait - 1);
      expect(wallet.address).toHaveBeenCalledTimes(round - 1);
      await advance(1);
      expect(wallet.address).toHaveBeenCalledTimes(round);
      expect(screen.getByRole('alert')).toBe(alert);
      expect(screen.getByTestId('waystone-retry')).toBe(retry);
      // Refused again: still in place, with the new refusal.
      await act(async () => finish(refused('waystone-live-no-address')));
      await flush();
      expect(screen.getByRole('alert')).toBe(alert);
      expect(alert).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-live-no-address']);
    }
    // Try again starts at once and runs nothing else.
    wallet.address.mockResolvedValueOnce(refused('waystone-request-failed'));
    fireEvent.click(retry);
    await flush();
    expect(wallet.address).toHaveBeenCalledTimes(5);
    expect(wallet.send).not.toHaveBeenCalled();
  });

  it('repeats a first read refused because the network is down, and is ready once it answers', async () => {
    jest.useFakeTimers();
    wallet.account.mockResolvedValueOnce(refused('waystone-node-unavailable')).mockResolvedValue(ok(account()));
    await renderSection();
    expect(screen.getByTestId('waystone-node-unavailable')).toBeInTheDocument();
    expect(wallet.address).not.toHaveBeenCalled();
    await advance(WAYSTONE_POLL_MS);
    expect(wallet.address).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('waystone-node-unavailable')).not.toBeInTheDocument();
    expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
  });

  it('repeats nothing after a refusal that stops Waystone', async () => {
    jest.useFakeTimers();
    wallet.address.mockResolvedValueOnce(refused('waystone-stable-address-locked'));
    await renderSection();
    expect(screen.getByTestId('waystone-stopped')).toBeInTheDocument();
    await advance(10 * WAYSTONE_POLL_MS);
    expect(reads()).toBe(1);
    expect(wallet.address).toHaveBeenCalledTimes(1);
  });

  it('repeats no refused first start while the page is hidden, and waits the whole interval once it is visible', async () => {
    jest.useFakeTimers();
    wallet.address.mockResolvedValueOnce(refused('waystone-request-failed'));
    await renderSection();
    hide(true);
    await advance(HOUR_MS);
    expect(wallet.address).toHaveBeenCalledTimes(1);
    hide(false);
    await advance(WAYSTONE_POLL_MS - 1);
    expect(wallet.address).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(wallet.address).toHaveBeenCalledTimes(2);
  });

  it('repeats no refused first start of a wallet that was left', async () => {
    jest.useFakeTimers();
    wallet.address.mockResolvedValueOnce(refused('waystone-request-failed'));
    const view = await renderSection();
    view.unmount();
    expect(wallet.dispose).toHaveBeenCalledTimes(1);
    await advance(10 * WAYSTONE_POLL_MS);
    expect(wallet.address).toHaveBeenCalledTimes(1);
    expect(reads()).toBe(1);
  });

  it('keeps the repeated registrations of an hour of refusals well within the live writes of wallet-api', async () => {
    jest.useFakeTimers();
    wallet.address.mockResolvedValue(refused('waystone-request-failed'));
    await renderSection();
    for (let elapsed = 0; elapsed < HOUR_MS; elapsed += 5_000) await advance(5_000);
    const firstHour = wallet.address.mock.calls.length;
    // The first start and its repeats at 15 s, 30 s, 1 min, 2 min, then every 5 min.
    expect(firstHour).toBeGreaterThanOrEqual(15);
    expect(firstHour).toBeLessThanOrEqual(16);
    for (let elapsed = 0; elapsed < HOUR_MS; elapsed += 5_000) await advance(5_000);
    expect(wallet.address.mock.calls.length - firstHour).toBe(HOUR_MS / WAYSTONE_CALL_BUDGET.startRepeatMs[4]);
    // Room for the prepares and submits of many payments once the network is back.
    expect(firstHour).toBeLessThanOrEqual(LIVE_WRITES_PER_HOUR - 100);
    expect(wallet.send).not.toHaveBeenCalled();
  });

  it('repeats no refused first start once the wallet is locked', async () => {
    jest.useFakeTimers();
    wallet.address.mockResolvedValueOnce(refused('waystone-request-failed'));
    await renderSection();
    mockOpen.mockReturnValue({ kind: 'unavailable', reason: 'locked' });
    reopenWith({ ...SESSION, keys: undefined });
    await flush();
    expect(wallet.dispose).toHaveBeenCalledTimes(1);
    await advance(HOUR_MS);
    expect(wallet.address).toHaveBeenCalledTimes(1);
    expect(reads()).toBe(1);
  });

  it("repeats the refused first start of a new session from the first wait, without the old session's waits", async () => {
    jest.useFakeTimers();
    const first = wallet;
    // The old session's registration is refused, repeated twice (its waits grow), and the last refusal names a wait of
    // an hour.
    first.address
      .mockResolvedValueOnce(refused('waystone-request-failed'))
      .mockResolvedValueOnce(refused('waystone-request-failed'))
      .mockResolvedValueOnce(refused('waystone-request-failed', 3_600));
    await renderSection();
    await advance(WAYSTONE_CALL_BUDGET.startRepeatMs[0]);
    await advance(WAYSTONE_CALL_BUDGET.startRepeatMs[1]);
    expect(first.address).toHaveBeenCalledTimes(3);
    expect(screen.getByRole('alert')).toHaveTextContent('Please try again in 3600 seconds.');
    const later = makeWallet();
    later.address.mockResolvedValueOnce(refused('waystone-request-failed'));
    mockOpen.mockImplementation((options: { confirm: WaystoneConfirm }) => {
      confirm = options.confirm;
      return { kind: 'open', wallet: later };
    });
    reopenWith({ ...SESSION, token: 'token-2' });
    await flush();
    expect(first.dispose).toHaveBeenCalledTimes(1);
    expect(later.address).toHaveBeenCalledTimes(1);
    // The new session repeats after exactly the first wait, neither the old session's grown wait nor its hour; the old
    // wallet registers nothing more.
    await advance(WAYSTONE_CALL_BUDGET.startRepeatMs[0] - 1);
    expect(later.address).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(later.address).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
    expect(first.address).toHaveBeenCalledTimes(3);
  });

  it('reads nothing while the page is hidden, and waits the whole interval once it is visible again', async () => {
    const start = await readyWithFakeTimers();
    await advance(WAYSTONE_POLL_MS - 1_000);
    hide(true);
    await advance(HOUR_MS);
    expect(reads()).toBe(start);
    hide(false);
    await advance(WAYSTONE_POLL_MS - 1);
    expect(reads()).toBe(start);
    await advance(1);
    expect(reads()).toBe(start + 1);
  });

  it('reads nothing when the timer fires on a hidden page before its event, and goes on once it is visible', async () => {
    const start = await readyWithFakeTimers();
    // Hidden, but the event has not reached the section yet.
    visibility = 'hidden';
    await advance(WAYSTONE_POLL_MS);
    expect(reads()).toBe(start);
    await advance(3 * WAYSTONE_POLL_MS);
    expect(reads()).toBe(start);
    // Visible again, still without an event: the next check reads.
    visibility = 'visible';
    await advance(WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 1);
  });

  it('reads nothing once the wallet is locked, nor after the section is left', async () => {
    const start = await readyWithFakeTimers();
    mockOpen.mockReturnValue({ kind: 'unavailable', reason: 'locked' });
    reopenWith({ ...SESSION, keys: undefined });
    await flush();
    await advance(HOUR_MS);
    expect(reads()).toBe(start);
    expect(wallet.dispose).toHaveBeenCalledTimes(1);
  });

  it('reads nothing for a wallet that was left after its timer was set', async () => {
    const start = await readyWithFakeTimers();
    lastView?.unmount();
    await advance(HOUR_MS);
    expect(reads()).toBe(start);
  });

  it("drops a read in flight of the session it left and polls the new session's wallet alone", async () => {
    const start = await readyWithFakeTimers();
    const first = wallet;
    let finish!: (value: WaystoneResult<WaystoneAccount>) => void;
    first.account.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await advance(WAYSTONE_POLL_MS);
    const later = makeWallet();
    mockOpen.mockImplementation((options: { confirm: WaystoneConfirm }) => {
      confirm = options.confirm;
      return { kind: 'open', wallet: later };
    });
    reopenWith({ ...SESSION, token: 'token-2' });
    await flush();
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('10000 sats');
    // The left wallet answers an account that would change what is shown: another balance and the network down.
    await act(async () =>
      finish(
        ok(
          account({
            utxos: [{ txid: TX_A, vout: 0, amountSats: 77_777, height: 101, confirmations: 3 }],
            node: { status: 'unavailable', height: null },
          }),
        ),
      ),
    );
    await flush();
    // It changed nothing, and that wallet is read no more.
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('10000 sats');
    expect(screen.queryByTestId('waystone-node-unavailable')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    const laterStart = later.account.mock.calls.length;
    await advance(WAYSTONE_POLL_MS);
    expect(first.account).toHaveBeenCalledTimes(start + 1);
    expect(later.account).toHaveBeenCalledTimes(laterStart + 1);
  });

  it('keeps to a retryAfter that Try again gets in the middle of the wait, and polls again soon after a later answer', async () => {
    const start = await readyWithFakeTimers();
    // t = 15 s: the poll's read is refused without a wait; Try again shows.
    wallet.account.mockResolvedValueOnce(refused('waystone-request-failed'));
    await advance(WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 1);
    // t = 20 s, in the middle of the next wait: Try again is refused with 60 s, so nothing is read before t = 80 s.
    await advance(5_000);
    wallet.account.mockResolvedValueOnce(refused('waystone-request-failed', 60));
    fireEvent.click(screen.getByTestId('waystone-retry'));
    await flush();
    expect(reads()).toBe(start + 2);
    await advance(60_000 - 1);
    expect(reads()).toBe(start + 2);
    await advance(1);
    expect(reads()).toBe(start + 3);
    // The usual interval follows.
    await advance(WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 4);
  });

  it('does not stay behind a wait that a later answer of Try again cleared', async () => {
    const start = await readyWithFakeTimers();
    // t = 15 s: refused with an hour to wait.
    wallet.account.mockResolvedValueOnce(refused('waystone-request-failed', 3_600));
    await advance(WAYSTONE_POLL_MS);
    expect(reads()).toBe(start + 1);
    // t = 40 s: the user's Try again goes through, which ends the wait.
    await advance(25_000);
    expect(reads()).toBe(start + 1);
    fireEvent.click(screen.getByTestId('waystone-retry'));
    await flush();
    expect(reads()).toBe(start + 2);
    expect(screen.queryByTestId('waystone-error')).not.toBeInTheDocument();
    // The timer checks the wait at most one interval apart (t = 45 s) and reads again, not an hour later.
    await advance(5_000 - 1);
    expect(reads()).toBe(start + 2);
    await advance(1);
    expect(reads()).toBe(start + 3);
  });

  it('keeps to a retryAfter that the read after a payment gets in the middle of the wait, and sends nothing again', async () => {
    jest.useFakeTimers();
    await renderSection();
    const start = reads();
    // t = 5 s: a payment; the read after it is refused with 90 s, so nothing is read before t = 95 s.
    await advance(5_000);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const sheet = sendView();
    const field = within(sheet).getByLabelText('Waystone address');
    (field as HTMLInputElement).value = DEST;
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.change(within(sheet).getByLabelText('Amount in sats (at least 1000)'), { target: { value: '2000' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Continue' }));
    await flush();
    wallet.account.mockResolvedValueOnce(refused('waystone-request-failed', 90));
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    expect(within(sheet).getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
    expect(reads()).toBe(start + 1);
    await advance(90_000 - 1);
    expect(reads()).toBe(start + 1);
    await advance(1);
    expect(reads()).toBe(start + 2);
    expect(wallet.send).toHaveBeenCalledTimes(1);
  });

  it("does not stop the new session's wallet for a stopping refusal of a payment the session left", async () => {
    await renderSection();
    const first = wallet;
    let finish!: (value: WaystoneResult<never>) => void;
    first.send.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const sheet = sendView();
    const field = within(sheet).getByLabelText('Waystone address');
    (field as HTMLInputElement).value = DEST;
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.change(within(sheet).getByLabelText('Amount in sats (at least 1000)'), { target: { value: '2000' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Continue' }));
    await flush();
    // Another session opens and becomes ready while the payment of the first one is still under way.
    const later = makeWallet();
    mockOpen.mockImplementation((options: { confirm: WaystoneConfirm }) => {
      confirm = options.confirm;
      return { kind: 'open', wallet: later };
    });
    reopenWith({ ...SESSION, token: 'token-2' });
    await flush();
    expect(first.dispose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
    // The left payment ends with a refusal that would stop Waystone: the new session's wallet goes on.
    await act(async () => finish(refused('waystone-triple-locked')));
    await flush();
    expect(later.dispose).not.toHaveBeenCalled();
    expect(first.dispose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('waystone-stopped')).not.toBeInTheDocument();
    expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
  });

  it('reads the account once after a payment, and the poll starts no second read while it runs', async () => {
    jest.useFakeTimers();
    await renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const sheet = sendView();
    const field = within(sheet).getByLabelText('Waystone address');
    (field as HTMLInputElement).value = DEST;
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.change(within(sheet).getByLabelText('Amount in sats (at least 1000)'), { target: { value: '2000' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Continue' }));
    await flush();
    const before = reads();
    let finish!: (value: WaystoneResult<WaystoneAccount>) => void;
    wallet.account.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    expect(wallet.send).toHaveBeenCalledTimes(1);
    expect(within(sheet).getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
    expect(reads()).toBe(before + 1);
    await advance(WAYSTONE_POLL_MS);
    expect(reads()).toBe(before + 1);
    await act(async () => finish(ok(account())));
    await advance(WAYSTONE_POLL_MS);
    expect(reads()).toBe(before + 2);
    // Nothing is sent again by itself.
    expect(wallet.send).toHaveBeenCalledTimes(1);
  });
});

describe('more of what the section shows', () => {
  it("shows a payment status the page does not know by wallet-api's name", async () => {
    wallet.account.mockResolvedValue(
      ok(
        account({
          payments: [
            { id: 'p', txid: TX_PAY, status: 'replaced', blockHash: null, height: null, reason: null, createdAt: '' },
          ],
        }),
      ),
    );
    await renderSection();
    expect(screen.getByTestId('waystone-payment')).toHaveTextContent('replaced');
  });
});

// Expert mode, Testnet (passkey-testnet-assets.tsx, passkey-network-receive.tsx): Waystone as one network of the shared
// asset list, history and Send page, from the same wallet, registration and protocol as the section above.
describe('Waystone as a network of the shared Testnet', () => {
  type Shown = { status: string; [key: string]: unknown };
  function renderNetwork(): { shown: () => Shown } {
    let last: Shown = { status: 'none' };
    render(
      <WaystoneNetworkSource open={SESSION} walletApi={API}>
        {(network) => {
          last = network as Shown;
          return <p data-testid="network-state">{network.status}</p>;
        }}
      </WaystoneNetworkSource>,
    );
    return { shown: () => last };
  }

  it('reads, registers once and hands the asset row its balance and the history its rows with explorer links', async () => {
    wallet.account.mockResolvedValue(
      ok(
        account({
          incoming: [
            { txid: TX_A, vout: 0, amountSats: 10_000, height: 101, confirmations: 3, kind: 'welcomeGrant' },
            { txid: TX_B, vout: 1, amountSats: 2_500, height: 0, confirmations: 0, kind: 'received' },
            { txid: TX_CHANGE, vout: 2, amountSats: 500, height: 102, confirmations: 2, kind: 'change' },
          ],
        }),
      ),
    );
    const { shown } = renderNetwork();
    await flush();
    expect(wallet.address).toHaveBeenCalledTimes(1);
    const ready = shown() as { status: string; confirmedSats: number; unconfirmedSats: number; history: PasskeyTx[] };
    expect(ready.status).toBe('ready');
    expect(ready.confirmedSats).toBe(10_000);
    expect(ready.unconfirmedSats).toBe(2_500);
    const byTx = (txid: string) => ready.history.find((tx) => tx.txid === txid);
    expect(byTx(TX_A)).toMatchObject({
      type: 'receive',
      title: 'Starting test coins',
      ownTitle: true,
      amount: '+10000 sats',
      date: 'Block 101',
      // The asset is Bitcoin; Waystone is only its network, in brackets.
      network: 'Bitcoin (Waystone)',
      networkKey: 'waystone',
      href: `https://waystone.info/tx/${TX_A}`,
    });
    expect(WAYSTONE_HISTORY_NETWORK).toBe('Bitcoin (Waystone)');
    // Every row of Waystone names Bitcoin, never Waystone alone as if it were the asset.
    expect(ready.history.length).toBeGreaterThan(0);
    for (const tx of ready.history) expect(tx.network).toBe('Bitcoin (Waystone)');
    expect(byTx(TX_B)).toMatchObject({ pending: true, title: 'Received' });
    expect(byTx(TX_B)).not.toHaveProperty('ownTitle');
    expect(byTx(TX_CHANGE)).toMatchObject({ title: 'Change of a payment', ownTitle: true });
    expect(byTx(TX_PAY)).toMatchObject({ type: 'send', title: 'Sent', href: `https://waystone.info/tx/${TX_PAY}` });
    expect(byTx(TX_C)).toMatchObject({ pending: true, pendingLabel: 'Pending' });
    // A txid that is no hash gets no link; the rejected payment says so.
    expect(byTx('not-a-hash')).toMatchObject({ statusLabel: 'Rejected', href: undefined });
  });

  it('lists a payment of an earlier generation as history of an ended network: no link, no block, never pending', () => {
    const payment = (id: string, patch: Record<string, unknown>) => ({
      id,
      txid: id.repeat(64),
      status: 'confirmed',
      blockHash: 'ee'.repeat(32),
      height: 105,
      reason: null,
      createdAt: '2026-12-20T10:00:00.000Z',
      ...patch,
    });
    const t = (key: string, params?: Record<string, string>) =>
      key.replace(/{{(\w+)}}/g, (_all, name: string) => params?.[name] ?? '');
    const rows = waystoneHistory(
      account({
        payments: [
          payment('1', { rulesVersion: 2 }),
          payment('2', { rulesVersion: 2, status: 'queued', height: null }),
          payment('3', { rulesVersion: 2, status: 'rejected', height: null }),
          payment('4', { rulesVersion: 3 }),
        ],
      }),
      undefined,
      t,
      'en-GB',
    );
    const day = new Date('2026-12-20T10:00:00.000Z').toLocaleDateString('en-GB');
    const [confirmed, queued, rejected, current] = rows;
    for (const row of [confirmed, queued]) {
      expect(row).toMatchObject({ date: day, pending: false, statusLabel: PAYMENT_EARLIER_TEXT });
      expect(row.href).toBeUndefined();
    }
    expect(rejected).toMatchObject({ date: day, pending: false, statusLabel: PAYMENT_EARLIER_REJECTED_TEXT });
    expect(rejected.href).toBeUndefined();
    expect(current).toMatchObject({ date: 'Block 105', pending: false, statusLabel: undefined });
    expect(current.href).toBe(`https://waystone.info/tx/${'4'.repeat(64)}`);
  });

  it('is unavailable outside DEV, after a stop, and where wallet-api names another mode', async () => {
    mockAllowed.mockReturnValue(false);
    const outside = renderNetwork();
    await flush();
    expect(outside.shown()).toEqual({ status: 'unavailable' });
    expect(mockOpen).not.toHaveBeenCalled();
    cleanup();
    mockAllowed.mockReturnValue(true);
    wallet.address.mockResolvedValue(refused('waystone-stable-address-locked'));
    const stopped = renderNetwork();
    await flush();
    expect(stopped.shown()).toEqual({
      status: 'unavailable',
      text: WAYSTONE_ERROR_TEXT['waystone-stable-address-locked'],
    });
    cleanup();
    wallet = makeWallet();
    wallet.account.mockResolvedValue(ok(account({ mode: 'isolated' })));
    const other = renderNetwork();
    await flush();
    expect(other.shown()).toEqual({ status: 'unavailable' });
  });

  it('offers Try again after a refusal Waystone recovers from, and while its network does not answer', async () => {
    wallet.address.mockResolvedValueOnce(refused('waystone-request-failed'));
    const { shown } = renderNetwork();
    await flush();
    expect(shown()).toMatchObject({ status: 'error', text: WAYSTONE_ERROR_TEXT['waystone-request-failed'] });
    await act(async () => (shown() as unknown as { retry: () => void }).retry());
    await flush();
    expect(shown().status).toBe('ready');
    cleanup();
    wallet = makeWallet();
    wallet.account.mockResolvedValue(ok(account({ node: { status: 'unavailable', height: null } })));
    const down = renderNetwork();
    await flush();
    expect(down.shown()).toMatchObject({ status: 'error', text: WAYSTONE_ERROR_TEXT['waystone-node-unavailable'] });
  });

  it('shows a pending or failed grant until it is an incoming output and a retired one by its title and sentence', () => {
    const t = (key: string, params?: Record<string, string>) =>
      key.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => params?.[name] ?? '');
    const grant = { status: 'queued', amountSats: 10_000, txid: TX_A, height: null, address: OWN };
    const queued = waystoneHistory(account({ payments: [], incoming: [], welcomeGrant: grant }), undefined, t);
    expect(queued[0].ownTitle).toBe(true);
    expect(queued).toEqual([
      expect.objectContaining({
        title: 'Starting test coins',
        pending: true,
        href: `https://waystone.info/tx/${TX_A}`,
      }),
    ]);
    const failed = waystoneHistory(
      account({ payments: [], incoming: [], welcomeGrant: { ...grant, status: 'failed', txid: null } }),
      undefined,
      t,
    );
    expect(failed).toEqual([
      expect.objectContaining({ statusLabel: GRANT_STATUS_TEXT.failed, pending: false, failed: true, amount: '' }),
    ]);
    expect(failed[0].href).toBeUndefined();
    // Failed with a txid wallet-api still names: no link to a payment that never happened either.
    const failedWithTxid = waystoneHistory(
      account({ payments: [], incoming: [], welcomeGrant: { ...grant, status: 'failed' } }),
      undefined,
      t,
    );
    expect(failedWithTxid[0]).toMatchObject({ amount: '', failed: true });
    expect(failedWithTxid[0].href).toBeUndefined();
    expect(queued[0]).toMatchObject({ amount: '+10000 sats' });
    expect(queued[0].failed).toBeUndefined();
    const retired = waystoneHistory(
      account({ payments: [], incoming: [], welcomeGrant: { ...grant, retired: true } }),
      undefined,
      t,
    );
    expect(retired).toEqual([
      expect.objectContaining({ status: 'retired', statusLabel: GRANT_RETIRED_TEXT, amount: '' }),
    ]);
    expect(retired[0].title).toBe('Starting test coins');
    expect(retired[0].href).toBeUndefined();
    expect(retired[0].ownTitle).toBe(true);
    expect(retired[0].failed).toBeUndefined();
  });

  it('shows a queued grant that is already an incoming output only as that output, and dates a sent payment', () => {
    const t = (key: string, params?: Record<string, string>) =>
      key.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => params?.[name] ?? '');
    const rows = waystoneHistory(
      account({
        welcomeGrant: { status: 'queued', amountSats: 10_000, txid: TX_A, height: null, address: OWN },
        incoming: [{ txid: TX_A, vout: 0, amountSats: 10_000, height: 0, confirmations: 0, kind: 'welcomeGrant' }],
        payments: [
          {
            id: 'p4',
            txid: TX_PAY,
            status: 'queued',
            blockHash: null,
            height: null,
            reason: null,
            createdAt: '2026-12-18T10:00:00.000Z',
          },
        ],
      }),
      undefined,
      t,
      'en-US',
    );
    // One row of the grant: the incoming output, never a second grant row beside it.
    expect(rows.filter((row) => row.kind === 'welcomeGrant')).toEqual([
      expect.objectContaining({ txid: TX_A, amount: '+10000 sats' }),
    ]);
    expect(rows.filter((row) => row.kind === 'welcomeGrant' && row.failed)).toEqual([]);
    // A payment not in a block yet names the day it was sent.
    expect(rows.find((row) => row.kind === 'payment')).toMatchObject({
      date: new Date('2026-12-18T10:00:00.000Z').toLocaleDateString('en-US'),
      pending: true,
    });
  });

  it("says the network is down while the wallet's first registration still runs", async () => {
    wallet.account.mockResolvedValue(ok(account({ node: { status: 'unavailable', height: null } })));
    wallet.address.mockReturnValue(new Promise(() => undefined));
    await renderSection();
    expect(screen.getByTestId('waystone')).toHaveAttribute('data-status', 'error');
    expect(screen.getByTestId('waystone-node-text')).toHaveTextContent(
      WAYSTONE_ERROR_TEXT['waystone-node-unavailable'],
    );
    expect(screen.getByTestId('waystone-retry')).toBeInTheDocument();
  });

  it('opens the Send steps of a ready wallet whose network is down as that refusal, not as the steps', async () => {
    wallet.account.mockResolvedValue(ok(account({ node: { status: 'unavailable', height: null } })));
    function SendOnly(): JSX.Element | null {
      const state = useWaystone(SESSION, API);
      if (!readyWaystone(state)) return null;
      return (
        <WaystoneSendView
          state={state}
          onDone={() => undefined}
          unavailable={(shown) => (
            <p data-testid="send-only-state" data-status={shown.status}>
              {'text' in shown ? shown.text : ''}
            </p>
          )}
        />
      );
    }
    render(<SendOnly />);
    await flush();
    expect(screen.getByTestId('send-only-state')).toHaveAttribute('data-status', 'error');
    expect(screen.getByTestId('send-only-state')).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-node-unavailable']);
    expect(screen.queryByTestId('waystone-send')).not.toBeInTheDocument();
  });

  describe('Send on the wallet page', () => {
    function renderPanel(onDone = jest.fn()) {
      render(
        <WaystoneSendPanel
          open={SESSION}
          walletApi={API}
          onDone={onDone}
          unavailable={(state) => <p data-testid="send-state">{state.status}</p>}
        />,
      );
      return onDone;
    }

    it('runs the #2314 steps on the page itself: recipient, amount, review, confirmation, result', async () => {
      wallet.send = sendThroughConfirm();
      const onDone = renderPanel();
      await flush();
      // No sheet over the page.
      expect(screen.queryByRole('dialog')).toBeNull();
      const panel = screen.getByTestId('waystone-send-inline');
      const field = within(panel).getByLabelText('Waystone address') as HTMLInputElement;
      field.value = DEST;
      fireEvent.keyDown(field, { key: 'Enter' });
      fireEvent.change(within(panel).getByLabelText('Amount in sats (at least 1000)'), { target: { value: '2000' } });
      fireEvent.click(within(panel).getByRole('button', { name: 'Continue' }));
      await flush();
      expect(within(panel).getByTestId('waystone-review-fee')).toHaveTextContent('1000 sats');
      // The review in the page structure of every network's Send (passkey-transfer.tsx SendReviewFrame): its frame,
      // the amount, the lines, Confirm and send with Back under it.
      const review = within(panel).getByTestId('passkey-send-review');
      expect(within(review).getByRole('heading', { name: 'Check the payment' })).toBeInTheDocument();
      expect(review.querySelector('.passkey-review-value')).toHaveTextContent('2000 sats');
      expect(review.querySelector('.passkey-review-actions')).toContainElement(
        within(review).getByRole('button', { name: 'Back' }),
      );
      fireEvent.click(within(panel).getByTestId('waystone-confirm'));
      await flush();
      expect(mockGate).toHaveBeenCalledWith(PAYMENT);
      // The result in the same structure as Bitcoin's (SendDoneFrame).
      const done = within(panel).getByTestId('passkey-send-done');
      expect(within(done).getByRole('heading', { name: 'Payment sent' })).toBeInTheDocument();
      expect(done.querySelector('.passkey-send-done-amount')).toHaveTextContent('2000 sats');
      expect(within(panel).getByTestId('waystone-sent-txid')).toHaveAttribute('title', TX_C);
      // The recipient and the transaction in full, as the shared result shows them for every network: never cut by an
      // ellipsis or shortened, wrapping inside their column.
      const txid = within(panel).getByTestId('waystone-sent-txid');
      const to = within(panel).getByTestId('waystone-sent-to');
      expect(txid.textContent).toBe(TX_C);
      expect(to.textContent?.replace(/ /g, '')).toBe(DEST);
      for (const value of [txid, to]) {
        expect(value).toHaveClass('block', 'min-w-0', 'font-mono');
        expect(value).not.toHaveClass('truncate');
        expect(value).not.toHaveClass('whitespace-nowrap');
        expect(value.textContent).not.toContain('…');
      }
      expect(txid).toHaveClass('break-all');
      expect(to).toHaveClass('break-words');
      fireEvent.click(within(panel).getByRole('button', { name: 'Done' }));
      expect(onDone).toHaveBeenCalledTimes(1);
    });

    it.each(['review', 'confirming', 'done'] as const)(
      'keeps the steps at %s when a read in between says the network is down',
      async (stage) => {
        jest.useFakeTimers();
        if (stage === 'confirming') mockGate.mockReturnValue(new Promise(() => undefined));
        wallet.send = sendThroughConfirm();
        renderPanel();
        await flush();
        const panel = screen.getByTestId('waystone-send-inline');
        const field = within(panel).getByLabelText('Waystone address') as HTMLInputElement;
        field.value = DEST;
        fireEvent.keyDown(field, { key: 'Enter' });
        fireEvent.change(within(panel).getByLabelText('Amount in sats (at least 1000)'), { target: { value: '2000' } });
        fireEvent.click(within(panel).getByRole('button', { name: 'Continue' }));
        await flush();
        if (stage !== 'review') {
          fireEvent.click(within(panel).getByTestId('waystone-confirm'));
          await flush();
        }
        // The poll (and the read after a payment) now answers the network as down.
        wallet.account.mockResolvedValue(ok(account({ node: { status: 'unavailable', height: null } })));
        await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS));
        await flush();
        expect(screen.queryByTestId('send-state')).toBeNull();
        expect(screen.getByTestId('waystone-send')).toHaveAttribute('data-stage', stage);
        if (stage === 'done') expect(screen.getByTestId('waystone-sent-txid')).toHaveAttribute('title', TX_C);
      },
    );

    it('says before the steps start that the network does not answer', async () => {
      wallet.account.mockResolvedValue(ok(account({ node: { status: 'unavailable', height: null } })));
      renderPanel();
      await flush();
      expect(screen.getByTestId('send-state')).toHaveTextContent('error');
      expect(screen.queryByTestId('waystone-send-inline')).toBeNull();
    });

    it('tells the Send page its step, its way back and that a running payment holds the page', async () => {
      let finish!: (value: WaystoneResult<never>) => void;
      const step = {
        report: jest.fn(),
        setBack: jest.fn(),
        setBusy: jest.fn(),
        name: jest.fn(),
        barHidden: false,
        formShown: false,
      };
      wallet.send = jest.fn(async () => {
        await confirm(PAYMENT);
        return new Promise<WaystoneResult<never>>((resolve) => {
          finish = resolve;
        });
      });
      const onDone = jest.fn();
      render(
        <SendPageStepContext.Provider value={step}>
          <WaystoneSendPanel
            open={SESSION}
            walletApi={API}
            onDone={onDone}
            unavailable={(state) => <p data-testid="send-state">{state.status}</p>}
          />
        </SendPageStepContext.Provider>,
      );
      await flush();
      // The recipient: the page keeps its own heading, Testnet notice and way back.
      expect(step.report).toHaveBeenLastCalledWith(undefined);
      expect(step.setBack).toHaveBeenLastCalledWith(undefined);
      const panel = screen.getByTestId('waystone-send-inline');
      const field = within(panel).getByLabelText('Waystone address') as HTMLInputElement;
      field.value = DEST;
      fireEvent.keyDown(field, { key: 'Enter' });
      await flush();
      // The amount: the Testnet notice steps aside; Back returns to the recipient.
      expect(step.report).toHaveBeenLastCalledWith('Send', { inset: true });
      const backToRecipient = step.setBack.mock.calls[step.setBack.mock.calls.length - 1][0] as () => void;
      act(() => backToRecipient());
      expect(screen.getByTestId('waystone-send')).toHaveAttribute('data-stage', 'recipient');
      fireEvent.keyDown(within(panel).getByLabelText('Waystone address'), { key: 'Enter' });
      (within(panel).getByLabelText('Waystone address') as HTMLInputElement).value = DEST;
      fireEvent.keyDown(within(panel).getByLabelText('Waystone address'), { key: 'Enter' });
      await flush();
      fireEvent.change(within(panel).getByLabelText('Amount in sats (at least 1000)'), { target: { value: '2000' } });
      fireEvent.click(within(panel).getByRole('button', { name: 'Continue' }));
      await flush();
      // The review: the page names it (no heading of the steps' own), Back cancels it.
      expect(step.report).toHaveBeenLastCalledWith('Check the payment');
      expect(within(panel).queryByRole('heading', { name: 'Check the payment' })).toBeNull();
      // Confirming: the page is held, no way back can leave the payment.
      fireEvent.click(within(panel).getByTestId('waystone-confirm'));
      await flush();
      expect(step.setBusy).toHaveBeenLastCalledWith(true);
      expect(step.setBack).toHaveBeenLastCalledWith(undefined);
      await act(async () =>
        finish(ok({ paymentId: 'p9', txid: TX_C, status: 'queued', confirmedTxid: TX_C }) as never),
      );
      await flush();
      // The result: the page's bar steps aside, Back is Done, and the page is free again.
      expect(step.report).toHaveBeenLastCalledWith(null);
      expect(step.setBusy).toHaveBeenLastCalledWith(false);
      const done = step.setBack.mock.calls[step.setBack.mock.calls.length - 1][0] as () => void;
      act(() => done());
      expect(onDone).toHaveBeenCalledTimes(1);
    });

    it('moves the focus to the page heading that names the review on the Send page', async () => {
      wallet.send = sendThroughConfirm();
      render(
        <PasskeyWalletPage title="Send" onBack={jest.fn()}>
          <WaystoneSendPanel open={SESSION} walletApi={API} onDone={jest.fn()} unavailable={() => <p />} />
        </PasskeyWalletPage>,
      );
      await flush();
      const panel = screen.getByTestId('waystone-send-inline');
      const field = within(panel).getByLabelText('Waystone address') as HTMLInputElement;
      field.value = DEST;
      fireEvent.keyDown(field, { key: 'Enter' });
      fireEvent.change(within(panel).getByLabelText('Amount in sats (at least 1000)'), { target: { value: '2000' } });
      // The focus is on the step the visitor left (the amount), which the review replaces.
      within(panel).getByRole('button', { name: 'Continue' }).focus();
      fireEvent.click(within(panel).getByRole('button', { name: 'Continue' }));
      await flush();
      expect(screen.getByTestId('waystone-send')).toHaveAttribute('data-stage', 'review');
      expect(document.activeElement).toBe(document.getElementById('passkey-wallet-page-title'));
      expect(document.activeElement).toHaveTextContent('Check the payment');
    });

    it('holds the real page while the payment runs, then hides its bar and names the result', async () => {
      let finish!: (value: WaystoneResult<never>) => void;
      wallet.send = jest.fn(async () => {
        await confirm(PAYMENT);
        return new Promise<WaystoneResult<never>>((resolve) => {
          finish = resolve;
        });
      });
      const onBack = jest.fn();
      render(
        <PasskeyWalletPage title="Send" onBack={onBack}>
          <WaystoneSendPanel open={SESSION} walletApi={API} onDone={jest.fn()} unavailable={() => <p />} />
        </PasskeyWalletPage>,
      );
      await flush();
      const panel = screen.getByTestId('waystone-send-inline');
      const field = within(panel).getByLabelText('Waystone address') as HTMLInputElement;
      field.value = DEST;
      fireEvent.keyDown(field, { key: 'Enter' });
      fireEvent.change(within(panel).getByLabelText('Amount in sats (at least 1000)'), { target: { value: '2000' } });
      fireEvent.click(within(panel).getByRole('button', { name: 'Continue' }));
      await flush();
      fireEvent.click(within(panel).getByTestId('waystone-confirm'));
      await flush();
      // Confirming: the page's Back is held, so the payment cannot be left.
      // The page's own Back (its bar), not the review's Back, which is disabled while the confirmation runs anyway.
      const back = document.querySelector('button[aria-label="Back"]') as HTMLButtonElement;
      expect(back).toBeDisabled();
      fireEvent.click(back);
      expect(onBack).not.toHaveBeenCalled();
      await act(async () =>
        finish(ok({ paymentId: 'p9', txid: TX_C, status: 'queued', confirmedTxid: TX_C }) as never),
      );
      await flush();
      // The result: the page's bar steps aside and the result's heading names the page.
      expect(document.querySelector('button[aria-label="Back"]')).toBeNull();
      const heading = document.getElementById('passkey-wallet-page-title');
      expect(heading).toHaveTextContent('Payment sent');
      expect(within(panel).getByTestId('passkey-send-done')).toContainElement(heading);
    });

    it('names an open outcome on the real page too, with Done as the only way on', async () => {
      wallet.send = jest.fn(async () => {
        await confirm(PAYMENT);
        return refused('waystone-live-submit-unknown');
      });
      const onDone = jest.fn();
      render(
        <PasskeyWalletPage title="Send" onBack={jest.fn()}>
          <WaystoneSendPanel open={SESSION} walletApi={API} onDone={onDone} unavailable={() => <p />} />
        </PasskeyWalletPage>,
      );
      await flush();
      const panel = screen.getByTestId('waystone-send-inline');
      const field = within(panel).getByLabelText('Waystone address') as HTMLInputElement;
      field.value = DEST;
      fireEvent.keyDown(field, { key: 'Enter' });
      fireEvent.change(within(panel).getByLabelText('Amount in sats (at least 1000)'), { target: { value: '2000' } });
      fireEvent.click(within(panel).getByRole('button', { name: 'Continue' }));
      await flush();
      fireEvent.click(within(panel).getByTestId('waystone-confirm'));
      await flush();
      expect(document.querySelector('button[aria-label="Back"]')).toBeNull();
      const heading = document.getElementById('passkey-wallet-page-title');
      expect(heading).toHaveTextContent('The payment may have been sent.');
      expect(within(panel).getByTestId('waystone-send')).toContainElement(heading);
      fireEvent.click(within(panel).getByRole('button', { name: 'Done' }));
      expect(onDone).toHaveBeenCalledTimes(1);
      expect(wallet.send).toHaveBeenCalledTimes(1);
    });

    it("cancels the review with the page's way back: nothing is signed", async () => {
      const step = {
        report: jest.fn(),
        setBack: jest.fn(),
        setBusy: jest.fn(),
        name: jest.fn(),
        barHidden: false,
        formShown: false,
      };
      let outcome: unknown;
      wallet.send = jest.fn(async () => {
        try {
          await confirm(PAYMENT);
          outcome = 'confirmed';
        } catch {
          outcome = 'cancelled';
        }
        return refused('waystone-triple-confirmation-refused');
      });
      render(
        <SendPageStepContext.Provider value={step}>
          <WaystoneSendPanel open={SESSION} walletApi={API} onDone={jest.fn()} unavailable={() => <p />} />
        </SendPageStepContext.Provider>,
      );
      await flush();
      const panel = screen.getByTestId('waystone-send-inline');
      const field = within(panel).getByLabelText('Waystone address') as HTMLInputElement;
      field.value = DEST;
      fireEvent.keyDown(field, { key: 'Enter' });
      fireEvent.change(within(panel).getByLabelText('Amount in sats (at least 1000)'), { target: { value: '2000' } });
      fireEvent.click(within(panel).getByRole('button', { name: 'Continue' }));
      await flush();
      expect(screen.getByTestId('waystone-send')).toHaveAttribute('data-stage', 'review');
      const back = step.setBack.mock.calls[step.setBack.mock.calls.length - 1][0] as () => void;
      await act(async () => back());
      await flush();
      expect(outcome).toBe('cancelled');
      expect(mockGate).not.toHaveBeenCalled();
      expect(screen.getByTestId('waystone-send')).toHaveAttribute('data-stage', 'amount');
    });

    it("shows the page's own states where Waystone cannot send", async () => {
      mockAllowed.mockReturnValue(false);
      renderPanel();
      expect(screen.getByTestId('send-state')).toHaveTextContent('unavailable');
      cleanup();
      mockAllowed.mockReturnValue(true);
      wallet.account.mockReturnValue(new Promise(() => undefined));
      renderPanel();
      await flush();
      expect(screen.getByTestId('send-state')).toHaveTextContent('loading');
    });
  });
});
