import { useId, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { REPLACE_SESSION_CANCEL_TEXT } from './passkey-replace-session-sheet';
import PasskeySheet from './passkey-sheet';

export const ACCOUNT_CHOICE_TITLE = 'Which DFX account should this wallet use?';
export const ACCOUNT_CHOICE_SIGNED_IN = 'You are signed in to DFX with this account:';
export const ACCOUNT_CHOICE_TEXT = 'DFX does not know this wallet yet. Choose where it belongs.';
export const ACCOUNT_CHOICE_ADD = 'Add to this account';
export const ACCOUNT_CHOICE_ADD_TEXT =
  'The wallet becomes part of the account you are signed in to. Its verification, limits and history stay and also apply to this wallet.';
export const ACCOUNT_CHOICE_SEPARATE = 'Open a separate account';
export const ACCOUNT_CHOICE_SEPARATE_TEXT =
  'The wallet gets a DFX account of its own. You start there as a new customer, without the verification, limits and history of the other account, and that account is signed out here.';

interface PasskeyAccountChoiceSheetProps {
  // The masked name of the signed-in account (accountHint of login-address.util.ts).
  account: string;
  // Why the customer is asked again: the choice before was not carried out.
  notice?: string;
  onAdd: () => void;
  onSeparate: () => void;
  // Cancel, the X, Escape and a click beside the sheet: nothing is signed in and the open account stays signed in.
  onCancel: () => void;
}

// The question before the first DFX sign-in of a wallet DFX does not know, over the live DFX session of another account
// that may take it. The two choices look alike and neither is chosen: the dialog itself has the focus, so Enter
// confirms nothing.
export default function PasskeyAccountChoiceSheet({
  account,
  notice,
  onAdd,
  onSeparate,
  onCancel,
}: PasskeyAccountChoiceSheetProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const id = useId();
  const focus =
    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800';

  const choice = (name: string, title: string, text: string, onClick: () => void) => (
    <button
      type="button"
      aria-labelledby={`${id}-${name}`}
      aria-describedby={`${id}-${name}-text`}
      className={`w-full rounded-[12px] border border-dfxGray-400 bg-white p-4 text-left text-dfxBlue-800 ${focus}`}
      onClick={onClick}
    >
      <span id={`${id}-${name}`} className="block text-base font-bold">
        {t(title)}
      </span>
      <span id={`${id}-${name}-text`} className="mt-1 block text-sm font-normal leading-[1.43] text-dfxGray-800">
        {t(text)}
      </span>
    </button>
  );

  return (
    <PasskeySheet title={t(ACCOUNT_CHOICE_TITLE)} onClose={onCancel}>
      {notice && (
        <p role="alert" className="mb-5 text-sm leading-[1.43] text-dfxRed-150">
          {t(notice)}
        </p>
      )}
      <p className="text-sm leading-[1.43] text-dfxGray-800">{t(ACCOUNT_CHOICE_SIGNED_IN)}</p>
      <p className="mt-1 break-all text-base font-bold" data-testid="passkey-account-hint">
        {account}
      </p>
      <p className="mt-3 text-sm leading-[1.43] text-dfxGray-800">{t(ACCOUNT_CHOICE_TEXT)}</p>
      <div className="mt-5 flex flex-col gap-3">
        {choice('add', ACCOUNT_CHOICE_ADD, ACCOUNT_CHOICE_ADD_TEXT, onAdd)}
        {choice('separate', ACCOUNT_CHOICE_SEPARATE, ACCOUNT_CHOICE_SEPARATE_TEXT, onSeparate)}
      </div>
      <p className="mt-5 text-sm leading-[1.43] text-dfxGray-800">{t(REPLACE_SESSION_CANCEL_TEXT)}</p>
      <button
        type="button"
        className={`mt-5 min-h-[52px] w-full rounded-[12px] border border-dfxGray-500 bg-white px-4 text-base font-normal ${focus}`}
        onClick={onCancel}
      >
        {t('Cancel')}
      </button>
    </PasskeySheet>
  );
}
