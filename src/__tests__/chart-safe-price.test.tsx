import { fireEvent, render, screen } from '@testing-library/react';
import { ApexOptions } from 'apexcharts';
import { PriceChart } from 'src/components/safe/chart';
import { FiatCurrency } from 'src/dto/safe.dto';

interface Drawn {
  type: string;
  options: ApexOptions;
  series: { name: string; data: number[][] }[];
}

const drawn: Drawn[] = [];

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key, locale: 'en' }),
}));

jest.mock('react-apexcharts', () => ({
  __esModule: true,
  default: (props: Drawn) => {
    drawn.push(props);
    return <div data-testid="apex-chart" />;
  },
}));

const DAY = 24 * 60 * 60 * 1000;
const entry = (daysAgo: number, chf: number) => ({
  date: new Date(Date.now() - daysAgo * DAY).toISOString(),
  value: { chf, eur: chf * 2, usd: chf * 3 },
});

const last = (): Drawn => drawn[drawn.length - 1];
const values = () => last().series[0].data.map(([, value]) => value);
const yMax = () => (last().options.yaxis as { max: number }).max;

describe('Safe price chart', () => {
  beforeEach(() => {
    drawn.length = 0;
  });

  it('shows a spinner while loading and no chart', () => {
    render(<PriceChart isLoading history={[entry(1, 1)]} currency={FiatCurrency.CHF} />);

    expect(screen.queryByTestId('apex-chart')).toBeNull();
  });

  it('draws the whole history in the chosen currency, with the months of the locale and without animation', () => {
    render(<PriceChart isLoading={false} history={[entry(400, 1), entry(10, 4)]} currency={FiatCurrency.EUR} />);

    const chart = last();
    expect(chart.type).toBe('area');
    expect(chart.series[0].name).toBe('Portfolio value');
    expect(values()).toEqual([2, 8]);
    expect(yMax()).toBe(12);
    expect(chart.options.chart?.defaultLocale).toBe('en');
    expect(chart.options.chart?.locales?.[0].options?.months).toHaveLength(12);
    expect(chart.options.chart?.animations?.enabled).toBe(false);
  });

  it('keeps the entry before a timeframe that holds only one', () => {
    render(
      <PriceChart
        isLoading={false}
        history={[entry(400, 1), entry(10, 4), entry(0.5, 5)]}
        currency={FiatCurrency.CHF}
      />,
    );

    fireEvent.click(screen.getByText('24h'));
    expect(values()).toEqual([4, 5]);

    fireEvent.click(screen.getByText('1Y'));
    expect(values()).toEqual([4, 5]);

    fireEvent.click(screen.getByText('1W'));
    expect(values()).toEqual([4, 5]);
  });

  it('shows nothing for a timeframe without an entry', () => {
    render(<PriceChart isLoading={false} history={[entry(400, 1), entry(10, 4)]} currency={FiatCurrency.CHF} />);

    fireEvent.click(screen.getByText('24h'));
    expect(values()).toEqual([]);
    expect(yMax()).toBe(0);
  });

  it('draws a single entry and an empty history', () => {
    const { rerender } = render(<PriceChart isLoading={false} history={[entry(1, 7)]} currency={FiatCurrency.USD} />);
    expect(values()).toEqual([21]);

    rerender(<PriceChart isLoading={false} history={[]} currency={FiatCurrency.USD} />);
    expect(values()).toEqual([]);
    expect(yMax()).toBe(0);
  });
});
