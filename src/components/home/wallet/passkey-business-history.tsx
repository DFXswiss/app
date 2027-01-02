import type { WalletBitcoinOutgoing } from '@dfx.swiss/core';
import { useWalletApi } from '@dfx.swiss/react';
import type { JSX } from 'react';
import { useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
  businessHistoryClient,
  businessRefusal,
  businessRow,
  fileName,
  HISTORY_PAGE_SIZE,
  saveFile,
  type BusinessEntry,
  type BusinessHistoryClient,
  type BusinessHistoryPage,
  type CoinTrackingScope,
} from './passkey-business';
import { GlassDesignContext } from './passkey-glass/context';
import PasskeyHistoryFold, { type HistoryFold } from './passkey-history-fold';
import { useLiveVersion } from './passkey-live';
import { historyWithPayments } from './passkey-outgoing';
import { displayBusinessRows, type ShownHistoryList } from './passkey-offline';
import { getOpenPasskey, subscribeOpenPasskey } from './passkey-session';
import PasskeyWalletHistory from './passkey-wallet-history';

export const HISTORY_LOAD_ERROR = 'Could not load transactions.';
export const EXPORT_ERROR = 'The export could not be downloaded. Try again.';
export const EXPORT_SCOPE_HINT =
  'If your DFX account is already connected to CoinTracking, use the export without the DFX account, so nothing is counted twice.';

// The history client of the open wallet session (useWalletApi). None while the switch walletBusinessHistory is off or
// the package does not offer the calls; the wallet then keeps its Bitcoin history and transaction page. The handbook
// and the visual specs answer wallet-api's routes themselves (page.route), so no answer of the page replaces them.
export function useBusinessClient(): { client?: BusinessHistoryClient; token?: string } {
  const open = useSyncExternalStore(subscribeOpenPasskey, getOpenPasskey, getOpenPasskey);
  const walletApi = useWalletApi(open?.token);
  if (!FeatureFlags.walletBusinessHistory) return { token: open?.token };
  return { client: businessHistoryClient(walletApi), token: open?.token };
}

// `token`: the session whose first page this list is. `more`: the list holds pages added with «Show more».
type Loaded = {
  status: 'loaded';
  token?: string;
  entries: BusinessEntry[];
  nextCursor?: string | null;
  more?: boolean;
};

// A background load of the first page (a live event) keeps the pages the list added with «Show more»: the new first page
// replaces the entries up to the last one it also holds, and the shown entries after it follow with the shown cursor.
// A first page that shares no entry with the shown list may leave a gap before the added pages; then it replaces them.
export function keepLoadedPages(shown: Loaded, page: BusinessHistoryPage): Loaded {
  const first: Loaded = { status: 'loaded', token: shown.token, entries: page.entries, nextCursor: page.nextCursor };
  const ids = new Set(page.entries.map((entry) => entry.id));
  let last = -1;
  shown.entries.forEach((entry, index) => {
    if (ids.has(entry.id)) last = index;
  });
  if (last < 0) return first;
  const tail = shown.entries.slice(last + 1).filter((entry) => !ids.has(entry.id));
  if (tail.length === 0) return first;
  return { ...first, entries: [...page.entries, ...tail], nextCursor: shown.nextCursor, more: true };
}

// A page whose entries are no list (an answer that is not wallet-api's history) is a failed load, never a broken screen.
function checkedPage(page: BusinessHistoryPage): BusinessHistoryPage {
  if (!Array.isArray(page?.entries)) throw new Error(HISTORY_LOAD_ERROR);
  return page;
}

type View = { status: 'loading' } | { status: 'unavailable' } | { status: 'error' } | Loaded;

// wallet-api's payments that it still sends or could not send (shownOutgoing of the account answer) and the page id each
// opens: the list shows each as a row (historyWithPayments).
export interface HistoryPayments {
  rows: WalletBitcoinOutgoing[];
  pageId: (row: WalletBitcoinOutgoing) => string | undefined;
  // Every outbox row of the account answer (the unresolved payment and `outgoing`): the faster versions of a payment
  // among them name its chain transactions too (historyWithPayments).
  versions?: WalletBitcoinOutgoing[];
}

