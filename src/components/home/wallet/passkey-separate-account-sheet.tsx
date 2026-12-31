import type { JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { ACCOUNT_CHOICE_SEPARATE, ACCOUNT_CHOICE_SEPARATE_TEXT } from './passkey-account-choice-sheet';
import { REPLACE_SESSION_CANCEL_TEXT } from './passkey-replace-session-sheet';
import PasskeySheet from './passkey-sheet';

// The explanation where no other login is left that would be signed out.
export const SEPARATE_ACCOUNT_TEXT =
  'The wallet gets a DFX account of its own. You start there as a new customer, without the verification, limits and history of the other account.';

interface PasskeySeparateAccountSheetProps {
  // Why the wallet was not added to the account the customer chose.
  notice: string;
  // Another login is still signed in and would be signed out.
  replaces: boolean;
  onSeparate: () => void;
  // Cancel, the X, Escape and a click beside the sheet: nothing is signed in.
  onCancel: () => void;
}

// After an account did not take a wallet DFX does not know: the customer chose against a separate account, so the
// wallet opens one only after a click that names it. The dialog itself has the focus, so Enter confirms nothing.
export default function PasskeySeparateAccountSheet({
  notice,
  replaces,
  onSeparate,
  onCancel,
}: PasskeySeparateAccountSheetProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const button =
    'min-h-[52px] w-full rounded-[12px] border border-dfxGray-500 bg-white px-4 text-base font-normal focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800';

  return (
    <PasskeySheet title={t(ACCOUNT_CHOICE_SEPARATE)} onClose={onCancel}>
      <p role="alert" className="mb-5 text-sm leading-[1.43] text-dfxRed-150">
        {t(notice)}
      </p>
      <p className="text-sm leading-[1.43] text-dfxGray-800">
        {t(replaces ? ACCOUNT_CHOICE_SEPARATE_TEXT : SEPARATE_ACCOUNT_TEXT)}
      </p>
      {replaces && <p className="mt-5 text-sm leading-[1.43] text-dfxGray-800">{t(REPLACE_SESSION_CANCEL_TEXT)}</p>}
      <div className="mt-5 flex flex-col gap-3">
        <button type="button" className={button} onClick={onSeparate}>
          {t(ACCOUNT_CHOICE_SEPARATE)}
        </button>
        <button type="button" className={button} onClick={onCancel}>
          {t('Cancel')}
        </button>
      </div>
    </PasskeySheet>
  );
}
