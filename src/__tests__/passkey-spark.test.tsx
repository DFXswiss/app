const mockUseSparkWallet = jest.fn();
const mockSparkSession = jest.fn();
// The device's own requests of scan to pay for a third-party server (owner decision D2), for the same config.
const mockDeviceLnurl = { payRequest: jest.fn(), invoice: jest.fn() };
const mockSparkLnurl = jest.fn((_config: unknown) => mockDeviceLnurl);

// The lookup routes of scan to pay, as useWalletApi of the wallet's session answers them (stable per token).
const mockLookups = { createLnurlLookup: jest.fn(), getLnurlLookup: jest.fn(), renewLnurlLookup: jest.fn() };
const mockUseWalletApi = jest.fn((_token?: string) => mockLookups);
// POST /v1/wallet/spark/refresh of the open wallet: `requestSparkRefresh` of the same useWalletApi, which sends it with
// the token the hook was given.
const mockRequestRefresh = jest.fn();
jest.mock('@dfx.swiss/react', () => ({
  useSparkWallet: (session: unknown, options: unknown) => mockUseSparkWallet(session, options),
  // A case that resets every mock still gets the stable routes.
  useWalletApi: (token?: string) => ({
    ...(mockUseWalletApi(token) ?? mockLookups),
    requestSparkRefresh: () => mockRequestRefresh(token),
  }),
}));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    sparkSession: (session: unknown, config: unknown) => mockSparkSession(session, config),
    // A case that resets every mock still gets the stable requests.
    sparkLnurl: (config: unknown) => mockSparkLnurl(config) ?? mockDeviceLnurl,
  }),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (_match, key: string) => String(values?.[key])),
  }),
}));

import { act, render, screen } from '@testing-library/react';
import type { JSX } from 'react';
import type { WalletCurrency } from '../components/home/wallet/passkey-price';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import {
  PasskeySparkBalance,
  PasskeySparkNotice,
  sparkClaimBlocked,
  sparkClaimText,
  PasskeySparkIncoming,
  PasskeySparkScope,
  SPARK_BALANCE_FAILED,
  SPARK_CONNECTING,
  SPARK_FIAT_STALE,
  SPARK_PAUSED,
  SPARK_RETRYING,
  SPARK_STOP_TEXTS,
  SPARK_UNAVAILABLE,
  sparkConfirmationOf,
  sparkNetworkFor,
  sparkOn,
  sparkStatusText,
  usePasskeySpark,
  type PasskeySpark,
  type SparkCompare,
} from '../components/home/wallet/passkey-spark';
import { forgetSparkStarts, SPARK_COMPARING } from '../components/home/wallet/passkey-spark-refresh';

type Wallet = Extract<PasskeySpark, { status: 'open' }>['wallet'];

