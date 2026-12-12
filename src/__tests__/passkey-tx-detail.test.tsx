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

import { act, fireEvent, render, screen } from '@testing-library/react';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import PasskeyTxDetail, {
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
    mockGetConfig.mockResolvedValue({ families: { bitcoin: true } });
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
    expect(fact('Amount')).toHaveTextContent('-0.00005 BTC');
    expect(screen.getAllByText('-0.00005 BTC')[0]).toHaveClass('text-[#8A5A00]');
    expect(fact('Network fee')).toHaveTextContent('0.00000141 BTC');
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

  it('says clearly when the txid is not in the history and leads back to the wallet', async () => {
    open();
    await renderDetail('unknown');

    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent(TX_NOT_FOUND);
    expect(heading).toHaveFocus();
    expect(screen.getByText(TX_NOT_FOUND_BODY)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to wallet' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /Back$/ }));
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
    mockGetConfig.mockResolvedValue({ families: { bitcoin: false } });
    open();
    const first = await renderDetail('in1');
    expect(screen.getByText(TX_NOT_FOUND_BODY)).toBeInTheDocument();
    expect(mockGetAccount).not.toHaveBeenCalled();
    first.unmount();

    mockGetConfig.mockResolvedValue({ families: { bitcoin: true } });
    open({ keys: undefined });
    await renderDetail('in1');
    expect(screen.getByText(TX_NOT_FOUND_BODY)).toBeInTheDocument();
    expect(mockGetAccount).not.toHaveBeenCalled();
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
    await act(async () => config.resolve({ families: { bitcoin: true } }));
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
    expect(fact('Amount')).toHaveTextContent('-0.00005141 BTC');
    expect(fact('Network fee')).toHaveTextContent('0.00000141 BTC');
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

  it('shows a refused payment of the account answer and a payment listed only as outgoing', async () => {
    mockGetAccount.mockImplementation(answer([], { historyComplete: true }, { outgoing: [payment('r1', 'rejected')] }));
    open();
    const first = await renderDetail('r1');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Refused by the Bitcoin network');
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
      mockGetConfig.mockResolvedValue({ families: { bitcoin: true }, features: { opaqueHistoryIds: true } });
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
      mockGetConfig.mockResolvedValue({ families: { bitcoin: true }, features: { opaqueHistoryIds: false } });
      await renderDetail('out1');
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sent Bitcoin');
      expect(onUnknown).not.toHaveBeenCalled();
    });
  });
});