// The merged history of buys, sells, swaps, bank deposits, payouts and chain transactions (wallet-api).
// Every entry opens its detail page; the list keeps the order and the pages wallet-api answers. Without
// the merged history (switch off here or in wallet-api, or no client yet) it shows `fallback`. A new `reload` (the
// desk's «Reload data» and its reload after a send) loads the first page again and keeps the shown list until the answer
// is in. `onShown` tells the desk which list shows (switch walletOfflineView keeps exactly that list): the fallback, the
// merged rows as the list shows them, or none while the load failed; nothing while the first page loads.
export default function PasskeyBusinessHistory({
  onOpen,
  fallback,
  reload = 0,
  onShown,
  payments,
  hidden,
  fold,
}: {
  // `entry`: the merged history's entry of the row, so the desk can open a pending payment on its Bitcoin page; none for
  // the row of a payment the merged history does not hold.
  onOpen: (id: string, entry?: BusinessEntry) => void;
  fallback: JSX.Element;
  reload?: number;
  onShown?: (shown: ShownHistoryList) => void;
  payments?: HistoryPayments;
  // Loads and reports its list as always, but shows nothing (the welcome view of an empty wallet has no history).
  hidden?: boolean;
  // Glass design: whether the one line of the history is unfolded, the same for every state of the list.
  fold?: HistoryFold;
}): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const glass = useContext(GlassDesignContext);
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/home', key, values);
  const { client, token } = useBusinessClient();
  const clientRef = useRef(client);
  clientRef.current = client;
  const available = client !== undefined;
  const [view, setView] = useState<View>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // Raised on every new load, so a late page of an earlier session or attempt never lands in this list.
  const generation = useRef(0);
  // The session and attempt of the last load: a load for the same ones is a reload, which keeps a shown list.
  const loadedFor = useRef<string | undefined>(undefined);

  // A live event of wallet-api (passkey-live.ts) loads the first page again in the background: the shown list stays
  // until the answer is in, a failed load keeps it, and the pages added with «Show more» stay (keepLoadedPages).
  const live = useLiveVersion();
  const liveSeen = useRef(live);
  // The first pages asked for, and the newest of them whose answer was taken. An answer shows unless a newer one already
  // does: with events that follow each other faster than a load answers, nothing new would show until they stop.
  const starts = useRef(0);
  const taken = useRef(0);

  useEffect(() => {
    generation.current += 1;
    const started = ++starts.current;
    const background = liveSeen.current !== live;
    liveSeen.current = live;
    const key = `${token}|${attempt}`;
    const reloading = loadedFor.current === key;
    loadedFor.current = key;
    // Another session, a new attempt or a reload: no answer of a load before it counts any more.
    if (!background || !reloading) taken.current = started;
    const api = clientRef.current;
    if (!api) return;
    setView((shown) => (reloading && shown.status === 'loaded' ? shown : { status: 'loading' }));
    api
      .getHistory({ limit: HISTORY_PAGE_SIZE })
      .then(checkedPage)
      .then((page) => {
        if (started < taken.current) return;
        taken.current = started;
        // A next page asked for while this reload ran belongs to the list this answer replaces: drop it.
        generation.current += 1;
        setView((shown) =>
          background && shown.status === 'loaded' && shown.more && shown.token === token
            ? keepLoadedPages(shown, page)
            : { status: 'loaded', token, entries: page.entries, nextCursor: page.nextCursor },
        );
      })
      .catch((error: unknown) => {
        // Only the newest load reports a failure.
        if (started !== starts.current) return;
        generation.current += 1;
        const status = businessRefusal(error) === 'WalletFeatureDisabled' ? 'unavailable' : 'error';
        // Switched off is an answer too: no older one brings the list back.
        if (status === 'unavailable') taken.current = started;
        setView((shown) => (background && status === 'error' && shown.status === 'loaded' ? shown : { status }));
      });
  }, [token, available, attempt, reload, live]);

  // A loaded list names the session of its answer, so a list of the session before never counts for the next one.
  useEffect(() => {
    if (!onShown) return;
    if (!available || view.status === 'unavailable') onShown({ token, list: 'bitcoin' });
    else if (view.status === 'error') onShown({ token, list: 'none' });
    else if (view.status === 'loaded') {
      onShown({
        token: view.token,
        list: 'merged',
        rows: displayBusinessRows(view.entries.map((entry) => businessRow(entry, t, locale))),
        truncated: Boolean(view.nextCursor),
      });
    }
  }, [available, view, token, locale]);

  async function loadMore(cursor: string): Promise<void> {
    const current = generation.current;
    const api = clientRef.current as BusinessHistoryClient;
    const page = checkedPage(await api.getHistory({ limit: HISTORY_PAGE_SIZE, cursor }));
    if (current !== generation.current) return;
    // Only a loaded list offers more pages. Every load start and every answer of a first page raises the generation, so
    // a page that comes back here belongs to the list shown now.
    setView((shown) => ({
      ...(shown as Loaded),
      entries: [...(shown as Loaded).entries, ...page.entries],
      nextCursor: page.nextCursor,
      more: true,
    }));
  }

  if (hidden) return <></>;
  if (!available || view.status === 'unavailable') return fallback;

  if (view.status !== 'loaded') {
    const state =
      view.status === 'loading' ? (
        <p role="status" className="py-5 text-dfxGray-800">
          {t('Loading transactions…')}
        </p>
      ) : (
        <div className="py-5 text-dfxRedBlue-400">
          <p role="alert">{t(HISTORY_LOAD_ERROR)}</p>
          <button type="button" className="min-h-[44px] underline" onClick={() => setAttempt((n) => n + 1)}>
            {t('Try again')}
          </button>
        </div>
      );
    // wallet-api's payments stay on the home page while the merged history loads or could not load: each is a row of
    // its own above the state, and a tap opens its Bitcoin page (no entry of the merged history names it yet).
    if (payments && payments.rows.length > 0) {
      return (
        <PasskeyWalletHistory
          history={{
            items: historyWithPayments([], [], payments.rows, payments.pageId, t, payments.versions),
            hasMore: false,
          }}
          onOpen={(id) => onOpen(id)}
          fold={fold}
        >
          {state}
        </PasskeyWalletHistory>
      );
    }
    if (glass && fold) {
      return (
        <PasskeyHistoryFold {...fold}>
          <div className="passkey-history-card">{state}</div>
        </PasskeyHistoryFold>
      );
    }
    return (
      <section className="mt-[32px] grid text-left text-dfxBlue-800" aria-label={t('History')}>
        <h2 className="text-[20px] font-bold leading-[1.3]">{t('History')}</h2>
        {state}
      </section>
    );
  }

  const cursor = view.nextCursor;
  const rows = view.entries.map((entry) => businessRow(entry, t, locale));
  return (
    <PasskeyWalletHistory
      history={{
        items: payments
          ? historyWithPayments(
              rows,
              view.entries.map((entry) => ({
                id: entry.id,
                txids: (entry.chainTxIds ?? []).map((chain) => chain.txId),
              })),
              payments.rows,
              payments.pageId,
              t,
              payments.versions,
            )
          : rows,
        hasMore: Boolean(cursor),
        loadMore: cursor ? () => loadMore(cursor) : undefined,
      }}
      fold={fold}
      onOpen={(id) =>
        onOpen(
          id,
          view.entries.find((entry) => entry.id === id),
        )
      }
    />
  );
}

