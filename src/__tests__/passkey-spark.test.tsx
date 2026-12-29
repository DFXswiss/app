const mockUseSparkWallet = jest.fn();
const mockSparkSession = jest.fn();
// The device's own requests of scan to pay for a third-party server (owner decision D2), for the same config.
const mockDeviceLnurl = { payRequest: jest.fn(), invoice: jest.fn() };
const mockSparkLnurl = jest.fn((_config: unknown) => mockDeviceLnurl);

// The lookup routes of scan to pay, as useWalletApi of the wallet's session answers them (stable per token).
const mockLookups = { createLnurlLookup: jest.fn(), getLnurlLookup: jest.fn(), renewLnurlLookup: jest.fn() };
const mockUseWalletApi = jest.fn((_token?: string) => mockLookups);
jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  useSparkWallet: (session: unknown, options: unknown) => mockUseSparkWallet(session, options),
  // A case that resets every mock still gets the stable routes.
  useWalletApi: (token?: string) => mockUseWalletApi(token) ?? mockLookups,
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

jest.mock('../hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: jest.fn(), isCopying: false }) }));
jest.mock('@dfx.swiss/react-components', () => ({ CopyButton: () => null }));

import type { WalletDestination } from '@dfx.swiss/core';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import type { WalletCurrency } from '../components/home/wallet/passkey-price';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import {
  PasskeySparkBalance,
  sparkClaimBlocked,
  sparkClaimText,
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
  type SparkDestinationCheck,
  type SparkSendAhead,
} from '../components/home/wallet/passkey-spark';

import PasskeySparkSend from '../components/home/wallet/passkey-spark-send';
import { PasskeySendPanel } from '../components/home/wallet/passkey-transfer';

type Wallet = Extract<PasskeySpark, { status: 'open' }>['wallet'];

const keys = { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']>;
const SPARK_ON = { families: { spark: true }, sparkNetwork: 'regtest', networks: { Spark: true, Lightning: true } };
const SPARK_OFF = { ...SPARK_ON, families: { spark: false } };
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
  } as unknown as Wallet;
}

interface Device {
  connect: jest.Mock;
  disconnect: jest.Mock;
}

