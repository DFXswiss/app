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
  // A cancelling replacement of the payment is in a block, so the payment itself never will be.
  replaced: 'Cancelled',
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

export default function PasskeyOutgoing({
  unresolved,
  outgoing,
  onOpen,
}: {
  unresolved?: WalletBitcoinOutgoing;
  outgoing: WalletBitcoinOutgoing[];
  onOpen: (txid: string) => void;
}): JSX.Element | null {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const rows = shownOutgoing(unresolved, outgoing);
  if (rows.length === 0) return null;
  return (
    <section className="mt-6" data-testid="passkey-outgoing">
      <h2 className="mb-2 text-[20px] font-bold leading-[1.3]">{t(OUTGOING_HEADING)}</h2>
      <ul className="overflow-hidden rounded-[16px] bg-dfxGray-300">
        {rows.map((row) => (
          <li key={`${row.txid}:${row.prepareId ?? ''}`} className="border-b border-dfxGray-400 last:border-b-0">
            <button
              type="button"
              className="flex min-h-[60px] w-full items-center justify-between gap-3 px-4 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
              onClick={() => onOpen(row.txid)}
            >
              <span className="min-w-0">
                <b className="block font-semibold">{t(OUTGOING_TITLES[row.status])}</b>
                <span className="block truncate font-mono text-sm leading-[1.43] text-dfxBlue-400">
                  {shortMiddle(row.destination)}
                </span>
              </span>
              <span className="shrink-0 text-right">-{formatBtc(row.amount)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
