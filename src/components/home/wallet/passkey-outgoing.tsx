import type { WalletBitcoinOutgoing } from '@dfx.swiss/core';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import { formatBtc, shortMiddle } from './passkey-bitcoin';

export const OUTGOING_HEADING = 'Outgoing payments';
// The button of the transaction page (passkey-tx-detail.tsx); the home screen offers no Cancel payment of its own.
export const CANCEL_PAYMENT = 'Cancel payment';
// wallet-api's status of a payment it received, in the words of the wallet. The app keeps no payment state of its own:
// what it shows here is the account answer (`outgoing`, `unresolvedPayment`).
export const OUTGOING_TITLES: Record<WalletBitcoinOutgoing['status'], string> = {
  queued: 'Being sent',
  broadcast: 'Sent, waiting for confirmation',
  confirmed: 'Confirmed',
  rejected: 'Refused by the Bitcoin network',
  failed: 'Could not be sent',
  replaced: 'Cancelled',
};
export const CANCELLING_TITLE = 'Cancelling…';

// The title of a payment: wallet-api's status, or the state of its cancellation while one is pending or done
// (`cancellation` of the account answer, feature walletBitcoinCancel).
export function outgoingTitle(row: WalletBitcoinOutgoing): string {
  if (row.cancellation?.state === 'cancelled') return OUTGOING_TITLES.replaced;
  if (row.cancellation?.state === 'pending') return CANCELLING_TITLE;
  return OUTGOING_TITLES[row.status];
}

// Whether the app offers Cancel payment for a row: wallet-api decides (`cancellable`), the switch decides whether the
// entry exists at all.
export function offersCancel(row: WalletBitcoinOutgoing): boolean {
  return FeatureFlags.walletBitcoinCancel && row.cancellable === true;
}

// A payment whose cancelling replacement is in a block (wallet-api's status `replaced`, or its cancellation `cancelled`):
// it never reaches the chain, and the history shows only the replacement with its fee.
function cancelled(row: WalletBitcoinOutgoing): boolean {
  return row.status === 'replaced' || row.cancellation?.state === 'cancelled';
}

// The payments wallet-api still sends, or that ended without reaching the chain in the last days. A confirmed payment
// is in the history already and is left out here, and so is a cancelling replacement: its payment shows its state while
// the cancellation waits for a block, and leaves the list once it is cancelled.
export function shownOutgoing(
  unresolved: WalletBitcoinOutgoing | undefined,
  outgoing: WalletBitcoinOutgoing[],
): WalletBitcoinOutgoing[] {
  const rows = outgoing.filter((row) => row.status !== 'confirmed' && !row.replacesTxid && !cancelled(row));
  if (
    unresolved &&
    !unresolved.replacesTxid &&
    !cancelled(unresolved) &&
    !rows.some((row) => row.txid === unresolved.txid)
  ) {
    rows.unshift(unresolved);
  }
  return rows;
}

// The payment of Outgoing payments a row of the history names, or undefined: by its page id (`pageId` of the payment,
// for a row of the Bitcoin history, or an entry of the merged history with wallet-api's opaque id), or by one of the
// chain transactions of an entry of the merged history. A tap on that row opens the payment's transaction page, the
// only place of Cancel payment, instead of the row's own page.
export function outgoingOfHistoryRow(
  unresolved: WalletBitcoinOutgoing | undefined,
  outgoing: WalletBitcoinOutgoing[],
  pageId: (row: WalletBitcoinOutgoing) => string | undefined,
  id: string,
  chainTxids: string[] = [],
): WalletBitcoinOutgoing | undefined {
  return shownOutgoing(unresolved, outgoing).find((row) => pageId(row) === id || chainTxids.includes(row.txid));
}

// A payment opens its detail page with the id pageId names; without pageId, with its txid.
const txidPage = (row: WalletBitcoinOutgoing): string | undefined => row.txid;

export default function PasskeyOutgoing({
  unresolved,
  outgoing,
  onOpen,
  pageId = txidPage,
}: {
  unresolved?: WalletBitcoinOutgoing;
  outgoing: WalletBitcoinOutgoing[];
  // Opens the payment's transaction page, which offers Cancel payment while wallet-api allows it.
  onOpen: (id: string) => void;
  pageId?: (row: WalletBitcoinOutgoing) => string | undefined;
}): JSX.Element | null {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const rows = shownOutgoing(unresolved, outgoing);
  if (rows.length === 0) return null;
  const line = 'flex min-h-[60px] w-full items-center justify-between gap-3 px-4 py-2 text-left';
  return (
    <section className="mt-6" data-testid="passkey-outgoing">
      <h2 className="mb-2 text-[20px] font-bold leading-[1.3]">{t(OUTGOING_HEADING)}</h2>
      <ul className="overflow-hidden rounded-[16px] bg-dfxGray-300">
        {rows.map((row) => {
          const id = pageId(row);
          const content = (
            <>
              <span className="min-w-0">
                <b className="block font-semibold">{t(outgoingTitle(row))}</b>
                <span className="block truncate font-mono text-sm leading-[1.43] text-dfxBlue-400">
                  {shortMiddle(row.destination)}
                </span>
              </span>
              <span className="shrink-0 text-right">-{formatBtc(row.amount)}</span>
            </>
          );
          return (
            <li key={`${row.txid}:${row.prepareId ?? ''}`} className="border-b border-dfxGray-400 last:border-b-0">
              {/* A payment without a page id (with opaque links: no historyId) is shown without a link. */}
              {id ? (
                <button
                  type="button"
                  className={`${line} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2`}
                  onClick={() => onOpen(id)}
                >
                  {content}
                </button>
              ) : (
                <div className={line}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
