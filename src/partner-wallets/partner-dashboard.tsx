import type { ClientPayment } from '@dfx.swiss/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import logo from '../static/assets/logo-dark.svg';
import { aggregatePayments } from './aggregate';
import { dashboardCopy, LOCALES } from './copy';
import { formatMoney, formatNumber, hasDisplayData } from './data';
import { PartnerChart } from './partner-chart';
import type { Currency, Granularity, Language, PartnerDashboardProps, PartnerSnapshot, Period } from './types';
import { BreakdownPanel, KpiTile, SegmentedControl } from './ui';
import './styles.css';

type PaymentState =
  | { status: 'loading'; period: Period }
  | { status: 'ready'; period: Period; payments: ClientPayment[] }
  | { status: 'error'; period: Period };

const CURRENCIES: Currency[] = ['CHF', 'EUR', 'USD'];
const LANGUAGES: Language[] = ['en', 'de', 'fr', 'it'];
const PERIODS: Period[] = [30, 90, 365];
const GRANULARITIES: Granularity[] = ['day', 'week', 'month'];

export function PartnerDashboard({
  loadPayments,
  now,
  initialLanguage = 'de',
  onSignOut,
}: PartnerDashboardProps): JSX.Element {
  const [language, setLanguage] = useState<Language>(initialLanguage);
  const [currency, setCurrency] = useState<Currency>('CHF');
  const [period, setPeriod] = useState<Period>(30);
  const [granularity, setGranularity] = useState<Granularity>('day');
  const [paymentState, setPaymentState] = useState<PaymentState>({ status: 'loading', period: 30 });
  const [loadAttempt, setLoadAttempt] = useState(0);
  const cache = useRef(new Map<Period, ClientPayment[]>());

  useEffect(() => {
    const cached = cache.current.get(period);
    if (cached) {
      setPaymentState({ status: 'ready', period, payments: cached });
      return;
    }

    const controller = new AbortController();
    setPaymentState({ status: 'loading', period });
    void loadPayments(period, controller.signal)
      .then((payments) => {
        if (controller.signal.aborted) return;
        cache.current.set(period, payments);
        setPaymentState({ status: 'ready', period, payments });
      })
      .catch(() => {
        if (!controller.signal.aborted) setPaymentState({ status: 'error', period });
      });
    return () => controller.abort();
  }, [loadAttempt, loadPayments, period]);

  const copy = useMemo(() => dashboardCopy(language), [language]);
  const locale = LOCALES[language];
  const visibleState = paymentState.period === period ? paymentState : { status: 'loading' as const, period };
  const snapshot = useMemo(
    () =>
      visibleState.status === 'ready'
        ? aggregatePayments(visibleState.payments, { period, granularity, currency, now: now() })
        : undefined,
    [currency, granularity, now, period, visibleState],
  );
  const readySnapshot = snapshot as PartnerSnapshot;

  const retry = () => {
    cache.current.delete(period);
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
              onChange={setLanguage}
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
                  {formatMoney(readySnapshot.volume, currency, locale, 2)}
                </KpiTile>
                <KpiTile testId="kpi-transactions" label={copy.transactions}>
                  {formatNumber(readySnapshot.transactions, locale)}
                </KpiTile>
                <KpiTile testId="kpi-active-users" label={copy.activeUsers} caption={copy.activeUsersCaption}>
                  {formatNumber(readySnapshot.activeUsers, locale)}
                </KpiTile>
                <KpiTile testId="kpi-avg" label={copy.averageVolume}>
                  {formatMoney(readySnapshot.averageVolume, currency, locale, 2)}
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
              currency={currency}
              locale={locale}
              granularity={granularity}
              labels={copy.chart}
            />
            <div className="partner-breakdown-grid">
              <BreakdownPanel
                testId="bars-assets"
                title={copy.assets}
                rows={snapshot.assets}
                currency={currency}
                locale={locale}
                copy={copy}
              />
              <BreakdownPanel
                testId="bars-fiat"
                title={copy.fiat}
                rows={snapshot.fiat}
                currency={currency}
                locale={locale}
                copy={copy}
                comparable={false}
              />
              <BreakdownPanel
                testId="bars-blockchains"
                title={copy.blockchains}
                rows={snapshot.blockchains}
                currency={currency}
                locale={locale}
                copy={copy}
              />
              <BreakdownPanel
                testId="bars-payment-methods"
                title={copy.paymentMethods}
                rows={snapshot.paymentMethods}
                currency={currency}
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
