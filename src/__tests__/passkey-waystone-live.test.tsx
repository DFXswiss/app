// The live regtest wallet section of /wallet/waystone with the adapter's live wallet replaced by a controllable
// session: this covers the section's own states. The adapter (util/waystone-experiment.ts) is tested in
// waystone-experiment.test.ts; the run against wallet-api and a regtest node is packages#376's live harness.
const mockOpenLive = jest.fn();
const mockLiveApiAvailable = jest.fn();
const mockKeyTypes = jest.fn();
const mockLoadedConfig = jest.fn();
const mockCopy = jest.fn();

jest.mock('../util/waystone-experiment', () => ({
  openWaystoneLiveWallet: (api: unknown, keyType: string, config: unknown) => mockOpenLive(api, keyType, config),
  waystoneLiveApiAvailable: (api: unknown) => mockLiveApiAvailable(api),
  waystoneDemoKeyTypes: () => mockKeyTypes(),
}));
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({
  loadedWalletConfig: () => mockLoadedConfig(),
}));
jest.mock('../hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: mockCopy, isCopying: false }) }));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import PasskeyWaystoneLive, {
  keyTypeLabel,
  WAYSTONE_LIVE_ERROR_TEXT,
  WAYSTONE_LIVE_INTRO,
  WAYSTONE_LIVE_INTRO_SHARED,
  WAYSTONE_LIVE_LABEL,
  WAYSTONE_LIVE_MIN_SATS,
  WAYSTONE_LIVE_NO_FAUCET,
  WAYSTONE_LIVE_OPERATOR_COINS,
  WAYSTONE_LIVE_POLL_MS,
  WAYSTONE_LIVE_TITLE,
  waystoneExplorer,
  waystoneFaucetAvailable,
  waystoneLiveMode,
} from '../components/home/wallet/passkey-waystone-live';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import type {
  WaystoneLiveAccount,
  WaystoneLiveErrorCode,
  WaystoneLiveResult,
  WaystoneLiveSession,
} from '../util/waystone-experiment';

const t = (key: string, params?: Record<string, string>) =>
  key.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => params?.[name] ?? '');

const PRF_SESSION: OpenPasskey = { token: 'prf-token', credentialId: 'cred-1', bitcoinNetwork: 'regtest' };
// A password account: it has no PRF key ring; the live wallet uses keys of its own and needs none of the wallet.
const PASSWORD_SESSION = { token: 'password-token', bitcoinNetwork: 'regtest', password: {} } as unknown as OpenPasskey;
const CONFIG = { families: {}, features: { waystoneRegtest: true } };
const API = { client: 'useWalletApi' };
const ADDRESS = { address: 'bcrt1zqp2mrtestaddress0', scriptPubKey: '5220ab', keyType: 'secp521r1' };
// Only characters of the bech32 alphabet after the prefix.
const DESTINATION = 'bcrt1zqpzry9x8gf2tvdw0s3jn54khce6mua7l';
const EXPLORER = 'http://127.0.0.1:3002/';

function account(patch: Partial<WaystoneLiveAccount> = {}): WaystoneLiveAccount {
  return {
    address: ADDRESS.address,
    keyType: 'secp521r1',
    balanceSats: 150_000,
    utxos: [{ txid: 'aa'.repeat(32), vout: 1, amountSats: 150_000, height: 101, confirmations: 3 }],
    faucet: {
      available: true,
      remaining: 2,
      nextAt: null,
      requests: [
        {
          id: 'f1',
          status: 'paid',
          txid: 'aa'.repeat(32),
          blockHash: 'bb'.repeat(32),
          height: 101,
          reason: null,
          createdAt: '2026-12-18T10:00:00.000Z',
        },
      ],
    },
    payments: [
      {
        id: 'p1',
        txid: 'cc'.repeat(32),
        status: 'confirmed',
        blockHash: 'dd'.repeat(32),
        height: 103,
        reason: null,
        createdAt: '2026-12-18T10:05:00.000Z',
      },
      {
        id: 'p2',
        txid: 'ee'.repeat(32),
        status: 'rejected',
        blockHash: null,
        height: null,
        reason: 'bad-txns-inputs-missingorspent',
        createdAt: '2026-12-18T10:06:00.000Z',
      },
      {
        id: 'p3',
        txid: 'ff'.repeat(32),
        status: 'queued',
        blockHash: null,
        height: null,
        reason: null,
        createdAt: '2026-12-18T10:07:00.000Z',
      },
    ],
    node: { status: 'ok', height: 103 },
    explorerUrl: EXPLORER,
    // The mode of the live path and `faucet.available` (DFXswiss/wallet-api#211; not in the installed types yet): the
    // regtest node of the environment with its faucet.
    mode: 'isolated',
    ...patch,
  } as WaystoneLiveAccount;
}

// The account answer in another mode (`missing` leaves the field out), with the explorer given.
function inMode(mode: unknown, explorerUrl: string | null = EXPLORER): WaystoneLiveAccount {
  const { mode: _isolated, ...rest } = account({ explorerUrl }) as WaystoneLiveAccount & { mode?: unknown };
  return (mode === 'missing' ? rest : { ...rest, mode }) as WaystoneLiveAccount;
}

// The account answer in a mode with `faucet.available` as given (`missing` leaves it out).
function withFaucet(mode: unknown, available: unknown): WaystoneLiveAccount {
  const answer = inMode(mode);
  const { available: _given, ...faucet } = answer.faucet as WaystoneLiveAccount['faucet'] & { available?: unknown };
  const changed = available === 'missing' ? faucet : { ...faucet, available };
  return { ...answer, faucet: changed } as WaystoneLiveAccount;
}

const ok = <T,>(value: T): WaystoneLiveResult<T> => ({ kind: 'ok', value });
const refused = (code: WaystoneLiveErrorCode, retryAfter?: number) =>
  retryAfter === undefined ? { kind: 'error' as const, code } : { kind: 'error' as const, code, retryAfter };

type MockSession = { [K in keyof WaystoneLiveSession]: jest.Mock };

