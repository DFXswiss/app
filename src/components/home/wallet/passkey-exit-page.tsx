import { useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { QrBasic } from '../../payment/qr-code';
import { addressGroups } from './passkey-bitcoin';
import { EVM_EXIT_PATH } from './passkey-exit';
import { WATCH_ITEMS, WATCH_LABELS, type PasskeyExitSheetProps, type WatchItem } from './passkey-exit-sheet';
import { CopyIconButton, GlassDisclosure, GlassIcon, GlassRow } from './passkey-glass/page-parts';
import PasskeySheet from './passkey-sheet';
import { GLASS_WORDS_ICON } from './passkey-wallet-icons';

const IMPORT_ICON = 'M12 4v11M8 11l4 4 4-4M5 19h14';
const CHECK_ICON = 'M5 12.5l4.5 4.5L19 7.5';
const EXTERNAL_ICON = 'M14 5h5v5M19 5l-8 8M10 6H6v12h12v-4';
const QR_ICON = 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 18v2';

// Opening the wallet in another app, on its page (glass design): what to do in three rows, and every value of the sheet
// (PasskeyExitSheet) in two folds below them.
export default function PasskeyExitPage({
  details,
  showEvm,
  guideUrl,
  onCopy,
  onWords,
  onClose,
}: PasskeyExitSheetProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string, values?: Record<string, string>) => translate('screens/home', key, values);
  const copyName = (label: string) => `${t('Copy')}: ${t(label)}`;
  const [qr, setQr] = useState<WatchItem>();
  const mono = 'block font-mono text-sm leading-[1.43] [overflow-wrap:anywhere]';
  const technical: { label: string; shown: string; code?: boolean }[] = [
    { label: 'Wallet type', shown: t('Native SegWit (BIP84)') },
    { label: 'Derivation path', shown: details.path, code: true },
    { label: 'Passphrase', shown: t('None') },
    ...(showEvm ? [{ label: 'Ethereum & EVM (MetaMask)', shown: EVM_EXIT_PATH, code: true }] : []),
  ];

  return (
    <PasskeySheet title={t('Open in another app')} onClose={onClose}>
      <p className="text-base leading-[1.5]">
        {t('Your Bitcoin does not depend on DFX. With your 12 words you can also open your wallet in another app.')}
      </p>
      <h2 className="passkey-step-label">{t('How it works')}</h2>
      <div data-testid="passkey-exit-steps" className="passkey-row-card">
        <GlassRow
          icon={GLASS_WORDS_ICON}
          title={t('Have your words ready')}
          sub={onWords && t('You can show them here')}
          onOpen={onWords}
        />
        <GlassRow
          icon={IMPORT_ICON}
          title={t('Enter them in the other app')}
          sub={t('For example in Sparrow, BlueWallet, Electrum or Blockstream App. Never on a website')}
        />
        <GlassRow
          icon={CHECK_ICON}
          title={t('Compare the first address')}
          sub={t('The same in both apps')}
          end={<CopyIconButton name={copyName('First receive address')} onCopy={() => onCopy(details.firstAddress)} />}
        >
          <span data-testid="passkey-exit-address" className={`${mono} mt-1`}>
            {addressGroups(details.firstAddress).join(' ')}
          </span>
        </GlassRow>
      </div>
      <div className="passkey-row-card mt-5">
        <GlassDisclosure title={t('Technical details')} sub={t('If the other app asks for them')}>
          <dl data-testid="passkey-exit-restore" className="passkey-values">
            {technical.map((entry) => (
              <div key={entry.label}>
                <dt>{t(entry.label)}</dt>
                <dd className={entry.code ? 'font-mono' : undefined}>{entry.shown}</dd>
              </div>
            ))}
          </dl>
        </GlassDisclosure>
        <GlassDisclosure title={t('Only view the balance')} sub={t('Without access to your Bitcoin')}>
          <p
            data-testid="passkey-exit-watch-hint"
            className="px-4 pb-2 text-sm leading-[1.43] text-dfxGray-800 [overflow-wrap:anywhere]"
          >
            {/* <0;1> is passed as a value: i18next splits a key at ">" (nsSeparator), so it must not be in the key. */}
            {t(
              'If an app does not accept {{multipath}}, use the two single descriptors. Electrum and BlueWallet need the SegWit account public key; with the plain account public key they show other addresses.',
              { multipath: '<0;1>' },
            )}
          </p>
          <dl data-testid="passkey-exit-watch" className="passkey-values passkey-values-stacked">
            <div>
              <dt>{t('Master fingerprint')}</dt>
              <dd>
                <span className={mono}>{details.fingerprint}</span>
                <CopyIconButton name={copyName('Master fingerprint')} onCopy={() => onCopy(details.fingerprint)} />
              </dd>
            </div>
            {WATCH_ITEMS.map((item) => {
              const label = t(WATCH_LABELS[item]);
              return (
                <div key={item}>
                  <dt>{label}</dt>
                  <dd>
                    <span className={mono} data-testid={`passkey-exit-${item}`}>
                      {details[item]}
                    </span>
                    <button
                      type="button"
                      className="passkey-icon-button"
                      aria-label={`${t('Show QR code')}: ${label}`}
                      aria-expanded={qr === item}
                      onClick={() => setQr(qr === item ? undefined : item)}
                    >
                      <GlassIcon path={QR_ICON} className="h-5 w-5" />
                    </button>
                    <CopyIconButton name={copyName(WATCH_LABELS[item])} onCopy={() => onCopy(details[item])} />
                  </dd>
                  {qr === item && (
                    <dd data-testid="passkey-exit-qr" data-value={details[item]} className="justify-center py-3">
                      <QrBasic data={details[item]} />
                    </dd>
                  )}
                </div>
              );
            })}
          </dl>
        </GlassDisclosure>
      </div>
      <div className="passkey-step-actions passkey-step-foot grid">
        <a
          data-testid="passkey-exit-guide"
          data-glass="primary"
          href={guideUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-h-[52px] items-center justify-center gap-2 px-4 text-base text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800"
        >
          {t('Open the guide')}
          <GlassIcon path={EXTERNAL_ICON} className="h-5 w-5" />
        </a>
      </div>
    </PasskeySheet>
  );
}
