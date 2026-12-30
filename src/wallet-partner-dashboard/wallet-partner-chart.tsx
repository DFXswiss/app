import { type ApexOptions } from 'apexcharts';
import { type JSX, type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import Chart from 'src/components/dashboard/lazy-chart';
import { formatMoney, formatNumber } from './data';
import './wallet-partner-chart.css';
import type { Bucket, Granularity, Metric, WalletPartnerChartProps } from './types';

type TradeKey = 'buy' | 'sell' | 'swap' | 'total';

const DESKTOP_LABEL_COUNT = 8;
const SERIES_COLOURS: Record<TradeKey, string> = {
  buy: 'var(--wallet-partner-chart-buy)',
  sell: 'var(--wallet-partner-chart-sell)',
  swap: 'var(--wallet-partner-chart-swap)',
  total: 'var(--wallet-partner-chart-total)',
};
const SERIES_DASHES: Record<TradeKey, number> = { buy: 0, sell: 0, swap: 0, total: 5 };
const SHORT_DATE_OPTIONS: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  timeZone: 'Europe/Zurich',
};
const LONG_DATE_OPTIONS: Intl.DateTimeFormatOptions = {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: 'Europe/Zurich',
};

export function formatWalletPartnerChartDate(
  bucket: Pick<Bucket, 'from' | 'to'>,
  granularity: Granularity,
  locale: string,
  detailed = false,
): string {
  const options = detailed ? LONG_DATE_OPTIONS : SHORT_DATE_OPTIONS;
  const from = new Intl.DateTimeFormat(locale, options).format(new Date(bucket.from));
  if (granularity === 'day') return from;
  if (granularity === 'month') {
    return new Intl.DateTimeFormat(locale, {
      month: detailed ? 'long' : 'short',
      year: 'numeric',
      timeZone: 'Europe/Zurich',
    }).format(new Date(bucket.from));
  }
  const to = new Intl.DateTimeFormat(locale, options).format(new Date(bucket.to));
  return `${from} – ${to}`;
}

export function walletPartnerChartValue(bucket: Bucket, metric: Metric, key: TradeKey): number {
  if (metric === 'volume') return key === 'swap' ? 0 : Number(bucket.volume[key]);
  return bucket.transactions[key];
}

export function walletPartnerChartDisplayValue(bucket: Bucket, metric: Metric, key: TradeKey): string | number {
  if (metric === 'volume') return key === 'swap' ? '0.00' : bucket.volume[key];
  return bucket.transactions[key];
}

export function formatWalletPartnerChartValue(
  value: string | number,
  metric: Metric,
  locale: string,
  currency: WalletPartnerChartProps['currency'],
): string {
  if (metric === 'volume') {
    if (typeof value !== 'string') throw new Error('Volume display requires an exact decimal string');
    return formatMoney(value, currency, locale);
  }
  if (typeof value !== 'number') throw new Error('Transaction display requires a number');
  return formatNumber(value, locale);
}

export function formatWalletPartnerChartAxis(value: number, locale: string): string {
  const absolute = Math.abs(value);
  const units = [
    { divisor: 1000, suffix: 'k' },
    { divisor: 1_000_000, suffix: 'm' },
    { divisor: 1_000_000_000, suffix: 'b' },
  ];
  let unitIndex = units.length - 1;
  while (unitIndex >= 0 && absolute < units[unitIndex].divisor) unitIndex -= 1;
  while (
    unitIndex >= 0 &&
    unitIndex < units.length - 1 &&
    Math.round((absolute / units[unitIndex].divisor) * 100) / 100 >= 1000
  ) {
    unitIndex += 1;
  }
  const compact = units[unitIndex];
  if (compact) {
    const formatted = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value / compact.divisor);
    return `${formatted}${compact.suffix}`;
  }
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(value);
}

export function walletPartnerChartLabelIndices(bucketCount: number, maxLabels = DESKTOP_LABEL_COUNT): number[] {
  if (bucketCount <= 0) return [];
  const labelCount = Math.min(bucketCount, maxLabels);
  return Array.from({ length: labelCount }, (_, index) =>
    labelCount === 1 ? 0 : Math.round((index * (bucketCount - 1)) / (labelCount - 1)),
  );
}

