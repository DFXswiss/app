import { useEffect, useMemo, useState } from 'react';
import { COPY, LOCALES } from './copy';
import {
  chfFactor,
  convertBuckets,
  convertValue,
  eurFactor,
  formatDate,
  formatMoney,
  formatNumber,
  hasDisplayData,
  usableRate,
} from './data';
import { PartnerChart } from './partner-chart';
import type {
  Currency,
  DashboardRequest,
  Granularity,
  Language,
  PartnerDashboardProps,
  PartnerSnapshot,
  Period,
  ReferenceRate,
  Theme,
} from './types';
import { BreakdownPanel, KpiTile, ReferralCard, SegmentedControl } from './ui';
import logoDark from '../static/assets/logo-dark.svg';
import logoWhite from './assets/logo-white.svg';
import './styles.css';

type SnapshotState =
  | { status: 'loading' }
  | { status: 'ready'; request: DashboardRequest; snapshot: PartnerSnapshot }
  | { status: 'error'; request: DashboardRequest };

type RateState =
  | { status: 'pending' }
  | { status: 'ready'; rate: ReferenceRate }
  | { status: 'error' };

const LOADING_SNAPSHOT_STATE: SnapshotState = { status: 'loading' };
const CURRENCIES: Currency[] = ['CHF', 'EUR', 'USD'];
const LANGUAGES: Language[] = ['en', 'de', 'fr', 'it'];
const PERIODS: Period[] = [30, 90, 365];
const GRANULARITIES: Granularity[] = ['day', 'week', 'month'];

