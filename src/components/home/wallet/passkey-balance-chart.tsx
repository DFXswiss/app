import { useSettingsContext } from '../../../contexts/settings.context';
import {
  CHART_HEIGHT,
  CHART_WIDTH,
  PERIOD_LABELS,
  WALLET_PERIODS,
  chartChange,
  chartPaths,
  type WalletChart,
  type WalletPeriod,
} from './passkey-chart';
import { formatMoney, type WalletCurrency } from './passkey-price';

interface PasskeyBalanceChartProps {
  // The wallet-api answer for `currency` and `period`; undefined while it loads or after it failed.
  chart?: WalletChart;
  failed?: boolean;
  currency: WalletCurrency;
  period: WalletPeriod;
  onPeriodChange: (period: WalletPeriod) => void;
}

export function formatChange(change: number, locale: string): string {
  const percent = new Intl.NumberFormat(locale, {
    style: 'percent',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(change);
  return change > 0 ? `+${percent}` : percent;
}

function changeColor(change: number | undefined): string {
  if (change === undefined || change === 0) return 'text-white/80';
  return change > 0 ? 'text-[#8BE5B0]' : 'text-[#FFB3BF]';
}

// A light sparkline on the balance card. Every part has a fixed height, so loading, failing and the
// drawn chart take the same space and the card does not shift.
export default function PasskeyBalanceChart({
  chart,
  failed,
  currency,
  period,
  onPeriodChange,
}: PasskeyBalanceChartProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string, values?: Record<string, string>) => translate('screens/home', key, values);
  const periodLabel = (value: WalletPeriod) => (value === 'all' ? t('All') : PERIOD_LABELS[value]);
  const paths = chart && chartPaths(chart.values);
  const box = 'relative h-16 w-full';

  let header: JSX.Element;
  let body: JSX.Element;
  if (chart && paths) {
    const first = chart.values[0];
    const last = chart.values[chart.values.length - 1];
    const change = chartChange(chart.values);
    const label = t(chart.kind === 'price' ? 'Bitcoin price' : 'Balance');
    const changeText = change === undefined ? t('Change not available') : formatChange(change, locale);
    const summary = t('{{label}} over {{period}}: from {{start}} to {{end}}, {{change}}.', {
      label,
      period: periodLabel(period),
      start: formatMoney(first, currency, locale),
      end: formatMoney(last, currency, locale),
      change: changeText,
    });
    header = (
      <>
        <span className="truncate text-white/80">{label}</span>
        <span className="whitespace-nowrap">
          <span className="font-semibold">{formatMoney(last, currency, locale)}</span>{' '}
          <span data-testid="passkey-chart-change" className={changeColor(change)}>
            {change === undefined ? '–' : changeText}
          </span>
        </span>
      </>
    );
    body = (
      <svg
        role="img"
        aria-label={summary}
        data-testid="passkey-chart"
        data-kind={chart.kind}
        className={box}
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        preserveAspectRatio="none"
        focusable="false"
      >
        <defs>
          <linearGradient id="passkey-chart-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.28" />
            <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={paths.area} fill="url(#passkey-chart-fill)" />
        <path
          d={paths.line}
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    );
  } else if (failed || chart) {
    header = <span className="text-white/80">{t('Balance')}</span>;
    body = (
      <p data-testid="passkey-chart-error" className={`${box} grid place-items-center text-sm text-white/80`}>
        {t('Chart not available')}
      </p>
    );
  } else {
    header = <span aria-hidden="true" className="h-3 w-24 animate-pulse rounded bg-white/20" />;
    body = (
      <div
        data-testid="passkey-chart-skeleton"
        aria-busy="true"
        className={`${box} animate-pulse rounded-md bg-white/10`}
      >
        <span className="sr-only">{t('Loading chart')}</span>
      </div>
    );
  }

  return (
    <div className="pb-3">
      <div className="mb-1 flex h-6 items-center justify-between gap-2 text-sm">{header}</div>
      {body}
      <div role="group" aria-label={t('Period')} className="mt-2 flex justify-between gap-1">
        {WALLET_PERIODS.map((value) => (
          <button
            key={value}
            aria-pressed={value === period}
            className={`min-h-[44px] min-w-[44px] rounded-md px-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 ${
              value === period ? 'bg-white text-dfxBlue-800' : 'text-white/90'
            }`}
            onClick={() => onPeriodChange(value)}
          >
            {periodLabel(value)}
          </button>
        ))}
      </div>
    </div>
  );
}
