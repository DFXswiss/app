import type { PaymentSummary } from '@dfx.swiss/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18n from 'i18next';
import { setupLanguages } from 'src/translations';
import type { WalletPartnerChartProps } from '../types';

jest.mock('../wallet-partner-chart', () => ({
  WalletPartnerChart: ({ buckets, currency, from, granularity, to }: WalletPartnerChartProps) => (
    <section
      data-testid="wallet-partner-metric-chart"
      data-buckets={String(buckets.length)}
      data-currency={currency}
      data-from={from}
      data-granularity={granularity}
      data-to={to}
    />
  ),
}));

import { WalletPartnerDashboard } from '../wallet-partner-dashboard';

setupLanguages();
// The catalogs load on demand (languageCatalogs); in the app LanguageGate waits for them, here the cases do.
beforeAll(() => i18n.loadLanguages(['de', 'fr', 'it']));

function summary(partial: Partial<PaymentSummary> = {}): PaymentSummary {
  return {
    from: '2026-11-03T00:00:00.000Z',
    to: '2026-12-02T23:59:59.999Z',
    currency: 'CHF',
    granularity: 'day',
    volume: '1200.00',
    transactions: 3,
    averageVolume: '600.00',
    incompleteAmounts: 0,
    assets: [{ key: 'BTC', volume: '1200.00', transactions: 2 }],
    fiats: [{ key: 'CHF', volume: '1200.00', transactions: 2, currency: 'CHF' }],
    blockchains: [{ key: 'Bitcoin', volume: '1200.00', transactions: 2 }],
    paymentMethods: [{ key: 'bank-transfer', volume: '1200.00', transactions: 2 }],
    buckets: [
      {
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-01T23:59:59.999Z',
        volume: { buy: '1000.00', sell: '200.00', total: '1200.00' },
        transactions: { buy: 1, sell: 1, swap: 1, total: 3 },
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

describe('WalletPartnerDashboard', () => {
  it('renders only the API summary and handles currency, granularity, language and sign-out controls', async () => {
    const loadPaymentSummary = jest
      .fn()
      .mockImplementation((_period, currency, granularity) => Promise.resolve(summary({ currency, granularity })));
    const onLanguageChange = jest.fn();
    const onSignOut = jest.fn();
    const { rerender } = render(
      <WalletPartnerDashboard
        language="de"
        loadPaymentSummary={loadPaymentSummary}
        onLanguageChange={onLanguageChange}
        onSignOut={onSignOut}
      />,
    );

    expect(await screen.findByTestId('kpi-volume')).toHaveTextContent(/1[’']200\.00 CHF/);
    expect(screen.getByTestId('kpi-transactions')).toHaveTextContent('3');
    expect(screen.getByTestId('kpi-avg')).toHaveTextContent('600.00 CHF');
    expect(within(screen.getByTestId('bars-payment-methods')).getByText('Banküberweisung')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('currency-eur'));
    await waitFor(() => expect(loadPaymentSummary).toHaveBeenLastCalledWith(30, 'EUR', 'day', expect.any(AbortSignal)));
    fireEvent.click(screen.getByTestId('granularity-week'));
    await waitFor(() =>
      expect(loadPaymentSummary).toHaveBeenLastCalledWith(30, 'EUR', 'week', expect.any(AbortSignal)),
    );
    fireEvent.click(screen.getByTestId('lang-en'));
    expect(onLanguageChange).toHaveBeenCalledWith('en');

    rerender(
      <WalletPartnerDashboard
        language="en"
        loadPaymentSummary={loadPaymentSummary}
        onLanguageChange={onLanguageChange}
        onSignOut={onSignOut}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it('loads once per period, currency and granularity combination and reuses its cache', async () => {
    const loadPaymentSummary = jest.fn().mockResolvedValue(summary());
    render(
      <WalletPartnerDashboard language="en" loadPaymentSummary={loadPaymentSummary} onLanguageChange={jest.fn()} />,
    );
    await screen.findByTestId('kpi-grid');
    fireEvent.click(screen.getByTestId('period-90'));
    await waitFor(() => expect(loadPaymentSummary).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByTestId('period-30'));
    await screen.findByTestId('kpi-grid');
    expect(loadPaymentSummary).toHaveBeenCalledTimes(2);
  });

  it('uses the granularity returned by the API for chart labels', async () => {
    render(
      <WalletPartnerDashboard
        language="en"
        loadPaymentSummary={jest.fn().mockResolvedValue(summary({ granularity: 'week' }))}
        onLanguageChange={jest.fn()}
      />,
    );

    expect(await screen.findByTestId('wallet-partner-metric-chart')).toHaveAttribute('data-granularity', 'week');
  });

  it('aborts superseded and unmounted requests and never renders stale data', async () => {
    const first = deferred<PaymentSummary>();
    const second = deferred<PaymentSummary>();
    const signals: AbortSignal[] = [];
    const loadPaymentSummary = jest.fn((period: number, _currency, _granularity, signal: AbortSignal) => {
      signals.push(signal);
      return period === 30 ? first.promise : second.promise;
    });
    const { unmount } = render(
      <WalletPartnerDashboard language="en" loadPaymentSummary={loadPaymentSummary} onLanguageChange={jest.fn()} />,
    );
    fireEvent.click(screen.getByTestId('period-90'));
    expect(signals[0].aborted).toBe(true);
    await act(async () => first.resolve(summary({ volume: '9999.00' })));
    expect(screen.getByTestId('dashboard-loading')).toBeInTheDocument();
    await act(async () => second.resolve(summary()));
    expect(await screen.findByTestId('kpi-volume')).toHaveTextContent('1,200.00 CHF');
    unmount();
    expect(signals[1].aborted).toBe(true);
  });

  it('shows a translated error and retries the selected query', async () => {
    const loadPaymentSummary = jest.fn().mockRejectedValueOnce(new Error('private')).mockResolvedValueOnce(summary());
    render(
      <WalletPartnerDashboard language="en" loadPaymentSummary={loadPaymentSummary} onLanguageChange={jest.fn()} />,
    );
    const error = await screen.findByRole('alert');
    expect(error).toHaveTextContent('The WalletPartner statistics could not be loaded.');
    expect(error).not.toHaveTextContent('private');
    fireEvent.click(within(error).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('kpi-grid')).toBeInTheDocument();
    expect(loadPaymentSummary).toHaveBeenCalledTimes(2);
  });

  const bucket = summary().buckets[0];
  it.each<[string, Partial<PaymentSummary>]>([
    ['the total volume', { volume: '1.2e3' }],
    ['the average volume', { averageVolume: 600 as unknown as string }],
    ['a cryptocurrency row', { assets: [{ key: 'BTC', volume: 'NaN', transactions: 2 }] }],
    ['a fiat row', { fiats: [{ key: 'CHF', volume: '1,200.00', transactions: 2, currency: 'CHF' }] }],
    ['a blockchain row', { blockchains: [{ key: 'Bitcoin', volume: '', transactions: 2 }] }],
    ['a payment method row', { paymentMethods: [{ key: 'card', volume: null as unknown as string, transactions: 2 }] }],
    ['a period of the chart', { buckets: [{ ...bucket, volume: { ...bucket.volume, sell: '200.00 CHF' } }] }],
  ])(
    'shows the error state instead of throwing when %s is no plain decimal, and asks again on retry',
    async (_label: string, partial: Partial<PaymentSummary>) => {
      const loadPaymentSummary = jest.fn().mockResolvedValueOnce(summary(partial)).mockResolvedValueOnce(summary());
      render(
        <WalletPartnerDashboard language="en" loadPaymentSummary={loadPaymentSummary} onLanguageChange={jest.fn()} />,
      );
      const error = await screen.findByRole('alert');
      expect(error).toHaveTextContent('The WalletPartner statistics could not be loaded.');
      expect(screen.queryByTestId('kpi-grid')).not.toBeInTheDocument();
      expect(screen.queryByTestId('wallet-partner-metric-chart')).not.toBeInTheDocument();

      // the malformed answer was not cached: the retry asks the API again and shows its exact figures
      fireEvent.click(within(error).getByRole('button', { name: 'Try again' }));
      expect(await screen.findByTestId('kpi-volume')).toHaveTextContent('1,200.00 CHF');
      expect(loadPaymentSummary).toHaveBeenCalledTimes(2);
    },
  );

  it('keeps the exact decimal precision of valid money values', async () => {
    render(
      <WalletPartnerDashboard
        language="en"
        loadPaymentSummary={jest
          .fn()
          .mockResolvedValue(summary({ volume: '12345678901234567890.123456789', averageVolume: '-0.5' }))}
        onLanguageChange={jest.fn()}
      />,
    );
    expect(await screen.findByTestId('kpi-volume')).toHaveTextContent('12,345,678,901,234,567,890.123456789 CHF');
    expect(screen.getByTestId('kpi-avg')).toHaveTextContent('-0.50 CHF');
  });

  it('shows the empty state exactly when the API reports no transactions', async () => {
    render(
      <WalletPartnerDashboard
        language="fr"
        loadPaymentSummary={jest.fn().mockResolvedValue(summary({ transactions: 0, volume: '0.00', buckets: [] }))}
        onLanguageChange={jest.fn()}
      />,
    );
    expect(await screen.findByTestId('dashboard-empty')).toHaveTextContent(
      'Aucune donnée disponible pour cette période.',
    );
    expect(screen.queryByTestId('kpi-grid')).not.toBeInTheDocument();
  });

  it.each([
    ['en', 1, '1 completed payment has no amount and is counted but not included in the volume.'],
    ['en', 3, '3 completed payments have no amount and are counted but not included in the volume.'],
    ['de', 1, 'Bei 1 abgeschlossener Zahlung fehlt der Betrag. Sie wird gezählt, ist aber nicht im Volumen enthalten.'],
    [
      'de',
      3,
      'Bei 3 abgeschlossenen Zahlungen fehlt der Betrag. Sie werden gezählt, sind aber nicht im Volumen enthalten.',
    ],
    ['fr', 2, '2 paiements terminés n’ont pas de montant. Ils sont comptés, mais ne sont pas inclus dans le volume.'],
    ['it', 2, '2 pagamenti completati non hanno un importo. Vengono conteggiati, ma non sono inclusi nel volume.'],
  ] as const)('shows the incomplete-amount notice in %s for %s', async (language, count, copy) => {
    render(
      <WalletPartnerDashboard
        language={language}
        loadPaymentSummary={jest.fn().mockResolvedValue(summary({ incompleteAmounts: count }))}
        onLanguageChange={jest.fn()}
      />,
    );
    expect(await screen.findByTestId('incomplete-amounts-notice')).toHaveTextContent(copy);
  });

  it.each(['resolve', 'reject'] as const)('ignores a provider that %s after unmount', async (outcome) => {
    const pending = deferred<PaymentSummary>();
    const { unmount } = render(
      <WalletPartnerDashboard
        language="en"
        loadPaymentSummary={jest.fn().mockReturnValue(pending.promise)}
        onLanguageChange={jest.fn()}
      />,
    );
    unmount();
    await act(async () => {
      if (outcome === 'resolve') pending.resolve(summary());
      else pending.reject(new Error('late'));
      await Promise.resolve();
    });
  });
});