function liveSession(): MockSession {
  return {
    address: jest.fn().mockResolvedValue(ok(ADDRESS)),
    faucet: jest.fn().mockResolvedValue(ok({ requestId: 'f2', status: 'queued' })),
    account: jest.fn().mockResolvedValue(ok(account())),
    send: jest.fn().mockResolvedValue(ok({ paymentId: 'p9', txid: '99'.repeat(32), status: 'queued' })),
    dispose: jest.fn(),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

let sessions: MockSession[];
let visibility: DocumentVisibilityState;

function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let step = 0; step < 10; step += 1) await Promise.resolve();
  });
}

async function renderLive(open: OpenPasskey | null = PRF_SESSION) {
  const view = render(<PasskeyWaystoneLive open={open ?? undefined} walletApi={API} t={t} />);
  await flush();
  return view;
}

const current = () => sessions[sessions.length - 1];
const section = () => screen.getByRole('region', { name: WAYSTONE_LIVE_TITLE });

beforeAll(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});

beforeEach(() => {
  jest.clearAllMocks();
  visibility = 'visible';
  sessions = [];
  mockOpenLive.mockImplementation(() => {
    const session = liveSession();
    sessions.push(session);
    return session;
  });
  mockLiveApiAvailable.mockReturnValue(true);
  mockKeyTypes.mockReturnValue(['secp521r1', 'secp256k1+secp521r1']);
  mockLoadedConfig.mockReturnValue(CONFIG);
});

