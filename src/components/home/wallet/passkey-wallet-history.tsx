import type { JSX, ReactNode } from 'react';
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { GlassDesignContext } from './passkey-glass/context';
import { GlassFold } from './passkey-glass/fold';
import PasskeyOnchainIcon from './passkey-onchain-icon';
import { GLASS_BUY_ICON, GLASS_RECEIVE_ICON, GLASS_SEND_ICON, RECEIVE_ICON, SEND_ICON } from './passkey-wallet-icons';

export interface PasskeyTx {
  // On-chain transaction id.
  txid?: string;
  // wallet-api's opaque id of the entry (feature `opaqueHistoryIds`); with opaque links it names the detail page.
  historyId?: string;
  type: 'buy' | 'sell' | 'swap' | 'send' | 'receive' | 'pay';
  title: string;
  // In glass history the title names the kind when the icon alone would mislabel the row.
  ownTitle?: boolean;
  date: string;
  amount: string;
  direction: 'in' | 'out';
  fiatValue: string;
  pending?: boolean;
  // Text under a pending row; DFX payouts say "Payout pending", own on-chain rows "Unconfirmed".
  pendingLabel?: string;
  // Text under a row that ended without success (a failed or returned DFX transaction), in red; not for a pending row.
  statusLabel?: string;
  // A row of something that never happened (a welcome grant that could not be sent): the error icon instead of the icon
  // of its kind, its statusLabel as an alert, and never the green of a received amount. Its adapter gives it no amount
  // and no link.
  failed?: boolean;
  // A transaction of the wallet itself on the blockchain; marked with the chain icon (switch walletOnchainIcon).
  onchain?: boolean;
  // The network of the row where the history merges several (Testnet: Bitcoin Testnet (Mutinynet) and Waystone), shown
  // before the date; translated by the caller.
  network?: string;
  // The network of the row as a key (data-network), for the rows of a merged history.
  networkKey?: string;
  // The page of the transaction on its network's explorer (Testnet rows): the row opens it in a new tab instead of a
  // page of the wallet. Only ever a link a network adapter built from a checked hash.
  href?: string;
  // What the row is on its network (Waystone: welcomeGrant, received, change, payment) and the network's status of it
  // (queued, confirmed, rejected), as data attributes of the row for the end-to-end acceptance.
  kind?: string;
  status?: string;
}
export interface PasskeyHistory {
  items: PasskeyTx[];
  hasMore: boolean;
  // Absent when the source has no further pages (wallet-api returns a capped history).
  loadMore?: () => Promise<void>;
  // True when the source cut the list (wallet-api historyComplete: false); older rows exist but are not shown.
  truncated?: boolean;
}

const HISTORY_OPEN = 10;
export const HISTORY_TRUNCATED = 'Only your most recent transactions are shown.';

const icons: Record<PasskeyTx['type'] | 'clock' | 'failed', string> = {
  failed: 'M12 7.5v5.5M12 16.5h.01M12 3a9 9 0 110 18 9 9 0 010-18z',
  buy: 'M12 5v14M5 12h14',
  sell: 'M3 8a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2zM12 9.5a2.5 2.5 0 110 5 2.5 2.5 0 010-5z',
  swap: 'M5 8h13l-3-3M19 16H6l3 3',
  send: SEND_ICON,
  receive: RECEIVE_ICON,
  pay: 'M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3M7 12h10',
  clock: 'M12 7v5l3 2M12 3a9 9 0 110 18 9 9 0 010-18z',
};

const kinds: Record<PasskeyTx['type'], string> = {
  receive: 'Receive',
  send: 'Send',
  buy: 'Buy',
  sell: 'Sell',
  pay: 'Payment',
  swap: 'Swap',
};

const glassIcons: typeof icons = {
  ...icons,
  buy: GLASS_BUY_ICON,
  receive: GLASS_RECEIVE_ICON,
  send: GLASS_SEND_ICON,
  sell: 'M5 12h14',
  pay: 'M6.25 8.5h11.5l1.25 11.5h-14zM9.5 8.5V6.5a2.5 2.5 0 0 1 5 0v2',
  swap: 'M4 13V9a3 3 0 0 1 3-3H17M15 4l2 2-2 2 M20 11v4a3 3 0 0 1-3 3H7M9 20l-2-2 2-2',
};

// A row opens its detail page with the id pageId names; without pageId, with its txid.
const txidPage = (tx: PasskeyTx): string | undefined => tx.txid;