export function PartnerDashboard({ load, getRate, initialLanguage = 'de' }: PartnerDashboardProps): JSX.Element {
  const [language, setLanguage] = useState<Language>(initialLanguage);
  const [theme, setTheme] = useState<Theme>('light');
  const [currency, setCurrency] = useState<Currency>('CHF');
  const [request, setRequest] = useState<DashboardRequest>({ period: 30, granularity: 'day' });
  const [snapshotState, setSnapshotState] = useState<SnapshotState>(LOADING_SNAPSHOT_STATE);
  const [rateState, setRateState] = useState<RateState>({ status: 'pending' });
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [rateAttempt, setRateAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setSnapshotState(LOADING_SNAPSHOT_STATE);
    void (async () => {
      try {
        const snapshot = await load(request, controller.signal);
        if (!controller.signal.aborted) setSnapshotState({ status: 'ready', request, snapshot });
      } catch {
        if (!controller.signal.aborted) setSnapshotState({ status: 'error', request });
      }
    })();
    return () => controller.abort();
  }, [load, loadAttempt, request]);

  useEffect(() => {
    const controller = new AbortController();
    setRateState({ status: 'pending' });
    void (async () => {
      try {
        const rate = await getRate(controller.signal);
        if (!usableRate(rate)) throw new Error('Invalid reference rate');
        if (!controller.signal.aborted) setRateState({ status: 'ready', rate });
      } catch {
        if (!controller.signal.aborted) setRateState({ status: 'error' });
      }
    })();
    return () => controller.abort();
  }, [getRate, rateAttempt]);

  const copy = COPY[language];
  const locale = LOCALES[language];
  const rate = rateState.status === 'ready' ? rateState.rate : null;
  const effectiveCurrency = rateState.status === 'ready' ? currency : 'CHF';
  const volumeFactor = chfFactor(effectiveCurrency, rate);
  const referralFactor = eurFactor(effectiveCurrency, rate);
  const snapshotMatchesRequest =
    snapshotState.status === 'loading' ||
    (snapshotState.request.period === request.period && snapshotState.request.granularity === request.granularity);
  const visibleSnapshotState: SnapshotState = snapshotMatchesRequest ? snapshotState : LOADING_SNAPSHOT_STATE;
  const convertedBuckets = useMemo(
    () =>
      visibleSnapshotState.status === 'ready'
        ? convertBuckets(visibleSnapshotState.snapshot.buckets, volumeFactor)
        : [],
    [visibleSnapshotState, volumeFactor],
  );
  const convertedReferral =
    visibleSnapshotState.status === 'ready'
      ? {
          volume: convertValue(visibleSnapshotState.snapshot.referral.volume, referralFactor),
          earned: convertValue(visibleSnapshotState.snapshot.referral.earned, referralFactor),
          paid: convertValue(visibleSnapshotState.snapshot.referral.paid, referralFactor),
          open: convertValue(visibleSnapshotState.snapshot.referral.open, referralFactor),
        }
      : null;
  const rateStatus =
    rateState.status === 'pending' ? (
      copy.ratePending
    ) : rateState.status === 'error' ? (
      copy.rateError
    ) : (
      <>
        {copy.approximate}
        {' ·'}
        {' '}
        {`${rateState.rate.source === 'demo' ? copy.demoRate : copy.ecbRate} ${copy.from} ${formatDate(rateState.rate.date, locale)}`}
      </>
    );

  const changePeriod = (period: Period) => setRequest((current) => ({ ...current, period }));
  const changeGranularity = (granularity: Granularity) => setRequest((current) => ({ ...current, granularity }));

  return (
    <section
      className={`partner-dashboard-root theme-${theme}`}
      data-testid="partner-dashboard-root"
      data-theme={theme}
      lang={language}
    >
      <div className={`partner-dashboard-shell${visibleSnapshotState.status === 'error' ? ' has-error' : ''}`}>
        <header className="partner-header" data-testid="partner-header">
          <div className="partner-brand-lockup">
            <img className="partner-logo" src={theme === 'light' ? logoDark : logoWhite} alt="DFX" />
            <div className="partner-title-wrap">
              <h1 data-testid="partner-title">{copy.title}</h1>
            </div>
          </div>
          <div className="partner-switchers" data-testid="partner-switchers">
            <SegmentedControl
              ariaLabel={copy.theme}
              value={theme}
              options={[
                { value: 'light', label: copy.themeLight, testId: 'theme-light' },
                { value: 'dark', label: copy.themeDark, testId: 'theme-dark' },
              ]}
              onChange={setTheme}
              testId="theme-switcher"
            />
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

        {visibleSnapshotState.status === 'error' ? (
          <div className="partner-state partner-error" data-testid="dashboard-error" role="alert">
            <p>{copy.dataError}</p>
            <button type="button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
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
                    value={effectiveCurrency}
                    options={CURRENCIES.map((value) => ({
                      value,
                      label: value,
                      testId: `currency-${value.toLowerCase()}`,
                    }))}
                    onChange={setCurrency}
                    disabled={(value) => value !== 'CHF' && rateState.status !== 'ready'}
                    className="partner-currency-switcher"
                    testId="currency-switcher"
                  />
                </div>
                <div className="partner-currency-status" data-testid="currency-status" data-state={rateState.status}>
                  {rateState.status === 'error' ? <span>{rateStatus}</span> : rateStatus}
                  {rateState.status === 'error' ? (
                    <button type="button" onClick={() => setRateAttempt((attempt) => attempt + 1)}>
                      {copy.retry}
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="partner-time-controls" data-testid="period-controls">
                <SegmentedControl
                  ariaLabel={copy.period}
                  value={request.period}
                  options={PERIODS.map((value) => ({ value, label: copy.periods[value], testId: `period-${value}` }))}
                  onChange={changePeriod}
                  className="partner-period-control"
                />
                <SegmentedControl
                  ariaLabel={copy.granularity}
                  value={request.granularity}
                  options={GRANULARITIES.map((value) => ({
                    value,
                    label: copy.granularities[value],
                    testId: `granularity-${value}`,
                  }))}
                  onChange={changeGranularity}
                  className="partner-granularity-control"
                />
              </div>
            </div>

            {visibleSnapshotState.status === 'loading' ? (
              <div className="partner-state partner-loading" data-testid="dashboard-loading" role="status">
                <span className="partner-spinner" aria-hidden="true" />
                {copy.loading}
              </div>
            ) : !hasDisplayData(visibleSnapshotState.snapshot) ? (
              <div className="partner-state partner-empty" data-testid="dashboard-empty">
                {copy.empty}
              </div>
            ) : (
              <>
                <div className="partner-kpi-grid" data-testid="kpi-grid">
                  <KpiTile
                    testId="kpi-volume"
                    label={copy.totalVolume}
                    wide
                    unavailable={visibleSnapshotState.snapshot.volume == null ? copy.unavailable : undefined}
                  >
                    {formatMoney(
                      convertValue(visibleSnapshotState.snapshot.volume, volumeFactor),
                      effectiveCurrency,
                      locale,
                      copy.withheld,
                      0,
                    )}
                  </KpiTile>
                  <KpiTile
                    testId="kpi-transactions"
                    label={copy.transactions}
                    unavailable={visibleSnapshotState.snapshot.transactions == null ? copy.unavailable : undefined}
                  >
                    {formatNumber(visibleSnapshotState.snapshot.transactions, locale, copy.withheld)}
                  </KpiTile>
                  <KpiTile
                    testId="kpi-active-users"
                    label={copy.activeUsers}
                    unavailable={visibleSnapshotState.snapshot.activeUsers == null ? copy.unavailable : undefined}
                  >
                    {formatNumber(visibleSnapshotState.snapshot.activeUsers, locale, copy.withheld)}
                  </KpiTile>
                </div>
                <div className="partner-kpi-secondary-grid" data-testid="kpi-secondary-grid">
                  <KpiTile
                    testId="kpi-avg"
                    label={copy.averageVolume}
                    secondary
                    unavailable={visibleSnapshotState.snapshot.averageVolume == null ? copy.unavailable : undefined}
                  >
                    {formatMoney(
                      convertValue(visibleSnapshotState.snapshot.averageVolume, volumeFactor),
                      effectiveCurrency,
                      locale,
                      copy.withheld,
                      2,
                    )}
                  </KpiTile>
                  <KpiTile
                    testId="kpi-new-users"
                    label={copy.newUsers}
                    secondary
                    unavailable={visibleSnapshotState.snapshot.newUsers == null ? copy.unavailable : undefined}
                  >
                    {formatNumber(visibleSnapshotState.snapshot.newUsers, locale, copy.withheld)}
                  </KpiTile>
                </div>
              </>
            )}
          </section>
        )}

        {visibleSnapshotState.status === 'ready' && hasDisplayData(visibleSnapshotState.snapshot) ? (
          <div className="partner-dashboard-content">
            <PartnerChart
              buckets={convertedBuckets}
              from={visibleSnapshotState.snapshot.from}
              to={visibleSnapshotState.snapshot.to}
              currency={effectiveCurrency}
              locale={locale}
              granularity={request.granularity}
              theme={theme}
              labels={copy.chart}
              visibilityThreshold={visibleSnapshotState.snapshot.visibilityThreshold}
            />

            <div className="partner-breakdown-grid">
              <BreakdownPanel
                testId="bars-assets"
                title={copy.assets}
                rows={visibleSnapshotState.snapshot.assets}
                factor={volumeFactor}
                currency={effectiveCurrency}
                locale={locale}
                copy={copy}
              />
              <BreakdownPanel
                testId="bars-fiat"
                title={copy.fiat}
                rows={visibleSnapshotState.snapshot.fiat}
                factor={volumeFactor}
                currency={effectiveCurrency}
                locale={locale}
                copy={copy}
              />
              <BreakdownPanel
                testId="bars-blockchains"
                title={copy.blockchains}
                rows={visibleSnapshotState.snapshot.blockchains}
                factor={volumeFactor}
                currency={effectiveCurrency}
                locale={locale}
                copy={copy}
              />
              <BreakdownPanel
                testId="bars-payment-methods"
                title={copy.paymentMethods}
                rows={visibleSnapshotState.snapshot.paymentMethods}
                factor={volumeFactor}
                currency={effectiveCurrency}
                locale={locale}
                copy={copy}
              />
            </div>

            <section className="partner-panel partner-referral" data-testid="referral-block">
              <h2>{copy.referral}</h2>
              <div className="partner-referral-grid">
                <ReferralCard
                  testId="referral-volume"
                  label={copy.referralVolume}
                  value={convertedReferral?.volume ?? null}
                  currency={effectiveCurrency}
                  locale={locale}
                  unavailable={copy.unavailable}
                  caption={convertedReferral?.volume == null ? copy.unavailable : undefined}
                  captionTestId="referral-volume-caption"
                />
                <ReferralCard
                  testId="referral-earned"
                  label={copy.referralEarned}
                  value={convertedReferral?.earned ?? null}
                  currency={effectiveCurrency}
                  locale={locale}
                  unavailable={copy.unavailable}
                  caption={convertedReferral?.earned == null ? copy.unavailable : undefined}
                  captionTestId="referral-earned-caption"
                />
                <ReferralCard
                  testId="referral-paid"
                  label={copy.referralPaid}
                  value={convertedReferral?.paid ?? null}
                  currency={effectiveCurrency}
                  locale={locale}
                  unavailable={copy.unavailable}
                  caption={copy.paidCaption}
                  captionTestId="referral-paid-caption"
                />
                <ReferralCard
                  testId="referral-open"
                  label={copy.referralOpen}
                  value={convertedReferral?.open ?? null}
                  currency={effectiveCurrency}
                  locale={locale}
                  unavailable={copy.unavailable}
                  caption={copy.openCaption}
                  captionTestId="referral-open-caption"
                />
              </div>
              {convertedReferral != null && Object.values(convertedReferral).some((value) => value == null) ? (
                <p className="partner-referral-note">{copy.withheldNote}</p>
              ) : null}
            </section>
          </div>
        ) : null}
      </div>
    </section>
  );
}