describe('PasskeyWaystoneLive', () => {
  it('asks for the open wallet first and makes no test wallet before', async () => {
    await renderLive(null);

    expect(within(section()).getByRole('status')).toHaveTextContent(
      'Open your wallet first to use the live regtest wallet.',
    );
    expect(mockOpenLive).not.toHaveBeenCalled();
  });

  it('says it is not available where the client lacks the calls, and makes no test wallet', async () => {
    mockLiveApiAvailable.mockReturnValue(false);
    await renderLive();

    expect(within(section()).getByRole('status')).toHaveTextContent(WAYSTONE_LIVE_ERROR_TEXT['unavailable-in-app']);
    expect(mockOpenLive).not.toHaveBeenCalled();
  });

  it('says it is not available where the adapter opens no test wallet', async () => {
    mockOpenLive.mockReturnValue(undefined);
    await renderLive();

    expect(within(section()).getByRole('status')).toHaveTextContent(WAYSTONE_LIVE_ERROR_TEXT['unavailable-in-app']);
    expect(screen.queryByTestId('waystone-live-faucet')).not.toBeInTheDocument();
  });

  it.each([
    ['a passkey (PRF) session', PRF_SESSION],
    ['a password session', PASSWORD_SESSION],
  ])('opens the test wallet for %s with the loaded config and shows its account', async (_case, open) => {
    await renderLive(open);

    expect(mockOpenLive).toHaveBeenCalledWith(API, 'secp521r1', CONFIG);
    expect(screen.getByTestId('waystone-live-address')).toHaveTextContent(ADDRESS.address);
    expect(screen.getByTestId('waystone-live-balance')).toHaveTextContent('150000 sats');
    expect(screen.getByTestId('waystone-live-faucet-remaining')).toHaveTextContent('Faucet payments left: 2');
    expect(screen.getByRole('list', { name: 'Coins' })).toHaveTextContent(`${'aa'.repeat(32)}:1`);
    expect(screen.getByRole('list', { name: 'Coins' })).toHaveTextContent('150000 sats, 3 confirmations');
    expect(screen.getByTestId('waystone-live-faucet')).toBeEnabled();
    expect(screen.getByTestId('waystone-live-send')).toBeEnabled();
  });

  it('shows each payment with its status, the rejection reason as it is, and the explorer links of this machine', async () => {
    await renderLive();

    const rows = screen.getAllByTestId('waystone-live-payment');
    expect(rows.map((row) => row.getAttribute('data-status'))).toEqual(['confirmed', 'rejected', 'queued']);
    expect(rows.map((row) => row.getAttribute('data-id'))).toEqual(['p1', 'p2', 'p3']);
    const [confirmed, rejected, queued] = rows;
    expect(within(confirmed).getByTestId('waystone-live-payment-status')).toHaveTextContent('Confirmed in block 103');
    expect(within(confirmed).getByTestId('waystone-live-payment-txid')).toHaveTextContent('cc'.repeat(32));
    expect(within(confirmed).getByTestId('waystone-live-payment-block-hash')).toHaveTextContent('dd'.repeat(32));
    expect(within(confirmed).getByTestId('waystone-live-payment-tx-link')).toHaveAttribute(
      'href',
      `${EXPLORER}tx/${'cc'.repeat(32)}`,
    );
    expect(within(confirmed).getByTestId('waystone-live-payment-block-link')).toHaveAttribute(
      'href',
      `${EXPLORER}block/${'dd'.repeat(32)}`,
    );
    expect(within(rejected).getByTestId('waystone-live-payment-status')).toHaveClass('text-dfxRedBlue-400');
    expect(within(rejected).getByTestId('waystone-live-payment-status')).toHaveTextContent('Rejected');
    expect(within(rejected).getByTestId('waystone-live-payment-reason')).toHaveTextContent(
      'bad-txns-inputs-missingorspent',
    );
    expect(within(rejected).queryByTestId('waystone-live-payment-block-link')).not.toBeInTheDocument();
    expect(within(queued).getByTestId('waystone-live-payment-status')).toHaveTextContent('Queued');
    const faucet = screen.getByTestId('waystone-live-faucet-request');
    expect(within(faucet).getByTestId('waystone-live-faucet-request-status')).toHaveTextContent('Paid in block 101');
  });

  it('shows the statuses without a block, a failed faucet payment and a status it does not know', async () => {
    mockOpenLive.mockImplementation(() => {
      const session = liveSession();
      session.account.mockResolvedValue(
        ok(
          account({
            utxos: [],
            payments: [
              {
                id: 'p1',
                txid: '1a'.repeat(32),
                status: 'confirmed',
                blockHash: null,
                height: null,
                reason: null,
                createdAt: '',
              },
              {
                id: 'p2',
                txid: 't2',
                status: 'replaced' as 'queued',
                blockHash: null,
                height: null,
                reason: null,
                createdAt: '',
              },
            ],
            faucet: {
              available: true,
              remaining: 0,
              nextAt: '2026-12-18T12:00:00.000Z',
              requests: [
                { id: 'f1', status: 'paid', txid: null, blockHash: null, height: null, reason: null, createdAt: '' },
                {
                  id: 'f2',
                  status: 'failed',
                  txid: null,
                  blockHash: null,
                  height: null,
                  reason: 'faucet wallet empty',
                  createdAt: '',
                },
              ],
            } as WaystoneLiveAccount['faucet'],
          }),
        ),
      );
      sessions.push(session);
      return session;
    });
    await renderLive();

    const [confirmed, unknown] = screen.getAllByTestId('waystone-live-payment');
    expect(within(confirmed).getByTestId('waystone-live-payment-status')).toHaveTextContent(/^Confirmed$/);
    expect(within(confirmed).queryByTestId('waystone-live-payment-tx-link')).toHaveAttribute(
      'href',
      `${EXPLORER}tx/${'1a'.repeat(32)}`,
    );
    expect(within(unknown).getByTestId('waystone-live-payment-status')).toHaveTextContent(/^replaced$/);
    const [paid, failed] = screen.getAllByTestId('waystone-live-faucet-request');
    expect(within(paid).getByTestId('waystone-live-faucet-request-status')).toHaveTextContent(/^Paid$/);
    expect(within(paid).queryByTestId('waystone-live-faucet-request-txid')).not.toBeInTheDocument();
    expect(within(failed).getByTestId('waystone-live-faucet-request-reason')).toHaveTextContent('faucet wallet empty');
    expect(screen.getByText('No coins yet.')).toBeInTheDocument();
    // The faucet limit: no payment left, and when the next one is possible.
    expect(screen.getByTestId('waystone-live-faucet')).toBeDisabled();
    expect(screen.getByTestId('waystone-live-faucet-remaining')).toHaveTextContent(
      `Next faucet payment possible from ${new Date('2026-12-18T12:00:00.000Z').toLocaleString()}`,
    );
  });

  it('links the transaction and the block on the explorer of the experimental Waystone network in the shared mode', async () => {
    mockOpenLive.mockImplementation(() => {
      const session = liveSession();
      session.account.mockResolvedValue(ok(inMode('shared', 'https://waystone.info/')));
      sessions.push(session);
      return session;
    });
    await renderLive();

    const [confirmed] = screen.getAllByTestId('waystone-live-payment');
    expect(within(confirmed).getByTestId('waystone-live-payment-tx-link')).toHaveAttribute(
      'href',
      `https://waystone.info/tx/${'cc'.repeat(32)}`,
    );
    expect(within(confirmed).getByTestId('waystone-live-payment-block-link')).toHaveAttribute(
      'href',
      `https://waystone.info/block/${'dd'.repeat(32)}`,
    );
  });

  it.each([
    ['no explorer', 'isolated', null],
    ['an explorer elsewhere', 'isolated', 'https://mempool.space/'],
    ['an explorer with a path', 'isolated', 'http://127.0.0.1:3002/explorer/'],
    ['the Waystone explorer in the isolated mode', 'isolated', 'https://waystone.info/'],
    ['the explorer of this machine in the shared mode', 'shared', EXPLORER],
    ['no explorer in the shared mode', 'shared', null],
    ['an explorer elsewhere in the shared mode', 'shared', 'https://mempool.space/'],
    ['the explorer of this machine without a mode', 'missing', EXPLORER],
    ['the Waystone explorer without a mode', 'missing', 'https://waystone.info/'],
    ['the explorer of this machine in an unknown mode', 'local', EXPLORER],
    ['the Waystone explorer in an unknown mode', 'SHARED', 'https://waystone.info/'],
    ['the Waystone explorer over http', 'shared', 'http://waystone.info/'],
    ['the Waystone explorer without the closing slash', 'shared', 'https://waystone.info'],
    ['the Waystone explorer with a path', 'shared', 'https://waystone.info/tx/'],
    ['the Waystone explorer with a query', 'shared', 'https://waystone.info/?x=1'],
    ['the Waystone explorer with a port', 'shared', 'https://waystone.info:8443/'],
    ['the Waystone explorer with user info', 'shared', 'https://user@waystone.info/'],
    ['a subdomain of the Waystone explorer', 'shared', 'https://www.waystone.info/'],
    ['a host that ends like the Waystone explorer', 'shared', 'https://evilwaystone.info/'],
    ['a host that starts like the Waystone explorer', 'shared', 'https://waystone.info.example/'],
    ['the Waystone explorer in capitals', 'shared', 'https://WAYSTONE.INFO/'],
    ['the Waystone explorer with a space', 'shared', ' https://waystone.info/'],
  ])('links nothing for %s', async (_case, mode, explorerUrl) => {
    mockOpenLive.mockImplementation(() => {
      const session = liveSession();
      session.account.mockResolvedValue(ok(inMode(mode, explorerUrl)));
      sessions.push(session);
      return session;
    });
    await renderLive();

    expect(screen.queryByTestId('waystone-live-payment-tx-link')).not.toBeInTheDocument();
    expect(screen.queryByTestId('waystone-live-faucet-request-block-link')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('waystone-live-payment-txid')).toHaveLength(3);
  });

  it('shows no payments and no account before the address is registered', async () => {
    mockOpenLive.mockImplementation(() => {
      const session = liveSession();
      session.address.mockReturnValue(new Promise(() => undefined));
      sessions.push(session);
      return session;
    });
    await renderLive();

    expect(screen.getByTestId('waystone-live-address')).toHaveTextContent('Registering the test address …');
    expect(screen.getByTestId('waystone-live-copy')).toBeDisabled();
    // No account answer, so nothing says the faucet is offered: no faucet button and no note yet.
    expect(screen.queryByTestId('waystone-live-faucet')).not.toBeInTheDocument();
    expect(screen.queryByTestId('waystone-live-faucet-operator')).not.toBeInTheDocument();
    expect(screen.getByTestId('waystone-live-send')).toBeDisabled();
    expect(screen.getByTestId('waystone-live-balance')).toHaveTextContent('–');
    expect(screen.getByText('No payments yet.')).toBeInTheDocument();
    expect(current().account).not.toHaveBeenCalled();
  });

  it('drops an address that is registered after the page was left', async () => {
    const answer = deferred<WaystoneLiveResult<typeof ADDRESS>>();
    mockOpenLive.mockImplementation(() => {
      const session = liveSession();
      session.address.mockReturnValue(answer.promise);
      sessions.push(session);
      return session;
    });
    const view = await renderLive();
    const wallet = current();
    view.unmount();

    await act(async () => answer.resolve(ok(ADDRESS)));
    expect(wallet.dispose).toHaveBeenCalledTimes(1);
    expect(wallet.account).not.toHaveBeenCalled();
  });

  it('copies the test address', async () => {
    await renderLive();

    fireEvent.click(screen.getByRole('button', { name: 'Copy the test address' }));
    expect(mockCopy).toHaveBeenCalledWith(ADDRESS.address);
  });

  it('labels the key types and makes a new test wallet for another one, wiping the keys of the old', async () => {
    await renderLive();
    const first = current();
    const choice = screen.getByRole('group', { name: 'Key type of the test wallet' });
    expect(within(choice).getByRole('radio', { name: 'secp521r1 only' })).toBeChecked();

    fireEvent.click(within(choice).getByRole('radio', { name: 'Hybrid: secp256k1 and secp521r1' }));
    await flush();

    expect(first.dispose).toHaveBeenCalledTimes(1);
    expect(mockOpenLive).toHaveBeenLastCalledWith(API, 'secp256k1+secp521r1', CONFIG);
    expect(current().address).toHaveBeenCalledTimes(1);
    expect(keyTypeLabel('mldsa44', t)).toBe('mldsa44');
  });

  it('wipes the keys when the session changes and opens a test wallet for the new one', async () => {
    const view = await renderLive();
    const first = current();

    view.rerender(<PasskeyWaystoneLive open={PASSWORD_SESSION} walletApi={API} t={t} />);
    await flush();

    expect(first.dispose).toHaveBeenCalledTimes(1);
    expect(sessions).toHaveLength(2);
  });

  it('wipes the keys when the page is left, and reads nothing afterwards', async () => {
    jest.useFakeTimers();
    try {
      const view = await renderLive();
      const wallet = current();
      view.unmount();

      expect(wallet.dispose).toHaveBeenCalledTimes(1);
      await act(async () => {
        jest.advanceTimersByTime(WAYSTONE_LIVE_POLL_MS * 3);
      });
      expect(wallet.account).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  describe('reading the account', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    async function tick(): Promise<void> {
      await act(async () => {
        jest.advanceTimersByTime(WAYSTONE_LIVE_POLL_MS);
        for (let step = 0; step < 10; step += 1) await Promise.resolve();
      });
    }

    it('reads it every few seconds while the page is visible, and stops while it is hidden', async () => {
      await renderLive();
      const wallet = current();
      expect(wallet.account).toHaveBeenCalledTimes(1);

      await tick();
      expect(wallet.account).toHaveBeenCalledTimes(2);

      setVisibility('hidden');
      await tick();
      await tick();
      expect(wallet.account).toHaveBeenCalledTimes(2);

      // Visible again: read at once, then on the timer.
      setVisibility('visible');
      await flush();
      expect(wallet.account).toHaveBeenCalledTimes(3);
      await tick();
      expect(wallet.account).toHaveBeenCalledTimes(4);
    });

    it('starts no second read while one is under way', async () => {
      const answer = deferred<WaystoneLiveResult<WaystoneLiveAccount>>();
      mockOpenLive.mockImplementation(() => {
        const session = liveSession();
        session.account.mockReturnValueOnce(answer.promise).mockResolvedValue(ok(account()));
        sessions.push(session);
        return session;
      });
      await renderLive();
      const wallet = current();

      await tick();
      expect(wallet.account).toHaveBeenCalledTimes(1);
      await act(async () => answer.resolve(ok(account())));
      await tick();
      expect(wallet.account).toHaveBeenCalledTimes(2);
    });

    it('keeps the read of the new wallet single when the read of the old one ends after a key type change', async () => {
      const oldAnswer = deferred<WaystoneLiveResult<WaystoneLiveAccount>>();
      const newAnswer = deferred<WaystoneLiveResult<WaystoneLiveAccount>>();
      mockOpenLive
        .mockImplementationOnce(() => {
          const session = liveSession();
          session.account.mockReturnValue(oldAnswer.promise);
          sessions.push(session);
          return session;
        })
        .mockImplementationOnce(() => {
          const session = liveSession();
          session.account.mockReturnValueOnce(newAnswer.promise).mockResolvedValue(ok(account()));
          sessions.push(session);
          return session;
        });
      await renderLive();
      fireEvent.click(screen.getByRole('radio', { name: 'Hybrid: secp256k1 and secp521r1' }));
      await flush();
      const second = current();
      expect(second.account).toHaveBeenCalledTimes(1);

      // The old read ends while the new one is still under way: the next tick starts no second read of the new wallet.
      await act(async () => oldAnswer.resolve(ok(account({ balanceSats: 999 }))));
      await tick();
      expect(second.account).toHaveBeenCalledTimes(1);

      await act(async () => newAnswer.resolve(ok(account({ balanceSats: 5 }))));
      expect(screen.getByTestId('waystone-live-balance')).toHaveTextContent('5 sats');
      await tick();
      expect(second.account).toHaveBeenCalledTimes(2);
    });

    it.each([
      'waystone-feature-disabled',
      'waystone-regtest-unavailable',
      'waystone-live-disposed',
      'waystone-live-address-mismatch',
    ] as const)(
      'stops the test wallet for the read refusal %s: keys wiped once, no more reads, nothing to use',
      async (code) => {
        mockOpenLive.mockImplementation(() => {
          const session = liveSession();
          session.account.mockResolvedValue(refused(code));
          sessions.push(session);
          return session;
        });
        const view = await renderLive();
        const wallet = current();

        expect(wallet.dispose).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_LIVE_ERROR_TEXT[code]);
        expect(screen.queryByTestId('waystone-live-retry')).not.toBeInTheDocument();
        // The account was never read, so no faucet is offered.
        expect(screen.queryByTestId('waystone-live-faucet')).not.toBeInTheDocument();
        expect(screen.getByTestId('waystone-live-send')).toBeDisabled();
        expect(screen.getByTestId('waystone-live-key-type')).toBeDisabled();
        await tick();
        await tick();
        expect(wallet.account).toHaveBeenCalledTimes(1);
        // The message stays; leaving the page wipes nothing twice.
        expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_LIVE_ERROR_TEXT[code]);
        view.unmount();
        expect(wallet.dispose).toHaveBeenCalledTimes(1);
      },
    );

    it('stops for a refusal of the address registration without a way to try again', async () => {
      mockOpenLive.mockImplementation(() => {
        const session = liveSession();
        session.address.mockResolvedValue(refused('waystone-live-address-mismatch'));
        sessions.push(session);
        return session;
      });
      await renderLive();

      expect(current().dispose).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_LIVE_ERROR_TEXT['waystone-live-address-mismatch']);
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    });

    it('offers no retry while the node is down and the wallet is stopped', async () => {
      mockOpenLive.mockImplementation(() => {
        const session = liveSession();
        session.account
          .mockResolvedValueOnce(ok(account({ node: { status: 'unavailable', height: null } })))
          .mockResolvedValue(refused('waystone-live-disposed'));
        sessions.push(session);
        return session;
      });
      await renderLive();
      expect(screen.getByTestId('waystone-live-retry')).toBeInTheDocument();

      await tick();
      expect(screen.getByTestId('waystone-live-node-unavailable')).toBeInTheDocument();
      expect(screen.queryByTestId('waystone-live-retry')).not.toBeInTheDocument();
    });

    it('clears the message of a failed read with the next successful read', async () => {
      mockOpenLive.mockImplementation(() => {
        const session = liveSession();
        session.account.mockResolvedValueOnce(refused('waystone-request-failed')).mockResolvedValue(ok(account()));
        sessions.push(session);
        return session;
      });
      await renderLive();
      expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_LIVE_ERROR_TEXT['waystone-request-failed']);

      await tick();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('keeps the message of a send and of a faucet request across the next reads', async () => {
      await renderLive();
      current().faucet.mockResolvedValue(refused('waystone-faucet-limited', 30));
      fireEvent.click(screen.getByTestId('waystone-live-faucet'));
      await flush();
      await tick();
      expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_LIVE_ERROR_TEXT['waystone-faucet-limited']);

      current().faucet.mockResolvedValue(ok({ requestId: 'f3', status: 'queued' }));
      fireEvent.click(screen.getByTestId('waystone-live-faucet'));
      await flush();
      await tick();
      expect(within(section()).getByText('The faucet payment is queued.')).toBeInTheDocument();
    });

    it('drops an answer that comes after another key type was chosen', async () => {
      const answer = deferred<WaystoneLiveResult<WaystoneLiveAccount>>();
      mockOpenLive.mockImplementationOnce(() => {
        const session = liveSession();
        session.account.mockReturnValue(answer.promise);
        sessions.push(session);
        return session;
      });
      await renderLive();
      fireEvent.click(screen.getByRole('radio', { name: 'Hybrid: secp256k1 and secp521r1' }));
      await flush();
      const second = current();
      second.account.mockResolvedValue(ok(account({ balanceSats: 7 })));
      await tick();

      await act(async () => answer.resolve(ok(account({ balanceSats: 999 }))));
      expect(screen.getByTestId('waystone-live-balance')).toHaveTextContent('7 sats');
    });
  });

  describe('the regtest node', () => {
    it('shows that the node cannot be reached, with a way to try again', async () => {
      mockOpenLive.mockImplementation(() => {
        const session = liveSession();
        session.account
          .mockResolvedValueOnce(ok(account({ node: { status: 'unavailable', height: null } })))
          .mockResolvedValue(ok(account()));
        sessions.push(session);
        return session;
      });
      await renderLive();

      expect(screen.getByTestId('waystone-live-node-unavailable')).toHaveTextContent(
        WAYSTONE_LIVE_ERROR_TEXT['waystone-node-unavailable'],
      );
      fireEvent.click(screen.getByTestId('waystone-live-retry'));
      await flush();

      expect(current().account).toHaveBeenCalledTimes(2);
      expect(screen.queryByTestId('waystone-live-node-unavailable')).not.toBeInTheDocument();
    });

    it("shows wallet-api's 503 the same way", async () => {
      mockOpenLive.mockImplementation(() => {
        const session = liveSession();
        session.account.mockResolvedValue(refused('waystone-node-unavailable'));
        sessions.push(session);
        return session;
      });
      await renderLive();

      expect(screen.getByTestId('waystone-live-node-unavailable')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('tries the address again when the node was down at the start', async () => {
      mockOpenLive.mockImplementation(() => {
        const session = liveSession();
        session.address.mockResolvedValueOnce(refused('waystone-node-unavailable')).mockResolvedValue(ok(ADDRESS));
        sessions.push(session);
        return session;
      });
      await renderLive();
      expect(screen.getByTestId('waystone-live-node-unavailable')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('waystone-live-retry'));
      await flush();

      expect(current().address).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('waystone-live-address')).toHaveTextContent(ADDRESS.address);
      expect(screen.queryByTestId('waystone-live-node-unavailable')).not.toBeInTheDocument();
    });
  });

  it('shows why the address could not be registered, with a way to try again', async () => {
    mockOpenLive.mockImplementation(() => {
      const session = liveSession();
      session.address.mockResolvedValueOnce(refused('waystone-request-failed')).mockResolvedValue(ok(ADDRESS));
      sessions.push(session);
      return session;
    });
    await renderLive();

    expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_LIVE_ERROR_TEXT['waystone-request-failed']);
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Try again' }));
    await flush();

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('waystone-live-address')).toHaveTextContent(ADDRESS.address);
  });

  it('shows a refusal of the account read', async () => {
    mockOpenLive.mockImplementation(() => {
      const session = liveSession();
      session.account.mockResolvedValue(refused('waystone-request-failed'));
      sessions.push(session);
      return session;
    });
    await renderLive();

    expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_LIVE_ERROR_TEXT['waystone-request-failed']);
    expect(within(screen.getByRole('alert')).queryByRole('button')).not.toBeInTheDocument();
  });

  describe('the faucet', () => {
    function answerInMode(mode: unknown): void {
      mockOpenLive.mockImplementation(() => {
        const session = liveSession();
        session.account.mockResolvedValue(ok(inMode(mode)));
        sessions.push(session);
        return session;
      });
    }

    it('labels the section as an experiment whose coins have no value', async () => {
      await renderLive();

      expect(within(section()).getByTestId('waystone-live-label')).toHaveTextContent(WAYSTONE_LIVE_LABEL);
      expect(WAYSTONE_LIVE_LABEL).toBe('EXPERIMENTAL – no value');
    });

    it('offers the faucet in the isolated mode', async () => {
      await renderLive();

      expect(screen.getByTestId('waystone-live-faucet')).toBeEnabled();
      expect(screen.queryByTestId('waystone-live-faucet-operator')).not.toBeInTheDocument();
      expect(screen.queryByTestId('waystone-live-faucet-none')).not.toBeInTheDocument();
    });

    it('renders no faucet button in the shared mode, only the note that the coins come from the operator', async () => {
      answerInMode('shared');
      await renderLive();

      expect(screen.queryByTestId('waystone-live-faucet')).not.toBeInTheDocument();
      expect(screen.queryByTestId('waystone-live-faucet-remaining')).not.toBeInTheDocument();
      expect(screen.queryByTestId('waystone-live-faucet-none')).not.toBeInTheDocument();
      expect(screen.getByTestId('waystone-live-faucet-operator')).toHaveTextContent(WAYSTONE_LIVE_OPERATOR_COINS);
      expect(WAYSTONE_LIVE_OPERATOR_COINS).toMatch(/^Test coins on the shared Waystone network come only from/);
      // The faucet payments the account lists stay visible, and sending stays possible.
      expect(screen.getByTestId('waystone-live-faucet-request')).toBeInTheDocument();
      expect(screen.getByTestId('waystone-live-send')).toBeEnabled();
      expect(current().faucet).not.toHaveBeenCalled();
    });

    it("names the shared Waystone network in the shared mode and this environment's network otherwise", async () => {
      const view = await renderLive();
      expect(screen.getByText(WAYSTONE_LIVE_INTRO)).toBeInTheDocument();
      expect(screen.queryByText(WAYSTONE_LIVE_INTRO_SHARED)).not.toBeInTheDocument();
      view.unmount();

      answerInMode('shared');
      await renderLive();
      expect(screen.getByText(WAYSTONE_LIVE_INTRO_SHARED)).toBeInTheDocument();
      expect(screen.queryByText(WAYSTONE_LIVE_INTRO)).not.toBeInTheDocument();
      expect(WAYSTONE_LIVE_INTRO_SHARED).toMatch(/^A P2MR test wallet on the shared experimental Waystone network/);
    });

    it("shows the operator note for DEV's shared answer (available false), and none for a shared answer with true", async () => {
      for (const available of [false, true]) {
        mockOpenLive.mockImplementation(() => {
          const session = liveSession();
          session.account.mockResolvedValue(ok(withFaucet('shared', available)));
          sessions.push(session);
          return session;
        });
        const view = await renderLive();

        expect(screen.queryByTestId('waystone-live-faucet')).not.toBeInTheDocument();
        expect(screen.getByTestId('waystone-live-faucet-operator')).toHaveTextContent(WAYSTONE_LIVE_OPERATOR_COINS);
        view.unmount();
      }
    });

    it.each([
      ['available false', false],
      ['no available field', 'missing'],
      ['available as text', 'true'],
      ['available as a number', 1],
      ['available null', null],
    ])('renders no faucet button in the isolated mode with %s, only the general note', async (_case, available) => {
      mockOpenLive.mockImplementation(() => {
        const session = liveSession();
        session.account.mockResolvedValue(ok(withFaucet('isolated', available)));
        sessions.push(session);
        return session;
      });
      await renderLive();

      expect(screen.queryByTestId('waystone-live-faucet')).not.toBeInTheDocument();
      expect(screen.queryByTestId('waystone-live-faucet-remaining')).not.toBeInTheDocument();
      expect(screen.queryByTestId('waystone-live-faucet-operator')).not.toBeInTheDocument();
      expect(screen.getByTestId('waystone-live-faucet-none')).toHaveTextContent(WAYSTONE_LIVE_NO_FAUCET);
      expect(current().faucet).not.toHaveBeenCalled();
    });

    it.each([
      ['an answer without a mode', 'missing'],
      ['an unknown mode', 'local'],
      ['a mode in capitals', 'ISOLATED'],
      ['a mode that is no text', 1],
      ['a null mode', null],
    ])('renders no faucet button for %s, only the general note', async (_case, mode) => {
      answerInMode(mode);
      await renderLive();

      expect(screen.queryByTestId('waystone-live-faucet')).not.toBeInTheDocument();
      expect(screen.queryByTestId('waystone-live-faucet-remaining')).not.toBeInTheDocument();
      expect(screen.queryByTestId('waystone-live-faucet-operator')).not.toBeInTheDocument();
      expect(screen.getByTestId('waystone-live-faucet-none')).toHaveTextContent(WAYSTONE_LIVE_NO_FAUCET);
      expect(WAYSTONE_LIVE_NO_FAUCET).toBe('The faucet is not available here.');
      expect(current().faucet).not.toHaveBeenCalled();
    });

    it('reads the mode only as isolated or shared, and offers the faucet only in the isolated mode', () => {
      expect(waystoneLiveMode(undefined)).toBeUndefined();
      expect(waystoneLiveMode(inMode('missing'))).toBeUndefined();
      expect(waystoneLiveMode(inMode('Shared'))).toBeUndefined();
      expect(waystoneLiveMode(inMode('shared'))).toBe('shared');
      expect(waystoneLiveMode(inMode('isolated'))).toBe('isolated');
      expect(waystoneFaucetAvailable(undefined)).toBe(false);
      expect(waystoneFaucetAvailable(withFaucet('shared', true))).toBe(false);
      expect(waystoneFaucetAvailable(withFaucet('missing', true))).toBe(false);
      expect(waystoneFaucetAvailable(withFaucet('isolated', false))).toBe(false);
      expect(waystoneFaucetAvailable(withFaucet('isolated', 'missing'))).toBe(false);
      const faucetAs = (faucet: unknown) => ({ ...inMode('isolated'), faucet }) as WaystoneLiveAccount;
      expect(waystoneFaucetAvailable(faucetAs(null))).toBe(false);
      expect(waystoneFaucetAvailable(faucetAs('on'))).toBe(false);
      expect(waystoneFaucetAvailable(withFaucet('isolated', true))).toBe(true);
    });

    it('names the explorer by mode only', () => {
      expect(waystoneExplorer(undefined)).toBeUndefined();
      expect(waystoneExplorer(inMode('isolated', EXPLORER))).toBe(EXPLORER);
      expect(waystoneExplorer(inMode('shared', 'https://waystone.info/'))).toBe('https://waystone.info/');
      expect(waystoneExplorer(inMode('isolated', 'https://waystone.info/'))).toBeUndefined();
      expect(waystoneExplorer(inMode('shared', EXPLORER))).toBeUndefined();
      expect(waystoneExplorer(inMode('missing', EXPLORER))).toBeUndefined();
      expect(waystoneExplorer(inMode('shared', ''))).toBeUndefined();
    });

    it('asks for regtest coins and reads the account again', async () => {
      await renderLive();
      const wallet = current();

      fireEvent.click(screen.getByTestId('waystone-live-faucet'));
      expect(screen.getByTestId('waystone-live-faucet')).toBeDisabled();
      expect(screen.getByRole('group', { name: 'Key type of the test wallet' })).toBeDisabled();
      await flush();

      expect(wallet.faucet).toHaveBeenCalledTimes(1);
      expect(within(section()).getByText('The faucet payment is queued.')).toBeInTheDocument();
      expect(wallet.account).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('waystone-live-faucet')).toBeEnabled();
    });

    it('shows the limit with the wait wallet-api names', async () => {
      await renderLive();
      current().faucet.mockResolvedValue(refused('waystone-faucet-limited', 90));

      fireEvent.click(screen.getByTestId('waystone-live-faucet'));
      await flush();

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(WAYSTONE_LIVE_ERROR_TEXT['waystone-faucet-limited']);
      expect(alert).toHaveTextContent('Please try again in 90 seconds.');
    });
  });

  describe('sending', () => {
    function fill(destination: string, amount: string): void {
      fireEvent.change(screen.getByLabelText('Destination (regtest P2MR address, bcrt1z…)'), {
        target: { value: destination },
      });
      fireEvent.change(screen.getByLabelText('Amount in sats (at least 1000)'), { target: { value: amount } });
    }

    it('sends the payment, says it is queued, clears the form and reads the account again', async () => {
      await renderLive();
      const wallet = current();
      fill(` ${DESTINATION} `, ' 2500 ');

      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await flush();

      expect(wallet.send).toHaveBeenCalledWith({ destination: DESTINATION, amountSats: 2500 });
      expect(within(section()).getByText('The payment is queued.')).toBeInTheDocument();
      expect(screen.getByTestId('waystone-live-destination')).toHaveValue('');
      expect(screen.getByTestId('waystone-live-amount')).toHaveValue('');
      expect(wallet.account).toHaveBeenCalledTimes(2);
    });

    it.each([
      [
        'an address of another network',
        'bc1zqpzry9x8gf2tvdw0s3jn54khce6mua7l',
        '2500',
        'waystone-live-destination-invalid',
      ],
      [
        'an address that is no P2MR',
        'bcrt1qqpzry9x8gf2tvdw0s3jn54khce6mua7l',
        '2500',
        'waystone-live-destination-invalid',
      ],
      ['an empty destination', '', '2500', 'waystone-live-destination-invalid'],
      ['an amount below the minimum', DESTINATION, String(WAYSTONE_LIVE_MIN_SATS - 1), 'waystone-live-amount-invalid'],
      ['an amount that is no whole number', DESTINATION, '1000.5', 'waystone-live-amount-invalid'],
      ['an empty amount', DESTINATION, '', 'waystone-live-amount-invalid'],
    ] as const)('refuses %s before anything is sent', async (_case, destination, amount, code) => {
      await renderLive();
      fill(destination, amount);

      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await flush();

      expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_LIVE_ERROR_TEXT[code]);
      expect(current().send).not.toHaveBeenCalled();
    });

    it.each(
      Object.keys(WAYSTONE_LIVE_ERROR_TEXT).filter(
        (code) => code !== 'unavailable-in-app' && code !== 'waystone-node-unavailable',
      ) as WaystoneLiveErrorCode[],
    )('shows its own sentence for the refusal %s', async (code) => {
      await renderLive();
      current().send.mockResolvedValue(refused(code));
      fill(DESTINATION, '2500');

      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await flush();

      expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_LIVE_ERROR_TEXT[code]);
      expect(screen.getByTestId('waystone-live-destination')).toHaveValue(DESTINATION);
    });

    it('shows the node state for a send the node could not take', async () => {
      await renderLive();
      current().send.mockResolvedValue(refused('waystone-node-unavailable'));
      fill(DESTINATION, '2500');

      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await flush();

      expect(screen.getByTestId('waystone-live-node-unavailable')).toBeInTheDocument();
    });

    it('drops the answer of a send whose page was left', async () => {
      const answer = deferred<WaystoneLiveResult<unknown>>();
      const view = await renderLive();
      const wallet = current();
      wallet.send.mockReturnValue(answer.promise);
      fill(DESTINATION, '2500');
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      view.unmount();

      await act(async () => answer.resolve(ok({ paymentId: 'p9', txid: 't9', status: 'queued' })));
      expect(wallet.account).toHaveBeenCalledTimes(1);
    });

    it('drops the answer of a faucet request whose session ended', async () => {
      const answer = deferred<WaystoneLiveResult<unknown>>();
      const view = await renderLive();
      const wallet = current();
      wallet.faucet.mockReturnValue(answer.promise);
      fireEvent.click(screen.getByTestId('waystone-live-faucet'));
      view.rerender(<PasskeyWaystoneLive open={PASSWORD_SESSION} walletApi={API} t={t} />);
      await flush();

      await act(async () => answer.resolve(ok({ requestId: 'f2', status: 'queued' })));
      expect(screen.queryByText('The faucet payment is queued.')).not.toBeInTheDocument();
      expect(wallet.account).toHaveBeenCalledTimes(1);
      // The new session's wallet is not blocked by the request of the old one.
      expect(screen.getByTestId('waystone-live-faucet')).toBeEnabled();
    });
  });

  it('links only a txid and a block hash of 64 hexadecimal characters, and shows any other text unlinked', async () => {
    mockOpenLive.mockImplementation(() => {
      const session = liveSession();
      session.account.mockResolvedValue(
        ok(
          account({
            payments: [
              {
                id: 'p1',
                txid: '../../evil',
                status: 'confirmed',
                blockHash: 'dd'.repeat(31),
                height: 9,
                reason: null,
                createdAt: '',
              },
              {
                id: 'p2',
                txid: 'AB'.repeat(32),
                status: 'confirmed',
                blockHash: '?x=1',
                height: 9,
                reason: null,
                createdAt: '',
              },
            ],
          }),
        ),
      );
      sessions.push(session);
      return session;
    });
    await renderLive();

    const [bad, upper] = screen.getAllByTestId('waystone-live-payment');
    expect(within(bad).getByTestId('waystone-live-payment-txid')).toHaveTextContent('../../evil');
    expect(within(bad).getByTestId('waystone-live-payment-block-hash')).toHaveTextContent('dd'.repeat(31));
    expect(within(bad).queryByRole('link')).not.toBeInTheDocument();
    expect(within(upper).getByTestId('waystone-live-payment-tx-link')).toHaveAttribute(
      'href',
      `${EXPLORER}tx/${'AB'.repeat(32)}`,
    );
    expect(within(upper).queryByTestId('waystone-live-payment-block-link')).not.toBeInTheDocument();
  });

  describe('the fields of a refused input', () => {
    function fill(destination: string, amount: string): void {
      fireEvent.change(screen.getByTestId('waystone-live-destination'), { target: { value: destination } });
      fireEvent.change(screen.getByTestId('waystone-live-amount'), { target: { value: amount } });
    }

    it.each([
      ['destination', 'bcrt1q', '2500'],
      ['amount', DESTINATION, '5'],
    ] as const)(
      'marks the %s invalid, describes it by the message and unmarks it on the next input',
      async (field, destination, amount) => {
        await renderLive();
        fill(destination, amount);
        fireEvent.click(screen.getByTestId('waystone-live-send'));
        await flush();

        const input = screen.getByTestId(`waystone-live-${field}`);
        const other = screen.getByTestId(`waystone-live-${field === 'destination' ? 'amount' : 'destination'}`);
        expect(input).toHaveAttribute('aria-invalid', 'true');
        expect(input).toHaveAttribute('aria-describedby', 'waystone-live-error');
        expect(screen.getByRole('alert')).toHaveAttribute('id', 'waystone-live-error');
        expect(other).toHaveAttribute('aria-invalid', 'false');
        expect(other).not.toHaveAttribute('aria-describedby');

        // Typing into the other field keeps the mark; typing into this one removes it.
        fireEvent.change(other, { target: { value: `${(other as HTMLInputElement).value} ` } });
        expect(input).toHaveAttribute('aria-invalid', 'true');
        fireEvent.change(input, { target: { value: `${(input as HTMLInputElement).value}0` } });
        expect(input).toHaveAttribute('aria-invalid', 'false');
        expect(input).not.toHaveAttribute('aria-describedby');
      },
    );

    it.each([
      ['waystone-live-destination-invalid', 'destination'],
      ['waystone-live-amount-invalid', 'amount'],
    ] as const)('marks the field the package refused with %s', async (code, field) => {
      await renderLive();
      current().send.mockResolvedValue(refused(code));
      fill(DESTINATION, '2500');
      fireEvent.click(screen.getByTestId('waystone-live-send'));
      await flush();

      expect(screen.getByTestId(`waystone-live-${field}`)).toHaveAttribute('aria-invalid', 'true');
      // A later send that goes through clears every mark.
      current().send.mockResolvedValue(ok({ paymentId: 'p9', txid: '99'.repeat(32), status: 'queued' }));
      fireEvent.click(screen.getByTestId('waystone-live-send'));
      await flush();
      expect(screen.getByTestId(`waystone-live-${field}`)).toHaveAttribute('aria-invalid', 'false');
    });

    it('stops the test wallet for a stopping refusal of a send', async () => {
      await renderLive();
      const wallet = current();
      wallet.send.mockResolvedValue(refused('waystone-live-disposed'));
      fill(DESTINATION, '2500');
      fireEvent.click(screen.getByTestId('waystone-live-send'));
      await flush();

      expect(wallet.dispose).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('waystone-live-send')).toBeDisabled();
      expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_LIVE_ERROR_TEXT['waystone-live-disposed']);
    });
  });

  it('gives every refusal a sentence of its own', () => {
    const sentences = Object.values(WAYSTONE_LIVE_ERROR_TEXT);
    expect(new Set(sentences).size).toBe(sentences.length);
  });
});
