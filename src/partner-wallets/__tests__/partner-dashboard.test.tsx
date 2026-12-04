import {
  Blockchain,
  CryptoPaymentMethod,
  FiatPaymentMethod,
  TransactionState,
  TransactionType,
  type ClientPayment,
} from '@dfx.swiss/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { setupLanguages } from 'src/translations';
import { paymentRange } from '../aggregate';
import type { LoadedPartnerPayments, PartnerChartProps, Period } from '../types';

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
  CryptoPaymentMethod: { CRYPTO: 'Crypto' },
  FiatPaymentMethod: { BANK: 'Bank', INSTANT: 'Instant' },
  TransactionState: { COMPLETED: 'Completed' },
  TransactionType: { BUY: 'Buy', SWAP: 'Swap' },
}));

jest.mock('../partner-chart', () => ({
  PartnerChart: ({ buckets, currency, from, granularity, to }: PartnerChartProps) => (
    <section
      data-testid="partner-metric-chart"
      data-currency={currency}
      data-from={from}
      data-granularity={granularity}
      data-to={to}
      data-total={String(buckets.reduce((sum, bucket) => sum + bucket.volume.total, 0))}
    />
  ),
}));

import { PartnerDashboard } from '../partner-dashboard';

setupLanguages();

const fixedNow = () => new Date('2026-12-02T11:00:00.000Z');

function loaded(result: ClientPayment[], period: Period = 30, to = fixedNow()): LoadedPartnerPayments {
  return { payments: result, ...paymentRange(to, period) };
}

function payment(partial: Partial<ClientPayment>): ClientPayment {
  return {
    id: 1,
    dfxReference: 1,
    type: TransactionType.BUY,
    state: TransactionState.COMPLETED,
    date: new Date('2026-12-01T10:00:00.000Z'),
    inputAmount: 100,
    inputAsset: 'CHF',
    inputPaymentMethod: FiatPaymentMethod.BANK,
    outputAmount: 1,
    outputAsset: 'BTC',
    outputBlockchain: Blockchain.BITCOIN,
    outputPaymentMethod: CryptoPaymentMethod.CRYPTO,
    sourceAccount: 'synthetic-source',
    targetAccount: '0xCustomerA',
    ...partial,
  } as ClientPayment;
}

