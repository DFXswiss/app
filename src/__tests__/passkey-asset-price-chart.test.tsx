jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));

import type { WalletAssetPriceHistory } from '@dfx.swiss/react';
import { fireEvent, render, screen } from '@testing-library/react';
import PasskeyAssetPriceChart from '../components/home/wallet/passkey-asset-price-chart';

const history: WalletAssetPriceHistory = {
  asset: 'BTC',
  currency: 'chf',
  period: '1w',
  state: 'known',
  reason: null,
  source: 'market',
  points: [
    { time: 1_780_000_000, price: 70000 },
    { time: 1_780_300_000, price: 72000 },
    { time: 1_780_600_000, price: 71000 },
  ],
  change: null,
  simulated: false,
  testValue: false,
};

const onPeriodChange = jest.fn();

type Props = Partial<Parameters<typeof PasskeyAssetPriceChart>[0]>;

const show = (props: Props) =>
  render(<PasskeyAssetPriceChart period="1w" onPeriodChange={onPeriodChange} {...props} />);
const chartOf = (patch: Partial<WalletAssetPriceHistory>): Props => ({
  chart: { history: { ...history, ...patch }, currency: 'CHF' },
});

describe('PasskeyAssetPriceChart', () => {
  beforeEach(() => onPeriodChange.mockReset());

  it('draws the points of wallet-api and says the first and the last price', () => {
    show(chartOf({}));
    const chart = screen.getByRole('img');
    expect(chart).toHaveAttribute('data-state', 'known');
    expect(chart).toHaveAccessibleName('Price over 1W: from CHF 70,000.00 to CHF 71,000.00.');
    expect(chart.querySelectorAll('path')).toHaveLength(2);
    expect(screen.queryByTestId('passkey-asset-chart-note')).not.toBeInTheDocument();
  });

  it('marks a chart that is not current and one of simulated prices', () => {
    show(chartOf({ state: 'stale', simulated: true }));
    expect(screen.getByTestId('passkey-asset-chart')).toHaveAttribute('data-state', 'stale');
    expect(screen.getByTestId('passkey-asset-chart-note')).toHaveTextContent(
      'The chart is not current. The chart shows simulated prices.',
    );
  });

  it('draws nothing without a point and says why', () => {
    const none = show(chartOf({ state: 'unknown', reason: 'no_source', points: [], simulated: true }));
    expect(screen.getByTestId('passkey-asset-chart-empty')).toHaveTextContent('No price history');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-asset-chart-note')).not.toBeInTheDocument();
    none.unmount();

    show(chartOf({ state: 'unknown', reason: 'not_synced', points: [] }));
    expect(screen.getByTestId('passkey-asset-chart-empty')).toHaveTextContent('No history yet');
  });

  it('shows a placeholder while it loads', () => {
    show({});
    expect(screen.getByTestId('passkey-asset-chart-skeleton')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Loading chart')).toBeInTheDocument();
  });

  it('says that there is no chart, and offers another try only where one may help', () => {
    const onRetry = jest.fn();
    const failed = show({ failed: true, onRetry });
    expect(screen.getByTestId('passkey-asset-chart-error')).toHaveTextContent('Chart not available');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    failed.unmount();

    show({ failed: true });
    expect(screen.getByTestId('passkey-asset-chart-error')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('offers every period of the wallet', () => {
    show({ ...chartOf({}), period: 'all' });
    const periods = screen.getAllByRole('button');
    expect(periods.map((button) => button.textContent)).toEqual(['1D', '1W', '1M', '1Y', 'All']);
    expect(periods.map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'false',
      'false',
      'false',
      'false',
      'true',
    ]);
    expect(screen.getByRole('img')).toHaveAccessibleName(/^Price over All:/);
    fireEvent.click(screen.getByRole('button', { name: '1M' }));
    expect(onPeriodChange).toHaveBeenCalledWith('1m');
  });
});
