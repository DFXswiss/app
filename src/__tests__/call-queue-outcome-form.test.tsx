// Component tests for the call-queue outcome form: Completed and Failed decide the transaction on
// their own, so the AmlCheck selector disappears and the save sends an automatic Reset — but only
// for the queues the API excludes from its AML recheck. Every other outcome keeps the selector.

const mockAuth = { session: { role: 'Compliance' as string } };
// What the API says about storing the note of an AML action; false or undefined (absent) means the app logs it.
const mockApi: { canSendAmlNote?: boolean } = { canSendAmlNote: true };

// The API's answer for the session (capabilities of GET /v2/user), standing in for the role of mockAuth.
jest.mock('src/contexts/session-user.context', () => ({
  useSessionUser: () => {
    const { staffCapabilitiesForRole } = jest.requireActual('src/__fixtures__/staff-capabilities');
    return { user: { capabilities: { ...staffCapabilitiesForRole(mockAuth.session?.role), ...mockApi } } };
  },
}));

jest.mock('@dfx.swiss/react', () => ({
  useAuthContext: () => mockAuth,
  UserRole: { ADMIN: 'Admin', COMPLIANCE: 'Compliance' },
  AmlReason: {
    MANUAL_CHECK_PHONE: 'ManualCheckPhone',
    MANUAL_CHECK_PHONE_FAILED: 'ManualCheckPhoneFailed',
    MANUAL_CHECK_IP_PHONE: 'ManualCheckIpPhone',
    MANUAL_CHECK_IP_COUNTRY_PHONE: 'ManualCheckIpCountryPhone',
    MANUAL_CHECK_EXTERNAL_ACCOUNT_PHONE: 'ManualCheckExternalAccountPhone',
  },
  CheckStatus: { PENDING: 'Pending', FAIL: 'Fail', PASS: 'Pass' },
  CallQueue: {
    MANUAL_CHECK_PHONE: 'ManualCheckPhone',
    MANUAL_CHECK_IP_PHONE: 'ManualCheckIpPhone',
    MANUAL_CHECK_IP_COUNTRY_PHONE: 'ManualCheckIpCountryPhone',
    MANUAL_CHECK_EXTERNAL_ACCOUNT_PHONE: 'ManualCheckExternalAccountPhone',
    UNAVAILABLE_SUSPICIOUS: 'UnavailableSuspicious',
  },
}));
jest.mock('@dfx.swiss/react-components', () => ({
  StyledButton: ({ label, onClick, disabled }: any) => (
    <button disabled={disabled} onClick={onClick}>
      {label}
    </button>
  ),
  StyledButtonWidth: { FULL: 'full' },
}));
jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));

const mockSaveCallOutcome = jest.fn();
const mockCreateKycLog = jest.fn();
// The hook module is mocked wholesale (importing it for real pulls @dfx.swiss/react into the test
// runtime). The queue mapping itself is pinned against the real implementation in
// compliance-call-outcome.hook.test.ts.
const mockStaffName: { name?: string; isLoading: boolean; error?: string } = {
  name: 'JR',
  isLoading: false,
  error: undefined,
};

jest.mock('src/hooks/staff-verified-name.hook', () => ({
  useStaffVerifiedName: () => mockStaffName,
}));

