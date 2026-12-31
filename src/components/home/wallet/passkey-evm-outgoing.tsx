import type { WalletEvmPayment } from '@dfx.swiss/core';
import { useId, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { evmNetworkLabel, type EvmAsset } from './passkey-evm-assets';
import { evmErrorText } from './passkey-evm-error-text';
import { cancelledHere } from './passkey-evm-payment';
import { formatAssetBalance } from './passkey-portfolio';
import { GroupedAddress } from './passkey-transfer';

export const EVM_ON_THE_WAY = 'Payments on their way';
export const EVM_CANCELLATIONS = 'Cancellations';
export const EVM_CANCEL_OPEN = 'The original payment can still arrive until its cancellation is confirmed.';
export const EVM_CANCELLED = 'This payment was cancelled. Nothing of it arrives any more.';
export const EVM_CANCELLED_TOO_LATE = 'This payment was confirmed before its cancellation. It was not cancelled.';

/** One payment with every version wallet-api lists of it: itself, its speed-ups and its cancellations. */
export interface EvmOnTheWay {
  /** The newest version that was submitted. */
  payment: WalletEvmPayment;
  /** A cancellation of it was sent, from here or from another device. */
  cancelling: boolean;
}

const ON_THE_WAY: readonly string[] = ['queued', 'broadcast'];

// `replaces` of a speed-up and of a cancellation names the payment itself. wallet-api lists the newest first.
function versionsOf(payments: readonly WalletEvmPayment[]): WalletEvmPayment[][] {
  const groups = new Map<string, WalletEvmPayment[]>();
  payments.forEach((payment) => {
    const first = payment.replaces ?? payment.prepareId;
    groups.set(first, [...(groups.get(first) ?? []), payment]);
  });
  return [...groups.values()];
}

const onTheWay = (payment: WalletEvmPayment): boolean => ON_THE_WAY.includes(payment.state);

// The package does not notice a cancellation wallet-api leaves out of its answer: what this device cancelled counts too.
const cancelledOnDevice = (versions: readonly WalletEvmPayment[]): boolean =>
  versions.some((item) => cancelledHere(item.prepareId) || (item.replaces !== null && cancelledHere(item.replaces)));

export function evmOnTheWay(payments: readonly WalletEvmPayment[]): EvmOnTheWay[] {
  return versionsOf(payments).flatMap((versions) => {
    const payment = versions.find(onTheWay);
    if (!payment) return [];
    const listed = versions.some((item) => item.kind === 'cancel' && onTheWay(item));
    return [{ payment, cancelling: listed || cancelledOnDevice(versions) }];
  });
}

/** A payment with a cancellation that is decided: which of the two transactions got into a block. */
export interface EvmCancelled {
  payment: WalletEvmPayment;
  /** The cancellation did; else the payment itself was confirmed first. */
  cancelled: boolean;
}

// The states of both say which one won: only one transaction of a nonce gets into a block. While neither did, or
// wallet-api names none that did, nothing is said here.
export function evmCancellations(payments: readonly WalletEvmPayment[]): EvmCancelled[] {
  return versionsOf(payments).flatMap((versions) => {
    const cancel = versions.some((item) => item.kind === 'cancel') || cancelledOnDevice(versions);
    const payment = versions.find((item) => item.state === 'confirmed');
    return cancel && payment && !versions.some(onTheWay) ? [{ payment, cancelled: payment.kind === 'cancel' }] : [];
  });
}

const BUTTON =
  'min-h-[44px] flex-1 rounded-[12px] border border-dfxGray-500 bg-white px-4 text-sm font-semibold text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';

// The payments that are in no block yet. Speed up and Cancel show only where wallet-api says that they are possible,
// else the reason it names; a payment that is being cancelled is never offered to be sped up. Below them, the payments with
// a cancellation of the last days, with what became of them.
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
  const decided = evmCancellations(payments);
  if (rows.length === 0 && decided.length === 0) return null;
  const head = (payment: WalletEvmPayment) => <PaymentHead payment={payment} assets={assets} />;
  const openList = rows.length > 0 && (
    <section aria-labelledby={id} className="grid gap-2" data-testid="passkey-evm-outgoing">
      <h2 id={id} className="text-base font-semibold text-dfxBlue-800">
        {t(EVM_ON_THE_WAY)}
      </h2>
      <ul className="grid gap-2">
        {rows.map(({ payment, cancelling }) => {
          const { speedUp, cancel, prepareId, state } = payment;
          const faster = speedUp.possible && !cancelling;
          const reasons = [speedUp, cancel].flatMap((item) => (item.possible ? [] : [item.reason]));
          // While one of the two is offered, the other one is simply not there. The payment is on its way, so the reason
          // reads as that of a cancellation.
          const reason =
            faster || cancel.possible ? undefined : evmErrorText({ code: reasons.at(-1) }, assets, 'cancel').text;
          return (
            <li key={prepareId} className="grid gap-2 rounded-[16px] bg-dfxGray-300 px-4 py-3">
              {head(payment)}
              <p className="text-sm text-dfxGray-800" data-testid="passkey-evm-outgoing-status">
                {t(cancelling ? 'Cancelling…' : state === 'queued' ? 'Being sent' : 'Sent, waiting for confirmation')}
              </p>
              {cancelling && <p className="text-sm text-dfxGray-800">{t(EVM_CANCEL_OPEN)}</p>}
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
  return (
    <>
      {openList}
      {decided.length > 0 && (
        <section aria-labelledby={`${id}-cancelled`} className="grid gap-2" data-testid="passkey-evm-cancelled">
          <h2 id={`${id}-cancelled`} className="text-base font-semibold text-dfxBlue-800">
            {t(EVM_CANCELLATIONS)}
          </h2>
          <ul className="grid gap-2">
            {decided.map(({ payment, cancelled }) => (
              <li key={payment.prepareId} className="grid gap-2 rounded-[16px] bg-dfxGray-300 px-4 py-3">
                {head(payment)}
                <p className="text-sm text-dfxGray-800">{t(cancelled ? EVM_CANCELLED : EVM_CANCELLED_TOO_LATE)}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

// What the payment pays; of a cancellation wallet-api names the payment it stops.
function PaymentHead({ payment, assets }: { payment: WalletEvmPayment; assets: readonly EvmAsset[] }): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string, values: Record<string, string>) => translate('screens/home', key, values);
  const { action, network } = payment;
  const asset = assets.find((item) => item.id === action.assetId);
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="min-w-0 break-all font-semibold text-dfxBlue-800">
          {asset && action.amount !== null ? formatAssetBalance(action.amount, asset) : action.assetId}
        </span>
        <span className="text-sm text-dfxGray-800">{asset?.networkName ?? evmNetworkLabel(network, network, t)}</span>
      </div>
      <GroupedAddress address={action.recipient} />
    </>
  );
}
