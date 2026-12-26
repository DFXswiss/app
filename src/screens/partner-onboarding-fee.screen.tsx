import { useAuthContext } from '@dfx.swiss/react';
import { useEffect, useRef, useState, type JSX } from 'react';
import { MdCheckCircle, MdOutlineClose } from 'react-icons/md';
import { AssignTarget, OnboardingFeeAssignDialog } from 'src/components/partner/onboarding-fee-assign-dialog';
import { OnboardingFeeRemoveDialog, RemoveTarget } from 'src/components/partner/onboarding-fee-remove-dialog';
import { PartnerCustomerOverview } from 'src/components/partner/partner-customer-overview';
import { CARD, PRIMARY_BUTTON, SECONDARY_BUTTON } from 'src/components/partner/partner-ui';
import { useSessionUser } from 'src/contexts/session-user.context';
import { useSettingsContext } from 'src/contexts/settings.context';
import { usePartnerOnboardingFeeGuard } from 'src/hooks/guard.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useOnboardingFee } from 'src/hooks/onboarding-fee.hook';
import { PartnerCustomer } from 'src/hooks/partner-customer.hook';
import { onboardingFeeCapabilities } from 'src/util/onboarding-fee-capability.util';
import { partnerCustomerOverviewCapability } from 'src/util/partner-customer-overview-capability.util';
import { ONBOARDING_FEE_API_OFF, formatChf, onboardingFeeFailureMessage } from 'src/util/onboarding-fee.util';
import { isVipPartnerRole } from 'src/util/vip-partner-role.util';