jest.mock('src/hooks/compliance.hook', () => ({
  CallOutcome: {
    COMPLETED: 'Completed',
    UNAVAILABLE: 'Unavailable',
    FAILED: 'Failed',
    REPEAT: 'Repeat',
  },
  needsExplicitAmlReset: (queue: string) => queue === 'ManualCheckIpCountryPhone',
  useCompliance: () => ({ saveCallOutcome: mockSaveCallOutcome, createKycLog: mockCreateKycLog }),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CallQueueOutcomeForm } from 'src/components/compliance/call-queue/call-queue-outcome-form';
import { CallOutcome } from 'src/hooks/compliance.hook';

const OUTCOMES = [CallOutcome.COMPLETED, CallOutcome.UNAVAILABLE, CallOutcome.FAILED, CallOutcome.REPEAT];

// ManualCheckIpCountryPhone is the queue whose AML reason the cron skips — the one that needs the
// automatic reset. ManualCheckPhone is re-evaluated by the cron, so nothing must be sent there.
const TX_CONTEXT = {
  queue: 'ManualCheckIpCountryPhone',
  userDataId: 1,
  txId: 42,
  sourceType: 'BuyCrypto',
  amlCheck: 'Pass',
  amlReason: 'NA',
  buyCryptoResetEligible: true,
} as any;
const PLAIN_PHONE_TX_CONTEXT = { ...TX_CONTEXT, queue: 'ManualCheckPhone' };
const INELIGIBLE_TX_CONTEXT = { ...TX_CONTEXT, buyCryptoResetEligible: false };
const USER_CONTEXT = { queue: 'UnavailableSuspicious', userDataId: 1 } as any;

function renderForm(context: any = TX_CONTEXT) {
  return render(
    <CallQueueOutcomeForm context={context} availableOutcomes={OUTCOMES} onSaved={jest.fn()} title="Save Outcome" />,
  );
}

function fillAndSubmit(outcome: CallOutcome, amlAction?: string) {
  const selects = screen.getAllByRole('combobox');
  fireEvent.change(selects[0], { target: { value: outcome } });
  if (amlAction !== undefined) fireEvent.change(screen.getAllByRole('combobox')[1], { target: { value: amlAction } });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'called' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Outcome' }));
}

function submittedAmlAction(): string | undefined {
  return mockSaveCallOutcome.mock.calls[0][2].amlAction;
}

describe('CallQueueOutcomeForm AmlCheck action', () => {
  beforeEach(() => {
    mockStaffName.name = 'JR';
    mockStaffName.isLoading = false;
    mockStaffName.error = undefined;
  });

  it('shows a hint when the verified name is missing', () => {
    mockStaffName.name = undefined;

    renderForm();

    expect(screen.getByTestId('error-hint')).toHaveTextContent(
      'Staff identification requires a verified name on this account.',
    );
  });

  it('shows the loading error when the verified name could not be loaded', () => {
    mockStaffName.name = undefined;
    mockStaffName.error = 'Network down';

    renderForm();

    expect(screen.getByTestId('error-hint')).toHaveTextContent('Could not load your verified name: Network down');
  });

  it('does not show a name hint while the verified name is loading', () => {
    mockStaffName.name = undefined;
    mockStaffName.error = 'Network down';
    mockStaffName.isLoading = true;

    renderForm();

    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save Outcome' })).toBeDisabled();
  });

  it('disables save when the verified name is missing', () => {
    mockStaffName.name = undefined;

    renderForm();

    expect(screen.getByRole('button', { name: 'Save Outcome' })).toBeDisabled();
  });

  it('shows the loaded verified name as a read-only signature and has no clerk select', () => {
    renderForm();

    expect(screen.getByText('JR')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Signature' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Clerk' })).not.toBeInTheDocument();
  });

  it('saves the loaded verified name as the signature', async () => {
    mockStaffName.name = 'Ada Lovelace';
    renderForm();
    const outcomeSelect = screen.getAllByRole('combobox')[0] as HTMLSelectElement;
    const outcome = Array.from(outcomeSelect.options).find((option) => option.value)?.value;

    expect(outcome).toBeDefined();
    fireEvent.change(outcomeSelect, { target: { value: outcome } });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Completed call' } });
    fireEvent.click(screen.getByRole('button'));

    await waitFor(() =>
      expect(mockSaveCallOutcome).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ signature: 'Ada Lovelace' }),
      ),
    );
  });

  it('renders fallback details for a failed save without completed steps', async () => {
    mockSaveCallOutcome.mockResolvedValue({ success: false, completedSteps: [] });
    renderForm();
    const outcomeSelect = screen.getAllByRole('combobox')[0] as HTMLSelectElement;
    const outcome = Array.from(outcomeSelect.options).find((option) => option.value)?.value;

    expect(outcome).toBeDefined();
    fireEvent.change(outcomeSelect, { target: { value: outcome } });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Completed call' } });
    fireEvent.click(screen.getByRole('button'));

    await waitFor(() =>
      expect(screen.getByTestId('error-hint').textContent).toBe("Failed at step 'unknown': Unknown error"),
    );
  });

  it('renders completed steps and explicit details for a failed save', async () => {
    mockSaveCallOutcome.mockResolvedValue({
      success: false,
      failedStep: 'transaction',
      message: 'DB write failed',
      completedSteps: ['userData'],
    });
    renderForm();
    const outcomeSelect = screen.getAllByRole('combobox')[0] as HTMLSelectElement;
    const outcome = Array.from(outcomeSelect.options).find((option) => option.value)?.value;

    expect(outcome).toBeDefined();
    fireEvent.change(outcomeSelect, { target: { value: outcome } });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Completed call' } });
    fireEvent.click(screen.getByRole('button'));

    await waitFor(() =>
      expect(screen.getByTestId('error-hint').textContent).toBe(
        "Failed at step 'transaction': DB write failed. Previously completed: userData. Please verify state manually before retry.",
      ),
    );
  });

  beforeEach(() => {
    mockAuth.session = { role: 'Compliance' };
    mockApi.canSendAmlNote = true;
    jest.clearAllMocks();
    mockSaveCallOutcome.mockResolvedValue({ success: true, completedSteps: ['transaction', 'userData', 'log'] });
  });

  it.each([[CallOutcome.COMPLETED], [CallOutcome.FAILED]])(
    'hides the AmlCheck action on %s and resets the transaction on a recheck-blocked queue',
    async (outcome) => {
      renderForm(TX_CONTEXT);
      expect(screen.getAllByRole('combobox')).toHaveLength(2);

      fillAndSubmit(outcome);

      expect(screen.getAllByRole('combobox')).toHaveLength(1);
      await waitFor(() => expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1));
      expect(mockSaveCallOutcome).toHaveBeenCalledWith(TX_CONTEXT, outcome, {
        signature: 'JR',
        comment: 'called',
        amlAction: 'Reset',
        canSendAmlNote: true,
      });
    },
  );

  // The plain phone queue is picked up by the AML recheck cron once the check date is written, so
  // touching the transaction from here would only pre-empt the API's own decision.
  it.each([[CallOutcome.COMPLETED], [CallOutcome.FAILED]])(
    'hides the AmlCheck action on %s and sends nothing for a queue the cron re-evaluates',
    async (outcome) => {
      renderForm(PLAIN_PHONE_TX_CONTEXT);

      fillAndSubmit(outcome);

      expect(screen.getAllByRole('combobox')).toHaveLength(1);
      await waitFor(() => expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1));
      expect(submittedAmlAction()).toBeUndefined();
    },
  );

  it('keeps the selector for open-ended outcomes and submits the choice', async () => {
    renderForm(TX_CONTEXT);

    fillAndSubmit(CallOutcome.UNAVAILABLE, 'Fail');

    expect(screen.getAllByRole('combobox')).toHaveLength(2);
    await waitFor(() => expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1));
    expect(mockSaveCallOutcome.mock.calls[0][1]).toBe(CallOutcome.UNAVAILABLE);
    expect(submittedAmlAction()).toBe('Fail');
  });

  // off, or absent in the answer of an older API: the save must log the note itself
  it.each([false, undefined])('passes on that the API does not store the note (%s)', async (canSendAmlNote) => {
    mockApi.canSendAmlNote = canSendAmlNote;
    renderForm(TX_CONTEXT);

    fillAndSubmit(CallOutcome.UNAVAILABLE, 'Fail');

    await waitFor(() => expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1));
    expect(mockSaveCallOutcome.mock.calls[0][2]).toEqual({
      signature: 'JR',
      comment: 'called',
      amlAction: 'Fail',
      canSendAmlNote: false,
    });
  });

  it('hides Pass for Compliance (Admin-only; API enforces)', () => {
    renderForm(TX_CONTEXT);

    expect(screen.queryByRole('option', { name: 'Pass' })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Fail' })).toBeInTheDocument();
    expect(screen.getByText(/Pass is Admin-only/)).toBeInTheDocument();
  });

  it('offers Pass for Admin on open-ended outcomes', () => {
    mockAuth.session = { role: 'Admin' };
    renderForm(TX_CONTEXT);

    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: CallOutcome.UNAVAILABLE } });

    expect(screen.getByRole('option', { name: 'Pass' })).toBeInTheDocument();
    expect(screen.queryByText(/Pass is Admin-only/)).not.toBeInTheDocument();
  });

  it('defaults an open-ended outcome to no change', async () => {
    renderForm(TX_CONTEXT);

    fillAndSubmit(CallOutcome.UNAVAILABLE);

    await waitFor(() => expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1));
    expect(submittedAmlAction()).toBeUndefined();
  });

  // Repeat decides the transaction on its own: the hook releases this one transaction and the account
  // stays in the queue for its next one. Asking for an AML action on top would only offer the plain
  // reset, which re-runs the very check the still-missing check date is failing.
  it('asks for no AML action on Repeat', () => {
    renderForm(TX_CONTEXT);

    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: CallOutcome.REPEAT } });

    expect(screen.getAllByRole('combobox')).toHaveLength(1);
  });

  it('sends the automatic reset on Repeat for a recheck-blocked queue', async () => {
    renderForm(TX_CONTEXT);

    fillAndSubmit(CallOutcome.REPEAT);

    await waitFor(() => expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1));
    expect(submittedAmlAction()).toBe('Reset');
  });

  it('sends no AML action on Repeat where the cron re-evaluates anyway', async () => {
    renderForm(PLAIN_PHONE_TX_CONTEXT);

    fillAndSubmit(CallOutcome.REPEAT);

    await waitFor(() => expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1));
    expect(submittedAmlAction()).toBeUndefined();
  });

  // A choice made before switching to Completed/Failed is not submitted; switching back must not
  // silently re-arm it either.
  it('drops a previous selection when the outcome changes', async () => {
    renderForm(TX_CONTEXT);
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: CallOutcome.UNAVAILABLE } });
    fireEvent.change(screen.getAllByRole('combobox')[1], { target: { value: 'Fail' } });

    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: CallOutcome.COMPLETED } });
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: CallOutcome.UNAVAILABLE } });
    expect((screen.getAllByRole('combobox')[1] as HTMLSelectElement).value).toBe('');

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'called' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Outcome' }));

    await waitFor(() => expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1));
    expect(submittedAmlAction()).toBeUndefined();
  });

  // A Callback item is decided as the reason queue it was parked from: with a recheck-blocked reason the
  // save carries the automatic Reset, with a plain phone reason it sends nothing.
  it('sends the automatic Reset for a Callback item parked from the recheck-blocked queue', async () => {
    renderForm({ ...TX_CONTEXT, queue: 'UnavailableSuspicious', amlReason: 'ManualCheckIpCountryPhone' });

    fillAndSubmit(CallOutcome.COMPLETED);

    await waitFor(() => expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1));
    expect(submittedAmlAction()).toBe('Reset');
  });

  it('sends no action for a Callback item parked from the plain phone queue', async () => {
    renderForm({ ...TX_CONTEXT, queue: 'UnavailableSuspicious', amlReason: 'ManualCheckPhone' });

    fillAndSubmit(CallOutcome.COMPLETED);

    await waitFor(() => expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1));
    expect(submittedAmlAction()).toBeUndefined();
  });

  // A transaction failed by the 14-day aging keeps its recheck-blocked reason. The API resets every failed
  // phone transaction itself once the call is completed, so the tool must not race it with its own Reset.
  it('sends no Reset for a failed Callback transaction, even with the recheck-blocked reason', async () => {
    renderForm({
      ...TX_CONTEXT,
      queue: 'UnavailableSuspicious',
      amlCheck: 'Fail',
      amlReason: 'ManualCheckIpCountryPhone',
    });

    fillAndSubmit(CallOutcome.COMPLETED);

    await waitFor(() => expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1));
    expect(submittedAmlAction()).toBeUndefined();
  });

  it('keeps the save enabled for a failed transaction of an ineligible BuyCrypto', async () => {
    renderForm({ ...INELIGIBLE_TX_CONTEXT, queue: 'UnavailableSuspicious', amlCheck: 'Fail' });

    fillAndSubmit(CallOutcome.COMPLETED);

    await waitFor(() => expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1));
    expect(submittedAmlAction()).toBeUndefined();
  });

  it('does not offer an AmlCheck action for user-based queue items', async () => {
    renderForm(USER_CONTEXT);
    expect(screen.getAllByRole('combobox')).toHaveLength(1);

    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: CallOutcome.COMPLETED } });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'called' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Outcome' }));

    await waitFor(() => expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1));
    expect(submittedAmlAction()).toBeUndefined();
  });

  it('hides Reset and explains the prerequisite when BuyCrypto is ineligible', () => {
    renderForm(INELIGIBLE_TX_CONTEXT);

    expect(screen.queryByRole('option', { name: 'Reset' })).not.toBeInTheDocument();
    expect(screen.getByText(/Reset is unavailable for this BuyCrypto/)).toBeInTheDocument();
  });

  // Fail-closed: an ineligible BuyCrypto must not silently swallow the automatic reset. Saving a
  // no-op would report success and navigate away while the transaction stays pending, so the form
  // blocks the save until the BuyCrypto is eligible for reset.
  it('disables the save and explains why when the automatic reset is unavailable', async () => {
    renderForm(INELIGIBLE_TX_CONTEXT);

    fillAndSubmit(CallOutcome.COMPLETED);

    expect(screen.getByText(/Saving is disabled/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save Outcome' })).toBeDisabled();
    await waitFor(() => expect(mockSaveCallOutcome).not.toHaveBeenCalled());
  });

  // The block is specific to the recheck-excluded queue: on a cron-re-evaluated queue the save
  // legitimately sends nothing, so an ineligible BuyCrypto must not get in the way there.
  it('keeps the save enabled for an ineligible BuyCrypto on a cron-re-evaluated queue', async () => {
    renderForm({ ...INELIGIBLE_TX_CONTEXT, queue: 'ManualCheckPhone' });

    fillAndSubmit(CallOutcome.COMPLETED);

    await waitFor(() => expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1));
    expect(submittedAmlAction()).toBeUndefined();
  });

  it('offers Reset when BuyCrypto is eligible', () => {
    renderForm(TX_CONTEXT);

    expect(screen.getByRole('option', { name: 'Reset' })).toBeInTheDocument();
  });
});