export function buildWalletPartnerChartOptions(
  props: Pick<WalletPartnerChartProps, 'buckets' | 'currency' | 'granularity' | 'labels' | 'locale'>,
  metric: Metric,
): ApexOptions {
  const { buckets, currency, granularity, locale } = props;
  const keys: TradeKey[] = metric === 'volume' ? ['buy', 'sell'] : ['buy', 'sell', 'swap', 'total'];
  const categories = buckets.map((bucket) => formatWalletPartnerChartDate(bucket, granularity, locale));
  const axisLabels = (maxLabels: number) => {
    const indices = new Set(walletPartnerChartLabelIndices(buckets.length, maxLabels));
    return categories.map((label, index) => (indices.has(index) ? label : ''));
  };
  const tooltipBucket = (value: number | string, context?: { dataPointIndex?: number }) => {
    const index = context?.dataPointIndex;
    if (index !== undefined && Number.isInteger(index)) return buckets[index];
    return typeof value === 'number' && Number.isInteger(value) ? buckets[value] : undefined;
  };

  return {
    chart: {
      animations: { enabled: false },
      background: 'transparent',
      fontFamily: "'Inter Variable','Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif",
      parentHeightOffset: 15,
      toolbar: { show: false },
      type: 'area',
      zoom: { enabled: false },
    },
    colors: keys.map((key) => SERIES_COLOURS[key]),
    dataLabels: { enabled: false },
    fill: { type: 'gradient', gradient: { opacityFrom: 0.1, opacityTo: 0.01, shadeIntensity: 0, stops: [0, 92, 100] } },
    grid: {
      borderColor: 'var(--wallet-partner-chart-border)',
      padding: { left: 4, right: 4 },
      strokeDashArray: 0,
      xaxis: { lines: { show: false } },
      yaxis: { lines: { show: true } },
    },
    legend: { horizontalAlign: 'left', position: 'top', show: true },
    markers: { size: 0, hover: { size: 4 } },
    responsive: [
      {
        breakpoint: 640,
        options: { xaxis: { overwriteCategories: axisLabels(granularity === 'day' ? 3 : 2) } },
      },
    ],
    stroke: { curve: 'smooth', dashArray: keys.map((key) => SERIES_DASHES[key]), lineCap: 'round', width: 2 },
    tooltip: {
      shared: true,
      x: {
        formatter: (value: number | string, context?: { dataPointIndex?: number }) => {
          const bucket = tooltipBucket(value, context);
          return bucket ? formatWalletPartnerChartDate(bucket, granularity, locale, true) : '';
        },
      },
      y: {
        formatter: (value: number, context?: { dataPointIndex?: number; seriesIndex?: number }) => {
          const bucket = context?.dataPointIndex === undefined ? undefined : buckets[context.dataPointIndex];
          const key = context?.seriesIndex === undefined ? undefined : keys[context.seriesIndex];
          if (!bucket || !key) return '';
          return formatWalletPartnerChartValue(
            walletPartnerChartDisplayValue(bucket, metric, key),
            metric,
            locale,
            currency,
          );
        },
      },
    },
    xaxis: {
      axisBorder: { color: 'var(--wallet-partner-chart-border)', show: true },
      axisTicks: { color: 'var(--wallet-partner-chart-border)', show: false },
      categories,
      crosshairs: { show: true },
      labels: {
        datetimeUTC: false,
        hideOverlappingLabels: true,
        rotate: 0,
        showDuplicates: false,
        style: { colors: 'var(--wallet-partner-chart-axis)', fontSize: '11px' },
      },
      overwriteCategories: axisLabels(granularity === 'week' ? 4 : DESKTOP_LABEL_COUNT),
      tickAmount: 'dataPoints',
      tickPlacement: 'on',
      tooltip: { enabled: true },
      type: 'category',
    },
    yaxis: {
      forceNiceScale: metric === 'transactions',
      labels: { formatter: (value: number) => formatWalletPartnerChartAxis(value, locale) },
    },
  };
}

