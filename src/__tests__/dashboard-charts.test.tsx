import { render, screen } from '@testing-library/react';
import { ApexOptions } from 'apexcharts';
import {
  BalanceByTypeMinusChart,
  BalanceByTypePlusChart,
  BalanceByTypeTotalChart,
} from 'src/components/dashboard/balance-by-type-area-chart';
import {
  FinancialChangesMinusChart,
  FinancialChangesPlusChart,
  FinancialChangesTotalChart,
} from 'src/components/dashboard/financial-changes-chart';
import { TotalBalanceLongChart } from 'src/components/dashboard/total-balance-long-chart';
import { ShortTermMinusChart, ShortTermPlusChart, ShortTermTotalChart } from 'src/components/dashboard/total-balance-short-chart';
import { FinancialChangesEntry, FinancialLogEntry, FinancialLogEntryWithBalancesByType } from 'src/dto/dashboard.dto';

interface ChartProps {
  type: string;
  height: number;
  options: ApexOptions;
  series: { name: string; data: [number, number][] }[];
}

const charts: ChartProps[] = [];

// Without IntersectionObserver in Jest, LazyChart draws the chart at once, so the mock receives every chart's props.
jest.mock('react-apexcharts', () => ({
  __esModule: true,
  default: (props: ChartProps) => {
    charts.push(props);
    return <div data-testid="apex-chart" />;
  },
}));

const T1 = '2026-12-01T00:00:00.000Z';
const T2 = '2026-12-02T00:00:00.000Z';
const ms = (iso: string): number => new Date(iso).getTime();

type Formatter = (val: number) => string;
const yFormatter = (options: ApexOptions, axis = 0): Formatter => {
  const yaxis = Array.isArray(options.yaxis) ? options.yaxis[axis] : options.yaxis;
  return yaxis?.labels?.formatter as unknown as Formatter;
};
const tooltipFormatter = (options: ApexOptions): Formatter =>
  (options.tooltip?.y as { formatter: Formatter }).formatter;

const changes = (overrides: Partial<FinancialChangesEntry['minus']> = {}): FinancialChangesEntry[] =>
  [T1, T2].map(
    (timestamp, i) =>
      ({
        timestamp,
        total: 1000.4 + i,
        plus: { buyCrypto: 1.4, buyFiat: 2.6, paymentLink: 3, trading: 4 },
        minus: { ref: { total: 5 }, binance: { total: 6 }, blockchain: { total: 7 }, bank: 8, kraken: { total: 9 }, ...overrides },
      }) as unknown as FinancialChangesEntry,
  );

const log = (): FinancialLogEntry[] =>
  [T1, T2].map(
    (timestamp) =>
      ({ timestamp, plusBalanceChf: 10.4, minusBalanceChf: 20.6, totalBalanceChf: 30, btcPriceChf: 90000 }) as unknown as FinancialLogEntry,
  );

