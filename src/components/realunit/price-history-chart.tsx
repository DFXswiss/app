import { ApexOptions } from 'apexcharts';
import { useMemo, useState } from 'react';
import Chart from 'src/components/dashboard/lazy-chart';
import { useSettingsContext } from 'src/contexts/settings.context';
import { PriceHistoryEntry } from 'src/dto/realunit.dto';
import { FiatCurrency } from 'src/dto/safe.dto';
import { Timeframe } from 'src/util/chart';
import { ButtonGroup } from '../safe/button-group';

// The RealUnit price API only supports these timeframes; its data is
// daily-granularity, so 24h/3D are meaningless here and rejected (400) by the API.
const SUPPORTED_TIMEFRAMES: Timeframe[] = [
  Timeframe.WEEK,
  Timeframe.MONTH,
  Timeframe.QUARTER,
  Timeframe.YEAR,
  Timeframe.ALL,
];

interface PriceHistoryChartProps {
  timeframe: Timeframe;
  priceHistory: PriceHistoryEntry[];
  onTimeframeChange: (timeframe: Timeframe) => void;
}

export const PriceHistoryChart = ({ timeframe, priceHistory, onTimeframeChange }: PriceHistoryChartProps) => {
  const { translate } = useSettingsContext();

  const [currency, setCurrency] = useState<FiatCurrency>(FiatCurrency.CHF);

  const maxPrice = useMemo(() => Math.max(...priceHistory.map((e) => e[currency]), 0), [priceHistory, currency]);

  const chartOptions = useMemo((): ApexOptions => {
    return {
      theme: {
        monochrome: {
          color: '#092f62',
          enabled: true,
        },
      },
      chart: {
        type: 'area' as const,
        dropShadow: { enabled: false },
        toolbar: { show: false },
        zoom: { enabled: false },
        background: '0',
      },
      stroke: { width: 3 },
      dataLabels: { enabled: false },
      grid: { show: false },
      xaxis: {
        type: 'datetime',
        labels: {
          show: false,
          datetimeUTC: false,
          format: 'dd MMM',
        },
        axisBorder: { show: false },
        axisTicks: { show: false },
      },
      yaxis: {
        show: false,
        min: 0,
        max: maxPrice * 1.5,
      },
      fill: {
        colors: ['#5A81BB'],
        type: 'gradient',
        gradient: {
          type: 'vertical',
          opacityFrom: 1,
          opacityTo: 0.0,
        },
      },
      tooltip: {
        x: { format: 'dd MMM yyyy' },
      },
    };
  }, [maxPrice]);

  const chartSeries = useMemo(() => {
    return [
      {
        name: translate('screens/realunit', 'Price'),
        data: priceHistory.map((entry: PriceHistoryEntry) => [
          new Date(entry.timestamp).getTime(),
          Number(entry[currency].toFixed(4)),
        ]),
      },
    ];
  }, [priceHistory, currency, translate]);

  return (
    priceHistory && (
      <div className="justify-center text-dfxBlue-500">
        <div className="flex justify-center gap-2">
          <ButtonGroup<FiatCurrency>
            items={Object.values(FiatCurrency)}
            selected={currency}
            onClick={(c) => setCurrency(c)}
            buttonLabel={(c) => c.toUpperCase()}
          />
        </div>
        <Chart type="area" height={300} options={chartOptions} series={chartSeries} />
        <div className="mt-4 flex justify-center">
          <ButtonGroup<Timeframe>
            items={SUPPORTED_TIMEFRAMES}
            selected={timeframe}
            onClick={(tf) => onTimeframeChange(tf)}
            buttonLabel={(tf) => tf}
          />
        </div>
      </div>
    )
  );
};
