import { useSettingsContext } from '../../../contexts/settings.context';
import PasskeySheet from './passkey-sheet';

export const REPLACE_SESSION_TITLE = 'Switch your DFX login?';
export const REPLACE_SESSION_TEXT =
  'You are signed in to DFX with another login on this device. If you continue, that login is signed out here and this wallet signs in with its own DFX account.';
export const REPLACE_SESSION_CANCEL_TEXT = 'If you cancel, you stay signed in as before.';

interface PasskeyReplaceSessionSheetProps {
  // Why the customer is asked: the wallet was not added to the account they chose (DfxAddRefused).
  notice?: string;
  onContinue: () => void;
  // Cancel, the X, Escape and a click beside the sheet: nothing is signed out and nothing is sent.
  onCancel: () => void;
}

// The question before the wallet's DFX sign-in replaces the live DFX session of another account on this device. It
// names neither that account's mail nor its address: the wallet shows nothing of another login. Only a wallet DFX does
// not know yet, over an account that may take it, gets a choice that names that account (passkey-account-choice-sheet.tsx).
export default function PasskeyReplaceSessionSheet({
  notice,
  onContinue,
  onCancel,
}: PasskeyReplaceSessionSheetProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const button =
    'min-h-[52px] rounded-[12px] px-4 text-base font-normal focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800';

  return (
    <PasskeySheet title={t(REPLACE_SESSION_TITLE)} onClose={onCancel}>
      {notice && (
        <p role="alert" className="mb-5 text-sm leading-[1.43] text-dfxRed-150">
          {t(notice)}
        </p>
      )}
      <p className="text-sm leading-[1.43] text-dfxGray-800">{t(REPLACE_SESSION_TEXT)}</p>
      <p className="mt-5 text-sm leading-[1.43] text-dfxGray-800">{t(REPLACE_SESSION_CANCEL_TEXT)}</p>
      <div className="mt-5 grid grid-cols-[1fr_1.4fr] gap-2">
        <button type="button" className={`${button} border border-dfxGray-500 bg-white`} onClick={onCancel}>
          {t('Cancel')}
        </button>
        <button type="button" className={`${button} bg-dfxBlue-800 text-white`} onClick={onContinue}>
          {t('Continue')}
        </button>
      </div>
    </PasskeySheet>
  );
}
