import type { WalletPortfolioHistory } from '@dfx.swiss/react';
import { type JSX, useContext } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { CHART_HEIGHT, CHART_WIDTH, PERIOD_LABELS, WALLET_PERIODS, type WalletPeriod } from './passkey-chart';
import { GlassDesignContext } from './passkey-glass/context';
import { useShownChoice } from './passkey-glass/shown-choice';
import { formatSyncedAt, historyPaths, historyValues } from './passkey-portfolio';
import { formatMoney, type WalletCurrency } from './passkey-price';

interface PasskeyPortfolioChartProps {
  // The wallet-api history for `currency` and `period`; undefined while it loads or after it failed.
  history?: WalletPortfolioHistory;
  failed?: boolean;
  currency: WalletCurrency;
  period: WalletPeriod;
  onPeriodChange: (period: WalletPeriod) => void;
}

export const SYNCING = 'Syncing…';

// The history of the total value of every wallet of the account, in the middle of the wallet card. Every
// part has a fixed height, so loading, syncing, failing and the drawn chart take the same space. While a
// wallet syncs, wallet-api names no value: the chart says so and never draws a zero. A stale answer keeps
// its values and says since when they are not current.
export default function PasskeyPortfolioChart({
  history,
  failed,
  currency,
  period,
  onPeriodChange,
}: PasskeyPortfolioChartProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const glass = useContext(GlassDesignContext);
  const [shownPeriod, choosePeriod] = useShownChoice(period, onPeriodChange);
  const t = (key: string, values?: Record<string, string>) => translate('screens/home', key, values);
  const periodLabel = (value: WalletPeriod) => (value === 'all' ? t('All') : PERIOD_LABELS[value]);
  const values = history ? historyValues(history) : [];
  const paths = history && historyPaths(history.points);
  const box = 'relative h-24 w-full';

  let header: JSX.Element | undefined;
  let body: JSX.Element;
  if (history && paths) {
    const first = values[0];
    const last = values[values.length - 1];
    const label = t('Total balance');
    // The glass card names the total above its chart: the line stays only where it says that a wallet syncs.
    header =
      glass && history.state !== 'syncing' ? undefined : (
        <>
          <span className="truncate text-white/80">{label}</span>
          <span className="whitespace-nowrap font-semibold">
            {history.state === 'syncing' ? t(SYNCING) : formatMoney(last, currency, locale)}
          </span>
        </>
      );
    body = (
      <svg
        role="img"
        aria-label={t('{{label}} over {{period}}: from {{start}} to {{end}}.', {
          label,
          period: periodLabel(period),
          start: formatMoney(first, currency, locale),
          end: formatMoney(last, currency, locale),
        })}
        data-testid="passkey-portfolio-chart"
        data-state={history.state}
        className={`${box} overflow-visible`}
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        preserveAspectRatio="none"
        focusable="false"
      >
        <defs>
          <linearGradient id="passkey-portfolio-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.28" />
            <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={paths.area} fill="url(#passkey-portfolio-fill)" />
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
  } else if (history?.state === 'syncing') {
    header = <span className="text-white/80">{t('Total balance')}</span>;
    body = (
      <p
        data-testid="passkey-portfolio-syncing"
        aria-busy="true"
        className={`${box} grid place-items-center rounded-md bg-white/10 text-sm text-white/80`}
      >
        {t(SYNCING)}
      </p>
    );
  } else if (history?.points.length === 0) {
    // An account without any wallet: wallet-api answers no points.
    header = <span className="text-white/80">{t('Total balance')}</span>;
    body = (
      <p data-testid="passkey-portfolio-empty" className={`${box} grid place-items-center text-sm text-white/80`}>
        {t('No history yet')}
      </p>
    );
  } else if (failed || history) {
    header = <span className="text-white/80">{t('Total balance')}</span>;
    body = (
      <p data-testid="passkey-portfolio-error" className={`${box} grid place-items-center text-sm text-white/80`}>
        {t('Chart not available')}
      </p>
    );
  } else {
    header = glass ? undefined : <span aria-hidden="true" className="h-3 w-24 animate-pulse rounded bg-white/20" />;
    body = (
      <div
        data-testid="passkey-portfolio-skeleton"
        aria-busy="true"
        className={`${box} animate-pulse rounded-md bg-white/10`}
      >
        <span className="sr-only">{t('Loading chart')}</span>
      </div>
    );
  }

  const notes: string[] = [];
  if (history?.state === 'stale' && history.syncedAt) {
    notes.push(t('Not current: last synchronized {{time}}.', { time: formatSyncedAt(history.syncedAt, locale) }));
  }
  if (history?.pricesStale) notes.push(t('Prices are not current.'));

  return (
    <div className="grid gap-3 pb-3">
      {header && (
        <div className="passkey-chart-caption flex h-6 items-center justify-between gap-3 text-sm leading-[1.43]">
          {header}
        </div>
      )}
      {body}
      {notes.length > 0 && (
        <p data-testid="passkey-portfolio-note" className="text-sm leading-[1.43] text-white/80">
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
