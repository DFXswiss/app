import { useEffect, useRef } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import PasskeySheet from './passkey-sheet';

export const PASSKEY_ONLY_ONE =
  'This is your only passkey. After this, nothing opens this wallet in the DFX app. You can then reach your Bitcoin only with your 12 recovery words in another app.';
export const PASSKEY_SHOW_WORDS_NOW = 'Show recovery words now';

interface PasskeyRevokeSheetProps {
  note?: string;
  acknowledged: boolean;
  busy: boolean;
  // The passkey to block is the last active one of the wallet: the sheet says what remains afterwards.
  last: boolean;
  returnFocus?: HTMLElement | null;
  onAcknowledged: (value: boolean) => void;
  onRevoke: () => void;
  onClose: () => void;
  // Opens the recovery words; left out when this session cannot show them. Blocking never waits for them.
  onWords?: () => void;
}

export default function PasskeyRevokeSheet(props: PasskeyRevokeSheetProps): JSX.Element {
  const { translate } = useSettingsContext();
  const noteRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    noteRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [props.note]);
  const t = (key: string) => translate('screens/home', key);
  const button = 'min-h-[52px] rounded-md px-4 text-base font-semibold focus-visible:outline focus-visible:outline-2';

  return (
    <PasskeySheet title={t('Block passkey')} onClose={props.onClose} busy={props.busy} returnFocus={props.returnFocus}>
      {props.note && (
        <div ref={noteRef} role="alert" className="mb-3 scroll-mt-[68px] rounded-[16px] bg-[#EEF2F8] p-4 text-sm">
          {t(props.note)}
        </div>
      )}
      <p className="text-sm leading-5 text-dfxGray-800">
        {t('This passkey will no longer open the wallet. This cannot be undone.')}
      </p>
      {props.last && (
        <div data-testid="passkey-revoke-last" className="mt-5 rounded-[16px] border border-[#B4233D] p-4">
          <p className="text-sm font-semibold leading-5 text-[#B4233D]">{t(PASSKEY_ONLY_ONE)}</p>
          {props.onWords && (
            <button
              className={`${button} mt-3 w-full border border-dfxGray-600`}
              disabled={props.busy}
              onClick={props.onWords}
            >
              {t(PASSKEY_SHOW_WORDS_NOW)}
            </button>
          )}
        </div>
      )}
      <p className="mt-5 text-sm leading-5 text-dfxGray-800">{t('You confirm one last time with this passkey.')}</p>
      <label className="mt-5 flex min-h-[44px] items-start gap-3 text-[15px] leading-[22px]">
        <input
          type="checkbox"
          className="mt-0.5 h-[22px] w-[22px] shrink-0 accent-dfxBlue-800"
          checked={props.acknowledged}
          onChange={(event) => props.onAcknowledged(event.target.checked)}
        />
        {t('I understand that this cannot be undone.')}
      </label>
      <div className="mt-5 grid grid-cols-[1fr_1.4fr] gap-2">
        <button className={`${button} border border-dfxGray-600`} disabled={props.busy} onClick={props.onClose}>
          {t('Cancel')}
        </button>
        <button
          disabled={!props.acknowledged || props.busy}
          className={`${button} bg-[#B4233D] text-white disabled:bg-dfxGray-400 disabled:text-dfxGray-800`}
          onClick={props.onRevoke}
        >
          {t('Block')}
        </button>
      </div>
    </PasskeySheet>
  );
}
