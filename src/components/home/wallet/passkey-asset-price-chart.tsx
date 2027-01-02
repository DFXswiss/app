import type { WalletAssetPriceHistory } from '@dfx.swiss/react';
import type { JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { formatPrice } from './passkey-asset-price';
import { CHART_HEIGHT, CHART_WIDTH, PERIOD_LABELS, WALLET_PERIODS, type WalletPeriod } from './passkey-chart';
import { useShownChoice } from './passkey-glass/shown-choice';
import { historyPaths } from './passkey-portfolio';
import type { WalletCurrency } from './passkey-price';

interface PasskeyAssetPriceChartProps {
  // The wallet-api answer for `currency` and `period`; undefined while it loads or after it failed.
  chart?: { history: WalletAssetPriceHistory; currency: WalletCurrency };
  failed?: boolean;
  // Offered where trying again may help.
  onRetry?: () => void;
  period: WalletPeriod;
  onPeriodChange: (period: WalletPeriod) => void;
}

// The price history of one asset on the dark card of its page, drawn like the history of the total (historyPaths). The
// chart has a fixed height, so loading, failing and the drawn chart take the same space. Without a stored point it says
// so and draws nothing.
export default function PasskeyAssetPriceChart({
  chart,
  failed,
  onRetry,
  period,
  onPeriodChange,
}: PasskeyAssetPriceChartProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const [shownPeriod, choosePeriod] = useShownChoice(period, onPeriodChange);
  const t = (key: string, values?: Record<string, string>) => translate('screens/home', key, values);
  const periodLabel = (value: WalletPeriod) => (value === 'all' ? t('All') : PERIOD_LABELS[value]);
  const points = chart?.history.points ?? [];
  const paths = historyPaths(points.map(({ time, price }) => ({ time, value: price })));
  const box = 'relative h-24 w-full';

  let body: JSX.Element;
  if (chart && paths) {
    const price = (value: number) => formatPrice(value, chart.currency, locale);
    body = (
      <svg
        role="img"
        aria-label={t('{{label}} over {{period}}: from {{start}} to {{end}}.', {
          label: t('Price'),
          period: periodLabel(period),
          start: price(points[0].price),
          end: price(points[points.length - 1].price),
        })}
        data-testid="passkey-asset-chart"
        data-state={chart.history.state}
        className={`${box} overflow-visible`}
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        preserveAspectRatio="none"
        focusable="false"
      >
        <defs>
          <linearGradient id="passkey-asset-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.28" />
            <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={paths.area} fill="url(#passkey-asset-fill)" />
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
  } else if (chart) {
    body = (
      <p data-testid="passkey-asset-chart-empty" className={`${box} grid place-items-center text-sm text-white/80`}>
        {t(chart.history.reason === 'no_source' ? 'No price history' : 'No history yet')}
      </p>
    );
  } else if (failed) {
    body = (
      <div
        data-testid="passkey-asset-chart-error"
        className={`${box} grid place-content-center justify-items-center text-sm text-white/80`}
      >
        <p>{t('Chart not available')}</p>
        {onRetry && (
          <button
            type="button"
            className="min-h-[44px] px-4 font-semibold text-white underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            onClick={onRetry}
          >
            {t('Try again')}
          </button>
        )}
      </div>
    );
  } else {
    body = (
      <div
        data-testid="passkey-asset-chart-skeleton"
        aria-busy="true"
        className={`${box} animate-pulse rounded-md bg-white/10`}
      >
        <span className="sr-only">{t('Loading chart')}</span>
      </div>
    );
  }

  const notes: string[] = [];
  if (paths && chart?.history.state === 'stale') notes.push(t('The chart is not current.'));
  if (paths && chart?.history.simulated) notes.push(t('The chart shows simulated prices.'));

  return (
    <div className="grid gap-3">
      {body}
      {notes.length > 0 && (
        <p data-testid="passkey-asset-chart-note" className="text-sm leading-[1.43] text-white/80">
          {notes.join(' ')}
        </p>
      )}
      <div
        role="group"
        aria-label={t('Period')}
        className="grid auto-cols-fr grid-flow-col rounded-[16px] bg-white/10 p-1"
      >
        {WALLET_PERIODS.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={value === shownPeriod}
            className={`min-h-11 min-w-0 rounded-[12px] px-2 text-sm font-semibold leading-[1.43] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${
              value === shownPeriod ? 'bg-white text-dfxBlue-800' : 'text-white/80'
            }`}
            onClick={() => choosePeriod(value)}
          >
            {periodLabel(value)}
          </button>
        ))}
      </div>
    </div>
  );
}
