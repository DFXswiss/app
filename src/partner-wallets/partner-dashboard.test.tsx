import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { DashboardRequest, PartnerChartProps, PartnerSnapshot, ReferenceRate } from './types';

jest.mock('./partner-chart', () => ({
  PartnerChart: ({ buckets, currency, granularity }: PartnerChartProps) => (
    <section
      data-testid="partner-metric-chart"
      data-currency={currency}
      data-granularity={granularity}
      data-total={String(buckets[0]?.volume?.total ?? '')}
    />
  ),
}));

import { PartnerDashboard } from './partner-dashboard';

const demoRate: ReferenceRate = { date: '2026-12-01', CHF: 0.8, USD: 1.2, source: 'demo' };

function snapshot(partial: Partial<PartnerSnapshot> = {}): PartnerSnapshot {
  return {
    from: '2026-11-03',
    to: '2026-12-02',
    volume: 100,
    transactions: 20,
    activeUsers: 12,
    averageVolume: 5,
    newUsers: 3,
    assets: [{ key: 'BTC (Bitcoin)', volume: 60, transactions: 12 }],
    fiat: [{ key: 'CHF', volume: 70, transactions: 14 }],
    blockchains: [{ key: 'Bitcoin', volume: 60, transactions: 12 }],
    paymentMethods: [{ key: 'bank-transfer', volume: 80, transactions: 16 }],
    referral: { volume: 10, earned: 2, paid: 1, open: 1 },
    buckets: [
      {
        from: '2026-11-03',
        to: '2026-11-04',
        volume: { buy: 50, sell: 20, swap: 30, total: 100 },
        transactions: { buy: 10, sell: 4, swap: 6, total: 20 },
      },
    ],
    ...partial,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('PartnerDashboard', () => {
  it('renders the filled view, converts currencies and handles every control', async () => {
    const load = jest.fn().mockResolvedValue(snapshot());
    const getRate = jest.fn().mockResolvedValue(demoRate);
    render(<PartnerDashboard load={load} getRate={getRate} previewLabel="Local demo" />);

    expect(screen.getByTestId('dashboard-loading')).toBeInTheDocument();
    expect(await screen.findByTestId('kpi-volume')).toHaveTextContent('100 CHF');
    expect(screen.getByText('Local demo')).toBeInTheDocument();
    expect(screen.getByTestId('currency-status')).toHaveTextContent('Demokurs vom 1.12.2026');

    for (const testId of [
      'kpi-grid',
      'kpi-secondary-grid',
      'kpi-transactions',
      'kpi-active-users',
      'kpi-avg',
      'kpi-new-users',
      'bars-assets',
      'bars-fiat',
      'bars-blockchains',
      'bars-payment-methods',
      'referral-block',
      'referral-volume',
      'referral-earned',
      'referral-paid',
      'referral-open',
    ]) {
      expect(screen.getByTestId(testId)).toBeInTheDocument();
    }

    fireEvent.click(screen.getByTestId('currency-usd'));
    expect(screen.getByTestId('kpi-volume')).toHaveTextContent('150 USD');
    expect(screen.getByTestId('referral-volume')).toHaveTextContent('12.00 USD');
    expect(screen.getByTestId('partner-metric-chart')).toHaveAttribute('data-currency', 'USD');
    expect(screen.getByTestId('partner-metric-chart')).toHaveAttribute('data-total', '150');

    fireEvent.click(screen.getByTestId('theme-dark'));
    expect(screen.getByTestId('partner-dashboard-root')).toHaveAttribute('data-theme', 'dark');
    fireEvent.click(screen.getByTestId('theme-light'));

    fireEvent.click(screen.getByTestId('lang-en'));
    expect(screen.getByTestId('partner-title')).toHaveTextContent('Partner Programme');
    fireEvent.click(screen.getByTestId('lang-fr'));
    expect(screen.getByTestId('partner-title')).toHaveTextContent('Programme partenaire');
    fireEvent.click(screen.getByTestId('lang-it'));
    expect(screen.getByTestId('partner-title')).toHaveTextContent('Programma partner');
    fireEvent.click(screen.getByTestId('lang-de'));

    fireEvent.click(screen.getByTestId('period-90'));
    await waitFor(() => expect(load).toHaveBeenLastCalledWith({ period: 90, granularity: 'day' }, expect.any(AbortSignal)));
    fireEvent.click(screen.getByTestId('granularity-week'));
    await waitFor(() => expect(load).toHaveBeenLastCalledWith({ period: 90, granularity: 'week' }, expect.any(AbortSignal)));
    expect(await screen.findByTestId('partner-metric-chart')).toHaveAttribute('data-granularity', 'week');
  });

  it('shows the pending exchange-rate state without pretending referral conversion is available', async () => {
    const pendingRate = deferred<ReferenceRate>();
    let loadSignal: AbortSignal | undefined;
    let rateSignal: AbortSignal | undefined;
    const load = jest.fn((_request: DashboardRequest, signal: AbortSignal) => {
      loadSignal = signal;
      return Promise.resolve(snapshot());
    });
    const getRate = jest.fn((signal: AbortSignal) => {
      rateSignal = signal;
      return pendingRate.promise;
    });
    const { unmount } = render(<PartnerDashboard load={load} getRate={getRate} />);

    expect(await screen.findByTestId('kpi-volume')).toHaveTextContent('100 CHF');
    expect(screen.getByTestId('currency-status')).toHaveAttribute('data-state', 'pending');
    expect(screen.getByTestId('currency-eur')).toBeDisabled();
    expect(screen.getByTestId('referral-volume')).toHaveTextContent('Zurückgehalten');
    expect(screen.queryByText('Local demo')).not.toBeInTheDocument();

    unmount();
    expect(loadSignal?.aborted).toBe(true);
    expect(rateSignal?.aborted).toBe(true);
  });

  it('reports a data error and retries the provider on request', async () => {
    const load = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(snapshot());
    const getRate = jest.fn().mockResolvedValue(demoRate);
    render(<PartnerDashboard load={load} getRate={getRate} initialLanguage="en" />);

    const error = await screen.findByTestId('dashboard-error');
    expect(error).toHaveTextContent('could not be loaded');
    fireEvent.click(within(error).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('kpi-volume')).toHaveTextContent('100 CHF');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('falls back to CHF after a rate error and can recover an ECB rate', async () => {
    const getRate = jest
      .fn()
      .mockRejectedValueOnce(new Error('rate offline'))
      .mockResolvedValueOnce({ ...demoRate, source: 'ecb' });
    render(<PartnerDashboard load={jest.fn().mockResolvedValue(snapshot())} getRate={getRate} initialLanguage="en" />);

    const status = await screen.findByTestId('currency-status');
    await waitFor(() => expect(status).toHaveAttribute('data-state', 'error'));
    expect(status).toHaveTextContent('CHF fallback active');
    expect(screen.getByTestId('currency-eur')).toBeDisabled();
    fireEvent.click(within(status).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(status).toHaveAttribute('data-state', 'ready'));
    expect(status).toHaveTextContent('ECB reference rate');
    expect(screen.getByTestId('currency-eur')).toBeEnabled();
  });

  it('shows an explicit empty state for a zero-valued period', async () => {
    const empty = snapshot({
      volume: 0,
      transactions: 0,
      activeUsers: 0,
      averageVolume: 0,
      newUsers: 0,
      assets: [],
      fiat: [],
      blockchains: [],
      paymentMethods: [],
      referral: { volume: 0, earned: 0, paid: 0, open: 0 },
      buckets: [],
    });
    render(<PartnerDashboard load={jest.fn().mockResolvedValue(empty)} getRate={jest.fn().mockResolvedValue(demoRate)} />);

    expect(await screen.findByTestId('dashboard-empty')).toHaveTextContent('keine Daten');
    expect(screen.queryByTestId('partner-metric-chart')).not.toBeInTheDocument();
  });

  it('keeps withheld values visibly distinct from an empty period', async () => {
    const withheld = snapshot({
      volume: null,
      transactions: null,
      activeUsers: null,
      averageVolume: null,
      newUsers: null,
      assets: [{ key: 'BTC', volume: null, transactions: null }],
      fiat: [],
      blockchains: [],
      paymentMethods: [],
      referral: { volume: null, earned: null, paid: null, open: null },
      buckets: [{ from: '2026-11-03', to: '2026-11-04', suppressed: true, volume: null, transactions: null }],
    });
    render(<PartnerDashboard load={jest.fn().mockResolvedValue(withheld)} getRate={jest.fn().mockResolvedValue(demoRate)} />);

    expect(await screen.findByTestId('kpi-volume')).toHaveAttribute('data-state', 'withheld');
    expect(screen.getByTestId('kpi-volume')).toHaveTextContent('Zurückgehalten');
    expect(screen.getByTestId('bars-assets')).toHaveTextContent('Zurückgehalten');
    expect(screen.getByTestId('referral-open')).toHaveAttribute('data-state', 'withheld');
    expect(screen.getByTestId('partner-metric-chart')).toBeInTheDocument();
  });
});