export function WalletPartnerChart(props: WalletPartnerChartProps): JSX.Element {
  const { buckets, currency, from, granularity, labels, locale, to } = props;
  const [metric, setMetric] = useState<Metric>('volume');
  const [showTable, setShowTable] = useState(false);
  const [fontRevision, setFontRevision] = useState(0);
  const volumeTab = useRef<HTMLButtonElement>(null);
  const transactionsTab = useRef<HTMLButtonElement>(null);
  const id = useId();
  const panelId = `${id}-panel`;
  const tableId = `${id}-table`;
  const volumeTabId = `${id}-volume-tab`;
  const transactionsTabId = `${id}-transactions-tab`;
  const options = useMemo(() => buildWalletPartnerChartOptions(props, metric), [props, metric]);
  const keys = useMemo<TradeKey[]>(
    () => (metric === 'volume' ? ['buy', 'sell'] : ['buy', 'sell', 'swap', 'total']),
    [metric],
  );
  const series = useMemo(
    () =>
      keys.map((key) => ({
        name: labels[key],
        data: buckets.map((bucket) => walletPartnerChartValue(bucket, metric, key)),
      })),
    [buckets, keys, labels, metric],
  );
  const activeTitle = metric === 'volume' ? labels.volumeTitle : labels.transactionsTitle;
  const rangeStart = new Intl.DateTimeFormat(locale, LONG_DATE_OPTIONS).format(new Date(from));
  const rangeEnd = new Intl.DateTimeFormat(locale, LONG_DATE_OPTIONS).format(new Date(to));
  const range = `${rangeStart} – ${rangeEnd}`;
  const unit = metric === 'volume' ? currency : labels.count;
  const hasMetricData = series.some(({ data }) => data.some((value) => value !== 0));

  useEffect(() => {
    // ApexCharts measures its axes when it mounts but does not reliably recompute them when a web font finishes
    // loading. Remount once with the final font metrics so screenshots and the visible chart share one layout.
    void document.fonts?.ready.then(() => setFontRevision(1));
  }, []);

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const nextMetric = (
      {
        ArrowLeft: metric === 'volume' ? 'transactions' : 'volume',
        ArrowRight: metric === 'volume' ? 'transactions' : 'volume',
        End: 'transactions',
        Home: 'volume',
      } as Partial<Record<string, Metric>>
    )[event.key];
    if (!nextMetric) return;
    event.preventDefault();
    setMetric(nextMetric);
    (nextMetric === 'volume' ? volumeTab.current : transactionsTab.current)?.focus();
  };

  return (
    <section className="wallet-partner-chart" data-testid="wallet-partner-metric-chart">
      <div className="wallet-partner-chart__header">
        <div className="wallet-partner-chart__heading">
          <h2>{activeTitle}</h2>
          <p>{`${unit} · ${range}`}</p>
        </div>
        <div className="wallet-partner-chart__tabs" role="tablist" aria-label={labels.metric}>
          <button
            aria-controls={panelId}
            aria-selected={metric === 'volume'}
            className="wallet-partner-chart__tab"
            id={volumeTabId}
            onClick={() => setMetric('volume')}
            onKeyDown={handleTabKeyDown}
            ref={volumeTab}
            role="tab"
            tabIndex={metric === 'volume' ? 0 : -1}
            type="button"
          >
            {labels.volume}
          </button>
          <button
            aria-controls={panelId}
            aria-selected={metric === 'transactions'}
            className="wallet-partner-chart__tab"
            id={transactionsTabId}
            onClick={() => setMetric('transactions')}
            onKeyDown={handleTabKeyDown}
            ref={transactionsTab}
            role="tab"
            tabIndex={metric === 'transactions' ? 0 : -1}
            type="button"
          >
            {labels.transactions}
          </button>
        </div>
      </div>
      <div
        aria-labelledby={metric === 'volume' ? volumeTabId : transactionsTabId}
        className="wallet-partner-chart__panel"
        id={panelId}
        role="tabpanel"
      >
        {!hasMetricData ? (
          <p className="wallet-partner-chart__empty">{labels.noData}</p>
        ) : (
          <>
            <div className="wallet-partner-chart__plot">
              <Chart key={fontRevision} alwaysLight height="100%" options={options} series={series} type="area" />
            </div>
            <div className="wallet-partner-chart__table-control">
              <button
                aria-controls={tableId}
                aria-expanded={showTable}
                onClick={() => setShowTable((visible) => !visible)}
                type="button"
              >
                {showTable ? labels.hideTable : labels.showTable}
              </button>
            </div>
            {showTable && (
              <div className="wallet-partner-chart__table-wrap" id={tableId}>
                <table className="wallet-partner-chart__table">
                  <caption>{activeTitle}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{labels.date}</th>
                      {keys.map((key) => (
                        <th key={key} scope="col">
                          {labels[key]}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {buckets.map((bucket) => (
                      <tr key={bucket.from}>
                        <th scope="row">{formatWalletPartnerChartDate(bucket, granularity, locale, true)}</th>
                        {keys.map((key) => (
                          <td key={key}>
                            {formatWalletPartnerChartValue(
                              walletPartnerChartDisplayValue(bucket, metric, key),
                              metric,
                              locale,
                              currency,
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
