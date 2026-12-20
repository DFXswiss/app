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
import { setWaystoneReady } from '../components/home/wallet/passkey-waystone-entry';
import { SEND_RECIPIENT_TEXTS } from '../components/home/wallet/passkey-transfer';
import PasskeyWaystone, {
  PasskeyWaystoneChoice,
  GRANT_RETIRED_TEXT,
  GRANT_STATUS_TEXT,
  WAYSTONE_ERROR_TEXT,
  WAYSTONE_NETWORK_NAME,
  WAYSTONE_NOTES,
  WAYSTONE_POLL_MS,
  WAYSTONE_PROBE_RETRY_MS,
  WAYSTONE_RECIPIENT_TEXTS,
  WAYSTONE_RETRY_AFTER_MAX_MS,
  WAYSTONE_REVIEW_CANCELLED,
  WAYSTONE_CONFIRMATION_STATE_CHANGED,
  WAYSTONE_START_REPEAT_MS,
  WAYSTONE_VALUE_LABEL,
  WaystoneNetworkSource,
  WaystoneSendPanel,
  waystoneHistory,
} from '../components/home/wallet/passkey-waystone';
import type { PasskeyTx } from '../components/home/wallet/passkey-wallet-history';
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
const CONFIG = { families: {}, features: { waystoneRegtest: true } };
const API = { client: 'useWalletApi' };
const OWN = 'bcrt1zqpzry9x8gf2tvdw0s3jn54khce6mua7l';
// Only characters of the bech32 alphabet after the prefix (no b, i, o or 1).
const DEST = 'bcrt1zce6mua7lqpzry9x8gf2tvdw0s3jn54kh';
const TX_A = 'aa'.repeat(32);
const TX_B = 'bb'.repeat(32);
const TX_C = 'cc'.repeat(32);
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

async function renderSection(open: OpenPasskey = SESSION) {
  const view = render(<PasskeyWaystone open={open} walletApi={API} />);
  lastView = view;
  await flush();
  return view;
}

// The section rendered last, for another session or key ring.
function reopenWith(open: OpenPasskey): void {
  lastView?.rerender(<PasskeyWaystone open={open} walletApi={API} />);
}

// The network choice of a Receive or Send page for the open session.
function renderChoice(sheet: 'receive' | 'send', bitcoinLabel = 'Bitcoin') {
  return render(<PasskeyWaystoneChoice open={SESSION} walletApi={API} sheet={sheet} bitcoinLabel={bitcoinLabel} />);
}

let visibility: DocumentVisibilityState;
beforeAll(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});

beforeEach(() => {
  jest.useRealTimers();
  mockRealCopy.on = false;
  mockRecipientProps.current = undefined;
  act(() => setWaystoneReady(undefined));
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

  it('shows the neutral Waystone without a network name while the account is read', async () => {
    wallet.account.mockReturnValue(new Promise(() => undefined));
    await renderSection();
    expect(within(section()).getByRole('heading', { level: 2, name: 'Waystone' })).toBeInTheDocument();
    expect(screen.getByTestId('waystone-loading')).toHaveTextContent('Loading Waystone …');
    expect(screen.queryByTestId('waystone-network-name')).not.toBeInTheDocument();
    expect(screen.getByTestId('waystone-value-label')).toHaveTextContent(WAYSTONE_VALUE_LABEL);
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
    expect(screen.queryByText(WAYSTONE_NETWORK_NAME)).not.toBeInTheDocument();
  });
});

