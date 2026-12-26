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
import { BankTxRoutePicker } from 'src/components/compliance/bank-tx-route-picker';
import { ErrorHint } from 'src/components/error-hint';
import { useLayoutContext } from 'src/contexts/layout.context';
import { useSessionUser } from 'src/contexts/session-user.context';
import { useSettingsContext } from 'src/contexts/settings.context';
import {
  AssignableBankTxTypes,
  AssignBankTxDto,
  BuyCandidateReason,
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

const BUY_CRYPTO = 'BuyCrypto';

const ReasonLabels: Record<BuyCandidateReason, string> = {
  Code: 'Code in reference',
  Iban: 'Sender IBAN',
  IbanNearCode: 'Sender IBAN, similar code',
};

const headerClass = 'px-3 py-2 text-sm font-semibold text-dfxBlue-800';
const cellClass = 'px-3 py-2 text-sm text-dfxBlue-800 align-top';

export default function ComplianceBankTxUnassignedScreen(): JSX.Element {
  useSupportStaffGuard();

  const { translate } = useSettingsContext();
  // The API decides both assignments (capabilities of the session's user): the buy assignment of PUT bankTx/:id/assign
  // (Support and above, while its switch bankTxStaffAssignment is on) and every other type through PUT bankTx/:id
  // (Admin). Without them the list stays read-only.
  const { user: staffUser } = useSessionUser();
  const capabilities = staffSessionCapabilities(staffUser);
  const { navigate } = useNavigation();
  const staffAssign = capabilities.canAssignBankTxToBuy;
  const isAdmin = capabilities.canAssignBankTx;
  const canAssign = isAdmin || staffAssign;
  const assignableTypes = isAdmin ? AssignableBankTxTypes : [BUY_CRYPTO];
  const { getUnassignedBankTx, assignBankTx, assignBankTxToBuy } = useBankTxAssignment();
  const { rootRef } = useLayoutContext();

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [data, setData] = useState<UnassignedBankTx[]>([]);
  const [expandedId, setExpandedId] = useState<number>();
  const [isSaving, setIsSaving] = useState(false);
  const [assignError, setAssignError] = useState<string>();

  const {
    control: assignControl,
    formState: { errors: assignErrors },
    watch: watchAssign,
    reset: resetAssignForm,
    setValue: setAssignValue,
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
    // With the switch on, a suggested route pre-fills BuyCrypto, and staff other than Admin can only assign BuyCrypto.
    const presetBuyCrypto = staffAssign && (entry.buyCandidateId != null || !isAdmin);
    resetAssignForm({
      type: presetBuyCrypto ? BUY_CRYPTO : '',
      buyId: entry.buyCandidateId != null ? String(entry.buyCandidateId) : '',
    });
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
      // A buy assignment goes through the audited staff route; the other types stay with the admin update. Save is
      // enabled for BuyCrypto only with a buy id, which was parsed above.
      if (staffAssign && dto.type === BUY_CRYPTO) await assignBankTxToBuy(id, dto.buyId as number);
      else await assignBankTx(id, dto);
      setExpandedId(undefined);
      await loadData();
    } catch (e: unknown) {
      setAssignError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsSaving(false);
    }
  }

  function renderSuggestion(entry: UnassignedBankTx): JSX.Element {
    const reason = staffAssign ? entry.buyCandidateReason : undefined;
    const userDataId = staffAssign ? entry.buyCandidateUserDataId : undefined;

    return (
      <div className="flex flex-col items-end gap-0.5">
        <span>{entry.buyCandidateId != null ? entry.buyCandidateId : '-'}</span>
        {reason && (
          <span className="text-xs text-dfxGray-700">{translate('screens/compliance', ReasonLabels[reason])}</span>
        )}
        {userDataId != null && (
          <button
            type="button"
            className="text-xs text-dfxBlue-800 underline hover:text-dfxBlue-400"
            onClick={() => navigate(`/compliance/user/${userDataId}`)}
          >
            {translate('screens/compliance', 'Customer')} #{userDataId}
          </button>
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
                <th className={`${headerClass} text-right`}>{translate('screens/compliance', 'Buy candidate')}</th>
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
                      <td className={`${cellClass} text-right`}>{renderSuggestion(entry)}</td>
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
                                items={assignableTypes}
                                labelFunc={(item) => item}
                                full
                                smallLabel
                              />
                              {/* With the routes from the API, a BuyCrypto assignment picks customer and route;
                                  otherwise (an API without the route picker, or another type) the id is typed. */}
                              {selectedType === BUY_CRYPTO && entry.buyCandidateRoutes !== undefined ? (
                                <BankTxRoutePicker
                                  key={entry.id}
                                  entry={entry}
                                  value={selectedBuyId}
                                  onChange={(buyId) => setAssignValue('buyId', buyId)}
                                  disabled={isSaving}
                                />
                              ) : (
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
    </StyledVerticalStack>
  );
}
