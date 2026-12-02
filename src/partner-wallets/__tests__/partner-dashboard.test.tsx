import { Profiler } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { DashboardRequest, PartnerChartProps, PartnerSnapshot, ReferenceRate } from '../types';

jest.mock('../partner-chart', () => ({
  PartnerChart: ({ buckets, currency, granularity }: PartnerChartProps) => (
    <section
      data-testid="partner-metric-chart"
      data-currency={currency}
      data-granularity={granularity}
      data-total={String(buckets[0]?.volume?.total ?? '')}
    />
  ),
}));

import { PartnerDashboard } from '../partner-dashboard';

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
    paymentMethods: [
      { key: 'Bank', volume: 80, transactions: 16 },
      { key: 'OnChain', volume: 15, transactions: 3 },
      { key: 'Card', volume: 5, transactions: 1 },
    ],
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
    render(<PartnerDashboard load={load} getRate={getRate} />);

    expect(screen.getByTestId('dashboard-loading')).toBeInTheDocument();
    expect(screen.getByTestId('partner-dashboard-root')).toHaveAttribute('lang', 'de');
    expect(await screen.findByTestId('kpi-volume')).toHaveTextContent('100 CHF');
    expect(screen.getByTestId('currency-status')).toHaveTextContent('Demokurs vom 1.12.2026');
    expect(screen.getByTestId('currency-chf')).toHaveTextContent(/^CHF$/);
    expect(screen.getByTestId('currency-eur')).toHaveTextContent(/^EUR$/);
    expect(screen.getByTestId('currency-usd')).toHaveTextContent(/^USD$/);
    expect(within(screen.getByTestId('bars-payment-methods')).getByText('Banküberweisung')).toBeInTheDocument();
    expect(within(screen.getByTestId('bars-payment-methods')).getByText('On-Chain')).toBeInTheDocument();
    expect(within(screen.getByTestId('bars-payment-methods')).getByText('Karte')).toBeInTheDocument();
    expect(screen.queryByTestId('referral-volume-caption')).not.toBeInTheDocument();
    expect(screen.queryByTestId('referral-earned-caption')).not.toBeInTheDocument();
    expect(screen.getByTestId('referral-paid-caption')).toHaveTextContent('Persönlich und Partner');
    expect(screen.getByTestId('referral-open-caption')).toHaveTextContent('Kontoweit');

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
    expect(within(screen.getByTestId('kpi-volume')).getByText('150 USD', { exact: true })).toBeInTheDocument();
    expect(within(screen.getByTestId('referral-volume')).getByText('12.00 USD', { exact: true })).toBeInTheDocument();
    expect(screen.getByTestId('partner-metric-chart')).toHaveAttribute('data-currency', 'USD');
    expect(Number(screen.getByTestId('partner-metric-chart').getAttribute('data-total'))).toBeCloseTo(150);

    fireEvent.click(screen.getByTestId('theme-dark'));
    expect(screen.getByTestId('partner-dashboard-root')).toHaveAttribute('data-theme', 'dark');
    fireEvent.click(screen.getByTestId('theme-light'));

    fireEvent.click(screen.getByTestId('lang-en'));
    expect(screen.getByTestId('partner-dashboard-root')).toHaveAttribute('lang', 'en');
    expect(screen.getByTestId('partner-title')).toHaveTextContent('Non-Custodial Partner Program');
    expect(screen.getByTestId('currency-status')).toHaveTextContent(
      'Approximate display · Demo rate from 12/1/2026',
    );
    expect(within(screen.getByTestId('bars-payment-methods')).getByText('Bank transfer')).toBeInTheDocument();
    expect(within(screen.getByTestId('bars-payment-methods')).getByText('On-chain')).toBeInTheDocument();
    expect(within(screen.getByTestId('bars-payment-methods')).getByText('Card')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('lang-fr'));
    expect(screen.getByTestId('partner-dashboard-root')).toHaveAttribute('lang', 'fr');
    expect(screen.getByTestId('partner-title')).toHaveTextContent('Programme partenaire non dépositaire');
    expect(screen.getByTestId('currency-status')).toHaveTextContent(
      'Affichage indicatif · Cours de démonstration du 01/12/2026',
    );
    expect(screen.getByTestId('kpi-transactions')).toHaveTextContent('Opérations');
    expect(screen.getByTestId('kpi-avg')).toHaveTextContent('Volume moyen par opération');
    expect(screen.getByTestId('referral-volume')).toHaveTextContent('Volume partenaire parrainé');
    expect(screen.getByTestId('referral-earned')).toHaveTextContent('Crédit partenaire acquis');
    expect(screen.getByTestId('referral-open')).toHaveTextContent('Crédit en attente');
    expect(within(screen.getByTestId('bars-payment-methods')).getByText('Virement bancaire')).toBeInTheDocument();
    expect(within(screen.getByTestId('bars-payment-methods')).getByText('Sur la blockchain')).toBeInTheDocument();
    expect(within(screen.getByTestId('bars-payment-methods')).getByText('Carte')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('lang-it'));
    expect(screen.getByTestId('partner-dashboard-root')).toHaveAttribute('lang', 'it');
    expect(screen.getByTestId('partner-title')).toHaveTextContent('Programma partner non custodial');
    expect(screen.getByTestId('currency-status')).toHaveTextContent(
      'Visualizzazione indicativa · Tasso demo del 01/12/2026',
    );
    expect(screen.getByTestId('kpi-transactions')).toHaveTextContent('Operazioni');
    expect(screen.getByTestId('kpi-avg')).toHaveTextContent('Volume medio per operazione');
    expect(screen.getByTestId('referral-volume')).toHaveTextContent('Volume referral del partner');
    expect(screen.getByTestId('referral-paid')).toHaveTextContent('Credito erogato');
    expect(screen.getByTestId('referral-open')).toHaveTextContent('Credito da erogare');
    expect(within(screen.getByTestId('bars-payment-methods')).getByText('Bonifico bancario')).toBeInTheDocument();
    expect(within(screen.getByTestId('bars-payment-methods')).getByText('Su blockchain')).toBeInTheDocument();
    expect(within(screen.getByTestId('bars-payment-methods')).getByText('Carta')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('lang-de'));
    expect(screen.getByTestId('partner-dashboard-root')).toHaveAttribute('lang', 'de');

    fireEvent.click(screen.getByTestId('period-90'));
    await waitFor(() => expect(load).toHaveBeenLastCalledWith({ period: 90, granularity: 'day' }, expect.any(AbortSignal)));
    fireEvent.click(screen.getByTestId('granularity-week'));
    await waitFor(() => expect(load).toHaveBeenLastCalledWith({ period: 90, granularity: 'week' }, expect.any(AbortSignal)));
    expect(await screen.findByTestId('partner-metric-chart')).toHaveAttribute('data-granularity', 'week');
  });

  it('hides a completed snapshot in the commit that selects a different request', async () => {
    const period90Day = deferred<PartnerSnapshot>();
    const period90Week = deferred<PartnerSnapshot>();
    const period365Week = deferred<PartnerSnapshot>();
    const snapshotWithTotal = (total: number) =>
      snapshot({
        volume: total,
        buckets: [
          {
            from: '2026-11-03',
            to: '2026-11-04',
            volume: { buy: total, sell: 0, swap: 0, total },
            transactions: { buy: 1, sell: 0, swap: 0, total: 1 },
          },
        ],
      });
    const load = jest.fn((request: DashboardRequest) => {
      if (request.period === 30) return Promise.resolve(snapshot());
      if (request.period === 90 && request.granularity === 'day') return period90Day.promise;
      if (request.period === 90) return period90Week.promise;
      return period365Week.promise;
    });
    const commits: Array<{
      period90: boolean;
      week: boolean;
      loading: boolean;
      chartTotal: string | null;
      kpiVolume: string | null;
    }> = [];
    let observeCommits = false;
    const recordCommit = () => {
      if (!observeCommits) return;
      commits.push({
        period90: document.querySelector('[data-testid="period-90"]')?.getAttribute('aria-pressed') === 'true',
        week: document.querySelector('[data-testid="granularity-week"]')?.getAttribute('aria-pressed') === 'true',
        loading: document.querySelector('[data-testid="dashboard-loading"]') != null,
        chartTotal: document.querySelector('[data-testid="partner-metric-chart"]')?.getAttribute('data-total') ?? null,
        kpiVolume: document.querySelector('[data-testid="kpi-volume"]')?.textContent ?? null,
      });
    };

    render(
      <Profiler id="partner-dashboard" onRender={recordCommit}>
        <PartnerDashboard load={load} getRate={jest.fn().mockResolvedValue(demoRate)} />
      </Profiler>,
    );
    expect(await screen.findByTestId('partner-metric-chart')).toHaveAttribute('data-total', '100');
    observeCommits = true;

    fireEvent.click(screen.getByTestId('period-90'));
    expect(screen.getByTestId('period-90')).toHaveAttribute('aria-pressed', 'true');
    expect(commits.some((commit) => commit.period90 && commit.loading)).toBe(true);
    expect(commits.some((commit) => commit.period90 && commit.chartTotal === '100')).toBe(false);
    expect(commits.some((commit) => commit.period90 && commit.kpiVolume?.includes('100 CHF'))).toBe(false);

    await act(async () => period90Day.resolve(snapshotWithTotal(900)));
    expect(await screen.findByTestId('partner-metric-chart')).toHaveAttribute('data-total', '900');

    commits.length = 0;
    fireEvent.click(screen.getByTestId('granularity-week'));
    expect(screen.getByTestId('granularity-week')).toHaveAttribute('aria-pressed', 'true');
    expect(commits.some((commit) => commit.week && commit.loading)).toBe(true);
    expect(commits.some((commit) => commit.week && commit.chartTotal === '900')).toBe(false);
    expect(commits.some((commit) => commit.week && commit.kpiVolume?.includes('900 CHF'))).toBe(false);

    fireEvent.click(screen.getByTestId('period-365'));
    expect(screen.getByTestId('period-365')).toHaveAttribute('aria-pressed', 'true');
    await act(async () => period90Week.resolve(snapshotWithTotal(901)));
    expect(screen.getByTestId('dashboard-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('partner-metric-chart')).not.toBeInTheDocument();

    await act(async () => period365Week.resolve(snapshotWithTotal(365)));
    expect(await screen.findByTestId('partner-metric-chart')).toHaveAttribute('data-total', '365');
    expect(load).toHaveBeenLastCalledWith({ period: 365, granularity: 'week' }, expect.any(AbortSignal));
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
    expect(screen.getByTestId('referral-volume')).toHaveTextContent('–');
    expect(screen.getByTestId('referral-volume-caption')).toHaveTextContent('Nicht verfügbar');
    expect(screen.getByTestId('referral-block')).toHaveTextContent('Nicht verfügbare Werte werden zurückgehalten.');

    unmount();
    expect(loadSignal?.aborted).toBe(true);
    expect(rateSignal?.aborted).toBe(true);
  });

  it('reports a data error and retries the provider on request', async () => {
    const load = jest
      .fn()
      .mockRejectedValueOnce(new Error('Local preview error state'))
      .mockRejectedValueOnce(null)
      .mockResolvedValueOnce(snapshot());
    const getRate = jest.fn().mockResolvedValue(demoRate);
    render(<PartnerDashboard load={load} getRate={getRate} />);

    let error = await screen.findByTestId('dashboard-error');
    expect(error).toHaveTextContent('Die Partnerstatistik konnte nicht geladen werden.');
    expect(error).not.toHaveTextContent('Local preview error state');
    expect(screen.queryByTestId('kpi-period-section')).not.toBeInTheDocument();
    fireEvent.click(within(error).getByRole('button', { name: 'Wiederholen' }));
    await waitFor(() =>
      expect(screen.getByTestId('dashboard-error')).toHaveTextContent(
        'Die Partnerstatistik konnte nicht geladen werden.',
      ),
    );
    error = screen.getByTestId('dashboard-error');
    fireEvent.click(within(error).getByRole('button', { name: 'Wiederholen' }));
    expect(await screen.findByTestId('kpi-volume')).toHaveTextContent('100 CHF');
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('falls back to CHF after an invalid rate and can recover an ECB rate', async () => {
    const getRate = jest
      .fn()
      .mockResolvedValueOnce({ ...demoRate, CHF: 0 })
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

  it.each(['resolve', 'reject'] as const)('ignores providers that %s after unmount', async (outcome) => {
    const pendingSnapshot = deferred<PartnerSnapshot>();
    const pendingRate = deferred<ReferenceRate>();
    let loadSignal: AbortSignal | undefined;
    let rateSignal: AbortSignal | undefined;
    const load = jest.fn((_request: DashboardRequest, signal: AbortSignal) => {
      loadSignal = signal;
      return pendingSnapshot.promise;
    });
    const getRate = jest.fn((signal: AbortSignal) => {
      rateSignal = signal;
      return pendingRate.promise;
    });
    const { unmount } = render(<PartnerDashboard load={load} getRate={getRate} />);

    await waitFor(() => {
      expect(loadSignal).toBeDefined();
      expect(rateSignal).toBeDefined();
    });
    unmount();
    expect(loadSignal?.aborted).toBe(true);
    expect(rateSignal?.aborted).toBe(true);

    await act(async () => {
      if (outcome === 'resolve') {
        pendingSnapshot.resolve(snapshot());
        pendingRate.resolve(demoRate);
      } else {
        pendingSnapshot.reject(new Error('late snapshot failure'));
        pendingRate.reject(new Error('late rate failure'));
      }
      await Promise.resolve();
    });
  });

  it('renders zero values, an unavailable average and empty breakdowns as distinct states', async () => {
    const empty = snapshot({
      volume: 0,
      transactions: 0,
      activeUsers: 0,
      averageVolume: null,
      newUsers: 0,
      assets: [],
      fiat: [],
      blockchains: [],
      paymentMethods: [],
      referral: { volume: 0, earned: 0, paid: 0, open: 0 },
      buckets: [],
    });
    render(<PartnerDashboard load={jest.fn().mockResolvedValue(empty)} getRate={jest.fn().mockResolvedValue(demoRate)} />);

    expect(await screen.findByTestId('kpi-volume')).toHaveTextContent('0 CHF');
    expect(screen.getByTestId('kpi-avg')).toHaveTextContent('–');
    expect(screen.getByTestId('kpi-avg-caption')).toHaveTextContent('Nicht verfügbar');
    expect(screen.getByTestId('bars-assets')).toHaveTextContent('Keine Daten.');
    expect(screen.getByTestId('bars-assets')).toHaveAttribute('data-state', 'empty');
    expect(screen.getByTestId('partner-metric-chart')).toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-empty')).not.toBeInTheDocument();
  });

  it('shows the empty message for a period with all zero values and no rows', async () => {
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

    expect(await screen.findByTestId('dashboard-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('kpi-grid')).not.toBeInTheDocument();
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

    expect(await screen.findByTestId('kpi-volume')).toHaveAttribute('data-state', 'unavailable');
    expect(screen.getByTestId('kpi-volume')).toHaveTextContent('–');
    expect(screen.getByTestId('kpi-volume-caption')).toHaveTextContent('Nicht verfügbar');
    expect(screen.getByTestId('bars-assets')).toHaveTextContent('Zurückgehalten');
    expect(screen.getByTestId('referral-open')).toHaveAttribute('data-state', 'withheld');
    expect(screen.getByTestId('referral-volume-caption')).toHaveTextContent('Nicht verfügbar');
    expect(screen.getByTestId('referral-earned-caption')).toHaveTextContent('Nicht verfügbar');
    expect(screen.getByTestId('referral-paid-caption')).toHaveTextContent('Persönlich und Partner');
    expect(screen.getByTestId('referral-open-caption')).toHaveTextContent('Kontoweit');
    expect(screen.getByTestId('referral-block')).toHaveTextContent('Nicht verfügbare Werte werden zurückgehalten.');
    expect(screen.getByTestId('partner-metric-chart')).toBeInTheDocument();
  });
});