const keys = { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']>;
const SPARK_ON = { families: { spark: true }, sparkNetwork: 'regtest', networks: { Spark: true, Lightning: true } };
// The blockchain id of the wallet's Bitcoin routes (regtest wallet), for the destination check of the hook.
const BLOCKCHAIN = 'BitcoinRegtest';

function passkey(patch: Partial<OpenPasskey> = {}): OpenPasskey {
  return { token: 'wallet-token', accountId: 'account-1', keys, bitcoinNetwork: 'regtest', ...patch };
}

// The state the package's hook reports, as far as this file reads it.
const mockCheckDestination = jest.fn();

function walletState(
  patch: {
    session?: Partial<Wallet['session']>;
    balance?: Partial<Wallet['balance']>;
    destination?: unknown;
  } = {},
): Wallet {
  return {
    destination: patch.destination ?? { status: 'idle' },
    checkDestination: mockCheckDestination,
    session: { status: 'running', attempt: 0, ...patch.session },
    balance: {
      sats: 2100,
      fiat: null,
      walletStatus: 'idle',
      walletErrorCode: null,
      syncedAt: '2026-12-01T10:00:00.000Z',
      loadedAt: 1,
      loading: false,
      ...patch.balance,
    },
    payments: { items: [], loadedAt: 1, loading: false },
    sends: { open: [], recent: [], loadedAt: 1, loading: false },
    refresh: () => Promise.resolve(),
  } as unknown as Wallet;
}

interface Device {
  name: string;
  connect: jest.Mock;
  disconnect: jest.Mock;
  state: jest.Mock;
}

function device(name = 'device'): Device {
  return {
    name,
    connect: jest.fn(() => Promise.resolve()),
    disconnect: jest.fn(() => Promise.resolve()),
    state: jest.fn(() => Promise.resolve({ wallet: null })),
  };
}

// The hook gets the session through the link of passkey-spark-live.ts, never a timer of its own.
function expectHooked(session: object, options: { sessionToken: string; blockchain: string }): void {
  const [linked, given] = mockUseSparkWallet.mock.calls[mockUseSparkWallet.mock.calls.length - 1];
  for (const [key, value] of Object.entries(session)) if (typeof value !== 'function') expect(linked[key]).toBe(value);
  expect(given).toEqual({ ...options, refreshMs: 0 });
}

let seen: PasskeySpark | undefined;
function Probe(): JSX.Element {
  seen = usePasskeySpark();
  return <span data-testid="child">desk</span>;
}

function scope(
  open: OpenPasskey,
  config?: {
    families: { spark?: boolean };
    sparkNetwork?: unknown;
  },
  currency: WalletCurrency = 'CHF',
): JSX.Element {
  return (
    <PasskeySparkScope open={open} config={config}>
      <Probe />
      <PasskeySparkBalance currency={currency} />
    </PasskeySparkScope>
  );
}

async function settle(): Promise<void> {
  await act(async () => undefined);
}

beforeEach(() => {
  seen = undefined;
  forgetSparkStarts();
  delete window.__dfxHandbookSpark;
  // One object per test, as the package's hook keeps its state object while nothing changed.
  mockUseSparkWallet.mockReturnValue(walletState());
});

describe('sparkOn', () => {
  it('is on exactly when the config has the spark family on and offers Spark or Lightning (no switch of the app)', () => {
    expect(sparkOn(SPARK_ON)).toBe(true);
    // One session serves either network.
    expect(sparkOn({ families: { spark: true }, networks: { Spark: true } } as never)).toBe(true);
    expect(sparkOn({ families: { spark: true }, networks: { Lightning: true } } as never)).toBe(true);
    expect(sparkOn({ families: { spark: true }, networks: { Spark: false, Lightning: false } } as never)).toBe(false);
    expect(sparkOn({ families: { spark: true } })).toBe(false);
    expect(sparkOn({ families: { spark: false }, networks: { Spark: true, Lightning: true } } as never)).toBe(false);
    expect(sparkOn({ families: {} })).toBe(false);
    expect(sparkOn(undefined)).toBe(false);
  });
});

describe('sparkNetworkFor', () => {
  it('pays a Spark address on Spark and every Lightning destination on Lightning', () => {
    expect(sparkNetworkFor({ kind: 'sparkAddress' })).toBe('Spark');
    expect(sparkNetworkFor({ kind: 'bolt11' })).toBe('Lightning');
    expect(sparkNetworkFor({ kind: 'lnurlPay' })).toBe('Lightning');
    expect(sparkNetworkFor({ kind: 'lightningAddress' })).toBe('Lightning');
  });
});

describe('PasskeySparkScope', () => {
  it.each([
    ['wallet-api has the spark family off', { families: { spark: false }, sparkNetwork: 'regtest' }, passkey()],
    ['wallet-api has not answered its config', undefined, passkey()],
    ['the wallet has no keys', SPARK_ON, passkey({ keys: undefined })],
  ])('builds no session, reads no Spark state and renders nothing of Spark while %s', async (_name, config, open) => {
    render(scope(open, config));
    await settle();

    expect(screen.getByTestId('child')).toHaveTextContent('desk');
    expect(mockSparkSession).not.toHaveBeenCalled();
    expect(mockUseSparkWallet).not.toHaveBeenCalled();
    expect(seen).toBeUndefined();
    expect(screen.queryByTestId('passkey-spark-balance')).not.toBeInTheDocument();
  });

  it('opens the session of the unlocked wallet on the network of the config and hands its state to the desk', async () => {
    const session = device();
    mockSparkSession.mockReturnValue(session);
    const wallet = walletState();
    mockUseSparkWallet.mockReturnValue(wallet);
    const open = passkey();
    render(scope(open, SPARK_ON));
    await settle();

    expect(mockSparkSession).toHaveBeenCalledTimes(1);
    // The session takes the spark family and its network; the networks decided whether it opens at all (sparkOn).
    expect(mockSparkSession).toHaveBeenCalledWith(open, { families: { spark: true }, sparkNetwork: 'regtest' });
    expect(session.connect).toHaveBeenCalledTimes(1);
    expect(session.connect).toHaveBeenCalledWith(keys);
    expectHooked(session, { sessionToken: 'wallet-token', blockchain: BLOCKCHAIN });
    // The lookup routes of scan to pay go with the wallet, with the session of this wallet, and the device's own
    // requests of a third-party server for the same config (owner decision D2).
    expect(seen).toEqual({
      status: 'open',
      wallet: { ...wallet, loadMorePayments: expect.any(Function), declineOpenSend: expect.any(Function) },
      lookups: mockLookups,
      deviceLnurl: mockDeviceLnurl,
      confirmation: 'passkey',
    });
    expect(mockSparkLnurl.mock.calls).toEqual([[{ families: { spark: true }, sparkNetwork: 'regtest' }]]);
    expect(mockUseWalletApi).toHaveBeenLastCalledWith('wallet-token');
    expect(session.disconnect).not.toHaveBeenCalled();
  });

  // Owner decision of 2026-12-15: an e-mail account has no passkey and confirms a Lightning send with its wallet
  // password (sparkSession of wallet-client.ts), so the send page must not name a passkey for it.
  it('names the wallet password as the confirmation of an e-mail session, the passkey for every other', async () => {
    mockSparkSession.mockReturnValue(device());
    const view = render(scope(passkey({ email: { address: 'person@example.com' } }), SPARK_ON));
    await settle();
    expect((seen as Extract<PasskeySpark, { status: 'open' }>).confirmation).toBe('password');

    // A reload of an e-mail session keeps no address: still an e-mail session.
    view.rerender(scope(passkey({ token: 'kept', email: {} }), SPARK_ON));
    await settle();
    expect((seen as Extract<PasskeySpark, { status: 'open' }>).confirmation).toBe('password');

    view.rerender(scope(passkey({ token: 'passkey-token' }), SPARK_ON));
    await settle();
    expect((seen as Extract<PasskeySpark, { status: 'open' }>).confirmation).toBe('passkey');
    expect(sparkConfirmationOf({})).toBe('passkey');
  });

  it('hands on new lookup routes when the session of the wallet answers other ones', async () => {
    mockSparkSession.mockReturnValue(device());
    const view = render(scope(passkey(), SPARK_ON));
    await settle();
    expect((seen as Extract<PasskeySpark, { status: 'open' }>).lookups?.getLnurlLookup).toBe(
      mockLookups.getLnurlLookup,
    );
    const other = { ...mockLookups, getLnurlLookup: jest.fn() };
    mockUseWalletApi.mockReturnValue(other);
    view.rerender(scope(passkey({ token: 'other-token' }), SPARK_ON));
    await settle();
    expect(mockUseWalletApi).toHaveBeenLastCalledWith('other-token');
    expect((seen as Extract<PasskeySpark, { status: 'open' }>).lookups?.getLnurlLookup).toBe(other.getLnurlLookup);
    mockUseWalletApi.mockReturnValue(mockLookups);
  });

  describe('destination check of the send page', () => {
    const answer = { kind: 'bolt11', family: 'spark', normalized: 'lnbcrt1invoice', amountSats: 4200 };
    type Check = (input: string) => Promise<unknown>;

    function checked(ref: { current: Check | undefined }, open = passkey(), config: typeof SPARK_ON = SPARK_ON) {
      return (
        <PasskeySparkScope open={open} config={config} checkRef={ref}>
          <Probe />
        </PasskeySparkScope>
      );
    }

    async function mounted() {
      mockSparkSession.mockReturnValue(device());
      const ref: { current: Check | undefined } = { current: undefined };
      const view = render(checked(ref));
      await settle();
      const show = async (destination: unknown): Promise<void> => {
        mockUseSparkWallet.mockReturnValue(walletState({ destination }));
        view.rerender(checked(ref));
        await settle();
      };
      return { ref, view, show };
    }

    it('gives the send page a check that runs through the Spark wallet and answers what the wallet then holds', async () => {
      const { ref, show } = await mounted();
      const settled = jest.fn();
      const asked = (ref.current as Check)('lightning:LNBCRT1INVOICE').then(settled);

      expect(mockCheckDestination).toHaveBeenCalledTimes(1);
      expect(mockCheckDestination).toHaveBeenCalledWith('lightning:LNBCRT1INVOICE');
      await show({ status: 'checking', input: 'lightning:LNBCRT1INVOICE' });
      expect(settled).not.toHaveBeenCalled();

      await show({ status: 'ready', input: 'lightning:LNBCRT1INVOICE', destination: answer });
      await asked;
      // The very object of the wallet's state: the send view recognises it as the answer the wallet pays.
      expect(settled).toHaveBeenCalledWith(answer);
    });

    it("fails with the wallet's failure, which carries wallet-api's sentence and no error of this device", async () => {
      const { ref, show } = await mounted();
      const asked = (ref.current as Check)('nonsense').then(
        () => 'answered',
        (caught: unknown) => caught,
      );
      const failure = {
        status: 'failed',
        input: 'nonsense',
        code: 'DestinationUnrecognized',
        userMessage: 'This is not a destination this wallet can pay.',
        retryable: false,
      };
      await show(failure);

      await expect(asked).resolves.toBe(failure);
    });

    it('answers only the newest check: the state of another text settles nothing', async () => {
      const { ref, show } = await mounted();
      const first = jest.fn();
      const second = jest.fn();
      void (ref.current as Check)('first').then(first, first);
      void (ref.current as Check)('second').then(second, second);

      await show({ status: 'ready', input: 'first', destination: answer });
      expect(first).not.toHaveBeenCalled();
      expect(second).not.toHaveBeenCalled();

      await show({ status: 'ready', input: 'second', destination: answer });
      expect(second).toHaveBeenCalledWith(answer);
      expect(first).not.toHaveBeenCalled();

      // Settled once: a later state of the wallet answers nothing again.
      await show({ status: 'failed', input: 'second', code: 'unknown' });
      expect(second).toHaveBeenCalledTimes(1);
    });

    it('takes the check away when the wallet locks or Lightning is off, so the send page asks wallet-api itself', async () => {
      const { ref, view } = await mounted();
      expect(ref.current).toBeDefined();

      view.rerender(checked(ref, passkey({ keys: undefined })));
      await settle();
      expect(ref.current).toBeUndefined();

      const off: { current: Check | undefined } = { current: undefined };
      render(checked(off, passkey(), { families: { spark: false }, sparkNetwork: 'regtest' }));
      await settle();
      expect(off.current).toBeUndefined();
    });
  });

  it('closes the session when the desk unmounts', async () => {
    const session = device();
    mockSparkSession.mockReturnValue(session);
    const view = render(scope(passkey(), SPARK_ON));
    await settle();

    view.unmount();

    expect(session.disconnect).toHaveBeenCalledTimes(1);
  });

  it('closes the session when the wallet locks, and shows nothing of Spark any more', async () => {
    const session = device();
    // A disconnect that fails must not surface: the wallet is already locked.
    session.disconnect.mockImplementation(() => Promise.reject(new Error('offline')));
    mockSparkSession.mockReturnValue(session);
    const view = render(scope(passkey(), SPARK_ON));
    await settle();
    expect(screen.getByTestId('passkey-spark-balance')).toBeInTheDocument();

    // The lock drops the keys of the open passkey.
    view.rerender(scope(passkey({ keys: undefined }), SPARK_ON));
    await settle();

    expect(session.disconnect).toHaveBeenCalledTimes(1);
    expect(seen).toBeUndefined();
    expect(screen.queryByTestId('passkey-spark-balance')).not.toBeInTheDocument();
  });

  it('starts a new session for another wallet session and keeps the one it has for the same', async () => {
    const first = device('first');
    const second = device('second');
    mockSparkSession.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const view = render(scope(passkey(), SPARK_ON));
    await settle();

    // The desk reads the config again (reload, sync poll) and patches the session (receive index): same session.
    view.rerender(scope(passkey({ receiveIndex: 3 }), { ...SPARK_ON }));
    await settle();
    expect(mockSparkSession).toHaveBeenCalledTimes(1);
    expect(first.disconnect).not.toHaveBeenCalled();

    const other = passkey({ token: 'other-token', accountId: 'account-2' });
    view.rerender(scope(other, SPARK_ON));
    await settle();
    expect(first.disconnect).toHaveBeenCalledTimes(1);
    expect(mockSparkSession).toHaveBeenLastCalledWith(other, { families: { spark: true }, sparkNetwork: 'regtest' });
    expect(second.connect).toHaveBeenCalledWith(keys);
    expectHooked(second, { sessionToken: 'other-token', blockchain: BLOCKCHAIN });

    // Another network in wallet-api's config is another session as well.
    const third = device();
    mockSparkSession.mockReturnValueOnce(third);
    view.rerender(
      scope(other, { families: { spark: true }, sparkNetwork: 'mainnet', networks: { Spark: true, Lightning: true } }),
    );
    await settle();
    expect(second.disconnect).toHaveBeenCalledTimes(1);
    expect(mockSparkSession).toHaveBeenLastCalledWith(other, { families: { spark: true }, sparkNetwork: 'mainnet' });
  });

  it('says that Lightning could not be started when the session cannot be built', async () => {
    mockSparkSession.mockImplementation(() => {
      throw Object.assign(new Error('regtest on PRD'), { code: 'network-not-allowed' });
    });
    render(scope(passkey(), SPARK_ON));
    await settle();

    expect(seen).toEqual({ status: 'unavailable' });
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_UNAVAILABLE);
    expect(screen.queryByTestId('passkey-spark-sats')).not.toBeInTheDocument();
  });

  it('says that Lightning could not be started when the session does not start', async () => {
    const session = device();
    session.connect.mockImplementation(() => Promise.reject(new Error('The Breez SDK could not be loaded')));
    mockSparkSession.mockReturnValue(session);
    render(scope(passkey(), SPARK_ON));
    await settle();

    expect(seen).toEqual({ status: 'unavailable' });
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_UNAVAILABLE);
  });

  it('ignores a start that fails after the wallet was closed, and starts clean for the next wallet', async () => {
    let failStart: (error: Error) => void = () => undefined;
    const first = device();
    first.connect.mockReturnValue(
      new Promise((_resolve, reject) => {
        failStart = reject;
      }),
    );
    const second = device();
    mockSparkSession.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const view = render(scope(passkey(), SPARK_ON));
    await settle();

    view.rerender(scope(passkey({ token: 'other-token' }), SPARK_ON));
    await settle();
    await act(async () => failStart(new Error('late')));

    expect(seen).toEqual({
      status: 'open',
      wallet: expect.anything(),
      lookups: mockLookups,
      deviceLnurl: mockDeviceLnurl,
      confirmation: 'passkey',
    });
    expect(screen.getByRole('status')).not.toHaveTextContent(SPARK_UNAVAILABLE);
  });

  describe('handbook session', () => {
    const nodeEnv = process.env.NODE_ENV;
    afterEach(() => {
      (process.env as Record<string, string | undefined>).NODE_ENV = nodeEnv;
    });

    it('shows the session the handbook gives instead of building one, outside production builds', async () => {
      const shown = { handbook: true } as unknown as NonNullable<Window['__dfxHandbookSpark']>;
      window.__dfxHandbookSpark = shown;
      const view = render(scope(passkey(), SPARK_ON));
      await settle();

      expect(mockSparkSession).not.toHaveBeenCalled();
      expectHooked(shown, { sessionToken: 'wallet-token', blockchain: BLOCKCHAIN });
      // Without scripted requests of the device the wallet offers none.
      expect(seen).toEqual({
        status: 'open',
        wallet: expect.anything(),
        lookups: mockLookups,
        confirmation: 'passkey',
      });
      view.unmount();
    });

    it("shows the device's scripted requests the handbook gives, never the page's own", async () => {
      window.__dfxHandbookSpark = { handbook: true } as unknown as NonNullable<Window['__dfxHandbookSpark']>;
      const scripted = { payRequest: jest.fn(), invoice: jest.fn() };
      window.__dfxHandbookSparkLnurl = scripted;
      render(scope(passkey(), SPARK_ON));
      await settle();
      expect(mockSparkLnurl).not.toHaveBeenCalled();
      expect(seen).toEqual({
        status: 'open',
        wallet: expect.anything(),
        lookups: mockLookups,
        deviceLnurl: scripted,
        confirmation: 'passkey',
      });
      delete window.__dfxHandbookSparkLnurl;
    });

    it('cannot switch Spark on', async () => {
      window.__dfxHandbookSpark = { handbook: true } as unknown as NonNullable<Window['__dfxHandbookSpark']>;
      render(scope(passkey(), { families: { spark: false }, sparkNetwork: 'regtest' }));
      await settle();

      expect(mockUseSparkWallet).not.toHaveBeenCalled();
      expect(seen).toBeUndefined();
    });

    it('is ignored by a production build', async () => {
      (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
      window.__dfxHandbookSpark = { handbook: true } as unknown as NonNullable<Window['__dfxHandbookSpark']>;
      window.__dfxHandbookSparkLnurl = { payRequest: jest.fn(), invoice: jest.fn() };
      const session = device();
      mockSparkSession.mockReturnValue(session);
      render(scope(passkey(), SPARK_ON));
      await settle();

      expect(mockSparkSession).toHaveBeenCalledTimes(1);
      expectHooked(session, { sessionToken: 'wallet-token', blockchain: BLOCKCHAIN });
      expect((seen as Extract<PasskeySpark, { status: 'open' }>).deviceLnurl).toBe(mockDeviceLnurl);
      delete window.__dfxHandbookSparkLnurl;
    });
  });
});

