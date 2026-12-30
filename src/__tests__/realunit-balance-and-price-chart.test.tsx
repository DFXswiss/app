import { fireEvent, render, screen } from '@testing-library/react';
import { ApexOptions } from 'apexcharts';
import { BalanceChart, BalanceMetric } from 'src/components/realunit/balance-chart';
import { PriceHistoryChart } from 'src/components/realunit/price-history-chart';
import { Timeframe } from 'src/util/chart';

interface Drawn {
  type: string;
  options: ApexOptions;
  series: { name: string; data: number[][] }[];
}

const drawn: Drawn[] = [];

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key, locale: 'de' }),
}));

jest.mock('react-apexcharts', () => ({
  __esModule: true,
  default: (props: Drawn) => {
    drawn.push(props);
    return <div data-testid="apex-chart" />;
  },
}));

const last = (): Drawn => drawn[drawn.length - 1];
const yMax = (options: ApexOptions) => (options.yaxis as { max: number }).max;

describe('RealUnit balance chart', () => {
  beforeEach(() => {
    drawn.length = 0;
  });

  const balances = [
    { timestamp: '2026-08-01T00:00:00.000Z', balance: '10.126', valueChf: 14.556 },
    { timestamp: '2026-08-02T00:00:00.000Z', balance: '20' },
  ];

  it('shows a spinner while loading and no chart', () => {
    render(<BalanceChart isLoading historicalBalances={balances} metric={BalanceMetric.REALU} />);

    expect(screen.queryByTestId('apex-chart')).toBeNull();
  });

  it('draws the token balance, with the months of the locale and without animation', () => {
    render(<BalanceChart isLoading={false} historicalBalances={balances} metric={BalanceMetric.REALU} />);

    const chart = last();
    expect(chart.type).toBe('area');
    expect(chart.series).toEqual([
      {
        name: 'Balance',
        data: [
          [new Date('2026-08-01T00:00:00.000Z').getTime(), 10.13],
          [new Date('2026-08-02T00:00:00.000Z').getTime(), 20],
        ],
      },
    ]);
    expect(yMax(chart.options)).toBe(30);
    expect(chart.options.chart?.defaultLocale).toBe('de');
    expect(chart.options.chart?.locales?.[0].options?.months).toHaveLength(12);
    expect(chart.options.chart?.animations?.enabled).toBe(false);
  });

  it('draws the value in CHF, 0 where a day has none', () => {
    render(<BalanceChart isLoading={false} historicalBalances={balances} metric={BalanceMetric.CHF} />);

    expect(last().series[0].data.map(([, value]) => value)).toEqual([14.56, 0]);
    expect(yMax(last().options)).toBeCloseTo(14.556 * 1.5);
  });
});

describe('RealUnit price history chart', () => {
  beforeEach(() => {
    drawn.length = 0;
  });

  const prices = [
    { timestamp: '2026-08-01T00:00:00.000Z', chf: 1.23456, eur: 1.3, usd: 1.5 },
    { timestamp: '2026-08-02T00:00:00.000Z', chf: 2, eur: 2.1, usd: 2.2 },
  ];

  it('draws the price in CHF, switches the currency and forwards the timeframe, without animation', () => {
    const onTimeframeChange = jest.fn();
    render(<PriceHistoryChart timeframe={Timeframe.ALL} priceHistory={prices} onTimeframeChange={onTimeframeChange} />);

    expect(last().series).toEqual([
      {
        name: 'Price',
        data: [
          [new Date('2026-08-01T00:00:00.000Z').getTime(), 1.2346],
          [new Date('2026-08-02T00:00:00.000Z').getTime(), 2],
        ],
      },
    ]);
    expect(yMax(last().options)).toBe(3);
    expect(last().options.chart?.animations?.enabled).toBe(false);

    fireEvent.click(screen.getByText('EUR'));
    expect(last().series[0].data.map(([, value]) => value)).toEqual([1.3, 2.1]);

    fireEvent.click(screen.getByText('1M'));
    expect(onTimeframeChange).toHaveBeenCalledWith(Timeframe.MONTH);
    expect(screen.queryByText('24h')).toBeNull();
  });

  it('draws an empty price history with a maximum of 0', () => {
    render(<PriceHistoryChart timeframe={Timeframe.WEEK} priceHistory={[]} onTimeframeChange={jest.fn()} />);

    expect(last().series[0].data).toEqual([]);
    expect(yMax(last().options)).toBe(0);
  });
});
