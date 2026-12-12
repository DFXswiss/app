import type { WalletBitcoinOutgoing } from '@dfx.swiss/core';
import { useSettingsContext } from '../../../contexts/settings.context';
import { formatBtc, shortMiddle } from './passkey-bitcoin';

export const OUTGOING_HEADING = 'Outgoing payments';
// wallet-api's status of a payment it received, in the words of the wallet. The app keeps no payment state of its own:
// what it shows here is the account answer (`outgoing`, `unresolvedPayment`).
export const OUTGOING_TITLES: Record<WalletBitcoinOutgoing['status'], string> = {
  queued: 'Being sent',
  broadcast: 'Sent, waiting for confirmation',
  confirmed: 'Confirmed',
  rejected: 'Refused by the Bitcoin network',
  failed: 'Could not be sent',
};

// The payments wallet-api still sends, or that ended without reaching the chain in the last days. A confirmed payment
// is in the history already and is left out here.
export function shownOutgoing(
  unresolved: WalletBitcoinOutgoing | undefined,
  outgoing: WalletBitcoinOutgoing[],
): WalletBitcoinOutgoing[] {
  const rows = outgoing.filter((row) => row.status !== 'confirmed');
  if (unresolved && !rows.some((row) => row.txid === unresolved.txid)) rows.unshift(unresolved);
  return rows;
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
                <b className="block font-semibold">{t(OUTGOING_TITLES[row.status])}</b>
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