describe('dashboard charts', () => {
  beforeEach(() => {
    charts.length = 0;
    delete (global as { IntersectionObserver?: unknown }).IntersectionObserver;
  });

  it.each([
    ['net total', <FinancialChangesTotalChart key="c" entries={changes()} dark />],
    ['income', <FinancialChangesPlusChart key="c" entries={changes()} dark />],
    ['expenses', <FinancialChangesMinusChart key="c" entries={changes()} dark onDetails={jest.fn()} />],
    ['plus balance', <ShortTermPlusChart key="c" entries={log()} dark />],
    ['minus balance', <ShortTermMinusChart key="c" entries={log()} dark />],
    ['total balance', <ShortTermTotalChart key="c" entries={log()} dark />],
    ['plus balance by type', <BalanceByTypePlusChart key="c" entries={[]} dark />],
    ['minus balance by type', <BalanceByTypeMinusChart key="c" entries={[]} dark />],
    ['net balance by type', <BalanceByTypeTotalChart key="c" entries={[]} dark />],
  ])('%s: draws dark when asked', (_name, chart) => {
    render(chart);

    expect(charts[0].options.theme).toEqual({ mode: 'dark' });
    expect(charts[0].options.grid).toEqual({ borderColor: '#0A355C' });
  });

  it('keeps the options of a light chart without a theme and gives the details button the colours of the theme', () => {
    render(<FinancialChangesMinusChart entries={changes()} onDetails={jest.fn()} />);
    render(<FinancialChangesMinusChart entries={changes()} onDetails={jest.fn()} dark />);

    expect(charts[0].options).not.toHaveProperty('theme');
    expect(charts[0].options.grid).toEqual({ borderColor: '#e5e7eb' });
    const [light, dark] = screen.getAllByRole('button', { name: 'Details' });
    expect(light).toHaveStyle({ color: '#3b82f6', background: '#eff6ff' });
    expect(dark).toHaveStyle({ color: '#93c5fd', background: '#0A355C' });
  });

  describe('financial changes', () => {
    it('draws the net total with its heading, series and a short range format', () => {
      const timeRange = { min: ms(T1), max: ms(T1) + 60 * 60 * 1000 };
      render(<FinancialChangesTotalChart entries={changes()} timeRange={timeRange} />);

      expect(screen.getByRole('heading', { name: 'Net Total (cumulative)' })).toBeInTheDocument();
      const [chart] = charts;
      expect(chart).toMatchObject({ type: 'area', height: 250 });
      expect(chart.series).toEqual([{ name: 'Net Total', data: [[ms(T1), 1000], [ms(T2), 1001]] }]);
      expect(chart.options.colors).toEqual(['#22c55e']);
      expect(chart.options.xaxis).toMatchObject({ min: timeRange.min, max: timeRange.max, labels: { format: 'dd MMM HH:mm' } });
      expect(yFormatter(chart.options)(2500)).toBe('3k');
      expect(yFormatter(chart.options)(999.6)).toBe('1000');
      expect(tooltipFormatter(chart.options)(1234.4)).toMatch(/^1.?234 CHF$/);
    });

    it('draws the income per source with a long range format, and without a range no bounds', () => {
      render(<FinancialChangesPlusChart entries={changes()} timeRange={{ min: ms(T1), max: ms(T1) + 10 * 24 * 3600 * 1000 }} />);
      render(<FinancialChangesPlusChart entries={changes()} />);

      expect(screen.getAllByRole('heading', { name: 'Income / Plus (cumulative)' })).toHaveLength(2);
      expect(charts[0].series.map((s) => s.name)).toEqual(['BuyCrypto', 'BuyFiat', 'PaymentLink', 'Trading']);
      expect(charts[0].series.map((s) => s.data[0][1])).toEqual([1, 3, 3, 4]);
      expect(charts[0].options.xaxis).toMatchObject({ labels: { format: 'dd MMM yy' } });
      expect(charts[1].options.xaxis).not.toHaveProperty('min');
      expect(charts[1].options.xaxis).toMatchObject({ labels: { format: 'dd MMM yy' } });
    });

    it('draws the expenses per source, zero for a missing bank or kraken, and the details button only when asked', () => {
      const onDetails = jest.fn();
      render(<FinancialChangesMinusChart entries={changes()} onDetails={onDetails} />);
      render(<FinancialChangesMinusChart entries={changes({ bank: undefined, kraken: undefined } as never)} />);

      expect(charts[0].series.map((s) => [s.name, s.data[0][1]])).toEqual([
        ['Referral', 5],
        ['Binance', 6],
        ['Blockchain', 7],
        ['Bank', 8],
        ['Kraken', 9],
      ]);
      expect(charts[1].series.slice(3).map((s) => s.data[0][1])).toEqual([0, 0]);
      const buttons = screen.getAllByRole('button', { name: 'Details' });
      expect(buttons).toHaveLength(1);
      buttons[0].click();
      expect(onDetails).toHaveBeenCalledTimes(1);
    });
  });

  describe('short term balances', () => {
    it.each([
      [ShortTermPlusChart, 'Plus Balance', 'Plus Balance', '#22c55e', 10],
      [ShortTermMinusChart, 'Minus Balance', 'Minus Balance', '#ef4444', 21],
      [ShortTermTotalChart, 'Total Balance', 'Total Balance', '#3b82f6', 30],
    ])('%p draws its heading, series and options', (Component, heading, seriesName, color, value) => {
      const timeRange = { min: ms(T1), max: ms(T2) };
      render(<Component entries={log()} timeRange={timeRange} />);
      render(<Component entries={log()} />);

      expect(screen.getAllByRole('heading', { name: heading })).toHaveLength(2);
      expect(charts[0]).toMatchObject({ type: 'line', height: 250 });
      expect(charts[0].series).toEqual([{ name: seriesName, data: [[ms(T1), value], [ms(T2), value]] }]);
      expect(charts[0].options.colors).toEqual([color]);
      expect(charts[0].options.xaxis).toMatchObject({ min: timeRange.min, max: timeRange.max });
      expect(charts[1].options.xaxis).not.toHaveProperty('min');
      expect(yFormatter(charts[0].options)(1500)).toBe('2k');
      expect(yFormatter(charts[0].options)(12.4)).toBe('12');
      expect(tooltipFormatter(charts[0].options)(1000)).toMatch(/^1.?000 CHF$/);
    });
  });

  describe('total balance vs BTC price', () => {
    it('draws both series on two axes, light by default and dark when asked', () => {
      const timeRange = { min: ms(T1), max: ms(T2) };
      render(<TotalBalanceLongChart entries={log()} timeRange={timeRange} />);
      render(<TotalBalanceLongChart entries={log()} dark />);

      expect(screen.getAllByRole('heading', { name: 'Total Balance vs BTC Price' })).toHaveLength(2);
      expect(charts[0]).toMatchObject({ type: 'line', height: 300 });
      expect(charts[0].series.map((s) => [s.name, s.data[0][1]])).toEqual([
        ['Total Balance (CHF)', 30],
        ['BTC Price (CHF)', 90000],
      ]);
      expect(charts[0].options.theme).toEqual({ mode: 'light' });
      expect(charts[0].options.grid).toEqual({ borderColor: '#e5e7eb' });
      expect(charts[0].options.xaxis).toMatchObject({ min: timeRange.min, max: timeRange.max });
      expect(charts[1].options.theme).toEqual({ mode: 'dark' });
      expect(charts[1].options.grid).toEqual({ borderColor: '#0A355C' });
      expect(charts[1].options.xaxis).not.toHaveProperty('min');
      for (const axis of [0, 1]) {
        expect(yFormatter(charts[0].options, axis)(90000)).toBe('90k');
        expect(yFormatter(charts[0].options, axis)(5)).toBe('5');
      }
      expect(tooltipFormatter(charts[0].options)(7)).toBe('7 CHF');
    });
  });

  describe('balance by financial type', () => {
    const byType = (): FinancialLogEntryWithBalancesByType[] =>
      [
        { timestamp: T1, balancesByType: { CHF: { plusBalanceChf: 100, minusBalanceChf: 40 }, OTHER: { plusBalanceChf: 1, minusBalanceChf: 2 } } },
        { timestamp: T2, balancesByType: { CHF: { plusBalanceChf: 110, minusBalanceChf: 50 } } },
      ] as unknown as FinancialLogEntryWithBalancesByType[];

    it.each([
      [BalanceByTypePlusChart, 'Plus Balance by Type', [[100, 110], [1, 0]]],
      [BalanceByTypeMinusChart, 'Minus Balance by Type', [[40, 50], [2, 0]]],
      [BalanceByTypeTotalChart, 'Net Balance by Type', [[60, 60], [-1, 0]]],
    ])('%p draws one stacked series per type, zero where a type is missing', (Component, heading, values) => {
      const timeRange = { min: ms(T1), max: ms(T2) };
      render(<Component entries={byType()} timeRange={timeRange} />);
      render(<Component entries={byType()} />);

      expect(screen.getAllByRole('heading', { name: heading })).toHaveLength(2);
      expect(charts[0]).toMatchObject({ type: 'area', height: 300 });
      expect(charts[0].series.map((s) => s.name)).toEqual(['CHF', 'OTHER']);
      expect(charts[0].series.map((s) => s.data.map(([, v]) => v))).toEqual(values);
      expect(charts[0].options.colors).toEqual(['#22c55e', '#6b7280']);
      expect(charts[0].options.chart).toMatchObject({ stacked: true });
      expect(charts[0].options.xaxis).toMatchObject({ min: timeRange.min, max: timeRange.max });
      expect(charts[1].options.xaxis).not.toHaveProperty('min');
      expect(yFormatter(charts[0].options)(4000)).toBe('4k');
      expect(yFormatter(charts[0].options)(40)).toBe('40');
      expect(tooltipFormatter(charts[0].options)(40)).toBe('40 CHF');
    });
  });
});
