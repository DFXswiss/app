import {
  useWalletApi,
  type WalletAssetPosition,
  type WalletAssetPrice,
  type WalletAssetPriceHistory,
  type WalletAssetRegistry,
} from '@dfx.swiss/react';
import { useContext, useEffect, useRef, useState, type JSX } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
  assetNames,
  assetReadFailure,
  formatChange,
  formatPercent,
  formatPointDate,
  formatPrice,
  priceIn,
  priceReason,
  type AssetApi,
  type AssetNames,
  type AssetReadFailure,
} from './passkey-asset-price';
import PasskeyAssetPriceChart from './passkey-asset-price-chart';
import { DEFAULT_PERIOD, PERIOD_LABELS, type WalletPeriod } from './passkey-chart';
import { PASSKEY_ERROR_SESSION } from './passkey-error-text';
import { PRICES_NOT_CURRENT } from './passkey-fiat-value';
import { GlassDesignContext } from './passkey-glass/context';
import { lockWallet } from './passkey-guard';
import { liveReadRefused, liveRetryDelay, useAssetVersion, useLiveInterrupted, usePushedVersion } from './passkey-live';
import { OFFLINE_HINT, useOnline } from './passkey-offline';
import { formatAssetBalance, formatSyncedAt, readRegistryCache } from './passkey-portfolio';
import { SYNCING } from './passkey-portfolio-chart';
import {
  fiatKey,
  isWalletCurrency,
  knownWalletCurrency,
  readWalletCurrency,
  type WalletCurrency,
} from './passkey-price';
import { getOpenPasskey } from './passkey-session';
import { PASSKEY_CARD_BACKGROUND } from './passkey-wallet-card';
import { createWalletClient, walletDataRoutes } from './wallet-client';

type Translate = (key: string, values?: Record<string, string>) => string;

// `outdated`: a later read of the same failed or has no answer yet, so the data is not from the last refresh.
type AssetRead<T> =
  | { status: 'loading' }
  | { status: 'failed'; failure: AssetReadFailure }
  | { status: 'ready'; data: T; outdated: boolean };

const LOADING = { status: 'loading' } as const;

export const TEST_COIN_HINT = 'Test coin, shown at the price of the real coin';
export const POSITION_UNAVAILABLE = 'Your position is not available at the moment.';
export const UPDATE_MISSING = 'The latest update has not arrived.';
export const LIVE_INTERRUPTED = 'Live updates are interrupted. New data may be missing.';
export const CHART_NOT_CURRENT = 'The chart is not current.';
export const BALANCE_NOT_CURRENT = 'The balance is not current.';

// How long a read in the background may take before the shown answer is marked: a slower one must not pass as current.
export const OUTDATED_AFTER_MS = 1_000;

