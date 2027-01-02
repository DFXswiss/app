import { ApiError, Utils, Validations } from '@dfx.swiss/react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useFirstMail } from './first-mail.hook';
import { useMailPrefill } from './kyc-prefill.hook';
import { useMergedAccount } from './merged-account.hook';

interface FormData {
  email: string;
}

/** The steps that set the account's first e-mail address: entry, confirmation, and what the API says to it. */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useMailEdit(onSubmit: (email?: string) => void, isOptional: boolean) {
  // the mail of a link only pre-fills the field; the customer saves it (SEC-082)
  const mail = useMailPrefill();
  const {
    control,
    handleSubmit,
    formState: { isValid, errors },
  } = useForm<FormData>({ mode: 'onTouched', defaultValues: { email: mail } });
  const { saveFirstMail, isSaving: isUserUpdating } = useFirstMail();
  const { handleMergedError } = useMergedAccount();

  const [showConfirmation, setShowConfirmation] = useState(false);
  const [pendingEmail, setPendingEmail] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  const [showLinkHint, setShowLinkHint] = useState(false);
  const [showAccountHint, setShowAccountHint] = useState(false);
  const [error, setError] = useState<string>();

  function showMailConfirmation({ email }: FormData): void {
    setError(undefined);
    if (!email || email.length === 0) return onSubmit(email);
    setPendingEmail(email);
    setShowConfirmation(true);
  }

  async function saveUser(email: string): Promise<void> {
    setError(undefined);
    setShowLinkHint(false);
    setShowAccountHint(false);
    setIsSaving(true);

    return saveFirstMail(email)
      .then(({ outcome, error: refusal }) => {
        if (outcome === 'saved') return onSubmit(email);
        if (outcome === 'merged') return void handleMergedError(refusal as ApiError);

        // the merge mail is already out; retrying only sends another one
        if (outcome === 'merge') return setShowLinkHint(true);

        // another account has the address and cannot be merged (ACCOUNT_EXISTS): the confirmation shows the DFX API's
        // message, as for every refusal of its own kind
        if (outcome === 'taken') return setError((refusal as ApiError).message);

        // This step can only set a FIRST address: changing one needs 2FA plus a code this component
        // cannot collect. Its own screen, not ErrorHint, because retrying can never succeed.
        setShowAccountHint(true);
      })
      .catch((e: ApiError) => setError(e.message))
      .finally(() => setIsSaving(false));
  }

  const rules = Utils.createRules({
    email: [!isOptional && Validations.Required, Validations.Mail],
  });

  return {
    control,
    errors,
    isValid,
    rules,
    onEnter: handleSubmit(showMailConfirmation),
    isUserUpdating,
    isSaving,
    error,
    // the address to confirm, once one was entered
    pendingEmail: showConfirmation ? pendingEmail : undefined,
    onChange: () => {
      setError(undefined);
      setShowConfirmation(false);
    },
    saveUser,
    showLinkHint,
    showAccountHint,
  };
}
