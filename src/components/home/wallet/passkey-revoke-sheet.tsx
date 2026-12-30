import { useContext, useEffect, useRef, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import PasskeySheet, { SheetPageContext } from './passkey-sheet';

export const PASSKEY_ONLY_ONE =
  'This is your only passkey. After this, nothing opens this wallet in the DFX app. You can then reach your Bitcoin only with your 12 recovery words in another app.';
export const PASSKEY_SHOW_WORDS_NOW = 'Show recovery words now';

interface PasskeyRevokeSheetProps {
  // Imported wallets only this passkey can open (M-03 part B): a warning, never a forced step. 'checking' while
  // they are looked up (Block waits for it), 'unknown' when they could not be checked (a general warning).
  importNames?: string[] | 'checking' | 'unknown';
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
  const page = useContext(SheetPageContext);
  const noteRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    noteRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [props.note]);
  const t = (key: string) => translate('screens/home', key);
  const button =
    'min-h-[52px] rounded-[12px] px-4 text-base font-normal focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800';

  const lead = page ? 'text-base leading-[1.5]' : 'text-sm leading-[1.43] text-dfxGray-800';

  const cancel = (
    <button
      key="cancel"
      className={`${button} border border-dfxGray-500 bg-white`}
      disabled={props.busy}
      onClick={props.onClose}
    >
      {t('Cancel')}
    </button>
  );
  const block = (
    <button
      key="block"
      disabled={!props.acknowledged || props.busy || props.importNames === 'checking'}
      className={`${button} bg-dfxRedBlue-400 text-white disabled:border disabled:border-dfxGray-400 disabled:bg-dfxGray-400 disabled:text-dfxGray-800`}
      onClick={props.onRevoke}
    >
      {t(page ? 'Block passkey' : 'Block')}
    </button>
  );

  return (
    <PasskeySheet title={t('Block passkey')} onClose={props.onClose} busy={props.busy} returnFocus={props.returnFocus}>
      {props.note && (
        <div ref={noteRef} className="mb-3 scroll-mt-[84px]">
          <div
            role="alert"
            className="grid grid-cols-[auto_1fr] items-start gap-3 rounded-[16px] bg-[#f7ecef] p-4 text-left text-sm leading-[1.43] text-dfxRedBlue-400"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-5 w-5 shrink-0"
              aria-hidden="true"
              focusable="false"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 3a9 9 0 110 18 9 9 0 010-18zM12 8v5M12 16h.01" />
            </svg>
            <p>{t(props.note)}</p>
          </div>
        </div>
      )}
      <p className={lead}>{t('This passkey will no longer open the wallet. This cannot be undone.')}</p>
      {props.last && (
        <div
          data-testid="passkey-revoke-last"
          className={
            page ? 'passkey-step-card mt-5 p-4' : 'mt-5 rounded-[16px] border border-dfxRedBlue-400 bg-[#f7ecef] p-4'
          }
        >
          <p className={`text-sm leading-[1.43] text-dfxRedBlue-400${page ? '' : ' font-semibold'}`}>
            {t(PASSKEY_ONLY_ONE)}
          </p>
          {props.onWords && (
            <button
              className={page ? 'passkey-step-button mt-4' : `${button} mt-3 w-full border border-dfxGray-500 bg-white`}
              disabled={props.busy}
              onClick={props.onWords}
            >
              {t(PASSKEY_SHOW_WORDS_NOW)}
            </button>
          )}
        </div>
      )}
      {props.importNames === 'checking' && (
        <p role="status" className="mt-5 text-sm leading-[1.43] text-dfxGray-800">
          {t('Checking imported wallets…')}
        </p>
      )}
      {props.importNames === 'unknown' && (
        <p role="note" className="mt-5 rounded-[16px] bg-[#fff6e5] p-4 text-sm leading-[1.43] text-dfxGray-800">
          {t(
            'DFX could not check your imported wallets. Imported wallets that only this passkey opens can no longer be opened after this. Do you have their recovery words?',
          )}
        </p>
      )}
      {Array.isArray(props.importNames) && props.importNames.length > 0 && (
        <p role="note" className="mt-5 rounded-[16px] bg-[#fff6e5] p-4 text-sm leading-[1.43] text-dfxGray-800">
          {translate(
            'screens/home',
            'After this, DFX can no longer open these imported wallets: {{names}}. Do you have their recovery words?',
            { names: props.importNames.join(', ') },
          )}
        </p>
      )}
      <p className={`mt-5 ${lead}`}>{t('You confirm one last time with this passkey.')}</p>
      <label className="mt-5 flex items-start gap-3 rounded-[16px] bg-dfxGray-300 px-4 py-3 text-base leading-[1.5]">
        <input
          type="checkbox"
          className="h-[22px] w-[22px] shrink-0 accent-dfxBlue-800"
          checked={props.acknowledged}
          onChange={(event) => props.onAcknowledged(event.target.checked)}
        />
        {t('I understand that this cannot be undone.')}
      </label>
      {/* On a page the two stand below each other, the main button first; in the sheet it stands at the right. */}
      <div className={page ? 'passkey-step-actions grid gap-2' : 'mt-5 grid grid-cols-[1fr_1.4fr] gap-2'}>
        {page ? [block, cancel] : [cancel, block]}
      </div>
    </PasskeySheet>
  );
}
