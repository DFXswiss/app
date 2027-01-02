import type { WalletBitcoinAccount } from '@dfx.swiss/core';
import type { JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { formatBtc, historyItems } from './passkey-bitcoin';
import { RECEIVE_ADDRESS_CAP, type HardwareWalletEntry } from './passkey-hardware-api';
import { HARDWARE_ALERT, HARDWARE_PRIMARY, HARDWARE_SECONDARY, HARDWARE_TEXT } from './passkey-hardware-style';
import { historyWithPayments, shownOutgoing } from './passkey-outgoing';
import PasskeyWalletHistory from './passkey-wallet-history';

export const CONFIRM_WITH_BITBOX = 'Confirm with your BitBox02';

/** The account view of an opened account: wallet-api's answer, its refusal, or nothing while the first one is asked. */
export interface AccountView {
  account?: WalletBitcoinAccount;
  // The wallet account watches as many addresses as it can: wallet-api names no balance.
  capped?: boolean;
  error?: string;
}

interface PasskeyHardwareAccountProps {
  wallet: HardwareWalletEntry;
  view: AccountView;
  busy: boolean;
  onReceive: () => void;
  // Only for a device account that is confirmed for this wallet account, where this browser reaches its device.
  onSend?: () => void;
  // Only for one that is not confirmed yet, while its BitBox02 is connected.
  onConfirm?: () => void;
  onRemove: () => void;
}

// One account of the hardware wallet page: balance, history and payments as wallet-api answers them. Its payments have
// no page of their own here, so no row opens one, and it offers no Cancel and no Speed up.
export default function PasskeyHardwareAccount({
  wallet,
  view,
  busy,
  onReceive,
  onSend,
  onConfirm,
  onRemove,
}: PasskeyHardwareAccountProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const { account } = view;
  const history = account && {
    items: historyWithPayments(
      historyItems(account.history, t, locale),
      account.history.map(({ txid }) => ({ id: txid, txids: [txid] })),
      // `outgoing` holds every payment of this wallet, a queued one too. `unresolvedPayment` is the oldest queued one of
      // any wallet of the account, so it is no payment of this history.
      shownOutgoing(undefined, account.outgoing ?? []),
      ({ txid }) => txid,
      t,
      account.outgoing,
    ),
    hasMore: false,
    truncated: !account.historyComplete,
  };

  return (
    <>
      <section aria-label={t('Balance')} className="mt-4 rounded-[16px] bg-dfxGray-300 p-4">
        <p className={HARDWARE_TEXT}>
          {t(wallet.syncState === 'synced' ? 'Up to date' : 'Still loading this account')}
        </p>
        {account && (
          <>
            <p className="mt-1 text-[28px] font-bold leading-[1.3] tabular-nums" data-testid="hardware-balance">
              {formatBtc(account.balance.total)}
            </p>
            <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm leading-[1.43]">
              <dt className="text-dfxGray-800">{t('Confirmed')}</dt>
              <dd className="text-right tabular-nums" data-testid="hardware-balance-confirmed">
                {formatBtc(account.balance.confirmed)}
              </dd>
              <dt className="text-dfxGray-800">{t('Unconfirmed')}</dt>
              <dd className="text-right tabular-nums" data-testid="hardware-balance-unconfirmed">
                {formatBtc(account.balance.unconfirmed)}
              </dd>
            </dl>
          </>
        )}
        {view.capped && (
          <p role="status" className="mt-1 text-sm leading-[1.43]">
            {t(RECEIVE_ADDRESS_CAP)}
          </p>
        )}
        {view.error !== undefined && (
          <p role="alert" className={`mt-1 ${HARDWARE_ALERT}`}>
            {t(view.error)}
          </p>
        )}
        {!account && !view.capped && view.error === undefined && (
          <p role="status" className="mt-1 text-sm leading-[1.43]">
            {t('Loading…')}
          </p>
        )}
      </section>
      <div className="mt-3 grid gap-2">
        {onConfirm && (
          <button type="button" className={HARDWARE_PRIMARY} disabled={busy} onClick={onConfirm}>
            {t(CONFIRM_WITH_BITBOX)}
          </button>
        )}
        <button type="button" className={HARDWARE_SECONDARY} disabled={busy} onClick={onReceive}>
          {t('Receive')}
        </button>
        {onSend && (
          <button type="button" className={HARDWARE_SECONDARY} disabled={busy} onClick={onSend}>
            {t('Send')}
          </button>
        )}
      </div>
      {history && <PasskeyWalletHistory history={history} />}
      <button type="button" className={`${HARDWARE_SECONDARY} mt-6`} disabled={busy} onClick={onRemove}>
        {t('Remove wallet')}
      </button>
    </>
  );
}
