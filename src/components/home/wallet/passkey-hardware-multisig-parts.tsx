import type { WalletBitcoinAccount } from '@dfx.swiss/core';
import type { MultisigWallet } from '@dfx.swiss/wallet';
import { useEffect, useRef, type JSX, type PropsWithChildren } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { formatBtc, historyItems } from './passkey-bitcoin';
import { saveFile } from './passkey-business';
import { historyWithPayments, shownOutgoing } from './passkey-outgoing';
import { useCopyFeedback } from './passkey-copy';
import { DEVICE_ERROR_TEXT } from '../../../hardware/device-transport';
import type { MultisigDeviceKey } from '../../../hardware/multisig-transport';
import { type KeySet, originKey } from './passkey-hardware-multisig-api';
import type { MultisigDevice } from './passkey-hardware-multisig-device';
import { useStartAtTop } from './passkey-wallet-page';

// What the own-key views of /wallet/ultra are built of.

export const CONNECT_BITBOX = 'Connect BitBox02';
export const ONE_AT_A_TIME = 'Connect one BitBox02 at a time. Unplug it before you connect the next one.';
export const UNLOCK_BITBOX = 'Unlock your BitBox02 and confirm there.';
export const ON_THE_DEVICE = 'Follow the steps on your BitBox02.';
export const COMPARE_BEFORE_ADDING =
  'If the BitBox02 asks to add this wallet, compare the three keys it shows with the wallet sheet you kept and with the keys the other BitBox02 show. Never compare with this page, also not with an address it shows. If a key differs, decline on the BitBox02.';
export const WALLET_KEY = 'Key of this DFX Web Wallet';
export const CHECK_WALLET_KEY =
  'To check the key of this wallet without this page: another coordinator derives it from your 12 recovery words at {{path}}.';
export const SHEET_WHY =
  'Keep this wallet sheet. Two keys cannot rebuild the wallet outside DFX without the public keys of all three. It holds no secret, but it shows your addresses.';

export const PART_CARD = 'rounded-[16px] bg-dfxGray-300 p-4';
const BUTTON =
  'min-h-[52px] w-full rounded-[12px] px-4 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 disabled:bg-dfxGray-400 disabled:text-dfxGray-800';

export const HARDWARE_PRIMARY = `${BUTTON} bg-dfxBlue-800 text-white`;
export const HARDWARE_SECONDARY = `${BUTTON} border border-dfxGray-500 bg-white`;
export const HARDWARE_TEXT = 'text-sm leading-[1.43] text-dfxGray-800';
export const HARDWARE_ALERT = 'text-sm leading-[1.43] text-dfxRed-100';

/**
 * The heading of a step. It takes the focus when the step opens, so a screen reader announces it, and the step shows from
 * its top.
 */
export function StepTitle({ children }: PropsWithChildren): JSX.Element {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  useStartAtTop();
  return (
    <h2 ref={heading} tabIndex={-1} className="mt-2 text-[20px] font-bold leading-[1.3] focus:outline-none">
      {children}
    </h2>
  );
}

export function AlertLine({ text }: { text: string | undefined }): JSX.Element | null {
  const { translate } = useSettingsContext();
  return text === undefined ? null : (
    <p role="alert" className={`mt-3 ${HARDWARE_ALERT}`}>
      {translate('screens/home', text)}
    </p>
  );
}

/**
 * How the visitor checks the keys wherever a BitBox02 may take the wallet outside its setup. A BitBox02 that knows the
 * wallet does not ask; one that asks may be shown other keys than those of the wallet, and no page can tell.
 */
export function CompareKeys(): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <p className={`mt-3 ${HARDWARE_TEXT}`} data-testid="multisig-compare-keys">
      {translate('screens/home', COMPARE_BEFORE_ADDING)}
    </p>
  );
}

/** What the connected BitBox02, or the connect on its way, asks of the visitor. */
export function DeviceLine({ device: { connecting, asked } }: { device: MultisigDevice }): JSX.Element | null {
  const { translate } = useSettingsContext();
  if (!connecting && !asked) return null;
  return (
    <p role="status" className="mt-3 text-sm font-semibold leading-[1.43]">
      {connecting?.pairingCode
        ? translate('screens/home', 'Check that your device shows this pairing code, then confirm it there: {{code}}', {
            code: connecting.pairingCode,
          })
        : translate(
            'screens/home',
            connecting?.earlierRequest
              ? DEVICE_ERROR_TEXT['earlier-request']
              : connecting
                ? UNLOCK_BITBOX
                : ON_THE_DEVICE,
          )}
    </p>
  );
}

/** The button that needs a BitBox02, or the line that says why this browser reaches none. */
export function DeviceButton({
  label = CONNECT_BITBOX,
  unsupported,
  disabled,
  onClick,
  secondary = false,
}: {
  label?: string;
  unsupported: string | undefined;
  disabled: boolean;
  onClick: () => void;
  secondary?: boolean;
}): JSX.Element {
  const { translate } = useSettingsContext();
  if (unsupported !== undefined) {
    return <p className={`mt-4 ${HARDWARE_TEXT}`}>{translate('screens/home', unsupported)}</p>;
  }
  return (
    <button
      type="button"
      className={`${secondary ? HARDWARE_SECONDARY : HARDWARE_PRIMARY} mt-4`}
      disabled={disabled}
      onClick={onClick}
    >
      {translate('screens/home', label)}
    </button>
  );
}

