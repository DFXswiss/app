import type { PaymentSummary } from '@dfx.swiss/react';
import { type JSX, useEffect, useMemo, useRef, useState } from 'react';
import logo from '../static/assets/logo-dark.svg';
import { dashboardCopy, LOCALES } from './copy';
import { formatMoney, formatNumber, hasDisplayData } from './data';
import { PartnerChart } from './partner-chart';
import type { Currency, Granularity, Language, PartnerDashboardProps, Period } from './types';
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

export function PartnerDashboard({
  loadPaymentSummary,
  language,
  onLanguageChange,
  onSignOut,
}: PartnerDashboardProps): JSX.Element {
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
        cache.current.set(selectionKey, summary);
        setSummaryState({ status: 'ready', key: selectionKey, summary });
      })
      .catch(() => {
        if (!controller.signal.aborted) setSummaryState({ status: 'error', key: selectionKey });
      });
    return () => controller.abort();
  }, [currency, granularity, loadAttempt, loadPaymentSummary, period, selectionKey]);

  const copy = useMemo(() => dashboardCopy(language), [language]);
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
    <section className="partner-dashboard-root" data-testid="partner-dashboard-root" lang={language}>
      <div className={`partner-dashboard-shell${visibleState.status === 'error' ? ' has-error' : ''}`}>
        <header className="partner-header" data-testid="partner-header">
          <div className="partner-brand-lockup">
            <img className="partner-logo" src={logo} alt="DFX" />
            <div className="partner-title-wrap">
              <h1 data-testid="partner-title">{copy.title}</h1>
            </div>
          </div>
          <div className="partner-switchers" data-testid="partner-switchers">
            {onSignOut ? (
              <button className="partner-sign-out" type="button" onClick={onSignOut}>
                {copy.signOut}
              </button>
            ) : null}
            <SegmentedControl
              ariaLabel={copy.language}
              value={language}
              options={LANGUAGES.map((value) => ({ value, label: value.toUpperCase(), testId: `lang-${value}` }))}
              onChange={onLanguageChange}
              className="partner-language-switcher"
              testId="language-switcher"
            />
          </div>
        </header>

        {visibleState.status === 'error' ? (
          <div className="partner-state partner-error" data-testid="dashboard-error" role="alert">
            <p>{copy.dataError}</p>
            <button type="button" onClick={retry}>
              {copy.retry}
            </button>
          </div>
        ) : (
          <section className="partner-kpi-period" data-testid="kpi-period-section">
            <div className="partner-filter-row">
              <div className="partner-currency-group">
                <div className="partner-currency-wrap">
                  <span className="partner-filter-label">{copy.currency}</span>
                  <SegmentedControl
                    ariaLabel={copy.currency}
                    value={currency}
                    options={CURRENCIES.map((value) => ({
                      value,
                      label: value,
                      testId: `currency-${value.toLowerCase()}`,
                    }))}
                    onChange={setCurrency}
                    className="partner-currency-switcher"
                    testId="currency-switcher"
                  />
                </div>
                <div className="partner-currency-status" data-testid="currency-status">
                  {copy.amountsNote}
                </div>
              </div>
              <div className="partner-time-controls" data-testid="period-controls">
                <SegmentedControl
                  ariaLabel={copy.period}
                  value={period}
                  options={PERIODS.map((value) => ({ value, label: copy.periods[value], testId: `period-${value}` }))}
                  onChange={setPeriod}
                  className="partner-period-control"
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
                  className="partner-granularity-control"
                />
              </div>
            </div>

            {snapshot && snapshot.incompleteAmounts > 0 ? (
              <p className="partner-incomplete-notice" data-testid="incomplete-amounts-notice" role="note">
                {copy.incompleteAmounts(snapshot.incompleteAmounts)}
              </p>
            ) : null}

            {visibleState.status === 'loading' ? (
              <div className="partner-state partner-loading" data-testid="dashboard-loading" role="status">
                <span className="partner-spinner" aria-hidden="true" />
                {copy.loading}
              </div>
            ) : snapshot && !hasDisplayData(snapshot) ? (
              <div className="partner-state partner-empty" data-testid="dashboard-empty">
                {copy.empty}
              </div>
            ) : (
              <div className="partner-kpi-grid" data-testid="kpi-grid">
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
          <div className="partner-dashboard-content">
            <PartnerChart
              buckets={snapshot.buckets}
              from={snapshot.from}
              to={snapshot.to}
              currency={snapshot.currency}
              locale={locale}
              granularity={snapshot.granularity}
              labels={copy.chart}
            />
            <div className="partner-breakdown-grid">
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
