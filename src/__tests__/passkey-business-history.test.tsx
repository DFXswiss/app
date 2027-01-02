const mockUseWalletApi = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useWalletApi: (token?: string) => mockUseWalletApi(token),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string) => text,
  }),
}));
jest.mock('../components/home/wallet/passkey-business', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-business'),
  saveFile: (...args: unknown[]) => mockSaveFile(...args),
}));
const mockSaveFile = jest.fn();

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FeatureFlags } from '../config/feature-flags';
import { type BusinessEntry, type BusinessHistoryClient } from '../components/home/wallet/passkey-business';
import PasskeyBusinessHistory, {
  EXPORT_ERROR,
  EXPORT_SCOPE_HINT,
  HISTORY_LOAD_ERROR,
  keepLoadedPages,
  PasskeyCoinTrackingExport,
  useBusinessClient,
} from '../components/home/wallet/passkey-business-history';
import { publishLiveVersion } from '../components/home/wallet/passkey-live';
import { setOpenPasskey } from '../components/home/wallet/passkey-session';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function entry(id: string, patch: Partial<BusinessEntry> = {}): BusinessEntry {
  return {
    id,
    kind: 'swap',
    state: 'completed',
    time: '2026-12-01T10:30:00.000Z',
    legs: [
      { assetId: 'bitcoin:BTC', amount: '1', direction: 'out' },
      { assetId: 'ethereum:ETH', amount: '22', direction: 'in' },
    ],
    ...patch,
  };
}

function client(patch: Partial<BusinessHistoryClient> = {}): jest.Mocked<BusinessHistoryClient> {
  return {
    getHistory: jest.fn().mockResolvedValue({ entries: [entry('h1')], nextCursor: null }),
    getHistoryEntry: jest.fn(),
    getHistoryReceipt: jest.fn(),
    getCoinTrackingExport: jest.fn(),
    ...patch,
  } as jest.Mocked<BusinessHistoryClient>;
}

// The removed hints about the DFX account link ("Your DFX account is (not) linked ...", "The link to your DFX account
// ...", "DFX did not accept the link ...").
const LINK_HINT = /DFX account is (not )?linked|link to your DFX account/i;

const onOpen = jest.fn();
const fallback = <p>Bitcoin history</p>;

// The exports as the wallet settings show them: with the history client of the open session, as the desk hands it over.
function SessionExport() {
  const { client } = useBusinessClient();
  return client ? <PasskeyCoinTrackingExport client={client} /> : null;
}

// `withExport`: the exports beside the list; the home list itself shows none (they are in the wallet settings).
async function show(withExport = false) {
  const view = render(
    <MemoryRouter>
      <PasskeyBusinessHistory onOpen={onOpen} fallback={fallback} />
      {withExport && <SessionExport />}
    </MemoryRouter>,
  );
  await act(async () => undefined);
  return view;
}

// A first page loaded again in the background (a live event) and the list shown with pages added by «Show more».
describe('keepLoadedPages', () => {
  const shown = {
    status: 'loaded' as const,
    token: 'wallet-token',
    entries: [entry('h1'), entry('h2'), entry('h3')],
    nextCursor: 'c3',
    more: true,
  };

  it('replaces the added pages by the new first page when the two share no entry (a gap may lie between them)', () => {
    expect(keepLoadedPages(shown, { entries: [entry('n1'), entry('n2')], nextCursor: 'c2b' })).toEqual({
      status: 'loaded',
      token: 'wallet-token',
      entries: [entry('n1'), entry('n2')],
      nextCursor: 'c2b',
    });
  });

  it('takes the new first page alone when it already holds the last shown entry', () => {
    expect(keepLoadedPages(shown, { entries: [entry('h0'), entry('h1'), entry('h3')], nextCursor: 'c2b' })).toEqual({
      status: 'loaded',
      token: 'wallet-token',
      entries: [entry('h0'), entry('h1'), entry('h3')],
      nextCursor: 'c2b',
    });
  });

  it('keeps the shown entries after the last one the new first page holds, with the shown cursor', () => {
    expect(keepLoadedPages(shown, { entries: [entry('h0'), entry('h1')], nextCursor: 'c2b' })).toEqual({
      status: 'loaded',
      token: 'wallet-token',
      entries: [entry('h0'), entry('h1'), entry('h2'), entry('h3')],
      nextCursor: 'c3',
      more: true,
    });
  });
});