// One read of wallet-api. `key` names what is asked for: with another key the answer before is gone and the read loads
// again, as after `retry`. `refresh` reads the same again in the background: the shown answer stays until the new one is
// in. A read that fails or takes longer than OUTDATED_AFTER_MS marks it as outdated, until a read succeeds; the failed
// one is repeated by itself until it is answered (liveRetryDelay), because its event does not come again. Without
// `read` (offline, or its input is not known yet) nothing is asked: it shows what it has, else it loads, and it reads once
// `read` is there.
function useAssetRead<T>(
  read: (() => Promise<T>) | undefined,
  key: string,
  refresh: number,
): AssetRead<T> & { retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const asked = `${key}#${attempt}`;
  const [answer, setAnswer] = useState<{ asked: string; read: AssetRead<T> }>();
  const readRef = useRef(read);
  readRef.current = read;
  const shownRef = useRef(answer);
  shownRef.current = answer;
  const ready = read !== undefined;

  useEffect(() => {
    let cancelled = false;
    let failures = 0;
    let slow: ReturnType<typeof setTimeout> | undefined;
    let again: ReturnType<typeof setTimeout> | undefined;
    // The shown answer of the same question, marked; undefined without one.
    const marked = (shown?: { asked: string; read: AssetRead<T> }) =>
      shown?.asked === asked && shown.read.status === 'ready'
        ? { asked, read: { ...shown.read, outdated: true } }
        : undefined;
    const ask = () => {
      const asking = readRef.current?.();
      if (!asking) return;
      slow = setTimeout(() => setAnswer((shown) => marked(shown) ?? shown), OUTDATED_AFTER_MS);
      asking
        .then((data) => {
          if (!cancelled) setAnswer({ asked, read: { status: 'ready', data, outdated: false } });
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          const failure = assetReadFailure(error);
          const kept = failure === 'error' && marked(shownRef.current) !== undefined;
          setAnswer((shown) => (kept && marked(shown)) || { asked, read: { status: 'failed', failure } });
          // The event that asked for this read comes only once: a shown answer stays marked, and the read is repeated
          // until wallet-api answers it, unless it refuses the read for good.
          if (!kept || liveReadRefused(error)) return;
          again = setTimeout(ask, liveRetryDelay(failures));
          failures += 1;
        })
        .finally(() => clearTimeout(slow));
    };
    ask();
    return () => {
      cancelled = true;
      clearTimeout(slow);
      clearTimeout(again);
    };
  }, [asked, ready, refresh]);

  const shown: AssetRead<T> = answer?.asked === asked ? answer.read : LOADING;
  return { ...shown, retry: () => setAttempt((n) => n + 1) };
}

export const COMPARING = 'Checking the prices against their source …';
export const COMPARE_FAILED = 'The prices could not be checked against their source.';
export const COMPARING_BALANCE = 'Checking the balance against its source …';
export const COMPARE_BALANCE_FAILED = 'The balance could not be checked against its source.';

// What the page has wallet-api compare with its source: the order, its progress and the two sentences of its line.
const COMPARED = {
  prices: {
    order: (token: string) => walletDataRoutes().reloadPrices(token),
    progress: (token: string) => walletDataRoutes().priceReload(token),
    running: COMPARING,
    failed: COMPARE_FAILED,
  },
  balances: {
    order: (token: string) => walletDataRoutes().reloadBalances(token),
    progress: (token: string) => walletDataRoutes().balanceReload(token),
    running: COMPARING_BALANCE,
    failed: COMPARE_BALANCE_FAILED,
  },
} as const;

// A comparison with the source that the page asked wallet-api for. `running`: asked for and not ended yet, with the time
// of the request (empty while only wallet-api knows it). `asking`: the request has no answer yet. `failed`: it could not
// be asked for.
type Comparison = { status: 'none' | 'asking' | 'failed' } | { status: 'running'; requestedAt: string };

const NO_COMPARISON: Comparison = { status: 'none' };
const ASKING: Comparison = { status: 'asking' };

