import { useContext, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { QrBasic } from '../../payment/qr-code';
import { EVM_EXIT_PATH, type ExitDetails } from './passkey-exit';
import PasskeyExitPage from './passkey-exit-page';
import PasskeySheet, { SheetPageContext } from './passkey-sheet';

export interface PasskeyExitSheetProps {
  details: ExitDetails;
  // EVM is listed only while GET /v1/wallet/config enables the family.
  showEvm: boolean;
  guideUrl: string;
  returnFocus?: HTMLElement | null;
  onCopy: (value: string) => void;
  // On its page: opens the recovery words; left out when this session cannot show them.
  onWords?: () => void;
  onClose: () => void;
}

export type WatchItem = 'multipath' | 'receive' | 'change' | 'zpub' | 'xpub';

// The watch-only data in the order a wallet usually asks for it: the BIP-389 descriptor first, then the
// single-chain descriptors for wallets that do not read <0;1>, then the account key. Electrum and BlueWallet read a
// plain xpub as a legacy account, so its SegWit form (zpub, vpub on test networks) comes before the xpub.
export const WATCH_ITEMS: WatchItem[] = ['multipath', 'receive', 'change', 'zpub', 'xpub'];

export const WATCH_LABELS: Record<WatchItem, string> = {
  multipath: 'Descriptor',
  receive: 'Descriptor, receive addresses only',
  change: 'Descriptor, change addresses only',
  zpub: 'SegWit account public key (Electrum, BlueWallet)',
  xpub: 'Account public key',
};

// Opens the wallet outside DFX (M-04): the settings a standard BIP39/BIP84 wallet needs for the restore with the
// 12 words, and the public watch-only data with copy and QR. No secret is shown here and nothing is required.
export default function PasskeyExitSheet(props: PasskeyExitSheetProps): JSX.Element {
  return useContext(SheetPageContext) ? <PasskeyExitPage {...props} /> : <ExitDialog {...props} />;
}

function ExitDialog({ details, showEvm, guideUrl, returnFocus, onCopy, onClose }: PasskeyExitSheetProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string, values?: Record<string, string>) => translate('screens/home', key, values);
  const [qr, setQr] = useState<WatchItem>('multipath');
  const figure = useRef<HTMLElement>(null);

  // The QR code sits below every row; after a choice it scrolls into view so the change is visible on a phone.
  function showQr(item: WatchItem): void {
    setQr(item);
    const target = figure.current as HTMLElement;
    if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'nearest' });
  }
  const group = 'mt-6 px-1 pb-2 text-sm font-semibold text-dfxGray-800';
  const card = 'overflow-hidden rounded-[16px] bg-dfxGray-300';
  const row = 'border-b border-dfxGray-400 px-4 py-3 last:border-b-0';
  const name = 'block text-sm text-dfxGray-800';
  const value = "block break-all font-mono text-[15px] [font-feature-settings:'calt'_0]";
  const small =
    'min-h-[44px] rounded-md border border-dfxGray-500 bg-white px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2';

  const restoreRows: { label: string; shown: string; mono?: boolean }[] = [
    { label: 'Wallet type', shown: t('Native SegWit (BIP84)') },
    { label: 'Derivation path', shown: details.path, mono: true },
    { label: 'Passphrase', shown: t('None') },
  ];

  return (
    <PasskeySheet title={t('Open your wallet outside DFX')} onClose={onClose} returnFocus={returnFocus}>
      <p className="my-3 text-sm leading-5 text-dfxGray-800">
        {t(
          'Your wallet follows open standards. With your 12 recovery words you can open it in another Bitcoin wallet such as Sparrow, BlueWallet, Electrum or Blockstream App, also without DFX.',
        )}
      </p>
      <a
        data-testid="passkey-exit-guide"
        href={guideUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-[44px] items-center font-semibold text-dfxBlue-800 underline focus-visible:outline focus-visible:outline-2"
      >
        {t('Read the step-by-step guide')}
      </a>
      <div role="note" className="mt-3 rounded-[16px] bg-[#EEF2F8] p-4 text-sm leading-5">
        {t('Never type your 12 words into a website. DFX will never ask for them.')}
      </div>

      <h3 className={group}>{t('Restore with your 12 words')}</h3>
      <dl data-testid="passkey-exit-restore" className={card}>
        {restoreRows.map((entry) => (
          <div key={entry.label} className={row}>
            <dt className={name}>{t(entry.label)}</dt>
            <dd className={entry.mono ? value : 'block text-[15px]'}>{entry.shown}</dd>
          </div>
        ))}
        <div className={row}>
          <dt className={name}>{t('First receive address')}</dt>
          <dd>
            <span data-testid="passkey-exit-address" className={value}>
              {details.firstAddress}
            </span>
            <span className="mt-1 block text-sm leading-5 text-dfxGray-800">
              {t(
                "The first address in the other wallet's address list must be the same as this one. Its receive screen may show a later address.",
              )}
            </span>
            <button
              className={`${small} mt-2`}
              aria-label={`${t('Copy')}: ${t('First receive address')}`}
              onClick={() => onCopy(details.firstAddress)}
            >
              {t('Copy')}
            </button>
          </dd>
        </div>
        {showEvm && (
          <div className={row}>
            <dt className={name}>{t('Ethereum & EVM (MetaMask)')}</dt>
            <dd className={value}>{EVM_EXIT_PATH}</dd>
          </div>
        )}
      </dl>

      <h3 className={group}>{t('Watch-only wallet')}</h3>
      <p className="px-1 pb-3 text-sm leading-5 text-dfxGray-800">
        {t('With this, another app sees your balance but cannot spend anything.')}
      </p>
      <p data-testid="passkey-exit-watch-hint" className="px-1 pb-3 text-sm leading-5 text-dfxGray-800">
        {/* <0;1> is passed as a value: i18next splits a key at ">" (nsSeparator), so it must not be in the key. */}
        {t(
          'If an app does not accept {{multipath}}, use the two single descriptors. Electrum and BlueWallet need the SegWit account public key; with the plain account public key they show other addresses.',
          { multipath: '<0;1>' },
        )}
      </p>
      <dl data-testid="passkey-exit-watch" className={card}>
        <div className={row}>
          <dt className={name}>{t('Master fingerprint')}</dt>
          <dd className={value}>{details.fingerprint}</dd>
        </div>
        {WATCH_ITEMS.map((item) => {
          const label = t(WATCH_LABELS[item]);
          const shown = details[item];
          return (
            <div key={item} className={row}>
              <dt className={name}>{label}</dt>
              <dd>
                <span className={value} data-testid={`passkey-exit-${item}`}>
                  {shown}
                </span>
                <span className="mt-2 flex gap-2">
                  <button className={small} aria-label={`${t('Copy')}: ${label}`} onClick={() => onCopy(shown)}>
                    {t('Copy')}
                  </button>
                  <button
                    className={small}
                    aria-label={`${t('Show QR code')}: ${label}`}
                    aria-pressed={qr === item}
                    onClick={() => showQr(item)}
                  >
                    {t('Show QR code')}
                  </button>
                </span>
              </dd>
            </div>
          );
        })}
      </dl>
      <figure ref={figure} className="mt-4 flex flex-col items-center gap-2">
        <div data-testid="passkey-exit-qr" data-value={details[qr]}>
          <QrBasic data={details[qr]} />
        </div>
        <figcaption className="text-sm text-dfxGray-800">
          {t('QR code: {{label}}', { label: t(WATCH_LABELS[qr]) })}
        </figcaption>
      </figure>
    </PasskeySheet>
  );
}
