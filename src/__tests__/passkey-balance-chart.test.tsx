import { fireEvent, render, screen, within } from '@testing-library/react';
import PasskeyBalanceChart, { formatChange } from '../components/home/wallet/passkey-balance-chart';
import type { WalletChart } from '../components/home/wallet/passkey-chart';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));

function renderChart(props: Partial<Parameters<typeof PasskeyBalanceChart>[0]> = {}) {
  const onPeriodChange = jest.fn();
  const view = render(<PasskeyBalanceChart currency="CHF" period="1w" onPeriodChange={onPeriodChange} {...props} />);
  return { ...view, onPeriodChange };
}

const balance: WalletChart = { kind: 'balance', values: [10, 8, 12], total: 12, testValue: false };

describe('PasskeyBalanceChart', () => {
  it('formats the change with a sign', () => {
    expect(formatChange(0.2, 'en-US')).toBe('+20.00%');
    expect(formatChange(-0.5, 'en-US')).toBe('-50.00%');
    expect(formatChange(0, 'en-US')).toBe('0.00%');
  });

  it('shows a skeleton of the same height while loading, with an accessible note', () => {
    const { container } = renderChart();
    const skeleton = screen.getByTestId('passkey-chart-skeleton');
    expect(skeleton).toHaveAttribute('aria-busy', 'true');
    expect(skeleton).toHaveClass('h-16');
    expect(skeleton).toHaveTextContent('Loading chart');
    expect(container.querySelectorAll('.animate-pulse')).toHaveLength(2);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('draws the balance with its current value, change and summary', () => {
    renderChart({ chart: balance });
    const chart = screen.getByRole('img', {
      name: 'Balance over 1W: from CHF 10.00 to CHF 12.00, +20.00%.',
    });
    expect(chart).toHaveAttribute('data-kind', 'balance');
    expect(chart).toHaveClass('h-16');
    expect(chart.querySelectorAll('path')).toHaveLength(2);
    expect(screen.getByText('CHF 12.00')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-chart-change')).toHaveTextContent('+20.00%');
    expect(screen.getByTestId('passkey-chart-change')).toHaveClass('text-[#8BE5B0]');
  });

  it('draws the BTC price for an empty wallet and colours a loss', () => {
    renderChart({
      chart: { kind: 'price', values: [80000, 72000], total: 0, testValue: false },
      currency: 'EUR',
      period: 'all',
    });
    expect(
      screen.getByRole('img', { name: 'Bitcoin price over All: from € 80,000.00 to € 72,000.00, -10.00%.' }),
    ).toHaveAttribute('data-kind', 'price');
    expect(screen.getByText('Bitcoin price')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-chart-change')).toHaveClass('text-[#FFB3BF]');
  });

  it('names no change without a base and keeps a flat series neutral', () => {
    const view = renderChart({ chart: { kind: 'balance', values: [0, 5], total: 5, testValue: false } });
    expect(screen.getByRole('img', { name: /CHF 5\.00, Change not available\.$/ })).toBeInTheDocument();
    expect(screen.getByTestId('passkey-chart-change')).toHaveTextContent('–');
    expect(screen.getByTestId('passkey-chart-change')).toHaveClass('text-white/80');

    view.rerender(
      <PasskeyBalanceChart
        chart={{ kind: 'balance', values: [5, 5], total: 5, testValue: false }}
        currency="USD"
        period="1d"
        onPeriodChange={jest.fn()}
      />,
    );
    expect(screen.getByTestId('passkey-chart-change')).toHaveTextContent('0.00%');
    expect(screen.getByTestId('passkey-chart-change')).toHaveClass('text-white/80');
  });

  it('says the chart is not available after a failure or without points', () => {
    const view = renderChart({ failed: true });
    expect(screen.getByTestId('passkey-chart-error')).toHaveTextContent('Chart not available');
    expect(screen.getByTestId('passkey-chart-error')).toHaveClass('h-16');
    view.rerender(
      <PasskeyBalanceChart
        chart={{ kind: 'balance', values: [], testValue: false }}
        currency="CHF"
        period="1w"
        onPeriodChange={jest.fn()}
      />,
    );
    expect(screen.getByTestId('passkey-chart-error')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('switches the period', () => {
    const { onPeriodChange } = renderChart({ chart: balance });
    const group = screen.getByRole('group', { name: 'Period' });
    expect(within(group).getAllByRole('button').map((button) => button.textContent)).toEqual([
      '1D',
      '1W',
      '1M',
      '1Y',
      'All',
    ]);
    expect(within(group).getByRole('button', { name: '1W' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: '1D' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(within(group).getByRole('button', { name: 'All' }));
    expect(onPeriodChange).toHaveBeenCalledWith('all');
  });
});
