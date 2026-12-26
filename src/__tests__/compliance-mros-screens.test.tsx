// The MROS screens (create and detail) of the compliance area, with their way back (CONTRIBUTING.md, "Navigation: the
// way back"): Cancel uses the way back of the page, which leads to the parent page when the screen was opened directly.

const mockGetMrosById = jest.fn();
const mockUpdateMros = jest.fn();
const mockGetUserData = jest.fn();
const mockCreateMros = jest.fn();
const mockGetProfile = jest.fn();
const mockNavigate = jest.fn();
const mockReset = jest.fn();
const mockLayoutOptions = jest.fn();
const mockCustomValidators: Array<(value: string) => true | string> = [];

let mockRouteId: string | undefined = '5';
let mockPathname = '/compliance/mros/5';
let mockFormData: Record<string, string> = {};
let mockIsValid = true;

jest.mock('@dfx.swiss/react', () => ({
  Utils: { createRules: (rules: unknown) => rules },
  Validations: {
    Required: { required: true },
    Custom: (validate: (value: string) => true | string) => {
      mockCustomValidators.push(validate);
      return { validate };
    },
  },
  useUser: () => ({ getProfile: mockGetProfile }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  // a submit of the form (Enter in a field) runs onSubmit like the button
  Form: ({ children, onSubmit }: { children: React.ReactNode; onSubmit: () => void }) => (
    <form
      data-testid="form"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
    </form>
  ),
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div data-testid="spinner" />,
  StyledButton: ({
    label,
    onClick,
    disabled,
    isLoading,
  }: {
    label: string;
    onClick?: () => void;
    disabled?: boolean;
    isLoading?: boolean;
  }) => (
    <button type="button" onClick={onClick} disabled={disabled || isLoading}>
      {label}
    </button>
  ),
  StyledButtonColor: { WHITE: 'white', BLUE: 'blue' },
  StyledButtonWidth: { FULL: 'full', MD: 'md' },
  StyledDropdown: ({ items, labelFunc }: { items: ReadonlyArray<string>; labelFunc: (item: string) => string }) => (
    <div data-testid="dropdown">{items.map(labelFunc).join(',')}</div>
  ),
  StyledInput: ({ name }: { name: string }) => <input aria-label={name} />,
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

jest.mock('react-hook-form', () => ({
  useForm: () => ({
    control: {},
    handleSubmit: (submit: (data: Record<string, string>) => void) => () => submit(mockFormData),
    formState: { isValid: mockIsValid, errors: {} },
    reset: mockReset,
  }),
}));

jest.mock('react-router-dom', () => ({
  useParams: () => ({ id: mockRouteId }),
  // opened directly (no page before): the way back opens the parent page
  useLocation: () => ({ pathname: mockPathname, key: 'default' }),
  UNSAFE_DataRouterContext: jest.requireActual('react').createContext(undefined),
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

jest.mock('src/contexts/layout.context', () => ({
  useLayoutContext: () => ({ rootRef: { current: null } }),
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, key: string) => key,
    translateError: (key: string) => key,
  }),
}));

jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({
    getMrosById: mockGetMrosById,
    updateMros: mockUpdateMros,
    getUserData: mockGetUserData,
    createMros: mockCreateMros,
  }),
}));

jest.mock('src/hooks/guard.hook', () => ({
  useComplianceGuard: () => undefined,
}));

jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockLayoutOptions(options),
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ComplianceMrosCreateScreen from 'src/screens/compliance-mros-create.screen';
import ComplianceMrosDetailScreen from 'src/screens/compliance-mros-detail.screen';

const ENTRY = {
  id: 5,
  created: '2026-12-01T10:00:00.000Z',
  updated: '2026-12-02T10:00:00.000Z',
  userData: { id: 77 },
  status: 'Draft',
  submissionDate: '2026-12-03T00:00:00.000Z',
  authorityReference: 'MROS-1',
  caseManager: 'Case Manager',
  reason: 'Reason',
  action: 'Action',
  indicators: JSON.stringify(['0002M', '9999X']),
  personOverrides: JSON.stringify({
    gender: 'F',
    middleName: 'M',
    birthPlace: 'Bern',
    profession: 'Teacher',
    sourceOfWealth: 'Salary',
    canton: 'BE',
    idDocIssueDate: '2020-01-01',
    idDocValidUntil: '2030-01-01',
    idDocIssuingCountryCode: 'CH',
  }),
  transactions: [{ id: 11 }],
};

const USER_DATA = {
  transactions: [
    { id: 11, type: 'BuyCrypto', inputAmount: 100, inputAsset: 'CHF' },
    { id: 12, type: undefined, inputAmount: null, inputAsset: undefined },
    { id: 13, type: 'BuyFiat', inputAmount: 7, inputAsset: undefined },
  ],
};

async function renderDetail(): Promise<void> {
  render(<ComplianceMrosDetailScreen />);
  await waitFor(() => expect(screen.queryByTestId('spinner')).not.toBeInTheDocument());
}

function checkbox(name: string): HTMLInputElement {
  const label = screen.getByText(name).closest('label') as HTMLElement;
  return label.querySelector('input') as HTMLInputElement;
}

describe('ComplianceMrosDetailScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRouteId = '5';
    mockPathname = '/compliance/mros/5';
    mockFormData = {
      status: 'Submitted',
      submissionDate: '2026-12-04',
      authorityReference: 'MROS-2',
      caseManager: 'Case Manager',
      reason: 'R',
      action: 'A',
      gender: 'F',
      middleName: '',
      birthPlace: '',
      profession: '',
      sourceOfWealth: '',
      canton: '',
      idDocIssueDate: '',
      idDocValidUntil: '',
      idDocIssuingCountryCode: 'CH',
    };
    mockGetMrosById.mockResolvedValue(ENTRY);
    mockGetUserData.mockResolvedValue(USER_DATA);
    mockUpdateMros.mockResolvedValue(undefined);
  });

  it('keeps the way back of the header on', () => {
    mockRouteId = undefined;
    render(<ComplianceMrosDetailScreen />);
    expect(mockLayoutOptions).toHaveBeenCalledWith({ title: 'MROS Report', backButton: true });
    // without an id nothing loads
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
    expect(mockGetMrosById).not.toHaveBeenCalled();
  });

  it('loads the report, fills the form and lists indicators and transactions', async () => {
    await renderDetail();
    expect(mockGetMrosById).toHaveBeenCalledWith(5);
    expect(mockReset).toHaveBeenCalledWith({
      status: 'Draft',
      submissionDate: '2026-12-03',
      authorityReference: 'MROS-1',
      caseManager: 'Case Manager',
      reason: 'Reason',
      action: 'Action',
      gender: 'F',
      middleName: 'M',
      birthPlace: 'Bern',
      profession: 'Teacher',
      sourceOfWealth: 'Salary',
      canton: 'BE',
      idDocIssueDate: '2020-01-01',
      idDocValidUntil: '2030-01-01',
      idDocIssuingCountryCode: 'CH',
    });
    expect(screen.getByTestId('dropdown')).toHaveTextContent('Draft,Submitted,Confirmed,Closed');
    // a stored code that is no default is offered as well
    expect(checkbox('9999X').checked).toBe(true);
    expect(checkbox('1004V').checked).toBe(false);
    expect(checkbox('#11').checked).toBe(true);
    expect(checkbox('#12').checked).toBe(false);
    expect(screen.getByText('100 CHF')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('-')).toBeInTheDocument();
  });

  it('fills empty fields for a report without optional values and keeps going without user data', async () => {
    mockGetMrosById.mockResolvedValue({
      ...ENTRY,
      submissionDate: undefined,
      authorityReference: undefined,
      reason: undefined,
      action: undefined,
      indicators: undefined,
      personOverrides: undefined,
      transactions: undefined,
    });
    mockGetUserData.mockRejectedValue(new Error('offline'));
    await renderDetail();
    expect(mockReset).toHaveBeenCalledWith(
      expect.objectContaining({ submissionDate: '', authorityReference: '', reason: '', action: '', gender: '' }),
    );
    expect(screen.getByText('No transactions available for this user.')).toBeInTheDocument();
  });

  it('reads malformed indicators and overrides as empty', async () => {
    mockGetMrosById.mockResolvedValue({ ...ENTRY, indicators: 'not json', personOverrides: '{broken' });
    await renderDetail();
    expect(mockReset).toHaveBeenCalledWith(expect.objectContaining({ gender: '', canton: '' }));
    expect(checkbox('0002M').checked).toBe(false);
  });

  it('shows a load error', async () => {
    mockGetMrosById.mockRejectedValue(new Error('not found'));
    await renderDetail();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('not found');
  });

  it('says that there is no report under the id', async () => {
    mockGetMrosById.mockResolvedValue(undefined);
    await renderDetail();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('MROS report not found');
    expect(mockReset).not.toHaveBeenCalled();
  });

  it('saves nothing once the route has no id any more', async () => {
    const view = render(<ComplianceMrosDetailScreen />);
    await waitFor(() => expect(screen.queryByTestId('spinner')).not.toBeInTheDocument());
    mockRouteId = undefined;
    view.rerender(<ComplianceMrosDetailScreen />);
    await act(async () => fireEvent.submit(screen.getByTestId('form')));
    expect(mockUpdateMros).not.toHaveBeenCalled();
  });

  it('saves an empty gender and issuing country as absent', async () => {
    mockFormData = { ...mockFormData, gender: '', idDocIssuingCountryCode: '' };
    await renderDetail();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(mockUpdateMros).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        personOverrides: expect.objectContaining({ gender: undefined, idDocIssuingCountryCode: undefined }),
      }),
    );
  });

  it('toggles indicators and transactions and saves them with the form, then reloads', async () => {
    await renderDetail();
    fireEvent.click(checkbox('1004V'));
    fireEvent.click(checkbox('0002M'));
    fireEvent.click(checkbox('#12'));
    fireEvent.click(checkbox('#11'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));

    expect(mockUpdateMros).toHaveBeenCalledWith(5, {
      status: 'Submitted',
      submissionDate: '2026-12-04',
      authorityReference: 'MROS-2',
      caseManager: 'Case Manager',
      reason: 'R',
      action: 'A',
      indicators: ['9999X', '1004V'],
      personOverrides: {
        gender: 'F',
        middleName: undefined,
        birthPlace: undefined,
        profession: undefined,
        sourceOfWealth: undefined,
        canton: undefined,
        idDocIssueDate: undefined,
        idDocValidUntil: undefined,
        idDocIssuingCountryCode: 'CH',
      },
      transactionIds: [12],
    });
    expect(mockGetMrosById).toHaveBeenCalledTimes(2);
    expect(screen.getByText('MROS report saved successfully')).toBeInTheDocument();
  });

  it('saves empty optional fields as absent', async () => {
    mockFormData = { ...mockFormData, submissionDate: '', authorityReference: '', reason: '', action: '' };
    await renderDetail();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(mockUpdateMros).toHaveBeenCalledWith(
      5,
      expect.objectContaining({ submissionDate: undefined, authorityReference: undefined, reason: undefined }),
    );
  });

  it('shows an Error and a non-Error failure of the save', async () => {
    await renderDetail();
    mockUpdateMros.mockRejectedValueOnce(new Error('rejected'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(screen.getByTestId('error-hint')).toHaveTextContent('rejected');

    mockUpdateMros.mockRejectedValueOnce('offline');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
  });

  it('leaves with Cancel to the MROS list when the report was opened directly', async () => {
    await renderDetail();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mockNavigate).toHaveBeenCalledWith('/compliance/mros', { replace: true });
  });
});