/**
 * The history of a key set with its payments that are on their way, as the wallet's history list shows them. Only its own
 * `outgoing` says which these are: `unresolvedPayment` of the account view can be of any wallet of the account.
 */
export function accountHistory(
  account: Pick<KeySet, 'history' | 'historyComplete' | 'outgoing'>,
  t: (key: string) => string,
  locale: string,
) {
  return {
    items: historyWithPayments(
      historyItems(account.history, t, locale),
      account.history.map(({ txid }) => ({ id: txid, txids: [txid] })),
      shownOutgoing(undefined, account.outgoing),
      ({ txid }) => txid,
      t,
      account.outgoing,
    ),
    hasMore: false,
    truncated: !account.historyComplete,
  };
}

/** The balance of an account; `children` are the lines a page adds under it. */
export function HardwareBalance({
  balance,
  synced,
  children,
}: PropsWithChildren<{ balance?: WalletBitcoinAccount['balance']; synced: boolean }>): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  return (
    <section aria-label={t('Balance')} className="mt-4 rounded-[16px] bg-dfxGray-300 p-4">
      <p className={HARDWARE_TEXT}>{t(synced ? 'Up to date' : 'Still loading this account')}</p>
      {balance && (
        <>
          <p className="mt-1 text-[28px] font-bold leading-[1.3] tabular-nums" data-testid="hardware-balance">
            {formatBtc(balance.total)}
          </p>
          <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm leading-[1.43]">
            <dt className="text-dfxGray-800">{t('Confirmed')}</dt>
            <dd className="text-right tabular-nums" data-testid="hardware-balance-confirmed">
              {formatBtc(balance.confirmed)}
            </dd>
            <dt className="text-dfxGray-800">{t('Unconfirmed')}</dt>
            <dd className="text-right tabular-nums" data-testid="hardware-balance-unconfirmed">
              {formatBtc(balance.unconfirmed)}
            </dd>
          </dl>
        </>
      )}
      {children}
    </section>
  );
}

/** The keys of a wallet, or of one that is being set up, with what the visitor compares on the devices. */
export function KeyList({
  keys,
  walletKey,
  marked,
}: {
  keys: readonly MultisigDeviceKey[];
  walletKey?: MultisigDeviceKey;
  // A note beside a key, by its master fingerprint.
  marked?: (fingerprint: string) => string | undefined;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  return (
    <ol aria-label={t('Keys')} className="mt-3 grid gap-2">
      {keys.map((key) => {
        const own = key.xpub === walletKey?.xpub;
        const note = marked?.(key.fingerprint);
        return (
          <li key={key.xpub} className={PART_CARD} data-key={key.fingerprint}>
            <span className="block text-sm font-semibold leading-[1.43]">
              {own ? t(WALLET_KEY) : translate('screens/home', 'Key {{fingerprint}}', { fingerprint: key.fingerprint })}
              {note !== undefined && <span className="font-normal"> · {t(note)}</span>}
            </span>
            <span className="mt-1 block break-all font-mono text-xs leading-[1.5] text-dfxGray-800">
              {originKey(key)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** A text with Copy, and what the copy did. `children` stand beside the Copy button. */
export function CopyText({
  value,
  copied,
  children,
}: PropsWithChildren<{ value: string; copied: string }>): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const { copy, feedback } = useCopyFeedback();
  return (
    <>
      <p className={`mt-3 ${PART_CARD} break-all font-mono text-xs leading-[1.5]`} data-testid="multisig-text">
        {value}
      </p>
      <div className="mt-3 grid gap-2">
        <button type="button" className={HARDWARE_SECONDARY} onClick={() => void copy(value, copied)}>
          {t('Copy')}
        </button>
        {children}
      </div>
      <p role="status" className="mt-2 min-h-5 text-sm leading-[1.43]">
        {feedback && t(feedback.text)}
      </p>
    </>
  );
}

/** The wallet sheet: the descriptor of the wallet with its checksum, to copy or save, and why to keep it. */
export function WalletSheet({ wallet }: { wallet: MultisigWallet }): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  return (
    <section aria-label={t('Wallet sheet')}>
      <p className={`mt-2 ${HARDWARE_TEXT}`}>{t(SHEET_WHY)}</p>
      <CopyText value={wallet.descriptor} copied="Wallet sheet copied">
        <button
          type="button"
          className={HARDWARE_SECONDARY}
          onClick={() =>
            saveFile(
              { data: new Blob([`${wallet.descriptor}\n`], { type: 'text/plain' }) },
              `dfx-multisig-${wallet.checksum}.txt`,
            )
          }
        >
          {t('Save as text file')}
        </button>
      </CopyText>
    </section>
  );
}
