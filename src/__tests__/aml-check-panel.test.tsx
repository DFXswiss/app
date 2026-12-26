const mockAuth = { session: { role: 'Compliance' as string } };
// What the API says about storing the note of an AML decision; false or undefined (absent) means the app logs it.
const mockApi: { canSendAmlNote?: boolean } = { canSendAmlNote: true };

// The API's answer for the session (capabilities of GET /v2/user), standing in for the role of mockAuth.
jest.mock('src/contexts/session-user.context', () => ({
  useSessionUser: () => {
    const { staffCapabilitiesForRole } = jest.requireActual('src/__fixtures__/staff-capabilities');
    return { user: { capabilities: { ...staffCapabilitiesForRole(mockAuth.session?.role), ...mockApi } } };
  },
}));

jest.mock('@dfx.swiss/react', () => ({
  AmlReason: {
    NA: 'NA',
    MANUAL_CHECK_PHONE_FAILED: 'ManualCheckPhoneFailed',
    MANUAL_CHECK: 'ManualCheck',
  },
  CallQueue: { MANUAL_CHECK_PHONE: 'ManualCheckPhone' },
  CheckStatus: {
    PASS: 'Pass',
    FAIL: 'Fail',
    PENDING: 'Pending',
  },
  KycStatus: {
    CHECK: 'Check',
  },
  UserRole: { ADMIN: 'Admin', COMPLIANCE: 'Compliance' },
  useAuthContext: () => mockAuth,
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

jest.mock('src/hooks/staff-verified-name.hook', () => ({
  useStaffVerifiedName: () => mockStaffName,
}));

const mockClearRow = jest.fn();

jest.mock('src/components/compliance/ref-user-kyc-clear-row', () => ({
  REF_USER_KYC_CLEAR_LABEL: 'Empfehler-Check aufheben',
  RefUserKycClearRow: (props: unknown) => {
    mockClearRow(props);
    return null;
  },
}));

const mockScorechainClearRow = jest.fn();

jest.mock('src/components/compliance/scorechain-clear-row', () => ({
  SCORECHAIN_CLEAR_LABEL: 'Scorechain quittieren',
  ScorechainClearRow: (props: unknown) => {
    mockScorechainClearRow(props);
    return null;
  },
}));

const mockMonthlyLimitClearRow = jest.fn();

jest.mock('src/components/compliance/monthly-limit-clear-row', () => ({
  MONTHLY_LIMIT_CLEAR_LABEL: 'Monatslimit quittieren',
  MonthlyLimitClearRow: (props: unknown) => {
    mockMonthlyLimitClearRow(props);
    return null;
  },
}));

jest.mock('src/components/error-hint', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  return {
    ErrorHint: ({ message }: { message: string }) =>
      React.createElement('div', { 'data-testid': 'error-hint' }, message),
  };
});

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  AmlCheckPendingPanel,
  NAME_CHECK_UNAVAILABLE_HINT,
  RESET_MONTHLY_LIMIT_HOLD_HINT,
  RESET_REF_USER_KYC_HOLD_HINT,
  RESET_SCORECHAIN_HOLD_HINT,
} from 'src/components/compliance/aml-check-panel';
import { ComplianceUserData, TransactionAmlHold, TransactionInfo } from 'src/hooks/compliance.hook';

const mockNavigate = jest.fn();
const mockStaffName: { name: string | undefined; isLoading: boolean } = {
  name: 'Alice',
  isLoading: false,
};

const buyCrypto: TransactionInfo = {
  id: 326324,
  uid: 'transaction-326324',
  buyCryptoId: 130504,
  type: 'Buy',
  sourceType: 'BuyCrypto',
  inputAmount: 300000,
  inputAsset: 'EUR',
  amlCheck: 'Pass',
  amlReason: 'NA',
  buyCryptoIsComplete: false,
  buyCryptoStatus: 'MissingLiquidity',
  buyCryptoHasBatch: false,
  buyCryptoHasChargeback: false,
  buyCryptoReviewResetBlocked: false,
  isCompleted: false,
  created: '2026-08-01T00:00:00.000Z',
};

const failedBuyFiat: TransactionInfo = {
  id: 326400,
  uid: 'transaction-326400',
  buyFiatId: 90001,
  type: 'Sell',
  sourceType: 'CryptoInput',
  inputAmount: 0.5,
  inputAsset: 'ETH',
  amlCheck: 'Fail',
  amlReason: 'HighRiskKycNeeded',
  buyFiatReviewResetBlocked: false,
  isCompleted: false,
  created: '2026-08-01T00:00:00.000Z',
};

const data = {
  userData: { id: 322190, kycStatus: 'Check', kycLevel: 50 },
  kycSteps: [],
  transactions: [buyCrypto],
  bankTxs: [],
  cryptoInputs: [],
  users: [],
  bankDatas: [],
  buyRoutes: [],
  sellRoutes: [],
  swapRoutes: [],
  virtualIbans: [],
  refRewards: [],
  notifications: [],
  notes: [],
  permissions: {
    viewKycFiles: true,
    viewKycLogs: true,
    viewIpLogs: true,
    viewSupportIssues: true,
    canRequestLimit: true,
    canPerformTransactionActions: true,
    viewRecommendation: true,
  },
} as ComplianceUserData;

function noteField(): HTMLTextAreaElement {
  return screen.getByRole('textbox', { name: 'Notiz *' }) as HTMLTextAreaElement;
}

function typeNote(note: string): void {
  fireEvent.change(noteField(), { target: { value: note } });
}

describe('AmlCheckPendingPanel AML reset', () => {
  beforeEach(() => {
    mockAuth.session = { role: 'Compliance' };
    mockStaffName.name = 'Alice';
    mockStaffName.isLoading = false;
  });

  afterEach(() => jest.restoreAllMocks());

  it('resets a non-completed BuyCrypto with an existing AML result after confirmation', async () => {
    const onReset = jest.fn().mockResolvedValue(true);
    jest.spyOn(window, 'confirm').mockReturnValue(true);

    render(<AmlCheckPendingPanel data={data} isSaving={false} onUpdate={jest.fn()} onReset={onReset} />);

    expect(screen.getByText('BuyCrypto 130504')).toBeInTheDocument();
    expect(screen.getByText('Transaction 326324 · AML Pass · NA · Status MissingLiquidity')).toBeInTheDocument();
    expect(screen.getByText('Editor:')).toBeInTheDocument();
    typeNote('  documents checked\n');
    fireEvent.click(screen.getByRole('button', { name: 'AML-Check zurücksetzen' }));

    expect(window.confirm).toHaveBeenCalledWith(
      'AML-Check für BuyCrypto 130504 wirklich zurücksetzen?\n\nDer Status Pass wird entfernt und die Transaktion erneut durch den AML-Check verarbeitet.',
    );
    await waitFor(() => expect(onReset).toHaveBeenCalledWith(buyCrypto, 'documents checked', undefined));
    await waitFor(() => expect(noteField()).toHaveValue(''));
  });

  it('does not reset when confirmation is rejected', () => {
    const onReset = jest.fn();
    jest.spyOn(window, 'confirm').mockReturnValue(false);

    render(<AmlCheckPendingPanel data={data} isSaving={false} onUpdate={jest.fn()} onReset={onReset} />);

    typeNote('documents checked');
    fireEvent.click(screen.getByRole('button', { name: 'AML-Check zurücksetzen' }));

    expect(onReset).not.toHaveBeenCalled();
    expect(noteField()).toHaveValue('documents checked');
  });

  it('allows review reset when KYC is not Check', () => {
    render(
      <AmlCheckPendingPanel
        data={{ ...data, userData: { ...data.userData, kycStatus: 'Completed' } } as ComplianceUserData}
        isSaving={false}
        onUpdate={jest.fn()}
        onReset={jest.fn()}
      />,
    );

    expect(screen.queryByText(/KYC-Status auf Check/)).not.toBeInTheDocument();
    typeNote('documents checked');
    expect(screen.getByRole('button', { name: 'AML-Check zurücksetzen' })).toBeEnabled();
  });

  it.each([
    ['completed', { buyCryptoIsComplete: true }],
    ['stopped', { buyCryptoStatus: 'Stopped' }],
    ['assigned to a batch', { buyCryptoHasBatch: true }],
    ['assigned to a chargeback', { buyCryptoHasChargeback: true }],
    ['blocked by a payout or return', { buyCryptoReviewResetBlocked: true }],
  ])('does not offer review reset when BuyCrypto is %s', (_case, txOverride) => {
    render(
      <AmlCheckPendingPanel
        data={{ ...data, transactions: [{ ...buyCrypto, ...txOverride }] } as ComplianceUserData}
        isSaving={false}
        onUpdate={jest.fn()}
        onReset={jest.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'AML-Check zurücksetzen' })).not.toBeInTheDocument();
  });

  it('keeps the legacy Reset decision when KYC is not Check', () => {
    const pendingManualTx = {
      ...buyCrypto,
      amlCheck: 'Pending',
      amlReason: 'ManualCheck',
    };

    render(
      <AmlCheckPendingPanel
        data={
          {
            ...data,
            userData: { ...data.userData, kycStatus: 'Completed' },
            transactions: [pendingManualTx],
          } as ComplianceUserData
        }
        isSaving={false}
        onUpdate={jest.fn()}
        onReset={jest.fn()}
      />,
    );

    expect(screen.getByRole('option', { name: 'Reset' })).toBeInTheDocument();
  });

  it('hides the legacy Reset decision when BuyCrypto is stopped', () => {
    const pendingManualTx = {
      ...buyCrypto,
      buyCryptoStatus: 'Stopped',
      amlCheck: 'Pending',
      amlReason: 'ManualCheck',
    };

    render(
      <AmlCheckPendingPanel
        data={{ ...data, transactions: [pendingManualTx] } as ComplianceUserData}
        isSaving={false}
        onUpdate={jest.fn()}
        onReset={jest.fn()}
      />,
    );

    expect(screen.queryByRole('option', { name: 'Reset' })).not.toBeInTheDocument();
    expect(screen.getByText(/Reset ist erst verfügbar/)).toBeInTheDocument();
  });

  it('keeps the legacy Reset decision for an eligible pending BuyCrypto', () => {
    render(
      <AmlCheckPendingPanel
        data={{
          ...data,
          transactions: [{ ...buyCrypto, amlCheck: 'Pending', amlReason: 'ManualCheck' }],
        }}
        isSaving={false}
        onUpdate={jest.fn()}
        onReset={jest.fn()}
      />,
    );

    expect(screen.getByRole('option', { name: 'Reset' })).toBeInTheDocument();
  });

  it('hides Pass for Compliance on the pending AML decision form', () => {
    render(
      <AmlCheckPendingPanel
        data={{
          ...data,
          transactions: [{ ...buyCrypto, amlCheck: 'Pending', amlReason: 'ManualCheck' }],
        }}
        isSaving={false}
        onUpdate={jest.fn()}
        onReset={jest.fn()}
      />,
    );

    expect(screen.queryByRole('option', { name: 'Pass' })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Fail' })).toBeInTheDocument();
    expect(screen.getByText(/Pass setzt nur die automatische AML-Prüfung/)).toBeInTheDocument();
  });

  it('offers Pass for Admin on the pending AML decision form', () => {
    mockAuth.session = { role: 'Admin' };

    render(
      <AmlCheckPendingPanel
        data={{
          ...data,
          transactions: [{ ...buyCrypto, amlCheck: 'Pending', amlReason: 'ManualCheck' }],
        }}
        isSaving={false}
        onUpdate={jest.fn()}
        onReset={jest.fn()}
      />,
    );

    expect(screen.getByRole('option', { name: 'Pass' })).toBeInTheDocument();
    expect(screen.queryByText(/Pass setzt nur die automatische AML-Prüfung/)).not.toBeInTheDocument();
  });
});

const pendingTx: TransactionInfo = {
  ...buyCrypto,
  amlCheck: 'Pending',
  amlReason: 'ManualCheck',
  comment: 'ScorechainHighRisk',
  amlHolds: ['ScorechainHighRisk'],
  inputTxId: '0xabc',
  amountInChf: 1234.5,
};

// A pending transaction whose comment names the given AML errors and whose API hold list reports `amlHolds`.
function held(comment: string, ...amlHolds: TransactionAmlHold[]): TransactionInfo {
  return { ...pendingTx, comment, amlHolds };
}

function renderPanel(
  overrides: Partial<ComplianceUserData> = {},
  handlers: Partial<{
    onUpdate: (...args: never[]) => Promise<boolean>;
    onReset: (...args: never[]) => Promise<boolean>;
    isSaving: boolean;
  }> = {},
) {
  const props = {
    data: { ...data, transactions: [pendingTx], ...overrides } as ComplianceUserData,
    isSaving: handlers.isSaving ?? false,
    onUpdate: handlers.onUpdate ?? jest.fn().mockResolvedValue(true),
    onReset: handlers.onReset ?? jest.fn().mockResolvedValue(true),
  };
  const view = render(<AmlCheckPendingPanel {...props} />);
  return { ...view, props };
}

function amlCheckSelect(): HTMLSelectElement {
  return screen.getAllByRole('combobox')[0] as HTMLSelectElement;
}

describe('AmlCheckPendingPanel pending decision form', () => {
  beforeEach(() => {
    mockAuth.session = { role: 'Compliance' };
    mockNavigate.mockReset();
    mockStaffName.name = 'Alice';
    mockStaffName.isLoading = false;
  });

  afterEach(() => jest.restoreAllMocks());

  it('disables saving while the clerk name is loading', () => {
    mockStaffName.isLoading = true;
    renderPanel();
    typeNote('checked');

    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
  });

  it('disables saving when the clerk name is missing', () => {
    mockStaffName.isLoading = false;
    mockStaffName.name = undefined;
    renderPanel();
    typeNote('checked');

    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
  });

  it('hides AmlReason and priceDefinitionAllowedDate once Reset is selected and saves through onReset', async () => {
    const onReset = jest.fn().mockResolvedValue(true);
    const onUpdate = jest.fn().mockResolvedValue(true);
    const { props } = renderPanel({}, { onReset, onUpdate });

    expect(screen.getAllByRole('combobox')).toHaveLength(2);
    expect(screen.getByRole('checkbox')).toBeInTheDocument();
    expect(screen.getByText('priceDefinitionAllowedDate setzen')).toBeInTheDocument();

    fireEvent.change(amlCheckSelect(), { target: { value: 'Reset' } });

    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText('priceDefinitionAllowedDate setzen')).not.toBeInTheDocument();
    expect(screen.getByText(/Reset entfernt AmlCheck, AmlReason und priceDefinitionAllowedDate/)).toBeInTheDocument();

    typeNote(' checked ');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(onReset).toHaveBeenCalledWith(props.data.transactions[0], 'checked', undefined));
    expect(onUpdate).not.toHaveBeenCalled();
    await waitFor(() => expect(noteField()).toHaveValue(''));
  });

  it('lists NA first and the remaining AmlReasons alphabetically', () => {
    renderPanel();

    const options = Array.from((screen.getAllByRole('combobox')[1] as HTMLSelectElement).options).map((o) => o.value);
    expect(options).toEqual(['NA', 'ManualCheck', 'ManualCheckPhoneFailed']);
  });

  it('shows the decision inputs again when switching away from Reset', () => {
    renderPanel();

    fireEvent.change(amlCheckSelect(), { target: { value: 'Reset' } });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();

    fireEvent.change(amlCheckSelect(), { target: { value: 'Fail' } });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getAllByRole('combobox')).toHaveLength(2);
    expect(screen.queryByText(/Reset entfernt AmlCheck/)).not.toBeInTheDocument();
  });

  it('hides priceDefinitionAllowedDate for Fail but keeps AmlReason', () => {
    renderPanel();

    fireEvent.change(amlCheckSelect(), { target: { value: 'Fail' } });

    expect(screen.getAllByRole('combobox')).toHaveLength(2);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText('priceDefinitionAllowedDate setzen')).not.toBeInTheDocument();
  });

  it('saves Fail with the chosen AmlReason and without a priceDefinitionAllowedDate', async () => {
    const onUpdate = jest.fn().mockResolvedValue(true);
    const onReset = jest.fn().mockResolvedValue(true);
    const { props } = renderPanel({}, { onUpdate, onReset });

    fireEvent.change(amlCheckSelect(), { target: { value: 'Fail' } });
    fireEvent.change(screen.getAllByRole('combobox')[1], { target: { value: 'NA' } });
    typeNote(' checked ');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
    const decision = { amlCheck: 'Fail', amlReason: 'NA', priceDefinitionAllowedDate: undefined, note: 'checked' };
    expect(onUpdate).toHaveBeenCalledWith(props.data.transactions[0], decision, undefined);
    expect(onReset).not.toHaveBeenCalled();
  });

  it('drops a previously ticked priceDefinitionAllowedDate when saving as Fail', async () => {
    const onUpdate = jest.fn().mockResolvedValue(true);
    renderPanel({}, { onUpdate });

    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.change(amlCheckSelect(), { target: { value: 'Fail' } });
    typeNote(' checked ');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
    expect(onUpdate.mock.calls[0][1]).toEqual({
      amlCheck: 'Fail',
      amlReason: 'ManualCheck',
      priceDefinitionAllowedDate: undefined,
      note: 'checked',
    });
  });

  it('saves Pass with a priceDefinitionAllowedDate when Admin ticks the checkbox', async () => {
    mockAuth.session = { role: 'Admin' };
    const onUpdate = jest.fn().mockResolvedValue(true);
    const { props } = renderPanel({}, { onUpdate });

    fireEvent.change(amlCheckSelect(), { target: { value: 'Pass' } });
    fireEvent.click(screen.getByRole('checkbox'));
    typeNote(' checked ');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
    const decision = {
      amlCheck: 'Pass',
      amlReason: 'ManualCheck',
      priceDefinitionAllowedDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      note: 'checked',
    };
    expect(onUpdate).toHaveBeenCalledWith(props.data.transactions[0], decision, undefined);
  });

  it('saves without a priceDefinitionAllowedDate when the checkbox stays unticked', async () => {
    const onUpdate = jest.fn().mockResolvedValue(true);
    renderPanel({}, { onUpdate });

    fireEvent.change(amlCheckSelect(), { target: { value: 'Fail' } });
    typeNote(' checked ');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
    expect(onUpdate.mock.calls[0][1]).toEqual({
      amlCheck: 'Fail',
      amlReason: 'ManualCheck',
      priceDefinitionAllowedDate: undefined,
      note: 'checked',
    });
  });

  it('shows the saving state while the update is running', async () => {
    let resolveUpdate: (saved: boolean) => void = () => undefined;
    const onUpdate = jest.fn().mockImplementation(() => new Promise<boolean>((resolve) => (resolveUpdate = resolve)));
    renderPanel({}, { onUpdate });

    fireEvent.change(amlCheckSelect(), { target: { value: 'Fail' } });
    typeNote(' checked ');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(await screen.findByRole('button', { name: 'Speichern...' })).toBeDisabled();
    resolveUpdate(true);
    await waitFor(() => expect(noteField()).toHaveValue(''));
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
  });

  it.each(['Pass', 'Fail', 'Pending', 'Reset'])('needs a note for %s, not only whitespace', (decision) => {
    mockAuth.session = { role: 'Admin' };
    const { props } = renderPanel();
    fireEvent.change(amlCheckSelect(), { target: { value: decision } });
    const button = screen.getByRole('button', { name: 'Speichern' });

    expect(noteField()).toBeRequired();
    expect(noteField()).toHaveAttribute('maxLength', '500');
    expect(button).toBeDisabled();
    typeNote(' \n\t ');
    expect(button).toBeDisabled();
    fireEvent.click(button);
    fireEvent.keyDown(noteField(), { key: 'Enter' });
    expect(props.onUpdate).not.toHaveBeenCalled();
    expect(props.onReset).not.toHaveBeenCalled();

    typeNote('checked');
    expect(button).toBeEnabled();
  });

  it.each(['Fail', 'Reset'])('keeps the typed note when %s was not saved', async (decision) => {
    const refuse = jest.fn().mockResolvedValue(false);
    renderPanel({}, { onUpdate: refuse, onReset: refuse });

    fireEvent.change(amlCheckSelect(), { target: { value: decision } });
    typeNote('checked');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Speichern' })).toBeEnabled());
    expect(refuse).toHaveBeenCalledTimes(1);
    expect(noteField()).toHaveValue('checked');
  });

  it('disables saving while the parent is saving', () => {
    renderPanel({}, { isSaving: true });
    typeNote('checked');

    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
  });

  it('disables saving when no decision is selected', () => {
    renderPanel();

    typeNote('checked');
    fireEvent.change(amlCheckSelect(), { target: { value: '' } });

    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
  });

  it('blocks a manual Pass when the role drops below Admin before saving', async () => {
    mockAuth.session = { role: 'Admin' };
    const onUpdate = jest.fn().mockResolvedValue(true);
    const { rerender, props } = renderPanel({}, { onUpdate });

    fireEvent.change(amlCheckSelect(), { target: { value: 'Pass' } });
    mockAuth.session = { role: 'Compliance' };
    rerender(<AmlCheckPendingPanel {...props} />);
    typeNote('checked');

    const button = screen.getByRole('button', { name: 'Speichern' });
    expect(button).toBeEnabled();
    fireEvent.click(button);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Speichern' })).toBeEnabled());
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('renders the transaction details and links a Scorechain high-risk comment to the screening', () => {
    renderPanel();

    expect(screen.getByText('Eingangsdatum: 01.08.2026')).toBeInTheDocument();
    expect(screen.getByText('0xabc')).toBeInTheDocument();
    expect(screen.getByText('1234.50')).toBeInTheDocument();
    expect(screen.getByText('300000 EUR')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'ScorechainHighRisk' }));

    expect(mockNavigate).toHaveBeenCalledWith(
      { pathname: '/compliance/scorechain/user/322190', search: '?highlight=buyCrypto:130504' },
      { clearParams: ['status', 'search'] },
    );
  });

  it('links a Scorechain high-risk comment without a highlight when the transaction has no related id', () => {
    renderPanel({
      transactions: [{ ...pendingTx, buyCryptoId: undefined, buyFiatId: undefined, buyCryptoStatus: undefined }],
    });

    // Without a BuyCrypto the Reset decision is not gated by BuyCrypto state.
    expect(screen.getByRole('option', { name: 'Reset' })).toBeInTheDocument();
    expect(screen.queryByText(/Reset ist erst verfügbar/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'ScorechainHighRisk' }));

    expect(mockNavigate).toHaveBeenCalledWith(
      { pathname: '/compliance/scorechain/user/322190', search: '' },
      { clearParams: ['status', 'search'] },
    );
  });

  it('renders a plain comment when the API reports no Scorechain high-risk hold', () => {
    renderPanel({ transactions: [held('Manual note')] });

    expect(screen.getByText('Manual note')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Manual note' })).not.toBeInTheDocument();
  });

  it('renders a plain Scorechain comment without a user data id', () => {
    renderPanel({ userData: { kycStatus: 'Check' } as ComplianceUserData['userData'] });

    expect(screen.getByText('ScorechainHighRisk')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ScorechainHighRisk' })).not.toBeInTheDocument();
  });

  it('renders dashes for missing transaction and user fields', () => {
    renderPanel({
      userData: { nationality: 'DE' } as unknown as ComplianceUserData['userData'],
      users: [
        { id: 1, address: 'a', created: '' },
        { id: 2, address: 'b', walletName: 'DFX', created: '' },
      ],
      kycLogs: undefined,
      transactions: [
        {
          ...pendingTx,
          comment: undefined,
          amlHolds: undefined,
          inputAmount: undefined,
          inputTxId: undefined,
          amountInChf: undefined,
        },
      ],
    } as Partial<ComplianceUserData>);

    expect(screen.getByText('DE')).toBeInTheDocument();
    expect(screen.getByText('DFX')).toBeInTheDocument();
    expect(screen.getAllByText('-').length).toBeGreaterThanOrEqual(10);
  });

  it('renders an input amount without an asset', () => {
    renderPanel({ transactions: [{ ...pendingTx, inputAsset: undefined }] });

    expect(screen.getByText('300000')).toBeInTheDocument();
  });

  it.each([
    ['a nationality object with a name', { name: 'Switzerland' }, 'Switzerland'],
    ['a nationality object without a name', {}, '-'],
    ['no nationality', undefined, '-'],
  ])('renders %s', (_case: string, nationality: unknown, expected: string) => {
    renderPanel({
      userData: { ...data.userData, nationality } as unknown as ComplianceUserData['userData'],
      transactions: [],
    });

    const row = screen.getByText('Nationality').parentElement as HTMLElement;
    expect(row).toHaveTextContent(expected);
  });

  it('shows the latest manual KycLog comment', () => {
    renderPanel({
      transactions: [],
      kycLogs: [
        { id: 1, type: 'ManualLog', comment: 'older', created: '2026-01-01T00:00:00.000Z' },
        { id: 2, type: 'ManualLog', comment: 'newest', created: '2026-03-01T00:00:00.000Z' },
        { id: 3, type: 'ManualLog', created: '2026-04-01T00:00:00.000Z' },
        { id: 4, type: 'Other', comment: 'ignored', created: '2026-05-01T00:00:00.000Z' },
      ],
    });

    expect(screen.getByText('newest')).toBeInTheDocument();
    expect(screen.queryByText('ignored')).not.toBeInTheDocument();
    expect(screen.getByText('Keine pendenten AML-Prüfungen vorhanden.')).toBeInTheDocument();
  });

  it.each([
    ['skips the entry of a call without its note', '', 'note of the AML action'],
    ['shows the entry of a call with its note', '; comment: no answer', /comment: no answer/],
  ])('%s', (_case, suffix, shown) => {
    const call = `Services - ManualCheckPhone; Editor: Alice; result: userData-phoneCallStatus-Unavailable${suffix}`;
    renderPanel({
      transactions: [],
      kycLogs: [
        { id: 1, type: 'ManualLog', comment: 'note of the AML action', created: '2026-01-01T00:00:00.000Z' },
        { id: 2, type: 'ManualLog', comment: call, created: '2026-01-01T00:00:01.000Z' },
      ],
    });

    expect(screen.getByText(shown)).toBeInTheDocument();
  });

  it('lists call-queue transactions with a deep link to the queue', () => {
    renderPanel({
      transactions: [
        { ...buyCrypto, id: 1, amlCheck: 'Pending', amlReason: 'ManualCheckPhone' },
        { ...buyCrypto, id: 2, amlCheck: 'Pending', amlReason: undefined },
      ],
    });

    expect(screen.getByText('Weitere AML-Prüfungen über Call-Queue')).toBeInTheDocument();
    expect(screen.getByText('ManualCheckPhone')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Zur Call-Queue' }));

    expect(mockNavigate).toHaveBeenCalledWith(
      { pathname: '/compliance/call-queues/ManualCheckPhone/322190', search: '?txId=1' },
      { clearParams: ['status', 'search'] },
    );
  });

  it('lists call-queue transactions without a deep link when the user data id is missing', () => {
    renderPanel({
      userData: {} as ComplianceUserData['userData'],
      transactions: [{ ...buyCrypto, amlCheck: 'Pending', amlReason: 'ManualCheckPhone' }],
    });

    expect(screen.getByText('ManualCheckPhone')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Zur Call-Queue' })).not.toBeInTheDocument();
  });

  it('renders the call-queue list next to a pending manual check', () => {
    renderPanel({
      transactions: [pendingTx, { ...buyCrypto, id: 2, amlCheck: 'Pending', amlReason: 'ManualCheckPhone' }],
    });

    expect(screen.getByText('Weitere AML-Prüfungen über Call-Queue')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeInTheDocument();
  });
});

// An API that does not say it stores the note (canSendAmlNote off, or an older API without it): the panel names the clerk
// of the log entry the screen then writes. The note stays required.
describe.each([
  ['off', false],
  ['absent', undefined],
])('AmlCheckPendingPanel with canSendAmlNote %s', (_state, canSendAmlNote) => {
  beforeEach(() => {
    mockAuth.session = { role: 'Compliance' };
    mockApi.canSendAmlNote = canSendAmlNote;
    mockStaffName.name = 'Alice';
    mockStaffName.isLoading = false;
  });

  afterEach(() => {
    mockApi.canSendAmlNote = true;
    jest.restoreAllMocks();
  });

  it.each(['Fail', 'Reset'])('names the clerk with the decision %s', async (decision) => {
    const { props } = renderPanel();
    fireEvent.change(amlCheckSelect(), { target: { value: decision } });
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
    typeNote(' checked ');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(noteField()).toHaveValue(''));
    const [tx] = props.data.transactions;
    if (decision === 'Reset') expect(props.onReset).toHaveBeenCalledWith(tx, 'checked', 'Alice');
    else expect(props.onUpdate).toHaveBeenCalledWith(tx, expect.objectContaining({ note: 'checked' }), 'Alice');
  });

  it.each([
    ['BuyCrypto', buyCrypto],
    ['BuyFiat', failedBuyFiat],
  ])('names the clerk with the %s reset', async (_name, tx) => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    const { props } = renderPanel({ transactions: [tx] });
    typeNote('checked');
    fireEvent.click(screen.getByRole('button', { name: 'AML-Check zurücksetzen' }));

    await waitFor(() => expect(noteField()).toHaveValue(''));
    expect(props.onReset).toHaveBeenCalledWith(tx, 'checked', 'Alice');
  });
});

describe('AmlCheckPendingPanel BuyFiat reset entry', () => {
  beforeEach(() => {
    mockStaffName.name = 'Alice';
    mockStaffName.isLoading = false;
  });

  afterEach(() => jest.restoreAllMocks());

  it('confirms the reset, shows the editor and sends the note', async () => {
    let resolveReset: (saved: boolean) => void = () => undefined;
    const onReset = jest.fn().mockImplementation(() => new Promise<boolean>((resolve) => (resolveReset = resolve)));
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    renderPanel({ transactions: [failedBuyFiat] }, { onReset });

    expect(screen.getByRole('heading', { name: 'BuyFiat 90001' })).toBeInTheDocument();
    expect(screen.getByText('Transaction 326400 · AML Fail · HighRiskKycNeeded')).toBeInTheDocument();
    expect(screen.getByText('Editor:')).toBeInTheDocument();
    expect(screen.getByText('Alice')).toBeInTheDocument();
    typeNote(' checked ');
    fireEvent.click(screen.getByRole('button', { name: 'AML-Check zurücksetzen' }));

    expect(window.confirm).toHaveBeenCalledWith(
      'AML-Check für BuyFiat 90001 wirklich zurücksetzen?\n\nDer Status Fail wird entfernt und die Transaktion erneut durch den AML-Check verarbeitet.',
    );
    expect(onReset).toHaveBeenCalledWith(failedBuyFiat, 'checked', undefined);
    expect(screen.getByRole('button', { name: 'Wird zurückgesetzt...' })).toBeDisabled();
    resolveReset(true);
    await waitFor(() => expect(noteField()).toHaveValue(''));
    expect(screen.getByRole('button', { name: 'AML-Check zurücksetzen' })).toBeDisabled();
  });

  it('does not reset when confirmation is declined and omits a missing reason', () => {
    const onReset = jest.fn();
    jest.spyOn(window, 'confirm').mockReturnValue(false);
    renderPanel({ transactions: [{ ...failedBuyFiat, amlReason: undefined }] }, { onReset });

    expect(screen.getByText('Transaction 326400 · AML Fail')).toBeInTheDocument();
    typeNote('checked');
    fireEvent.click(screen.getByRole('button', { name: 'AML-Check zurücksetzen' }));
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(onReset).not.toHaveBeenCalled();
  });

  it.each<Partial<TransactionInfo>>([
    { buyFiatReviewResetBlocked: true },
    { buyFiatReviewResetBlocked: undefined },
    { amlCheck: 'Pass' },
    { amlCheck: 'Pending', amlReason: 'NA' },
    { isCompleted: true },
    { type: undefined },
  ])('hides an ineligible BuyFiat: %o', (overrides) => {
    renderPanel({ transactions: [{ ...failedBuyFiat, ...overrides }] });

    expect(screen.queryByText('BuyFiat 90001')).not.toBeInTheDocument();
    expect(screen.getByText('Keine pendenten AML-Prüfungen vorhanden.')).toBeInTheDocument();
  });

  it('keeps a pending ManualCheck in the pending form', () => {
    renderPanel({ transactions: [{ ...failedBuyFiat, amlCheck: 'Pending', amlReason: 'ManualCheck' }] });

    expect(screen.queryByRole('heading', { name: 'BuyFiat 90001' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeInTheDocument();
  });

  it('lists BuyCrypto before BuyFiat in the same reset section', () => {
    renderPanel({ transactions: [failedBuyFiat, buyCrypto] });

    const buyCryptoHeading = screen.getByRole('heading', { name: 'BuyCrypto 130504' });
    const buyFiatHeading = screen.getByRole('heading', { name: 'BuyFiat 90001' });
    expect(buyCryptoHeading.compareDocumentPosition(buyFiatHeading)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(buyCryptoHeading.parentElement?.parentElement?.parentElement?.parentElement).toBe(
      buyFiatHeading.parentElement?.parentElement?.parentElement?.parentElement,
    );
    expect(screen.getAllByText('Bestehenden AML-Check zurücksetzen')).toHaveLength(1);
  });

  it('does not offer a reset for an id already handled by the pending form', () => {
    renderPanel({
      transactions: [{ ...failedBuyFiat, amlCheck: 'Pending', amlReason: 'ManualCheck' }, failedBuyFiat],
    });

    expect(screen.queryByRole('heading', { name: 'BuyFiat 90001' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeInTheDocument();
  });
});

describe('AmlCheckPendingPanel BuyCrypto reset entry', () => {
  beforeEach(() => {
    mockStaffName.name = 'Alice';
    mockStaffName.isLoading = false;
  });

  afterEach(() => jest.restoreAllMocks());

  it('shows the processing state and keeps the typed note when the reset was not saved', async () => {
    let resolveReset: (saved: boolean) => void = () => undefined;
    const onReset = jest.fn().mockImplementation(() => new Promise<boolean>((resolve) => (resolveReset = resolve)));
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    renderPanel({ transactions: [{ ...buyCrypto, amlReason: undefined }] }, { onReset });

    expect(screen.getByText('Transaction 326324 · AML Pass · Status MissingLiquidity')).toBeInTheDocument();
    typeNote('checked');
    fireEvent.click(screen.getByRole('button', { name: 'AML-Check zurücksetzen' }));

    expect(await screen.findByRole('button', { name: 'Wird zurückgesetzt...' })).toBeDisabled();
    resolveReset(false);
    await waitFor(() => expect(screen.getByRole('button', { name: 'AML-Check zurücksetzen' })).toBeEnabled());
    expect(noteField()).toHaveValue('checked');
  });
});

describe.each([
  ['BuyCrypto', buyCrypto],
  ['BuyFiat', failedBuyFiat],
])('AmlCheckPendingPanel %s reset button', (_source, tx) => {
  beforeEach(() => {
    mockStaffName.name = 'Alice';
    mockStaffName.isLoading = false;
  });

  afterEach(() => jest.restoreAllMocks());

  it('needs a note, not only whitespace', () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    const { props } = renderPanel({ transactions: [tx] });
    const button = screen.getByRole('button', { name: 'AML-Check zurücksetzen' });

    expect(noteField()).toBeRequired();
    expect(button).toBeDisabled();
    typeNote(' \n\t ');
    expect(button).toBeDisabled();
    fireEvent.click(button);
    fireEvent.keyDown(noteField(), { key: 'Enter' });
    expect(window.confirm).not.toHaveBeenCalled();
    expect(props.onReset).not.toHaveBeenCalled();

    typeNote('checked');
    expect(button).toBeEnabled();
  });

  it.each(['saving', 'loading', 'missing clerk'])('stays disabled with a note while %s', (state) => {
    mockStaffName.isLoading = state === 'loading';
    mockStaffName.name = state === 'missing clerk' ? undefined : 'Alice';
    renderPanel({ transactions: [tx] }, { isSaving: state === 'saving' });
    typeNote('checked');

    expect(screen.getByRole('button', { name: 'AML-Check zurücksetzen' })).toBeDisabled();
  });
});

describe('AmlCheckPendingPanel referrer waiver row', () => {
  beforeEach(() => {
    mockAuth.session = { role: 'Compliance' };
    mockClearRow.mockReset();
  });

  it('offers the waiver row for a pending transaction held by InvalidKycStatusRefUser', () => {
    const onRefUserKycCleared = jest.fn().mockResolvedValue(undefined);
    render(
      <AmlCheckPendingPanel
        data={{ ...data, transactions: [held('InvalidKycStatusRefUser', 'InvalidKycStatusRefUser')] }}
        isSaving={true}
        onUpdate={jest.fn()}
        onReset={jest.fn()}
        onRefUserKycCleared={onRefUserKycCleared}
      />,
    );

    expect(mockClearRow).toHaveBeenCalledWith({ userDataId: 322190, disabled: true, onCleared: onRefUserKycCleared });
  });

  it('hides the waiver row for any other comment', () => {
    renderPanel();

    expect(mockClearRow).not.toHaveBeenCalled();
  });

  it('hides the waiver row when the user data id is missing', () => {
    renderPanel({
      userData: { kycStatus: 'Check', kycLevel: 50 } as ComplianceUserData['userData'],
      transactions: [held('InvalidKycStatusRefUser', 'InvalidKycStatusRefUser')],
    });

    expect(mockClearRow).not.toHaveBeenCalled();
  });
});

describe('AmlCheckPendingPanel Scorechain acknowledgement row', () => {
  beforeEach(() => {
    mockAuth.session = { role: 'Compliance' };
    mockClearRow.mockReset();
    mockScorechainClearRow.mockReset();
  });

  it('offers the row for a pending BuyCrypto held by ScorechainHighRisk', () => {
    const onScorechainCleared = jest.fn().mockResolvedValue(undefined);
    render(
      <AmlCheckPendingPanel
        data={{ ...data, transactions: [pendingTx] }}
        isSaving={true}
        onUpdate={jest.fn()}
        onReset={jest.fn()}
        onScorechainCleared={onScorechainCleared}
      />,
    );

    expect(mockScorechainClearRow).toHaveBeenCalledWith({
      target: { kind: 'buyCrypto', id: 130504 },
      hold: 'HighRisk',
      disabled: true,
      onCleared: onScorechainCleared,
    });
  });

  it('offers the row for a pending BuyFiat held by ScorechainUnavailable', () => {
    renderPanel({
      transactions: [
        {
          ...pendingTx,
          buyCryptoId: undefined,
          buyFiatId: 88,
          sourceType: 'BuyFiat',
          comment: 'ScorechainUnavailable',
          amlHolds: ['ScorechainUnavailable'],
        },
      ],
    });

    expect(mockScorechainClearRow).toHaveBeenCalledWith({
      target: { kind: 'buyFiat', id: 88 },
      hold: 'Unavailable',
      disabled: false,
      onCleared: undefined,
    });
  });

  it('hides the row for any other comment', () => {
    renderPanel({ transactions: [held('InvalidKycStatusRefUser', 'InvalidKycStatusRefUser')] });

    expect(mockScorechainClearRow).not.toHaveBeenCalled();
  });

  it('hides the row when the transaction has neither a BuyCrypto nor a BuyFiat id', () => {
    renderPanel({ transactions: [{ ...pendingTx, buyCryptoId: undefined }] });

    expect(mockScorechainClearRow).not.toHaveBeenCalled();
  });

  it('warns that Reset does not resolve a Scorechain high-risk hold', () => {
    renderPanel();

    expect(screen.queryByText(RESET_SCORECHAIN_HOLD_HINT)).not.toBeInTheDocument();
    fireEvent.change(amlCheckSelect(), { target: { value: 'Reset' } });

    expect(screen.getByText(RESET_SCORECHAIN_HOLD_HINT)).toBeInTheDocument();
    expect(screen.queryByText(RESET_REF_USER_KYC_HOLD_HINT)).not.toBeInTheDocument();
  });

  it('does not warn on Reset for an unavailable screening, which Reset may resolve', () => {
    renderPanel({ transactions: [held('ScorechainUnavailable', 'ScorechainUnavailable')] });

    fireEvent.change(amlCheckSelect(), { target: { value: 'Reset' } });

    expect(screen.queryByText(RESET_SCORECHAIN_HOLD_HINT)).not.toBeInTheDocument();
  });

  it('does not warn on Reset for a high-risk hold it cannot acknowledge', () => {
    renderPanel({ transactions: [{ ...pendingTx, buyCryptoId: undefined }] });

    fireEvent.change(amlCheckSelect(), { target: { value: 'Reset' } });

    expect(screen.queryByText(RESET_SCORECHAIN_HOLD_HINT)).not.toBeInTheDocument();
  });

  it('warns that Reset does not resolve a referrer hold', () => {
    renderPanel({ transactions: [held('InvalidKycStatusRefUser', 'InvalidKycStatusRefUser')] });

    fireEvent.change(amlCheckSelect(), { target: { value: 'Reset' } });

    expect(screen.getByText(RESET_REF_USER_KYC_HOLD_HINT)).toBeInTheDocument();
    expect(screen.queryByText(RESET_SCORECHAIN_HOLD_HINT)).not.toBeInTheDocument();
  });

  it('does not warn on Reset for a referrer hold without a user data id', () => {
    renderPanel({
      userData: { kycStatus: 'Check', kycLevel: 50 } as ComplianceUserData['userData'],
      transactions: [held('InvalidKycStatusRefUser', 'InvalidKycStatusRefUser')],
    });

    fireEvent.change(amlCheckSelect(), { target: { value: 'Reset' } });

    expect(screen.queryByText(RESET_REF_USER_KYC_HOLD_HINT)).not.toBeInTheDocument();
  });

  it('tells the clerk that a failed name check is no hit and that Reset repeats it', () => {
    renderPanel({ transactions: [held('NameCheckUnavailable', 'NameCheckUnavailable')] });

    expect(screen.getByText(NAME_CHECK_UNAVAILABLE_HINT)).toBeInTheDocument();
  });

  it('shows the name-check hint next to another error in the comment', () => {
    renderPanel({ transactions: [held('UserDataBlocked;NameCheckUnavailable', 'NameCheckUnavailable')] });

    expect(screen.getByText(NAME_CHECK_UNAVAILABLE_HINT)).toBeInTheDocument();
  });

  it('keeps the name-check hint visible when Reset is chosen', () => {
    renderPanel({ transactions: [held('NameCheckUnavailable', 'NameCheckUnavailable')] });

    fireEvent.change(amlCheckSelect(), { target: { value: 'Reset' } });

    expect(screen.getByText(NAME_CHECK_UNAVAILABLE_HINT)).toBeInTheDocument();
  });

  it.each<[string, TransactionAmlHold[]]>([
    ['ScorechainHighRisk', ['ScorechainHighRisk']],
    ['NameCheckWithBirthday', []],
    ['NameCheckWithoutKYC', []],
  ])('shows no name-check hint for the comment %s', (comment, amlHolds) => {
    renderPanel({ transactions: [held(comment, ...amlHolds)] });

    expect(screen.queryByText(NAME_CHECK_UNAVAILABLE_HINT)).not.toBeInTheDocument();
  });

  it('words the name-check hint so that it is not read as a sanction finding', () => {
    expect(NAME_CHECK_UNAVAILABLE_HINT).toBe(
      'Der Namenscheck konnte nicht ausgeführt werden. Das ist kein Treffer. Reset wiederholt ihn.',
    );
  });

  it('names the action the clerk has to use instead of Reset', () => {
    expect(RESET_SCORECHAIN_HOLD_HINT).toBe(
      'Reset hilft hier nicht: Die Scorechain-Warnung kommt bei jeder Prüfung wieder. Verwende «Scorechain quittieren».',
    );
    expect(RESET_REF_USER_KYC_HOLD_HINT).toBe(
      'Reset hilft hier nicht: Der Empfehler blockiert die Zahlung bei jeder Prüfung wieder. Verwende «Empfehler-Check aufheben».',
    );
  });
});

describe('AmlCheckPendingPanel monthly limit acknowledgement row', () => {
  beforeEach(() => {
    mockAuth.session = { role: 'Compliance' };
    mockMonthlyLimitClearRow.mockReset();
  });

  it('offers the row for a pending BuyCrypto held by MonthlyLimitReached', () => {
    const onScorechainCleared = jest.fn().mockResolvedValue(undefined);
    render(
      <AmlCheckPendingPanel
        data={{ ...data, transactions: [held('MonthlyLimitReached', 'MonthlyLimitReached')] }}
        isSaving={true}
        onUpdate={jest.fn()}
        onReset={jest.fn()}
        onScorechainCleared={onScorechainCleared}
      />,
    );

    expect(mockMonthlyLimitClearRow).toHaveBeenCalledWith({
      target: { kind: 'buyCrypto', id: 130504 },
      disabled: true,
      onCleared: onScorechainCleared,
    });
    expect(mockMonthlyLimitClearRow.mock.calls[0][0]).not.toHaveProperty('hold');
  });

  it('offers the row for a pending BuyFiat held by MonthlyLimitReached', () => {
    renderPanel({
      transactions: [
        {
          ...pendingTx,
          buyCryptoId: undefined,
          buyFiatId: 88,
          sourceType: 'BuyFiat',
          comment: 'MonthlyLimitReached',
          amlHolds: ['MonthlyLimitReached'],
        },
      ],
    });

    expect(mockMonthlyLimitClearRow).toHaveBeenCalledWith({
      target: { kind: 'buyFiat', id: 88 },
      disabled: false,
      onCleared: undefined,
    });
  });

  it('offers the row when MonthlyLimitReached is one of several holds', () => {
    renderPanel({
      transactions: [
        held('OtherError; MonthlyLimitReached ;NameCheckUnavailable', 'MonthlyLimitReached', 'NameCheckUnavailable'),
      ],
    });

    expect(mockMonthlyLimitClearRow).toHaveBeenCalledWith({
      target: { kind: 'buyCrypto', id: 130504 },
      disabled: false,
      onCleared: undefined,
    });
  });

  it('hides the row when the transaction has neither a BuyCrypto nor a BuyFiat id', () => {
    renderPanel({
      transactions: [
        { ...held('MonthlyLimitReached', 'MonthlyLimitReached'), buyCryptoId: undefined, buyFiatId: undefined },
      ],
    });

    expect(mockMonthlyLimitClearRow).not.toHaveBeenCalled();
  });

  it.each<TransactionAmlHold>(['ScorechainHighRisk', 'InvalidKycStatusRefUser'])(
    'hides the row for the hold %s',
    (hold) => {
      renderPanel({ transactions: [held(hold, hold)] });

      expect(mockMonthlyLimitClearRow).not.toHaveBeenCalled();
    },
  );

  it('prefers buyCrypto when both ids are set', () => {
    renderPanel({
      transactions: [{ ...held('MonthlyLimitReached', 'MonthlyLimitReached'), buyCryptoId: 130504, buyFiatId: 88 }],
    });

    expect(mockMonthlyLimitClearRow).toHaveBeenCalledWith({
      target: { kind: 'buyCrypto', id: 130504 },
      disabled: false,
      onCleared: undefined,
    });
  });

  it('warns that Reset does not resolve a monthly-limit hold, and only after Reset is chosen', () => {
    renderPanel({ transactions: [held('MonthlyLimitReached', 'MonthlyLimitReached')] });

    expect(screen.queryByText(RESET_MONTHLY_LIMIT_HOLD_HINT)).not.toBeInTheDocument();
    fireEvent.change(amlCheckSelect(), { target: { value: 'Reset' } });

    expect(screen.getByText(RESET_MONTHLY_LIMIT_HOLD_HINT)).toBeInTheDocument();
  });

  it('does not warn on Reset for a monthly-limit hold it cannot acknowledge', () => {
    renderPanel({
      transactions: [{ ...held('MonthlyLimitReached', 'MonthlyLimitReached'), buyCryptoId: undefined }],
    });

    fireEvent.change(amlCheckSelect(), { target: { value: 'Reset' } });

    expect(screen.queryByText(RESET_MONTHLY_LIMIT_HOLD_HINT)).not.toBeInTheDocument();
  });

  it('shows the Scorechain and the monthly-limit reset hints together', () => {
    renderPanel({
      transactions: [held('ScorechainHighRisk;MonthlyLimitReached', 'ScorechainHighRisk', 'MonthlyLimitReached')],
    });

    fireEvent.change(amlCheckSelect(), { target: { value: 'Reset' } });

    expect(screen.getByText(RESET_SCORECHAIN_HOLD_HINT)).toBeInTheDocument();
    expect(screen.getByText(RESET_MONTHLY_LIMIT_HOLD_HINT)).toBeInTheDocument();
  });

  it('names the monthly-limit action the clerk has to use instead of Reset', () => {
    expect(RESET_MONTHLY_LIMIT_HOLD_HINT).toBe(
      'Reset hilft hier nicht: Das Monatslimit kommt bei jeder Prüfung wieder. Verwende «Monatslimit quittieren».',
    );
  });
});

// The holds come from the API's typed list only; the comment is shown, never parsed.
describe('AmlCheckPendingPanel AML holds from the API', () => {
  const allHolds =
    'ScorechainHighRisk;ScorechainUnavailable;MonthlyLimitReached;NameCheckUnavailable;InvalidKycStatusRefUser';

  beforeEach(() => {
    mockAuth.session = { role: 'Compliance' };
    mockNavigate.mockReset();
    mockClearRow.mockReset();
    mockScorechainClearRow.mockReset();
    mockMonthlyLimitClearRow.mockReset();
  });

  it.each<[string, TransactionAmlHold[] | undefined]>([
    ['without the hold list (an API before the field)', undefined],
    ['with an empty hold list', []],
  ])('shows no hold row, hint or link %s, whatever the comment says', (_case, amlHolds) => {
    renderPanel({ transactions: [{ ...pendingTx, comment: allHolds, amlHolds }] });

    expect(mockClearRow).not.toHaveBeenCalled();
    expect(mockScorechainClearRow).not.toHaveBeenCalled();
    expect(mockMonthlyLimitClearRow).not.toHaveBeenCalled();
    expect(screen.queryByText(NAME_CHECK_UNAVAILABLE_HINT)).not.toBeInTheDocument();
    expect(screen.getByText(allHolds)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: allHolds })).not.toBeInTheDocument();

    fireEvent.change(amlCheckSelect(), { target: { value: 'Reset' } });

    expect(screen.queryByText(RESET_SCORECHAIN_HOLD_HINT)).not.toBeInTheDocument();
    expect(screen.queryByText(RESET_MONTHLY_LIMIT_HOLD_HINT)).not.toBeInTheDocument();
    expect(screen.queryByText(RESET_REF_USER_KYC_HOLD_HINT)).not.toBeInTheDocument();
  });

  it('shows every reported hold although the comment names none of them', () => {
    renderPanel({
      transactions: [
        held(
          'Manual note',
          'ScorechainHighRisk',
          'ScorechainUnavailable',
          'MonthlyLimitReached',
          'NameCheckUnavailable',
          'InvalidKycStatusRefUser',
        ),
      ],
    });

    expect(mockClearRow).toHaveBeenCalledWith({ userDataId: 322190, disabled: false, onCleared: undefined });
    expect(mockScorechainClearRow).toHaveBeenCalledWith({
      target: { kind: 'buyCrypto', id: 130504 },
      hold: 'HighRisk',
      disabled: false,
      onCleared: undefined,
    });
    expect(mockMonthlyLimitClearRow).toHaveBeenCalledWith({
      target: { kind: 'buyCrypto', id: 130504 },
      disabled: false,
      onCleared: undefined,
    });
    expect(screen.getByText(NAME_CHECK_UNAVAILABLE_HINT)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Manual note' }));
    expect(mockNavigate).toHaveBeenCalledWith(
      { pathname: '/compliance/scorechain/user/322190', search: '?highlight=buyCrypto:130504' },
      { clearParams: ['status', 'search'] },
    );

    fireEvent.change(amlCheckSelect(), { target: { value: 'Reset' } });

    expect(screen.getByText(RESET_SCORECHAIN_HOLD_HINT)).toBeInTheDocument();
    expect(screen.getByText(RESET_MONTHLY_LIMIT_HOLD_HINT)).toBeInTheDocument();
    expect(screen.getByText(RESET_REF_USER_KYC_HOLD_HINT)).toBeInTheDocument();
  });
});