describe('ComplianceMrosCreateScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCustomValidators.splice(0);
    mockPathname = '/compliance/mros/create';
    mockIsValid = true;
    mockFormData = { userDataId: '77', status: 'Draft', submissionDate: '2026-12-04', authorityReference: 'MROS-3' };
    mockGetProfile.mockResolvedValue({ firstName: 'Ada', lastName: 'Lovelace' });
    mockCreateMros.mockResolvedValue(undefined);
  });

  // Create stays disabled until the profile's answer has set the case manager: a click before that hits a disabled
  // button and creates nothing. So wait for the enabled button, not only for the call of getProfile.
  async function renderCreate(): Promise<void> {
    render(<ComplianceMrosCreateScreen />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create MROS' })).toBeEnabled());
  }

  // Without a case manager Create is disabled before and after the profile's answer, so waiting for a state proves
  // nothing: the answer is held and settled inside an awaited act, and the case asserts only after it was handled.
  async function renderCreateWithoutCaseManager(answer: 'empty' | 'failed'): Promise<void> {
    let settle!: (profile: undefined) => void;
    let fail!: (error: Error) => void;
    const profile = new Promise<undefined>((resolve, reject) => {
      settle = resolve;
      fail = reject;
    });
    mockGetProfile.mockReturnValue(profile);
    render(<ComplianceMrosCreateScreen />);
    await waitFor(() => expect(mockGetProfile).toHaveBeenCalled());
    await act(async () => {
      if (answer === 'empty') {
        settle(undefined);
      } else {
        fail(new Error('offline'));
      }
      await profile.catch(() => undefined);
    });
  }

  // Create MROS stays disabled until the profile's case manager is set. The screen sets it in getProfile().then(...),
  // which can run outside act; React then renders it on a later task, after the act of renderCreate. A click on the
  // still disabled button does nothing, so a case that submits waits for the enabled button first.
  async function renderReadyCreate(): Promise<void> {
    await renderCreate();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create MROS' })).toBeEnabled());
  }

  it('keeps the way back of the header on and checks the user data id', async () => {
    await renderCreate();
    expect(mockLayoutOptions).toHaveBeenCalledWith({ title: 'MROS erfassen', backButton: true });
    expect(screen.getByTestId('dropdown')).toHaveTextContent('Draft,Submitted,Confirmed,Closed');
    const validate = mockCustomValidators[mockCustomValidators.length - 1];
    expect(validate('abc')).toBe('pattern');
    expect(validate('12')).toBe(true);
  });

  it('creates the report with the case manager of the profile and shows only the success, no Back', async () => {
    await renderReadyCreate();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create MROS' })));
    expect(mockCreateMros).toHaveBeenCalledWith({
      userDataId: 77,
      status: 'Draft',
      submissionDate: '2026-12-04',
      authorityReference: 'MROS-3',
      caseManager: 'Ada Lovelace',
    });
    expect(screen.getByText('MROS created successfully')).toBeInTheDocument();
    // the way back is the header's (CONTRIBUTING.md, "Navigation: the way back"): no Back at the bottom
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
  });

  it('sends empty optional fields as absent', async () => {
    mockFormData = { userDataId: '77', status: 'Draft', submissionDate: '', authorityReference: '' };
    await renderReadyCreate();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create MROS' })));
    expect(mockCreateMros).toHaveBeenCalledWith(
      expect.objectContaining({ submissionDate: undefined, authorityReference: undefined }),
    );
  });

  it('creates nothing without a case manager (an empty profile)', async () => {
    await renderCreateWithoutCaseManager('empty');
    expect(screen.getByRole('button', { name: 'Create MROS' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Create MROS' }));
    expect(mockCreateMros).not.toHaveBeenCalled();
  });

  it('creates nothing when the profile cannot be loaded', async () => {
    await renderCreateWithoutCaseManager('failed');
    expect(screen.getByRole('button', { name: 'Create MROS' })).toBeDisabled();
    // a submit of the form (Enter) creates nothing either
    await act(async () => fireEvent.submit(screen.getByTestId('form')));
    expect(mockCreateMros).not.toHaveBeenCalled();
  });

  it('shows an Error and a non-Error failure of the creation', async () => {
    await renderReadyCreate();
    mockCreateMros.mockRejectedValueOnce(new Error('rejected'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create MROS' })));
    expect(screen.getByTestId('error-hint')).toHaveTextContent('rejected');

    mockCreateMros.mockRejectedValueOnce('offline');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create MROS' })));
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
  });

  it('leaves with Cancel to the MROS list when the form was opened directly', async () => {
    await renderCreate();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mockNavigate).toHaveBeenCalledWith('/compliance/mros', { replace: true });
  });
});
