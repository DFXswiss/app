import type { ApiError } from '@dfx.swiss/react';
import {
  Form,
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledDropdown,
  StyledInput,
  StyledLoadingSpinner,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import {
  assignmentSentence,
  AssignmentWarnings,
  BankTxAssignmentPreviewPanel,
  BUY_CRYPTO,
  candidateReasonText,
  isAssignmentSaveable,
  isPreviewOf,
} from 'src/components/compliance/bank-tx-assignment-preview';
import { ConfirmDialog } from 'src/components/confirm-dialog';
import { ErrorHint } from 'src/components/error-hint';
import { useLayoutContext } from 'src/contexts/layout.context';
import { useSessionUser } from 'src/contexts/session-user.context';
import { useSettingsContext } from 'src/contexts/settings.context';
import {
  AssignableBankTxTypes,
  AssignBankTxDto,
  BankTxAssignmentPreview,
  UnassignedBankTx,
  useBankTxAssignment,
} from 'src/hooks/bank-tx-assignment.hook';
import { useSupportStaffGuard } from 'src/hooks/guard.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useNavigation } from 'src/hooks/navigation.hook';
import { staffSessionCapabilities } from 'src/util/staff-action-capability.util';
import { formatSwissDate } from 'src/util/utils';

interface AssignFormData {
  type: string;
  buyId: string;
}

// The outcome of the last mail resend: in the row of its credit while the list holds it, otherwise above the list, named with its bank transaction.
interface ResendFeedback {
  id: number;
  ok: boolean;
  message: string;
}

// The check of the assignment the open form names (GET bankTx/:id/assignmentPreview). Each check is an object of its own:
// an answer is taken only while its check is still the current one, so a late answer of a check that an edit, another row
// or a newer check replaced changes nothing. Without `preview` and `error` it is still running. A confirmation belongs to
// one check as well and ends with it.
interface AssignmentCheck {
  id: number;
  form: AssignFormData;
  preview?: BankTxAssignmentPreview;
  error?: string;
}

// What became of a save the API refused because the assignment changed since its check (409): nothing was saved.
interface AssignNotice {
  id: number;
  message: string;
}

// The refusals of PUT bankTx/:id/unassignedMail (DFXswiss/backend#7140) whose status alone names what
// happened, each as a sentence staff can act on: 404 unknown credit or switch off; 409 the credit is no longer unassigned
// (already assigned) or a debit, bound to no account, or the owner rule no longer names the bound account. A 400 has
// several reasons (the account has no mail address, the clerk of the session has no verified name), so it shows the
// API's own message: the app reads no meaning out of an error text. A refusal queues nothing.
const ResendErrorMessages: Record<number, string> = {
  404: 'This credit was not found, or resending the mail is switched off.',
  409: 'The mail was not resent: the credit was already assigned, or it is no longer bound to this customer.',
};

function apiErrorText(e: unknown): string {
  return e instanceof Error ? e.message : ((e as ApiError | undefined)?.message ?? String(e));
}

// A buy ID as typed: the text is validated before it is converted, because Number() is lossy: '1.0000000000000001' would
// silently become 1 and an oversized value would land on a different id than typed.
function parseBuyId(text: string): number | undefined {
  const id = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  return Number.isSafeInteger(id) ? id : undefined;
}

const headerClass = 'px-3 py-2 text-sm font-semibold text-dfxBlue-800';
const cellClass = 'px-3 py-2 text-sm text-dfxBlue-800 align-top';

export default function ComplianceBankTxUnassignedScreen(): JSX.Element {
  useSupportStaffGuard();

  const { translate } = useSettingsContext();
  // Staff never assign a customer's payment to a buy route here: the customer confirms an unassigned credit himself
  // through the unassigned-transaction mail. What stays is the admin type assignment of PUT bankTx/:id, which the API
  // grants in the capabilities of the session's user (canAssignBankTx); without it the list stays read-only.
  const { user: staffUser, session } = useSessionUser();
  const { canAssignBankTx: canAssign, canPreviewBankTxAssignment } = staffSessionCapabilities(staffUser);
  // Whether the API checks an assignment before it is saved. Then the admin sees what it does and to whom and confirms
  // exactly that; without the signal the form saves the type and the buy ID as typed, as before.
  const canPreview = canAssign && canPreviewBankTxAssignment;
  const { getUnassignedBankTx, getAssignmentPreview, assignBankTx, resendUnassignedTxMail } = useBankTxAssignment();
  const { rootRef } = useLayoutContext();
  const { navigate } = useNavigation();

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [data, setData] = useState<UnassignedBankTx[]>([]);
  const [expandedId, setExpandedId] = useState<number>();
  const [isSaving, setIsSaving] = useState(false);
  const [assignError, setAssignError] = useState<string>();
  // The check of the open form, the check whose preview waits for its confirmation, and the notice of a save refused by a
  // change since. `currentCheck` is the check of this moment, also for an answer or a handler of an earlier render.
  const [check, setCheck] = useState<AssignmentCheck>();
  const currentCheck = useRef<AssignmentCheck>();
  const [confirming, setConfirming] = useState<AssignmentCheck>();
  const [assignNotice, setAssignNotice] = useState<AssignNotice>();
  // What the session of this moment is granted: a new object whenever the session or a capability changes, so an answer
  // that arrives after a change is told from one that belongs to the current session.
  const grant = useRef({ canPreview });
  const preview = check?.preview;
  // The credit whose mail resend waits for the confirmation of the dialog, the running resend and its outcome.
  const [resendId, setResendId] = useState<number>();
  const [isResending, setIsResending] = useState(false);
  const [resendFeedback, setResendFeedback] = useState<ResendFeedback>();

  const {
    control: assignControl,
    formState: { errors: assignErrors },
    watch: watchAssign,
    reset: resetAssignForm,
    getValues: getAssignValues,
  } = useForm<AssignFormData>({ defaultValues: { type: '', buyId: '' } });

  const selectedType = watchAssign('type');
  const selectedBuyId = watchAssign('buyId');

  // Full width: the table has many columns, and the default content width made it scroll sideways.
  useLayoutOptions({
    title: translate('screens/compliance', 'Unassigned Bank Transactions'),
    backButton: true,
    noMaxWidth: true,
  });

  // Returns a promise so the save path can await the refresh before releasing the row lock -
  // otherwise the just-assigned row stays clickable while the reload is still in flight and could
  // be assigned a second time.
  // It answers the entries it loaded, nothing when the load failed.
  const loadData = useCallback(async (): Promise<UnassignedBankTx[] | undefined> => {
    setIsLoading(true);
    setError(undefined);

    return getUnassignedBankTx()
      .then((entries) => {
        setData(entries);
        return entries;
      })
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        return undefined;
      })
      .finally(() => setIsLoading(false));
  }, [getUnassignedBankTx]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // The only way a check begins, gets its answer or ends: whatever was being confirmed belonged to the check before.
  function replaceCheck(next: AssignmentCheck | undefined): void {
    currentCheck.current = next;
    setCheck(next);
    setConfirming(undefined);
  }

  // Another session or another grant: the preview with its customer, its token and its confirmation belonged to the one
  // before and go before the next paint, together with the form they were asked from.
  useLayoutEffect(() => {
    if (grant.current.canPreview) setExpandedId(undefined);
    grant.current = { canPreview };
    replaceCheck(undefined);
    setAssignNotice(undefined);
  }, [session, canAssign, canPreview]);

  // An edit of the type or the buy ID discards the check with its preview and token, also when the old value comes back.
  // While the check still runs, the notice of a refused save stays: no answer has shown yet what changed.
  useEffect(() => {
    if (!check || (check.form.type === selectedType && check.form.buyId === selectedBuyId)) return;
    if (check.preview || check.error != null) setAssignNotice(undefined);
    replaceCheck(undefined);
  }, [check, selectedType, selectedBuyId]);

  function resetAssignment(): void {
    setAssignError(undefined);
    replaceCheck(undefined);
    setAssignNotice(undefined);
  }

  function openAssignForm(entry: UnassignedBankTx): void {
    setExpandedId(entry.id);
    resetAssignment();
    resetAssignForm({ type: '', buyId: '' });
  }

  // Asks the API what the assignment in the form does and to whom. Nothing is saved.
  async function checkAssignment(id: number, form: AssignFormData): Promise<void> {
    const isBuyCrypto = form.type === BUY_CRYPTO;
    const buyId = isBuyCrypto ? parseBuyId(form.buyId.trim()) : undefined;
    setAssignError(undefined);
    if (isBuyCrypto && buyId == null) {
      replaceCheck(undefined);
      setAssignError(translate('screens/compliance', 'Buy ID must be a whole number'));
      return;
    }

    const started: AssignmentCheck = { id, form: { ...form } };
    const finish = (result: Pick<AssignmentCheck, 'preview' | 'error'>) => {
      if (currentCheck.current === started) replaceCheck({ ...started, ...result });
    };
    replaceCheck(started);

    try {
      const answer: unknown = await getAssignmentPreview(id, form.type, buyId);
      finish(
        isPreviewOf(answer, id, form.type, buyId)
          ? { preview: answer }
          : { error: translate('screens/compliance', 'The answer of the check does not fit this assignment.') },
      );
    } catch (e: unknown) {
      finish({ error: apiErrorText(e) });
    }
  }

  // Only from the admin's click: fills the suggested route into the form, which is then checked like a typed one.
  function takeOverSuggestion(id: number, buyId: number): void {
    const form = { type: BUY_CRYPTO, buyId: String(buyId) };
    setAssignNotice(undefined);
    resetAssignForm(form);
    void checkAssignment(id, form);
  }

  // Sends exactly what the dialog showed, and only while that check is still the current one, may be saved (no refusal, a
  // token) and the session may still preview an assignment; otherwise nothing is sent. An answer that arrives after the
  // session or its grant changed closes no form and shows no message; the list still shows what was saved.
  async function handleConfirmedAssign(confirmed: AssignmentCheck): Promise<void> {
    const { id, preview: shown } = confirmed;
    const granted = grant.current;
    if (!granted.canPreview || currentCheck.current !== confirmed || !shown || !isAssignmentSaveable(shown)) return;

    setIsSaving(true);

    try {
      await assignBankTx(id, {
        type: shown.type,
        ...(shown.buy && { buyId: shown.buy.id }),
        previewToken: shown.previewToken,
      });
      if (grant.current === granted) {
        setExpandedId(undefined);
        resetAssignment();
      }
      await loadData();
    } catch (e: unknown) {
      if (grant.current !== granted) return;
      // the confirmed preview is used up, whatever went wrong: saving again needs a new check and a new confirmation
      if ((e as ApiError | undefined)?.statusCode === 409) {
        await handleChangedAssignment(id);
      } else {
        resetAssignment();
        setAssignError(
          `${translate('screens/compliance', 'The server did not confirm the assignment. Check it again before you save.')} ${apiErrorText(e)}`,
        );
      }
    } finally {
      setIsSaving(false);
    }
  }

  // The API saved nothing: the credit, the route or its customer changed since the check, or another admin was faster.
  // The reloaded list says which: a credit it no longer holds was assigned meanwhile, any other is checked again. The
  // dialog stays in front of the form until the list is back, so the form still holds what was confirmed.
  async function handleChangedAssignment(id: number): Promise<void> {
    const granted = grant.current;
    const entries = await loadData();
    if (grant.current !== granted) return;
    resetAssignment();
    const isStillListed = entries?.some((entry) => entry.id === id);
    if (entries && !isStillListed) setExpandedId(undefined);

    setAssignNotice({
      id,
      message: translate(
        'screens/compliance',
        !entries
          ? 'Nothing was saved: the assignment changed since the check.'
          : isStillListed
            ? 'Nothing was saved: the assignment changed since the check. Look at the new check and confirm again.'
            : 'Nothing was saved: the credit was assigned meanwhile.',
      ),
    });
    if (isStillListed) await checkAssignment(id, getAssignValues());
  }

  function canSubmitAssign(): boolean {
    if (!selectedType) return false;
    if (selectedType === BUY_CRYPTO) return selectedBuyId.trim() !== '';
    return true;
  }

  // Only reachable through the save button, which stays disabled until `canSubmitAssign` holds -
  // so a type is always selected by the time this runs. It saves as typed, without a token, so it sends nothing once the
  // session may preview an assignment.
  async function handleAssign(id: number): Promise<void> {
    if (grant.current.canPreview) return;

    const dto: AssignBankTxDto = { type: selectedType };
    const buyIdTrimmed = selectedBuyId.trim();
    if (buyIdTrimmed !== '') {
      // Rejecting here tells the user which field is wrong, instead of surfacing a bare API 400.
      const parsedBuyId = parseBuyId(buyIdTrimmed);
      if (parsedBuyId == null) {
        setAssignError(translate('screens/compliance', 'Buy ID must be a whole number'));
        return;
      }

      dto.buyId = parsedBuyId;
    }

    setIsSaving(true);
    setAssignError(undefined);

    try {
      await assignBankTx(id, dto);
      setExpandedId(undefined);
      await loadData();
    } catch (e: unknown) {
      setAssignError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsSaving(false);
    }
  }

  function resendErrorMessage(e: unknown): string {
    const apiError = e as ApiError | undefined;
    const known = ResendErrorMessages[apiError?.statusCode ?? 0];
    if (known) return translate('screens/compliance', known);
    return apiErrorText(e);
  }

  // Only reachable from the dialog, which opens only for a row whose resend the API allows.
  async function handleResend(): Promise<void> {
    const id = resendId as number;
    setIsResending(true);
    setResendFeedback(undefined);

    try {
      await resendUnassignedTxMail(id);
      // the API accepts the order (202) and a job sends the mail; the mail date of the row changes once it has run
      setResendFeedback({ id, ok: true, message: translate('screens/compliance', 'The mail will be sent shortly.') });
      setResendId(undefined);
      await loadData();
    } catch (e: unknown) {
      setResendFeedback({ id, ok: false, message: resendErrorMessage(e) });
      setResendId(undefined);
      // a refusal may follow a change of the credit (assigned or no longer bound meanwhile): the list shows the state
      // the API has now. The feedback shows in the credit's row while the list holds it, else above the list (see
      // renderFeedbackLine), so it is never lost when the credit left the list or the reload failed
      await loadData();
    } finally {
      setIsResending(false);
    }
  }

  function feedbackClass(feedback: ResendFeedback): string {
    return feedback.ok ? 'text-dfxBlue-800' : 'text-dfxRed-100';
  }

  // The outcome of the last resend above the list, named with its credit, whenever its row is not shown: the reload no
  // longer returned the credit (assigned meanwhile, gone), returned no credit at all, or failed (`showsTable` false).
  function renderFeedbackLine(showsTable: boolean): JSX.Element | null {
    if (!resendFeedback) return null;
    if (showsTable && data.some((entry) => entry.id === resendFeedback.id)) return null;

    return (
      <div role="status" className={`text-sm text-left ${feedbackClass(resendFeedback)}`} data-testid="resend-feedback">
        {translate('screens/compliance', 'Bank transaction {{id}}', { id: resendFeedback.id })}:{' '}
        {resendFeedback.message}
      </div>
    );
  }

  // Whether the answer carries the fields of the customer confirmation (DFXswiss/backend#7140), which an API that has them
  // always sends as booleans. An API without them says nothing about the binding or the mail, so the app states nothing
  // ("No app pull request waits for the backend", CONTRIBUTING.md): no binding, no mail date, no resend.
  function hasConfirmationFields(entry: UnassignedBankTx): boolean {
    return typeof entry.boundByStaff === 'boolean' || typeof entry.mailResendAllowed === 'boolean';
  }

  // Who the credit waits for, whether staff bound it, the last mail and the resend the API allows.
  function renderConfirmation(entry: UnassignedBankTx): JSX.Element {
    if (!hasConfirmationFields(entry)) return <>-</>;

    const feedback = resendFeedback?.id === entry.id ? resendFeedback : undefined;

    return (
      <div className="flex flex-col items-start gap-1">
        {entry.boundUserDataId != null ? (
          <>
            <span>{translate('screens/compliance', 'Waits for customer confirmation')}</span>
            <button
              type="button"
              className="text-xs text-dfxBlue-800 underline hover:text-dfxBlue-400"
              onClick={() => navigate(`/compliance/user/${entry.boundUserDataId}`)}
            >
              {translate('screens/compliance', 'Customer')} #{entry.boundUserDataId}
            </button>
            {entry.boundByStaff && (
              <span className="text-xs text-dfxGray-700">{translate('screens/compliance', 'Bound by staff')}</span>
            )}
          </>
        ) : (
          <span className="text-dfxGray-700">{translate('screens/compliance', 'Not bound to a customer')}</span>
        )}
        <span className="text-xs text-dfxGray-700 whitespace-nowrap">
          {entry.mailSendDate
            ? translate('screens/compliance', 'Mail sent {{date}}', { date: formatSwissDate(entry.mailSendDate) })
            : translate('screens/compliance', 'No mail sent yet')}
        </span>
        {entry.mailResendAllowed === true && (
          <button
            type="button"
            className="px-3 py-1.5 bg-white border border-dfxGray-400 text-dfxBlue-800 rounded-lg text-sm hover:bg-dfxGray-300 transition-colors disabled:opacity-50 whitespace-nowrap"
            disabled={isResending}
            onClick={() => {
              setResendFeedback(undefined);
              setResendId(entry.id);
            }}
          >
            {translate('screens/compliance', 'Resend mail')}
          </button>
        )}
        {feedback && (
          <span role="status" className={`text-xs ${feedbackClass(feedback)}`} data-testid="resend-feedback">
            {feedback.message}
          </span>
        )}
      </div>
    );
  }

  // The notice of a refused save above the list, named with its credit, whenever its form is not shown.
  function renderAssignNoticeLine(showsTable: boolean): JSX.Element | null {
    if (!assignNotice || (showsTable && expandedId === assignNotice.id)) return null;

    return (
      <div role="alert" className="text-sm text-left text-dfxRed-100" data-testid="assign-notice">
        {translate('screens/compliance', 'Bank transaction {{id}}', { id: assignNotice.id })}: {assignNotice.message}
      </div>
    );
  }

  // The API's suggestion for the credit: shown with its reason, taken over only by the admin's click.
  function renderSuggestion({ id, buyCandidateId, buyCandidateReason }: UnassignedBankTx): JSX.Element | null {
    if (buyCandidateId == null) return null;

    const reason = candidateReasonText(translate, buyCandidateReason);

    return (
      <div
        className="flex flex-col items-start gap-1 bg-white border border-dfxGray-400 rounded-lg px-3 py-2 text-sm text-left text-dfxBlue-800"
        data-testid="buy-suggestion"
      >
        <span className="font-semibold">
          {translate('screens/compliance', 'Suggested buy route: buy ID {{id}}', { id: buyCandidateId })}
        </span>
        {reason && <span className="text-xs text-dfxGray-800">{reason}</span>}
        <button
          type="button"
          className="px-3 py-1.5 bg-white border border-dfxGray-400 text-dfxBlue-800 rounded-lg text-sm hover:bg-dfxGray-300 transition-colors disabled:opacity-50"
          disabled={isSaving}
          onClick={() => takeOverSuggestion(id, buyCandidateId)}
        >
          {translate('screens/compliance', 'Use this suggestion')}
        </button>
      </div>
    );
  }

  // The answer of the check below the form: the preview with the button that opens the confirmation, or why there is none.
  function renderCheck(): JSX.Element | null {
    if (check?.error != null) {
      return (
        <div role="alert" className="text-sm text-left text-dfxRed-100" data-testid="assignment-check-failed">
          <p>
            {translate('screens/compliance', 'The assignment could not be checked, so it cannot be saved. Try again.')}
          </p>
          <p className="text-dfxGray-800">{check.error}</p>
        </div>
      );
    }
    if (!preview) return null;

    return (
      <>
        <BankTxAssignmentPreviewPanel
          preview={preview}
          onOpenCustomer={(userDataId) => navigate(`/compliance/user/${userDataId}`)}
        />
        <div className="max-w-md">
          <StyledButton
            label={translate('general/actions', 'Save')}
            onClick={() => setConfirming(check)}
            width={StyledButtonWidth.FULL}
            disabled={!isAssignmentSaveable(preview) || isSaving}
          />
        </div>
      </>
    );
  }

  if (isLoading && data.length === 0) {
    return (
      <StyledVerticalStack gap={6} full center>
        <StyledLoadingSpinner size={SpinnerSize.LG} />
      </StyledVerticalStack>
    );
  }

  if (error) {
    return (
      <StyledVerticalStack gap={6} full>
        {renderFeedbackLine(false)}
        {renderAssignNoticeLine(false)}
        <ErrorHint message={error} />
      </StyledVerticalStack>
    );
  }

  // The assign column only exists when `canAssign`, and the editing row below is rendered under the
  // same condition - so the span always covers the nine-column layout.
  const assignRowColSpan = 9;

  return (
    <StyledVerticalStack gap={6} full>
      {renderFeedbackLine(true)}
      {renderAssignNoticeLine(true)}
      {data.length === 0 ? (
        <div className="text-center text-dfxGray-700 py-8">
          {translate('screens/compliance', 'No unassigned bank transactions')}
        </div>
      ) : (
        // behind an open confirmation neither the form nor another row takes a click, a key or the focus
        <div className="w-full overflow-x-auto" inert={confirming != null}>
          <table className="w-full border-collapse bg-white rounded-lg shadow-sm">
            <thead>
              <tr className="bg-dfxGray-300">
                <th className={`${headerClass} text-right`}>{translate('screens/compliance', 'Id')}</th>
                <th className={`${headerClass} text-left`}>{translate('screens/compliance', 'Booking date')}</th>
                <th className={`${headerClass} text-right`}>{translate('screens/compliance', 'Amount')}</th>
                <th className={`${headerClass} text-left`}>{translate('screens/compliance', 'Direction')}</th>
                <th className={`${headerClass} text-left`}>{translate('screens/compliance', 'Sender')}</th>
                <th className={`${headerClass} text-left`}>{translate('screens/compliance', 'Remittance info')}</th>
                <th className={`${headerClass} text-left`}>{translate('screens/compliance', 'Type')}</th>
                <th className={`${headerClass} text-left`}>
                  {translate('screens/compliance', 'Customer confirmation')}
                </th>
                {canAssign && (
                  <th className={`${headerClass} text-left`}>{translate('screens/compliance', 'Assign')}</th>
                )}
              </tr>
            </thead>
            <tbody>
              {data.map((entry) => {
                const isExpanded = expandedId === entry.id;
                const isDebit = entry.creditDebitIndicator === 'DBIT';

                return (
                  <Fragment key={entry.id}>
                    <tr className="border-b border-dfxGray-300 transition-colors hover:bg-dfxGray-300">
                      <td className={`${cellClass} text-right`}>{entry.id}</td>
                      <td className={`${cellClass} text-left whitespace-nowrap`}>
                        {entry.bookingDate ? formatSwissDate(entry.bookingDate) : '-'}
                      </td>
                      <td className={`${cellClass} text-right whitespace-nowrap`}>
                        {entry.amount} {entry.currency}
                      </td>
                      <td
                        className={
                          isDebit
                            ? 'px-3 py-2 text-left text-sm font-semibold text-dfxRed-100 align-top'
                            : `${cellClass} text-left`
                        }
                      >
                        {entry.creditDebitIndicator ?? '-'}
                      </td>
                      <td className={`${cellClass} text-left`}>
                        <div>{entry.name ?? '-'}</div>
                        <div className="font-mono text-xs text-dfxGray-700 whitespace-nowrap">{entry.iban ?? '-'}</div>
                      </td>
                      <td className={`${cellClass} text-left whitespace-normal break-words min-w-[12rem]`}>
                        {entry.remittanceInfo ?? '-'}
                      </td>
                      <td className={`${cellClass} text-left`}>{entry.type}</td>
                      <td className={`${cellClass} text-left`}>{renderConfirmation(entry)}</td>
                      {canAssign && (
                        <td className="px-3 py-2 text-left text-sm align-top">
                          <button
                            className="px-3 py-1.5 bg-white border border-dfxGray-400 text-dfxBlue-800 rounded-lg text-sm hover:bg-dfxGray-300 transition-colors disabled:opacity-50"
                            // Locked while a save is in flight: all rows share one form instance and
                            // one expandedId, so switching rows mid-save would apply that save's
                            // outcome - closing the form, or showing its error - to the wrong row.
                            disabled={isSaving}
                            onClick={() => {
                              if (isExpanded) {
                                setExpandedId(undefined);
                                resetAssignment();
                              } else {
                                openAssignForm(entry);
                              }
                            }}
                          >
                            {isExpanded
                              ? translate('general/actions', 'Cancel')
                              : translate('screens/compliance', 'Assign')}
                          </button>
                        </td>
                      )}
                    </tr>
                    {canAssign && isExpanded && (
                      <tr className="border-b border-dfxGray-300 bg-dfxGray-300/40">
                        <td colSpan={assignRowColSpan} className="px-4 py-4">
                          <Form control={assignControl} errors={assignErrors}>
                            <div className="flex flex-col gap-3 max-w-md">
                              {canPreview && renderSuggestion(entry)}
                              <StyledDropdown<string>
                                rootRef={rootRef}
                                name="type"
                                label={translate('screens/compliance', 'Type')}
                                placeholder={translate('general/actions', 'Select') + '...'}
                                items={AssignableBankTxTypes}
                                labelFunc={(item) => item}
                                full
                                smallLabel
                              />
                              {/* with the check only the type that takes a buy ID asks for one */}
                              {(!canPreview || selectedType === BUY_CRYPTO) && (
                                <StyledInput
                                  name="buyId"
                                  type="number"
                                  label={translate('screens/compliance', 'Buy ID')}
                                  placeholder={translate('screens/compliance', 'Buy ID')}
                                  full
                                  smallLabel
                                />
                              )}
                              {assignError && <ErrorHint message={assignError} />}
                              {canPreview ? (
                                <StyledButton
                                  label={translate('screens/compliance', 'Check assignment')}
                                  onClick={() => {
                                    setAssignNotice(undefined);
                                    void checkAssignment(entry.id, getAssignValues());
                                  }}
                                  width={StyledButtonWidth.FULL}
                                  color={preview ? StyledButtonColor.STURDY_WHITE : StyledButtonColor.BLUE}
                                  disabled={!canSubmitAssign() || isSaving}
                                  isLoading={check != null && !preview && check.error == null}
                                />
                              ) : (
                                <StyledButton
                                  label={translate('general/actions', 'Save')}
                                  onClick={() => handleAssign(entry.id)}
                                  width={StyledButtonWidth.FULL}
                                  disabled={!canSubmitAssign() || isSaving}
                                  isLoading={isSaving}
                                />
                              )}
                            </div>
                          </Form>
                          {canPreview && (
                            <div className="flex flex-col gap-3 mt-3">
                              {assignNotice && (
                                <div
                                  role="alert"
                                  className="text-sm text-left text-dfxRed-100"
                                  data-testid="assign-notice"
                                >
                                  {assignNotice.message}
                                </div>
                              )}
                              {renderCheck()}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ConfirmDialog
        isOpen={resendId != null}
        title={translate('screens/compliance', 'Resend the mail?')}
        message={translate(
          'screens/compliance',
          'The customer receives the mail about the unassigned transaction again, with a new link. The link of the earlier mail stops working.',
        )}
        confirmLabel={translate('screens/compliance', 'Resend mail')}
        isLoading={isResending}
        onConfirm={() => void handleResend()}
        onCancel={() => setResendId(undefined)}
      />
      {canPreview && confirming?.preview && (
        <ConfirmDialog
          isOpen
          title={translate('screens/compliance', 'Save this assignment?')}
          message={assignmentSentence(translate, confirming.preview)}
          confirmLabel={translate('general/actions', 'Save')}
          isLoading={isSaving}
          onConfirm={() => void handleConfirmedAssign(confirming)}
          onCancel={() => setConfirming(undefined)}
        >
          {confirming.preview.warnings.length > 0 && <AssignmentWarnings warnings={confirming.preview.warnings} />}
        </ConfirmDialog>
      )}
    </StyledVerticalStack>
  );
}
