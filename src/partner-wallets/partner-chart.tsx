import { type ApexOptions } from 'apexcharts';
import { type KeyboardEvent, useId, useMemo, useRef, useState } from 'react';
import Chart from 'react-apexcharts';

import './partner-chart.css';
import { type Bucket, type Granularity, type Metric, type PartnerChartProps, type Value } from './types';

type TradeKey = 'buy' | 'sell' | 'swap' | 'total';

const DESKTOP_LABEL_COUNT = 8;

const SHORT_DATE_OPTIONS: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
};

const LONG_DATE_OPTIONS: Intl.DateTimeFormatOptions = {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
};

export function formatPartnerChartDate(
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
      timeZone: 'UTC',
    }).format(new Date(bucket.from));
  }

  const to = new Intl.DateTimeFormat(locale, options).format(new Date(bucket.to));
  return `${from} – ${to}`;
}

export function partnerChartValue(bucket: Bucket, metric: Metric, key: TradeKey): Value {
  if (bucket.suppressed) return null;
  return bucket[metric]?.[key] ?? null;
}

export function formatPartnerChartValue(
  value: Value,
  metric: Metric,
  locale: string,
  currency: PartnerChartProps['currency'],
  unavailable: string,
): string {
  if (value === null) return unavailable;

  const formatted = new Intl.NumberFormat(locale, {
    maximumFractionDigits: metric === 'volume' ? 2 : 0,
  }).format(value);
  return metric === 'volume' ? `${formatted} ${currency}` : formatted;
}

export function formatPartnerChartAxis(value: number, locale: string): string {
  if (Math.abs(value) >= 1000) return `${Math.round(value / 1000)}k`;
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(value);
}

export function partnerChartLabelIndices(bucketCount: number, maxLabels = DESKTOP_LABEL_COUNT): number[] {
  if (bucketCount <= 0) return [];

  const labelCount = Math.min(bucketCount, maxLabels);
  const indices = Array.from({ length: labelCount }, (_, index) =>
    labelCount === 1 ? 0 : Math.round((index * (bucketCount - 1)) / (labelCount - 1)),
  );

  return indices;
}

export function buildPartnerChartOptions(
  props: Pick<PartnerChartProps, 'buckets' | 'currency' | 'granularity' | 'labels' | 'locale' | 'theme'>,
  metric: Metric,
): ApexOptions {
  const { buckets, currency, granularity, labels, locale, theme } = props;
  const categories = buckets.map((bucket) => formatPartnerChartDate(bucket, granularity, locale));
  const axisLabels = (maxLabels: number) => {
    const indices = new Set(partnerChartLabelIndices(buckets.length, maxLabels));
    return categories.map((label, index) => (indices.has(index) ? label : ''));
  };
  const axisColor = theme === 'dark' ? '#90a1b8' : '#566174';
  const gridColor = theme === 'dark' ? 'rgba(255, 255, 255, 0.1)' : '#dde5f0';
  const lineColor = theme === 'dark' ? '#5fa8ff' : '#1e6ef7';

  const tooltipBucket = (value: number | string, context?: { dataPointIndex?: number }) => {
    const dataPointIndex = context?.dataPointIndex;
    if (dataPointIndex !== undefined && Number.isInteger(dataPointIndex)) return buckets[dataPointIndex];

    return typeof value === 'number' && Number.isInteger(value) ? buckets[value] : undefined;
  };

  return {
    chart: {
      animations: { enabled: false },
      background: '0',
      fontFamily: "'Partner Inter','Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif",
      parentHeightOffset: 15,
      toolbar: { show: false },
      type: 'area',
      zoom: { enabled: false },
    },
    colors: [lineColor],
    dataLabels: { enabled: false },
    fill: {
      type: 'gradient',
      gradient: {
        opacityFrom: theme === 'dark' ? 0.18 : 0.1,
        opacityTo: 0.01,
        shadeIntensity: 0,
        stops: [0, 92, 100],
      },
    },
    grid: {
      borderColor: gridColor,
      padding: { left: 4, right: 4 },
      strokeDashArray: 0,
      xaxis: { lines: { show: false } },
      yaxis: { lines: { show: true } },
    },
    legend: {
      horizontalAlign: 'left',
      labels: { colors: theme === 'dark' ? '#f9fafb' : '#0b1426' },
      position: 'top',
      show: false,
    },
    markers: { size: 0, hover: { size: 4 } },
    noData: { style: { fontSize: '14px' } },
    responsive: [
      {
        breakpoint: 640,
        options: { xaxis: { overwriteCategories: axisLabels(granularity === 'day' ? 3 : 2) } },
      },
    ],
    stroke: { curve: 'smooth', lineCap: 'round', width: 2 },
    theme: { mode: theme },
    tooltip: {
      shared: false,
      theme,
      x: {
        formatter: (value: number | string, context?: { dataPointIndex?: number }) => {
          const bucket = tooltipBucket(value, context);
          return bucket ? formatPartnerChartDate(bucket, granularity, locale, true) : '';
        },
      },
      y: {
        formatter: (value: number) => formatPartnerChartValue(value, metric, locale, currency, labels.unavailable),
        title: { formatter: () => (metric === 'volume' ? labels.volume : labels.transactions) },
      },
    },
    xaxis: {
      axisBorder: { color: gridColor, show: true },
      axisTicks: { color: gridColor, show: false },
      categories,
      crosshairs: { show: true },
      labels: {
        datetimeUTC: false,
        hideOverlappingLabels: true,
        rotate: 0,
        showDuplicates: false,
        style: { colors: axisColor, fontSize: '11px' },
      },
      overwriteCategories: axisLabels(granularity === 'week' ? 4 : DESKTOP_LABEL_COUNT),
      tickAmount: 'dataPoints',
      tickPlacement: 'on',
      tooltip: { enabled: true },
      type: 'category',
    },
    yaxis: {
      forceNiceScale: metric === 'transactions',
      labels: {
        formatter: (value: number) => formatPartnerChartAxis(value, locale),
        style: { colors: axisColor, fontSize: '11px' },
      },
    },
  };
}

