import { fireEvent, render, screen, within } from '@testing-library/react';
import { type ApexOptions } from 'apexcharts';

import {
  buildPartnerChartOptions,
  formatPartnerChartAxis,
  formatPartnerChartDate,
  formatPartnerChartValue,
  PartnerChart,
  partnerChartLabelIndices,
  partnerChartValue,
} from '../partner-chart';
import { type Bucket, type ChartLabels, type PartnerChartProps } from '../types';

type ChartProps = {
  height: number;
  options: ApexOptions;
  series: { name: string; data: (number | null)[] }[];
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
  noData: 'No data in the selected period.',
  sell: 'Sell',
  showTable: 'Show table',
  swap: 'Swap',
  total: 'Total',
  transactions: 'Transactions',
  transactionsTitle: 'Transaction history',
  unavailable: 'Unavailable',
  visibilityThreshold: 'Visibility threshold',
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
    expect(formatPartnerChartAxis(999.6, 'de-CH')).toMatch(/^1(?:['’\u202f ])000$/);
  });

  it('selects up to eight uniform category slots', () => {
    expect(partnerChartLabelIndices(0)).toEqual([]);
    expect(partnerChartLabelIndices(1)).toEqual([0]);
    expect(partnerChartLabelIndices(3)).toEqual([0, 1, 2]);
    expect(partnerChartLabelIndices(30)).toEqual([0, 4, 8, 12, 17, 21, 25, 29]);
  });

  it('builds measured light and dark options with safe formatter fallbacks', () => {
    const light = buildPartnerChartOptions(baseProps, 'volume');
    const dark = buildPartnerChartOptions({ ...baseProps, theme: 'dark' }, 'transactions');
    const xAxis = light.xaxis as {
      axisBorder: { show: boolean };
      categories: string[];
      crosshairs: { show: boolean };
      labels: { hideOverlappingLabels: boolean };
      overwriteCategories: string[];
      tickAmount: string;
      tickPlacement: string;
      type: string;
    };
    const tooltip = light.tooltip as {
      x: { formatter: (value: number | string, context?: { dataPointIndex?: number }) => string };
      y: { formatter: (value: number) => string; title: { formatter: () => string } };
    };
    const darkTooltip = dark.tooltip as { y: { title: { formatter: () => string } } };
    const yAxis = light.yaxis as { labels: { formatter: (value: number) => string } };

    expect(light.colors).toEqual(['#1e6ef7']);
    expect(dark.colors).toEqual(['#5fa8ff']);
    expect(light.grid?.borderColor).toBe('#dde5f0');
    expect(dark.grid?.borderColor).toBe('rgba(255, 255, 255, 0.1)');
    expect(xAxis.axisBorder.show).toBe(true);
    expect(xAxis.categories).toEqual(['3. Nov.', '4. Nov.', '5. Nov.']);
    expect(xAxis.crosshairs.show).toBe(true);
    expect(xAxis.labels.hideOverlappingLabels).toBe(true);
    expect(xAxis.overwriteCategories).toEqual(['3. Nov.', '4. Nov.', '5. Nov.']);
    expect(xAxis.tickAmount).toBe('dataPoints');
    expect(xAxis.tickPlacement).toBe('on');
    expect(xAxis.type).toBe('category');
    expect(light.grid?.padding).toEqual({ left: 4, right: 4 });
    expect(light.chart?.fontFamily).toContain('Partner Inter');
    expect(tooltip.x.formatter(0)).toBe('03. Nov. 2026');
    expect(tooltip.x.formatter(0, { dataPointIndex: 0.5 })).toBe('03. Nov. 2026');
    expect(tooltip.x.formatter('ignored', { dataPointIndex: 1 })).toBe('04. Nov. 2026');
    expect(tooltip.x.formatter('ignored', { dataPointIndex: 99 })).toBe('');
    expect(tooltip.x.formatter('not-a-category')).toBe('');
    expect(tooltip.y.formatter(1000)).toMatch(/^1(?:['’\u202f ])000 CHF$/);
    expect(tooltip.y.title.formatter()).toBe('Volume');
    expect(darkTooltip.y.title.formatter()).toBe('Transactions');
    expect(yAxis.labels.formatter(10000)).toBe('10k');
  });

  it('keeps axis tick fallbacks safe without buckets', () => {
    const options = buildPartnerChartOptions({ ...baseProps, buckets: [] }, 'volume');
    const xAxis = options.xaxis as { categories: string[]; overwriteCategories: string[] };
    const tooltip = options.tooltip as {
      x: { formatter: (value: number | string, context?: { dataPointIndex?: number }) => string };
    };

    expect(xAxis.categories).toEqual([]);
    expect(xAxis.overwriteCategories).toEqual([]);
    expect(tooltip.x.formatter(0)).toBe('');
    expect(tooltip.x.formatter('ignored', { dataPointIndex: 0 })).toBe('');
  });

  it('keeps 30 numeric slots and eight localized label candidates for Apex overlap hiding', () => {
    const day = 24 * 60 * 60 * 1000;
    const start = new Date(buckets[0].from).getTime();
    const dailyBuckets = Array.from({ length: 30 }, (_, index) => ({
      ...buckets[0],
      from: new Date(start + index * day).toISOString(),
      to: new Date(start + (index + 1) * day - 1).toISOString(),
    }));
    const options = buildPartnerChartOptions({ ...baseProps, buckets: dailyBuckets }, 'volume');
    const xAxis = options.xaxis as {
      categories: string[];
      overwriteCategories: string[];
    };

    expect(xAxis.categories).toHaveLength(30);
    expect(xAxis.overwriteCategories).toHaveLength(30);
    expect(xAxis.overwriteCategories.filter(Boolean)).toEqual([
      '3. Nov.',
      '7. Nov.',
      '11. Nov.',
      '15. Nov.',
      '20. Nov.',
      '24. Nov.',
      '28. Nov.',
      '2. Dez.',
    ]);
    expect(options.responsive?.[0].breakpoint).toBe(640);
    expect(options.responsive?.[0].options.xaxis.overwriteCategories.filter(Boolean)).toEqual([
      '3. Nov.',
      '18. Nov.',
      '2. Dez.',
    ]);

    const weekly = buildPartnerChartOptions({ ...baseProps, buckets: dailyBuckets, granularity: 'week' }, 'volume');
    expect((weekly.xaxis as typeof xAxis).overwriteCategories.filter(Boolean)).toHaveLength(4);
    expect(weekly.responsive?.[0].options.xaxis.overwriteCategories.filter(Boolean)).toHaveLength(2);

    const monthly = buildPartnerChartOptions({ ...baseProps, buckets: dailyBuckets, granularity: 'month' }, 'volume');
    const monthlyMobile = monthly.responsive?.[0].options.xaxis.overwriteCategories as string[];
    expect(monthlyMobile.flatMap((label, index) => (label ? [index] : []))).toEqual([0, 29]);

    const french = buildPartnerChartOptions({ ...baseProps, buckets: dailyBuckets, locale: 'fr-CH' }, 'volume');
    const italian = buildPartnerChartOptions({ ...baseProps, buckets: dailyBuckets, locale: 'it-CH' }, 'volume');
    expect((french.xaxis as { overwriteCategories: string[] }).overwriteCategories.filter(Boolean)).toEqual([
      '3 nov.',
      '7 nov.',
      '11 nov.',
      '15 nov.',
      '20 nov.',
      '24 nov.',
      '28 nov.',
      '2 déc.',
    ]);
    expect((italian.xaxis as { overwriteCategories: string[] }).overwriteCategories.filter(Boolean)).toEqual([
      '3 nov',
      '7 nov',
      '11 nov',
      '15 nov',
      '20 nov',
      '24 nov',
      '28 nov',
      '2 dic',
    ]);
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
      series: [{ name: 'Volume', data: [1000, null, null] }],
      type: 'area',
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Transactions' }));

    expect(screen.getByRole('heading', { name: 'Transaction history' })).toBeInTheDocument();
    expect(screen.getByText('Count · 03. Nov. 2026 – 02. Dez. 2026')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Transactions' })).toHaveAttribute('aria-selected', 'true');
    expect(mockChartProps.at(-1)?.series).toEqual([
      {
        name: 'Transactions',
        data: [10, null, null],
      },
    ]);

    fireEvent.click(screen.getByRole('tab', { name: 'Volume' }));
    expect(screen.getByRole('heading', { name: 'Volume history' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Volume' })).toHaveAttribute('aria-selected', 'true');
  });

  it('shows the supplied visibility threshold with German text and de-CH number formatting', () => {
    render(
      <PartnerChart
        {...baseProps}
        labels={{ ...labels, visibilityThreshold: 'Sichtbarkeitsschwelle' }}
        visibilityThreshold={1234.5}
      />,
    );

    expect(
      screen.getByText(
        /^CHF · 03\. Nov\. 2026 – 02\. Dez\. 2026 · Sichtbarkeitsschwelle: 1(?:['’\u202f ])234\.5$/,
      ),
    ).toBeInTheDocument();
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
    expect(screen.getByText('No data in the selected period.')).toBeInTheDocument();
    expect(screen.queryByTestId('apex-chart')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show table' })).not.toBeInTheDocument();
  });
});