// wallet-api's constant `sparkRefresh` in the features of its config: with it the open wallet compares with the Spark
// network; without it (an older wallet-api) nothing of that is asked for and nothing of it shows.
describe('the comparison with the Spark network', () => {
  const OFFERED = { ...SPARK_ON, features: { sparkRefresh: true } };
  const RUNNING = {
    id: 'r1',
    status: 'running',
    requestedAt: '2026-12-01T10:00:00.000Z',
    finishedAt: null,
    errorCode: null,
  };
  const DONE = { ...RUNNING, status: 'done', finishedAt: '2026-12-01T10:00:02.000Z' };

  function shown(ref: { current: SparkCompare | undefined }, config: typeof SPARK_ON, open = passkey()): JSX.Element {
    return (
      <PasskeySparkScope open={open} config={config} compareRef={ref}>
        <Probe />
        <PasskeySparkBalance currency="CHF" />
      </PasskeySparkScope>
    );
  }

  // The hook reads the state through the session it was given, as the package's does, and then reports a new state.
  async function read(session: Device, state: object): Promise<void> {
    session.state.mockResolvedValue(state);
    const calls = mockUseSparkWallet.mock.calls;
    await act(async () => void (await calls[calls.length - 1][0].state()));
    mockUseSparkWallet.mockReturnValue(walletState());
  }

  it.each([
    ['a passkey session', passkey()],
    ['an e-mail session, whose seed its password opens', passkey({ email: { address: 'person@example.com' } })],
    ['a password session', passkey({ password: true } as never)],
    ['a session that names no account', passkey({ accountId: undefined })],
  ])('starts by itself once %s runs, shows while it runs and ends with its result', async (_name, open) => {
    const session = device();
    mockSparkSession.mockReturnValue(session);
    mockRequestRefresh.mockResolvedValue({ refresh: RUNNING, joined: false });
    const ref: { current: SparkCompare | undefined } = { current: undefined };
    const view = render(shown(ref, OFFERED, open));
    await settle();

    expect(mockRequestRefresh.mock.calls).toEqual([['wallet-token']]);
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_COMPARING);

    // What arrived shows at once, apart from the balance.
    await read(session, { wallet: { incoming: { count: 1, amountSats: 700 } }, refresh: RUNNING });
    view.rerender(shown(ref, OFFERED, open));
    await settle();
    expect(screen.getByTestId('passkey-spark-incoming')).toHaveTextContent(
      'Incoming: 700 sats, not part of the balance yet.',
    );
    expect(screen.getByTestId('passkey-spark-sats')).toHaveTextContent('2100 sats');

    const outcome = ref.current?.();
    await read(session, { wallet: { incoming: null }, refresh: DONE });
    view.rerender(shown(ref, OFFERED, open));
    await settle();
    await expect(outcome).resolves.toEqual({ kind: 'done' });
    // The visitor's request shared the one under way.
    expect(mockRequestRefresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('passkey-spark-incoming')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).not.toHaveTextContent(SPARK_COMPARING);

    view.unmount();
    expect(ref.current).toBeUndefined();
  });

  it.each([
    ['names no such feature', SPARK_ON],
    ['has it off', { ...SPARK_ON, features: { sparkRefresh: false } }],
  ])('asks for nothing while wallet-api %s', async (_name, config) => {
    mockSparkSession.mockReturnValue(device());
    const ref: { current: SparkCompare | undefined } = { current: undefined };
    render(shown(ref, config));
    await settle();
    expect(mockRequestRefresh).not.toHaveBeenCalled();
    expect(ref.current).toBeUndefined();
    expect(screen.getByRole('status')).toHaveTextContent(/^Updated /);
  });

  describe('on the home, which shows no balance of Lightning', () => {
    function home(comparing?: boolean): JSX.Element {
      return (
        <PasskeySparkScope open={passkey()} config={OFFERED}>
          <PasskeySparkNotice comparing={comparing} />
          <PasskeySparkIncoming />
        </PasskeySparkScope>
      );
    }

    it('says without the asset list that it runs, without an amount, until it ends', async () => {
      const session = device();
      mockSparkSession.mockReturnValue(session);
      mockRequestRefresh.mockResolvedValue({ refresh: RUNNING, joined: false });
      const view = render(home(true));
      await settle();
      expect(screen.getByRole('status')).toHaveTextContent(SPARK_COMPARING);
      expect(screen.getByTestId('passkey-spark-notice')).not.toHaveTextContent('sats');

      await read(session, { wallet: { incoming: null }, refresh: DONE });
      view.rerender(home(true));
      await settle();
      expect(view.container).toBeEmptyDOMElement();
    });

    it('says nothing of it beside the asset list', async () => {
      mockSparkSession.mockReturnValue(device());
      mockRequestRefresh.mockResolvedValue({ refresh: RUNNING, joined: false });
      const view = render(home());
      await settle();
      expect(mockRequestRefresh).toHaveBeenCalledTimes(1);
      expect(view.container).toBeEmptyDOMElement();
    });

    it('says only why Lightning stopped while the session does not run', async () => {
      mockSparkSession.mockReturnValue(device());
      mockRequestRefresh.mockResolvedValue({ refresh: RUNNING, joined: false });
      const view = render(home(true));
      await settle();
      expect(screen.getByRole('status')).toHaveTextContent(SPARK_COMPARING);
      mockUseSparkWallet.mockReturnValue(walletState({ session: { status: 'retrying' } }));
      view.rerender(home(true));
      await settle();
      expect(screen.getByRole('status')).toHaveTextContent(SPARK_RETRYING);
      expect(view.container).not.toHaveTextContent(SPARK_COMPARING);
    });

    it('says each thing once: the comparison, the amount that arrives and why it waits', async () => {
      const session = device();
      mockSparkSession.mockReturnValue(session);
      mockRequestRefresh.mockResolvedValue({ refresh: RUNNING, joined: false });
      const view = render(home(true));
      await settle();
      await read(session, { wallet: { incoming: { count: 1, amountSats: 700 } }, refresh: RUNNING });
      mockUseSparkWallet.mockReturnValue(walletState({ balance: { walletErrorCode: 'claim-sign-context' } as never }));
      view.rerender(home(true));
      await settle();

      expect(screen.getAllByRole('status').map((item) => item.textContent)).toEqual([
        SPARK_COMPARING,
        'Incoming: 700 sats, not part of the balance yet.',
      ]);
      expect(screen.getAllByRole('alert').map((item) => item.textContent)).toEqual([
        'An incoming payment could not be added to your balance yet. It is added with a later update.',
      ]);
      // The one amount is the one of the payment that arrives, never the balance.
      expect(screen.getByTestId('passkey-spark-notice')).not.toHaveTextContent('sats');
      expect(view.container).not.toHaveTextContent('2100');
    });
  });

  it('shows what is incoming only while there is something', () => {
    const { container } = render(<PasskeySparkIncoming />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('sparkStatusText', () => {
  const open = (session: Partial<Wallet['session']>): PasskeySpark => ({
    status: 'open',
    wallet: walletState({ session }),
    confirmation: 'passkey',
  });

  it('says nothing while the session runs', () => {
    expect(sparkStatusText(open({ status: 'running' }))).toBeUndefined();
  });

  it.each([
    ['idle', SPARK_CONNECTING],
    ['starting', SPARK_CONNECTING],
    ['paused', SPARK_PAUSED],
    ['retrying', SPARK_RETRYING],
  ] as const)('names the session state %s', (status, text) => {
    expect(sparkStatusText(open({ status }))).toBe(text);
  });

  it.each([
    ['disabled', 'Lightning is switched off.'],
    ['family-disabled', 'Lightning is switched off.'],
    ['locked', 'The wallet is locked. Open it again to use Lightning.'],
    ['unauthorized', 'Your wallet session has ended. Open the wallet again to use Lightning.'],
    ['identity-in-use', 'Lightning of this wallet is open in another account. Close it there first.'],
  ] as const)('names the stop reason %s', (stopReason, text) => {
    expect(SPARK_STOP_TEXTS[stopReason]).toBe(text);
    expect(sparkStatusText(open({ status: 'stopped', stopReason }))).toBe(text);
  });

  it.each([
    'identity-mismatch',
    'address-missing',
    'account-missing',
    'identity-challenge-invalid',
    'identity-proof-required',
    'identity-proof-invalid',
  ] as const)('shows the general sentence for the stop reason %s', (stopReason) => {
    expect(sparkStatusText(open({ status: 'stopped', stopReason }))).toBe(SPARK_UNAVAILABLE);
  });

  it('shows the general sentence for a stop without a reason and for a session that could not be built', () => {
    expect(sparkStatusText(open({ status: 'stopped' }))).toBe(SPARK_UNAVAILABLE);
    expect(sparkStatusText({ status: 'unavailable' })).toBe(SPARK_UNAVAILABLE);
  });
});

describe('PasskeySparkNotice', () => {
  async function renderNotice(wallet: Wallet): Promise<void> {
    mockSparkSession.mockReturnValue(device());
    mockUseSparkWallet.mockReturnValue(wallet);
    render(
      <PasskeySparkScope open={passkey()} config={SPARK_ON}>
        <PasskeySparkNotice />
      </PasskeySparkScope>,
    );
    await settle();
  }

  it('renders nothing outside the Spark scope', () => {
    const { container } = render(<PasskeySparkNotice />);
    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    ['runs', {}],
    ['starts', { session: { status: 'starting' } }],
    ['pauses', { session: { status: 'paused' } }],
  ] as [string, Parameters<typeof walletState>[0]][])('says nothing while the session %s', async (_case, patch) => {
    await renderNotice(walletState(patch));
    expect(screen.queryByTestId('passkey-spark-notice')).not.toBeInTheDocument();
  });

  it('says why Lightning stopped, without a balance: the asset list has it', async () => {
    await renderNotice(walletState({ session: { status: 'stopped', stopReason: 'identity-in-use' } }));
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_STOP_TEXTS['identity-in-use'] as string);
    expect(screen.getByTestId('passkey-spark-notice')).not.toHaveTextContent('sats');
    expect(screen.queryByTestId('passkey-spark-claim')).not.toBeInTheDocument();
  });

  it.each([
    ['is not reachable', walletState({ session: { status: 'retrying' } }), SPARK_RETRYING],
    ['stopped without a reason', walletState({ session: { status: 'stopped' } }), SPARK_UNAVAILABLE],
  ])('says so while Lightning %s', async (_case, wallet, text) => {
    await renderNotice(wallet);
    expect(screen.getByRole('status')).toHaveTextContent(text);
    expect(screen.getByTestId('passkey-spark-notice')).not.toHaveTextContent('sats');
  });

  it('says that Lightning is unavailable where its session could not be built', async () => {
    mockSparkSession.mockImplementation(() => {
      throw new Error('unknown network');
    });
    mockUseSparkWallet.mockReturnValue(walletState());
    render(
      <PasskeySparkScope open={passkey()} config={SPARK_ON}>
        <PasskeySparkNotice />
      </PasskeySparkScope>,
    );
    await settle();
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_UNAVAILABLE);
    expect(screen.queryByTestId('passkey-spark-claim')).not.toBeInTheDocument();
  });

  it('says both while Lightning is not reachable and an incoming payment waits', async () => {
    await renderNotice(
      walletState({ session: { status: 'retrying' }, balance: { walletErrorCode: 'claim-sign-context' } as never }),
    );
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_RETRYING);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'An incoming payment could not be added to your balance yet. It is added with a later update.',
    );
    expect(screen.getByTestId('passkey-spark-notice')).not.toHaveTextContent('sats');
  });

  it('says that an incoming payment waits, beside a session that runs', async () => {
    await renderNotice(walletState({ balance: { walletErrorCode: 'claim-sign-context' } as never }));
    expect(screen.getByTestId('passkey-spark-claim')).toHaveTextContent(
      'An incoming payment could not be added to your balance yet. It is added with a later update.',
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-notice')).not.toHaveTextContent('sats');
  });
});

describe('PasskeySparkBalance', () => {
  async function renderBalance(wallet: Wallet, currency?: WalletCurrency): Promise<void> {
    mockSparkSession.mockReturnValue(device());
    mockUseSparkWallet.mockReturnValue(wallet);
    render(scope(passkey(), SPARK_ON, currency));
    await settle();
  }

  // The value of the balance as wallet-api answers it (`wallet.balanceFiat`, passed through by the package).
  const FIAT = { chf: '1.52', eur: '1.63', usd: '1.91', priceTime: '2026-12-01T09:59:30.000Z', stale: false };

  it('renders nothing outside the Spark scope', () => {
    const { container } = render(<PasskeySparkBalance currency="CHF" />);
    expect(container).toBeEmptyDOMElement();
  });

  // wallet-api's word (the `errorCode` of the wallet state) that an incoming transfer is too large to claim.
  it.each(['claim-leaf-limit', 'claim-answer-too-large'])(
    'says that an incoming payment cannot be added to the balance while wallet-api reports %s',
    async (code) => {
      await renderBalance(walletState({ balance: { walletStatus: 'error', walletErrorCode: code } as never }));

      expect(screen.getByTestId('passkey-spark-claim')).toHaveTextContent(
        'An incoming payment is too large to be added to your balance right now.',
      );
      expect(screen.getByRole('alert')).not.toHaveTextContent(code);
      // The balance wallet-api holds still shows.
      expect(screen.getByTestId('passkey-spark-sats')).toHaveTextContent('2100 sats');
    },
  );

  // wallet-api's word that an incoming transfer waits because its sync service had no leaf data to hand the device
  // (`claim-sign-context`); the next sync that claims clears it.
  it('says that an incoming payment is added later while wallet-api reports claim-sign-context', async () => {
    await renderBalance(walletState({ balance: { walletErrorCode: 'claim-sign-context' } as never }));

    const claim = screen.getByTestId('passkey-spark-claim');
    expect(claim).toHaveTextContent(
      'An incoming payment could not be added to your balance yet. It is added with a later update.',
    );
    expect(claim).not.toHaveTextContent('claim-sign-context');
    expect(screen.getByTestId('passkey-spark-sats')).toHaveTextContent('2100 sats');
  });

  it('says nothing of that for any other state of the wallet', async () => {
    await renderBalance(walletState({ balance: { walletErrorCode: 'something-else' } as never }));

    expect(screen.queryByTestId('passkey-spark-claim')).not.toBeInTheDocument();
    expect(sparkClaimBlocked(null)).toBe(false);
    expect(sparkClaimBlocked(undefined)).toBe(false);
    expect(sparkClaimText(null)).toBeUndefined();
    expect(sparkClaimText(42)).toBeUndefined();
    expect(sparkClaimText('claim-other')).toBeUndefined();
    expect(sparkClaimText('claim-leaf-limit')).toBe(
      'An incoming payment is too large to be added to your balance right now.',
    );
  });

  it("shows wallet-api's sats and how fresh they are there", async () => {
    await renderBalance(walletState());

    expect(screen.getByRole('region', { name: 'Lightning (Spark)' })).toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-sats')).toHaveTextContent('2100 sats');
    expect(screen.getByRole('status')).toHaveTextContent(
      `Updated ${new Date('2026-12-01T10:00:00.000Z').toLocaleString('en-US')}`,
    );
    // wallet-api names no value of the balance: the row shows none and computes none.
    expect(screen.queryByTestId('passkey-spark-fiat')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-fiat-stale')).not.toBeInTheDocument();
  });

  it.each([
    ['CHF', 'CHF 1.52'],
    ['EUR', '€ 1.63'],
    ['USD', '$ 1.91'],
  ] as [WalletCurrency, string][])(
    "shows wallet-api's value of the balance in the display currency %s, as it names it",
    async (currency, shown) => {
      await renderBalance(walletState({ balance: { fiat: FIAT } }), currency);

      expect(screen.getByTestId('passkey-spark-sats')).toHaveTextContent('2100 sats');
      expect(screen.getByTestId('passkey-spark-fiat')).toHaveTextContent(shown);
      expect(screen.getByTestId('passkey-spark-fiat').textContent).toBe(shown);
      expect(screen.queryByTestId('passkey-spark-fiat-stale')).not.toBeInTheDocument();
    },
  );

  it('shows no value while wallet-api names none for the display currency, also when it names other currencies', async () => {
    await renderBalance(walletState({ balance: { fiat: { ...FIAT, eur: null, stale: true } } }), 'EUR');

    expect(screen.getByTestId('passkey-spark-sats')).toHaveTextContent('2100 sats');
    expect(screen.queryByTestId('passkey-spark-fiat')).not.toBeInTheDocument();
    // Without a value there is nothing a stale mark could belong to.
    expect(screen.queryByTestId('passkey-spark-fiat-stale')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-balance')).not.toHaveTextContent('1.52');
  });

  it("marks the value with wallet-api's stale state", async () => {
    await renderBalance(walletState({ balance: { fiat: { ...FIAT, usd: null, stale: true } } }), 'CHF');

    expect(screen.getByTestId('passkey-spark-fiat')).toHaveTextContent('CHF 1.52');
    expect(screen.getByTestId('passkey-spark-fiat-stale')).toHaveTextContent(SPARK_FIAT_STALE);
  });

  it('shows no value without a balance in sats', async () => {
    await renderBalance(walletState({ balance: { sats: null, fiat: FIAT, syncedAt: null, loadedAt: null } }));

    expect(screen.queryByTestId('passkey-spark-sats')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-fiat')).not.toBeInTheDocument();
  });

  it('keeps the last value beside a session that stopped', async () => {
    await renderBalance(walletState({ session: { status: 'stopped', stopReason: 'locked' }, balance: { fiat: FIAT } }));
    expect(screen.getByTestId('passkey-spark-fiat')).toHaveTextContent('CHF 1.52');
  });

  it('says that the wallet is syncing until wallet-api names a balance and a sync time', async () => {
    await renderBalance(walletState({ balance: { sats: null, syncedAt: null, loadedAt: null } }));

    expect(screen.getByRole('status')).toHaveTextContent('Syncing…');
    expect(screen.queryByTestId('passkey-spark-sats')).not.toBeInTheDocument();
  });

  it('keeps the last balance and says nothing when a later read in the background failed', async () => {
    await renderBalance(walletState({ balance: { errorCode: 'PricesNotSynced' } }));

    expect(screen.getByRole('status')).toHaveTextContent(/^Updated /);
    expect(screen.getByTestId('passkey-spark-sats')).toHaveTextContent('2100 sats');
  });

  it('says that the balance could not be read while there is none, never the code', async () => {
    await renderBalance(
      walletState({ balance: { sats: null, syncedAt: null, loadedAt: null, errorCode: 'PricesNotSynced' } }),
    );

    expect(screen.getByRole('status')).toHaveTextContent(SPARK_BALANCE_FAILED);
    expect(screen.getByRole('status')).not.toHaveTextContent('PricesNotSynced');
  });

  it('shows the stop reason of the session beside the last balance', async () => {
    await renderBalance(walletState({ session: { status: 'stopped', stopReason: 'identity-in-use' } }));

    expect(screen.getByRole('status')).toHaveTextContent(
      'Lightning of this wallet is open in another account. Close it there first.',
    );
    expect(screen.getByTestId('passkey-spark-sats')).toHaveTextContent('2100 sats');
  });

  it('says that it is connecting before the session runs', async () => {
    await renderBalance(
      walletState({ session: { status: 'starting' }, balance: { sats: null, syncedAt: null, loadedAt: null } }),
    );

    expect(screen.getByRole('status')).toHaveTextContent(SPARK_CONNECTING);
    expect(screen.queryByTestId('passkey-spark-sats')).not.toBeInTheDocument();
  });
});
