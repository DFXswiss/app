import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ApexOptions } from 'apexcharts';
import {
  buildWalletPartnerChartOptions,
  formatWalletPartnerChartAxis,
  formatWalletPartnerChartDate,
  formatWalletPartnerChartValue,
  WalletPartnerChart,
  walletPartnerChartDisplayValue,
  walletPartnerChartLabelIndices,
  walletPartnerChartValue,
} from '../wallet-partner-chart';
import type { Bucket, ChartLabels, WalletPartnerChartProps } from '../types';

type ChartProps = {
  height: number | string;
  options: ApexOptions;
  series: { name: string; data: number[] }[];
  type: string;
};

const mockChartProps: ChartProps[] = [];
const mockChartMounts: number[] = [];
jest.mock('react-apexcharts', () => ({
  __esModule: true,
  default: function MockChart(props: ChartProps) {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(() => {
      mockChartMounts.push(1);
    }, []);
    mockChartProps.push(props);
    return <div data-testid="apex-chart" />;
  },
}));

const labels: ChartLabels = {
  buy: 'Buy',
  count: 'Count',
  date: 'Date',
  hideTable: 'Hide table',
  metric: 'Metric',
  noData: 'No data in the selected period.',
  sell: 'Sell',
  showTable: 'Show table',
  swap: 'Swap',
  total: 'Total',
  transactions: 'Transactions',
  transactionsTitle: 'Transaction history',
  volume: 'Volume',
  volumeTitle: 'Volume history',
};

const buckets: Bucket[] = [
  {
    from: '2026-11-03T00:00:00.000Z',
    to: '2026-11-03T23:59:59.999Z',
    volume: { buy: '1000.00', sell: '200.00', total: '1200.00' },
    transactions: { buy: 10, sell: 2, swap: 1, total: 13 },
  },
  {
    from: '2026-11-04T00:00:00.000Z',
    to: '2026-11-04T23:59:59.999Z',
    volume: { buy: '0.00', sell: '0.00', total: '0.00' },
    transactions: { buy: 0, sell: 0, swap: 0, total: 0 },
  },
];

const baseProps: WalletPartnerChartProps = {
  buckets,
  currency: 'CHF',
  from: '2026-11-03T00:00:00.000Z',
  granularity: 'day',
  labels,
  locale: 'de-CH',
  to: '2026-11-04T23:59:59.999Z',
};

