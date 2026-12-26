import { ApiError, useUserContext } from '@dfx.swiss/react';
import { AccountErrorCode } from '../util/account-error-code';

// The first e-mail address of a DFX account, shared by the app's mail step (components/edit/mail.edit.tsx) and the
// passkey wallet's support pages (src/components/wallet-support/). The SDK sends it (PUT user mail); this hook only
// tells its answers apart, and each screen shows them in its own way.
//
// - saved: the DFX API took the address (HTTP 200, or 202 when the account had another address already and the new one
//   waits for its verification code). The address the account has is the one it answers when it is read again.
// - merge: another DFX account has this address. The DFX API sent a mail to it; once its link is confirmed the accounts
//   are merged (HTTP 409, code ACCOUNT_MERGE_REQUESTED). Asking again only sends another mail.
// - taken: another DFX account has this address and cannot be merged with this one; no mail was sent (HTTP 409, code
//   ACCOUNT_EXISTS). Asking again fails the same way: only another address helps.
// - exists: the account has an address already (TFA_REQUIRED: changing it needs 2FA and a code, which neither screen
//   collects).
// - merged: the account was merged into another one meanwhile and its session is no longer valid (HTTP 401 with
//   switchToCode).
export type FirstMailOutcome = 'saved' | 'merge' | 'taken' | 'exists' | 'merged';

export interface FirstMailResult {
  outcome: FirstMailOutcome;
  // The refusal the outcome was read from (all but saved).
  error?: ApiError;
}

// The outcome of a refusal, undefined for a refusal of any other kind (the screen shows its message). It is read from
// the DFX API's code alone (AccountErrorCode), never from the message text, as every screen of the app does.
export function firstMailRefusal(error: ApiError): Exclude<FirstMailOutcome, 'saved'> | undefined {
  if (error.statusCode === 401 && error.switchToCode) return 'merged';
  if (error.code === AccountErrorCode.ACCOUNT_MERGE_REQUESTED) return 'merge';
  if (error.code === AccountErrorCode.ACCOUNT_EXISTS) return 'taken';
  if (error.code === 'TFA_REQUIRED') return 'exists';
  return undefined;
}

export interface FirstMail {
  // Saves the address. A refusal of another kind is thrown as it came.
  saveFirstMail: (mail: string) => Promise<FirstMailResult>;
  isSaving: boolean;
}

export function useFirstMail(): FirstMail {
  const { updateMail, isUserUpdating } = useUserContext();

  async function saveFirstMail(mail: string): Promise<FirstMailResult> {
    try {
      await updateMail(mail);
      return { outcome: 'saved' };
    } catch (caught) {
      const error = caught as ApiError;
      const outcome = firstMailRefusal(error);
      if (outcome === undefined) throw error;
      return { outcome, error };
    }
  }

  return { saveFirstMail, isSaving: isUserUpdating };
}