describe('CallQueueOutcomeForm in-flight guards', () => {
  beforeEach(() => {
    mockStaffName.name = 'JR';
    mockStaffName.isLoading = false;
    mockStaffName.error = undefined;
    jest.clearAllMocks();
  });

  // Two clicks in the same tick arrive before React re-renders the disabled button; only the ref stops
  // the second save.
  it('saves once for two clicks in the same tick', async () => {
    let resolveSave: (value: unknown) => void = () => undefined;
    mockSaveCallOutcome.mockReturnValue(new Promise((resolve) => (resolveSave = resolve)));
    renderForm(PLAIN_PHONE_TX_CONTEXT);
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: CallOutcome.UNAVAILABLE } });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'called' } });
    const button = screen.getByRole('button', { name: 'Save Outcome' });

    act(() => {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();
    await act(async () => resolveSave({ success: true, completedSteps: ['userData', 'log'] }));
    await waitFor(() => expect(button).toBeEnabled());
  });

  it('tells the owner about a save that finishes after the form was unmounted, without touching state', async () => {
    let resolveSave: (value: unknown) => void = () => undefined;
    mockSaveCallOutcome.mockReturnValue(new Promise((resolve) => (resolveSave = resolve)));
    const onSaved = jest.fn();
    const { unmount } = render(
      <CallQueueOutcomeForm
        context={PLAIN_PHONE_TX_CONTEXT}
        availableOutcomes={OUTCOMES}
        onSaved={onSaved}
        title="Save Outcome"
      />,
    );
    fillAndSubmit(CallOutcome.UNAVAILABLE);
    await waitFor(() => expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    unmount();
    await act(async () => resolveSave({ success: true, completedSteps: ['userData', 'log'] }));

    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});

// The outcome and its AML action are saved and only the KYC log entry failed: the form writes that entry again and never
// sends the outcome a second time.
describe('CallQueueOutcomeForm missing log entry', () => {
  const missingLog = { userDataId: 1, comment: 'Services - ManualCheckPhone; Editor: JR; result: x; comment: called' };
  const onSaved = jest.fn();
  let view: ReturnType<typeof render>;

  // Keyed as on the detail screen: another account, or the same one again, gets a form of its own.
  const form = (key: string) => (
    <CallQueueOutcomeForm
      key={key}
      context={PLAIN_PHONE_TX_CONTEXT}
      availableOutcomes={OUTCOMES}
      onSaved={onSaved}
      title="Save Outcome"
    />
  );

  beforeEach(async () => {
    mockStaffName.name = 'JR';
    mockStaffName.isLoading = false;
    mockStaffName.error = undefined;
    jest.clearAllMocks();
    mockCreateKycLog.mockReset().mockResolvedValue(undefined);
    mockSaveCallOutcome.mockResolvedValue({
      success: false,
      failedStep: 'log',
      message: 'log down',
      completedSteps: ['transaction', 'userData'],
      missingLog,
    });
    view = render(form('A'));
    fillAndSubmit(CallOutcome.UNAVAILABLE, 'Fail');
    await screen.findByRole('button', { name: 'Write only the log entry again' });
  });

  const retry = () => screen.getByRole('button', { name: 'Write only the log entry again' });

  it('shows the entry and offers no second save of the outcome', () => {
    expect(screen.getByTestId('error-hint').textContent).toBe(
      "Failed at step 'log': log down. Only the log entry is missing; everything else is saved.",
    );
    expect(screen.getByText(missingLog.comment)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save Outcome' })).toBeDisabled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('writes only the entry and then leaves like a saved outcome', async () => {
    fireEvent.click(retry());

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(mockCreateKycLog.mock.calls).toEqual([[1, missingLog.comment]]);
    expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it.each([
    ['an Error', new Error('still down'), 'still down'],
    ['a non-Error', 'still down', 'still down'],
  ])('keeps the entry when the retry fails with %s', async (_name, reason, message) => {
    mockCreateKycLog.mockRejectedValueOnce(reason);
    fireEvent.click(retry());

    await waitFor(() =>
      expect(screen.getByTestId('error-hint').textContent).toBe(
        `Failed at step 'log': ${message}. Only the log entry is missing; everything else is saved.`,
      ),
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save Outcome' })).toBeDisabled();

    fireEvent.click(retry());
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(mockCreateKycLog).toHaveBeenCalledTimes(2);
    expect(mockSaveCallOutcome).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['another account', ['B']],
    ['the same account again', ['B', 'A']],
  ])('takes nobody away from %s when the answer comes late', async (_name, opened) => {
    let written: () => void = () => undefined;
    mockCreateKycLog.mockReturnValueOnce(new Promise<void>((resolve) => (written = resolve)));
    fireEvent.click(retry());
    await waitFor(() => expect(mockCreateKycLog).toHaveBeenCalledTimes(1));

    opened.forEach((key) => view.rerender(form(key)));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'a new draft' } });
    await act(async () => written());

    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toHaveValue('a new draft');
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('writes the entry once for two clicks in the same tick', async () => {
    const button = retry();
    act(() => {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(mockCreateKycLog).toHaveBeenCalledTimes(1);
  });
});