const payments = [
  payment({ id: 1 }),
  payment({
    id: 2,
    inputAmount: 200,
    inputAsset: 'EUR',
    inputPaymentMethod: FiatPaymentMethod.INSTANT,
    outputAsset: 'ETH',
    outputBlockchain: Blockchain.ETHEREUM,
    targetAccount: '0xCustomerB',
  }),
  payment({
    id: 3,
    type: TransactionType.SWAP,
    inputAsset: 'BTC',
    inputBlockchain: Blockchain.BITCOIN,
    sourceAccount: '0xCustomerC',
  }),
];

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
  it('aggregates loaded payments and handles currency, granularity, language and sign-out controls', async () => {
    const loadPayments = jest.fn().mockResolvedValue(loaded(payments));
    const onLanguageChange = jest.fn();
    const onSignOut = jest.fn();
    const { rerender } = render(
      <PartnerDashboard
        language="de"
        loadPayments={loadPayments}
        onLanguageChange={onLanguageChange}
        onSignOut={onSignOut}
      />,
    );

    expect(screen.getByTestId('dashboard-loading')).toBeInTheDocument();
    expect(await screen.findByTestId('kpi-volume')).toHaveTextContent('100.00 CHF');
    expect(screen.getByTestId('kpi-transactions')).toHaveTextContent('3');
    expect(screen.getByTestId('kpi-avg')).toHaveTextContent('100.00 CHF');
    expect(screen.getByTestId('currency-status')).toHaveTextContent(
      'Beträge exakt in der gewählten Währung, nur Zahlungen in dieser Währung.',
    );
    expect(within(screen.getByTestId('bars-payment-methods')).getByText('Banküberweisung')).toBeInTheDocument();
    expect(within(screen.getByTestId('bars-payment-methods')).getByText('On-Chain')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('currency-eur'));
    expect(screen.getByTestId('kpi-volume')).toHaveTextContent('200.00 EUR');
    expect(screen.getByTestId('partner-metric-chart')).toHaveAttribute('data-total', '200');
    expect(loadPayments).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('granularity-week'));
    expect(screen.getByTestId('partner-metric-chart')).toHaveAttribute('data-granularity', 'week');
    expect(loadPayments).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('lang-en'));
    expect(onLanguageChange).toHaveBeenLastCalledWith('en');
    expect(screen.getByTestId('partner-dashboard-root')).toHaveAttribute('lang', 'de');
    rerender(
      <PartnerDashboard
        language="en"
        loadPayments={loadPayments}
        onLanguageChange={onLanguageChange}
        onSignOut={onSignOut}
      />,
    );
    expect(screen.getByTestId('partner-dashboard-root')).toHaveAttribute('lang', 'en');
    expect(screen.getByTestId('currency-status')).toHaveTextContent('Amounts are exact in the selected currency');
    fireEvent.click(screen.getByTestId('lang-fr'));
    expect(onLanguageChange).toHaveBeenLastCalledWith('fr');
    rerender(
      <PartnerDashboard
        language="fr"
        loadPayments={loadPayments}
        onLanguageChange={onLanguageChange}
        onSignOut={onSignOut}
      />,
    );
    expect(screen.getByTestId('partner-title')).toHaveTextContent('Programme partenaire non dépositaire');
    expect(screen.getByRole('button', { name: 'Se déconnecter' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Se déconnecter' }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it('loads once per period and reuses the component-local period cache', async () => {
    const loadPayments = jest.fn((period: Period) => Promise.resolve(loaded(payments, period)));
    render(<PartnerDashboard language="de" loadPayments={loadPayments} onLanguageChange={jest.fn()} />);
    await screen.findByTestId('kpi-grid');

    fireEvent.click(screen.getByTestId('period-90'));
    await waitFor(() => expect(loadPayments).toHaveBeenCalledWith(90, expect.any(AbortSignal)));
    await screen.findByTestId('kpi-grid');
    fireEvent.click(screen.getByTestId('period-30'));
    await screen.findByTestId('kpi-grid');
    expect(loadPayments).toHaveBeenCalledTimes(2);
  });

  it('does not expose stale period data and aborts superseded and unmounted loads', async () => {
    const thirty = deferred<LoadedPartnerPayments>();
    const ninety = deferred<LoadedPartnerPayments>();
    const signals: AbortSignal[] = [];
    const loadPayments = jest.fn((period: number, signal: AbortSignal) => {
      signals.push(signal);
      return period === 30 ? thirty.promise : ninety.promise;
    });
    const { unmount } = render(
      <PartnerDashboard language="de" loadPayments={loadPayments} onLanguageChange={jest.fn()} />,
    );
    fireEvent.click(screen.getByTestId('period-90'));
    expect(signals[0].aborted).toBe(true);

    await act(async () => thirty.resolve(loaded(payments)));
    expect(screen.getByTestId('dashboard-loading')).toBeInTheDocument();
    await act(async () => ninety.resolve(loaded(payments, 90)));
    expect(await screen.findByTestId('kpi-grid')).toBeInTheDocument();
    unmount();
    expect(signals[1].aborted).toBe(true);
  });

  it('shows a translated error and retries the selected period', async () => {
    const loadPayments = jest
      .fn()
      .mockRejectedValueOnce(new Error('synthetic'))
      .mockResolvedValueOnce(loaded(payments));
    render(<PartnerDashboard language="en" loadPayments={loadPayments} onLanguageChange={jest.fn()} />);
    const error = await screen.findByRole('alert');
    expect(error).toHaveTextContent('The partner statistics could not be loaded.');
    expect(error).not.toHaveTextContent('synthetic');
    fireEvent.click(within(error).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('kpi-grid')).toBeInTheDocument();
    expect(loadPayments).toHaveBeenCalledTimes(2);
  });

  it('shows the empty state when the period has no completed payments', async () => {
    render(
      <PartnerDashboard
        language="fr"
        loadPayments={jest.fn().mockResolvedValue(loaded([]))}
        onLanguageChange={jest.fn()}
      />,
    );
    expect(await screen.findByTestId('dashboard-empty')).toHaveTextContent(
      'Aucune donnée disponible pour cette période.',
    );
    expect(screen.queryByTestId('kpi-grid')).not.toBeInTheDocument();
  });

  it.each(['resolve', 'reject'] as const)(
    'ignores a provider that %s after unmount',
    async (outcome: 'resolve' | 'reject') => {
      const pending = deferred<LoadedPartnerPayments>();
      const { unmount } = render(
        <PartnerDashboard
          language="de"
          loadPayments={jest.fn().mockReturnValue(pending.promise)}
          onLanguageChange={jest.fn()}
        />,
      );
      unmount();
      await act(async () => {
        if (outcome === 'resolve') pending.resolve(loaded(payments));
        else pending.reject(new Error('late'));
        await Promise.resolve();
      });
    },
  );

  it('keeps the request range when the clock advances before aggregation', async () => {
    let clock = new Date('2026-12-02T11:00:00.000Z');
    const response = deferred<void>();
    const fetchedPayment = payment({ id: 9, date: new Date('2026-12-02T10:30:00.000Z') });
    const loadPayments = jest.fn((selectedPeriod: Period) => {
      const result = loaded([fetchedPayment], selectedPeriod, clock);
      return response.promise.then(() => result);
    });

    render(<PartnerDashboard language="en" loadPayments={loadPayments} onLanguageChange={jest.fn()} />);
    clock = new Date('2026-12-02T12:00:00.000Z');
    await act(async () => response.resolve());
    expect(await screen.findByTestId('kpi-grid')).toBeInTheDocument();
    expect(screen.getByTestId('partner-metric-chart')).toHaveAttribute('data-to', '2026-12-02T11:00:00.000Z');
  });

  it('keeps each cached period paired with the range used to fetch it', async () => {
    let clock = new Date('2026-12-02T11:00:00.000Z');
    const fetchedPayment = payment({ id: 9, date: new Date('2026-12-02T10:30:00.000Z') });
    const loadPayments = jest.fn((selectedPeriod: Period) =>
      Promise.resolve(loaded([fetchedPayment], selectedPeriod, clock)),
    );

    render(<PartnerDashboard language="en" loadPayments={loadPayments} onLanguageChange={jest.fn()} />);
    await screen.findByTestId('kpi-grid');
    expect(screen.getByTestId('partner-metric-chart')).toHaveAttribute('data-to', '2026-12-02T11:00:00.000Z');

    clock = new Date('2026-12-02T12:00:00.000Z');
    fireEvent.click(screen.getByTestId('period-90'));
    await screen.findByTestId('kpi-grid');
    expect(screen.getByTestId('partner-metric-chart')).toHaveAttribute('data-to', '2026-12-02T12:00:00.000Z');

    clock = new Date('2026-12-02T13:00:00.000Z');
    fireEvent.click(screen.getByTestId('period-30'));
    expect(await screen.findByTestId('kpi-grid')).toBeInTheDocument();
    expect(screen.getByTestId('partner-metric-chart')).toHaveAttribute('data-to', '2026-12-02T11:00:00.000Z');
    expect(loadPayments).toHaveBeenCalledTimes(2);
  });
});