describe('the shared mode', () => {
  it('reads the account, registers the stable address, then names the official public test network', async () => {
    await renderSection();
    expect(wallet.account.mock.invocationCallOrder[0]).toBeLessThan(wallet.address.mock.invocationCallOrder[0]);
    expect(wallet.account).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('waystone-network-name')).toHaveTextContent(
      'Official public test network of waystone.info',
    );
    for (const line of WAYSTONE_NOTES) expect(screen.getByText(line)).toBeInTheDocument();
    expect(screen.getByText(/There is no public faucet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /faucet/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/regtest/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/offline demo/i)).not.toBeInTheDocument();
  });

  it("shows the balance of the coins only, confirmed and not yet confirmed apart, never wallet-api's sum", async () => {
    await renderSection();
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('10000 sats');
    expect(screen.getByTestId('waystone-balance-unconfirmed')).toHaveTextContent('plus 2500 sats not confirmed yet');
    expect(screen.queryByText(/999999/)).not.toBeInTheDocument();
    const coins = screen.getAllByTestId('waystone-coin');
    expect(coins[0]).toHaveTextContent('3 confirmations');
    expect(coins[1]).toHaveTextContent('Not confirmed yet');
  });

  it('shows no unconfirmed line without unconfirmed coins, and no coins or payments yet', async () => {
    wallet.account.mockResolvedValue(ok(account({ utxos: [], payments: [] })));
    await renderSection();
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('0 sats');
    expect(screen.queryByTestId('waystone-balance-unconfirmed')).not.toBeInTheDocument();
    expect(screen.getByText('No coins yet.')).toBeInTheDocument();
    expect(screen.getByText('No payments yet.')).toBeInTheDocument();
  });

  it('shows each payment with its status and links only a valid txid to waystone.info', async () => {
    await renderSection();
    const [confirmed, rejected, queued] = screen.getAllByTestId('waystone-payment');
    expect(confirmed).toHaveTextContent('Confirmed in block 105');
    expect(within(confirmed).getByRole('link')).toHaveAttribute('href', `https://waystone.info/tx/${TX_PAY}`);
    expect(within(confirmed).getByRole('link')).toHaveAttribute('rel', 'noopener noreferrer');
    expect(rejected).toHaveTextContent('Rejected');
    expect(rejected).toHaveTextContent('bad-txns');
    expect(within(rejected).queryByRole('link')).not.toBeInTheDocument();
    expect(queued).toHaveTextContent('Pending');
    expect(screen.getAllByTestId('waystone-coin-link')[0]).toHaveAttribute('href', `https://waystone.info/tx/${TX_A}`);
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
    const line = within(row).getByText('Rejected');
    expect(line.textContent).toBe('Rejected');
    expect(line.querySelector('span')).toBeNull();
  });

  it('shows the ready section without the starting test coins row where wallet-api names no grant', async () => {
    await renderSection();
    expect(screen.getByTestId('waystone-network-name')).toBeInTheDocument();
    expect(screen.getByTestId('waystone-balance')).toBeInTheDocument();
    expect(screen.queryByTestId('waystone-grant')).not.toBeInTheDocument();
    expect(screen.queryByText('Starting test coins')).not.toBeInTheDocument();
  });

  it('disables Receive and Send while the wallet is busy', async () => {
    const view = await renderSection();
    expect(screen.getByRole('button', { name: 'Receive' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    view.rerender(<PasskeyWaystone open={SESSION} walletApi={API} busy />);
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
    expect(screen.getByTestId('waystone-payment')).toHaveTextContent('Confirmed');
  });

  it.each([
    ['pending', '10000 sats are being prepared for this wallet.'],
    ['queued', '10000 sats were sent and wait for a block.'],
    ['confirmed', '10000 sats confirmed in block 104.'],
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
    if (status === 'failed') expect(row).toHaveTextContent('reserve empty');
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('0 sats');
    expect(within(row).queryByRole('link') !== null).toBe(status !== 'pending');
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
    // The status line holds only the state's sentence: no reason line below it.
    const line = within(row).getByText(GRANT_STATUS_TEXT.failed);
    expect(line.textContent).toBe(GRANT_STATUS_TEXT.failed);
    expect(line.querySelector('span')).toBeNull();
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
    view.rerender(<PasskeyWaystone open={{ ...SESSION, token: 'token-2' }} walletApi={API} />);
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
    expect(screen.getByTestId('waystone-network-name')).toBeInTheDocument();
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
    renderChoice('receive');
    expect(screen.getByRole('group', { name: 'Network' })).toBeInTheDocument();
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

describe('Receive', () => {
  it.each([
    ['copied', true, 'Address copied', 'text-dfxBlue-800'],
    ['refused', false, 'Clipboard is not available.', 'text-dfxRed-100'],
  ] as const)('says under the address whether it was %s', async (_case, written, text, colour) => {
    mockRealCopy.on = true;
    const clipboard = heldClipboard();
    await renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    const sheet = screen.getByRole('dialog', { name: 'Receive on Waystone' });
    const status = within(sheet).getByTestId('waystone-receive-copy-status');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Copy' }));
    expect(clipboard.writeText).toHaveBeenCalledWith(OWN);
    // While the write runs the line says nothing.
    expect(status).toBeEmptyDOMElement();
    await act(async () => clipboard.settle(written));
    await flush();
    expect(status).toHaveTextContent(text);
    expect(status).toHaveClass(colour);
    expect(status).toHaveAttribute('aria-live', 'polite');
  });

  it('shows the stable address with its QR code, copy and share', async () => {
    const share = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    await renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    const sheet = screen.getByRole('dialog', { name: 'Receive on Waystone' });
    expect(within(sheet).getByTestId('qr')).toHaveTextContent(OWN);
    expect(within(sheet).getByTestId('waystone-receive-address')).toHaveTextContent(OWN);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Copy' }));
    expect(mockCopy).toHaveBeenCalledWith(OWN, 'Address copied');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Share' }));
    expect(share).toHaveBeenCalledWith({ text: OWN });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    Reflect.deleteProperty(navigator, 'share');
  });
});

describe('Send', () => {
  async function toAmount(open: OpenPasskey = SESSION): Promise<HTMLElement> {
    await renderSection(open);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const sheet = screen.getByRole('dialog', { name: 'Send on Waystone' });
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
    const sheet = screen.getByRole('dialog', { name: 'Send on Waystone' });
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
    expect(review).toHaveTextContent(DEST);
    expect(review).toHaveTextContent('2000 sats');
    expect(within(sheet).getByTestId('waystone-review-fee')).toHaveTextContent('1000 sats');
    expect(review).toHaveTextContent('3000 sats');
    expect(review).toHaveTextContent('7000 sats');
    expect(review).toHaveTextContent(TX_C);
    expect(mockGate).not.toHaveBeenCalled();

    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    expect(mockWaystoneConfirmation).toHaveBeenCalledWith(SESSION);
    expect(mockGate).toHaveBeenCalledWith(PAYMENT);
    expect(within(sheet).getByRole('heading', { name: 'The payment is pending.' })).toBeInTheDocument();
    expect(within(sheet).getByTestId('waystone-sent-txid')).toHaveTextContent(TX_C);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Copy' }));
    expect(mockCopy).toHaveBeenCalledWith(TX_C, 'Transaction ID copied');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  // CONTRIBUTING.md "Password wallets are equal to PRF wallets": a password account (a passkey without PRF, its seed
  // opened with the wallet password) has the same unlocked key ring, from which the package derives the triple identity;
  // its payment is confirmed by the gate of that session, which is the session's passkey as for a PRF wallet (no PRF
  // output and no password are asked; only an e-mail account confirms with its password, wallet-client.ts).
  it('a password session opens the triple wallet with its key ring, registers and pays through its own gate', async () => {
    const password = { id: 'password-wallet' } as unknown as NonNullable<OpenPasskey['password']>;
    const passwordSession: OpenPasskey = {
      token: 'token-password',
      credentialId: 'cred-without-prf',
      bitcoinNetwork: 'regtest',
      keys: KEYS,
      password,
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
    expect(within(sheet).getByRole('heading', { name: 'The payment is pending.' })).toBeInTheDocument();
  });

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
    expect(within(sheet).getByRole('heading', { name: 'The payment is pending.' })).toBeInTheDocument();
    const status = within(sheet).getByTestId('waystone-sent-copy-status');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Copy' }));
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
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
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
    ['waystone-triple-txid-mismatch', 'amount'],
    ['waystone-live-submit-refused', 'amount'],
    ['waystone-live-utxo-locked', 'amount'],
    ['waystone-live-prepare-expired', 'amount'],
    ['waystone-live-prepare-used', 'amount'],
    ['waystone-live-prepare-mismatch', 'amount'],
    ['waystone-request-failed', 'amount'],
    ['waystone-prepare-stale', 'amount'],
    ['waystone-node-unavailable', 'amount'],
    ['waystone-live-no-address', 'amount'],
    ['failed', 'amount'],
  ] as const)('shows the refusal %s and goes back to the %s', async (code, step) => {
    wallet.send.mockResolvedValue(refused(code));
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    expect(within(sheet).getByTestId('waystone-send')).toHaveAttribute('data-stage', step);
    expect(within(sheet).getByRole('alert')).toHaveTextContent(WAYSTONE_ERROR_TEXT[code]);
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

  it('stops Waystone, with no other identity, when the key generation refuses the key type', async () => {
    wallet.account.mockResolvedValue(refused('waystone-triple-key-type'));
    await renderSection();
    expect(screen.getByTestId('waystone-stopped')).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-triple-key-type']);
    expect(screen.queryByTestId('waystone-retry')).not.toBeInTheDocument();
    expect(wallet.address).not.toHaveBeenCalled();
    expect(wallet.dispose).toHaveBeenCalledTimes(1);
    expect(mockOpen).toHaveBeenCalledTimes(1);
  });

  it('keeps the sheet open while the payment is checked, also on Escape, and shows its answer', async () => {
    let finish!: (value: WaystoneResult<never>) => void;
    wallet.send.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const sheet = await toAmount();
    amount(sheet, '2000');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Send on Waystone' })).toBeInTheDocument();
    await act(async () => finish(refused('waystone-live-submit-refused')));
    expect(within(sheet).getByRole('alert')).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-live-submit-refused']);
  });

  it('keeps the sheet open while the confirmation runs, also on Escape', async () => {
    mockGate.mockReturnValue(new Promise(() => undefined));
    const sheet = await toAmount();
    amount(sheet, '2000');
    await flush();
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    expect(within(sheet).getByRole('status')).toHaveTextContent('Waiting for your confirmation …');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Send on Waystone' })).toBeInTheDocument();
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
    expect(within(sheet).getByRole('heading', { name: 'The payment is pending.' })).toHaveFocus();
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
    const next = screen.getByRole('dialog', { name: 'Send on Waystone' });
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
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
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

describe('registration, reload and an earlier disposable address', () => {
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
    view.rerender(<PasskeyWaystone open={{ ...SESSION, keys: reloaded }} walletApi={API} />);
    await flush();
    expect(wallet.dispose).toHaveBeenCalledTimes(1);
    expect(mockOpen).toHaveBeenLastCalledWith(expect.objectContaining({ keys: reloaded }));
    expect(again.address).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('waystone-network-name')).toBeInTheDocument();
  });

  it('hides Waystone while the wallet is locked (no key ring), and the pages offer it no more', async () => {
    const view = await renderSection();
    mockOpen.mockReturnValue({ kind: 'unavailable', reason: 'locked' });
    view.rerender(<PasskeyWaystone open={{ ...SESSION, keys: undefined }} walletApi={API} />);
    await flush();
    expect(screen.queryByRole('region', { name: 'Waystone' })).not.toBeInTheDocument();
    renderChoice('send');
    expect(screen.queryByTestId('waystone-choice')).not.toBeInTheDocument();
  });

  it('registers the stable address first where the account still holds an earlier disposable one', async () => {
    wallet.account.mockResolvedValueOnce(refused('waystone-live-address-mismatch')).mockResolvedValue(ok(account()));
    await renderSection();
    expect(wallet.address).toHaveBeenCalledTimes(1);
    expect(wallet.account.mock.invocationCallOrder[0]).toBeLessThan(wallet.address.mock.invocationCallOrder[0]);
    expect(screen.getByTestId('waystone-network-name')).toHaveTextContent(WAYSTONE_NETWORK_NAME);
    expect(screen.queryByTestId('waystone-stopped')).not.toBeInTheDocument();
  });

  // Hard cut of 2026-12-20 (DEV only): an account whose stable address is still the earlier single-key one, with coins on
  // it, registers its triple address like any other earlier address. The coins of the earlier address stay behind: the
  // balance is only what wallet-api lists for the triple address, and the earlier grant shows as wallet-api names it,
  // never as a coin. Nothing of the earlier key is opened or offered.
  it('registers the triple address of an account whose earlier stable address still holds coins (hard cut)', async () => {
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
    // DFXswiss/wallet-api#231: until the triple address is registered, the account has no address, a balance of 0, no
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
    expect(screen.getByTestId('waystone-network-name')).toHaveTextContent(WAYSTONE_NETWORK_NAME);
    expect(screen.getByTestId('waystone-balance')).toHaveTextContent('0 sats');
    expect(screen.queryByTestId('waystone-coin')).not.toBeInTheDocument();
    expect(screen.queryByTestId('waystone-incoming-row')).not.toBeInTheDocument();
    // The consumed grant of the earlier address is no receipt of this one: its own sentence, no status, no link.
    const grant = screen.getByTestId('waystone-grant');
    expect(grant).toHaveAttribute('data-retired', 'true');
    expect(grant).toHaveTextContent(RETIRED_SENTENCE);
    expect(grant).not.toHaveTextContent('confirmed in block');
    expect(screen.queryByTestId('waystone-grant-link')).not.toBeInTheDocument();
  });

  // The sentence the section renders, as the catalogs translate it: a literal, so a constant that keeps an older text
  // (or loses its translations) fails here.
  const RETIRED_SENTENCE =
    'The one-time grant is linked to an earlier address of this wallet. No new grant is available.';

  it('renders the retired sentence that every catalog translates', () => {
    expect(GRANT_RETIRED_TEXT).toBe(RETIRED_SENTENCE);
    for (const language of ['de', 'fr', 'it']) {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const catalog = require(`../translations/languages/${language}.json`) as Record<string, Record<string, string>>;
      expect(catalog['screens/home'][RETIRED_SENTENCE]).toEqual(expect.any(String));
      expect(catalog['screens/home'][RETIRED_SENTENCE]).not.toBe(RETIRED_SENTENCE);
    }
  });

  // wallet-api#231 names a grant retired by its address alone, whatever its status: a grant superseded before it was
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
      const row = screen.getByTestId('waystone-grant');
      expect(row).toHaveAttribute('data-retired', 'true');
      expect(row).toHaveTextContent(`Starting test coins${RETIRED_SENTENCE}`);
      expect(row).not.toHaveTextContent('10000');
      expect(row).not.toHaveTextContent('superseded');
      expect(screen.queryByTestId('waystone-grant-link')).not.toBeInTheDocument();
      expect(screen.getByTestId('waystone-balance')).toHaveTextContent('0 sats');
    },
  );

  it('shows a grant that is not retired with its status and link, also where retired is no boolean true', async () => {
    const grant = {
      status: 'confirmed',
      amountSats: 10_000,
      address: OWN,
      txid: 'ee'.repeat(32),
      height: 120,
      confirmations: 3,
      reason: null,
      retired: 'true',
    };
    wallet.account.mockResolvedValue(ok(account({ welcomeGrant: grant })));
    await renderSection();
    const row = screen.getByTestId('waystone-grant');
    expect(row).not.toHaveAttribute('data-retired');
    expect(row).toHaveTextContent('10000 sats confirmed in block 120.');
    expect(screen.getByTestId('waystone-grant-link')).toBeInTheDocument();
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
    expect(Object.keys(fresh).sort()).toEqual(['api', 'config', 'confirm', 'keys']);
  });

  it('replaces nothing where wallet-api keeps another stable address (409): it stops and says why', async () => {
    wallet.account.mockResolvedValue(refused('waystone-live-address-mismatch'));
    wallet.address.mockResolvedValue(refused('waystone-stable-address-locked'));
    await renderSection();
    expect(screen.getByTestId('waystone-stopped')).toHaveTextContent(
      'The DFX server keeps another stable Waystone address for this wallet and does not replace it. Waystone stopped.',
    );
    expect(screen.queryByTestId('waystone-retry')).not.toBeInTheDocument();
    expect(screen.queryByTestId('waystone-network-name')).not.toBeInTheDocument();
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
    expect(rows[0]).toHaveTextContent('Confirmed in block 110');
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

  it('says nothing was received for an account without incoming outputs', async () => {
    await renderSection();
    expect(screen.getByText('Nothing received yet.')).toBeInTheDocument();
  });
});

describe('Waystone next to Bitcoin on the Receive and Send pages', () => {
  // The page's network choice for a session (the section of the home page marked it ready, or not).
  function readyFor(token: string | undefined): void {
    act(() => setWaystoneReady(token));
  }

  async function chooseWaystone(): Promise<void> {
    fireEvent.click(within(screen.getByRole('group', { name: 'Network' })).getByRole('button', { name: 'Waystone' }));
    await flush();
  }

  it('verifies the session itself on a page opened before the home section, and offers Waystone then', async () => {
    renderChoice('receive');
    expect(screen.queryByTestId('waystone-choice')).not.toBeInTheDocument();
    await flush();
    expect(wallet.address).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('group', { name: 'Network' })).toBeInTheDocument();
    // The check ends its use of the wallet once the mark is set.
    expect(wallet.dispose).toHaveBeenCalledTimes(1);
  });

  it('tries the check of a page opened directly again after a refusal that does not stop, and then offers Waystone', async () => {
    jest.useFakeTimers();
    wallet.account.mockResolvedValueOnce(refused('waystone-request-failed')).mockResolvedValue(ok(account()));
    renderChoice('send');
    await flush();
    expect(screen.queryByTestId('waystone-choice')).not.toBeInTheDocument();
    await act(async () => jest.advanceTimersByTime(WAYSTONE_PROBE_RETRY_MS[0] - 1));
    expect(wallet.account).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(1));
    await flush();
    expect(screen.getByRole('group', { name: 'Network' })).toBeInTheDocument();
  });

  it('tries the check at most a few times per session, and a new session counts anew', async () => {
    jest.useFakeTimers();
    wallet.account.mockResolvedValue(refused('waystone-node-unavailable'));
    const view = renderChoice('receive');
    await flush();
    for (const wait of WAYSTONE_PROBE_RETRY_MS) {
      await act(async () => jest.advanceTimersByTime(wait));
      await flush();
    }
    const tries = wallet.account.mock.calls.length;
    expect(tries).toBe(1 + WAYSTONE_PROBE_RETRY_MS.length);
    await act(async () => jest.advanceTimersByTime(10 * WAYSTONE_PROBE_RETRY_MS[WAYSTONE_PROBE_RETRY_MS.length - 1]));
    await flush();
    expect(wallet.account).toHaveBeenCalledTimes(tries);
    expect(screen.queryByTestId('waystone-choice')).not.toBeInTheDocument();
    // Another session: its own check and its own tries.
    view.rerender(
      <PasskeyWaystoneChoice
        open={{ ...SESSION, token: 'token-2' }}
        walletApi={API}
        sheet="receive"
        bitcoinLabel="Bitcoin"
      />,
    );
    await flush();
    await act(async () => jest.advanceTimersByTime(WAYSTONE_PROBE_RETRY_MS[0]));
    await flush();
    expect(wallet.account).toHaveBeenCalledTimes(tries + 2);
  });

  it('ends the wait of the check when the page is left', async () => {
    jest.useFakeTimers();
    wallet.account.mockResolvedValue(refused('waystone-request-failed'));
    const view = renderChoice('send');
    await flush();
    view.unmount();
    await act(async () => jest.advanceTimersByTime(WAYSTONE_PROBE_RETRY_MS[0]));
    expect(wallet.account).toHaveBeenCalledTimes(1);
  });

  it('becomes ready in the page sheet on Try again after the read that follows the registration failed', async () => {
    readyFor(SESSION.token);
    wallet.account
      .mockResolvedValueOnce(ok(account()))
      .mockResolvedValueOnce(refused('waystone-request-failed'))
      .mockResolvedValue(ok(account()));
    renderChoice('receive');
    await chooseWaystone();
    const dialog = screen.getByRole('dialog', { name: 'Receive on Waystone' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    await flush();
    const ready = screen.getByRole('dialog', { name: 'Receive on Waystone' });
    expect(within(ready).getByTestId('waystone-receive-address')).toHaveTextContent(OWN);
    expect(wallet.address).toHaveBeenCalledTimes(2);
  });

  it('offers nothing where the page cannot verify the shared mode', async () => {
    wallet.account.mockResolvedValue(ok(account({ mode: 'isolated' })));
    renderChoice('send');
    await flush();
    expect(screen.queryByTestId('waystone-choice')).not.toBeInTheDocument();
    expect(wallet.address).not.toHaveBeenCalled();
  });

  it('shows the page own Bitcoin as the current network, no control, and Waystone as the choice', async () => {
    await renderSection();
    renderChoice('send', 'Bitcoin Regtest');
    const group = screen.getByRole('group', { name: 'Network' });
    expect(within(group).getByText('Bitcoin Regtest')).toHaveAttribute('aria-current', 'true');
    expect(within(group).queryByRole('button', { name: 'Bitcoin Regtest' })).not.toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'Waystone' })).toHaveAttribute('aria-pressed', 'false');
    await chooseWaystone();
    expect(within(group).getByText('Bitcoin Regtest')).not.toHaveAttribute('aria-current');
    expect(within(group).getByRole('button', { name: 'Waystone' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('offers it only on DEV, and opens nothing elsewhere', () => {
    readyFor(SESSION.token);
    mockAllowed.mockReturnValue(false);
    renderChoice('send');
    expect(screen.queryByRole('group', { name: 'Network' })).not.toBeInTheDocument();
    expect(mockOpen).not.toHaveBeenCalled();
  });

  it.each([
    ['receive', 'Receive on Waystone'],
    ['send', 'Send on Waystone'],
  ] as const)('opens the %s sheet on the page itself, and closing it returns to the page', async (sheet, title) => {
    readyFor(SESSION.token);
    renderChoice(sheet);
    await chooseWaystone();
    const dialog = screen.getByRole('dialog', { name: title });
    expect(dialog).toBeInTheDocument();
    if (sheet === 'receive') expect(within(dialog).getByTestId('waystone-receive-address')).toHaveTextContent(OWN);
    else expect(within(dialog).getByLabelText('Waystone address')).toBeInTheDocument();
    // The page's Waystone wallet registers the same stable address again, as every open does.
    expect(wallet.address).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Network' })).toBeInTheDocument();
    expect(wallet.dispose).toHaveBeenCalledTimes(1);
  });

  it('says it is loading until the wallet answers', async () => {
    readyFor(SESSION.token);
    wallet.account.mockReturnValue(new Promise(() => undefined));
    renderChoice('receive');
    await chooseWaystone();
    expect(within(screen.getByRole('dialog', { name: 'Receive on Waystone' })).getByRole('status')).toHaveTextContent(
      'Loading Waystone …',
    );
  });

  it('shows a refused read in the sheet with Try again', async () => {
    readyFor(SESSION.token);
    wallet.account.mockResolvedValueOnce(refused('waystone-request-failed'));
    renderChoice('send');
    await chooseWaystone();
    const dialog = screen.getByRole('dialog', { name: 'Send on Waystone' });
    expect(within(dialog).getByRole('alert')).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-request-failed']);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    await flush();
    expect(screen.getByRole('dialog', { name: 'Send on Waystone' })).toBeInTheDocument();
    expect(screen.getByLabelText('Waystone address')).toBeInTheDocument();
  });

  it('says in the sheet when the Waystone network cannot be reached, and Try again opens it', async () => {
    readyFor(SESSION.token);
    wallet.account.mockResolvedValueOnce(refused('waystone-node-unavailable'));
    renderChoice('send');
    await chooseWaystone();
    const dialog = screen.getByRole('dialog', { name: 'Send on Waystone' });
    expect(within(dialog).getByRole('alert')).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-node-unavailable']);
    expect(within(dialog).queryByLabelText('Waystone address')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    await flush();
    expect(screen.getByLabelText('Waystone address')).toBeInTheDocument();
  });

  it('says why when Waystone stopped while the sheet was open', async () => {
    readyFor(SESSION.token);
    wallet.address.mockResolvedValue(refused('waystone-triple-locked'));
    renderChoice('send');
    await chooseWaystone();
    expect(within(screen.getByRole('dialog', { name: 'Send on Waystone' })).getByRole('alert')).toHaveTextContent(
      WAYSTONE_ERROR_TEXT['waystone-triple-locked'],
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    // Stopped: the page offers it no more.
    expect(screen.queryByRole('group', { name: 'Network' })).not.toBeInTheDocument();
  });

  it('says Waystone is not offered where the account names another mode', async () => {
    readyFor(SESSION.token);
    wallet.account.mockResolvedValue(ok(account({ mode: 'isolated' })));
    renderChoice('receive');
    await chooseWaystone();
    expect(within(screen.getByRole('dialog', { name: 'Receive on Waystone' })).getByRole('alert')).toHaveTextContent(
      WAYSTONE_ERROR_TEXT['waystone-triple-unavailable'],
    );
  });

  it('offers it no more once Waystone stopped on the home page', async () => {
    wallet.account
      .mockResolvedValueOnce(ok(account()))
      .mockResolvedValueOnce(ok(account()))
      .mockResolvedValue(refused('waystone-triple-locked'));
    jest.useFakeTimers();
    await renderSection();
    await act(async () => jest.advanceTimersByTime(WAYSTONE_POLL_MS));
    renderChoice('send');
    await flush();
    expect(screen.queryByTestId('waystone-choice')).not.toBeInTheDocument();
  });

  it('keeps one mark and tells the pages of a change only', async () => {
    wallet.account.mockResolvedValue(ok(account({ mode: 'isolated' })));
    readyFor('a');
    readyFor('a');
    renderChoice('send');
    await flush();
    expect(screen.queryByTestId('waystone-choice')).not.toBeInTheDocument();
    readyFor(SESSION.token);
    expect(screen.getByTestId('waystone-choice')).toBeInTheDocument();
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
    view.rerender(<PasskeyWaystone open={{ ...SESSION, token: 'token-2' }} walletApi={API} />);
    await flush();
    await act(async () => finishAccount(ok(account())));
    expect(first.address).not.toHaveBeenCalled();
    // The second wallet registers; another session again before its answer: that answer is dropped too.
    expect(second.address).toHaveBeenCalledTimes(1);
    view.rerender(<PasskeyWaystone open={{ ...SESSION, token: 'token-3' }} walletApi={API} />);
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
    expect(screen.getByTestId('waystone-network-name')).toBeInTheDocument();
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
    view.rerender(<PasskeyWaystone open={{ ...SESSION, token: 'token-2' }} walletApi={API} />);
    await flush();
    await act(async () => finishRead(ok(account({ mode: 'isolated' }))));
    // The old read changed nothing: the new wallet is still loading, not hidden.
    expect(screen.getByTestId('waystone-loading')).toBeInTheDocument();
  });
});

// wallet-api admits 600 account reads and 120 live writes (registration, prepare, submit; counted also when refused)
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
      const wait = WAYSTONE_START_REPEAT_MS[round - 2];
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
    expect(wallet.address.mock.calls.length - firstHour).toBe(HOUR_MS / WAYSTONE_START_REPEAT_MS[4]);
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
    await advance(WAYSTONE_START_REPEAT_MS[0]);
    await advance(WAYSTONE_START_REPEAT_MS[1]);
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
    await advance(WAYSTONE_START_REPEAT_MS[0] - 1);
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
    const sheet = screen.getByRole('dialog', { name: 'Send on Waystone' });
    const field = within(sheet).getByLabelText('Waystone address');
    (field as HTMLInputElement).value = DEST;
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.change(within(sheet).getByLabelText('Amount in sats (at least 1000)'), { target: { value: '2000' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Continue' }));
    await flush();
    wallet.account.mockResolvedValueOnce(refused('waystone-request-failed', 90));
    fireEvent.click(within(sheet).getByTestId('waystone-confirm'));
    await flush();
    expect(within(sheet).getByRole('heading', { name: 'The payment is pending.' })).toBeInTheDocument();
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
    const sheet = screen.getByRole('dialog', { name: 'Send on Waystone' });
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
    const sheet = screen.getByRole('dialog', { name: 'Send on Waystone' });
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
    expect(within(sheet).getByRole('heading', { name: 'The payment is pending.' })).toBeInTheDocument();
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

  it('offers no Share where the browser has none, and stays quiet when sharing is refused', async () => {
    await renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    expect(within(screen.getByRole('dialog')).queryByRole('button', { name: 'Share' })).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });

    const share = jest.fn().mockRejectedValue(new Error('AbortError'));
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
      await act(async () => {
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Share' }));
      });
      expect(share).toHaveBeenCalledWith({ text: OWN });
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    } finally {
      Reflect.deleteProperty(navigator, 'share');
    }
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
      amount: '+10000 sats',
      date: 'Block 101',
      network: 'Waystone',
      networkKey: 'waystone',
      href: `https://waystone.info/tx/${TX_A}`,
    });
    expect(byTx(TX_B)).toMatchObject({ pending: true, title: 'Received' });
    expect(byTx(TX_PAY)).toMatchObject({ type: 'send', title: 'Sent', href: `https://waystone.info/tx/${TX_PAY}` });
    expect(byTx(TX_C)).toMatchObject({ pending: true, pendingLabel: 'Pending' });
    // A txid that is no hash gets no link; the rejected payment says so.
    expect(byTx('not-a-hash')).toMatchObject({ statusLabel: 'Rejected', href: undefined });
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

  it('shows a pending or failed welcome grant in the history until it is an incoming output, a retired one never', () => {
    const t = (key: string, params?: Record<string, string>) =>
      key.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => params?.[name] ?? '');
    const grant = { status: 'queued', amountSats: 10_000, txid: TX_A, height: null, address: OWN };
    const queued = waystoneHistory(account({ payments: [], incoming: [], welcomeGrant: grant }), undefined, t);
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
    expect(failed).toEqual([expect.objectContaining({ statusLabel: GRANT_STATUS_TEXT.failed, pending: false })]);
    const retired = waystoneHistory(
      account({ payments: [], incoming: [], welcomeGrant: { ...grant, retired: true } }),
      undefined,
      t,
    );
    expect(retired.filter((tx) => tx.title === 'Starting test coins')).toEqual([]);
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
      fireEvent.click(within(panel).getByTestId('waystone-confirm'));
      await flush();
      expect(mockGate).toHaveBeenCalledWith(PAYMENT);
      expect(within(panel).getByTestId('waystone-sent-txid')).toHaveTextContent(TX_C);
      fireEvent.click(within(panel).getByRole('button', { name: 'Done' }));
      expect(onDone).toHaveBeenCalledTimes(1);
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
