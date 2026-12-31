import { ApiError, Validations, useUser } from '@dfx.swiss/react';
import { useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../contexts/settings.context';
import { firstMailRefusal } from '../../hooks/first-mail.hook';
import type { WalletSupportActions } from '../home/wallet/passkey-desk';
import { useSendPageStep } from '../home/wallet/passkey-wallet-page';
import { endMailCheck, pendingMailCheck, startMailCheck, type MailCheckResult } from './support-memory';
import {
  SUPPORT_BUTTON,
  SUPPORT_BUTTON_SECOND,
  SUPPORT_CARD,
  SUPPORT_DANGER,
  SUPPORT_ERROR,
  SUPPORT_FIELD,
  SUPPORT_ICONS,
  SUPPORT_INPUT,
  SUPPORT_LABEL,
  SUPPORT_ROW,
  SUPPORT_ROW_TEXT,
  SupportFrame,
  SupportIcon,
} from './support-parts';

type MailStep = 'mail' | 'check' | 'merge';

// What the DFX API lets the account do on the page of a new ticket, from the capabilities of its GET /v2/user answer
// (CONTRIBUTING.md, "The single authority"; the SDK's user type has none): the form; the e-mail steps first (the
// address is missing and the account may set it); a note that it cannot (the address is missing and the account may
// not set it); anything else is not known, and the page fails closed.
export type TicketAccess = { kind: 'form'; mail: string } | { kind: 'mail' } | { kind: 'locked' } | { kind: 'unknown' };

export function ticketAccess(account: object | undefined): TicketAccess {
  const { mail, capabilities } = (account ?? {}) as {
    mail?: string;
    capabilities?: {
      canEditMail?: boolean;
      createSupportTicket?: { available?: boolean; missingPrerequisite?: string };
    };
  };
  const ticket = capabilities?.createSupportTicket;
  if (ticket?.available === true) return mail ? { kind: 'form', mail } : { kind: 'unknown' };
  if (ticket?.available === false && ticket.missingPrerequisite === 'Email') {
    return capabilities?.canEditMail === true ? { kind: 'mail' } : { kind: 'locked' };
  }
  return { kind: 'unknown' };
}

// The first e-mail address of the wallet's DFX account, on the page of a new ticket: the DFX API takes a ticket only
// from an account with an address, and answers it there. The steps: the address, its check, and when another DFX
// account has it, the confirmation through the mail the DFX API sent. Back at the top left returns to the step before;
// from the address to the list.
export default function SupportMail({
  actions,
  onDone,
}: {
  actions: WalletSupportActions;
  // The address the account has now: the one the DFX API answered after the merge mail. Without one the page reads the account
  // again and names the address it answers: after a save (the DFX API also takes an address the account cannot have
  // yet: with another address already it answers 202 and only sends a code to the new one), and when the account had
  // another address already.
  onDone: (mail?: string) => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  // The plain PUT of the address, not the user context's updateMail, which reads the account after it: the page reads
  // it once itself (SupportNew).
  const { getUser, updateMail } = useUser();
  const pageStep = useSendPageStep();
  // A check after the merge mail that a page before this one started (its new DFX sign-in mounted this page afresh):
  // this page continues on the step of the merge mail and shows its result.
  const [resumed] = useState(() => pendingMailCheck(actions.account));
  const [step, setStep] = useState<MailStep>(resumed ? 'merge' : 'mail');
  const [mail, setMail] = useState(resumed?.mail ?? '');
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(resumed !== undefined);
  // The last attempt failed (another refusal than the ones the steps show), the address belongs to another DFX account
  // that cannot be merged with this one, or the mail is not confirmed yet.
  const [failure, setFailure] = useState<'failed' | 'taken' | 'unconfirmed'>();
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    if (resumed) void settle(resumed.result);
    return () => {
      mounted.current = false;
      pageStep?.name(undefined);
      pageStep?.setBack(undefined);
      pageStep?.setBusy?.(false);
    };
  }, []);

  // While the address is saved or the merge mail is checked, the page holds its way back, so the answer of the step
  // (a refusal, the form, "not confirmed yet") is never left behind.
  useEffect(() => {
    pageStep?.setBusy?.(busy);
  }, [busy]);

  useEffect(() => {
    pageStep?.name(t(step === 'merge' ? 'Confirm e-mail' : 'E-mail address'));
    // From the address the way back is the page's own (the list); from a later step it is the step before.
    pageStep?.setBack(step === 'mail' ? undefined : () => go(step === 'merge' ? 'check' : 'mail'));
  }, [step]);

  function go(next: MailStep): void {
    setFailure(undefined);
    setStep(next);
  }

  // The field is an e-mail input: the browser already drops the spaces around its value, so the address is taken as
  // it stands.
  function next(): void {
    if (!Validations.Mail.pattern.value.test(mail)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    go('check');
  }

  async function confirm(): Promise<void> {
    setBusy(true);
    setFailure(undefined);
    try {
      const outcome = await updateMail(mail).then(
        () => 'saved',
        (error: ApiError) => {
          const refusal = firstMailRefusal(error);
          if (refusal === undefined) throw error;
          return refusal;
        },
      );
      // A page that was left meanwhile reads no account again and opens no form.
      if (!mounted.current) return;
      // Saved: the page reads the account before it names an address (a 202 left the account's address as it was).
      if (outcome === 'saved') return onDone();
      if (outcome === 'merge') return go('merge');
      // Another account has the address and no merge mail was sent: trying again fails the same way, so the step says
      // so and Change leads to another address.
      if (outcome === 'taken') return setFailure('taken');
      if (outcome === 'exists') {
        // The account has an address already: the page reads it again and follows the DFX API's answer.
        return onDone();
      }
      // `merged`: the DFX API refused the session of the account (it was merged into another one). The SDK drops that
      // DFX session, and as develop's rule says the passkey wallet of this tab locks (wallet.context.tsx), so this page
      // is gone before it could show anything; after the passkey the page signs in again with the wallet's login
      // address and reads the account. The app's own mail screen would lead out of /wallet, so its step is not used.
      setFailure('failed');
    } catch {
      setFailure('failed');
    } finally {
      setBusy(false);
    }
  }

  // After the merge mail: the account the wallet signs in to may be another one now, so the wallet signs in again with
  // its login address, then reads the account. Once the DFX API takes a ticket from it the form follows. The new sign-in mounts the wallet's
  // page afresh: the check is kept in the page memory, and the page that shows then settles it.
  async function confirmed(): Promise<void> {
    setBusy(true);
    setFailure(undefined);
    const result = checkMail();
    startMailCheck(actions.account, mail, result);
    await settle(result);
  }

  async function checkMail(): Promise<MailCheckResult> {
    try {
      await actions.renewSignIn();
      // Done only once the DFX API takes a ticket from the account; while it still asks for the address, the mail is not
      // confirmed yet.
      const access = ticketAccess(await getUser());
      if (access.kind === 'form') return { mail: access.mail };
      return access.kind === 'mail' ? 'unconfirmed' : 'failed';
    } catch {
      return 'failed';
    }
  }

  // Shows the result of a check on this page; a page that is gone leaves it to the page that replaced it.
  async function settle(result: Promise<MailCheckResult>): Promise<void> {
    const outcome = await result;
    if (!mounted.current) return;
    endMailCheck(result);
    setBusy(false);
    if (typeof outcome === 'object') {
      // The account the address belonged to holds it now, and the wallet's address with it: the page names the address
      // the DFX API answered, not the one typed.
      return onDone(outcome.mail);
    }
    setFailure(outcome);
  }

  const failed = failure === 'failed' && (
    <div role="alert" className={`${SUPPORT_DANGER} mb-3`}>
      {t('That did not work. Please try again.')}
    </div>
  );

  const address = (
    <div className={SUPPORT_CARD}>
      <div className={SUPPORT_ROW}>
        <SupportIcon path={SUPPORT_ICONS.mail} />
        <span className={`${SUPPORT_ROW_TEXT} font-semibold [overflow-wrap:anywhere]`}>{mail}</span>
      </div>
    </div>
  );

  if (step === 'check') {
    return (
      <SupportFrame
        foot={
          <>
            {failed}
            {failure === 'taken' && (
              <div role="alert" className={`${SUPPORT_DANGER} mb-3`}>
                {t('This address belongs to another DFX account. Please use another address.')}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <button type="button" className={SUPPORT_BUTTON_SECOND} disabled={busy} onClick={() => go('mail')}>
                {translate('general/actions', 'Change')}
              </button>
              <button type="button" className={SUPPORT_BUTTON} disabled={busy} onClick={() => void confirm()}>
                {translate('general/actions', 'Confirm')}
              </button>
            </div>
          </>
        }
      >
        <p className="passkey-support-lead mb-4 text-dfxBlue-400">
          {translate('screens/kyc', 'Is this email address correct?')}
        </p>
        {address}
      </SupportFrame>
    );
  }

  if (step === 'merge') {
    return (
      <SupportFrame
        foot={
          <>
            {failed}
            {failure === 'unconfirmed' && (
              <div role="alert" className={`${SUPPORT_DANGER} mb-3`}>
                {t('Your e-mail address is not confirmed yet. Please click the link in our e-mail.')}
              </div>
            )}
            <button type="button" className={SUPPORT_BUTTON} disabled={busy} onClick={() => void confirmed()}>
              {t('I have confirmed')}
            </button>
          </>
        }
      >
        {address}
        <p className="passkey-support-lead mt-4 text-dfxBlue-400">
          {t(
            'There is already a DFX account for this address. We have just sent you an e-mail. Click the link in it and then come back here.',
          )}
        </p>
      </SupportFrame>
    );
  }

  return (
    <SupportFrame
      foot={
        <button type="button" className={SUPPORT_BUTTON} disabled={mail.trim().length === 0} onClick={next}>
          {translate('general/actions', 'Next')}
        </button>
      }
    >
      <p className="passkey-support-lead text-dfxBlue-400">
        {t('For a ticket we need your e-mail address. We will write to you there as soon as we have answered.')}
      </p>
      <div className={SUPPORT_FIELD}>
        <label htmlFor="wallet-support-mail" className={SUPPORT_LABEL}>
          {t('E-mail address')}
        </label>
        <input
          id="wallet-support-mail"
          type="email"
          autoComplete="email"
          className={`${SUPPORT_INPUT} min-h-[52px]`}
          placeholder={t('name@example.com')}
          value={mail}
          aria-invalid={invalid}
          aria-describedby={invalid ? 'wallet-support-mail-error' : undefined}
          onChange={(event) => setMail(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && mail.trim().length > 0) next();
          }}
        />
        {invalid && (
          <p id="wallet-support-mail-error" role="alert" className={SUPPORT_ERROR}>
            {t('Please enter a valid e-mail address.')}
          </p>
        )}
      </div>
    </SupportFrame>
  );
}
