import type { ApiError } from '@dfx.swiss/react';
import {
  Form,
  SpinnerSize,
  StyledButton,
  StyledButtonWidth,
  StyledDropdown,
  StyledInput,
  StyledLoadingSpinner,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { ConfirmDialog } from 'src/components/confirm-dialog';
import { ErrorHint } from 'src/components/error-hint';
import { useLayoutContext } from 'src/contexts/layout.context';
import { useSessionUser } from 'src/contexts/session-user.context';
import { useSettingsContext } from 'src/contexts/settings.context';
import {
  AssignableBankTxTypes,
  AssignBankTxDto,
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

// The outcome of the last mail resend, shown in the row of its credit.
interface ResendFeedback {
  id: number;
  ok: boolean;
  message: string;
}

const BUY_CRYPTO = 'BuyCrypto';

// The answers of PUT bankTx/:id/unassignedMail (DFXswiss/backend#7140) whose status alone names what happened, each as a
// sentence staff can act on: 404 unknown credit or switch off; 409 not bound, no link to issue, or a mail was sent a
// moment ago; 500 failed with an unknown outcome; 503 the mail provider refused. A 400 has several reasons (the account
// has no mail address, the clerk of the session has no verified name), so it shows the API's own message: the app reads
// no meaning out of an error text.
const ResendErrorMessages: Record<number, string> = {
  404: 'This credit was not found, or resending the mail is switched off.',
  409: 'The mail was not resent: the credit is no longer bound to this customer or no link can be issued for it, or the customer has just been sent a mail.',
  500: 'The resend failed and its outcome is unknown: the customer may have received the mail. Check the list before trying again.',
  503: 'The mail provider refused the mail, so nothing was sent. Please try again later.',
};

const headerClass = 'px-3 py-2 text-sm font-semibold text-dfxBlue-800';
const cellClass = 'px-3 py-2 text-sm text-dfxBlue-800 align-top';

export default function ComplianceBankTxUnassignedScreen(): JSX.Element {
  useSupportStaffGuard();

  const { translate } = useSettingsContext();
  // Staff never assign a customer's payment to a buy route here: the customer confirms an unassigned credit himself
  // through the unassigned-transaction mail. What stays is the admin type assignment of PUT bankTx/:id, which the API
  // grants in the capabilities of the session's user (canAssignBankTx); without it the list stays read-only.
  const { user: staffUser } = useSessionUser();
  const canAssign = staffSessionCapabilities(staffUser).canAssignBankTx;
  const { getUnassignedBankTx, assignBankTx, resendUnassignedTxMail } = useBankTxAssignment();
  const { rootRef } = useLayoutContext();
  const { navigate } = useNavigation();

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [data, setData] = useState<UnassignedBankTx[]>([]);
  const [expandedId, setExpandedId] = useState<number>();
  const [isSaving, setIsSaving] = useState(false);
  const [assignError, setAssignError] = useState<string>();
  // The credit whose mail resend waits for the confirmation of the dialog, the running resend and its outcome.
  const [resendId, setResendId] = useState<number>();
  const [isResending, setIsResending] = useState(false);
  const [resendFeedback, setResendFeedback] = useState<ResendFeedback>();

  const {
    control: assignControl,
    formState: { errors: assignErrors },
    watch: watchAssign,
    reset: resetAssignForm,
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
  const loadData = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    setError(undefined);

    return getUnassignedBankTx()
      .then(setData)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setIsLoading(false));
  }, [getUnassignedBankTx]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function openAssignForm(entry: UnassignedBankTx): void {
    setExpandedId(entry.id);
    setAssignError(undefined);
    resetAssignForm({ type: '', buyId: '' });
  }

  function canSubmitAssign(): boolean {
    if (!selectedType) return false;
    if (selectedType === BUY_CRYPTO) return selectedBuyId.trim() !== '';
    return true;
  }

  // Only reachable through the save button, which stays disabled until `canSubmitAssign` holds -
  // so a type is always selected by the time this runs.
  async function handleAssign(id: number): Promise<void> {
    const dto: AssignBankTxDto = { type: selectedType };
    const buyIdTrimmed = selectedBuyId.trim();
    if (buyIdTrimmed !== '') {
      // Validate the text before converting: Number() is lossy, so '1.0000000000000001' would
      // silently become 1 and an oversized value would land on a different id than typed. Rejecting
      // here also tells the user which field is wrong, instead of surfacing a bare API 400.
      const parsedBuyId = /^\d+$/.test(buyIdTrimmed) ? Number(buyIdTrimmed) : Number.NaN;
      if (!Number.isSafeInteger(parsedBuyId)) {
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
    if (e instanceof Error) return e.message;
    return apiError?.message ?? String(e);
  }

  // Only reachable from the dialog, which opens only for a row whose resend the API allows.
  async function handleResend(): Promise<void> {
    const id = resendId as number;
    setIsResending(true);
    setResendFeedback(undefined);

    try {
      await resendUnassignedTxMail(id);
      setResendFeedback({ id, ok: true, message: translate('screens/compliance', 'Mail sent again.') });
      setResendId(undefined);
      await loadData();
    } catch (e: unknown) {
      setResendFeedback({ id, ok: false, message: resendErrorMessage(e) });
      setResendId(undefined);
      // a refusal may follow a change of the credit (no longer bound, mailed meanwhile), and a failure may have mailed
      // after all: the list shows the state the API has now, and the feedback stays in the row
      await loadData();
    } finally {
      setIsResending(false);
    }
  }

  // Who the credit waits for, whether staff bound it, the last mail and the resend the API allows.
  function renderConfirmation(entry: UnassignedBankTx): JSX.Element {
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
          <span
            role="status"
            className={`text-xs ${feedback.ok ? 'text-dfxBlue-800' : 'text-dfxRed-100'}`}
            data-testid="resend-feedback"
          >
            {feedback.message}
          </span>
        )}
      </div>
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
        <ErrorHint message={error} />
      </StyledVerticalStack>
    );
  }

  // The assign column only exists when `canAssign`, and the editing row below is rendered under the
  // same condition - so the span always covers the nine-column layout.
  const assignRowColSpan = 9;

  return (
    <StyledVerticalStack gap={6} full>
      {data.length === 0 ? (
        <div className="text-center text-dfxGray-700 py-8">
          {translate('screens/compliance', 'No unassigned bank transactions')}
        </div>
      ) : (
        <div className="w-full overflow-x-auto">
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
                                setAssignError(undefined);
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
                              <StyledInput
                                name="buyId"
                                type="number"
                                label={translate('screens/compliance', 'Buy ID')}
                                placeholder={translate('screens/compliance', 'Buy ID')}
                                full
                                smallLabel
                              />
                              {assignError && <ErrorHint message={assignError} />}
                              <StyledButton
                                label={translate('general/actions', 'Save')}
                                onClick={() => handleAssign(entry.id)}
                                width={StyledButtonWidth.FULL}
                                disabled={!canSubmitAssign() || isSaving}
                                isLoading={isSaving}
                              />
                            </div>
                          </Form>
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
    </StyledVerticalStack>
  );
}
