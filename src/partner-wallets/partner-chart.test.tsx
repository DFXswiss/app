import { fireEvent, render, screen, within } from '@testing-library/react';
import { type ApexOptions } from 'apexcharts';

import {
  buildPartnerChartOptions,
  formatPartnerChartAxis,
  formatPartnerChartDate,
  formatPartnerChartValue,
  PartnerChart,
  partnerChartValue,
} from './partner-chart';
import { type Bucket, type ChartLabels, type PartnerChartProps } from './types';

type ChartProps = {
  height: number;
  options: ApexOptions;
  series: { name: string; data: { x: number; y: number | null }[] }[];
  type: string;
};

const mockChartProps: ChartProps[] = [];
jest.mock('react-apexcharts', () => ({
  __esModule: true,
  default: (props: ChartProps) => {
    mockChartProps.push(props);
    return <div data-testid="apex-chart" />;
  },
}));

const labels: ChartLabels = {
  buy: 'Buy',
  date: 'Date',
  hideTable: 'Hide table',
  metric: 'Count',
  sell: 'Sell',
  showTable: 'Show table',
  swap: 'Swap',
  total: 'Total',
  transactions: 'Transactions',
  transactionsTitle: 'Transaction history',
  unavailable: 'Unavailable',
  volume: 'Volume',
  volumeTitle: 'Volume history',
};

const buckets: Bucket[] = [
  {
    from: '2026-11-03T00:00:00.000Z',
    to: '2026-11-03T23:59:59.999Z',
    volume: { buy: 1000, sell: 0, swap: null, total: 1000 },
    transactions: { buy: 10, sell: 0, swap: null, total: 10 },
  },
  {
    from: '2026-11-04T00:00:00.000Z',
    to: '2026-11-04T23:59:59.999Z',
    suppressed: true,
    volume: { buy: 999, sell: 999, swap: 999, total: 2997 },
    transactions: { buy: 9, sell: 9, swap: 9, total: 27 },
  },
  {
    from: '2026-11-05T00:00:00.000Z',
    to: '2026-11-05T23:59:59.999Z',
    volume: null,
    transactions: null,
  },
];

const baseProps: PartnerChartProps = {
  buckets,
  currency: 'CHF',
  from: '2026-11-03T00:00:00.000Z',
  granularity: 'day',
  labels,
  locale: 'de-CH',
  theme: 'light',
  to: '2026-12-02T00:00:00.000Z',
};

describe('PartnerChart helpers', () => {
  it('formats day, week and month buckets in the requested locale', () => {
    const bucket = { from: '2026-11-03T00:00:00.000Z', to: '2026-11-09T00:00:00.000Z' };

    expect(formatPartnerChartDate(bucket, 'day', 'en-US')).toBe('Nov 3');
    expect(formatPartnerChartDate(bucket, 'day', 'en-US', true)).toBe('Nov 03, 2026');
    expect(formatPartnerChartDate(bucket, 'week', 'en-US')).toBe('Nov 3 – Nov 9');
    expect(formatPartnerChartDate(bucket, 'week', 'en-US', true)).toBe('Nov 03, 2026 – Nov 09, 2026');
    expect(formatPartnerChartDate(bucket, 'month', 'en-US')).toBe('Nov 2026');
    expect(formatPartnerChartDate(bucket, 'month', 'en-US', true)).toBe('November 2026');
  });

  it('preserves zero while withholding null and suppressed values', () => {
    expect(partnerChartValue(buckets[0], 'volume', 'sell')).toBe(0);
    expect(partnerChartValue(buckets[0], 'volume', 'swap')).toBeNull();
    expect(partnerChartValue(buckets[1], 'volume', 'total')).toBeNull();
    expect(partnerChartValue(buckets[2], 'transactions', 'total')).toBeNull();

    expect(formatPartnerChartValue(null, 'volume', 'en-US', 'CHF', 'Unavailable')).toBe('Unavailable');
    expect(formatPartnerChartValue(1234.5, 'volume', 'en-US', 'CHF', 'Unavailable')).toBe('1,234.5 CHF');
    expect(formatPartnerChartValue(1234.5, 'transactions', 'en-US', 'CHF', 'Unavailable')).toBe('1,235');
    expect(formatPartnerChartValue(0, 'transactions', 'en-US', 'CHF', 'Unavailable')).toBe('0');
  });

  it('uses compact thousands and locale-aware smaller axis values', () => {
    expect(formatPartnerChartAxis(10000, 'de-CH')).toBe('10k');
    expect(formatPartnerChartAxis(-1500, 'de-CH')).toBe('-1k');
    expect(formatPartnerChartAxis(999.6, 'de-CH')).toBe('1’000');
  });

  it('builds measured light and dark options with safe formatter fallbacks', () => {
    const light = buildPartnerChartOptions(baseProps, 'volume');
    const dark = buildPartnerChartOptions({ ...baseProps, theme: 'dark' }, 'transactions');
    const timestamp = new Date(buckets[0].from).getTime();
    const xLabel = light.xaxis as { labels: { formatter: (value: string, timestamp?: number) => string } };
    const tooltip = light.tooltip as {
      x: { formatter: (value: number) => string };
      y: { formatter: (value: number) => string; title: { formatter: () => string } };
    };
    const darkTooltip = dark.tooltip as { y: { title: { formatter: () => string } } };

    expect(light.colors).toEqual(['#1e6ef7']);
    expect(dark.colors).toEqual(['#5fa8ff']);
    expect(light.grid?.borderColor).toBe('#dde5f0');
    expect(dark.grid?.borderColor).toBe('rgba(255,255,255,.08)');
    expect(xLabel.labels.formatter(String(timestamp))).toBe('3. Nov.');
    expect(xLabel.labels.formatter('formatted', timestamp)).toBe('3. Nov.');
    expect(xLabel.labels.formatter('1')).toBe('');
    expect(tooltip.x.formatter(timestamp)).toBe('03. Nov. 2026');
    expect(tooltip.x.formatter(1)).toBe('');
    expect(tooltip.y.formatter(1000)).toBe('1’000 CHF');
    expect(tooltip.y.title.formatter()).toBe('Volume');
    expect(darkTooltip.y.title.formatter()).toBe('Transactions');
  });
});