describe('PasskeyBusinessHistory', () => {
  beforeEach(() => {
    FeatureFlags.walletBusinessHistory = true;
    setOpenPasskey({ token: 'wallet-token', bitcoinNetwork: 'mainnet' });
    onOpen.mockReset();
    mockSaveFile.mockReset();
  });

  afterEach(() => {
    // Unmount first: closing the session under a shown list would start a new load.
    cleanup();
    setOpenPasskey(undefined);
  });

  it('keeps the Bitcoin history while the switch is off', async () => {
    const api = client();
    mockUseWalletApi.mockReturnValue(api);
    FeatureFlags.walletBusinessHistory = false;

    await show();

    expect(screen.getByText('Bitcoin history')).toBeInTheDocument();
    expect(api.getHistory).not.toHaveBeenCalled();
  });

  it('keeps the Bitcoin history while the package has no history calls', async () => {
    mockUseWalletApi.mockReturnValue({ getConfig: jest.fn() });

    await show();

    expect(screen.getByText('Bitcoin history')).toBeInTheDocument();
  });

  it('keeps the Bitcoin history while wallet-api has the switch off', async () => {
    mockUseWalletApi.mockReturnValue(
      client({
        getHistory: jest
          .fn()
          .mockRejectedValue({ statusCode: 403, code: 'WalletFeatureDisabled', message: 'WalletFeatureDisabled' }),
      }),
    );

    await show();

    expect(screen.getByText('Bitcoin history')).toBeInTheDocument();
  });

  it("shows wallet-api's payments as rows of the merged list: the pending entry of one names its state, the others come on top", async () => {
    const payment = (txid: string, status: string, patch: Record<string, unknown> = {}) => ({
      txid,
      prepareId: `prep-${txid}`,
      status,
      amount: 5000,
      fee: 141,
      destination: `bc1q${'d'.repeat(38)}`,
      createdAt: '2026-12-08T00:00:00.000Z',
      broadcastAt: null,
      confirmedAt: null,
      blockHeight: null,
      attempts: 1,
      reason: null,
      ...patch,
    });
    const sending = entry('c-bitcoin-b1', {
      kind: 'send',
      state: 'pending',
      legs: [{ assetId: 'bitcoin:BTC', amount: '0.00005', direction: 'out' }],
      chainTxIds: [{ networkId: 'bitcoin', txId: 'b1' }],
    });
    mockUseWalletApi.mockReturnValue(
      client({ getHistory: jest.fn().mockResolvedValue({ entries: [sending, entry('h1')], nextCursor: null }) }),
    );
    const cancellation = { txid: 'x1', state: 'pending', fee: 392, refund: 4_608, reason: null };
    const rows = [
      payment('q1', 'queued'),
      payment('c1', 'broadcast', { cancellation }),
      payment('r1', 'rejected'),
      payment('f1', 'failed'),
      payment('b1', 'broadcast'),
    ];
    render(
      <MemoryRouter>
        <PasskeyBusinessHistory
          onOpen={onOpen}
          fallback={fallback}
          payments={{ rows: rows as never, pageId: (row) => row.txid }}
        />
      </MemoryRouter>,
    );
    await act(async () => undefined);
    await act(async () => undefined);

    const buttons = screen.getAllByRole('button').filter((button) => /BTC/.test(button.textContent ?? ''));
    expect(buttons.map((button) => button.textContent)).toEqual([
      expect.stringContaining('Being sent'),
      expect.stringContaining('Cancelling…'),
      expect.stringContaining('Payment sent, outcome open'),
      expect.stringContaining('Payment sent, outcome open'),
      expect.stringContaining('Sent, waiting for confirmation'),
    ]);
    // The list shows five rows first; the swap of the merged list follows them.
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByRole('button', { name: /Swapped/ })).toBeInTheDocument();
    // A payment the merged list does not hold opens by its page id, without an entry; its pending entry with the entry.
    fireEvent.click(buttons[0]);
    expect(onOpen).toHaveBeenLastCalledWith('q1', undefined);
    fireEvent.click(buttons[4]);
    expect(onOpen).toHaveBeenLastCalledWith('c-bitcoin-b1', sending);
  });

  describe("keeps wallet-api's payments while the merged list does not show", () => {
    const queued = {
      txid: 'q1',
      prepareId: 'prep-q1',
      status: 'queued',
      amount: 5000,
      fee: 141,
      destination: `bc1q${'d'.repeat(38)}`,
      createdAt: '2026-12-08T00:00:00.000Z',
      broadcastAt: null,
      confirmedAt: null,
      blockHeight: null,
      attempts: 1,
      reason: null,
    };

    async function showWithPayments(rows: unknown[]) {
      render(
        <MemoryRouter>
          <PasskeyBusinessHistory
            onOpen={onOpen}
            fallback={fallback}
            payments={{ rows: rows as never, pageId: (row) => row.txid }}
          />
        </MemoryRouter>,
      );
      await act(async () => undefined);
    }

    it('shows the payment rows above the failed load, and a row opens its Bitcoin page', async () => {
      mockUseWalletApi.mockReturnValue(client({ getHistory: jest.fn().mockRejectedValue(new Error('down')) }));

      await showWithPayments([queued]);

      expect(screen.getByRole('alert')).toHaveTextContent(HISTORY_LOAD_ERROR);
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
      const row = screen.getByRole('button', { name: /Being sent/ });
      fireEvent.click(row);
      expect(onOpen).toHaveBeenCalledTimes(1);
      expect(onOpen.mock.calls[0]).toEqual(['q1']);
    });

    it('shows the payment rows above the loading state, and a row opens its Bitcoin page', async () => {
      mockUseWalletApi.mockReturnValue(client({ getHistory: jest.fn().mockReturnValue(deferred().promise) }));

      await showWithPayments([queued]);

      expect(screen.getByRole('status')).toHaveTextContent('Loading transactions…');
      expect(screen.getAllByRole('heading', { name: 'History' })).toHaveLength(1);
      fireEvent.click(screen.getByRole('button', { name: /Being sent/ }));
      expect(onOpen.mock.calls[0]).toEqual(['q1']);
    });

    it('shows only the state when there is no payment', async () => {
      mockUseWalletApi.mockReturnValue(client({ getHistory: jest.fn().mockRejectedValue(new Error('down')) }));

      await showWithPayments([]);

      expect(screen.getByRole('alert')).toHaveTextContent(HISTORY_LOAD_ERROR);
      expect(screen.queryByText(/Being sent/)).not.toBeInTheDocument();
    });
  });

  it('loads the first page of the open session and shows a merged swap as one entry that opens its page', async () => {
    const api = client();
    mockUseWalletApi.mockReturnValue(api);

    await show();

    expect(mockUseWalletApi).toHaveBeenCalledWith('wallet-token');
    expect(api.getHistory).toHaveBeenCalledWith({ limit: 20 });
    expect(screen.getByText('Swapped')).toBeInTheDocument();
    expect(screen.getByText('−1 BTC / +22 ETH')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Swapped/ }));
    // With its entry, so the desk can open a pending payment of this wallet on its Bitcoin page.
    expect(onOpen).toHaveBeenCalledWith('h1', expect.objectContaining({ id: 'h1' }));
    // The wallet opens no DFX screen beyond the DFX login of buy and sell: no link to the DFX transaction page.
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows an empty history as such', async () => {
    mockUseWalletApi.mockReturnValue(client({ getHistory: jest.fn().mockResolvedValue({ entries: [] }) }));

    await show();

    expect(screen.getByText('No transactions yet.')).toBeInTheDocument();
    // The exports are in the wallet settings, not on the home list.
    expect(screen.queryByRole('button', { name: /Export/ })).not.toBeInTheDocument();
    expect(screen.queryByText(EXPORT_SCOPE_HINT)).not.toBeInTheDocument();
  });

  // The history shows no hint about the link of the DFX account, in any link state, and does not read the link state.
  it.each(['none', 'active', 'revoking', 'revoked', 'refused'] as const)(
    'shows no hint about the DFX account link while the link is %s',
    async (state) => {
      const api = client({
        getDfxLink: jest.fn().mockResolvedValue({ state }),
        getHistory: jest.fn().mockResolvedValue({
          entries: [
            entry('c-Bitcoin-ab', {
              kind: 'receive',
              legs: [{ assetId: 'Bitcoin:BTC', amount: '0.1', direction: 'in' }],
            }),
          ],
          nextCursor: null,
        }),
      });
      mockUseWalletApi.mockReturnValue(api);

      await show();

      expect(screen.getByText('Received')).toBeInTheDocument();
      expect(screen.getByText('+0.1 BTC')).toBeInTheDocument();
      expect(screen.queryByText(LINK_HINT)).not.toBeInTheDocument();
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(api.getDfxLink).not.toHaveBeenCalled();
      // The exports are in the wallet settings, not on the home list.
      expect(screen.queryByRole('button', { name: /Export/ })).not.toBeInTheDocument();
      expect(screen.queryByText(EXPORT_SCOPE_HINT)).not.toBeInTheDocument();
    },
  );

  it('offers no link and grants nothing from the history: the grant belongs to the DFX login', async () => {
    setOpenPasskey({ token: 'wallet-token', bitcoinNetwork: 'mainnet', keys: { ring: true } as never });
    const api = client({
      getDfxLink: jest.fn().mockResolvedValue({ state: 'none' }),
      saveDfxLink: jest.fn().mockResolvedValue({ state: 'active' }),
    });
    mockUseWalletApi.mockReturnValue(api);

    await show();

    expect(screen.getByText('Swapped')).toBeInTheDocument();
    expect(screen.queryByText(LINK_HINT)).not.toBeInTheDocument();
    // The only buttons are the list's own and the two exports; none links, connects or grants.
    expect(screen.queryByRole('button', { name: /\b(link|connect|grant|allow)\b/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(api.saveDfxLink).not.toHaveBeenCalled();
  });

  it.each([
    ['an empty list', []],
    ['nothing', null],
    ['entries that are no list', { entries: {} }],
  ])('shows a failed load, not a broken screen, when wallet-api answers %s', async (_name, answer) => {
    mockUseWalletApi.mockReturnValue(client({ getHistory: jest.fn().mockResolvedValue(answer) }));

    await show();

    expect(screen.getByRole('alert')).toHaveTextContent(HISTORY_LOAD_ERROR);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows the loading state until the answer is in, then a failed load with a retry', async () => {
    const first = deferred<never>();
    const api = client({ getHistory: jest.fn().mockReturnValueOnce(first.promise) });
    mockUseWalletApi.mockReturnValue(api);

    await show();
    expect(screen.getByRole('status')).toHaveTextContent('Loading transactions…');

    await act(async () => first.reject(new Error('down')));
    expect(screen.getByRole('alert')).toHaveTextContent(HISTORY_LOAD_ERROR);

    api.getHistory.mockResolvedValueOnce({ entries: [entry('h2', { kind: 'buy', state: 'pending' })] });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    expect(screen.getByText('Bought')).toBeInTheDocument();
    expect(screen.getByText('Pending')).toBeInTheDocument();
  });

  it('loads the first page again on a reload and keeps the shown list until the answer is in', async () => {
    const again = deferred<{ entries: BusinessEntry[]; nextCursor: null }>();
    const api = client({
      getHistory: jest
        .fn()
        .mockResolvedValueOnce({ entries: [entry('h1')], nextCursor: null })
        .mockReturnValueOnce(again.promise),
    });
    mockUseWalletApi.mockReturnValue(api);

    const view = await show();
    view.rerender(
      <MemoryRouter>
        <PasskeyBusinessHistory onOpen={onOpen} fallback={fallback} reload={1} />
      </MemoryRouter>,
    );
    await act(async () => undefined);
    expect(api.getHistory).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Swapped')).toBeInTheDocument();
    expect(screen.queryByText('Loading transactions…')).not.toBeInTheDocument();

    await act(async () => again.resolve({ entries: [entry('h2', { kind: 'sell' })], nextCursor: null }));
    expect(screen.getByText('Sold')).toBeInTheDocument();
    expect(screen.queryByText('Swapped')).not.toBeInTheDocument();
  });

  // Live updates (passkey-live.ts): a wallet-api event loads the first page again in the background.
  it('shows a new entry on a live event and keeps the shown list until the answer is in', async () => {
    const again = deferred<{ entries: BusinessEntry[]; nextCursor: null }>();
    const api = client({
      getHistory: jest
        .fn()
        .mockResolvedValueOnce({ entries: [entry('h1')], nextCursor: null })
        .mockReturnValueOnce(again.promise),
    });
    mockUseWalletApi.mockReturnValue(api);
    await show();

    await act(async () => publishLiveVersion());
    expect(api.getHistory).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Swapped')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    await act(async () =>
      again.resolve({ entries: [entry('h2', { kind: 'buy', state: 'pending' }), entry('h1')], nextCursor: null }),
    );
    expect(screen.getByText('Bought')).toBeInTheDocument();
    expect(screen.getByText('Swapped')).toBeInTheDocument();
  });

  it('keeps the shown list when the load of a live event fails, and follows wallet-api switching it off', async () => {
    const api = client({
      getHistory: jest
        .fn()
        .mockResolvedValueOnce({ entries: [entry('h1')], nextCursor: null })
        .mockRejectedValueOnce(new Error('down'))
        .mockRejectedValueOnce({ statusCode: 403, code: 'WalletFeatureDisabled', message: 'WalletFeatureDisabled' }),
    });
    mockUseWalletApi.mockReturnValue(api);
    await show();

    await act(async () => publishLiveVersion());
    expect(api.getHistory).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Swapped')).toBeInTheDocument();

    await act(async () => publishLiveVersion());
    expect(screen.getByText('Bitcoin history')).toBeInTheDocument();
  });

  describe('while events follow each other faster than a load answers', () => {
    const page = (kind: BusinessEntry['kind']) => ({ entries: [entry(kind, { kind })], nextCursor: null });
    // The list whose loads all wait for the case to answer them; `events` of them come while the first one is out.
    async function showSlow(events: number) {
      const loads: ReturnType<typeof deferred<ReturnType<typeof page>>>[] = [];
      mockUseWalletApi.mockReturnValue(
        client({
          getHistory: jest.fn(() => {
            loads.push(deferred());
            return loads[loads.length - 1].promise;
          }),
        }),
      );
      const view = await show();
      for (let round = 0; round < events; round += 1) await act(async () => publishLiveVersion());
      expect(loads).toHaveLength(events + 1);
      return { loads, view };
    }

    it('shows each answer as it comes, the first one too, and never an older one over a newer one', async () => {
      const { loads } = await showSlow(3);
      await act(async () => loads[0].resolve(page('buy')));
      expect(screen.getByText('Bought')).toBeInTheDocument();
      await act(async () => loads[2].resolve(page('sell')));
      expect(screen.getByText('Sold')).toBeInTheDocument();
      await act(async () => loads[1].resolve(page('deposit')));
      expect(screen.getByText('Sold')).toBeInTheDocument();
      expect(screen.queryByText('Bank deposit')).not.toBeInTheDocument();
      await act(async () => loads[3].reject(new Error('down')));
      expect(screen.getByText('Sold')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('says nothing of the failure of a load a newer one replaced', async () => {
      const { loads } = await showSlow(1);
      await act(async () => loads[0].reject(new Error('down')));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('Loading transactions…');
    });

    it('brings no older list back once wallet-api says that it has the history off', async () => {
      const { loads } = await showSlow(1);
      await act(async () => loads[1].reject({ statusCode: 403, code: 'WalletFeatureDisabled' }));
      await act(async () => loads[0].resolve(page('buy')));
      expect(screen.getByText('Bitcoin history')).toBeInTheDocument();
    });

    it('takes no answer from before a reload', async () => {
      const { loads, view } = await showSlow(1);
      view.rerender(
        <MemoryRouter>
          <PasskeyBusinessHistory onOpen={onOpen} fallback={fallback} reload={1} />
        </MemoryRouter>,
      );
      await act(async () => loads[1].resolve(page('buy')));
      expect(screen.queryByText('Bought')).not.toBeInTheDocument();
      await act(async () => loads[2].resolve(page('sell')));
      expect(screen.getByText('Sold')).toBeInTheDocument();
    });

    it('takes no answer of the session before when an event comes with the new one', async () => {
      const { loads } = await showSlow(1);
      await act(async () => {
        setOpenPasskey({ token: 'second-token', bitcoinNetwork: 'mainnet' });
        publishLiveVersion();
      });
      await act(async () => loads[1].resolve(page('buy')));
      expect(screen.queryByText('Bought')).not.toBeInTheDocument();
    });
  });

  it('shows a failed load again when the load of a live event after a failure fails too', async () => {
    const api = client({ getHistory: jest.fn().mockRejectedValue(new Error('down')) });
    mockUseWalletApi.mockReturnValue(api);
    await show();
    expect(screen.getByRole('alert')).toHaveTextContent(HISTORY_LOAD_ERROR);
    await act(async () => publishLiveVersion());
    expect(api.getHistory).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alert')).toHaveTextContent(HISTORY_LOAD_ERROR);
  });

  it('shows the loading state again when a reload follows a failed load', async () => {
    const api = client({
      getHistory: jest.fn().mockRejectedValueOnce(new Error('down')).mockReturnValueOnce(deferred().promise),
    });
    mockUseWalletApi.mockReturnValue(api);

    const view = await show();
    expect(screen.getByRole('alert')).toHaveTextContent(HISTORY_LOAD_ERROR);
    view.rerender(
      <MemoryRouter>
        <PasskeyBusinessHistory onOpen={onOpen} fallback={fallback} reload={1} />
      </MemoryRouter>,
    );
    await act(async () => undefined);
    expect(screen.getByRole('status')).toHaveTextContent('Loading transactions…');
  });

  it('drops a late answer of an earlier session', async () => {
    const late = deferred<{ entries: BusinessEntry[] }>();
    const lateFailure = deferred<never>();
    const api = client({
      getHistory: jest
        .fn()
        .mockReturnValueOnce(late.promise)
        .mockReturnValueOnce(lateFailure.promise)
        .mockResolvedValue({ entries: [entry('new', { kind: 'sell' })], nextCursor: null }),
    });
    mockUseWalletApi.mockReturnValue(api);

    await show();
    await act(async () => setOpenPasskey({ token: 'second-token', bitcoinNetwork: 'mainnet' }));
    await act(async () => setOpenPasskey({ token: 'third-token', bitcoinNetwork: 'mainnet' }));
    await act(async () => late.resolve({ entries: [entry('old', { kind: 'referral' })] }));
    await act(async () => lateFailure.reject(new Error('late')));

    expect(screen.getByText('Sold')).toBeInTheDocument();
    expect(screen.queryByText('Referral reward')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  describe('more pages', () => {
    let observe: (entries: { isIntersecting: boolean }[]) => void;

    beforeEach(() => {
      (window as unknown as { IntersectionObserver: unknown }).IntersectionObserver = class {
        constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
          observe = callback;
        }
        observe(): void {
          return undefined;
        }
        disconnect(): void {
          return undefined;
        }
      };
    });

    afterEach(() => {
      delete (window as unknown as { IntersectionObserver?: unknown }).IntersectionObserver;
    });

    it('keeps the merged page and its cursor when the glass history is closed and opened again', async () => {
      const api = client({
        getHistory: jest
          .fn()
          .mockResolvedValueOnce({ entries: [entry('h1'), entry('h2', { kind: 'buy' })], nextCursor: 'c2' })
          .mockResolvedValueOnce({ entries: [entry('h3', { kind: 'deposit' })], nextCursor: null }),
      });
      mockUseWalletApi.mockReturnValue(api);
      render(
        <MemoryRouter>
          <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
            <PasskeyBusinessHistory onOpen={onOpen} fallback={fallback} />
          </GlassDesignContext.Provider>
        </MemoryRouter>,
      );
      const fold = await screen.findByRole('button', { name: 'History' });
      expect(await screen.findByText('Swap')).toHaveClass('block', 'text-dfxGray-800');
      expect(screen.getByText('Buy')).toHaveClass('block', 'text-dfxGray-800');
      expect(screen.getAllByTestId('passkey-history-row')).toHaveLength(2);
      expect(screen.getByText('Swap')).not.toBeVisible();
      fireEvent.click(fold);
      expect(screen.getByText('Swap')).toBeVisible();
      await act(async () => observe([{ isIntersecting: true }]));
      expect(api.getHistory).toHaveBeenLastCalledWith({ limit: 20, cursor: 'c2' });
      expect(screen.getByText('Bank deposit')).toHaveClass('text-dfxGray-800');
      fireEvent.click(fold);
      expect(screen.getByText('Bank deposit')).not.toBeVisible();
      fireEvent.click(fold);
      expect(screen.getByText('Bank deposit')).toBeVisible();
      expect(api.getHistory).toHaveBeenCalledTimes(2);
    });

    it('loads the next page with the cursor wallet-api gave and appends it', async () => {
      const api = client({
        getHistory: jest
          .fn()
          .mockResolvedValueOnce({ entries: [entry('h1')], nextCursor: 'c2' })
          .mockResolvedValueOnce({ entries: [entry('h2', { kind: 'deposit' })], nextCursor: null }),
      });
      mockUseWalletApi.mockReturnValue(api);

      await show();
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
      await act(async () => observe([{ isIntersecting: true }]));

      expect(api.getHistory).toHaveBeenLastCalledWith({ limit: 20, cursor: 'c2' });
      expect(screen.getByText('Swapped')).toBeInTheDocument();
      expect(screen.getByText('Bank deposit')).toBeInTheDocument();
      expect(screen.getByText('That is all your transactions.')).toBeInTheDocument();
    });

    it('keeps the pages added with Show more when a live event loads the first page again', async () => {
      const api = client({
        getHistory: jest
          .fn()
          .mockResolvedValueOnce({ entries: [entry('h1')], nextCursor: 'c2' })
          .mockResolvedValueOnce({ entries: [entry('h2', { kind: 'deposit' })], nextCursor: 'c3' })
          .mockResolvedValueOnce({ entries: [entry('h0', { kind: 'buy' }), entry('h1')], nextCursor: 'c2b' })
          .mockResolvedValueOnce({ entries: [entry('h3', { kind: 'sell' })], nextCursor: null }),
      });
      mockUseWalletApi.mockReturnValue(api);

      await show();
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
      await act(async () => observe([{ isIntersecting: true }]));
      expect(screen.getByText('Bank deposit')).toBeInTheDocument();

      await act(async () => publishLiveVersion());
      expect(api.getHistory).toHaveBeenCalledTimes(3);
      expect(screen.getByText('Bought')).toBeInTheDocument();
      expect(screen.getByText('Swapped')).toBeInTheDocument();
      expect(screen.getByText('Bank deposit')).toBeInTheDocument();

      // The next page continues after the added pages, with their cursor.
      await act(async () => observe([{ isIntersecting: true }]));
      expect(api.getHistory).toHaveBeenLastCalledWith({ limit: 20, cursor: 'c3' });
      expect(screen.getByText('Sold')).toBeInTheDocument();
      expect(screen.getByText('Bank deposit')).toBeInTheDocument();
    });

    it('keeps the shown entries and names a failed page when the next page has no list', async () => {
      const api = client({
        getHistory: jest
          .fn()
          .mockResolvedValueOnce({ entries: [entry('h1')], nextCursor: 'c2' })
          .mockResolvedValueOnce({ nextCursor: null }),
      });
      mockUseWalletApi.mockReturnValue(api);

      await show();
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
      await act(async () => observe([{ isIntersecting: true }]));

      expect(screen.getByText('Swapped')).toBeInTheDocument();
      expect(screen.queryByText('That is all your transactions.')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    });

    it('drops a page that comes back after a new load started', async () => {
      const page = deferred<{ entries: BusinessEntry[]; nextCursor: null }>();
      const api = client({
        getHistory: jest
          .fn()
          .mockResolvedValueOnce({ entries: [entry('h1')], nextCursor: 'c2' })
          .mockReturnValueOnce(page.promise)
          .mockResolvedValue({ entries: [entry('fresh', { kind: 'deposit' })], nextCursor: null }),
      });
      mockUseWalletApi.mockReturnValue(api);

      await show();
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
      await act(async () => observe([{ isIntersecting: true }]));
      await act(async () => setOpenPasskey({ token: 'second-token', bitcoinNetwork: 'mainnet' }));
      await act(async () => page.resolve({ entries: [entry('stale', { kind: 'self' })], nextCursor: null }));

      expect(screen.getByText('Bank deposit')).toBeInTheDocument();
      expect(screen.queryByText('Sent to yourself')).not.toBeInTheDocument();
    });

    // A reload keeps the shown list, so its next page can be asked for while the first page loads again.
    async function pageDuringReload(first: Promise<unknown>) {
      const more = deferred<{ entries: BusinessEntry[]; nextCursor: null }>();
      const api = client({
        getHistory: jest
          .fn()
          .mockResolvedValueOnce({ entries: [entry('h1')], nextCursor: 'c2' })
          .mockReturnValueOnce(first)
          .mockReturnValueOnce(more.promise),
      });
      mockUseWalletApi.mockReturnValue(api);
      const view = await show();
      view.rerender(
        <MemoryRouter>
          <PasskeyBusinessHistory onOpen={onOpen} fallback={fallback} reload={1} />
        </MemoryRouter>,
      );
      await act(async () => undefined);
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
      await act(async () => observe([{ isIntersecting: true }]));
      expect(api.getHistory).toHaveBeenLastCalledWith({ limit: 20, cursor: 'c2' });
      return more;
    }

    it('drops a page asked for during a reload whose first page then came in', async () => {
      const first = deferred<{ entries: BusinessEntry[]; nextCursor: null }>();
      const more = await pageDuringReload(first.promise);

      await act(async () => first.resolve({ entries: [entry('fresh', { kind: 'deposit' })], nextCursor: null }));
      await act(async () => more.resolve({ entries: [entry('stale', { kind: 'self' })], nextCursor: null }));

      expect(screen.getByText('Bank deposit')).toBeInTheDocument();
      expect(screen.queryByText('Swapped')).not.toBeInTheDocument();
      expect(screen.queryByText('Sent to yourself')).not.toBeInTheDocument();
    });

    it('drops a page asked for during a reload that then failed, and keeps the failed load', async () => {
      const first = deferred<never>();
      const more = await pageDuringReload(first.promise);

      await act(async () => first.reject(new Error('down')));
      await act(async () => more.resolve({ entries: [entry('stale', { kind: 'self' })], nextCursor: null }));

      expect(screen.getByRole('alert')).toHaveTextContent(HISTORY_LOAD_ERROR);
      expect(screen.queryByText('Sent to yourself')).not.toBeInTheDocument();
    });
  });

  it('downloads the CoinTracking export of wallet-api and names a failed one', async () => {
    const file = { data: new Blob(['csv']), headers: { 'content-disposition': 'attachment; filename="ct.csv"' } };
    const pending = deferred<typeof file>();
    const api = client({
      getCoinTrackingExport: jest.fn().mockReturnValueOnce(pending.promise).mockRejectedValueOnce(new Error('x')),
    });
    mockUseWalletApi.mockReturnValue(api);

    await show(true);
    expect(screen.getByText(EXPORT_SCOPE_HINT)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Export for CoinTracking (CSV)' }));
    expect(screen.getByRole('button', { name: 'Preparing the export…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Export without the DFX account (CSV)' })).toBeDisabled();
    await act(async () => pending.resolve(file));

    expect(api.getCoinTrackingExport).toHaveBeenCalledWith({ scope: 'all' });
    expect(mockSaveFile).toHaveBeenCalledWith(file, 'ct.csv');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export without the DFX account (CSV)' })).toBeEnabled();

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Export for CoinTracking (CSV)' })));
    expect(screen.getByRole('alert')).toHaveTextContent(EXPORT_ERROR);
    expect(mockSaveFile).toHaveBeenCalledTimes(1);
  });

  it('exports only what the DFX account leaves out, under the file name of its scope', async () => {
    const file = { data: new Blob(['csv']), headers: {} };
    const pending = deferred<typeof file>();
    const api = client({ getCoinTrackingExport: jest.fn().mockReturnValueOnce(pending.promise) });
    mockUseWalletApi.mockReturnValue(api);

    await show(true);
    fireEvent.click(screen.getByRole('button', { name: 'Export without the DFX account (CSV)' }));
    expect(screen.getByRole('button', { name: 'Preparing the export…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Export for CoinTracking (CSV)' })).toBeDisabled();
    await act(async () => pending.resolve(file));

    expect(api.getCoinTrackingExport).toHaveBeenCalledWith({ scope: 'withoutDfxExport' });
    expect(mockSaveFile).toHaveBeenCalledWith(file, 'dfx-wallet-cointracking-withoutDfxExport.csv');
  });

  // CONTRIBUTING.md, "Password wallets are equal to PRF wallets": the history and its export need no key and no login
  // state beyond the wallet-api session, so a session the password opened gets them alike.
  it('loads the history and the export of a password wallet as of a PRF wallet', async () => {
    setOpenPasskey({
      token: 'password-token',
      bitcoinNetwork: 'mainnet',
      password: { lock: jest.fn() } as never,
    });
    const file = { data: new Blob(['csv']), headers: {} };
    const api = client({ getCoinTrackingExport: jest.fn().mockResolvedValue(file) });
    mockUseWalletApi.mockReturnValue(api);

    await show(true);

    expect(mockUseWalletApi).toHaveBeenCalledWith('password-token');
    expect(api.getHistory).toHaveBeenCalledWith({ limit: 20 });
    fireEvent.click(screen.getByRole('button', { name: /Swapped/ }));
    // With its entry, so the desk can open a pending payment of this wallet on its Bitcoin page.
    expect(onOpen).toHaveBeenCalledWith('h1', expect.objectContaining({ id: 'h1' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Export for CoinTracking (CSV)' })));
    expect(api.getCoinTrackingExport).toHaveBeenCalledWith({ scope: 'all' });
    expect(mockSaveFile).toHaveBeenCalledWith(file, 'dfx-wallet-cointracking-all.csv');
  });

  it('takes no answers of the page in place of wallet-api', async () => {
    mockUseWalletApi.mockReturnValue({ getConfig: jest.fn() });
    (window as unknown as { __dfxHandbookBusinessHistory?: unknown }).__dfxHandbookBusinessHistory = client();
    try {
      await show();
      expect(screen.getByText('Bitcoin history')).toBeInTheDocument();
    } finally {
      delete (window as unknown as { __dfxHandbookBusinessHistory?: unknown }).__dfxHandbookBusinessHistory;
    }
  });

  // Switch walletOfflineView: the desk keeps exactly the list that shows, so it learns which one that is.
  describe('reports the list it shows', () => {
    const onShown = jest.fn();
    const DATE = new Date('2026-12-01T10:30:00.000Z').toLocaleString('en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });

    async function report(reload = 0) {
      const view = render(
        <MemoryRouter>
          <PasskeyBusinessHistory onOpen={onOpen} fallback={fallback} reload={reload} onShown={onShown} />
        </MemoryRouter>,
      );
      await act(async () => undefined);
      return view;
    }

    beforeEach(() => onShown.mockReset());

    it('names the fallback while the switch is off, the package has no calls or wallet-api has it off', async () => {
      FeatureFlags.walletBusinessHistory = false;
      mockUseWalletApi.mockReturnValue(client());
      const off = await report();
      expect(onShown).toHaveBeenLastCalledWith({ token: 'wallet-token', list: 'bitcoin' });
      off.unmount();

      FeatureFlags.walletBusinessHistory = true;
      mockUseWalletApi.mockReturnValue(
        client({ getHistory: jest.fn().mockRejectedValue({ statusCode: 403, code: 'WalletFeatureDisabled' }) }),
      );
      onShown.mockReset();
      await report();
      expect(onShown).toHaveBeenLastCalledWith({ token: 'wallet-token', list: 'bitcoin' });
    });

    it('names nothing while the first page loads and none when it failed', async () => {
      const first = deferred<never>();
      mockUseWalletApi.mockReturnValue(client({ getHistory: jest.fn().mockReturnValue(first.promise) }));
      await report();
      expect(onShown).not.toHaveBeenCalled();
      await act(async () => first.reject(new Error('down')));
      expect(onShown).toHaveBeenLastCalledWith({ token: 'wallet-token', list: 'none' });
    });

    it('names the merged rows as the list shows them, without entry ids, and the mark of more pages', async () => {
      mockUseWalletApi.mockReturnValue(
        client({
          getHistory: jest.fn().mockResolvedValue({
            entries: [entry('h1', { chainTxIds: [{ networkId: 'bitcoin', txId: 'f'.repeat(64) }] as never })],
            nextCursor: 'c2',
          }),
        }),
      );
      await report();
      expect(onShown).toHaveBeenLastCalledWith({
        token: 'wallet-token',
        list: 'merged',
        rows: [
          {
            type: 'swap',
            title: 'Swapped',
            ownTitle: false,
            date: DATE,
            amount: '−1 BTC / +22 ETH',
            direction: 'out',
            fiatValue: '',
            pending: false,
          },
        ],
        truncated: true,
      });
      const [shown] = onShown.mock.calls[onShown.mock.calls.length - 1];
      expect(Object.keys(shown.rows[0])).not.toContain('txid');
      expect(JSON.stringify(shown)).not.toContain('h1');
    });

    it('names the rows of the answer that replaced the list on a reload', async () => {
      mockUseWalletApi.mockReturnValue(
        client({
          getHistory: jest
            .fn()
            .mockResolvedValueOnce({ entries: [entry('h1')], nextCursor: null })
            .mockResolvedValueOnce({ entries: [entry('h2', { kind: 'sell' })], nextCursor: null }),
        }),
      );
      const view = await report();
      expect(onShown).toHaveBeenLastCalledWith(expect.objectContaining({ list: 'merged', truncated: false }));
      view.rerender(
        <MemoryRouter>
          <PasskeyBusinessHistory onOpen={onOpen} fallback={fallback} reload={1} onShown={onShown} />
        </MemoryRouter>,
      );
      await act(async () => undefined);
      const [shown] = onShown.mock.calls[onShown.mock.calls.length - 1];
      expect(shown.rows.map((row: { title: string }) => row.title)).toEqual(['Sold']);
    });
  });
});