describe('WalletPartnerChart helpers', () => {
  it('formats day, week and month buckets in the requested locale', () => {
    const bucket = { from: '2026-11-03T00:00:00.000Z', to: '2026-11-09T00:00:00.000Z' };
    expect(formatWalletPartnerChartDate(bucket, 'day', 'en-US')).toBe('Nov 3');
    expect(formatWalletPartnerChartDate(bucket, 'week', 'en-US')).toBe('Nov 3 – Nov 9');
    expect(formatWalletPartnerChartDate(bucket, 'month', 'en-US')).toBe('Nov 2026');
    expect(formatWalletPartnerChartDate(bucket, 'month', 'en-US', true)).toBe('November 2026');
    expect(
      formatWalletPartnerChartDate(
        { from: '2026-12-07T23:00:00.000Z', to: '2026-12-08T22:59:59.999Z' },
        'day',
        'en-US',
      ),
    ).toBe('Dec 8');
  });

  it('returns exact series values and formats axes and units', () => {
    expect(walletPartnerChartValue(buckets[0], 'volume', 'buy')).toBe(1000);
    expect(walletPartnerChartValue(buckets[0], 'volume', 'swap')).toBe(0);
    expect(walletPartnerChartValue(buckets[0], 'transactions', 'swap')).toBe(1);
    expect(walletPartnerChartDisplayValue(buckets[0], 'volume', 'buy')).toBe('1000.00');
    expect(walletPartnerChartDisplayValue(buckets[0], 'volume', 'swap')).toBe('0.00');
    expect(walletPartnerChartDisplayValue(buckets[0], 'transactions', 'swap')).toBe(1);
    expect(formatWalletPartnerChartValue('90071992547409.93', 'volume', 'en-US', 'CHF')).toBe(
      '90,071,992,547,409.93 CHF',
    );
    expect(formatWalletPartnerChartValue('1000.00', 'volume', 'en-US', 'CHF')).toBe('1,000.00 CHF');
    expect(formatWalletPartnerChartValue(1234.5, 'transactions', 'en-US', 'CHF')).toBe('1,235');
    expect(() => formatWalletPartnerChartValue(1000, 'volume', 'en-US', 'CHF')).toThrow('exact decimal string');
    expect(() => formatWalletPartnerChartValue('1', 'transactions', 'en-US', 'CHF')).toThrow('requires a number');
    expect(formatWalletPartnerChartAxis(10000, 'de-CH')).toBe('10k');
    expect(formatWalletPartnerChartAxis(1250, 'en-US')).toBe('1.25k');
    expect(formatWalletPartnerChartAxis(1500, 'en-US')).toBe('1.5k');
    expect(formatWalletPartnerChartAxis(1500, 'fr-CH')).toBe('1,5k');
    expect(formatWalletPartnerChartAxis(2_000_000, 'en-US')).toBe('2m');
    expect(formatWalletPartnerChartAxis(2_500_000, 'fr-CH')).toBe('2,5m');
    expect(formatWalletPartnerChartAxis(2_000_000_000, 'it-CH')).toBe('2b');
    expect(formatWalletPartnerChartAxis(999_999, 'en-US')).toBe('1m');
    expect(formatWalletPartnerChartAxis(999_999, 'de-CH')).toBe('1m');
    expect(formatWalletPartnerChartAxis(999_999_999, 'en-US')).toBe('1b');
    expect(formatWalletPartnerChartAxis(999_999_999, 'de-CH')).toBe('1b');
    expect(formatWalletPartnerChartAxis(12.4, 'en-US')).toBe('12');
  });

  it('selects uniform label indices and builds metric-specific series styles from CSS variables', () => {
    expect(walletPartnerChartLabelIndices(0)).toEqual([]);
    expect(walletPartnerChartLabelIndices(1)).toEqual([0]);
    expect(walletPartnerChartLabelIndices(30)).toEqual([0, 4, 8, 12, 17, 21, 25, 29]);
    const options = buildWalletPartnerChartOptions(baseProps, 'volume');
    const xAxis = options.xaxis as { categories: string[]; overwriteCategories: string[] };
    const tooltip = options.tooltip as {
      x: { formatter: (value: number | string, context?: { dataPointIndex?: number }) => string };
      y: { formatter: (value: number, context?: { dataPointIndex?: number; seriesIndex?: number }) => string };
    };
    expect(options.colors).toEqual(['var(--wallet-partner-chart-buy)', 'var(--wallet-partner-chart-sell)']);
    expect(options.stroke?.dashArray).toEqual([0, 0]);
    expect(options.legend?.show).toBe(true);
    expect(xAxis.categories).toEqual(['3. Nov.', '4. Nov.']);
    expect(xAxis.overwriteCategories).toEqual(['3. Nov.', '4. Nov.']);
    expect(tooltip.x.formatter(0)).toBe('03. Nov. 2026');
    expect(tooltip.x.formatter('ignored', { dataPointIndex: 1 })).toBe('04. Nov. 2026');
    expect(tooltip.x.formatter('missing')).toBe('');
    expect(tooltip.y.formatter(1000, { dataPointIndex: 0, seriesIndex: 0 })).toMatch(/^1(?:['’\u202f ])000\.00 CHF$/);
    expect(tooltip.y.formatter(1000)).toBe('');
    expect(tooltip.y.formatter(1000, { dataPointIndex: 0 })).toBe('');
    expect(tooltip.y.formatter(1000, { seriesIndex: 0 })).toBe('');
    const transactionOptions = buildWalletPartnerChartOptions({ ...baseProps, buckets: [] }, 'transactions');
    const emptyXAxis = transactionOptions.xaxis as { categories: string[] };
    expect(transactionOptions.colors).toEqual([
      'var(--wallet-partner-chart-buy)',
      'var(--wallet-partner-chart-sell)',
      'var(--wallet-partner-chart-swap)',
      'var(--wallet-partner-chart-total)',
    ]);
    expect(transactionOptions.stroke?.dashArray).toEqual([0, 0, 0, 5]);
    const yAxis = options.yaxis as { labels: { formatter: (value: number) => string } };
    expect(emptyXAxis.categories).toEqual([]);
    expect(yAxis.labels.formatter(1250)).toBe('1.25k');

    const longBuckets = Array.from({ length: 10 }, (_, index) => ({
      ...buckets[0],
      from: new Date(Date.UTC(2026, 10, index + 1)).toISOString(),
      to: new Date(Date.UTC(2026, 10, index + 1, 23, 59, 59, 999)).toISOString(),
    }));
    const weekOptions = buildWalletPartnerChartOptions(
      { ...baseProps, buckets: longBuckets, granularity: 'week' },
      'volume',
    );
    const weekXAxis = weekOptions.xaxis as { overwriteCategories: string[] };
    const mobileXAxis = (weekOptions.responsive?.[0].options?.xaxis ?? {}) as { overwriteCategories?: string[] };
    expect(weekXAxis.overwriteCategories.filter(Boolean)).toHaveLength(4);
    expect(mobileXAxis.overwriteCategories?.filter(Boolean)).toHaveLength(2);
  });
});

describe('WalletPartnerChart', () => {
  beforeEach(() => {
    mockChartProps.length = 0;
    mockChartMounts.length = 0;
  });

  it('shows Buy/Sell only for volume and Buy/Sell/Swap/Total for transactions', () => {
    render(<WalletPartnerChart {...baseProps} />);
    expect(screen.getByRole('tablist', { name: 'Metric' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Volume history' })).toBeInTheDocument();
    expect(mockChartProps.at(-1)?.series).toEqual([
      { name: 'Buy', data: [1000, 0] },
      { name: 'Sell', data: [200, 0] },
    ]);

    fireEvent.click(screen.getByRole('tab', { name: 'Transactions' }));
    expect(mockChartProps.at(-1)?.series).toEqual([
      { name: 'Buy', data: [10, 0] },
      { name: 'Sell', data: [2, 0] },
      { name: 'Swap', data: [1, 0] },
      { name: 'Total', data: [13, 0] },
    ]);
    expect(screen.getByText(/^Count ·/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Volume' }));
    expect(screen.getByRole('heading', { name: 'Volume history' })).toBeInTheDocument();
  });

  it('draws the chart through LazyChart: marked while drawing, at the full plot height and without animation', () => {
    render(<WalletPartnerChart {...baseProps} />);
    const wrapper = screen.getByTestId('apex-chart').parentElement;
    expect(wrapper).toHaveAttribute('data-drawing', '');
    expect(wrapper).toHaveStyle({ height: '100%' });
    const chart = mockChartProps.at(-1)?.options.chart;
    expect(chart?.animations?.enabled).toBe(false);
    expect(chart?.events?.mounted).toEqual(expect.any(Function));
    act(() => chart?.events?.mounted?.(undefined, undefined));
    expect(screen.getByTestId('apex-chart').parentElement).not.toHaveAttribute('data-drawing');
  });

  it('remounts the chart after the document fonts finish loading', async () => {
    const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
    let resolveFonts: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      resolveFonts = resolve;
    });
    Object.defineProperty(document, 'fonts', { configurable: true, value: { ready } });

    try {
      render(<WalletPartnerChart {...baseProps} />);
      expect(mockChartProps).toHaveLength(1);
      expect(mockChartMounts).toHaveLength(1);
      await act(async () => {
        resolveFonts();
        await ready;
      });
      expect(mockChartProps).toHaveLength(2);
      expect(mockChartMounts).toHaveLength(2);
    } finally {
      if (originalFonts) Object.defineProperty(document, 'fonts', originalFonts);
      else delete (document as { fonts?: unknown }).fonts;
    }
  });

  it('supports tab keyboard behavior and metric-specific table columns', () => {
    render(<WalletPartnerChart {...baseProps} locale="en-US" />);
    const volume = screen.getByRole('tab', { name: 'Volume' });
    const transactions = screen.getByRole('tab', { name: 'Transactions' });
    volume.focus();
    fireEvent.keyDown(volume, { key: 'ArrowRight' });
    expect(transactions).toHaveFocus();
    fireEvent.keyDown(transactions, { key: 'Home' });
    expect(volume).toHaveFocus();
    fireEvent.keyDown(volume, { key: 'End' });
    expect(transactions).toHaveFocus();
    fireEvent.keyDown(transactions, { key: 'ArrowLeft' });
    expect(volume).toHaveFocus();
    fireEvent.keyDown(volume, { key: 'Tab' });
    expect(volume).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Show table' }));
    let table = screen.getByRole('table', { name: 'Volume history' });
    expect(within(table).getByText('1,000.00 CHF')).toBeInTheDocument();
    expect(within(table).queryByRole('columnheader', { name: 'Swap' })).not.toBeInTheDocument();
    expect(within(table).getAllByRole('columnheader')).toHaveLength(3);
    fireEvent.click(screen.getByRole('tab', { name: 'Transactions' }));
    table = screen.getByRole('table', { name: 'Transaction history' });
    expect(within(table).getByRole('columnheader', { name: 'Swap' })).toBeInTheDocument();
    expect(within(table).getAllByRole('columnheader')).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Hide table' }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows an empty volume metric while keeping non-zero transaction data reachable', () => {
    const transactionOnly: Bucket[] = [
      {
        ...buckets[1],
        transactions: { buy: 0, sell: 0, swap: 1, total: 1 },
      },
    ];
    render(<WalletPartnerChart {...baseProps} buckets={transactionOnly} />);
    expect(screen.getByText('No data in the selected period.')).toBeInTheDocument();
    expect(screen.queryByTestId('apex-chart')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Transactions' }));
    expect(screen.queryByText('No data in the selected period.')).not.toBeInTheDocument();
    expect(screen.getByTestId('apex-chart')).toBeInTheDocument();
  });

  it('shows the empty message for both metrics when every bucket value is zero', () => {
    render(<WalletPartnerChart {...baseProps} buckets={[buckets[1]]} />);
    expect(screen.getByText('No data in the selected period.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Transactions' }));
    expect(screen.getByText('No data in the selected period.')).toBeInTheDocument();
    expect(screen.queryByTestId('apex-chart')).not.toBeInTheDocument();
  });
});
