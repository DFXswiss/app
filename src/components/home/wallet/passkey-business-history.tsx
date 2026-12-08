import { useWalletApi } from '@dfx.swiss/react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
  businessHistoryClient,
  businessRefusal,
  businessRow,
  dfxLinkNotice,
  fileName,
  HISTORY_PAGE_SIZE,
  saveFile,
  type BusinessEntry,
  type BusinessHistoryClient,
  type CoinTrackingScope,
  type DfxLinkState,
} from './passkey-business';
import { getOpenPasskey, subscribeOpenPasskey } from './passkey-session';
import PasskeyWalletHistory from './passkey-wallet-history';

declare global {
  interface Window {
    // Handbook and visual specs only (never in a production build): answers in place of wallet-api.
    __dfxHandbookBusinessHistory?: BusinessHistoryClient;
  }
}

export const HISTORY_LOAD_ERROR = 'Could not load transactions.';
export const EXPORT_ERROR = 'The export could not be downloaded. Try again.';
export const EXPORT_SCOPE_HINT =
  'If your DFX account is already connected to CoinTracking, use the export without the DFX account, so nothing is counted twice.';
export const COINTRACKING_PATH = '/tx';

// The history client of the open wallet session: useWalletApi, or the handbook's answers outside production.
// None while the switch walletBusinessHistory is off or the package does not offer the calls yet; the wallet
// then keeps its Bitcoin history and transaction page.
export function useBusinessClient(): { client?: BusinessHistoryClient; token?: string } {
  const open = useSyncExternalStore(subscribeOpenPasskey, getOpenPasskey, getOpenPasskey);
  const walletApi = useWalletApi(open?.token);
  if (!FeatureFlags.walletBusinessHistory) return { token: open?.token };
  const handbook = process.env.NODE_ENV === 'production' ? undefined : window.__dfxHandbookBusinessHistory;
  return { client: handbook ?? businessHistoryClient(walletApi), token: open?.token };
}

type Loaded = { status: 'loaded'; entries: BusinessEntry[]; nextCursor?: string | null; link?: DfxLinkState };

// The link state of the DFX account, read beside the first page; a package without the call or a failed read shows the
// history without a notice.
function readLink(api: BusinessHistoryClient): Promise<DfxLinkState | undefined> {
  if (!api.getDfxLink) return Promise.resolve(undefined);
  return api.getDfxLink().then(
    (link) => link.state,
    () => undefined,
  );
}
type View = { status: 'loading' } | { status: 'unavailable' } | { status: 'error' } | Loaded;

// The merged history of buys, sells, swaps, bank deposits, payouts and chain transactions (wallet-api).
// Every entry opens its detail page; the list keeps the order and the pages wallet-api answers. Without
// the merged history (switch off here or in wallet-api, or no client yet) it shows `fallback`. A new `reload` (the
// desk's «Reload data» and its reload after a send) loads the first page again and keeps the shown list until the answer
// is in.
export default function PasskeyBusinessHistory({
  onOpen,
  fallback,
  reload = 0,
}: {
  onOpen: (id: string) => void;
  fallback: JSX.Element;
  reload?: number;
}): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/home', key, values);
  const { client, token } = useBusinessClient();
  const clientRef = useRef(client);
  clientRef.current = client;
  const available = client !== undefined;
  const [view, setView] = useState<View>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [exporting, setExporting] = useState<CoinTrackingScope>();
  const [exportError, setExportError] = useState(false);
  // Raised on every new load, so a late page of an earlier session or attempt never lands in this list.
  const generation = useRef(0);
  // The session and attempt of the last load: a load for the same ones is a reload, which keeps a shown list.
  const loadedFor = useRef<string>();

  useEffect(() => {
    const current = ++generation.current;
    const api = clientRef.current;
    if (!api) return;
    const key = `${token}|${attempt}`;
    const reloading = loadedFor.current === key;
    loadedFor.current = key;
    setView((shown) => (reloading && shown.status === 'loaded' ? shown : { status: 'loading' }));
    Promise.all([api.getHistory({ limit: HISTORY_PAGE_SIZE }), readLink(api)])
      .then(([page, link]) => {
        if (current === generation.current)
          setView({ status: 'loaded', entries: page.entries, nextCursor: page.nextCursor, link });
      })
      .catch((error: unknown) => {
        if (current !== generation.current) return;
        setView({ status: businessRefusal(error) === 'WalletFeatureDisabled' ? 'unavailable' : 'error' });
      });
  }, [token, available, attempt, reload]);

  async function loadMore(cursor: string): Promise<void> {
    const current = generation.current;
    const api = clientRef.current as BusinessHistoryClient;
    const page = await api.getHistory({ limit: HISTORY_PAGE_SIZE, cursor });
    if (current !== generation.current) return;
    // Only a loaded list offers more pages, and every other state starts a new generation.
    setView((shown) => ({
      ...(shown as Loaded),
      entries: [...(shown as Loaded).entries, ...page.entries],
      nextCursor: page.nextCursor,
    }));
  }

  async function exportCoinTracking(scope: CoinTrackingScope): Promise<void> {
    const api = clientRef.current as BusinessHistoryClient;
    setExporting(scope);
    setExportError(false);
    try {
      const file = await api.getCoinTrackingExport({ scope });
      saveFile(file, fileName(file, `dfx-wallet-cointracking-${scope}.csv`));
    } catch {
      setExportError(true);
    } finally {
      setExporting(undefined);
    }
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
  const linkNotice = dfxLinkNotice(view.link);
  const button =
    'flex min-h-[48px] w-full items-center justify-center rounded-[12px] border border-dfxGray-500 px-3 text-[15px] font-semibold focus-visible:outline focus-visible:outline-2';
  return (
    <>
      {linkNotice && (
        <p
          role="status"
          className="mt-[32px] rounded-[12px] bg-dfxGray-300 px-4 py-3 text-left text-sm text-dfxBlue-800"
        >
          {t(linkNotice)}
        </p>
      )}
      <PasskeyWalletHistory
        history={{
          items: view.entries.map((entry) => businessRow(entry, t, locale)),
          hasMore: Boolean(cursor),
          loadMore: cursor ? () => loadMore(cursor) : undefined,
        }}
        onOpen={onOpen}
      />
      <div className="mt-4 grid gap-2">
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
        <Link to={COINTRACKING_PATH} className={button}>
          {t('CoinTracking connection of your DFX account')}
        </Link>
      </div>
    </>
  );
}