export function PartnerChart(props: PartnerChartProps) {
  const { buckets, currency, from, granularity, labels, locale, theme, to, visibilityThreshold } = props;
  const [metric, setMetric] = useState<Metric>('volume');
  const [showTable, setShowTable] = useState(false);
  const volumeTab = useRef<HTMLButtonElement>(null);
  const transactionsTab = useRef<HTMLButtonElement>(null);
  const id = useId();
  const panelId = `${id}-panel`;
  const tableId = `${id}-table`;
  const volumeTabId = `${id}-volume-tab`;
  const transactionsTabId = `${id}-transactions-tab`;

  const options = useMemo(() => buildPartnerChartOptions(props, metric), [props, metric]);
  const series = useMemo(
    () => [
      {
        name: metric === 'volume' ? labels.volume : labels.transactions,
        data: buckets.map((bucket) => partnerChartValue(bucket, metric, 'total')),
      },
    ],
    [buckets, labels.transactions, labels.volume, metric],
  );

  const activeTitle = metric === 'volume' ? labels.volumeTitle : labels.transactionsTitle;
  const rangeStart = new Intl.DateTimeFormat(locale, LONG_DATE_OPTIONS).format(new Date(from));
  const rangeEnd = new Intl.DateTimeFormat(locale, LONG_DATE_OPTIONS).format(new Date(to));
  const range = `${rangeStart} – ${rangeEnd}`;
  const unit = metric === 'volume' ? currency : labels.metric;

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
    <section className={`partner-chart partner-chart--${theme}`} data-testid="partner-metric-chart">
      <div className="partner-chart__header">
        <div className="partner-chart__heading">
          <h2>{activeTitle}</h2>
          <p>
            {unit}
            {' · '}
            {range}
            {visibilityThreshold != null && (
              <>
                {' '}
                {'· '}
                {labels.visibilityThreshold}
                {':'}
                {' '}
                {new Intl.NumberFormat(locale).format(visibilityThreshold)}
              </>
            )}
          </p>
        </div>
        <div className="partner-chart__tabs" role="tablist" aria-label={labels.metric}>
          <button
            aria-controls={panelId}
            aria-selected={metric === 'volume'}
            className="partner-chart__tab"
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
            className="partner-chart__tab"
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
        className="partner-chart__panel"
        id={panelId}
        role="tabpanel"
      >
        {buckets.length === 0 ? (
          <p className="partner-chart__empty">{labels.noData}</p>
        ) : (
          <>
            <div className="partner-chart__plot">
              <Chart height={260} options={options} series={series} type="area" />
            </div>
            <div className="partner-chart__table-control">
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
              <div className="partner-chart__table-wrap" id={tableId}>
                <table className="partner-chart__table">
                  <caption>{activeTitle}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{labels.date}</th>
                      <th scope="col">{labels.buy}</th>
                      <th scope="col">{labels.sell}</th>
                      <th scope="col">{labels.swap}</th>
                      <th scope="col">{labels.total}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {buckets.map((bucket) => (
                      <tr key={`${bucket.from}-${bucket.to}`}>
                        <th scope="row">{formatPartnerChartDate(bucket, granularity, locale, true)}</th>
                        {(['buy', 'sell', 'swap', 'total'] as const).map((key) => (
                          <td key={key}>
                            {formatPartnerChartValue(
                              partnerChartValue(bucket, metric, key),
                              metric,
                              locale,
                              currency,
                              labels.unavailable,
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