describe('PartnerChart', () => {
  beforeEach(() => {
    mockChartProps.length = 0;
  });

  it('renders the measured volume chart and switches locally to transactions', () => {
    render(<PartnerChart {...baseProps} />);

    expect(screen.getByTestId('partner-metric-chart')).toHaveClass('partner-chart--light');
    expect(screen.getByRole('heading', { name: 'Volume history' })).toBeInTheDocument();
    expect(screen.getByText('CHF · 03. Nov. 2026 – 02. Dez. 2026')).toBeInTheDocument();
    expect(screen.getByTestId('apex-chart')).toBeInTheDocument();
    expect(mockChartProps.at(-1)).toMatchObject({
      height: 260,
      series: [{ name: 'Volume', data: [{ y: 1000 }, { y: null }, { y: null }] }],
      type: 'area',
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Transactions' }));

    expect(screen.getByRole('heading', { name: 'Transaction history' })).toBeInTheDocument();
    expect(screen.getByText('Count · 03. Nov. 2026 – 02. Dez. 2026')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Transactions' })).toHaveAttribute('aria-selected', 'true');
    expect(mockChartProps.at(-1)?.series).toEqual([
      {
        name: 'Transactions',
        data: [
          { x: new Date(buckets[0].from).getTime(), y: 10 },
          { x: new Date(buckets[1].from).getTime(), y: null },
          { x: new Date(buckets[2].from).getTime(), y: null },
        ],
      },
    ]);
  });

  it('implements wrapping arrow, Home and End keyboard behavior for the tabs', () => {
    render(<PartnerChart {...baseProps} />);
    const volume = screen.getByRole('tab', { name: 'Volume' });
    const transactions = screen.getByRole('tab', { name: 'Transactions' });

    volume.focus();
    fireEvent.keyDown(volume, { key: 'Tab' });
    expect(volume).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(volume, { key: 'ArrowRight' });
    expect(transactions).toHaveFocus();
    expect(transactions).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(transactions, { key: 'ArrowLeft' });
    expect(volume).toHaveFocus();
    fireEvent.keyDown(volume, { key: 'End' });
    expect(transactions).toHaveFocus();
    fireEvent.keyDown(transactions, { key: 'Home' });
    expect(volume).toHaveFocus();
  });

  it('shows and hides the detail table without converting zero or withheld values', () => {
    render(<PartnerChart {...baseProps} />);

    fireEvent.click(screen.getByRole('button', { name: 'Show table' }));

    const table = screen.getByRole('table', { name: 'Volume history' });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(within(table).getByRole('columnheader', { name: 'Date' })).toBeInTheDocument();
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('03. Nov. 2026');
    expect(rows[1]).toHaveTextContent('0 CHF');
    expect(rows[1]).toHaveTextContent('Unavailable');
    expect(rows[2]).not.toHaveTextContent('999');
    expect(rows[2]).toHaveTextContent('Unavailable');
    expect(screen.getByRole('button', { name: 'Hide table' })).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Hide table' }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('renders the empty state without a chart or table control', () => {
    render(<PartnerChart {...baseProps} buckets={[]} theme="dark" />);

    expect(screen.getByTestId('partner-metric-chart')).toHaveClass('partner-chart--dark');
    expect(screen.getByText('Unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('apex-chart')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show table' })).not.toBeInTheDocument();
  });
});
