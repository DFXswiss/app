import { render, screen } from '@testing-library/react';
import { ApexOptions } from 'apexcharts';
import { BalanceBarChart } from 'src/components/dashboard/latest-balance-bar-chart';

interface Drawn {
  type: string;
  height: number;
  options: ApexOptions;
  series: { name: string; data: number[] }[];
}

const drawn: Drawn[] = [];

jest.mock('react-apexcharts', () => ({
  __esModule: true,
  default: (props: Drawn) => {
    drawn.push(props);
    return <div data-testid="apex-chart" />;
  },
}));

const group = (name: string, netBalanceChf: number, assets?: Record<string, number>) => ({
  name,
  plusBalanceChf: Math.max(netBalanceChf, 0),
  minusBalanceChf: Math.min(netBalanceChf, 0),
  netBalanceChf,
  assets,
});

const last = (): Drawn => drawn[drawn.length - 1];

const yLabel = (options: ApexOptions) =>
  (options.yaxis as { labels: { formatter: (v: number) => string } }).labels.formatter;
const tooltip = (options: ApexOptions) => (options.tooltip?.y as { formatter: (v: number) => string }).formatter;

describe('BalanceBarChart', () => {
  beforeEach(() => {
    drawn.length = 0;
  });

  it('draws nothing without data', () => {
    const { container } = render(<BalanceBarChart title="Empty" data={[]} />);

    expect(container).toBeEmptyDOMElement();
    expect(drawn).toHaveLength(0);
  });

  it('draws one bar per group, largest first and Other last, green for plus and red for minus, without animation', () => {
    render(
      <BalanceBarChart
        title="Balance by Type"
        data={[group('Other', 5), group('Small', 10.4, {}), group('Debt', -2000), group('Large', 3000.6)]}
      />,
    );

    expect(screen.getByText('Balance by Type')).toBeInTheDocument();
    const chart = last();
    expect(chart.type).toBe('bar');
    expect(chart.height).toBe(300);
    expect(chart.options.xaxis?.categories).toEqual(['Large', 'Small', 'Debt', 'Other']);
    expect(chart.series).toEqual([{ name: 'Net Balance', data: [3001, 10, -2000, 5] }]);
    expect(chart.options.colors).toEqual(['#22c55e', '#22c55e', '#ef4444', '#22c55e']);
    expect(chart.options.theme?.mode).toBe('light');
    expect(chart.options.grid?.borderColor).toBe('#e5e7eb');
    expect(chart.options.chart?.animations?.enabled).toBe(false);

    expect(yLabel(chart.options)(2500)).toBe('3k');
    expect(yLabel(chart.options)(-1000)).toBe('-1k');
    expect(yLabel(chart.options)(999)).toBe('999');
    expect(tooltip(chart.options)(1234)).toBe(`${(1234).toLocaleString('de-CH')} CHF`);
  });

  it('draws the simple bars in the dark theme', () => {
    render(<BalanceBarChart title="Dark" dark data={[group('Only', 1)]} />);

    expect(last().options.theme?.mode).toBe('dark');
    expect(last().options.grid?.borderColor).toBe('#0A355C');
  });

  it('stacks the assets of each group, sorted by their total with Other last, in the colours of their family', () => {
    render(
      <BalanceBarChart
        title="Liquidity by Provider"
        dark
        data={[
          group('Bitcoin', 900, { BTC: 800, Other: 100 }),
          group('Ethereum', 1200, { USDT: 700, EUR: 300, ETH: 150, CHF: 50 }),
          group('Plain', 0),
        ]}
      />,
    );

    expect(screen.getByText('Liquidity by Provider')).toBeInTheDocument();
    const chart = last();
    expect(chart.height).toBe(400);
    expect(chart.options.chart?.stacked).toBe(true);
    expect(chart.options.xaxis?.categories).toEqual(['Ethereum', 'Bitcoin', 'Plain']);
    expect(chart.series.map((s) => s.name)).toEqual(['BTC', 'USDT', 'EUR', 'ETH', 'CHF', 'Other']);
    expect(chart.series[0].data).toEqual([0, 800, 0]);
    expect(chart.series[5].data).toEqual([0, 100, 0]);
    expect(chart.options.colors).toEqual(['#f97316', '#22c55e', '#3b82f6', '#ec4899', '#ef4444', '#6366f1']);
    expect(chart.options.theme?.mode).toBe('dark');
    expect(chart.options.grid?.borderColor).toBe('#0A355C');
    expect(chart.options.chart?.animations?.enabled).toBe(false);

    expect(yLabel(chart.options)(12000)).toBe('12k');
    expect(yLabel(chart.options)(12)).toBe('12');
    expect(tooltip(chart.options)(5)).toBe(`${(5).toLocaleString('de-CH')} CHF`);
  });

  it('keeps Other last when it sorts against a larger asset and reuses the fallback colours', () => {
    const assets: Record<string, number> = { Other: 10_000 };
    for (let i = 0; i < 12; i++) assets[`TOKEN${i}`] = 100 - i;

    render(<BalanceBarChart title="Many" data={[group('Chain', 1, assets)]} />);

    const names = last().series.map((s) => s.name);
    expect(names[0]).toBe('TOKEN0');
    expect(names[names.length - 1]).toBe('Other');
    const colors = last().options.colors as string[];
    expect(colors[11]).toBe(colors[0]);
  });
});