// A reload compares for real (CONTRIBUTING.md, hard rule on events, point 4): opening the page, which a reload of the
// browser does as well, asks wallet-api for a fresh comparison of the prices and of the balances with their source (POST
// wallet/prices/reload and wallet/balances/reload). Every "Try again" asks for one of the prices, and that of the
// position, also beside "The balance is not current.", for one of the balances as well. A comparison that could not be
// asked for has a "Try again" in its own line, which asks for that one alone. The page says that each runs
// until wallet-api says that it ended. No timer asks: the live kinds `priceReload` and `balanceReload` of the account
// raise `refresh` with the request and with its end, and only then, and once when the request is answered, the page
// reads the progress; only a read of it that failed is repeated by itself until it is answered (liveRetryDelay).
// `ended` counts the ends the page has seen, for a part that must be read again after it: the read that came with the
// event may have started before the end. A wallet-api without the route (404), or with it switched
// off (403), compares nothing and the page shows what is stored, as before; an ended session is found by the reads.
// Whoever used up the budget of the account (429) follows the reload that is there. Offline nothing is asked.
function useComparison(
  what: keyof typeof COMPARED,
  token: string,
  online: boolean,
  refresh: number,
): { comparison: Comparison; compare: () => void; ended: number } {
  const [asked, setAsked] = useState(0);
  const [comparison, setComparison] = useState<Comparison>(NO_COMPARISON);
  const [ended, setEnded] = useState(0);
  const requestedAt = comparison.status === 'running' ? comparison.requestedAt : undefined;

  useEffect(() => {
    if (!online) return;
    let cancelled = false;
    const failed = (error: unknown): Comparison => {
      const { statusCode } = (error ?? {}) as { statusCode?: unknown };
      if (statusCode === 429) return { status: 'running', requestedAt: '' };
      return statusCode === 401 || statusCode === 403 || statusCode === 404 ? NO_COMPARISON : { status: 'failed' };
    };
    // At once, before wallet-api has answered: the user sees that the page compares.
    setComparison((shown) => (shown.status === 'running' ? shown : ASKING));
    COMPARED[what]
      .order(token)
      .then((progress): Comparison => ({ status: 'running', requestedAt: progress.requestedAt ?? '' }), failed)
      .then((next) => {
        if (!cancelled) setComparison(next);
      });
    return () => {
      cancelled = true;
    };
  }, [what, token, online, asked]);

  useEffect(() => {
    if (requestedAt === undefined || !online) return;
    let cancelled = false;
    let failures = 0;
    let again: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      COMPARED[what].progress(token).then(
        (progress) => {
          // A later request, of another device, ends later: its end is the one that counts.
          if (cancelled || progress.doneAt === null || (progress.requestedAt ?? '') < requestedAt) return;
          setComparison(NO_COMPARISON);
          setEnded((n) => n + 1);
        },
        (error: unknown) => {
          // The event of the end comes only once: a read that failed is repeated until wallet-api answers it, unless
          // it refuses the read for good.
          if (cancelled || liveReadRefused(error)) return;
          again = setTimeout(read, liveRetryDelay(failures));
          failures += 1;
        },
      );
    };
    read();
    return () => {
      cancelled = true;
      clearTimeout(again);
    };
  }, [what, token, online, refresh, requestedAt]);

  return { comparison, compare: () => setAsked((n) => n + 1), ended };
}

// The display currency where it is known without a request: this device's choice while walletDataCentral is off, else
// what wallet-api answered for the session before (a page of the wallet that was open, or the desk). Without a session
// nobody can be asked: CHF.
function currencyAtHand(token: string): WalletCurrency | undefined {
  if (!FeatureFlags.walletDataCentral) return readWalletCurrency();
  return knownWalletCurrency(token) ?? (getOpenPasskey() ? undefined : 'CHF');
}

// Moves focus to the page heading once it shows, so a screen reader starts on the new page.
function focusHeading(heading: HTMLHeadingElement | null): void {
  heading?.focus();
}

