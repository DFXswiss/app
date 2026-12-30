import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import PasskeyWalletHistory, {
  HISTORY_TRUNCATED,
  PasskeyHistory,
  PasskeyTx,
} from '../components/home/wallet/passkey-wallet-history';
import { FeatureFlags } from '../config/feature-flags';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_: string, text: string) => text }),
}));

const items: PasskeyTx[] = Array.from({ length: 6 }, (_, index) => ({
  type: 'receive',
  direction: 'in',
  title: `Transaction ${index}`,
  date: '2026-11-06',
  amount: '1 BTC',
  fiatValue: '1 CHF',
}));

describe('Passkey wallet history', () => {
  it.each([
    ['receive', 'M6 6L18 18M18 9.5V18H9.5'],
    ['send', 'M6 18L18 6M9.5 6h8.5v8.5'],
    ['buy', 'M12 5v14M5 12h14'],
    ['sell', 'M5 12h14'],
    ['pay', 'M6.25 8.5h11.5l1.25 11.5h-14zM9.5 8.5V6.5a2.5 2.5 0 0 1 5 0v2'],
    ['swap', 'M4 13V9a3 3 0 0 1 3-3H17M15 4l2 2-2 2 M20 11v4a3 3 0 0 1-3 3H7M9 20l-2-2 2-2'],
  ] as const)('uses the glass %s icon and keeps the title first in the accessible name', (type, path) => {
    const onOpen = jest.fn();
    const previous = FeatureFlags.walletOnchainIcon;
    FeatureFlags.walletOnchainIcon = true;
    try {
      render(
        <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
          <PasskeyWalletHistory
            onOpen={onOpen}
            history={{
              items: [{ ...items[0], type, txid: 'payment', onchain: type === 'send', network: 'Bitcoin' }],
              hasMore: false,
            }}
          />
        </GlassDesignContext.Provider>,
      );
      const row = screen.getByRole('button', { name: /^Transaction 0 Bitcoin · 2026-11-06/ });
      expect(within(row).getByText('Transaction 0')).toHaveClass('sr-only');
      const labels = { buy: 'Buy', sell: 'Sell', receive: 'Receive', send: 'Send', pay: 'Payment', swap: 'Swap' };
      expect(within(row).getByText(labels[type])).toHaveClass('text-dfxGray-800');
      expect(within(row).getByTestId('passkey-history-network')).toBeVisible();
      expect(within(row).getByTestId('passkey-history-icon').querySelector('path')).toHaveAttribute('d', path);
      expect(within(row).queryByLabelText('On-chain')).toBeNull();
      fireEvent.click(row);
      expect(onOpen).toHaveBeenCalledWith('payment');
    } finally {
      FeatureFlags.walletOnchainIcon = previous;
    }
  });

  it.each([
    ['Bank deposit', 'receive'],
    ['Unassigned bank deposit', 'receive'],
    ['Referral reward', 'receive'],
    ['Bank payout', 'send'],
    ['Sent to yourself', 'send'],
    ['Change of a payment', 'receive'],
    ['Starting test coins', 'receive'],
  ] as const)('shows %s once instead of the icon label in glass history', (title, type) => {
    const date = title === 'Starting test coins' ? '' : items[0].date;
    const row: PasskeyTx = { ...items[0], type, title, date, ownTitle: true };
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyWalletHistory history={{ items: [row], hasMore: false }} />
      </GlassDesignContext.Provider>,
    );
    expect(screen.getByText(title)).toHaveClass('block', date ? 'text-dfxGray-800' : 'text-dfxBlue-800');
    expect(screen.getByText(title)).not.toHaveClass('sr-only');
    expect(screen.queryByText(type === 'send' ? 'Send' : 'Receive')).toBeNull();
  });

  it('puts the kind beside the network once for a pending sale without a date', () => {
    const previous = FeatureFlags.walletOnchainIcon;
    FeatureFlags.walletOnchainIcon = true;
    try {
      const sale: PasskeyTx = { ...items[0], type: 'sell', date: '', network: 'BTC', pending: true, onchain: true };
      render(
        <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
          <PasskeyWalletHistory history={{ items: [sale], hasMore: false }} />
        </GlassDesignContext.Provider>,
      );
      const line = screen.getByText('Sell');
      expect(line).toHaveClass('text-base', 'font-semibold');
      expect(within(line).getByTestId('passkey-history-network')).toHaveTextContent('BTC ·');
      expect(within(line).queryByLabelText('On-chain')).toBeNull();
      expect(within(line).getByText('Payout pending')).toHaveClass('block');
    } finally {
      FeatureFlags.walletOnchainIcon = previous;
    }
  });

  it('keeps the clock, failed icon and their visible status lines in glass history', () => {
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyWalletHistory
          history={{
            items: [
              { ...items[0], pending: true, pendingLabel: 'Unconfirmed' },
              { ...items[1], failed: true, statusLabel: 'Could not be sent' },
            ],
            hasMore: false,
          }}
        />
      </GlassDesignContext.Provider>,
    );
    const [clock, failed] = screen.getAllByTestId('passkey-history-icon');
    expect(clock).toHaveAttribute('data-icon', 'clock');
    expect(clock.querySelector('path')).toHaveAttribute('d', 'M12 7v5l3 2M12 3a9 9 0 110 18 9 9 0 010-18z');
    expect(failed).toHaveAttribute('data-icon', 'failed');
    expect(failed.querySelector('path')).toHaveAttribute(
      'd',
      'M12 7.5v5.5M12 16.5h.01M12 3a9 9 0 110 18 9 9 0 010-18z',
    );
    expect(screen.getByText('Unconfirmed')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not be sent');
  });

  it.each([
    ['buy', 'in', '-1 BTC', 'text-dfxGreen-300', 'M12 5v14M5 12h14'],
    ['buy', 'out', '+1 BTC', '', 'M12 5v14M5 12h14'],
    ['receive', 'in', '1 BTC', 'text-dfxGreen-300', 'M7 7L17 17M17 9V17H9'],
    [
      'sell',
      'out',
      '-1 BTC',
      '',
      'M3 8a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2zM12 9.5a2.5 2.5 0 110 5 2.5 2.5 0 010-5z',
    ],
    ['swap', 'out', '1 BTC', '', 'M5 8h13l-3-3M19 16H6l3 3'],
    ['swap', 'in', '-1 BTC', 'text-dfxGreen-300', 'M5 8h13l-3-3M19 16H6l3 3'],
    ['send', 'out', '-1 BTC', '', 'M7 17L17 7M9 7h8v8'],
    [
      'pay',
      'out',
      '-1 BTC',
      '',
      'M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3M7 12h10',
    ],
  ] as const)('renders the %s transaction icon and %s amount', (type, direction, amount, color, path) => {
    render(
      <PasskeyWalletHistory
        history={{ items: [{ ...items[0], type, direction, amount }], hasMore: false, loadMore: async () => undefined }}
      />,
    );
    const title = screen.getByText('Transaction 0');
    const row = title.parentElement?.parentElement;
    expect(row?.querySelector('svg path')).toHaveAttribute('d', path);
    expect(row?.querySelector('svg')).toHaveAttribute('stroke-width', '1.75');
    expect(row?.querySelector('svg')?.parentElement).toHaveClass('h-10', 'w-10', 'bg-dfxGray-300', 'rounded-[12px]');
    expect(row).toHaveClass('min-h-[64px]', 'items-center', 'gap-3', 'grid-cols-[40px_minmax(0,1fr)_auto]', 'py-3');
    const value = screen.getByText(amount);
    expect(value).toHaveClass('font-semibold');
    if (color) expect(value).toHaveClass(color);
    else expect(value).not.toHaveClass('text-dfxGreen-300');
  });

  it('shows that history is not available without a source and an honest empty state', () => {
    const { container, rerender } = render(<PasskeyWalletHistory />);
    expect(screen.getByText('Not available yet')).toBeVisible();
    expect(screen.getByRole('region', { name: 'History' })).toHaveClass('mt-[32px]');
    expect(screen.getByRole('heading', { name: 'History' })).toHaveClass('text-[20px]', 'font-bold', 'leading-[1.3]');
    expect(screen.queryByLabelText('Loading transactions')).toBeNull();
    expect(container.querySelector('.animate-pulse')).toBeNull();
    rerender(<PasskeyWalletHistory history={{ items: [], hasMore: false, loadMore: async () => undefined }} />);
    expect(screen.getByText('No transactions yet.')).toBeInTheDocument();
  });

  it('folds glass history back to two rows without discarding the additional page', () => {
    const view = (count: number, hasMore = false) => (
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyWalletHistory
          history={{
            items: items.slice(0, count).map((item, i) => (i === 0 ? { ...item, title: 'Receive' } : item)),
            hasMore,
          }}
        />
      </GlassDesignContext.Provider>
    );
    const { rerender } = render(view(0));
    expect(screen.queryByRole('button')).toBeNull();
    rerender(view(2));
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getAllByText('Receive')).toHaveLength(2);
    rerender(view(2, true));
    expect(screen.getByRole('button', { name: 'Show all' })).toHaveAttribute('aria-expanded', 'false');
    rerender(view(3));
    const fold = screen.getByRole('button', { name: 'Show all' });
    expect(document.getElementById(fold.getAttribute('aria-controls') as string)).toContainElement(
      screen.getAllByTestId('passkey-history-icon')[0],
    );
    expect(screen.queryByText('Transaction 2')).toBeNull();
    fireEvent.click(fold);
    expect(screen.getByText('Transaction 2')).toBeInTheDocument();
    rerender(view(6));
    expect(screen.getByText('Transaction 5')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(fold);
    expect(screen.getAllByTestId('passkey-history-icon')).toHaveLength(2);
    fireEvent.click(fold);
    expect(screen.getByText('Transaction 5')).toBeInTheDocument();
  });

  it('opens up to ten glass entries at full length and lets a longer list scroll inside its card', () => {
    const view = (count: number) => (
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyWalletHistory
          history={{ items: Array.from({ length: count }, (_, i) => ({ ...items[0], txid: `t${i}` })), hasMore: false }}
        />
      </GlassDesignContext.Provider>
    );
    const { container, rerender } = render(view(10));
    const list = container.querySelector('.passkey-history-rows') as HTMLElement;
    const card = container.querySelector('.passkey-history-card') as HTMLElement;
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(screen.getAllByTestId('passkey-history-icon')).toHaveLength(10);
    expect(list).not.toHaveAttribute('data-long');
    expect(list).not.toHaveAttribute('tabindex');

    rerender(view(11));
    expect(screen.getAllByTestId('passkey-history-icon')).toHaveLength(11);
    expect(list).toHaveAttribute('data-long');
    expect(list).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('group', { name: 'History' })).toBe(list);
    const fold = screen.getByRole('button', { name: 'Show less' });
    expect(card).toContainElement(fold);
    expect(list).not.toContainElement(fold);
    card.scrollIntoView = jest.fn();
    fireEvent.click(fold);
    expect(card.scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
    expect(list).not.toHaveAttribute('data-long');
    expect(screen.getAllByTestId('passkey-history-icon')).toHaveLength(2);
  });

  it('names no on-chain mark in the glass history', () => {
    const original = FeatureFlags.walletOnchainIcon;
    FeatureFlags.walletOnchainIcon = true;
    try {
      const history = { items: [{ ...items[0], onchain: true }], hasMore: false };
      const { container, rerender } = render(<PasskeyWalletHistory history={history} />);
      expect(container.querySelector('[data-testid="passkey-onchain-icon"]')).not.toBeNull();
      rerender(
        <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
          <PasskeyWalletHistory history={history} />
        </GlassDesignContext.Provider>,
      );
      expect(container.querySelector('[data-testid="passkey-onchain-icon"]')).toBeNull();
    } finally {
      FeatureFlags.walletOnchainIcon = original;
    }
  });

  it.each([false, true])('loads more on intersection and preserves the preview (glass %s)', async (glass) => {
    let callback: IntersectionObserverCallback | undefined;
    const observe = jest.fn();
    const disconnect = jest.fn();
    const original = global.IntersectionObserver;
    global.IntersectionObserver = class {
      constructor(next: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        callback = next;
        expect(options?.rootMargin).toBe('300px');
      }
      observe = observe;
      disconnect = disconnect;
      unobserve = jest.fn();
      takeRecords = jest.fn(() => []);
      root = null;
      rootMargin = '300px';
      thresholds = [];
    } as unknown as typeof IntersectionObserver;
    try {
      let finish: (() => void) | undefined;
      const loadMore = jest.fn(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      );
      const history: PasskeyHistory = { items, hasMore: true, loadMore };
      const view = (value: PasskeyHistory) => (
        <GlassDesignContext.Provider value={glass ? { current: new Set<string>() } : null}>
          <PasskeyWalletHistory history={value} />
        </GlassDesignContext.Provider>
      );
      const { rerender } = render(view(history));
      for (let index = 0; index < (glass ? 2 : 5); index += 1) {
        expect(screen.getByText(`Transaction ${index}`)).toBeInTheDocument();
      }
      expect(screen.queryByText('Transaction 5')).not.toBeInTheDocument();
      const fold = screen.getByRole('button', { name: glass ? 'Show all' : 'Show more' });
      const section = screen.getByRole('region', { name: 'History' });
      const card = section.querySelector('.passkey-history-card');
      if (glass) {
        expect(card).toContainElement(fold);
        for (const row of screen.getAllByTestId('passkey-history-icon')) expect(card).toContainElement(row);
        expect(card).not.toContainElement(screen.getByRole('heading', { name: 'History' }));
      } else {
        expect(card).toBeNull();
        expect(fold.parentElement).toBe(section);
      }
      if (!glass) expect(fold).toHaveClass('w-full', 'min-h-[48px]');
      fireEvent.click(fold);
      expect(screen.getByText('Transaction 5')).toBeInTheDocument();
      act(() => callback?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
      expect(loadMore).toHaveBeenCalledTimes(1);
      act(() => callback?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
      expect(loadMore).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText('Loading more transactions').children).toHaveLength(3);
      await act(async () => finish?.());
      rerender(view({ ...history, hasMore: false }));
      if (glass) {
        fireEvent.click(fold);
        expect(screen.getAllByTestId('passkey-history-icon')).toHaveLength(2);
        fireEvent.click(fold);
        expect(screen.getByText('Transaction 5')).toBeInTheDocument();
        expect(loadMore).toHaveBeenCalledTimes(1);
      }
      await waitFor(() => expect(screen.getByText('That is all your transactions.')).toBeInTheDocument());
      expect(observe).toHaveBeenCalled();
      expect(disconnect).toHaveBeenCalled();
    } finally {
      global.IntersectionObserver = original;
    }
  });

  it('reports a failed load and allows retrying', async () => {
    const callbacks: IntersectionObserverCallback[] = [];
    const original = global.IntersectionObserver;
    global.IntersectionObserver = class {
      constructor(next: IntersectionObserverCallback) {
        callbacks.push(next);
      }
      observe = jest.fn();
      disconnect = jest.fn();
      unobserve = jest.fn();
      takeRecords = jest.fn(() => []);
      root = null;
      rootMargin = '300px';
      thresholds = [];
    } as unknown as typeof IntersectionObserver;
    try {
      const loadMore = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
      render(<PasskeyWalletHistory history={{ items, hasMore: true, loadMore }} />);
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
      const first = callbacks[0];
      expect(first).toBeDefined();
      act(() => first?.([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver));
      expect(loadMore).not.toHaveBeenCalled();
      act(() => first?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
      expect(await screen.findByText('Could not load transactions.')).toBeInTheDocument();
      const beforeRetry = callbacks.length;
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(screen.queryByText('Could not load transactions.')).not.toBeInTheDocument());
      expect(callbacks.length).toBeGreaterThan(beforeRetry);
      const retry = callbacks[callbacks.length - 1];
      expect(retry).not.toBe(first);
      act(() => retry?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
      await waitFor(() => expect(loadMore).toHaveBeenCalledTimes(2));
    } finally {
      global.IntersectionObserver = original;
    }
  });
  it('shows pending status and expands the existing list without IntersectionObserver', () => {
    const original = global.IntersectionObserver;
    global.IntersectionObserver = undefined as unknown as typeof IntersectionObserver;
    try {
      render(
        <PasskeyWalletHistory
          history={{ items: [{ ...items[0], pending: true }], hasMore: true, loadMore: async () => undefined }}
        />,
      );
      expect(screen.getByText('Payout pending')).toBeInTheDocument();
      expect(screen.getByText('Payout pending')).toHaveClass('text-dfxYellow-700', 'font-semibold');
      expect(screen.getByText('1 BTC')).toHaveClass('text-dfxYellow-700');
      expect(
        screen.getByText('Transaction 0').parentElement?.parentElement?.querySelector('svg')?.parentElement,
      ).toHaveClass('bg-[#fcf6e1]', 'text-dfxYellow-700', 'rounded-[12px]');
      expect(screen.getByText('Transaction 0').parentElement?.parentElement?.querySelector('svg path')).toHaveAttribute(
        'd',
        'M12 7v5l3 2M12 3a9 9 0 110 18 9 9 0 010-18z',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
      expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
    } finally {
      global.IntersectionObserver = original;
    }
  });

  it('labels an unconfirmed own transaction and observes nothing without a page source', () => {
    const observe = jest.fn();
    const original = global.IntersectionObserver;
    global.IntersectionObserver = class {
      observe = observe;
      disconnect = jest.fn();
    } as unknown as typeof IntersectionObserver;
    try {
      render(
        <PasskeyWalletHistory
          history={{ items: [{ ...items[0], pending: true, pendingLabel: 'Unconfirmed' }], hasMore: true }}
        />,
      );
      expect(screen.getByText('Unconfirmed')).toBeInTheDocument();
      expect(screen.queryByText('Payout pending')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
      expect(observe).not.toHaveBeenCalled();
    } finally {
      global.IntersectionObserver = original;
    }
  });

  it('names the final state of a row that ended without success in red, and not for a pending row', () => {
    render(
      <PasskeyWalletHistory
        history={{
          items: [
            { ...items[0], statusLabel: 'Failed' },
            { ...items[1], pending: true, pendingLabel: 'Processing', statusLabel: 'Returned' },
          ],
          hasMore: false,
        }}
      />,
    );
    expect(screen.getByText('Failed')).toHaveClass('text-dfxRedBlue-400');
    expect(screen.getByText('Processing')).toHaveClass('text-dfxYellow-700');
    expect(screen.queryByText('Returned')).not.toBeInTheDocument();
    // A row that ended is not marked as pending: its amount keeps the colour of its direction.
    const [ended, stillPending] = screen.getAllByText('1 BTC');
    expect(ended).toHaveClass('text-dfxGreen-300');
    expect(stillPending).toHaveClass('text-dfxYellow-700');
    // An ordinary failed row keeps the icon of its kind and no alert; only a row marked `failed` is shown as an error.
    expect(screen.getAllByTestId('passkey-history-icon')[0]).toHaveAttribute('data-icon', 'receive');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // The welcome grant of Waystone in its states (waystoneHistory): failed paid nothing, so it looks like no payment.
  const grant: PasskeyTx = {
    type: 'receive',
    direction: 'in',
    title: 'Starting test coins',
    date: '',
    fiatValue: '',
    amount: '+10000 sats',
    network: 'Waystone',
    networkKey: 'waystone',
    kind: 'welcomeGrant',
  };
  const RECEIVE_PATH = 'M7 7L17 17M17 9V17H9';

  it('shows the title exactly once in standard history for a row with ownTitle and no date', () => {
    const row: PasskeyTx = { ...grant, ownTitle: true };
    render(<PasskeyWalletHistory history={{ items: [row], hasMore: false }} />);
    expect(screen.getByText(row.title)).toBeVisible();
  });

  it('shows a failed welcome grant as an error without amount, sign, received colour or received icon', () => {
    render(
      <PasskeyWalletHistory
        history={{
          items: [
            {
              ...grant,
              amount: '',
              status: 'failed',
              statusLabel: 'The starting test coins could not be sent.',
              failed: true,
            },
          ],
          hasMore: false,
        }}
      />,
    );
    const row = screen.getByTestId('passkey-history-row');
    expect(row).toHaveAttribute('data-status', 'failed');
    expect(row).not.toHaveTextContent('+');
    expect(row).not.toHaveTextContent('sats');
    const amount = screen.getByTestId('passkey-history-amount');
    expect(amount).toBeEmptyDOMElement();
    expect(amount).not.toHaveClass('text-dfxGreen-300');
    const icon = screen.getByTestId('passkey-history-icon');
    expect(icon).toHaveAttribute('data-icon', 'failed');
    expect(icon).toHaveClass('text-dfxRedBlue-400');
    expect(icon).not.toHaveClass('text-dfxBlue-800');
    expect(icon.querySelector('path')).not.toHaveAttribute('d', RECEIVE_PATH);
    expect(screen.getByRole('alert')).toHaveTextContent('The starting test coins could not be sent.');
    expect(screen.getByRole('alert')).toHaveClass('text-dfxRedBlue-400');
    expect(row.tagName).toBe('DIV');
  });

  it('keeps the pending, confirmed and retired welcome grant as they were', () => {
    render(
      <PasskeyWalletHistory
        history={{
          items: [
            {
              ...grant,
              status: 'pending',
              pending: true,
              pendingLabel: '10000 sats are being prepared for this wallet.',
            },
            { ...grant, kind: 'received', status: 'confirmed', title: 'Received', date: 'Block 104' },
            {
              ...grant,
              amount: '',
              status: 'retired',
              statusLabel:
                'The one-time grant is linked to an earlier address of this wallet. No new grant is available.',
            },
          ],
          hasMore: false,
        }}
      />,
    );
    const [pending, confirmed, retired] = screen.getAllByTestId('passkey-history-row');
    const amountOf = (row: HTMLElement) => row.querySelector('[data-testid="passkey-history-amount"]');
    const iconOf = (row: HTMLElement) => row.querySelector('[data-testid="passkey-history-icon"]');
    expect(amountOf(pending)).toHaveTextContent('+10000 sats');
    expect(amountOf(pending)).toHaveClass('text-dfxYellow-700');
    expect(iconOf(pending)).toHaveAttribute('data-icon', 'clock');
    expect(amountOf(confirmed)).toHaveTextContent('+10000 sats');
    expect(amountOf(confirmed)).toHaveClass('text-dfxGreen-300');
    expect(iconOf(confirmed)).toHaveAttribute('data-icon', 'receive');
    expect(iconOf(confirmed)?.querySelector('path')).toHaveAttribute('d', RECEIVE_PATH);
    expect(amountOf(retired)).toBeEmptyDOMElement();
    expect(iconOf(retired)).toHaveAttribute('data-icon', 'receive');
    expect(retired).toHaveTextContent('No new grant is available.');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('opens an entry with a txid as a focusable button and keeps entries without one static', () => {
    const onOpen = jest.fn();
    render(
      <PasskeyWalletHistory
        history={{
          items: [
            { ...items[0], txid: 'abc', pending: true, pendingLabel: 'Unconfirmed' },
            { ...items[1], title: 'Without id' },
          ],
          hasMore: false,
        }}
        onOpen={onOpen}
      />,
    );
    const entry = screen.getByRole('button', { name: /Transaction 0/ });
    expect(entry).toHaveAttribute('type', 'button');
    // The whole row is the name: title, date, status and amount.
    expect(entry).toHaveAccessibleName(/Transaction 0.*2026-11-06.*Unconfirmed.*1 BTC/);
    expect(entry).toHaveClass('w-full', 'text-left', 'focus-visible:outline');
    expect(entry.querySelector('div')).toBeNull();
    entry.focus();
    expect(entry).toHaveFocus();
    fireEvent.click(entry);
    expect(onOpen).toHaveBeenCalledWith('abc');
    expect(screen.queryByRole('button', { name: /Without id/ })).not.toBeInTheDocument();
    expect(screen.getByText('Without id').parentElement?.parentElement?.tagName).toBe('DIV');
  });

  it('opens an entry by the page id the caller names and keeps an entry without one static', () => {
    const onOpen = jest.fn();
    const historyId = `h-${'H'.repeat(22)}`;
    render(
      <PasskeyWalletHistory
        history={{
          items: [
            { ...items[0], txid: 'abc', historyId },
            { ...items[1], txid: 'def', title: 'Without history id' },
          ],
          hasMore: false,
        }}
        pageId={(tx) => tx.historyId}
        onOpen={onOpen}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Transaction 0/ }));
    expect(onOpen).toHaveBeenCalledWith(historyId);
    expect(screen.queryByRole('button', { name: /Without history id/ })).not.toBeInTheDocument();
    expect(screen.getByText('Without history id').parentElement?.parentElement?.tagName).toBe('DIV');
  });

  it('keeps an entry with a txid static when nobody opens it', () => {
    render(<PasskeyWalletHistory history={{ items: [{ ...items[0], txid: 'abc' }], hasMore: false }} />);
    expect(screen.queryByRole('button', { name: /Transaction 0/ })).not.toBeInTheDocument();
  });

  describe('chain icon of an on-chain row', () => {
    const original = FeatureFlags.walletOnchainIcon;
    afterEach(() => {
      FeatureFlags.walletOnchainIcon = original;
    });
    const onchainItems: PasskeyTx[] = [
      { ...items[0], txid: 'abc', onchain: true },
      { ...items[1], title: 'Bought', type: 'buy' },
    ];

    it('marks only the on-chain row beside its title while walletOnchainIcon is on', () => {
      FeatureFlags.walletOnchainIcon = true;
      render(<PasskeyWalletHistory history={{ items: onchainItems, hasMore: false }} onOpen={jest.fn()} />);
      const icons = screen.getAllByRole('img', { name: 'On-chain' });
      expect(icons).toHaveLength(1);
      expect(icons[0]).toHaveAttribute('title', 'On-chain');
      expect(icons[0].parentElement).toHaveTextContent('Transaction 0');
      expect(icons[0]).toHaveClass('ml-1');
      // The type icon stays the first picture of the row.
      const row = screen.getByRole('button', { name: /Transaction 0/ });
      expect(row.querySelector('svg path')).toHaveAttribute('d', 'M7 7L17 17M17 9V17H9');
      expect(screen.getByText('Bought').querySelector('[data-testid="passkey-onchain-icon"]')).toBeNull();
    });

    it('marks no row while walletOnchainIcon is off', () => {
      FeatureFlags.walletOnchainIcon = false;
      render(<PasskeyWalletHistory history={{ items: onchainItems, hasMore: false }} />);
      expect(screen.getByText('Transaction 0')).toBeInTheDocument();
      expect(screen.queryByRole('img', { name: 'On-chain' })).toBeNull();
    });
  });

  it('says the list is cut instead of complete when the source truncated it', () => {
    render(<PasskeyWalletHistory history={{ items, hasMore: false, truncated: true }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByText(HISTORY_TRUNCATED)).toBeInTheDocument();
    expect(screen.queryByText('That is all your transactions.')).not.toBeInTheDocument();
  });
});
