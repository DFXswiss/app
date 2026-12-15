import { useWalletApi } from '@dfx.swiss/react';
import type { JSX } from 'react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
  businessHistoryClient,
  businessRefusal,
  businessRow,
  dfxLinkState,
  fileName,
  HISTORY_PAGE_SIZE,
  saveFile,
  type BusinessEntry,
  type BusinessHistoryClient,
  type BusinessHistoryPage,
  type CoinTrackingScope,
  type DfxLinkState,
} from './passkey-business';
import PasskeyDfxLink from './passkey-dfx-link';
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

// `token`: the session whose first page this list is.
type Loaded = {
  status: 'loaded';
  token?: string;
  entries: BusinessEntry[];
  nextCursor?: string | null;
  link?: DfxLinkState;
};

// The link state of the DFX account, read beside the first page; a package without the call, a failed read or an
// answer without a known state shows the history without a notice.
function readLink(api: BusinessHistoryClient): Promise<DfxLinkState | undefined> {
  if (!api.getDfxLink) return Promise.resolve(undefined);
  return api.getDfxLink().then(dfxLinkState, () => undefined);
}

// A page whose entries are no list (an answer that is not wallet-api's history) is a failed load, never a broken screen.
function checkedPage(page: BusinessHistoryPage): BusinessHistoryPage {
  if (!Array.isArray(page?.entries)) throw new Error(HISTORY_LOAD_ERROR);
  return page;
}

type View = { status: 'loading' } | { status: 'unavailable' } | { status: 'error' } | Loaded;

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
}: {
  // `entry`: the merged history's entry of the row, so the desk can open a pending payment on its Bitcoin page.
  onOpen: (id: string, entry?: BusinessEntry) => void;
  fallback: JSX.Element;
  reload?: number;
  onShown?: (shown: ShownHistoryList) => void;
}): JSX.Element {
  const { translate, locale } = useSettingsContext();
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

  useEffect(() => {
    const current = ++generation.current;
    const api = clientRef.current;
    if (!api) return;
    const key = `${token}|${attempt}`;
    const reloading = loadedFor.current === key;
    loadedFor.current = key;
    setView((shown) => (reloading && shown.status === 'loaded' ? shown : { status: 'loading' }));
    Promise.all([api.getHistory({ limit: HISTORY_PAGE_SIZE }).then(checkedPage), readLink(api)])
      .then(([page, link]) => {
        if (current !== generation.current) return;
        // A next page asked for while this reload ran belongs to the list this answer replaces: drop it.
        generation.current += 1;
        setView({ status: 'loaded', token, entries: page.entries, nextCursor: page.nextCursor, link });
      })
      .catch((error: unknown) => {
        if (current !== generation.current) return;
        generation.current += 1;
        setView({ status: businessRefusal(error) === 'WalletFeatureDisabled' ? 'unavailable' : 'error' });
      });
  }, [token, available, attempt, reload]);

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
    }));
  }

  if (!available || view.status === 'unavailable') return fallback;

  if (view.status !== 'loaded') {
    return (
      <section className="mt-[32px] grid text-left text-dfxBlue-800" aria-label={t('History')}>
        <h2 className="text-[20px] font-bold leading-[1.3]">{t('History')}</h2>
        {view.status === 'loading' ? (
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
        )}
      </section>
    );
  }

  const cursor = view.nextCursor;
  return (
    <>
      <PasskeyDfxLink state={view.link} />
      <PasskeyWalletHistory
        history={{
          items: view.entries.map((entry) => businessRow(entry, t, locale)),
          hasMore: Boolean(cursor),
          loadMore: cursor ? () => loadMore(cursor) : undefined,
        }}
        onOpen={(id) =>
          onOpen(
            id,
            view.entries.find((entry) => entry.id === id),
          )
        }
      />
    </>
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