// The details page of one asset (/wallet/asset/:asset): its price, the chart with the change over the chosen period, and
// the customer's position over all networks. Passkey and password accounts get the same page: it needs only the session
// token. The reads stand for themselves, so a wallet-api that does not serve the position yet still shows price and chart.
//
// The reads start side by side when the page opens, also while `gate` still decides whether the page shows, and none
// waits for the answer of another. Price and names need no input beside the asset key. History and position are asked
// for in the display currency. Where nothing on this device knows it yet, which is a page opened by its link before any
// settings answer of the session (switch walletDataCentral), they are asked for in CHF beside the settings, as the desk
// starts with CHF: an account that keeps CHF, and one whose settings cannot be read, has its answers with no further
// request, and only an account with another currency is asked a second time, in that one. Until the currency is known
// the page shows that it loads and no figure of a currency the customer did not choose.
// Opened from the desk, the page takes the currency and the names the desk has just read and asks for neither.
export default function PasskeyAssetDetails({
  asset,
  token,
  onBack,
  gate = (page) => page,
}: {
  // wallet-api's asset key, opaque.
  asset: string;
  token: string;
  onBack: () => void;
  // Wraps the page in what decides whether it shows (PasskeyMainnetOnly).
  gate?: (page: JSX.Element) => JSX.Element;
}): JSX.Element {
  const glass = useContext(GlassDesignContext);
  const { translate, locale } = useSettingsContext();
  const t: Translate = (key, values) => translate('screens/home', key, values);
  const api: AssetApi = useWalletApi(token);
  // Offline the page asks nothing and keeps what it shows; a connection that is back reads everything again, as do a live
  // event of wallet-api and the focus (passkey-live.ts). The page takes no part in the load every 60 s that stands in for
  // a stream that is down: it says that live updates are interrupted, and `ready` of the next stream reads everything.
  const online = useOnline();
  const refresh = usePushedVersion();
  const interrupted = useLiveInterrupted();
  // News of this asset alone reads only what shows it: a new price also changes the value of the position. All these
  // versions only rise, so each sum changes with either of its two.
  const priceRefresh = refresh + useAssetVersion(asset, 'price');
  const historyRefresh = refresh + useAssetVersion(asset, 'history');
  const [currency, setCurrency] = useState(() => currencyAtHand(token));
  const [period, setPeriod] = useState<WalletPeriod>(DEFAULT_PERIOD);
  const [registry, setRegistry] = useState<WalletAssetRegistry | undefined>(readRegistryCache);
  const openedAt = useRef(refresh);
  const apiRef = useRef(api);
  apiRef.current = api;
  const prices = useComparison('prices', token, online, refresh);
  const balances = useComparison('balances', token, online, refresh);
  // "Try again" asks the source, not only the store of wallet-api, and reads the part again. The position stands on the
  // balances and on the prices.
  const again = (retry: () => void) => () => {
    prices.compare();
    retry();
  };
  const positionAgain = (retry: () => void) => () => {
    balances.compare();
    again(retry)();
  };

  // The currency the values are asked for in: the display currency, and CHF while the settings of the session have not
  // named it yet (see above), so that no read waits for them.
  const asked: WalletCurrency = currency ?? 'CHF';
  const price = useAssetRead(online ? () => api.getAssetPrice(asset) : undefined, asset, priceRefresh);
  const history = useAssetRead(
    online ? () => api.getAssetPriceHistory(asset, fiatKey(asked), period) : undefined,
    `${asset}:${asked}:${period}`,
    historyRefresh,
  );
  // The period of the position changes only its price change, which the chart already names: one period is enough. It is
  // read again once the comparison of the balances ended; whether the balance is current then, this answer alone says.
  const position = useAssetRead(
    online ? () => api.getAssetPosition(asset, fiatKey(asked), DEFAULT_PERIOD) : undefined,
    `${token}:${asset}:${asked}`,
    priceRefresh + balances.ended,
  );

  // The currency kept on wallet-api. The page opens with the one the session knows and asks only where there is none; a
  // later refresh asks again, because another device may have changed it. Without an answer the shown one stays, else CHF,
  // as on the desk.
  useEffect(() => {
    const session = getOpenPasskey();
    if (!online || !FeatureFlags.walletDataCentral || !session) return;
    if (refresh === openedAt.current && knownWalletCurrency(token)) return;
    let cancelled = false;
    const answered = (value?: string): void => {
      if (!cancelled) setCurrency((shown) => (isWalletCurrency(value) ? value : (shown ?? 'CHF')));
    };
    createWalletClient()
      .walletSettings(session)
      .then(
        (settings) => answered(settings.currency),
        () => answered(),
      );
    return () => {
      cancelled = true;
    };
  }, [token, online, refresh]);

  // Only names, asked for where the desk has not read them or its list does not have this asset, as a new one: without
  // them the page shows the key. An asset wallet-api does not list either is asked for once.
  const named = registry?.assets.some((item) => item.asset === asset) ?? false;
  useEffect(() => {
    if (!online || named) return;
    let cancelled = false;
    apiRef.current
      .getAssets()
      .then((value) => {
        if (!cancelled) setRegistry(value);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [token, asset, online, named]);

  const names = assetNames(asset, registry);
  // One refused read is enough: without its session the page shows nothing of the account any more.
  const sessionEnded = [price, history, position].some(
    (read) => read.status === 'failed' && read.failure === 'session',
  );
  // wallet-api does not serve the route yet, or has no balance of the asset at the moment: said, never a zero.
  const positionUnavailable =
    position.status === 'failed' || (position.status === 'ready' && position.data.state === 'unavailable');
  const button =
    'min-h-[44px] rounded-lg px-4 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';
  const name = (
    <h1
      ref={focusHeading}
      tabIndex={-1}
      className={`${glass ? 'min-w-0 text-[20px] leading-[1.3]' : 'mt-2 text-2xl'} break-words font-bold focus:outline-none`}
    >
      {names.name}
    </h1>
  );

  return gate(
    <main className={`mx-auto w-full max-w-[560px] pb-10 text-left text-dfxBlue-800${glass ? ' passkey-tx-main' : ''}`}>
      <div className="flex items-center gap-2 pt-2">
        {glass ? (
          <button
            type="button"
            data-glass="back"
            aria-label={t('Back')}
            className="grid h-11 w-11 place-items-center focus-visible:outline focus-visible:outline-2"
            onClick={onBack}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="h-[18px] w-[18px]"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </button>
        ) : (
          <button type="button" className={`${button} -ml-2 flex items-center gap-1`} onClick={onBack}>
            <span aria-hidden="true">←</span>
            {t('Back')}
          </button>
        )}
        {glass && name}
      </div>
      {!glass && name}
      {!online && (
        <p role="status" className="mt-2 text-sm leading-[1.43] text-dfxGray-800">
          {t(OFFLINE_HINT)}
        </p>
      )}
      {online && interrupted && !sessionEnded && (
        <p
          role="status"
          data-testid="passkey-asset-interrupted"
          className="mt-2 text-sm leading-[1.43] text-dfxGray-800"
        >
          {t(LIVE_INTERRUPTED)}
        </p>
      )}
      {online && !sessionEnded && (
        <>
          <ComparisonLine what="prices" comparison={prices.comparison} onRetry={prices.compare} t={t} />
          <ComparisonLine what="balances" comparison={balances.comparison} onRetry={balances.compare} t={t} />
        </>
      )}
      {sessionEnded ? (
        <div className="py-5 text-dfxRed-150">
          <p role="alert">{t(PASSKEY_ERROR_SESSION)}</p>
          {/* Closes the ended session: the login of the wallet follows on this address. */}
          <button type="button" className={`${button} -ml-4 underline`} onClick={() => lockWallet()}>
            {t('Log in')}
          </button>
        </div>
      ) : price.status === 'failed' && price.failure === 'unknown-asset' ? (
        <p role="alert" className="py-5 text-dfxRed-150">
          {t('The wallet does not know this asset.')}
        </p>
      ) : (
        <>
          <header
            className="mt-4 overflow-hidden rounded-[20px] p-[20px] text-white shadow-[0_3px_20px_-10px_rgba(0,0,0,0.25),0_12px_32px_rgba(7,36,64,0.14)]"
            style={{ background: `${PASSKEY_CARD_BACKGROUND.backgroundImage} center / cover` }}
          >
            <p className="text-sm leading-[1.43] text-white/80">{t('Price')}</p>
            {price.status === 'failed' ? (
              <>
                {/* A route wallet-api does not serve is no error, here as for the position below. */}
                <p
                  role={price.failure === 'error' ? 'alert' : 'status'}
                  className="mt-1 text-lg font-semibold text-white/80"
                >
                  {t(price.failure === 'error' ? 'Could not load the price.' : 'The price is not available yet.')}
                </p>
                {price.failure === 'error' && (
                  <button
                    type="button"
                    className="min-h-[44px] font-semibold underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                    onClick={again(price.retry)}
                  >
                    {t('Try again')}
                  </button>
                )}
              </>
            ) : price.status === 'ready' && currency ? (
              <>
                <CurrentPrice price={price.data} currency={currency} locale={locale} t={t} />
                {price.outdated && <Outdated what={PRICES_NOT_CURRENT} onRetry={again(price.retry)} onCard t={t} />}
              </>
            ) : (
              <p data-testid="passkey-asset-price-skeleton" aria-busy="true" className="mt-1 h-10">
                <span aria-hidden="true" className="block h-8 w-48 max-w-full animate-pulse rounded bg-white/20" />
                <span className="sr-only">{t('Loading price')}</span>
              </p>
            )}
            {history.status === 'ready' && currency && (
              <>
                <PeriodChange history={history.data} currency={currency} period={period} locale={locale} t={t} />
                {/* Above the chart: it holds for the change as well. */}
                {history.outdated && <Outdated what={CHART_NOT_CURRENT} onRetry={again(history.retry)} onCard t={t} />}
              </>
            )}
            {/* The line of the change keeps its place while another period loads. */}
            {history.status === 'loading' && <div aria-hidden="true" className="mt-4 h-5" />}
            <div className="mt-[20px]">
              <PasskeyAssetPriceChart
                chart={history.status === 'ready' && currency ? { history: history.data, currency } : undefined}
                failed={history.status === 'failed'}
                onRetry={history.status === 'failed' && history.failure === 'error' ? again(history.retry) : undefined}
                period={period}
                onPeriodChange={setPeriod}
              />
            </div>
          </header>
          <section className="mt-6" aria-label={t('Your position')} data-testid="passkey-asset-position">
            <h2 className="mb-2 text-[20px] font-bold leading-[1.3]">{t('Your position')}</h2>
            {position.status === 'failed' && position.failure === 'error' ? (
              <div className="text-dfxRed-150">
                <p role="alert">{t('Could not load your position.')}</p>
                <button type="button" className={`${button} -ml-4 underline`} onClick={positionAgain(position.retry)}>
                  {t('Try again')}
                </button>
              </div>
            ) : positionUnavailable ? (
              <p role="status" className="text-dfxGray-800">
                {t(POSITION_UNAVAILABLE)}
              </p>
            ) : position.status === 'ready' && currency ? (
              <>
                {position.outdated && (
                  <Outdated what={BALANCE_NOT_CURRENT} onRetry={positionAgain(position.retry)} t={t} />
                )}
                <Position position={position.data} names={names} currency={currency} locale={locale} t={t} />
              </>
            ) : (
              <div
                data-testid="passkey-asset-position-skeleton"
                aria-busy="true"
                className="h-24 animate-pulse rounded-[16px] bg-dfxGray-300"
              >
                <span className="sr-only">{t('Loading your position')}</span>
              </div>
            )}
          </section>
        </>
      )}
    </main>,
  );
}

// Says that a comparison with the source runs or that it could not be asked for; nothing without one. One that could not
// be asked for has its own "Try again": while every read is fine no other control of the page asks for it again, and the
// sentence would stay for the whole visit.
function ComparisonLine({
  what,
  comparison,
  onRetry,
  t,
}: {
  what: keyof typeof COMPARED;
  comparison: Comparison;
  onRetry: () => void;
  t: Translate;
}): JSX.Element | null {
  if (comparison.status === 'none') return null;
  const failed = comparison.status === 'failed';
  const testId = what === 'prices' ? 'passkey-asset-comparison' : 'passkey-asset-balance-comparison';
  return (
    <div className="mt-2 text-sm leading-[1.43] text-dfxGray-800">
      <p role="status" data-testid={testId} aria-busy={!failed}>
        {t(failed ? COMPARED[what].failed : COMPARED[what].running)}
      </p>
      {failed && (
        <button
          type="button"
          data-testid={`${testId}-retry`}
          className="min-h-[44px] font-semibold underline focus-visible:outline focus-visible:outline-2"
          onClick={onRetry}
        >
          {t('Try again')}
        </button>
      )}
    </div>
  );
}

// The mark of an answer that is not from the last refresh, with the way to ask again (which shows that it loads).
function Outdated({
  what,
  onRetry,
  onCard = false,
  t,
}: {
  what: string;
  onRetry: () => void;
  // On the dark card of the price.
  onCard?: boolean;
  t: Translate;
}): JSX.Element {
  return (
    <div data-testid="passkey-asset-outdated" className="mt-2 text-sm leading-[1.43]">
      <p role="status" className={`font-semibold ${onCard ? 'text-white' : 'text-dfxGray-800'}`}>
        {t(what)} {t(UPDATE_MISSING)}
      </p>
      <button
        type="button"
        className={`min-h-[44px] font-semibold underline focus-visible:outline focus-visible:outline-2${onCard ? ' focus-visible:outline-white' : ''}`}
        onClick={onRetry}
      >
        {t('Try again')}
      </button>
    </div>
  );
}

function CurrentPrice({
  price,
  currency,
  locale,
  t,
}: {
  price: WalletAssetPrice;
  currency: WalletCurrency;
  locale: string;
  t: Translate;
}): JSX.Element {
  const value = priceIn(price, currency);
  const time = price.sourceTime ? formatSyncedAt(price.sourceTime, locale) : undefined;
  const notes: string[] = [];
  if (value === null) notes.push(t(priceReason(price), { currency }));
  if (price.contractPrice) {
    const { price: amount, asset } = price.contractPrice;
    notes.push(t('The contract of the asset states {{price}} {{asset}}.', { price: amount, asset }));
  }
  if (value !== null) {
    // Where the price comes from, and from when it is: a price that is not current says so.
    if (price.source) notes.push(t(price.source === 'contract' ? 'Price of the asset contract' : 'Market price'));
    if (time) notes.push(t(price.state === 'stale' ? 'Not current: price of {{time}}' : 'Price of {{time}}', { time }));
    else if (price.state === 'stale') notes.push(t(PRICES_NOT_CURRENT));
    if (price.simulated) notes.push(t('Simulated price'));
  }
  return (
    <>
      <p
        data-testid="passkey-asset-price"
        data-state={price.state}
        className={
          value === null
            ? 'mt-1 text-lg font-semibold text-white/80'
            : 'mt-1 break-words text-4xl font-bold leading-[1.1]'
        }
      >
        {value === null ? t('Price not known') : formatPrice(value, currency, locale)}
      </p>
      <ul data-testid="passkey-asset-price-notes" className="mt-2 text-sm leading-[1.43] text-white/80">
        {notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
        {price.testValue && value !== null && <li data-testid="passkey-test-value">{t(TEST_COIN_HINT)}</li>}
      </ul>
    </>
  );
}

// The change of the price over the period, as wallet-api computed it. Without a point the chart says why there is none.
function PeriodChange({
  history,
  currency,
  period,
  locale,
  t,
}: {
  history: WalletAssetPriceHistory;
  currency: WalletCurrency;
  period: WalletPeriod;
  locale: string;
  t: Translate;
}): JSX.Element | null {
  if (history.points.length === 0) return null;
  const { change } = history;
  return (
    <div data-testid="passkey-asset-change" className="mt-4 text-sm leading-[1.43] text-white/80">
      <p>
        {t('Price change')} {period === 'all' ? t('All') : PERIOD_LABELS[period]}:{' '}
        <span className="font-semibold text-white">
          {change ? formatChange(change, currency, locale) : t('not known')}
        </span>
      </p>
      {change && !change.wholePeriod && (
        <p>{t('The price history starts on {{date}}.', { date: formatPointDate(change.from, locale) })}</p>
      )}
    </div>
  );
}

function Position({
  position,
  names,
  currency,
  locale,
  t,
}: {
  position: WalletAssetPosition;
  names: AssetNames;
  currency: WalletCurrency;
  locale: string;
  t: Translate;
}): JSX.Element {
  const glass = useContext(GlassDesignContext);
  const amountText = (amount: string | null, decimals: number) =>
    amount === null ? t(SYNCING) : formatAssetBalance(amount, { symbol: names.symbol, decimals });
  // Without an amount the value is not known either, and the amount says why. A value below one unit of the currency
  // shows its significant digits, as a price does: two decimals would show a small one as zero.
  const valueText = (value: number | null, amount: string | null) =>
    value === null ? t(amount === null ? SYNCING : 'Value not known') : formatPrice(value, currency, locale);
  const facts = [
    { label: t('Balance'), value: amountText(position.amount, position.decimals) },
    { label: t('Value'), value: valueText(position.value, position.amount) },
  ];
  const notes: string[] = [];
  if (position.state === 'stale') {
    notes.push(
      position.syncedAt
        ? t('Not current: last synchronized {{time}}.', { time: formatSyncedAt(position.syncedAt, locale) })
        : t(BALANCE_NOT_CURRENT),
    );
  }
  // For every value that shows, also that of one network while the total is not known.
  if (position.value !== null || position.networks.some((part) => part.value !== null)) {
    if (position.price.state === 'stale') notes.push(t(PRICES_NOT_CURRENT));
    if (position.simulated) notes.push(t('Valued at a simulated price.'));
  }

  return (
    <>
      <dl className={glass ? 'passkey-row-card passkey-values' : 'overflow-hidden rounded-[16px] bg-dfxGray-300'}>
        {facts.map((fact) => (
          <div
            key={fact.label}
            className={
              glass ? undefined : 'flex min-h-[52px] items-center justify-between gap-3 border-b border-white px-4 py-3'
            }
          >
            <dt className={glass ? undefined : 'text-dfxGray-800'}>{fact.label}</dt>
            <dd className="break-all text-right font-semibold">{fact.value}</dd>
          </div>
        ))}
      </dl>
      {(notes.length > 0 || position.testValue) && (
        <p data-testid="passkey-asset-position-note" className="mt-2 text-sm leading-[1.43] text-dfxGray-800">
          {[...notes, ...(position.testValue ? [t(TEST_COIN_HINT)] : [])].join(' ')}
        </p>
      )}
      {position.networks.length > 0 && (
        <>
          <h3 id="passkey-asset-networks" className="mb-2 mt-6 font-bold">
            {t('Share per network')}
          </h3>
          <ul aria-labelledby="passkey-asset-networks" className="overflow-hidden rounded-[16px] bg-dfxGray-300">
            {position.networks.map((part) => (
              <li
                key={part.network}
                data-testid="passkey-asset-network"
                data-network={part.network}
                className="border-b border-white px-4 py-3"
              >
                <div className="flex justify-between gap-3">
                  <span className="font-semibold">{names.network(part.network)}</span>
                  {part.share !== null && (
                    <span className="whitespace-nowrap font-semibold">{formatPercent(part.share, locale)}</span>
                  )}
                </div>
                <div className="flex justify-between gap-3">
                  <span className="min-w-0 break-all text-dfxGray-800">{amountText(part.amount, part.decimals)}</span>
                  {part.amount !== null && (
                    <span className="whitespace-nowrap text-dfxGray-800">{valueText(part.value, part.amount)}</span>
                  )}
                </div>
                {part.state === 'stale' && <p className="text-sm text-dfxGray-800">{t('Not current')}</p>}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
