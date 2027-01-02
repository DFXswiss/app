const mockGetConfig = jest.fn();
const mockGetAccount = jest.fn();
const mockUseWalletApi = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useWalletApi: (token?: string) => mockUseWalletApi(token),
}));
// BitcoinSend.receiveAccount() posts the wallet's 50 receive addresses to the blockchain of the ring's network.
const mockChains: Record<string, string> = {
  mainnet: 'Bitcoin',
  testnet4: 'BitcoinTestnet4',
  regtest: 'BitcoinRegtest',
};
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    bitcoinSend: (session: { bitcoinNetwork: string }) => ({
      receiveAccount: () =>
        mockGetAccount(mockChains[session.bitcoinNetwork], {
          receiveAddresses: Array.from({ length: 50 }, (_, index) => `bc1qaddress${index}`),
        }),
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
// The view of an OpenCryptoPay payment has its own tests (passkey-open-crypto-pay.test.tsx).
const mockReopened = jest.fn();
jest.mock('../components/home/wallet/passkey-open-crypto-pay-send', () => ({ openCryptoPayClient: 'client' }));
jest.mock('../components/home/wallet/passkey-open-crypto-pay', () => ({
  OCP_REOPEN: 'Show the state of this payment',
  OPEN_CRYPTO_PAY_FEATURE: 'openCryptoPay',
  __esModule: true,
  default: (props: { onSent: () => void; onBack: () => void; onDone: () => void }) => {
    mockReopened(props);
    return (
      <div data-testid="ocp">
        <button onClick={props.onSent}>Sent</button>
        <button onClick={props.onBack}>Leave</button>
        <button onClick={props.onDone}>Done</button>
      </div>
    );
  },
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { LOST_LIVE_EVENT, publishLiveVersion } from '../components/home/wallet/passkey-live';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import {
  forgetTransactionConfirmationState,
  transactionConfirmationOn,
} from '../components/home/wallet/passkey-transaction-gate';
import PasskeyTxDetail, {
  knownBitcoinTx,
  outgoingRow,
  TX_LOAD_ERROR,
  TX_NOT_FOUND,
  TX_NOT_FOUND_BODY,
  TX_NOT_LOADED_BODY,
  txStatus,
} from '../components/home/wallet/passkey-tx-detail';
import { FeatureFlags } from '../config/feature-flags';

const TIME = 1764288000;
const onBack = jest.fn();
const onUnknown = jest.fn();

function ring() {
  return {
    wipe: jest.fn(),
    bitcoinAddress: (_account: number, index: number) => ({ address: `bc1qaddress${index}` }),
  };
}

function open(patch: Partial<OpenPasskey> = {}): OpenPasskey {
  const session: OpenPasskey = {
    token: 'wallet-token',
    credentialId: 'cred',
    keys: ring() as unknown as OpenPasskey['keys'],
    bitcoinNetwork: 'mainnet',
    ...patch,
  };
  setOpenPasskey(session);
  return session;
}

const incoming = {
  txid: 'in1',
  confirmed: true,
  height: 870000,
  time: TIME,
  confirmations: 3,
  netAmount: 10000,
  fee: 200,
  direction: 'incoming',
};
const outgoing = {
  txid: 'out1',
  confirmed: false,
  height: null,
  time: null,
  confirmations: 0,
  netAmount: -5000,
  fee: 141,
  direction: 'outgoing',
};
const toSelf = {
  txid: 'self1',
  confirmed: true,
  time: TIME,
  confirmations: 1,
  netAmount: -150,
  fee: 150,
  direction: 'self',
};

// `completeness` is merged into the answer; `{}` leaves historyComplete out.
function answer(
  history: unknown[],
  completeness: { historyComplete?: boolean } = { historyComplete: true },
  payments: { unresolvedPayment?: unknown; outgoing?: unknown[] } = {},
) {
  return (_blockchain: string, body: { receiveAddresses: string[] }) =>
    Promise.resolve({
      balance: { confirmed: 0, unconfirmed: 0, total: 0 },
      addresses: body.receiveAddresses.slice(0, 5).map((address) => ({ address, used: false })),
      history,
      ...completeness,
      ...payments,
    });
}

// A payment wallet-api received, as its account answer lists it (outgoing, unresolvedPayment).
function payment(txid: string, status: string) {
  return {
    txid,
    prepareId: `prep-${txid}`,
    status,
    amount: 5000,
    fee: 141,
    destination: 'bc1qdestination',
    createdAt: '2026-12-08T00:00:00.000Z',
    broadcastAt: null,
    confirmedAt: null,
    blockHeight: null,
    attempts: 0,
    reason: null,
  };
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function renderDetail(id: string) {
  const view = render(<PasskeyTxDetail id={id} onBack={onBack} onUnknown={onUnknown} />);
  await act(async () => undefined);
  return view;
}

function fact(label: string): HTMLElement {
  const term = screen.getByText(label, { selector: 'dt' });
  return term.nextElementSibling as HTMLElement;
}

describe('PasskeyTxDetail', () => {
  beforeEach(() => {
    setOpenPasskey(undefined);
    onBack.mockReset();
    onUnknown.mockReset();
    mockGetConfig.mockReset();
    mockGetAccount.mockReset();
    mockUseWalletApi.mockImplementation(() => ({
      getConfig: mockGetConfig,
    }));
    mockGetConfig.mockResolvedValue({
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
      families: { bitcoin: true },
    });
    mockGetAccount.mockImplementation(answer([incoming, outgoing, toSelf]));
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });

  it('waits without an open passkey and asks wallet-api nothing', async () => {
    await renderDetail('in1');
    expect(screen.getByRole('status')).toHaveTextContent('Loading transaction…');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Transaction');
    expect(mockGetConfig).not.toHaveBeenCalled();
    // Without the glass design the page has that sentence alone.
    expect(screen.queryByTestId('passkey-tx-pending')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).not.toHaveClass('sr-only');
  });

  it('shows placeholders for every value in the glass design when a link opened it', () => {
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyTxDetail id="in1" onBack={onBack} onUnknown={onUnknown} />
      </GlassDesignContext.Provider>,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Transaction');
    expect(screen.getByTestId('passkey-tx-pending-amount')).toHaveTextContent(/^$/);
    for (const label of ['Status', 'Date']) expect(fact(label)).toHaveTextContent(/^$/);
    expect(screen.getAllByTestId('passkey-tx-placeholder').length).toBeGreaterThan(4);
  });

  // wallet-api names the OpenCryptoPay payment of a transaction in its account answer: the way back to it after a reload.
  describe('of an OpenCryptoPay payment', () => {
    const REOPEN = { name: 'Show the state of this payment' };
    const paying = (patch: Record<string, unknown> = {}) => ({
      ...payment('q1', 'queued'),
      openCryptoPayId: 'pay-1',
      ...patch,
    });
    const show = async (row: Record<string, unknown>, features: Record<string, boolean> = { openCryptoPay: true }) => {
      mockGetConfig.mockResolvedValue({ networks: { Bitcoin: true }, families: { bitcoin: true }, features });
      mockGetAccount.mockImplementation(answer([], undefined, { unresolvedPayment: null, outgoing: [row] }));
      open();
      await renderDetail(row.txid as string);
    };
    beforeEach(() => mockReopened.mockReset());

    it.each(['Leave', 'Done'])('opens the payment again and comes back with a fresh answer (%s)', async (end) => {
      await show(paying());
      await act(async () => void fireEvent.click(screen.getByRole('button', REOPEN)));
      expect(mockReopened).toHaveBeenLastCalledWith(
        expect.objectContaining({ reopened: { id: 'pay-1', recovering: false }, client: 'client' }),
      );
      const reads = mockGetAccount.mock.calls.length;
      // A recovery that was sent reads wallet-api again below the open view.
      await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Sent' })));
      expect(mockGetAccount).toHaveBeenCalledTimes(reads + 1);
      expect(screen.getByTestId('ocp')).toBeInTheDocument();
      await act(async () => void fireEvent.click(screen.getByRole('button', { name: end })));
      expect(screen.queryByTestId('ocp')).not.toBeInTheDocument();
      expect(mockGetAccount).toHaveBeenCalledTimes(reads + 2);
      expect(screen.getByRole('button', REOPEN)).toBeInTheDocument();
    });

    it('has no bar without the glass design', async () => {
      await show(paying());
      await act(async () => void fireEvent.click(screen.getByRole('button', REOPEN)));
      expect(mockReopened).toHaveBeenLastCalledWith(expect.objectContaining({ backAtTop: false }));
      expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
      expect(screen.getByRole('main')).not.toHaveClass('passkey-tx-main');
    });

    it('has the bar of the Send page in the glass design, whose Back leads to the transaction', async () => {
      mockGetConfig.mockResolvedValue({
        networks: { Bitcoin: true },
        families: { bitcoin: true },
        features: { openCryptoPay: true },
      });
      mockGetAccount.mockImplementation(answer([], undefined, { unresolvedPayment: null, outgoing: [paying()] }));
      open();
      render(
        <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
          <PasskeyTxDetail id="q1" onBack={onBack} onUnknown={onUnknown} />
        </GlassDesignContext.Provider>,
      );
      await act(async () => undefined);
      // As in a browser, the pressed button has the focus (fireEvent alone leaves it on the title).
      const reopen = screen.getByRole('button', REOPEN);
      act(() => reopen.focus());
      expect(reopen).toHaveFocus();
      await act(async () => void fireEvent.click(reopen));
      expect(screen.getByTestId('ocp')).toBeInTheDocument();
      expect(mockReopened).toHaveBeenLastCalledWith(expect.objectContaining({ backAtTop: true }));
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Send$/);
      // The pressed button is gone, so the focus is on the title.
      expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
      expect(screen.getByRole('main')).toHaveClass('passkey-tx-main');
      const back = screen.getByRole('button', { name: 'Back' });
      expect(back).toHaveAttribute('data-glass', 'back');
      act(() => back.focus());
      expect(back).toHaveFocus();
      await act(async () => void fireEvent.click(back));
      expect(screen.queryByTestId('ocp')).not.toBeInTheDocument();
      expect(screen.getByRole('button', REOPEN)).toBeInTheDocument();
      expect(onBack).not.toHaveBeenCalled();
      // Back is the same button on both pages: the focus leaves it for the title of the transaction.
      expect(screen.getByRole('heading', { level: 1 })).not.toHaveTextContent(/^Send$/);
      expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    });

    // The page stays as it is; only what wallet-api's switch decides is not offered from an older answer.
    it('offers nothing after a failed read of the config, until one succeeds again', async () => {
      await show(paying());
      expect(screen.getByRole('button', REOPEN)).toBeInTheDocument();
      const title = screen.getByRole('heading', { level: 1 }).textContent as string;
      const config = await mockGetConfig();
      mockGetConfig.mockRejectedValue(new Error('offline'));
      await act(async () => publishLiveVersion());
      expect(screen.queryByRole('button', REOPEN)).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(title);
      mockGetConfig.mockResolvedValue(config);
      await act(async () => publishLiveVersion());
      expect(screen.getByRole('button', REOPEN)).toBeInTheDocument();
    });

    // The open view reads the payment and offers to take its coins back: both end with the feature.
    it.each([
      [
        'turns the feature off',
        { networks: { Bitcoin: true }, families: { bitcoin: true }, features: { openCryptoPay: false } },
      ],
      ['no longer names the feature', { networks: { Bitcoin: true }, families: { bitcoin: true }, features: {} }],
      ['does not answer', undefined],
    ])('closes the open payment when the config %s, and does not open it again by itself', async (_what, changed) => {
      await show(paying());
      const config = await mockGetConfig();
      await act(async () => void fireEvent.click(screen.getByRole('button', REOPEN)));
      expect(screen.getByTestId('ocp')).toBeInTheDocument();
      if (changed) mockGetConfig.mockResolvedValue(changed);
      else mockGetConfig.mockRejectedValue(new Error('offline'));
      await act(async () => publishLiveVersion());
      expect(screen.queryByTestId('ocp')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', REOPEN)).not.toBeInTheDocument();
      mockGetConfig.mockResolvedValue(config);
      await act(async () => publishLiveVersion());
      expect(screen.queryByTestId('ocp')).not.toBeInTheDocument();
      expect(screen.getByRole('button', REOPEN)).toBeInTheDocument();
    });

    it('says that the coins are already on their way back', async () => {
      const cancellation = { txid: 'r1', state: 'pending', fee: 300, refund: 4841, reason: null };
      await show(paying({ status: 'broadcast', cancellation }));
      await act(async () => void fireEvent.click(screen.getByRole('button', REOPEN)));
      expect(mockReopened).toHaveBeenLastCalledWith(
        expect.objectContaining({ reopened: { id: 'pay-1', recovering: true } }),
      );
    });

    it.each([
      ['another payment', paying({ openCryptoPayId: undefined }), { openCryptoPay: true }],
      ['a payment that ended', paying({ status: 'rejected' }), { openCryptoPay: true }],
      ['the transaction that takes its coins back', paying({ replacesTxid: 'p0' }), { openCryptoPay: true }],
      ['a wallet-api that has the feature off', paying(), { openCryptoPay: false }],
      ['a wallet-api that does not name the feature', paying(), {}],
    ])('offers nothing for %s', async (_what, row, features) => {
      await show(row, features);
      expect(screen.getByRole('heading', { level: 1 })).not.toHaveTextContent(TX_NOT_FOUND);
      expect(screen.queryByRole('button', REOPEN)).not.toBeInTheDocument();
    });
  });

  // What the history row hands to this page (knownBitcoinTx), as this page shows it once loaded.
  describe('opened from its history row', () => {
    const known = (id: string, history: unknown[], payments: Record<string, unknown> = {}, opaque = false) =>
      knownBitcoinTx(
        { balance: {}, addresses: [], history, historyComplete: true, ...payments } as never,
        id,
        opaque,
        (key, values) => key.replace(/{{(\w+)}}/g, (_match, name: string) => String(values?.[name])),
        'en-US',
      );

    // Glass design: nothing moves or changes its words when the answer is in.
    it.each([
      ['a payment in a block', 'in1', [incoming], {}],
      ['a payment that comes in', 'in1', [{ ...incoming, confirmed: false, confirmations: 0, time: null }], {}],
      ['a payment this wallet sent', 'p1', [], { outgoing: [payment('p1', 'broadcast')] }],
      ['a payment wallet-api still sends', 'q1', [], { outgoing: [payment('q1', 'queued')] }],
      ['a payment with an open outcome', 'r1', [], { outgoing: [payment('r1', 'rejected')] }],
    ])('shows %s in the glass design as its loaded page does', async (_name, id, history, payments) => {
      const loaded = deferred<unknown>();
      mockGetAccount.mockImplementation(() => loaded.promise);
      open();
      render(
        <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
          <PasskeyTxDetail id={id} known={known(id, history, payments)} onBack={onBack} onUnknown={onUnknown} />
        </GlassDesignContext.Provider>,
      );
      await act(async () => undefined);
      const main = screen.getByRole('main');
      const page = () => ({
        title: screen.getByRole('heading', { level: 1 }).textContent,
        amount: main.querySelector('p.text-3xl')?.textContent,
        note: main.querySelector('.passkey-tx-note')?.textContent,
        card: main.querySelector('dl')?.className,
        facts: Array.from(main.querySelectorAll('dl > div'))
          .slice(0, 2)
          .map((line) => `${line.className}|${line.textContent}`),
      });
      const before = page();
      expect(screen.getByTestId('passkey-tx-pending')).toBeInTheDocument();
      await act(async () =>
        loaded.resolve({ ...(await answer(history as never)('Bitcoin', { receiveAddresses: [] })), ...payments }),
      );
      expect(screen.queryByTestId('passkey-tx-pending')).not.toBeInTheDocument();
      expect(page()).toEqual(before);
    });

    it('shows title, amount, status and date at once, and lets the loaded answer replace them', async () => {
      const account = deferred<unknown>();
      mockGetAccount.mockImplementation(() => account.promise);
      open();
      // The row was read while the payment waited for its block.
      const row = known('in1', [{ ...incoming, confirmed: false, confirmations: 0, time: null }]);
      render(
        <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
          <PasskeyTxDetail id="in1" known={row} onBack={onBack} onUnknown={onUnknown} />
        </GlassDesignContext.Provider>,
      );
      await act(async () => undefined);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Received Bitcoin');
      expect(screen.getByRole('status')).toHaveTextContent('Loading transaction…');
      expect(screen.getByTestId('passkey-tx-pending-amount')).toHaveTextContent('+0.0001 BTC');
      expect(fact('Status')).toHaveTextContent('Unconfirmed');
      expect(fact('Date')).toHaveTextContent('Not yet in a block');

      await act(async () => account.resolve(await answer([incoming])('Bitcoin', { receiveAddresses: [] })));
      expect(fact('Status')).toHaveTextContent(/^Confirmed$/);
      expect(screen.queryByText('Unconfirmed')).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-tx-placeholder')).not.toBeInTheDocument();
    });

    it('shows no value of the row next to a failed load, and Try again', async () => {
      mockGetAccount.mockRejectedValue(new Error('down'));
      open();
      render(<PasskeyTxDetail id="in1" known={known('in1', [incoming])} onBack={onBack} onUnknown={onUnknown} />);
      await act(async () => undefined);
      expect(screen.getByRole('alert')).toHaveTextContent(TX_LOAD_ERROR);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Transaction');
      expect(screen.queryByTestId('passkey-tx-pending-amount')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    });

    it('names a row in the words and colours of its loaded page', () => {
      const date = new Date(TIME * 1000).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
      expect(known('in1', [incoming])).toEqual({
        title: 'Received Bitcoin',
        amount: '+0.0001 BTC',
        proceeds: undefined,
        tone: 'in',
        status: 'Confirmed',
        statusTone: undefined,
        date,
      });
      expect(known('h-self', [{ ...toSelf, historyId: 'h-self' }], {}, true)).toMatchObject({ tone: undefined, date });
      // A payment wallet-api still sends: its outbox row, with wallet-api's status.
      expect(known('q1', [], { outgoing: [payment('q1', 'queued')] })).toMatchObject({
        title: 'Being sent',
        status: 'Being sent',
        tone: 'pending',
        statusTone: 'pending',
      });
    });

    it('keeps the line of the proceeds of a sale', async () => {
      const sale = { amount: '100.00', currency: 'CHF' };
      const row = known('s1', [{ ...outgoing, txid: 's1', sale }]);
      expect(row).toMatchObject({ title: 'Sale of Bitcoin', proceeds: '≈ +100.00 CHF' });
      mockGetAccount.mockImplementation(() => new Promise(() => undefined));
      open();
      render(
        <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
          <PasskeyTxDetail id="s1" known={row} onBack={onBack} onUnknown={onUnknown} />
        </GlassDesignContext.Provider>,
      );
      await act(async () => undefined);
      expect(screen.getByText('≈ +100.00 CHF')).toBeInTheDocument();
    });

    // The loaded page may show the figures of another transaction there: nothing is shown before it is known.
    it('knows nothing of an id its answer does not hold, a payment with a faster version, or a cancellation', () => {
      expect(known('other', [incoming])).toBeUndefined();
      const faster = { ...payment('v2', 'broadcast'), replacesTxid: 'p1', replacementKind: 'speedUp' };
      expect(known('p1', [], { outgoing: [faster, payment('p1', 'broadcast')] })).toBeUndefined();
      const cancelling = { ...payment('x1', 'broadcast'), replacesTxid: 'p1' };
      expect(known('x1', [], { outgoing: [cancelling, payment('p1', 'broadcast')] })).toBeUndefined();
    });
  });

  // A cancellation from this page passes the passkey gate, which follows wallet-api's transactionPasskeyConfirmation of
  // the config this page loads anyway, without a config request of its own (passkey-transaction-gate.ts).
  it.each([true, false])('hands the gate the transaction confirmation of its config (%s)', async (on) => {
    forgetTransactionConfirmationState('wallet-token');
    mockGetConfig.mockResolvedValue({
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
      families: { bitcoin: true },
      features: { transactionPasskeyConfirmation: on },
    });
    open();
    await renderDetail('in1');
    const load = jest.fn(async () => {
      throw new Error('the gate asked for a config of its own');
    });
    await expect(transactionConfirmationOn('wallet-token', load)).resolves.toBe(on);
    expect(load).not.toHaveBeenCalled();
    forgetTransactionConfirmationState('wallet-token');
  });

  it('shows a confirmed incoming payment with every wallet-api field and a mainnet explorer link', async () => {
    open();
    await renderDetail('in1');

    expect(mockUseWalletApi).toHaveBeenCalledWith('wallet-token');
    expect(mockGetAccount.mock.calls[0][0]).toBe('Bitcoin');
    expect(mockGetAccount.mock.calls[0][1].receiveAddresses).toHaveLength(50);
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('Received Bitcoin');
    expect(heading).toHaveFocus();
    expect(fact('Status')).toHaveTextContent('Confirmed (3 confirmations)');
    expect(fact('Status')).not.toHaveClass('text-[#8A5A00]');
    expect(fact('Date')).toHaveTextContent(
      new Date(TIME * 1000).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
    );
    expect(fact('Amount')).toHaveTextContent('+0.0001 BTC');
    expect(screen.getAllByText('+0.0001 BTC')[0]).toHaveClass('text-dfxGreen-300');
    // The fee of a received payment was the sender's; it is not shown.
    expect(screen.queryByText('Network fee', { selector: 'dt' })).not.toBeInTheDocument();
    expect(fact('Network')).toHaveTextContent('Bitcoin');
    expect(fact('Block height')).toHaveTextContent('870000');
    expect(fact('Transaction ID')).toHaveTextContent('in1');
    expect(screen.getByRole('link', { name: 'View in block explorer' })).toHaveAttribute(
      'href',
      'https://mempool.space/tx/in1',
    );
    expect(screen.getByRole('link', { name: 'View in block explorer' })).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('shows a pending outgoing payment with its fee and no explorer link on regtest', async () => {
    open({ bitcoinNetwork: 'regtest', receiveIndex: 2 });
    await renderDetail('out1');

    expect(mockGetAccount.mock.calls[0][0]).toBe('BitcoinRegtest');
    expect(mockGetAccount.mock.calls[0][1].receiveAddresses).toHaveLength(50);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sent Bitcoin');
    expect(fact('Status')).toHaveTextContent('Unconfirmed');
    expect(fact('Status')).toHaveClass('text-[#8A5A00]');
    expect(fact('Date')).toHaveTextContent('Not yet in a block');
    // The net amount on top; below it the payment, the fee and the total apart (no outbox row: no recipient).
    expect(screen.getByText('-0.00005 BTC', { selector: 'p' })).toHaveClass('text-[#8A5A00]');
    expect(fact('Amount')).toHaveTextContent('0.00004859 BTC');
    expect(fact('Network fee')).toHaveTextContent('0.00000141 BTC');
    expect(fact('Total')).toHaveTextContent('0.00005 BTC');
    expect(screen.queryByText('Recipient')).not.toBeInTheDocument();
    expect(fact('Network')).toHaveTextContent('Bitcoin Regtest');
    expect(screen.queryByText('Block height')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows a payment to yourself with one confirmation and a testnet4 explorer link', async () => {
    open({ bitcoinNetwork: 'testnet4' });
    await renderDetail('self1');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sent to yourself');
    expect(fact('Status')).toHaveTextContent('Confirmed (1 confirmation)');
    expect(fact('Network fee')).toHaveTextContent('0.0000015 BTC');
    const amount = screen.getAllByText('-0.0000015 BTC')[0];
    expect(amount).not.toHaveClass('text-dfxGreen-300');
    expect(amount).not.toHaveClass('text-[#8A5A00]');
    expect(screen.getByRole('link', { name: 'View in block explorer' })).toHaveAttribute(
      'href',
      'https://mempool.space/testnet4/tx/self1',
    );
  });

  describe('chain icon of the network line', () => {
    const original = FeatureFlags.walletOnchainIcon;
    afterEach(() => {
      FeatureFlags.walletOnchainIcon = original;
    });

    it('marks the network of the transaction as on-chain while walletOnchainIcon is on', async () => {
      FeatureFlags.walletOnchainIcon = true;
      open();
      await renderDetail('in1');
      const icons = screen.getAllByRole('img', { name: 'On-chain' });
      // Only the network line carries it.
      expect(icons).toHaveLength(1);
      expect(fact('Network')).toContainElement(icons[0]);
      expect(fact('Network')).toHaveTextContent(/^Bitcoin$/);
      expect(icons[0]).toHaveAttribute('title', 'On-chain');
    });

    it('marks nothing while walletOnchainIcon is off', async () => {
      FeatureFlags.walletOnchainIcon = false;
      open();
      await renderDetail('in1');
      expect(fact('Network')).toHaveTextContent(/^Bitcoin$/);
      expect(screen.queryByRole('img', { name: 'On-chain' })).toBeNull();
    });
  });

  it('omits a fee wallet-api did not report', async () => {
    mockGetAccount.mockImplementation(answer([{ ...outgoing, fee: null }]));
    open();
    await renderDetail('out1');
    expect(screen.queryByText('Network fee', { selector: 'dt' })).not.toBeInTheDocument();
  });

  it('names the status from wallet-api fields only', () => {
    const t = (key: string, values?: Record<string, string | number>) =>
      `${key}${values ? JSON.stringify(values) : ''}`;
    const row = { txid: 'x', netAmount: 1, direction: 'incoming' as const };
    expect(txStatus({ ...row, confirmed: false, confirmations: 4 }, t)).toBe('Unconfirmed');
    expect(txStatus({ ...row, confirmed: true }, t)).toBe('Confirmed');
    expect(txStatus({ ...row, confirmed: true, confirmations: null }, t)).toBe('Confirmed');
    expect(txStatus({ ...row, confirmed: true, confirmations: 1 }, t)).toBe('Confirmed (1 confirmation)');
    expect(txStatus({ ...row, confirmed: true, confirmations: 6 }, t)).toBe(
      'Confirmed ({{count}} confirmations){"count":6}',
    );
  });

  it('shows a named glass back circle on the Bitcoin detail page', async () => {
    open();
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyTxDetail id="in1" onBack={onBack} onUnknown={onUnknown} />
      </GlassDesignContext.Provider>,
    );
    await act(async () => undefined);
    const back = screen.getByRole('button', { name: 'Back' });
    expect(back).toHaveAttribute('data-glass', 'back');
    expect(back).toHaveClass('h-11', 'w-11');
    expect(back.textContent).toBe('');
    expect(back.querySelector('svg[aria-hidden="true"]')).toBeInTheDocument();
    // The title stands beside the circle, the copy sign is drawn.
    const title = screen.getByRole('heading', { level: 1 });
    expect(back.parentElement).toContainElement(title);
    expect(screen.getByRole('main')).toHaveClass('passkey-tx-main');
    const copy = screen.getByRole('button', { name: 'Copy transaction ID' });
    expect(copy.textContent).toBe('');
    expect(copy.querySelector('svg.passkey-copy-icon')).toHaveAttribute('viewBox', '0 0 24 24');
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  describe('the facts in the glass design', () => {
    async function renderGlass(id: string) {
      render(
        <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
          <PasskeyTxDetail id={id} onBack={onBack} onUnknown={onUnknown} />
        </GlassDesignContext.Provider>,
      );
      await act(async () => undefined);
    }

    it('gives the confirmations a line and an incoming payment no fee', async () => {
      mockGetAccount.mockImplementation(answer([{ ...incoming, fee: 141, confirmations: 6, height: 900000 }]));
      open();
      await renderGlass('in1');
      expect(fact('Status')).toHaveTextContent(/^Confirmed$/);
      expect(fact('Confirmations')).toHaveTextContent(/^6$/);
      expect(fact('Block height')).toHaveTextContent('900,000');
      expect(screen.queryByText('Network fee')).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-tx-unconfirmed')).not.toBeInTheDocument();
    });

    it('says of a payment in no block that nothing has to be done', async () => {
      mockGetAccount.mockImplementation(
        answer([{ ...outgoing, confirmed: false, confirmations: 0, height: null, time: null }]),
      );
      open();
      await renderGlass('out1');
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sent Bitcoin');
      expect(fact('Status')).toHaveTextContent(/^Unconfirmed$/);
      expect(screen.getByTestId('passkey-tx-unconfirmed')).toHaveTextContent('You do not have to do anything.');
    });

    it('keeps what it says of a payment wallet-api did not send yet', async () => {
      mockGetAccount.mockImplementation(
        answer([], undefined, { unresolvedPayment: payment('q1', 'queued'), outgoing: [payment('q1', 'queued')] }),
      );
      open();
      await renderGlass('q1');
      expect(screen.getByRole('heading', { level: 1 })).not.toHaveTextContent('Sent Bitcoin');
      expect(screen.queryByTestId('passkey-tx-unconfirmed')).not.toBeInTheDocument();
      expect(fact('Block height')).toHaveTextContent('Not yet in a block');
    });

    // The payment can still be confirmed (outcomeOpen); its replacement, once refused, comes into no block.
    it.each(['rejected', 'failed'] as const)('says a %s payment is in no block yet', async (state) => {
      mockGetAccount.mockImplementation(answer([], { historyComplete: true }, { outgoing: [payment('r1', state)] }));
      open();
      await renderGlass('r1');
      expect(fact('Status')).toHaveTextContent(/^Outcome open$/);
      expect(fact('Block height')).toHaveTextContent('Not yet in a block');
    });

    it.each(['rejected', 'failed'] as const)('names no block a %s cancellation waits for', async (state) => {
      const refused = { ...payment('r1', state), replacesTxid: 'p1' };
      mockGetAccount.mockImplementation(answer([], { historyComplete: true }, { outgoing: [refused] }));
      open();
      await renderGlass('r1');
      expect(fact('Status')).toBeInTheDocument();
      expect(screen.queryByText('Block height')).not.toBeInTheDocument();
      expect(screen.queryByText('Not yet in a block')).not.toBeInTheDocument();
    });

    it('says of an incoming payment in no block that nothing has to be done', async () => {
      mockGetAccount.mockImplementation(
        answer([{ ...incoming, confirmed: false, confirmations: 0, height: null, time: null }]),
      );
      open();
      await renderGlass('in1');
      expect(screen.getByTestId('passkey-tx-unconfirmed')).toBeInTheDocument();
      expect(screen.queryByText('Confirmations')).not.toBeInTheDocument();
    });

    it('colours only what comes in or waits: a confirmed payment sent has the plain amount', async () => {
      mockGetAccount.mockImplementation(
        answer([{ ...outgoing, confirmed: true, confirmations: 3, height: 205, time: TIME }]),
      );
      open();
      await renderGlass('out1');
      const amount = screen.getByText('-0.00005 BTC', { selector: 'p' });
      expect(amount).not.toHaveClass('text-dfxGreen-300');
      expect(amount).not.toHaveClass('text-[#8A5A00]');
    });

    it('shows the recipient in groups of four and copies it as it is', async () => {
      const writeText = jest.fn().mockResolvedValue(undefined);
      const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
      try {
        mockGetAccount.mockImplementation(
          answer([outgoing], undefined, {
            outgoing: [payment('out1', 'broadcast')],
          }),
        );
        open();
        await renderGlass('out1');
        expect(screen.getByTestId('passkey-tx-recipient')).toHaveTextContent('bc1q dest inat ion');
        await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Copy address' })));
        expect(writeText).toHaveBeenCalledWith('bc1qdestination');
        expect(screen.getByText('Address copied')).toBeInTheDocument();
      } finally {
        if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
        else Reflect.deleteProperty(navigator, 'clipboard');
      }
    });

    it('takes the line that says what was copied away after four seconds', async () => {
      jest.useFakeTimers();
      const writeText = jest.fn().mockResolvedValue(undefined);
      const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
      try {
        open();
        await renderGlass('in1');
        await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Copy transaction ID' })));
        expect(writeText).toHaveBeenCalledWith('in1');
        act(() => void jest.advanceTimersByTime(3_900));
        expect(screen.getByText('Transaction ID copied')).toBeInTheDocument();
        act(() => void jest.advanceTimersByTime(200));
        expect(screen.queryByText('Transaction ID copied')).not.toBeInTheDocument();
      } finally {
        if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
        else Reflect.deleteProperty(navigator, 'clipboard');
        jest.useRealTimers();
      }
    });
  });

  it('says clearly when the txid is not in the history and leads back to the wallet', async () => {
    open();
    await renderDetail('unknown');

    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent(TX_NOT_FOUND);
    expect(heading).toHaveFocus();
    expect(screen.getByText(TX_NOT_FOUND_BODY)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to wallet' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    const back = screen.getByRole('button', { name: /Back$/ });
    expect(back).not.toHaveAttribute('data-glass');
    expect(back).toHaveTextContent(/←\s*Back$/);
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it('says only that the txid is not loaded when wallet-api capped the history', async () => {
    mockGetAccount.mockImplementation(answer([incoming], { historyComplete: false }));
    open();
    await renderDetail('older');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(TX_NOT_FOUND);
    expect(screen.getByText(TX_NOT_LOADED_BODY)).toBeInTheDocument();
    expect(screen.queryByText(TX_NOT_FOUND_BODY)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to wallet' })).toBeInTheDocument();
  });

  it('shows a found txid from a capped history and treats an answer without historyComplete as complete', async () => {
    mockGetAccount.mockImplementation(answer([incoming], { historyComplete: false }));
    open();
    const first = await renderDetail('in1');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Received Bitcoin');
    first.unmount();

    mockGetAccount.mockImplementation(answer([incoming], {}));
    await renderDetail('unknown');
    expect(screen.getByText(TX_NOT_FOUND_BODY)).toBeInTheDocument();
    expect(screen.queryByText(TX_NOT_LOADED_BODY)).not.toBeInTheDocument();
  });

  it('finds nothing when Bitcoin is off or the ring is locked', async () => {
    mockGetConfig.mockResolvedValue({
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
      families: { bitcoin: false },
    });
    open();
    const first = await renderDetail('in1');
    expect(screen.getByText(TX_NOT_FOUND_BODY)).toBeInTheDocument();
    expect(mockGetAccount).not.toHaveBeenCalled();
    first.unmount();

    // The Bitcoin family on, but wallet-api does not offer the session's Bitcoin chain (`networks`): nothing is read.
    mockGetConfig.mockResolvedValue({
      networks: { Bitcoin: false, BitcoinRegtest: false, BitcoinTestnet4: false, BitcoinMutinynet: true },
      families: { bitcoin: true },
    });
    const off = await renderDetail('in1');
    expect(screen.getByText(TX_NOT_FOUND_BODY)).toBeInTheDocument();
    expect(mockGetAccount).not.toHaveBeenCalled();
    off.unmount();

    mockGetConfig.mockResolvedValue({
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
      families: { bitcoin: true },
    });
    open({ keys: undefined });
    await renderDetail('in1');
    expect(screen.getByText(TX_NOT_FOUND_BODY)).toBeInTheDocument();
    expect(mockGetAccount).not.toHaveBeenCalled();
  });

  // Live updates (passkey-live.ts): a wallet-api event reads the open transaction again in the background.
  it('shows the confirmation of the open transaction on a live event, without a loading state', async () => {
    open({ bitcoinNetwork: 'regtest' });
    await renderDetail('out1');
    expect(fact('Status')).toHaveTextContent('Unconfirmed');

    const later = deferred<unknown>();
    mockGetAccount.mockReturnValueOnce(later.promise);
    await act(async () => publishLiveVersion());
    expect(mockGetAccount).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Loading transaction…')).not.toBeInTheDocument();
    expect(fact('Status')).toHaveTextContent('Unconfirmed');

    await act(async () => {
      later.resolve(
        await answer([{ ...outgoing, confirmed: true, height: 870001, time: TIME, confirmations: 1 }])(
          'BitcoinRegtest',
          {
            receiveAddresses: [],
          },
        ),
      );
    });
    expect(fact('Status')).toHaveTextContent('Confirmed (1 confirmation)');
  });

  describe('while events follow each other faster than a read answers', () => {
    const confirmed = (confirmations: number) =>
      answer([{ ...outgoing, confirmed: true, height: 870001, time: TIME, confirmations }])('Bitcoin', {
        receiveAddresses: [],
      });
    // Every call of `mock` from now on waits for the case to answer it.
    function slow(mock: jest.Mock) {
      const asked: ReturnType<typeof deferred<unknown>>[] = [];
      mock.mockImplementation(() => {
        asked.push(deferred());
        return asked[asked.length - 1].promise;
      });
      return asked;
    }
    const event = (polled = false) => act(async () => publishLiveVersion(polled));
    const give = async (asked: ReturnType<typeof deferred<unknown>>, value: unknown) =>
      act(async () => asked.resolve(await value));

    it('shows each answer as it comes, the first one too, and never an older one over a newer one', async () => {
      const asked = slow(mockGetAccount);
      open();
      await renderDetail('out1');
      for (let round = 0; round < 3; round += 1) await event();
      expect(asked).toHaveLength(4);
      await give(asked[0], confirmed(1));
      expect(fact('Status')).toHaveTextContent('Confirmed (1 confirmation)');
      await give(asked[2], confirmed(3));
      expect(fact('Status')).toHaveTextContent('Confirmed (3 confirmations)');
      await give(asked[1], confirmed(2));
      expect(fact('Status')).toHaveTextContent('Confirmed (3 confirmations)');
      await act(async () => asked[3].reject(new Error('offline')));
      expect(fact('Status')).toHaveTextContent('Confirmed (3 confirmations)');
    });

    it('says nothing of the failure of a read a newer one replaced', async () => {
      const asked = slow(mockGetAccount);
      open();
      await renderDetail('out1');
      await event();
      await act(async () => asked[0].reject(new Error('offline')));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      await give(asked[1], confirmed(1));
      expect(fact('Status')).toHaveTextContent('Confirmed (1 confirmation)');
    });

    it('shows the transaction also when the config answers slower than the events come', async () => {
      open();
      await renderDetail('out1');
      const config = await mockGetConfig();
      const configs = slow(mockGetConfig);
      mockGetAccount.mockImplementation(() => confirmed(1));
      for (let round = 0; round < 3; round += 1) await event();
      await give(configs[1], config);
      expect(fact('Status')).toHaveTextContent('Confirmed (1 confirmation)');
      const reads = mockGetAccount.mock.calls.length;
      // The older config decides nothing any more, and its read asks for no transaction.
      await give(configs[0], { ...config, families: { bitcoin: false } });
      expect(fact('Status')).toHaveTextContent('Confirmed (1 confirmation)');
      expect(mockGetAccount).toHaveBeenCalledTimes(reads);
      await act(async () => configs[2].reject(new Error('offline')));
      expect(fact('Status')).toHaveTextContent('Confirmed (1 confirmation)');
    });

    it('takes no older config once the newest one failed', async () => {
      open();
      await renderDetail('out1');
      const config = await mockGetConfig();
      const configs = slow(mockGetConfig);
      await event();
      await event();
      const reads = mockGetAccount.mock.calls.length;
      await act(async () => configs[1].reject(new Error('offline')));
      await give(configs[0], config);
      expect(mockGetAccount).toHaveBeenCalledTimes(reads);
    });

    it('brings no transaction back from before wallet-api switched Bitcoin off', async () => {
      open();
      await renderDetail('out1');
      const asked = slow(mockGetAccount);
      await event();
      mockGetConfig.mockResolvedValue({ networks: { Bitcoin: true }, families: { bitcoin: false } });
      await event();
      await give(asked[0], confirmed(1));
      expect(screen.getByText(TX_NOT_FOUND_BODY)).toBeInTheDocument();
    });

    it('shows no answer that was asked for another transaction', async () => {
      const asked = slow(mockGetAccount);
      open();
      const view = await renderDetail('out1');
      view.rerender(<PasskeyTxDetail id="in1" onBack={onBack} onUnknown={onUnknown} />);
      await give(asked[0], confirmed(1));
      expect(screen.getByRole('status')).toHaveTextContent('Loading transaction…');
    });

    it('still repeats the newest read after an older one succeeded', async () => {
      jest.useFakeTimers();
      try {
        const asked = slow(mockGetAccount);
        open();
        await renderDetail('out1');
        await event();
        await give(asked[0], confirmed(1));
        await act(async () => asked[1].reject(new Error('offline')));
        await act(async () => void jest.advanceTimersByTime(1000));
        expect(asked).toHaveLength(3);
      } finally {
        jest.useRealTimers();
      }
    });

    it('logs no lost event when the read of the safety poll brings a change an event announced meanwhile', async () => {
      const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const lost = () => log.mock.calls.filter(([text]) => text === LOST_LIVE_EVENT).length;
      try {
        open();
        await renderDetail('out1');
        const asked = slow(mockGetAccount);
        await event(true);
        await event();
        await give(asked[0], confirmed(1));
        expect(lost()).toBe(0);
        await give(asked[1], confirmed(1));
        await event(true);
        await give(asked[2], confirmed(2));
        expect(lost()).toBe(1);
      } finally {
        log.mockRestore();
      }
    });
  });

  it('keeps the open transaction when the read of a live event fails', async () => {
    open();
    await renderDetail('in1');
    mockGetAccount.mockRejectedValueOnce(new Error('offline'));
    await act(async () => publishLiveVersion());
    expect(mockGetAccount).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Received Bitcoin');
  });

  it('keeps a page that found nothing on a live event: no loading state, and no error when the read fails', async () => {
    open();
    await renderDetail('nope');
    expect(screen.getByText(TX_NOT_FOUND_BODY)).toBeInTheDocument();

    const later = deferred<unknown>();
    mockGetAccount.mockReturnValueOnce(later.promise);
    await act(async () => publishLiveVersion());
    expect(mockGetAccount).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Loading transaction…')).not.toBeInTheDocument();
    expect(screen.getByText(TX_NOT_FOUND_BODY)).toBeInTheDocument();

    await act(async () => later.reject(new Error('offline')));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText(TX_NOT_FOUND_BODY)).toBeInTheDocument();
  });

  it('keeps reporting a failed load when the read of a live event fails too', async () => {
    mockGetAccount.mockRejectedValue(new Error('offline'));
    open();
    await renderDetail('in1');
    expect(screen.getByRole('alert')).toHaveTextContent(TX_LOAD_ERROR);
    await act(async () => publishLiveVersion());
    expect(mockGetAccount).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alert')).toHaveTextContent(TX_LOAD_ERROR);
  });

  it('reports a failed load and loads again on retry', async () => {
    mockGetAccount.mockRejectedValueOnce(new Error('offline'));
    open();
    await renderDetail('in1');

    expect(screen.getByRole('alert')).toHaveTextContent(TX_LOAD_ERROR);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Transaction');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Received Bitcoin');
  });

  it('drops answers that arrive after the page closed', async () => {
    const config = deferred<unknown>();
    mockGetConfig.mockReturnValueOnce(config.promise);
    open();
    const first = render(<PasskeyTxDetail id="in1" onBack={onBack} onUnknown={onUnknown} />);
    first.unmount();
    await act(async () =>
      config.resolve({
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
        families: { bitcoin: true },
      }),
    );
    expect(mockGetAccount).not.toHaveBeenCalled();

    const account = deferred<unknown>();
    mockGetAccount.mockReturnValueOnce(account.promise);
    const second = render(<PasskeyTxDetail id="in1" onBack={onBack} onUnknown={onUnknown} />);
    await act(async () => undefined);
    second.unmount();
    await act(async () => account.resolve({ addresses: [], history: [incoming] }));

    const failed = deferred<unknown>();
    mockGetConfig.mockReturnValueOnce(failed.promise);
    const third = render(<PasskeyTxDetail id="in1" onBack={onBack} onUnknown={onUnknown} />);
    third.unmount();
    await act(async () => failed.reject(new Error('late')));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('copies the transaction id and says when the clipboard is missing or refuses', async () => {
    const writeText = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    open();
    await renderDetail('in1');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy transaction ID' }));
    });
    expect(writeText).toHaveBeenCalledWith('in1');
    expect(screen.getByText('Transaction ID copied')).toHaveAttribute('role', 'status');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy transaction ID' }));
    });
    expect(screen.getByText('Clipboard is not available.')).toBeInTheDocument();

    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy transaction ID' }));
    });
    expect(screen.getByText('Clipboard is not available.')).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it("shows a payment wallet-api still sends, from its account answer, with wallet-api's status", async () => {
    mockGetAccount.mockImplementation(
      answer(
        [incoming],
        { historyComplete: true },
        { unresolvedPayment: payment('q1', 'queued'), outgoing: [payment('q1', 'queued')] },
      ),
    );
    open({ bitcoinNetwork: 'regtest' });
    await renderDetail('q1');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Being sent');
    expect(fact('Status')).toHaveTextContent('Being sent');
    expect(fact('Status')).toHaveClass('text-[#8A5A00]');
    expect(fact('Date')).toHaveTextContent('Not yet in a block');
    expect(fact('Amount')).toHaveTextContent('0.00005 BTC');
    expect(fact('Network fee')).toHaveTextContent('0.00000141 BTC');
    expect(fact('Total')).toHaveTextContent('0.00005141 BTC');
    expect(fact('Recipient')).toHaveTextContent('0.00005 BTC');
    expect(screen.getByTestId('passkey-tx-recipient')).toHaveTextContent('bc1qdestination');
  });

  describe('payment amount, fee, total, recipient and both transactions of a cancelled payment', () => {
    // A real cancelled payment: 2000 sats plus a 141 sats fee, replaced by a cancellation with a 251 sats fee that paid
    // 38181 sats back to the wallet.
    const ORIGINAL = '49f1771699ef77d96ef9ff9e5e2336e2c48c7f5f506c8b238b4360edce491361';
    const REPLACEMENT = '34e76aa229157f3b81d62c68ae3c5f334832fd9b1e7aac3157296d9e0cf25746';
    const DESTINATION = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
    const sent = (iso: string) => new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
    const original = (state: string, status = 'replaced') => ({
      ...payment(ORIGINAL, status),
      amount: 2000,
      destination: DESTINATION,
      broadcastAt: '2026-12-08T10:00:05.000Z',
      replacesTxid: null,
      cancellable: false,
      cancellation: { txid: REPLACEMENT, state, fee: 251, refund: 38_181, reason: null },
    });
    const replacement = (status: string) => ({
      ...payment(REPLACEMENT, status),
      amount: 38_181,
      fee: 251,
      destination: 'bc1qaddress3',
      createdAt: '2026-12-08T10:20:00.000Z',
      broadcastAt: '2026-12-08T10:20:02.000Z',
      replacesTxid: ORIGINAL,
      cancellation: null,
    });
    const card = (id: string) => screen.getByTestId(id);

    function expectCards(originalStatus: string, replacementStatus: string, refundInCard = true): void {
      const first = card('passkey-tx-original');
      expect(first).toHaveTextContent('Original transaction');
      expect(first).toHaveTextContent(ORIGINAL);
      expect(card('passkey-tx-original-status')).toHaveTextContent(originalStatus);
      expect(first).toHaveTextContent('Network fee0.00000141 BTC');
      expect(first).toHaveTextContent(`Sent${sent('2026-12-08T10:00:05.000Z')}`);
      const second = card('passkey-tx-replacement');
      expect(second).toHaveTextContent('Cancellation transaction');
      expect(second).toHaveTextContent(REPLACEMENT);
      expect(card('passkey-tx-replacement-status')).toHaveTextContent(replacementStatus);
      expect(second).toHaveTextContent('Network fee0.00000251 BTC');
      if (refundInCard) expect(second).toHaveTextContent('Refund to your wallet0.00038181 BTC');
      else expect(second).not.toHaveTextContent('Refund to your wallet');
      expect(second).toHaveTextContent(`Sent${sent('2026-12-08T10:20:02.000Z')}`);
    }

    it('shows the cancelled payment with its recipient, its amounts and both transactions', async () => {
      mockGetAccount.mockImplementation(
        answer([], { historyComplete: true }, { outgoing: [original('cancelled'), replacement('confirmed')] }),
      );
      open();
      await renderDetail(ORIGINAL);

      expect(fact('Amount')).toHaveTextContent('0.00002 BTC');
      expect(fact('Network fee')).toHaveTextContent('0.00000141 BTC');
      expect(fact('Total')).toHaveTextContent('0.00002141 BTC');
      expect(fact('Recipient')).toHaveTextContent('0.00002 BTC');
      expect(screen.getByTestId('passkey-tx-recipient')).toHaveTextContent(DESTINATION);
      // The note says once how much came back; the cancellation card does not repeat it.
      expectCards('Cancelled', 'Confirmed', false);
      expect(screen.getByTestId('passkey-cancellation')).toHaveTextContent(
        'This payment was cancelled. 0.00038181 BTC came back to your wallet.',
      );
      expect(screen.getAllByText(/0\.00038181 BTC/)).toHaveLength(1);
      // Each transaction links its own explorer page.
      const links = screen
        .getAllByRole('link', { name: 'View in block explorer' })
        .map((link) => link.getAttribute('href'));
      expect(links).toEqual([
        `https://mempool.space/tx/${ORIGINAL}`,
        `https://mempool.space/tx/${ORIGINAL}`,
        `https://mempool.space/tx/${REPLACEMENT}`,
      ]);
      // The fact labels stay unique, so the page keeps one status line and one date.
      expect(screen.getAllByText('Status')).toHaveLength(1);
      expect(screen.getAllByText('Date')).toHaveLength(1);
    });

    it('says «Cancelling…» for the payment and «Unconfirmed» for the cancellation while it waits', async () => {
      mockGetAccount.mockImplementation(
        answer(
          [],
          { historyComplete: true },
          { outgoing: [original('pending', 'broadcast'), replacement('broadcast')] },
        ),
      );
      open({ bitcoinNetwork: 'regtest' });
      await renderDetail(ORIGINAL);
      expectCards('Cancelling…', 'Unconfirmed');
      // No explorer on regtest.
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('shows both transactions from the page of the cancellation, without a recipient or a split', async () => {
      mockGetAccount.mockImplementation(
        answer(
          [
            {
              txid: REPLACEMENT,
              confirmed: true,
              time: TIME,
              confirmations: 1,
              netAmount: -251,
              fee: 251,
              direction: 'self',
            },
          ],
          { historyComplete: true },
          { outgoing: [original('cancelled'), replacement('confirmed')] },
        ),
      );
      open();
      await renderDetail(REPLACEMENT);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sent to yourself');
      expect(fact('Amount')).toHaveTextContent('-0.00000251 BTC');
      expect(screen.queryByText('Total', { selector: 'dt' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-tx-recipient')).not.toBeInTheDocument();
      expectCards('Cancelled', 'Confirmed');
    });

    it('copies the recipient address and each transaction id', async () => {
      const writeText = jest.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      mockGetAccount.mockImplementation(
        answer([], { historyComplete: true }, { outgoing: [original('cancelled'), replacement('confirmed')] }),
      );
      open();
      await renderDetail(ORIGINAL);

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Copy address' }));
      });
      expect(writeText).toHaveBeenLastCalledWith(DESTINATION);
      expect(screen.getByText('Address copied')).toHaveAttribute('role', 'status');

      const copies = screen.getAllByRole('button', { name: 'Copy transaction ID' });
      expect(copies).toHaveLength(3);
      await act(async () => {
        fireEvent.click(copies[2]);
      });
      expect(writeText).toHaveBeenLastCalledWith(REPLACEMENT);
      expect(screen.getByText('Transaction ID copied')).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(copies[1]);
      });
      expect(writeText).toHaveBeenLastCalledWith(ORIGINAL);
    });

    it('shows the cancelled payment by its txid alone when the answer no longer lists it', async () => {
      mockGetAccount.mockImplementation(
        answer(
          [
            {
              txid: REPLACEMENT,
              confirmed: true,
              time: TIME,
              confirmations: 1,
              netAmount: -251,
              fee: 251,
              direction: 'self',
            },
          ],
          { historyComplete: true },
          { outgoing: [{ ...replacement('confirmed'), replacementKind: 'cancel' }] },
        ),
      );
      open();
      await renderDetail(REPLACEMENT);
      const first = card('passkey-tx-original');
      expect(first).toHaveTextContent(ORIGINAL);
      expect(card('passkey-tx-original-status')).toHaveTextContent('Cancelled');
      // Neither its fee nor its date is known.
      expect(first).not.toHaveTextContent('Network fee');
      expect(first).not.toHaveTextContent('Sent');
      expect(card('passkey-tx-replacement')).toHaveTextContent('Refund to your wallet0.00038181 BTC');
    });

    // Nothing came back when the payment beat its cancellation or the network refused the cancellation.
    it.each([
      ['confirmedFirst', 'confirmed', 'failed', 'Confirmed', 'Could not be sent'],
      ['failed', 'broadcast', 'rejected', 'Sent, waiting for confirmation', 'Refused by the Bitcoin network'],
    ])(
      'shows no refund for a cancellation %s, from the page of the payment and of the cancellation',
      async (state, paymentStatus, replacementStatus, originalTitle, replacementTitle) => {
        mockGetAccount.mockImplementation(
          answer(
            [],
            { historyComplete: true },
            { outgoing: [original(state, paymentStatus), replacement(replacementStatus)] },
          ),
        );
        open();
        const first = await renderDetail(ORIGINAL);
        expect(card('passkey-tx-original-status')).toHaveTextContent(originalTitle);
        expect(card('passkey-tx-replacement-status')).toHaveTextContent(replacementTitle);
        expect(card('passkey-tx-replacement')).toHaveTextContent('Network fee0.00000251 BTC');
        expect(screen.queryByText('Refund to your wallet')).not.toBeInTheDocument();
        expect(screen.queryByText(/0\.00038181 BTC/)).not.toBeInTheDocument();
        first.unmount();

        await renderDetail(REPLACEMENT);
        expect(card('passkey-tx-original-status')).toHaveTextContent(originalTitle);
        expect(card('passkey-tx-replacement-status')).toHaveTextContent(replacementTitle);
        expect(screen.queryByText('Refund to your wallet')).not.toBeInTheDocument();
        expect(screen.queryByText(/0\.00038181 BTC/)).not.toBeInTheDocument();
      },
    );

    it('shows no cancellation section for a payment without a cancellation', async () => {
      mockGetAccount.mockImplementation(
        answer(
          [],
          { historyComplete: true },
          { outgoing: [{ ...original('cancelled', 'broadcast'), cancellation: null }] },
        ),
      );
      open();
      await renderDetail(ORIGINAL);
      expect(screen.queryByTestId('passkey-cancel-txs')).not.toBeInTheDocument();
      expect(fact('Recipient')).toHaveTextContent('0.00002 BTC');
    });
  });

  it('shows a payment wallet-api saw confirmed but the loaded history does not hold as confirmed', async () => {
    mockGetAccount.mockImplementation(
      answer(
        [],
        { historyComplete: false },
        {
          outgoing: [{ ...payment('c1', 'confirmed'), blockHeight: 870001, confirmedAt: '2026-12-09T10:00:00.000Z' }],
        },
      ),
    );
    open();
    await renderDetail('c1');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Confirmed');
    expect(fact('Status')).toHaveTextContent('Confirmed');
    expect(fact('Status')).not.toHaveClass('text-[#8A5A00]');
    // The date is wallet-api's confirmation time, never "Not yet in a block".
    expect(fact('Date')).not.toHaveTextContent('Not yet in a block');
    expect(fact('Date')).toHaveTextContent('2026');
  });

  it('dates a payment from the outbox with wallet-api times and keeps none for one still being sent', () => {
    const at = (iso: string) => Date.parse(iso) / 1000;
    expect(outgoingRow({ ...payment('a', 'confirmed'), confirmedAt: '2026-12-09T10:00:00.000Z' }).time).toBe(
      at('2026-12-09T10:00:00.000Z'),
    );
    expect(outgoingRow(payment('b', 'rejected')).time).toBe(at('2026-12-08T00:00:00.000Z'));
    expect(outgoingRow(payment('c', 'failed')).time).toBe(at('2026-12-08T00:00:00.000Z'));
    expect(outgoingRow({ ...payment('d', 'broadcast'), broadcastAt: '2026-12-08T00:01:00.000Z' }).time).toBeNull();
    expect(outgoingRow(payment('e', 'queued')).time).toBeNull();
    expect(outgoingRow({ ...payment('f', 'confirmed'), confirmedAt: null }).time).toBeNull();
    expect(outgoingRow({ ...payment('g', 'rejected'), createdAt: 'not a date' }).time).toBeNull();
  });

  it('shows a cancelling replacement of the outbox as a payment to yourself that costs only its fee', () => {
    expect(outgoingRow({ ...payment('r', 'broadcast'), amount: 38_181, fee: 251, replacesTxid: 'o' })).toEqual(
      expect.objectContaining({ direction: 'self', netAmount: -251, fee: 251 }),
    );
    expect(outgoingRow({ ...payment('p', 'broadcast'), replacesTxid: null })).toEqual(
      expect.objectContaining({ direction: 'outgoing', netAmount: -5141 }),
    );
  });

  it('shows a refused payment of the account answer and a payment listed only as outgoing', async () => {
    mockGetAccount.mockImplementation(answer([], { historyComplete: true }, { outgoing: [payment('r1', 'rejected')] }));
    open();
    const first = await renderDetail('r1');
    // It can still be confirmed: the page names the outcome open and asks not to pay again.
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Payment sent, outcome open');
    expect(fact('Status')).toHaveTextContent('Outcome open');
    expect(fact('Status')).toHaveClass('text-[#8A5A00]');
    expect(screen.getByTestId('passkey-tx-open')).toHaveTextContent(/please do not pay again/);
    expect(screen.queryByText('Refused by the Bitcoin network')).not.toBeInTheDocument();
    first.unmount();

    // A wallet-api without the payment fields: the txid is simply not found.
    mockGetAccount.mockImplementation(answer([]));
    await renderDetail('r1');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(TX_NOT_FOUND);
  });

  // Opaque links: the app's walletOpaqueTxIds and wallet-api's opaqueHistoryIds both on. The page id is wallet-api's
  // historyId; the txid is still shown and used for the explorer link.
  describe('with opaque transaction links', () => {
    const IN_ID = `h-${'I'.repeat(22)}`;
    const OUT_ID = `h-${'O'.repeat(22)}`;
    const QUEUED_ID = `h-${'Q'.repeat(21)}_`;
    const SENT_ID = `h-${'S'.repeat(21)}-`;
    const original = FeatureFlags.walletOpaqueTxIds;

    beforeEach(() => {
      FeatureFlags.walletOpaqueTxIds = true;
      mockGetConfig.mockResolvedValue({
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
        families: { bitcoin: true },
        features: { opaqueHistoryIds: true },
      });
      mockGetAccount.mockImplementation(
        answer(
          [
            { ...incoming, historyId: IN_ID },
            { ...outgoing, historyId: OUT_ID },
          ],
          { historyComplete: true },
          {
            unresolvedPayment: { ...payment('q1', 'queued'), historyId: QUEUED_ID },
            outgoing: [{ ...payment('b1', 'broadcast'), historyId: SENT_ID }],
          },
        ),
      );
    });

    afterEach(() => {
      FeatureFlags.walletOpaqueTxIds = original;
    });

    it('finds a history row by its historyId and still shows its txid and explorer link', async () => {
      open();
      await renderDetail(IN_ID);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Received Bitcoin');
      expect(fact('Transaction ID')).toHaveTextContent('in1');
      expect(screen.getByRole('link', { name: 'View in block explorer' })).toHaveAttribute(
        'href',
        'https://mempool.space/tx/in1',
      );
      expect(onUnknown).not.toHaveBeenCalled();
    });

    it('finds the unresolved and an outgoing payment by their historyId', async () => {
      open();
      const first = await renderDetail(QUEUED_ID);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Being sent');
      expect(fact('Transaction ID')).toHaveTextContent('q1');
      first.unmount();

      await renderDetail(SENT_ID);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sent, waiting for confirmation');
      expect(fact('Transaction ID')).toHaveTextContent('b1');
    });

    it('keeps a page found by its historyId while wallet-api is asked again, and drops it for another id', async () => {
      open();
      const view = await renderDetail(IN_ID);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Received Bitcoin');

      // A new session token asks wallet-api again; the shown entry stays until the answer is in.
      const again = deferred<unknown>();
      mockGetAccount.mockReturnValueOnce(again.promise);
      await act(async () => {
        open({ token: 'wallet-token-2' });
      });
      expect(screen.queryByText('Loading transaction…')).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Received Bitcoin');
      await act(async () =>
        again.resolve({ addresses: [], history: [{ ...incoming, historyId: IN_ID }], historyComplete: true }),
      );
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Received Bitcoin');

      // Another page id is another entry: the page loads it instead of keeping the one before.
      const other = deferred<unknown>();
      mockGetAccount.mockReturnValueOnce(other.promise);
      await act(async () => {
        view.rerender(<PasskeyTxDetail id={OUT_ID} onBack={onBack} onUnknown={onUnknown} />);
      });
      expect(screen.getByRole('status')).toHaveTextContent('Loading transaction…');
      await act(async () =>
        other.resolve({ addresses: [], history: [{ ...outgoing, historyId: OUT_ID }], historyComplete: true }),
      );
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sent Bitcoin');
    });

    it('opens no page for an old txid link: it leaves for the wallet home and never looks the txid up', async () => {
      open();
      await renderDetail('in1');
      expect(onUnknown).toHaveBeenCalledTimes(1);
      expect(mockGetAccount).not.toHaveBeenCalled();
      expect(screen.queryByText('in1')).not.toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('Loading transaction…');
    });

    it('does not match a row by its txid, and says not found for a historyId the wallet does not have', async () => {
      mockGetAccount.mockImplementation(answer([incoming]));
      open();
      const first = await renderDetail(IN_ID);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(TX_NOT_FOUND);
      first.unmount();

      mockGetAccount.mockImplementation(answer([{ ...incoming, historyId: IN_ID }], { historyComplete: false }));
      await renderDetail(OUT_ID);
      expect(screen.getByText(TX_NOT_LOADED_BODY)).toBeInTheDocument();
      expect(onUnknown).not.toHaveBeenCalled();
    });

    it('keeps the txid page while either switch is off', async () => {
      open();
      FeatureFlags.walletOpaqueTxIds = false;
      const first = await renderDetail('in1');
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Received Bitcoin');
      // Off, a historyId names no page.
      first.unmount();
      const second = await renderDetail(IN_ID);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(TX_NOT_FOUND);
      second.unmount();

      FeatureFlags.walletOpaqueTxIds = true;
      mockGetConfig.mockResolvedValue({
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
        families: { bitcoin: true },
        features: { opaqueHistoryIds: false },
      });
      await renderDetail('out1');
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sent Bitcoin');
      expect(onUnknown).not.toHaveBeenCalled();
    });
  });
});