function device(): Device {
  return { connect: jest.fn(() => Promise.resolve()), disconnect: jest.fn(() => Promise.resolve()) };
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
    expect(mockUseSparkWallet).toHaveBeenLastCalledWith(session, {
      sessionToken: 'wallet-token',
      blockchain: BLOCKCHAIN,
    });
    // The lookup routes of scan to pay go with the wallet, with the session of this wallet, and the device's own
    // requests of a third-party server for the same config (owner decision D2).
    expect(seen).toEqual({
      status: 'open',
      wallet,
      lookups: mockLookups,
      deviceLnurl: mockDeviceLnurl,
      confirmation: 'passkey',
      cancelOnClose: { current: undefined },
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

    // The send page then shows the refusal and cancels the payment beside it (passkey-spark-ahead.test.tsx).
    it.each([
      ['Lightning goes off', (ref: { current: Check | undefined }) => checked(ref, passkey(), SPARK_OFF)],
      [
        'the wallet gets another session',
        (ref: { current: Check | undefined }) => {
          mockUseSparkWallet.mockReturnValue({ ...walletState(), checkDestination: jest.fn() });
          return checked(ref, passkey({ token: 'next-token' }));
        },
      ],
    ])('fails a check that still waits when %s', async (_name, next) => {
      const { ref, view } = await mounted();
      const failed = jest.fn();
      void (ref.current as Check)('lightning:LNBCRT1INVOICE').catch(failed);
      await settle();
      expect(failed).not.toHaveBeenCalled();
      view.rerender(next(ref));
      await settle();
      expect(failed).toHaveBeenCalledTimes(1);
    });
  });

  // The payment of a scanned invoice beside that check (passkey-spark-ahead.test.tsx holds its cases).
  it('gives the send page the start of a payment through the wallet as it is now, and takes it away with the wallet', async () => {
    mockSparkSession.mockReturnValue(device());
    const ref: { current: SparkSendAhead | undefined } = { current: undefined };
    const invoice =
      'lnbc2500u1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpu9qrsgquk0rl77nj30yxdy8j9vdx85fkpmdla2087ne0xh8nhedh8w27kyke0lp53ut353s06fv3qfegext0eh0ymjpf39tuven09sam30g4vgpfna3rh';
    const send = jest.fn(() => Promise.resolve());
    const cancelSend = jest.fn();
    const walletAt = (stage: string) => ({
      ...walletState(),
      send,
      cancelSend,
      resetSend: jest.fn(),
      sending: { stage },
    });
    const ahead = (open: OpenPasskey) => (
      <PasskeySparkScope open={open} config={SPARK_ON} aheadRef={ref}>
        <Probe />
      </PasskeySparkScope>
    );
    mockUseSparkWallet.mockReturnValue(walletAt('following'));
    const view = render(ahead(passkey()));
    await settle();
    expect(ref.current?.(invoice, SPARK_ON.networks)).toBeUndefined();

    mockUseSparkWallet.mockReturnValue(walletAt('idle'));
    view.rerender(ahead(passkey()));
    await settle();
    ref.current?.(invoice, SPARK_ON.networks)?.cancel();
    expect(send).toHaveBeenCalledWith({ destination: invoice, scanned: invoice });
    expect(cancelSend).toHaveBeenCalledTimes(1);

    view.rerender(ahead(passkey({ keys: undefined })));
    await settle();
    expect(ref.current).toBeUndefined();
  });

  it.each([
    ['still waits', false, ['cancel', 'disconnect', 'failed']],
    ['was answered and no view took the payment over yet', true, ['cancel', 'disconnect']],
  ])(
    'cancels the payment beside a check before the session is disconnected when the wallet locks and the check %s',
    async (_name, answered, order) => {
      const calls: string[] = [];
      const session = device();
      session.disconnect.mockImplementation(async () => void calls.push('disconnect'));
      mockSparkSession.mockReturnValue(session);
      const invoice =
        'lnbc2500u1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpu9qrsgquk0rl77nj30yxdy8j9vdx85fkpmdla2087ne0xh8nhedh8w27kyke0lp53ut353s06fv3qfegext0eh0ymjpf39tuven09sam30g4vgpfna3rh';
      const walletWith = (patch: Partial<Wallet>) => ({
        ...walletState(patch),
        send: jest.fn(() => Promise.resolve()),
        cancelSend: () => void calls.push('cancel'),
        resetSend: jest.fn(),
        sending: { stage: 'idle' },
      });
      mockUseSparkWallet.mockReturnValue(walletWith({}));
      const checkRef: { current: SparkDestinationCheck | undefined } = { current: undefined };
      const aheadRef: { current: SparkSendAhead | undefined } = { current: undefined };
      const view = (open: OpenPasskey) => (
        <PasskeySparkScope open={open} config={SPARK_ON} checkRef={checkRef} aheadRef={aheadRef}>
          <Probe />
        </PasskeySparkScope>
      );
      const { rerender } = render(view(passkey()));
      await settle();
      expect(aheadRef.current?.(invoice, SPARK_ON.networks)).toBeDefined();
      void checkRef.current?.(invoice).catch(() => calls.push('failed'));
      if (answered) {
        const destination = { status: 'ready', input: invoice, destination: { kind: 'bolt11' } };
        mockUseSparkWallet.mockReturnValue(walletWith({ destination } as never));
        rerender(view(passkey()));
        await settle();
      }

      rerender(view(passkey({ keys: undefined })));
      await settle();
      expect(calls).toEqual(order);
    },
  );

  // The scope and the send page as the desk mounts them (passkey-desk.tsx), with the real payment view.
  describe('with the send page', () => {
    const invoice =
      'lnbc2500u1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpu9qrsgquk0rl77nj30yxdy8j9vdx85fkpmdla2087ne0xh8nhedh8w27kyke0lp53ut353s06fv3qfegext0eh0ymjpf39tuven09sam30g4vgpfna3rh';
    const answer: WalletDestination = {
      kind: 'bolt11',
      family: 'spark',
      normalized: invoice,
      amountSats: 250000,
      amountSource: 'invoice',
    };
    const checkRef: { current: SparkDestinationCheck | undefined } = { current: undefined };
    const aheadRef: { current: SparkSendAhead | undefined } = { current: undefined };
    let calls: string[];
    beforeEach(() => {
      calls = [];
      const session = device();
      session.disconnect.mockImplementation(async () => void calls.push('disconnect'));
      mockSparkSession.mockReturnValue(session);
    });
    const hold = (stage: string, destination: unknown): void =>
      void mockUseSparkWallet.mockReturnValue({
        ...walletState({ destination }),
        send: async () => void calls.push('send'),
        cancelSend: () => void calls.push('cancel'),
        resetSend: jest.fn(),
        sending: stage === 'idle' ? { stage } : { stage, request: { destination: invoice, scanned: invoice } },
      });
    const desk = (config: typeof SPARK_ON, page = true): JSX.Element => (
      <PasskeySparkScope open={passkey()} config={config} checkRef={checkRef} aheadRef={aheadRef}>
        {page ? (
          <PasskeySendPanel
            loadFees={async () => ({ rates: { fast: 9, normal: 4, slow: 1 } })}
            send={jest.fn()}
            onDone={jest.fn()}
            network="mainnet"
            checkDestination={(input) => (checkRef.current as SparkDestinationCheck)(input)}
            prepareAhead={(scanned) => aheadRef.current?.(scanned, SPARK_ON.networks)}
            lightning={(destination, back) => (
              <PasskeySparkSend
                destination={destination}
                currency="CHF"
                networks={SPARK_ON.networks}
                onBack={back}
                onDone={jest.fn()}
              />
            )}
          />
        ) : null}
      </PasskeySparkScope>
    );
    // The invoice is entered while the wallet is at `stage`.
    async function entered(stage: string) {
      hold(stage, { status: 'idle' });
      const view = render(desk(SPARK_ON));
      await settle();
      fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
      const dialog = within(screen.getByRole('dialog', { name: 'Enter address' }));
      fireEvent.change(dialog.getByLabelText('Address or invoice'), { target: { value: invoice } });
      fireEvent.click(dialog.getByRole('button', { name: 'Continue' }));
      await settle();
      return view;
    }
    const answered = async (view: ReturnType<typeof render>): Promise<void> => {
      // A new answer object for each check, as wallet-api's client gives it.
      hold('preparing', { status: 'ready', input: invoice, destination: { ...answer } });
      view.rerender(desk(SPARK_ON));
      await settle();
      expect(screen.getByTestId('passkey-spark-send-preparing')).toBeInTheDocument();
    };

    it('cancels the payment once when Lightning goes off while the check is open, and the page shows the failure', async () => {
      const view = await entered('idle');
      expect(calls).toEqual(['send']);
      view.rerender(desk(SPARK_OFF));
      await settle();
      expect(screen.getByTestId('passkey-send-destination-error')).toBeInTheDocument();
      expect(calls).toEqual(['send', 'cancel', 'disconnect']);
    });

    it.each([
      ['the desk goes away', (view: ReturnType<typeof render>) => view.unmount()],
      ['page and scope go in one step', (view: ReturnType<typeof render>) => view.rerender(desk(SPARK_OFF, false))],
      ['Lightning goes off under the open view', (view: ReturnType<typeof render>) => view.rerender(desk(SPARK_OFF))],
    ])('cancels a payment its view took over once, before the disconnect, when %s', async (_name, close) => {
      const view = await entered('idle');
      await answered(view);
      close(view);
      await settle();
      expect(calls).toEqual(['send', 'cancel', 'disconnect']);
    });

    it('cancels a payment left by its view alone once, and nothing more when the session closes later', async () => {
      const view = await entered('idle');
      await answered(view);
      view.rerender(desk(SPARK_ON, false));
      await settle();
      expect(calls).toEqual(['send', 'cancel']);
      view.unmount();
      await settle();
      expect(calls).toEqual(['send', 'cancel', 'disconnect']);
    });

    it('never cancels a payment that was under way before the scan', async () => {
      const view = await entered('preparing');
      await answered(view);
      view.unmount();
      await settle();
      expect(calls).toEqual(['disconnect']);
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
    const first = device();
    const second = device();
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
    expect(mockUseSparkWallet).toHaveBeenLastCalledWith(second, {
      sessionToken: 'other-token',
      blockchain: BLOCKCHAIN,
    });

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
      cancelOnClose: { current: undefined },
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
      expect(mockUseSparkWallet).toHaveBeenLastCalledWith(shown, {
        sessionToken: 'wallet-token',
        blockchain: BLOCKCHAIN,
      });
      // Without scripted requests of the device the wallet offers none.
      expect(seen).toEqual({
        status: 'open',
        wallet: expect.anything(),
        lookups: mockLookups,
        confirmation: 'passkey',
        cancelOnClose: { current: undefined },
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
        cancelOnClose: { current: undefined },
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
      expect(mockUseSparkWallet).toHaveBeenLastCalledWith(session, {
        sessionToken: 'wallet-token',
        blockchain: BLOCKCHAIN,
      });
      expect((seen as Extract<PasskeySpark, { status: 'open' }>).deviceLnurl).toBe(mockDeviceLnurl);
      delete window.__dfxHandbookSparkLnurl;
    });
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

  it('keeps the last balance and says so when the last read failed', async () => {
    await renderBalance(walletState({ balance: { errorCode: 'PricesNotSynced' } }));

    expect(screen.getByRole('status')).toHaveTextContent(SPARK_BALANCE_FAILED);
    expect(screen.getByRole('status')).not.toHaveTextContent('PricesNotSynced');
    expect(screen.getByTestId('passkey-spark-sats')).toHaveTextContent('2100 sats');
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