// The two CoinTracking exports of the merged history (wallet-api) with the hint between them and a failed download.
// The wallet settings show it while the home page shows the merged history; one export runs at a time.
export function PasskeyCoinTrackingExport({ client }: { client: BusinessHistoryClient }): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const [exporting, setExporting] = useState<CoinTrackingScope>();
  const [exportError, setExportError] = useState(false);

  async function exportCoinTracking(scope: CoinTrackingScope): Promise<void> {
    setExporting(scope);
    setExportError(false);
    try {
      const file = await client.getCoinTrackingExport({ scope });
      saveFile(file, fileName(file, `dfx-wallet-cointracking-${scope}.csv`));
    } catch {
      setExportError(true);
    } finally {
      setExporting(undefined);
    }
  }

  const button =
    'flex min-h-[48px] w-full items-center justify-center rounded-[12px] border border-dfxGray-500 px-3 text-[15px] font-semibold focus-visible:outline focus-visible:outline-2';
  return (
    <div className="grid gap-2">
      <button
        type="button"
        className={button}
        disabled={exporting !== undefined}
        onClick={() => void exportCoinTracking('all')}
      >
        {t(exporting === 'all' ? 'Preparing the export…' : 'Export for CoinTracking (CSV)')}
      </button>
      <button
        type="button"
        className={button}
        disabled={exporting !== undefined}
        onClick={() => void exportCoinTracking('withoutDfxExport')}
      >
        {t(exporting === 'withoutDfxExport' ? 'Preparing the export…' : 'Export without the DFX account (CSV)')}
      </button>
      <p className="text-sm text-dfxGray-800">{t(EXPORT_SCOPE_HINT)}</p>
      {exportError && (
        <p role="alert" className="text-sm text-dfxRedBlue-400">
          {t(EXPORT_ERROR)}
        </p>
      )}
    </div>
  );
}
