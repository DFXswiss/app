import type { PaymentSummary } from '@dfx.swiss/react';
import { type JSX, useEffect, useRef, useState } from 'react';
import logo from '../static/assets/logo-dark.svg';
import { LOCALES, useDashboardCopy } from './copy';
import { formatMoney, formatNumber, hasDisplayData, hasValidMoneyValues } from './data';
import type { Currency, Granularity, Language, Period, WalletPartnerDashboardProps } from './types';
import { WalletPartnerChart } from './wallet-partner-chart';
import { BreakdownPanel, KpiTile, SegmentedControl } from './ui';
import './styles.css';

type SummaryState =
  | { status: 'loading'; key: string }
  | { status: 'ready'; key: string; summary: PaymentSummary }
  | { status: 'error'; key: string };

const CURRENCIES: Currency[] = ['CHF', 'EUR', 'USD'];
const LANGUAGES: Language[] = ['en', 'de', 'fr', 'it'];
const PERIODS: Period[] = [30, 90, 365];
const GRANULARITIES: Granularity[] = ['day', 'week', 'month'];

export function WalletPartnerDashboard({
  loadPaymentSummary,
  language,
  onLanguageChange,
  onSignOut,
}: WalletPartnerDashboardProps): JSX.Element {
  const [currency, setCurrency] = useState<Currency>('CHF');
  const [period, setPeriod] = useState<Period>(30);
  const [granularity, setGranularity] = useState<Granularity>('day');
  const [summaryState, setSummaryState] = useState<SummaryState>({ status: 'loading', key: '30:CHF:day' });
  const [loadAttempt, setLoadAttempt] = useState(0);
  const cache = useRef(new Map<string, PaymentSummary>());
  const selectionKey = `${period}:${currency}:${granularity}`;

  useEffect(() => {
    const cached = cache.current.get(selectionKey);
    if (cached) {
      setSummaryState({ status: 'ready', key: selectionKey, summary: cached });
      return;
    }

    const controller = new AbortController();
    setSummaryState({ status: 'loading', key: selectionKey });
    void loadPaymentSummary(period, currency, granularity, controller.signal)
      .then((summary) => {
        if (controller.signal.aborted) return;
        // a money value in another form is no figure to show: neither cached nor rendered, the retry asks again
        if (!hasValidMoneyValues(summary)) {
          setSummaryState({ status: 'error', key: selectionKey });
          return;
        }
        cache.current.set(selectionKey, summary);
        setSummaryState({ status: 'ready', key: selectionKey, summary });
      })
      .catch(() => {
        if (!controller.signal.aborted) setSummaryState({ status: 'error', key: selectionKey });
      });
    return () => controller.abort();
  }, [currency, granularity, loadAttempt, loadPaymentSummary, period, selectionKey]);

  const copy = useDashboardCopy(language);
  const locale = LOCALES[language];
  const visibleState =
    summaryState.key === selectionKey ? summaryState : { status: 'loading' as const, key: selectionKey };
  const snapshot = visibleState.status === 'ready' ? visibleState.summary : undefined;
  const readySnapshot = snapshot as PaymentSummary;

  const retry = () => {
    cache.current.delete(selectionKey);
    setLoadAttempt((attempt) => attempt + 1);
  };

  return (
    <section
      className="wallet-partner-dashboard-root"
      data-testid="wallet-partner-dashboard-root"
      data-dfx-theme="light"
      lang={language}
    >
      <div className={`wallet-partner-dashboard-shell${visibleState.status === 'error' ? ' has-error' : ''}`}>
        <header className="wallet-partner-header" data-testid="wallet-partner-header">
          <div className="wallet-partner-brand-lockup">
            <img className="wallet-partner-logo" src={logo} alt="DFX" />
            <div className="wallet-partner-title-wrap">
              <h1 data-testid="wallet-partner-title">{copy.title}</h1>
            </div>
          </div>
          <div className="wallet-partner-switchers" data-testid="wallet-partner-switchers">
            {onSignOut ? (
              <button className="wallet-partner-sign-out" type="button" onClick={onSignOut}>
                {copy.signOut}
              </button>
            ) : null}
            <SegmentedControl
              ariaLabel={copy.language}
              value={language}
              options={LANGUAGES.map((value) => ({ value, label: value.toUpperCase(), testId: `lang-${value}` }))}
              onChange={onLanguageChange}
              className="wallet-partner-language-switcher"
              testId="language-switcher"
            />
          </div>
        </header>

        {visibleState.status === 'error' ? (
          <div className="wallet-partner-state wallet-partner-error" data-testid="dashboard-error" role="alert">
            <p>{copy.dataError}</p>
            <button type="button" onClick={retry}>
              {copy.retry}
            </button>
          </div>
        ) : (
          <section className="wallet-partner-kpi-period" data-testid="kpi-period-section">
            <div className="wallet-partner-filter-row">
              <div className="wallet-partner-currency-group">
                <div className="wallet-partner-currency-wrap">
                  <span className="wallet-partner-filter-label">{copy.currency}</span>
                  <SegmentedControl
                    ariaLabel={copy.currency}
                    value={currency}
                    options={CURRENCIES.map((value) => ({
                      value,
                      label: value,
                      testId: `currency-${value.toLowerCase()}`,
                    }))}
                    onChange={setCurrency}
                    className="wallet-partner-currency-switcher"
                    testId="currency-switcher"
                  />
                </div>
                <div className="wallet-partner-currency-status" data-testid="currency-status">
                  {copy.amountsNote}
                </div>
              </div>
              <div className="wallet-partner-time-controls" data-testid="period-controls">
                <SegmentedControl
                  ariaLabel={copy.period}
                  value={period}
                  options={PERIODS.map((value) => ({ value, label: copy.periods[value], testId: `period-${value}` }))}
                  onChange={setPeriod}
                  className="wallet-partner-period-control"
                />
                <SegmentedControl
                  ariaLabel={copy.granularity}
                  value={granularity}
                  options={GRANULARITIES.map((value) => ({
                    value,
                    label: copy.granularities[value],
                    testId: `granularity-${value}`,
                  }))}
                  onChange={setGranularity}
                  className="wallet-partner-granularity-control"
                />
              </div>
            </div>

            {snapshot && snapshot.incompleteAmounts > 0 ? (
              <p className="wallet-partner-incomplete-notice" data-testid="incomplete-amounts-notice" role="note">
                {copy.incompleteAmounts(snapshot.incompleteAmounts)}
              </p>
            ) : null}

            {visibleState.status === 'loading' ? (
              <div
                className="wallet-partner-state wallet-partner-loading"
                data-testid="dashboard-loading"
                role="status"
              >
                <span className="wallet-partner-spinner" aria-hidden="true" />
                {copy.loading}
              </div>
            ) : snapshot && !hasDisplayData(snapshot) ? (
              <div className="wallet-partner-state wallet-partner-empty" data-testid="dashboard-empty">
                {copy.empty}
              </div>
            ) : (
              <div className="wallet-partner-kpi-grid" data-testid="kpi-grid">
                <KpiTile testId="kpi-volume" label={copy.totalVolume}>
                  {formatMoney(readySnapshot.volume, readySnapshot.currency, locale)}
                </KpiTile>
                <KpiTile testId="kpi-transactions" label={copy.transactions}>
                  {formatNumber(readySnapshot.transactions, locale)}
                </KpiTile>
                <KpiTile testId="kpi-avg" label={copy.averageVolume}>
                  {formatMoney(readySnapshot.averageVolume, readySnapshot.currency, locale)}
                </KpiTile>
              </div>
            )}
          </section>
        )}

        {snapshot && hasDisplayData(snapshot) ? (
          <div className="wallet-partner-dashboard-content">
            <WalletPartnerChart
              buckets={snapshot.buckets}
              from={snapshot.from}
              to={snapshot.to}
              currency={snapshot.currency}
              locale={locale}
              granularity={snapshot.granularity}
              labels={copy.chart}
            />
            <div className="wallet-partner-breakdown-grid">
              <BreakdownPanel
                testId="bars-assets"
                title={copy.assets}
                rows={snapshot.assets}
                currency={snapshot.currency}
                locale={locale}
                copy={copy}
              />
              <BreakdownPanel
                testId="bars-fiat"
                title={copy.fiat}
                rows={snapshot.fiats}
                currency={snapshot.currency}
                locale={locale}
                copy={copy}
                comparable={false}
              />
              <BreakdownPanel
                testId="bars-blockchains"
                title={copy.blockchains}
                rows={snapshot.blockchains}
                currency={snapshot.currency}
                locale={locale}
                copy={copy}
              />
              <BreakdownPanel
                testId="bars-payment-methods"
                title={copy.paymentMethods}
                rows={snapshot.paymentMethods}
                currency={snapshot.currency}
                locale={locale}
                copy={copy}
              />
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
