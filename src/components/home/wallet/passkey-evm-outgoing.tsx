import type { WalletEvmPayment } from '@dfx.swiss/core';
import { useId, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import type { EvmAsset } from './passkey-evm-assets';
import { evmErrorText } from './passkey-evm-error-text';
import { cancelledHere } from './passkey-evm-payment';
import { formatAssetBalance } from './passkey-portfolio';
import { GroupedAddress } from './passkey-transfer';

export const EVM_ON_THE_WAY = 'Payments on their way';

/** One payment with every version wallet-api lists of it: itself, its speed-ups and its cancellations. */
export interface EvmOnTheWay {
  /** The newest version that was submitted. */
  payment: WalletEvmPayment;
  /** A cancellation of it was sent, from here or from another device. */
  cancelling: boolean;
}

const ON_THE_WAY: readonly string[] = ['queued', 'broadcast'];

// `replaces` of a speed-up and of a cancellation names the payment itself. wallet-api lists the newest first.
export function evmOnTheWay(payments: readonly WalletEvmPayment[]): EvmOnTheWay[] {
  const seen = new Set<string>();
  return payments
    .filter((payment) => ON_THE_WAY.includes(payment.state))
    .flatMap((payment) => {
      const first = payment.replaces ?? payment.prepareId;
      if (seen.has(first)) return [];
      seen.add(first);
      const cancelling =
        cancelledHere(first) ||
        payments.some((item) => item.kind === 'cancel' && item.replaces === first && ON_THE_WAY.includes(item.state));
      return [{ payment, cancelling }];
    });
}

const BUTTON =
  'min-h-[44px] flex-1 rounded-[12px] border border-dfxGray-500 bg-white px-4 text-sm font-semibold text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';

// The payments that are in no block yet. Speed up and Cancel show only where wallet-api says that they are possible,
// else the reason it names; a payment that is being cancelled is never offered to be sped up.
export default function EvmOutgoing({
  payments,
  assets,
  onSpeedUp,
  onCancel,
}: {
  payments: readonly WalletEvmPayment[];
  assets: readonly EvmAsset[];
  onSpeedUp: (payment: WalletEvmPayment) => void;
  onCancel: (payment: WalletEvmPayment) => void;
}): JSX.Element | null {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const id = useId();
  const rows = evmOnTheWay(payments);
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby={id} className="grid gap-2" data-testid="passkey-evm-outgoing">
      <h2 id={id} className="text-base font-semibold text-dfxBlue-800">
        {t(EVM_ON_THE_WAY)}
      </h2>
      <ul className="grid gap-2">
        {rows.map(({ payment, cancelling }) => {
          const { action, speedUp, cancel, prepareId, state } = payment;
          const asset = assets.find((item) => item.id === action.assetId);
          const faster = speedUp.possible && !cancelling;
          const reasons = [speedUp, cancel].flatMap((item) => (item.possible ? [] : [item.reason]));
          // While one of the two is offered, the other one is simply not there.
          const reason = faster || cancel.possible ? undefined : evmErrorText({ code: reasons.at(-1) }, assets).text;
          return (
            <li key={prepareId} className="grid gap-2 rounded-[16px] bg-dfxGray-300 px-4 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="min-w-0 break-all font-semibold text-dfxBlue-800">
                  {asset && action.amount !== null ? formatAssetBalance(action.amount, asset) : action.assetId}
                </span>
                <span className="text-sm text-dfxGray-800">{asset?.networkName ?? payment.network}</span>
              </div>
              <GroupedAddress address={action.recipient} />
              <p className="text-sm text-dfxGray-800" data-testid="passkey-evm-outgoing-status">
                {t(cancelling ? 'Cancelling…' : state === 'queued' ? 'Being sent' : 'Sent, waiting for confirmation')}
              </p>
              {reason !== undefined && <p className="text-sm text-dfxGray-800">{t(reason)}</p>}
              {(faster || cancel.possible) && (
                <div className="flex gap-2">
                  {faster && (
                    <button type="button" className={BUTTON} onClick={() => onSpeedUp(payment)}>
                      {t('Speed up')}
                    </button>
                  )}
                  {cancel.possible && (
                    <button type="button" className={BUTTON} onClick={() => onCancel(payment)}>
                      {t('Cancel payment')}
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
