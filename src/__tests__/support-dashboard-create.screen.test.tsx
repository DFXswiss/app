// Unit tests for SupportDashboardCreateScreen: the ticket types it offers, the customer search, its own checks and the
// request it sends. The hooks are mocked so the screen renders without the app shell.

const mockCreateIssue = jest.fn();
const mockSearchUsers = jest.fn();
const mockNavigate = jest.fn();
const mockToBase64 = jest.fn();
let mockStaffUser: { capabilities: object } | undefined;
let mockClerk: { name?: string; isLoading: boolean; error?: string };

jest.mock('@dfx.swiss/react', () => ({
  SupportIssueType: { GENERIC_ISSUE: 'GenericIssue', BUG_REPORT: 'BugReport', SECURITY_ISSUE: 'SecurityIssue' },
  SupportIssueReason: { OTHER: 'Other', DATA_REQUEST: 'DataRequest' },
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { SM: 'sm' },
  StyledLoadingSpinner: () => <div data-testid="loading-spinner" />,
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));
jest.mock('src/components/compliance/staff-identity', () => ({
  STAFF_NAME_MISSING: 'No verified name',
  staffNameLoadError: (error: string) => `Name not loaded: ${error}`,
}));
jest.mock('src/config/labels', () => ({
  IssueReasonLabels: { Other: 'Other', DataRequest: 'Data request' },
  IssueTypeLabels: { GenericIssue: 'Generic issue', BugReport: 'Bug report', SecurityIssue: 'Security' },
}));
jest.mock('src/contexts/session-user.context', () => ({ useSessionUser: () => ({ user: mockStaffUser }) }));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));
jest.mock('src/hooks/guard.hook', () => ({ useSupportDashboardGuard: () => undefined }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('src/hooks/staff-verified-name.hook', () => ({ useStaffVerifiedName: () => mockClerk }));
jest.mock('src/hooks/support-dashboard.hook', () => ({
  ASSIGNABLE_DEPARTMENTS: ['Support', 'Compliance'],
  useSupportDashboard: () => ({ createIssue: mockCreateIssue, searchUsers: mockSearchUsers }),
}));
jest.mock('src/util/utils', () => ({ toBase64: (file: File) => mockToBase64(file) }));

import { act, fireEvent, render, screen } from '@testing-library/react';
import SupportDashboardCreateScreen from 'src/screens/support-dashboard-create.screen';

const CUSTOMER = {
  id: 7,
  name: 'Ada Example',
  mail: 'ada@example.com',
  kycStatus: 'Completed',
  accountType: 'Personal',
};
const SEARCH = 'Search by name, email, ID, IBAN...';

const searchInput = () => screen.getByPlaceholderText(SEARCH) as HTMLInputElement;
const select = (label: string) =>
  screen.getByText(label, { selector: 'label' }).parentElement?.querySelector('select') as HTMLSelectElement;
const optionsOf = (label: string) => Array.from(select(label).options).map((option) => option.textContent);
const submit = () => act(async () => void fireEvent.submit(document.querySelector('form') as HTMLFormElement));

async function search(key: string): Promise<void> {
  fireEvent.change(searchInput(), { target: { value: key } });
  await act(async () => {
    jest.advanceTimersByTime(400);
  });
}

async function selectCustomer(): Promise<void> {
  await search('ada');
  fireEvent.click(screen.getByText('Ada Example'));
}

function fillTexts(title = ' Account taken over ', message = ' Please block it '): void {
  fireEvent.change(screen.getByPlaceholderText('Issue title'), { target: { value: title } });
  fireEvent.change(screen.getByPlaceholderText('Describe the issue...'), { target: { value: message } });
}

describe('SupportDashboardCreateScreen', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockStaffUser = { capabilities: { canCreateSecurityIssue: true } };
    mockClerk = { name: 'Rita', isLoading: false };
    mockSearchUsers.mockResolvedValue([CUSTOMER]);
    mockCreateIssue.mockResolvedValue(undefined);
    mockToBase64.mockResolvedValue('data:application/pdf;base64,AA');
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('creates a security ticket when the API signals the type', async () => {
    render(<SupportDashboardCreateScreen />);
    expect(optionsOf('Type *')).toEqual(['Generic issue', 'Bug report', 'Security']);
    expect(select('Type *')).toHaveValue('GenericIssue');

    await selectCustomer();
    fireEvent.change(select('Type *'), { target: { value: 'SecurityIssue' } });
    fireEvent.change(select('Reason *'), { target: { value: 'DataRequest' } });
    fireEvent.change(select('Department'), { target: { value: 'Compliance' } });
    fillTexts();
    await submit();

    expect(mockCreateIssue).toHaveBeenCalledWith(7, {
      type: 'SecurityIssue',
      reason: 'DataRequest',
      name: 'Account taken over',
      department: 'Compliance',
      author: 'Rita',
      message: 'Please block it',
      file: undefined,
      fileName: undefined,
    });
    expect(mockNavigate).toHaveBeenCalledWith('/support/dashboard');
  });

  it.each([
    ['an older API sends no signal', { capabilities: {} }],
    ['the user is not loaded', undefined],
  ])('offers no security type while %s', (_, user) => {
    mockStaffUser = user;
    render(<SupportDashboardCreateScreen />);

    expect(optionsOf('Type *')).toEqual(['Generic issue', 'Bug report']);
  });

  it('creates a general ticket when the API withdraws the signal after the security type was chosen', async () => {
    const { rerender } = render(<SupportDashboardCreateScreen />);
    await selectCustomer();
    fireEvent.change(select('Type *'), { target: { value: 'SecurityIssue' } });
    fillTexts();

    mockStaffUser = { capabilities: {} };
    rerender(<SupportDashboardCreateScreen />);
    expect(optionsOf('Type *')).toEqual(['Generic issue', 'Bug report']);
    expect(select('Type *')).toHaveValue('GenericIssue');
    await submit();

    expect(mockCreateIssue).toHaveBeenCalledWith(7, expect.objectContaining({ type: 'GenericIssue' }));
  });

  it.each([
    ['a general ticket when the API withdraws the signal', { capabilities: {} }, 'GenericIssue'],
    ['the security ticket when the signal stays', { capabilities: { canCreateSecurityIssue: true } }, 'SecurityIssue'],
  ])('creates %s while the file is read', async (_, user, type) => {
    let finishRead: (data: string) => void = () => undefined;
    mockToBase64.mockReturnValue(new Promise((resolve) => (finishRead = resolve)));
    const { rerender } = render(<SupportDashboardCreateScreen />);
    await selectCustomer();
    fireEvent.change(select('Type *'), { target: { value: 'SecurityIssue' } });
    fillTexts();
    const file = new File(['x'], 'proof.pdf', { type: 'application/pdf' });
    fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [file] } });
    await submit();
    expect(mockCreateIssue).not.toHaveBeenCalled();

    mockStaffUser = user;
    rerender(<SupportDashboardCreateScreen />);
    await act(async () => finishRead('data:application/pdf;base64,AA'));

    expect(mockCreateIssue).toHaveBeenCalledTimes(1);
    expect(mockCreateIssue).toHaveBeenCalledWith(7, expect.objectContaining({ type, fileName: 'proof.pdf' }));
  });

  it('searches from two characters on and shows, closes and reopens the results', async () => {
    render(<SupportDashboardCreateScreen />);
    fireEvent.focus(searchInput());
    await search('a');
    expect(mockSearchUsers).not.toHaveBeenCalled();

    await search('ad');
    expect(mockSearchUsers).toHaveBeenCalledWith('ad');
    expect(screen.getByText('Personal')).toBeInTheDocument();

    fireEvent.mouseDown(searchInput());
    expect(screen.getByText('Ada Example')).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByText('Ada Example')).not.toBeInTheDocument();
    fireEvent.focus(searchInput());
    expect(screen.getByText('Ada Example')).toBeInTheDocument();
  });

  it('shows the running search and only the latest typed key is searched', async () => {
    let answer: (users: object[]) => void = () => undefined;
    mockSearchUsers.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<SupportDashboardCreateScreen />);
    fireEvent.change(searchInput(), { target: { value: 'ad' } });
    await search('ada');
    expect(mockSearchUsers).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();

    await act(async () => answer([]));
    expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
    expect(screen.getByText('No users found')).toBeInTheDocument();
  });

  it('shows no users when the search fails', async () => {
    mockSearchUsers.mockRejectedValue(new Error('down'));
    render(<SupportDashboardCreateScreen />);
    await search('ada');

    expect(screen.getByText('No users found')).toBeInTheDocument();
  });

  it('takes a customer without a name or mail and clears the choice', async () => {
    mockSearchUsers.mockResolvedValue([{ id: 8, kycStatus: 'NotStarted' }]);
    render(<SupportDashboardCreateScreen />);
    await search('8x');
    fireEvent.click(screen.getByText('No name'));
    expect(searchInput().value).toBe('8');
    expect(screen.getByText('KYC: NotStarted')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'x' }));
    expect(searchInput().value).toBe('');
    expect(screen.queryByText('KYC: NotStarted')).not.toBeInTheDocument();
  });

  it('names a chosen customer with name and mail', async () => {
    render(<SupportDashboardCreateScreen />);
    await selectCustomer();

    expect(searchInput().value).toBe('Ada Example (7)');
    expect(screen.getByText('ada@example.com')).toBeInTheDocument();
  });

  it('sends nothing without a customer, a title or a message', async () => {
    render(<SupportDashboardCreateScreen />);
    await submit();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Please select a customer');

    await selectCustomer();
    await submit();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Please fill all required fields');
    fillTexts('Title', ' ');
    await submit();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Please fill all required fields');
    expect(mockCreateIssue).not.toHaveBeenCalled();
  });

  it.each([
    ['has no verified name', undefined, 'No verified name'],
    ['could not be loaded', 'timeout', 'Name not loaded: timeout'],
  ])('sends nothing when the clerk %s', async (_, error, hint) => {
    mockClerk = { isLoading: false, error };
    render(<SupportDashboardCreateScreen />);
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getAllByTestId('error-hint')).toHaveLength(1);

    await selectCustomer();
    fillTexts();
    await submit();
    expect(screen.getAllByTestId('error-hint').map((e) => e.textContent)).toEqual([hint, hint]);
    expect(mockCreateIssue).not.toHaveBeenCalled();
  });

  it('waits for the clerk', () => {
    mockClerk = { isLoading: true };
    render(<SupportDashboardCreateScreen />);

    expect(screen.getByText('…')).toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled();
  });

  it('sends the chosen file and lets it be removed and chosen again', async () => {
    render(<SupportDashboardCreateScreen />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const click = jest.spyOn(input, 'click');
    fireEvent.click(screen.getByRole('button', { name: 'Choose file' }));
    expect(click).toHaveBeenCalled();

    const file = new File(['x'], 'proof.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'x' }));
    expect(screen.queryByText('proof.pdf')).not.toBeInTheDocument();
    fireEvent.change(input, { target: { files: [file] } });

    await selectCustomer();
    fillTexts();
    await submit();
    expect(mockCreateIssue).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ file: 'data:application/pdf;base64,AA', fileName: 'proof.pdf' }),
    );
  });

  it.each([
    ['the message of the API', new Error('Mail is missing'), 'Mail is missing'],
    ['a general text without one', 'refused', 'Failed to create issue'],
  ])('shows %s when the ticket is refused', async (_, reason, text) => {
    mockCreateIssue.mockRejectedValue(reason);
    render(<SupportDashboardCreateScreen />);
    await selectCustomer();
    fillTexts();
    await submit();

    expect(screen.getByTestId('error-hint')).toHaveTextContent(text);
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled();
  });

  it('goes back to the dashboard on cancel', () => {
    render(<SupportDashboardCreateScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(mockNavigate).toHaveBeenCalledWith('/support/dashboard');
  });
});