// Whoever the API grants canManagePartnerOnboardingFee assigns an onboarding fee of any whole CHF amount within the
// API's range to a customer wallet and can remove it again. Whether an assignment also attributes the customer to the
// caller's ref is the API's decision, returned as partnerOnboardingFeeAttributesToCaller; the screen tells the caller
// what the API will do. Both actions are audited server-side.
//
// With canViewPartnerCustomerOverview the caller's customers are the centre of the page: each row assigns or removes
// its fee through the same two dialogs. Without it the overview is not mounted, so no customer data is requested, and
// the page offers the dialogs by wallet address only. The actions by address stay next to the overview as well, for a
// customer the list does not show.
export default function PartnerOnboardingFeeScreen(): JSX.Element {
  usePartnerOnboardingFeeGuard();

  const { user } = useSessionUser();
  // The role of the current session, read again on every switch: only a VipPartner session sees customer names.
  const { session } = useAuthContext();
  const { partnerOnboardingFeeAttributesToCaller } = onboardingFeeCapabilities(user);
  const canViewPartnerCustomerOverview = partnerCustomerOverviewCapability(user);
  const { translate } = useSettingsContext();
  const { setPartnerOnboardingFee, removePartnerOnboardingFee } = useOnboardingFee();

  const [isSaving, setIsSaving] = useState(false);
  const [assignTarget, setAssignTarget] = useState<AssignTarget>();
  const [removeTarget, setRemoveTarget] = useState<RemoveTarget>();
  const [dialogError, setDialogError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  // Raised after every successful assignment or removal, so the customer overview reloads.
  const [overviewKey, setOverviewKey] = useState(0);

  // Sync guard: isSaving only disables the buttons after re-render; a second click in the same tick must not start
  // another update. mountedRef keeps a late answer from touching a gone screen.
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  // Every opening gets its own id, so a dialog opened again starts with fresh fields.
  const openingRef = useRef(0);
  // Where the focus was when a dialog opened; it returns there when the dialog is left without a change. After a change
  // it goes to the notice, which names the result: the overview reloads its rows then, so the row's button is gone.
  const returnFocusRef = useRef<HTMLElement>(document.body);
  const changedRef = useRef(false);
  const noticeRef = useRef<HTMLDivElement>(null);
  const dialogOpen = !!assignTarget || !!removeTarget;
  const wasOpenRef = useRef(false);

  useLayoutOptions({ title: translate('screens/partner', 'Onboarding fee'), noMaxWidth: true, textStart: true });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (dialogOpen) {
      wasOpenRef.current = true;
      return;
    }
    if (!wasOpenRef.current) return;
    wasOpenRef.current = false;
    const previous = returnFocusRef.current;
    if (!changedRef.current && previous.isConnected && previous !== document.body) previous.focus();
    else (noticeRef.current as HTMLDivElement).focus();
    changedRef.current = false;
  }, [dialogOpen]);

  // The shared helper returns the API-off constant as-is. That text is ours, so it is translated here; real API
  // messages stay verbatim.
  function failureMessage(e: unknown, fallback: string): string {
    const message = onboardingFeeFailureMessage(e, fallback);
    return message === ONBOARDING_FEE_API_OFF ? translate('screens/partner', ONBOARDING_FEE_API_OFF) : message;
  }

  function beginDialog(): number {
    returnFocusRef.current = document.activeElement as HTMLElement;
    setDialogError(undefined);
    setNotice(undefined);
    return ++openingRef.current;
  }

  // A listed customer: the dialog starts with its address and, when it has one, the fee it has now.
  function openAssign(customer?: PartnerCustomer): void {
    setAssignTarget({
      id: beginDialog(),
      address: customer?.address ?? '',
      amount: customer?.onboardingFee.amount,
    });
  }

  function openRemove(address = ''): void {
    setRemoveTarget({ id: beginDialog(), address });
  }

  // Closing is refused while a request runs (the dialogs are not closable then), so an answer always finds its dialog.
  function closeDialogs(): void {
    setAssignTarget(undefined);
    setRemoveTarget(undefined);
    setDialogError(undefined);
  }

  async function run(action: () => Promise<void>, success: string, fallback: string): Promise<void> {
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    setDialogError(undefined);
    try {
      await action();
      if (!mountedRef.current) return;
      changedRef.current = true;
      setNotice(success);
      closeDialogs();
      setOverviewKey((key) => key + 1);
    } catch (e: unknown) {
      if (mountedRef.current) setDialogError(failureMessage(e, fallback));
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setIsSaving(false);
    }
  }

  function assign(address: string, amount: number): Promise<void> {
    return run(
      () => setPartnerOnboardingFee({ address, amount }),
      translate('screens/partner', 'Onboarding fee of {{amount}} assigned to {{address}}.', {
        amount: formatChf(amount),
        address,
      }),
      translate('screens/partner', 'Failed to assign the onboarding fee'),
    );
  }

  // Removing touches only the fee: an attribution to a referral code that an assignment made stays.
  function remove(address: string): Promise<void> {
    return run(
      () => removePartnerOnboardingFee(address),
      translate('screens/partner', 'Onboarding fee of {{address}} removed.', { address }),
      translate('screens/partner', 'Failed to remove the onboarding fee'),
    );
  }

  const byAddress = (
    <>
      <button type="button" className={PRIMARY_BUTTON} onClick={() => openAssign()} disabled={isSaving}>
        {translate('screens/partner', 'Assign by address')}
      </button>
      <button type="button" className={SECONDARY_BUTTON} onClick={() => openRemove()} disabled={isSaving}>
        {translate('screens/partner', 'Remove by address')}
      </button>
    </>
  );

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 text-left text-dfxBlue-800">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <p className="max-w-2xl text-base text-dfxGray-800">
          {translate('screens/partner', 'Enter the wallet address of your customer and the onboarding fee.')}
          {partnerOnboardingFeeAttributesToCaller &&
            ` ${translate('screens/partner', 'The customer is attributed to your referral code.')}`}
        </p>
        {canViewPartnerCustomerOverview && <div className="flex shrink-0 flex-wrap gap-2">{byAddress}</div>}
      </div>

      {/* Always present, so a screen reader announces the notice it receives; out of the flow while it is empty.
          Focusable without being a tab stop, so the focus has a place to go after a change. */}
      <div ref={noticeRef} tabIndex={-1} role="status" className={notice ? 'outline-none' : 'sr-only'}>
        {notice && (
          <div className="flex items-start gap-3 rounded-md border border-dfxGreen-100 bg-dfxGreen-50 px-4 py-3 text-sm text-dfxGreen-300">
            <MdCheckCircle aria-hidden="true" className="mt-0.5 shrink-0 text-lg" />
            <p className="min-w-0 flex-1 break-all">{notice}</p>
            <button
              type="button"
              className="-m-1 grid h-7 w-7 shrink-0 place-items-center rounded-md hover:bg-dfxGreen-100/10"
              aria-label={translate('screens/partner', 'Dismiss')}
              onClick={() => setNotice(undefined)}
            >
              <MdOutlineClose aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {canViewPartnerCustomerOverview ? (
        <PartnerCustomerOverview
          reloadKey={overviewKey}
          isSaving={isSaving}
          onAssign={openAssign}
          onRemove={openRemove}
          showCustomerNames={isVipPartnerRole(session?.role)}
        />
      ) : !user ? (
        // Until the session user is known, neither branch is shown: a partner with the overview would otherwise see the
        // card by address first, and a caller the guard sends away could click its actions.
        <div role="status" className="h-40 w-full animate-pulse rounded-lg bg-dfxGray-300">
          <span className="sr-only">{translate('general/actions', 'Loading')}</span>
        </div>
      ) : (
        <section aria-labelledby="partner-onboarding-fee-manual" className={`${CARD} flex flex-col gap-4 p-5 sm:p-6`}>
          <div className="flex flex-col gap-1">
            <h2 id="partner-onboarding-fee-manual" className="text-lg font-semibold">
              {translate('screens/partner', 'Manage by wallet address')}
            </h2>
            <p className="text-sm text-dfxGray-800">
              {translate(
                'screens/partner',
                'Assign the onboarding fee to a customer wallet, or remove it again. You need the wallet address of the customer.',
              )}
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">{byAddress}</div>
        </section>
      )}

      <OnboardingFeeAssignDialog
        target={assignTarget}
        isSaving={isSaving}
        error={assignTarget ? dialogError : undefined}
        attributesToCaller={partnerOnboardingFeeAttributesToCaller}
        onClose={closeDialogs}
        onSubmit={assign}
      />
      <OnboardingFeeRemoveDialog
        target={removeTarget}
        isSaving={isSaving}
        error={removeTarget ? dialogError : undefined}
        onClose={closeDialogs}
        onConfirm={remove}
      />
    </div>
  );
}