export default function PasskeyWalletHistory({
  history,
  onOpen,
  pageId = txidPage,
  children,
}: {
  history?: PasskeyHistory;
  onOpen?: (id: string) => void;
  pageId?: (tx: PasskeyTx) => string | undefined;
  // Shown under the rows, for example the state of a list that still loads or could not load.
  children?: ReactNode;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const glass = useContext(GlassDesignContext);
  const historyId = useId();
  const preview = glass ? 2 : 5;
  const rowIcons = glass ? glassIcons : icons;
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const toTop = useRef(false);
  const marker = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  useEffect(() => {
    if (
      !expanded ||
      loading ||
      error ||
      !history?.hasMore ||
      !history.loadMore ||
      !marker.current ||
      typeof IntersectionObserver === 'undefined'
    )
      return;
    const loadMore = history.loadMore;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting) || pending.current) return;
        pending.current = true;
        setLoading(true);
        setError(false);
        void loadMore()
          .catch(() => setError(true))
          .finally(() => {
            pending.current = false;
            setLoading(false);
          });
      },
      { rootMargin: '300px' },
    );
    observer.observe(marker.current);
    return () => observer.disconnect();
  }, [expanded, history, loading, error]);
  const rows = (
    <>
      {!history ? (
        <p className="py-5 text-dfxGray-800">{translate('screens/home', 'Not available yet')}</p>
      ) : (
        <>
          {history.items.length === 0 && !history.hasMore && (
            <p className="py-5 text-dfxGray-800">{translate('screens/home', 'No transactions yet.')}</p>
          )}
          {(expanded ? history.items : history.items.slice(0, preview)).map((tx, i) => {
            const key = `${tx.type}:${tx.txid ?? tx.date}:${i}`;
            // The state of a row that ended without success (red status line), never of a pending row.
            const endedLabel = tx.pending ? undefined : tx.statusLabel || undefined;
            const failed = endedLabel !== undefined && tx.failed === true;
            const icon = failed ? 'failed' : tx.pending ? 'clock' : tx.type;
            const category = tx.type === 'receive' || tx.type === 'send' ? 'screens/home' : 'screens/payment';
            const kind = !glass ? undefined : tx.ownTitle ? tx.title : translate(category, kinds[tx.type]);
            const content = (
              <>
                <span
                  data-testid="passkey-history-icon"
                  data-icon={icon}
                  className={`grid h-10 w-10 place-items-center rounded-[12px] ${
                    tx.pending
                      ? 'bg-[#fcf6e1] text-dfxYellow-700'
                      : failed
                        ? 'bg-dfxGray-300 text-dfxRedBlue-400'
                        : 'bg-dfxGray-300 text-dfxBlue-800'
                  }`}
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    className="h-5 w-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d={rowIcons[icon]} />
                  </svg>
                </span>
                {/* Spans, not divs: the row may be a button, which only takes phrasing content. */}
                <span className="block min-w-0">
                  {glass ? (
                    tx.title !== kind && <span className="sr-only">{tx.title}</span>
                  ) : (
                    <span className="block break-words text-base font-semibold leading-normal [hyphens:auto]">
                      {tx.title}
                      {tx.onchain && <PasskeyOnchainIcon className="ml-1" />}
                    </span>
                  )}
                  <span
                    className={
                      glass
                        ? 'block text-base font-semibold leading-normal text-dfxBlue-800'
                        : 'block text-sm leading-[1.43] text-dfxGray-800'
                    }
                  >
                    {tx.network && (
                      <span data-testid="passkey-history-network">
                        {tx.network}
                        {tx.date || glass ? ' · ' : ''}
                      </span>
                    )}
                    {tx.date || kind}
                    {glass && tx.date && <span className="block text-sm font-normal text-dfxGray-800">{kind}</span>}
                    {tx.pending && (
                      <span className="block font-semibold text-dfxYellow-700">
                        {translate('screens/home', tx.pendingLabel ?? 'Payout pending')}
                      </span>
                    )}
                    {endedLabel && (
                      <span
                        role={failed ? 'alert' : undefined}
                        data-testid="passkey-history-status"
                        className="block font-semibold text-dfxRedBlue-400"
                      >
                        {translate('screens/home', endedLabel)}
                      </span>
                    )}
                  </span>
                </span>
                <span className="block text-right">
                  <span
                    data-testid="passkey-history-amount"
                    className={`block whitespace-nowrap text-base font-semibold ${
                      tx.pending ? 'text-dfxYellow-700' : tx.direction === 'in' && !failed ? 'text-dfxGreen-300' : ''
                    }`}
                  >
                    {tx.amount}
                  </span>
                  <span className="block whitespace-nowrap text-sm font-semibold leading-[1.43] text-dfxGray-800">
                    {tx.fiatValue}
                  </span>
                </span>
              </>
            );
            const row =
              'grid min-h-[64px] grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3 border-b border-dfxGray-400 py-3 text-left';
            const id = pageId(tx);
            // A row of a test network opens its transaction on that network's explorer, in a new tab.
            if (tx.href) {
              return (
                <a
                  key={key}
                  href={tx.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="passkey-history-link"
                  data-network={tx.networkKey}
                  data-kind={tx.kind}
                  data-status={tx.status}
                  className={`${row} w-full cursor-pointer text-dfxBlue-800 no-underline hover:bg-dfxGray-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2`}
                >
                  {content}
                </a>
              );
            }
            // An entry with a page id opens its own page; the button carries keyboard and focus. An entry without one
            // (with opaque links: no historyId) is shown without a link.
            // Every row names its network, kind and status the same way (data attributes), with or without a link.
            const marks = {
              'data-testid': 'passkey-history-row',
              'data-network': tx.networkKey,
              'data-kind': tx.kind,
              'data-status': tx.status,
            };
            return onOpen && id ? (
              <button
                key={key}
                type="button"
                {...marks}
                className={`${row} w-full cursor-pointer hover:bg-dfxGray-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2`}
                onClick={() => onOpen(id)}
              >
                {content}
              </button>
            ) : (
              <div key={key} {...marks} className={row}>
                {content}
              </div>
            );
          })}
          {!glass && !expanded && (history.items.length > preview || history.hasMore) && (
            <button
              className="mt-2 min-h-[48px] w-full rounded-[12px] border border-dfxGray-500 px-3 text-[15px] font-semibold focus-visible:outline focus-visible:outline-2"
              onClick={() => setExpanded(true)}
            >
              {translate('screens/home', 'Show more')}
            </button>
          )}
          {expanded && loading && (
            <div aria-label={translate('screens/home', 'Loading more transactions')}>
              {[0, 1, 2].map((i) => (
                <div key={i} className="my-3 h-12 animate-pulse rounded bg-dfxGray-300" />
              ))}
            </div>
          )}
          {expanded && error && (
            <div className="text-dfxRedBlue-400">
              <p>{translate('screens/home', 'Could not load transactions.')}</p>
              <button className="min-h-[44px] underline" onClick={() => setError(false)}>
                {translate('screens/home', 'Try again')}
              </button>
            </div>
          )}
          {expanded && history.hasMore && <div ref={marker} className="h-px" />}
          {expanded && !history.hasMore && history.items.length > 0 && (
            <p className="pb-1 pt-5 text-center text-sm text-dfxGray-800">
              {translate('screens/home', history.truncated ? HISTORY_TRUNCATED : 'That is all your transactions.')}
            </p>
          )}
        </>
      )}
    </>
  );
  // More than ten entries scroll inside the glass card, so Show less stays in sight.
  const long = Boolean(history && (history.items.length > HISTORY_OPEN || history.hasMore));
  function toggle(): void {
    toTop.current = long;
    setExpanded(!expanded);
  }
  // The card changes its height by up to a screen: it starts at the top of the window again.
  useLayoutEffect(() => {
    if (toTop.current) card.current?.scrollIntoView?.({ block: 'start' });
    toTop.current = false;
  }, [expanded]);
  return (
    <section className="mt-[32px] grid text-left text-dfxBlue-800" aria-label={translate('screens/home', 'History')}>
      <h2 className="text-[20px] font-bold leading-[1.3]">{translate('screens/home', 'History')}</h2>
      {glass ? (
        <div ref={card} className="passkey-history-card">
          <div
            id={historyId}
            className="passkey-history-rows"
            data-long={(expanded && long) || undefined}
            tabIndex={expanded && long ? 0 : undefined}
            role={expanded && long ? 'group' : undefined}
            aria-label={expanded && long ? translate('screens/home', 'History') : undefined}
          >
            {rows}
          </div>
          {history && (history.items.length > preview || history.hasMore) && (
            <GlassFold expanded={expanded} controls={historyId} onToggle={toggle} />
          )}
          {children}
        </div>
      ) : (
        <>
          {rows}
          {children}
        </>
      )}
    </section>
  );
}
