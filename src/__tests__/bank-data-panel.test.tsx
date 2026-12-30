import { act, fireEvent, render, screen, within } from '@testing-library/react';
import {
  BankDataReviewPanel,
  isReReviewableBankData,
  isReviewableBankData,
  isUncheckedCustomerBankData,
  RE_REVIEW_CONFIRM,
} from 'src/components/compliance/bank-data-panel';
import { FeatureFlags } from 'src/config/feature-flags';
import type { BankDataInfo, UserDataDetail } from 'src/hooks/compliance.hook';

const mockStaff: { name?: string; isLoading: boolean; error?: string } = { name: 'Ada Lovelace', isLoading: false };

jest.mock('src/hooks/staff-verified-name.hook', () => ({
  useStaffVerifiedName: () => mockStaff,
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

// The tests outside 'switch complianceCustomerBankData' run with the switch on, whatever src/config/features/ holds.
// The same holds for complianceBankDataReReview outside 'switch complianceBankDataReReview'.
const switchedOn = FeatureFlags.complianceCustomerBankData;
const reReviewSwitchedOn = FeatureFlags.complianceBankDataReReview;
beforeEach(() => {
  FeatureFlags.complianceCustomerBankData = true;
  FeatureFlags.complianceBankDataReReview = true;
});
afterAll(() => {
  FeatureFlags.complianceCustomerBankData = switchedOn;
  FeatureFlags.complianceBankDataReReview = reReviewSwitchedOn;
});

const UNCHECKED_LABEL = /Vom Kunden erfasste IBAN ohne automatische Prüfung/;
const EMPTY_TEXT = 'Keine Bank-Daten zur Prüfung vorhanden.';

// A row as the screen receives it: parsed JSON of the API, where a customer-entered row nobody checked has
// `"status": null` and `"approved": null` (the shared `BankDataInfo` type does not declare these nulls).
function customerRow(overrides: Record<string, unknown> = {}): BankDataInfo {
  const apiRow = {
    id: 7,
    iban: 'CH9300762011623852957',
    name: 'Test Person',
    type: 'User',
    status: null,
    approved: null,
    active: true,
    created: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
  return JSON.parse(JSON.stringify(apiRow)) as BankDataInfo;
}

function reviewRow(overrides: Record<string, unknown> = {}): BankDataInfo {
  return customerRow({ id: 8, type: 'BankIn', status: 'ManualReview', ...overrides });
}

function userData(overrides: Partial<UserDataDetail> = {}): UserDataDetail {
  return { id: 42, verifiedName: 'Test Person', ...overrides } as UserDataDetail;
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

function rejectedRow(overrides: Record<string, unknown> = {}): BankDataInfo {
  return customerRow({ id: 9, type: 'BankIn', status: 'Failed', approved: false, manualApproved: false, ...overrides });
}

function renderPanel(
  bankDatas: BankDataInfo[],
  options: { userData?: UserDataDetail; isSaving?: boolean } = {},
): { onApprove: jest.Mock; onReject: jest.Mock; onReReview: jest.Mock } {
  const onApprove = jest.fn().mockResolvedValue(undefined);
  const onReject = jest.fn().mockResolvedValue(undefined);
  const onReReview = jest.fn().mockResolvedValue(undefined);
  render(
    <BankDataReviewPanel
      bankDatas={bankDatas}
      userData={options.userData ?? userData()}
      onApprove={onApprove}
      onReject={onReject}
      onReReview={onReReview}
      isSaving={options.isSaving ?? false}
    />,
  );
  return { onApprove, onReject, onReReview };
}

function reReviewButton(): HTMLElement {
  return screen.getByRole('button', { name: /Erneut prüfen|Wird zurückgesetzt/ });
}

function decisionSelect(): HTMLSelectElement {
  return screen.getByText('Die Bank-Daten werden:').parentElement?.querySelector('select') as HTMLSelectElement;
}

function saveButton(): HTMLElement {
  return screen.getByRole('button', { name: /Speichern/ });
}

describe('bank data review rules', () => {
  type DecisionState = Parameters<typeof isReviewableBankData>[0];

  it.each<[string, DecisionState, boolean, boolean]>([
    ['an unchecked customer row', { type: 'User', status: null, approved: null }, true, true],
    ['a customer row without a status field', { type: 'User', approved: null }, true, true],
    ['a customer row in ManualReview', { type: 'User', status: 'ManualReview', approved: null }, false, true],
    ['a completed customer row', { type: 'User', status: 'Completed', approved: true }, false, false],
    ['a rejected customer row', { type: 'User', status: 'Failed', approved: false }, false, false],
    ['a customer row without status but approved', { type: 'User', status: null, approved: true }, false, false],
    ['a customer row without status but rejected', { type: 'User', status: null, approved: false }, false, false],
    ['an Ident row in ManualReview', { type: 'Ident', status: 'ManualReview', approved: null }, false, false],
    ['an Ident row without status', { type: 'Ident', status: null, approved: null }, false, false],
    ['a BankIn row in ManualReview', { type: 'BankIn', status: 'ManualReview', approved: null }, false, true],
    ['a BankIn row without status', { type: 'BankIn', status: null, approved: null }, false, false],
    ['a BankIn row in InternalReview', { type: 'BankIn', status: 'InternalReview', approved: null }, false, false],
    ['a row without type in ManualReview', { status: 'ManualReview', approved: null }, false, true],
    ['a row without type and status', { status: null, approved: null }, false, false],
  ])('classifies %s', (_name, row, unchecked, reviewable) => {
    expect(isUncheckedCustomerBankData(row)).toBe(unchecked);
    expect(isReviewableBankData(row)).toBe(reviewable);
  });
});

describe('switch complianceCustomerBankData', () => {
  const original = FeatureFlags.complianceCustomerBankData;

  afterEach(() => {
    FeatureFlags.complianceCustomerBankData = original;
  });

  it('offers unchecked customer rows only while it is on', () => {
    FeatureFlags.complianceCustomerBankData = true;
    expect(isReviewableBankData({ type: 'User', status: null, approved: null })).toBe(true);

    FeatureFlags.complianceCustomerBankData = false;
    expect(isReviewableBankData({ type: 'User', status: null, approved: null })).toBe(false);
    // ManualReview rows and Ident rows behave as before in both positions.
    expect(isReviewableBankData({ type: 'User', status: 'ManualReview', approved: null })).toBe(true);
    expect(isReviewableBankData({ type: 'Ident', status: 'ManualReview', approved: null })).toBe(false);
  });

  it('lists only the ManualReview row while it is off', () => {
    FeatureFlags.complianceCustomerBankData = false;
    renderPanel([
      customerRow({ id: 1, iban: 'CH0000000000000000001' }),
      reviewRow({ id: 2, iban: 'CH0000000000000000002' }),
    ]);
    expect(screen.queryByText('CH0000000000000000001')).not.toBeInTheDocument();
    expect(screen.getByText('CH0000000000000000002')).toBeInTheDocument();
    expect(screen.queryByTestId('unchecked-customer-bank-data')).not.toBeInTheDocument();
  });

  it('shows the empty state for only unchecked customer rows while it is off', () => {
    FeatureFlags.complianceCustomerBankData = false;
    renderPanel([customerRow()]);
    expect(screen.getByText(EMPTY_TEXT)).toBeInTheDocument();
  });
});

describe('BankDataReviewPanel', () => {
  beforeEach(() => {
    mockStaff.name = 'Ada Lovelace';
    mockStaff.isLoading = false;
    mockStaff.error = undefined;
  });

  it('shows the empty state when no row can be decided', () => {
    renderPanel([
      customerRow({ id: 1, status: 'Completed', approved: true }),
      customerRow({ id: 2, status: 'Failed', approved: false }),
      customerRow({ id: 3, type: 'Ident', status: 'ManualReview' }),
      customerRow({ id: 4, type: 'BankIn' }),
      customerRow({ id: 5, approved: true }),
    ]);
    expect(screen.getByText(EMPTY_TEXT)).toBeInTheDocument();
    expect(screen.queryByText('Die Bank-Daten werden:')).not.toBeInTheDocument();
  });

  it('shows the empty state without rows', () => {
    renderPanel([]);
    expect(screen.getByText(EMPTY_TEXT)).toBeInTheDocument();
  });

  it('lists unchecked customer rows next to ManualReview rows and leaves the rest out', () => {
    renderPanel([
      customerRow({ id: 1, iban: 'CH0000000000000000001' }),
      reviewRow({ id: 2, iban: 'CH0000000000000000002' }),
      customerRow({ id: 3, iban: 'CH0000000000000000003', status: 'Completed', approved: true }),
      customerRow({ id: 4, iban: 'CH0000000000000000004', type: 'Ident', status: 'ManualReview' }),
    ]);
    expect(screen.getByText('CH0000000000000000001')).toBeInTheDocument();
    expect(screen.getByText('CH0000000000000000002')).toBeInTheDocument();
    expect(screen.queryByText('CH0000000000000000003')).not.toBeInTheDocument();
    expect(screen.queryByText('CH0000000000000000004')).not.toBeInTheDocument();
    expect(screen.getAllByText('Die Bank-Daten werden:')).toHaveLength(2);
    // Only the customer row carries the label.
    expect(screen.getAllByTestId('unchecked-customer-bank-data')).toHaveLength(1);
  });

  it('approves an unchecked customer row once the editor is known', async () => {
    const { onApprove, onReject } = renderPanel([customerRow()]);

    expect(screen.getByTestId('unchecked-customer-bank-data')).toHaveTextContent(UNCHECKED_LABEL);
    expect(screen.getByText('-', { selector: 'span.rounded' })).toBeInTheDocument();
    expect(screen.getByText('User')).toBeInTheDocument();
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();

    fireEvent.change(decisionSelect(), { target: { value: 'Akzeptiert' } });
    expect(decisionSelect()).toHaveClass('bg-dfxGreen-100/20');
    expect(saveButton()).toBeEnabled();

    const pending = deferred();
    onApprove.mockReturnValueOnce(pending.promise);
    fireEvent.click(saveButton());

    expect(onApprove).toHaveBeenCalledWith(7);
    expect(onReject).not.toHaveBeenCalled();
    expect(saveButton()).toHaveTextContent('Speichern...');
    expect(saveButton()).toBeDisabled();

    await act(async () => pending.resolve());
    expect(saveButton()).toHaveTextContent('Speichern');
    expect(saveButton()).toBeEnabled();
  });

  it('rejects an unchecked customer row once the editor is known', async () => {
    const { onApprove, onReject } = renderPanel([customerRow()]);

    fireEvent.change(decisionSelect(), { target: { value: 'Abgelehnt' } });
    expect(decisionSelect()).toHaveClass('bg-dfxRed-100/20');
    await act(async () => {
      fireEvent.click(saveButton());
    });

    expect(onReject).toHaveBeenCalledWith(7);
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('keeps the ManualReview row as before: no customer label, approve and reject', async () => {
    const { onApprove, onReject } = renderPanel([reviewRow({ type: undefined })]);

    expect(screen.queryByTestId('unchecked-customer-bank-data')).not.toBeInTheDocument();
    expect(screen.getByText('ManualReview')).toBeInTheDocument();
    expect(screen.getByText('Type').nextSibling).toHaveTextContent('-');

    fireEvent.change(decisionSelect(), { target: { value: 'Akzeptiert' } });
    await act(async () => {
      fireEvent.click(saveButton());
    });
    expect(onApprove).toHaveBeenCalledWith(8);

    fireEvent.change(decisionSelect(), { target: { value: 'Abgelehnt' } });
    await act(async () => {
      fireEvent.click(saveButton());
    });
    expect(onReject).toHaveBeenCalledWith(8);

    fireEvent.change(decisionSelect(), { target: { value: '' } });
    expect(decisionSelect()).toHaveClass('bg-white');
    expect(saveButton()).toBeDisabled();
  });

  it.each([
    ['the editor has no verified name', () => (mockStaff.name = undefined), false],
    ['the editor name is still loading', () => (mockStaff.isLoading = true), false],
    ['the screen is saving', () => undefined, true],
  ])('does not save while %s', (_name, arrange, isSaving) => {
    arrange();
    const { onApprove } = renderPanel([customerRow()], { isSaving });
    fireEvent.change(decisionSelect(), { target: { value: 'Akzeptiert' } });
    expect(saveButton()).toBeDisabled();
    fireEvent.click(saveButton());
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('shows the missing editor hint of the identity block', () => {
    mockStaff.name = undefined;
    renderPanel([customerRow()]);
    expect(screen.getByTestId('error-hint')).toBeInTheDocument();
  });

  it('asks about a name mismatch and shows the comment', () => {
    renderPanel([customerRow({ name: 'M Other Person', comment: 'entered by the customer' })]);
    expect(screen.getByText('M Other Person')).toHaveClass('text-dfxRed-100');
    expect(
      screen.getByText(/Handelt es sich bei "Test Person" und "M Other Person" um die selbe Person/),
    ).toBeVisible();
    expect(screen.getByText('entered by the customer')).toBeInTheDocument();
  });

  it('treats names that differ only in case as the same', () => {
    renderPanel([customerRow({ name: 'TEST PERSON' })]);
    expect(screen.getByText('TEST PERSON')).toHaveClass('text-dfxBlue-800');
    expect(screen.queryByText(/um die selbe Person oder ist/)).not.toBeInTheDocument();
    expect(screen.queryByText('Comment')).not.toBeInTheDocument();
  });

  it('shows placeholders without a verified name or bank data name', () => {
    renderPanel([customerRow({ name: '' })], { userData: userData({ verifiedName: undefined }) });
    expect(screen.getByText('userData verifiedName').nextSibling).toHaveTextContent('-');
    expect(screen.getByText('bankData name').nextSibling).toHaveTextContent('-');
    expect(screen.queryByText(/um die selbe Person oder ist/)).not.toBeInTheDocument();
  });

  it('shows the alternatives of the same IBAN with their questions', () => {
    renderPanel([
      customerRow({
        alternatives: [
          {
            id: 91,
            userDataId: 191,
            name: 'Alt Bank Name',
            verifiedName: 'Alt Verified',
            accountType: 'Personal',
            type: 'BankIn',
          },
          { id: 92, userDataId: 192 },
        ],
      }),
    ]);

    expect(screen.getByText('Alternative bankData mit gleicher IBAN:')).toBeInTheDocument();
    expect(screen.getByText('91')).toBeInTheDocument();
    expect(screen.getByText('191')).toBeInTheDocument();
    expect(screen.getByText('Personal')).toBeInTheDocument();
    expect(screen.getByText('BankIn')).toBeInTheDocument();
    expect(
      screen.getByText(/Handelt es sich bei "Test Person" und "Alt Verified" wirklich um die\s+selbe Person/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Handelt es sich bei "Alt Bank Name" und "Test Person" wirklich um die/)).toBeVisible();
    // The second alternative has no names, account type or type.
    expect(screen.getByText(/Handelt es sich bei "Test Person" und "-" wirklich/)).toBeInTheDocument();
    expect(screen.getByText(/Handelt es sich bei "-" und "Test Person" wirklich/)).toBeInTheDocument();

    const firstQuestion = screen.getByText(/und "Alt Verified" wirklich/).parentElement as HTMLElement;
    const select = within(firstQuestion).getByRole('combobox') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'Ja' } });
    expect(select.value).toBe('Ja');
    const secondQuestion = screen.getByText(/"Alt Bank Name" und "Test Person"/).parentElement as HTMLElement;
    const second = within(secondQuestion).getByRole('combobox') as HTMLSelectElement;
    fireEvent.change(second, { target: { value: 'Nein' } });
    expect(second.value).toBe('Nein');
  });

  it('shows "-" for the current verified name in an alternative question when it is missing', () => {
    renderPanel([customerRow({ alternatives: [{ id: 93, userDataId: 193, verifiedName: 'Alt' }] })], {
      userData: userData({ verifiedName: undefined }),
    });
    expect(screen.getByText(/Handelt es sich bei "-" und "Alt" wirklich/)).toBeInTheDocument();
  });

  it('hides the alternatives block for an empty list', () => {
    renderPanel([customerRow({ alternatives: [] })]);
    expect(screen.queryByText('Alternative bankData mit gleicher IBAN:')).not.toBeInTheDocument();
  });
});

describe('re-review of a rejected row', () => {
  type DecisionState = Parameters<typeof isReReviewableBankData>[0];
  let confirmSpy: jest.SpyInstance;

  beforeEach(() => {
    mockStaff.name = 'Ada Lovelace';
    mockStaff.isLoading = false;
    mockStaff.error = undefined;
    confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
  });

  afterEach(() => {
    confirmSpy.mockRestore();
  });

  it.each<[string, DecisionState, boolean]>([
    ['a rejected BankIn row', { type: 'BankIn', status: 'Failed', approved: false, manualApproved: false }, true],
    ['a rejected customer row', { type: 'User', status: 'Failed', approved: false, manualApproved: false }, true],
    ['a rejected row without type', { status: 'Failed', approved: false, manualApproved: false }, true],
    ['a rejected Ident row', { type: 'Ident', status: 'Failed', approved: false, manualApproved: false }, false],
    ['an automatically failed row', { type: 'BankIn', status: 'Failed', approved: false, manualApproved: null }, false],
    ['a failed row without manualApproved', { type: 'BankIn', status: 'Failed', approved: false }, false],
    [
      'a failed row approved by hand',
      { type: 'BankIn', status: 'Failed', approved: false, manualApproved: true },
      false,
    ],
    ['a failed row still approved', { type: 'BankIn', status: 'Failed', approved: true, manualApproved: false }, false],
    [
      'a failed row without approval',
      { type: 'BankIn', status: 'Failed', approved: null, manualApproved: false },
      false,
    ],
    ['a row in ManualReview', { type: 'BankIn', status: 'ManualReview', approved: null }, false],
    ['a completed row', { type: 'BankIn', status: 'Completed', approved: true }, false],
    ['a row in InternalReview', { type: 'BankIn', status: 'InternalReview', approved: null }, false],
    ['a row without status but rejected', { type: 'User', status: null, approved: false }, false],
    ['an unchecked customer row', { type: 'User', status: null, approved: null }, false],
  ])('classifies %s', (_name, row, reReviewable) => {
    expect(isReReviewableBankData(row)).toBe(reReviewable);
    // A row is never offered both for a decision and for a re-review.
    if (reReviewable) expect(isReviewableBankData(row)).toBe(false);
  });

  it('lists a rejected row read only next to the empty state, with its details', () => {
    renderPanel([rejectedRow({ comment: 'name mismatch', iban: 'CH0000000000000000009' })]);

    expect(screen.getByText(EMPTY_TEXT)).toBeInTheDocument();
    expect(screen.getByText('Abgelehnte Bank-Daten:')).toBeInTheDocument();
    const row = screen.getByTestId('rejected-bank-data');
    expect(within(row).getByText('CH0000000000000000009')).toBeInTheDocument();
    expect(within(row).getByText('Failed')).toBeInTheDocument();
    expect(within(row).getByText('BankIn')).toBeInTheDocument();
    expect(within(row).getByText('Test Person')).toBeInTheDocument();
    expect(within(row).getByText('name mismatch')).toBeInTheDocument();
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    // No decision form for the rejected row.
    expect(screen.queryByText('Die Bank-Daten werden:')).not.toBeInTheDocument();
    expect(reReviewButton()).toHaveTextContent('Erneut prüfen');
    expect(reReviewButton()).toBeEnabled();
  });

  it('shows placeholders for a rejected row without type, name or comment', () => {
    renderPanel([rejectedRow({ type: undefined, name: '', comment: undefined })]);
    const row = screen.getByTestId('rejected-bank-data');
    expect(within(row).getByText('Type').nextSibling).toHaveTextContent('-');
    expect(within(row).getByText('bankData name').nextSibling).toHaveTextContent('-');
    expect(within(row).queryByText('Comment')).not.toBeInTheDocument();
  });

  it('lists pending and rejected rows together and leaves Ident rows out', () => {
    renderPanel([
      reviewRow({ id: 2, iban: 'CH0000000000000000002' }),
      rejectedRow({ id: 3, iban: 'CH0000000000000000003' }),
      rejectedRow({ id: 4, iban: 'CH0000000000000000004', type: 'Ident' }),
    ]);
    expect(screen.queryByText(EMPTY_TEXT)).not.toBeInTheDocument();
    expect(screen.getAllByText('Die Bank-Daten werden:')).toHaveLength(1);
    expect(screen.getAllByTestId('rejected-bank-data')).toHaveLength(1);
    expect(screen.getByText('CH0000000000000000003')).toBeInTheDocument();
    expect(screen.queryByText('CH0000000000000000004')).not.toBeInTheDocument();
  });

  it('sends the row back after the confirmation and shows the progress', async () => {
    const { onReReview, onApprove, onReject } = renderPanel([rejectedRow()]);
    const pending = deferred();
    onReReview.mockReturnValueOnce(pending.promise);

    await act(async () => {
      fireEvent.click(reReviewButton());
    });

    expect(confirmSpy).toHaveBeenCalledWith(RE_REVIEW_CONFIRM);
    expect(onReReview).toHaveBeenCalledWith(9);
    expect(onApprove).not.toHaveBeenCalled();
    expect(onReject).not.toHaveBeenCalled();
    expect(reReviewButton()).toHaveTextContent('Wird zurückgesetzt...');
    expect(reReviewButton()).toBeDisabled();

    await act(async () => pending.resolve());
    expect(reReviewButton()).toHaveTextContent('Erneut prüfen');
    expect(reReviewButton()).toBeEnabled();
  });

  it('sends nothing when the clerk cancels the confirmation', async () => {
    confirmSpy.mockReturnValue(false);
    const { onReReview } = renderPanel([rejectedRow()]);
    await act(async () => {
      fireEvent.click(reReviewButton());
    });
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(onReReview).not.toHaveBeenCalled();
    expect(reReviewButton()).toBeEnabled();
  });

  it('sends once for a second click before the first answer', async () => {
    const { onReReview } = renderPanel([rejectedRow()]);
    const pending = deferred();
    onReReview.mockReturnValueOnce(pending.promise);
    const button = reReviewButton();

    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(onReReview).toHaveBeenCalledTimes(1);
    expect(confirmSpy).toHaveBeenCalledTimes(1);

    await act(async () => pending.resolve());
  });

  it.each([
    ['the editor has no verified name', () => (mockStaff.name = undefined), false],
    ['the editor name is still loading', () => (mockStaff.isLoading = true), false],
    ['the screen is saving', () => undefined, true],
  ])('does not send while %s', (_name, arrange, isSaving) => {
    arrange();
    const { onReReview } = renderPanel([rejectedRow()], { isSaving });
    expect(reReviewButton()).toBeDisabled();
    fireEvent.click(reReviewButton());
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(onReReview).not.toHaveBeenCalled();
  });
});

describe('switch complianceBankDataReReview', () => {
  const original = FeatureFlags.complianceBankDataReReview;

  afterEach(() => {
    FeatureFlags.complianceBankDataReReview = original;
  });

  it('offers rejected rows only while it is on', () => {
    const rejected = { type: 'BankIn', status: 'Failed', approved: false, manualApproved: false };
    FeatureFlags.complianceBankDataReReview = true;
    expect(isReReviewableBankData(rejected)).toBe(true);

    FeatureFlags.complianceBankDataReReview = false;
    expect(isReReviewableBankData(rejected)).toBe(false);
    // The decision of pending rows does not depend on it.
    expect(isReviewableBankData({ type: 'BankIn', status: 'ManualReview', approved: null })).toBe(true);
  });

  it('lists no rejected row and offers no re-review while it is off', () => {
    FeatureFlags.complianceBankDataReReview = false;
    renderPanel([rejectedRow(), reviewRow({ id: 2, iban: 'CH0000000000000000002' })]);
    expect(screen.queryByText('Abgelehnte Bank-Daten:')).not.toBeInTheDocument();
    expect(screen.queryByTestId('rejected-bank-data')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Erneut prüfen/ })).not.toBeInTheDocument();
    expect(screen.getByText('CH0000000000000000002')).toBeInTheDocument();
  });

  it('shows only the empty state for only rejected rows while it is off', () => {
    FeatureFlags.complianceBankDataReReview = false;
    renderPanel([rejectedRow()]);
    expect(screen.getByText(EMPTY_TEXT)).toBeInTheDocument();
    expect(screen.queryByText('Abgelehnte Bank-Daten:')).not.toBeInTheDocument();
  });
});
