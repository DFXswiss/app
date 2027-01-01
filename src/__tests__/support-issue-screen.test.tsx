// The flows of the app's support issue form (src/screens/support-issue.screen.tsx) besides the receiver IBAN check
// (support-issue-receiver-iban.test.tsx): the request it sends for each kind of issue through the shared ticket hook,
// the transaction choice, a new bank account, the link of an order, the limit request and its KYC, and a refusal.
//
// @dfx.swiss/react and @dfx.swiss/react-components are mocked (their ESM build does not load under this repo's test
// command); the form components are wired through react-hook-form, so the screen's own rules decide what it sends.

const mockCreateSupportIssue = jest.fn();
const mockLoadSupportIssue = jest.fn();
const mockNavigate = jest.fn();
const mockLogout = jest.fn();
const mockLayoutOptions = jest.fn();
let mockChatState: { isLoading: boolean; supportIssue?: { uid: string } } = { isLoading: false };
// The /v2/user capabilities of the two gates of this screen, as the API sends them for a verified account and for one
// whose limit request waits for its KYC (as in support-issue-receiver-iban.test.tsx).
const VERIFIED = { createSupportTicket: { available: true }, requestLimitIncrease: { available: true } };
const NOT_VERIFIED = {
  createSupportTicket: { available: true },
  requestLimitIncrease: { available: false, missingPrerequisite: 'Kyc' },
};
// The users of these tests belong to the account of the signed-in session (useAuthContext), so the screen reads them
// (useCustomerUser).
const MOCK_ACCOUNT = 1;
let mockUser: {
  user?: { accountId: number; mail?: string; kyc: { level: number }; capabilities: object };
  isUserLoading: boolean;
} = {
  user: { accountId: MOCK_ACCOUNT, mail: 'name@example.com', kyc: { level: 50 }, capabilities: VERIFIED },
  isUserLoading: false,
};
let mockLoggedIn = true;
let mockBankAccounts: { iban: string; label?: string }[] | undefined;

jest.mock('@dfx.swiss/react', () => ({
  SupportIssueType: {
    GENERIC_ISSUE: 'GenericIssue',
    TRANSACTION_ISSUE: 'TransactionIssue',
    VERIFICATION_CALL: 'VerificationCall',
    KYC_ISSUE: 'KycIssue',
    LIMIT_REQUEST: 'LimitRequest',
    PARTNERSHIP_REQUEST: 'PartnershipRequest',
    NOTIFICATION_OF_CHANGES: 'NotificationOfChanges',
    BUG_REPORT: 'BugReport',
    SECURITY_ISSUE: 'SecurityIssue',
  },
  SupportIssueReason: {
    OTHER: 'Other',
    FUNDS_NOT_RECEIVED: 'FundsNotReceived',
    TRANSACTION_MISSING: 'TransactionMissing',
    REJECT_CALL: 'RejectCall',
    REPEAT_CALL: 'RepeatCall',
    CIVIL_STATUS_CHANGED: 'CivilStatusChanged',
  },
  ReceiveIbanStatus: {
    DFX_IBAN: 'DfxIban',
    NOT_MATCHED: 'NotMatched',
    INVALID_IBAN: 'InvalidIban',
    LOGIN_REQUIRED: 'LoginRequired',
  },
  TransactionState: { WAITING_FOR_PAYMENT: 'WaitingForPayment', COMPLETED: 'Completed' },
  KycLevel: { Link: 0, Completed: 50 },
  // The label tables of src/config/labels.ts read these at load.
  FiatPaymentMethod: {},
  FileType: {},
  FundOrigin: {},
  InvestmentDate: {},
  Limit: {},
  PaymentQuoteStatus: {},
  PhoneCallTime: {},
  TransactionFailureReason: {},
  UserRole: {},
  Utils: {
    createRules: (rules: Record<string, unknown>) => {
      for (const key in rules) {
        const value = rules[key];
        if (Array.isArray(value)) rules[key] = value.filter(Boolean).reduce((a, b) => ({ ...a, ...b }), {});
      }
      return rules;
    },
    // The SDK formats a valid IBAN and answers nothing for another account number.
    formatIban: (iban: string) => (iban.startsWith('XX') ? undefined : `F:${iban}`),
  },
  Validations: {
    get Required() {
      return { required: { value: true, message: 'required' } };
    },
    Custom: (validator: (value: unknown) => true | string) => ({ validate: validator }),
    Iban: () => ({ validate: (value?: string) => !value || /^[A-Z]{2}\d{2}/.test(value) || 'iban' }),
  },
  useAuthContext: () => ({ session: { account: 1 }, getAuthToken: () => 'token-of-account-1' }),
  useBank: () => ({ checkReceiveIban: jest.fn() }),
  useBankAccountContext: () => ({ bankAccounts: mockBankAccounts }),
  useSessionContext: () => ({ isLoggedIn: mockLoggedIn, logout: mockLogout }),
  useSupportChat: () => ({
    createIssue: (request: unknown) => mockCreateSupportIssue(request).then((uid: unknown) => ({ uid })),
  }),
  useSupportChatContext: () => ({
    loadSupportIssue: mockLoadSupportIssue,
    ...mockChatState,
  }),
  useUserContext: () => mockUser,
}));

jest.mock('@dfx.swiss/react-components', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Controller } = require('react-hook-form');
  const enrich = (children: unknown, form: Record<string, unknown>): unknown =>
    React.Children.map(children, (child: any) => {
      if (!React.isValidElement(child)) return child;
      const props: any = child.props ?? {};
      const nested = enrich(props.children, form);
      if (!props.name) return React.cloneElement(child, { children: nested });
      const rules = form.rules as Record<string, unknown>;
      const errors = form.errors as Record<string, unknown>;
      return React.cloneElement(child, {
        control: form.control,
        rules: rules?.[props.name],
        error: errors?.[props.name],
        children: nested,
      });
    });
  const field = (
    name: string,
    label: string | undefined,
    input: (field: any) => unknown,
    control: unknown,
    rules: unknown,
  ) =>
    React.createElement(Controller, {
      control,
      name,
      rules,
      render: ({ field: f }: any) => React.createElement('label', null, label ?? name, input(f)),
    });
  return {
    Form: ({ children, ...form }: any) => React.createElement('form', null, enrich(children, form)),
    StyledInput: ({ control, name, label, rules, placeholder, multiLine }: any) =>
      field(
        name,
        label,
        (f: any) =>
          React.createElement(multiLine ? 'textarea' : 'input', {
            placeholder,
            value: f.value ?? '',
            onChange: (e: any) => f.onChange(e.target.value),
            onBlur: f.onBlur,
          }),
        control,
        rules,
      ),
    StyledFileUpload: ({ control, name, label, rules }: any) =>
      field(
        name,
        label,
        (f: any) =>
          React.createElement('input', {
            type: 'file',
            'data-testid': 'file',
            onChange: (e: any) => f.onChange(e.target.files[0]),
          }),
        control,
        rules,
      ),
    StyledDropdown: ({ control, name, label, items, labelFunc, descriptionFunc, rules, disabled }: any) =>
      field(
        name,
        label,
        (f: any) =>
          React.createElement(
            'select',
            {
              'aria-label': label ?? name,
              disabled,
              value: f.value === undefined ? '' : String(items.indexOf(f.value)),
              onChange: (e: any) => f.onChange(items[Number(e.target.value)]),
            },
            React.createElement('option', { value: '' }, '-'),
            items.map((item: any, index: number) =>
              React.createElement(
                'option',
                { key: index, value: String(index) },
                `${labelFunc(item)}${descriptionFunc ? ` | ${descriptionFunc(item)}` : ''}`,
              ),
            ),
          ),
        control,
        rules,
      ),
    StyledButton: ({ label, onClick, disabled, isLoading }: any) =>
      React.createElement('button', { type: 'button', onClick, disabled: disabled || isLoading }, label),
    StyledVerticalStack: ({ children }: any) => React.createElement('div', null, children),
    StyledLoadingSpinner: () => React.createElement('div', { 'data-testid': 'spinner' }),
    StyledLink: ({ label }: any) => React.createElement('a', null, label),
    SpinnerSize: { LG: 'lg' },
    StyledButtonWidth: { FULL: 'full' },
  };
});

jest.mock('react-i18next', () => ({ Trans: ({ children }: any) => children }));
jest.mock('src/contexts/layout.context', () => ({ useLayoutContext: () => ({ rootRef: { current: null } }) }));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string) => key,
    translateError: (key: string) => key,
    allowedCountries: [],
  }),
}));
jest.mock('src/hooks/guard.hook', () => ({ useUserGuard: jest.fn(), useKycLevelGuard: jest.fn() }));
jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockLayoutOptions(options),
}));
jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate, clearParams: jest.fn() }),
}));
jest.mock('src/components/payment/add-bank-account', () => ({
  AddBankAccount: ({ onSubmit, confirmationText }: any) => (
    <div>
      <p>{confirmationText}</p>
      <button type="button" onClick={() => onSubmit({ iban: 'CH5604835012345678009' })}>
        Add the account
      </button>
    </div>
  ),
}));
jest.mock('src/screens/transaction.screen', () => ({
  TransactionList: function TransactionList({ onSelectTransaction }: any) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { useNavigate } = require('react-router-dom');
    const navigate = useNavigate();
    return (
      <div>
        <button type="button" onClick={() => onSelectTransaction('tx-open', 'WaitingForPayment')}>
          Open order
        </button>
        <button type="button" onClick={() => onSelectTransaction('tx-done', 'Completed')}>
          Done order
        </button>
        {/* As the real list: it opens the form of a missing transaction on the same route. */}
        <button
          type="button"
          onClick={() => navigate('/support/issue?issue-type=TransactionIssue&reason=TransactionMissing')}
        >
          My transaction is missing
        </button>
      </div>
    );
  },
}));
jest.mock('src/components/support-issue/limit-request-fields', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Controller } = require('react-hook-form');
  return {
    LimitRequestFields: ({ control }: any) =>
      ['limit', 'investmentDate', 'fundOrigin', 'message'].map((name) => (
        <Controller
          key={name}
          control={control}
          name={name}
          rules={{ required: true }}
          render={({ field }: any) => (
            <input aria-label={name} value={field.value ?? ''} onChange={(e) => field.onChange(e.target.value)} />
          )}
        />
      )),
  };
});
jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import SupportIssueScreen from 'src/screens/support-issue.screen';

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31];

async function renderScreen(search = ''): Promise<void> {
  const router = createMemoryRouter([{ path: '/support/issue', element: <SupportIssueScreen /> }], {
    initialEntries: [`/support/issue${search}`],
  });
  render(<RouterProvider router={router} />);
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

function pick(label: string, option: string | RegExp): void {
  const select = screen.getByRole('combobox', { name: label });
  const found = Array.from(select.querySelectorAll('option')).find((o) =>
    typeof option === 'string' ? o.textContent?.split(' | ')[0] === option : option.test(o.textContent ?? ''),
  );
  if (!found) throw new Error(`no option ${option} in ${label}`);
  fireEvent.change(select, { target: { value: found.getAttribute('value') } });
}

function fill(placeholderOrLabel: string, value: string): void {
  const input = screen.queryByPlaceholderText(placeholderOrLabel) ?? screen.getByLabelText(placeholderOrLabel);
  fireEvent.change(input, { target: { value } });
}

function fillMessage(value: string): void {
  fireEvent.change(document.querySelector('textarea') as HTMLTextAreaElement, { target: { value } });
}

async function next(): Promise<void> {
  const button = screen.getByRole('button', { name: 'Next' });
  await waitFor(() => expect(button).toBeEnabled());
  await act(async () => {
    fireEvent.click(button);
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
}

function sentRequest(): Record<string, unknown> {
  expect(mockCreateSupportIssue).toHaveBeenCalledTimes(1);
  return mockCreateSupportIssue.mock.calls[0][0];
}

beforeEach(() => {
  jest.clearAllMocks();
  mockChatState = { isLoading: false };
  mockUser = {
    user: { accountId: MOCK_ACCOUNT, mail: 'name@example.com', kyc: { level: 50 }, capabilities: VERIFIED },
    isUserLoading: false,
  };
  mockLoggedIn = true;
  mockBankAccounts = undefined;
  mockCreateSupportIssue.mockResolvedValue('uid-1');
  mockLoadSupportIssue.mockResolvedValue(undefined);
});

describe('SupportIssueScreen', () => {
  it('sends a generic issue with a file through the shared ticket hook and opens its chat', async () => {
    await renderScreen();
    pick('Issue type', 'Generic issue');
    fill('John Doe', 'Name');
    fillMessage('Hello');
    await act(async () => {
      fireEvent.change(screen.getByTestId('file'), {
        target: { files: [new File([new Uint8Array(PDF)], 'doc.pdf', { type: 'application/pdf' })] },
      });
    });
    await next();
    expect(sentRequest()).toEqual({
      type: 'GenericIssue',
      name: 'Name',
      reason: 'Other',
      message: 'Hello',
      file: expect.stringMatching(/^data:application\/pdf;base64,/),
      fileName: 'doc.pdf',
    });
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/support/chat/uid-1' });
  });

  it('refuses a file of another type', async () => {
    await renderScreen();
    pick('Issue type', 'Generic issue');
    fill('John Doe', 'Name');
    fillMessage('Hello');
    await act(async () => {
      fireEvent.change(screen.getByTestId('file'), {
        target: { files: [new File(['x'], 'x.svg', { type: 'image/svg+xml' })] },
      });
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled());
  });

  it('shows the refusal of the DFX API, or a general one without a message', async () => {
    mockCreateSupportIssue.mockRejectedValueOnce({ message: 'Mail missing' }).mockRejectedValueOnce({});
    await renderScreen();
    pick('Issue type', 'Bug report');
    fill('John Doe', 'Name');
    fillMessage('Broken');
    await next();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Mail missing');
    mockCreateSupportIssue.mockClear();
    await next();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
    expect(mockNavigate).not.toHaveBeenCalledWith({ pathname: expect.stringMatching(/chat/) });
  });

  it('asks for the transaction, takes an order still waiting for payment as a request, and goes back to the form', async () => {
    mockBankAccounts = [{ iban: 'CH9300762011623852957', label: 'Main' }, { iban: 'DE89370400440532013000' }];
    await renderScreen();
    pick('Issue type', 'Transaction issue');
    pick('Reason', 'Funds not received');
    pick('transaction', 'Select transaction');
    expect(screen.getByText('Select the transaction for which you would like to create an issue.')).toBeInTheDocument();
    // The way back of the list returns to the form with the kind and reason kept.
    const options = mockLayoutOptions.mock.calls[mockLayoutOptions.mock.calls.length - 1][0];
    await act(async () => options.onBack());
    expect(screen.getByRole('combobox', { name: 'Reason' })).toBeInTheDocument();

    pick('transaction', 'Select transaction');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Open order' })));
    // An order still waiting for payment: the sender's account and the date are asked for.
    const sender = screen.getByRole('combobox', { name: 'Sender IBAN' });
    expect(sender.textContent).toContain('F:CH9300762011623852957 | Main');
    expect(sender.textContent).toContain('F:DE89370400440532013000 | ');
    expect(sender.textContent).toContain('Add bank account');
    expect(sender.textContent).toContain('No IBAN, only account number');
    pick('Sender IBAN', /CH93/);
    fill(new Date().toISOString().split('T')[0], '2026-12-01');
    fill('John Doe', 'Name');
    fillMessage('Paid');
    await next();
    expect(sentRequest()).toMatchObject({
      type: 'TransactionIssue',
      reason: 'FundsNotReceived',
      transaction: { uid: 'tx-open', senderIban: 'CH9300762011623852957', date: new Date('2026-12-01') },
    });
  });

  it('names only the transaction of a completed order', async () => {
    await renderScreen();
    pick('Issue type', 'Transaction issue');
    pick('Reason', 'Funds not received');
    pick('transaction', 'Select transaction');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Done order' })));
    fill('John Doe', 'Name');
    fillMessage('Where is it?');
    await next();
    expect(sentRequest()).toMatchObject({ transaction: { uid: 'tx-done' } });
  });

  it('leaves the transaction list for the form of a missing transaction', async () => {
    await renderScreen();
    pick('Issue type', 'Transaction issue');
    pick('Reason', 'Funds not received');
    pick('transaction', 'Select transaction');
    const list = 'Select the transaction for which you would like to create an issue.';
    expect(screen.getByText(list)).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'My transaction is missing' })));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(screen.queryByText(list)).not.toBeInTheDocument();
    const reason = screen.getByRole('combobox', { name: 'Reason' }) as HTMLSelectElement;
    expect(reason.selectedOptions[0].textContent).toMatch(/missing/i);
    expect(screen.queryByRole('button', { name: 'My transaction is missing' })).not.toBeInTheDocument();
  });

  it('asks for a document with a notification of changes and names where contact data change', async () => {
    await renderScreen();
    pick('Issue type', 'Notification of changes');
    expect(screen.getByText(/Name, address, phone number and email address can be changed/)).toBeInTheDocument();
    pick('Reason', 'Civil status changed');
    fill('John Doe', 'Name');
    fillMessage('Married');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled());
    await act(async () => {
      fireEvent.change(screen.getByTestId('file'), {
        target: { files: [new File([new Uint8Array(PDF)], 'certificate.pdf', { type: 'application/pdf' })] },
      });
    });
    await next();
    expect(sentRequest()).toMatchObject({ type: 'NotificationOfChanges', reason: 'CivilStatusChanged' });
  });

  it('holds a message longer than the DFX API takes and a date in another form', async () => {
    await renderScreen();
    pick('Issue type', 'Transaction issue');
    pick('Reason', 'Transaction missing');
    fill('John Doe', 'Name');
    fillMessage('x'.repeat(4001));
    const nextButton = screen.getByRole('button', { name: 'Next' });
    await waitFor(() => expect(nextButton).toBeDisabled());
    fillMessage('x');
    fill(new Date().toISOString().split('T')[0], '01.12.2026');
    await waitFor(() => expect(nextButton).toBeDisabled());
  });

  it('names an account number without a formatted IBAN as it is', async () => {
    mockBankAccounts = [{ iban: 'XX123' }];
    await renderScreen();
    pick('Issue type', 'Transaction issue');
    pick('Reason', 'Transaction missing');
    const options = Array.from(screen.getByRole('combobox', { name: 'Sender IBAN' }).querySelectorAll('option'));
    expect(options.map((option) => option.textContent)).toContain(' | ');
  });

  it('adds a new bank account in place and takes it as the sender', async () => {
    mockBankAccounts = [];
    await renderScreen();
    pick('Issue type', 'Transaction issue');
    pick('Reason', 'Transaction missing');
    pick('Sender IBAN', 'Add bank account');
    expect(
      screen.getByText(
        'The bank account has been added, all transactions from this IBAN will now be associated with your account.',
      ),
    ).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Add the account' })));
    expect(screen.getByRole('combobox', { name: 'Sender IBAN' })).toBeInTheDocument();
  });

  it('links an order of a link and its issue to the transaction, signed out', async () => {
    await renderScreen('?quote=order-1');
    expect(mockLoadSupportIssue).toHaveBeenCalledWith('order-1');
    expect(mockLogout).toHaveBeenCalled();
    expect(screen.getByRole('combobox', { name: 'Issue type' })).toBeDisabled();
    // A transaction issue of an order offers no "funds not received".
    expect(screen.getByRole('combobox', { name: 'Reason' }).textContent).not.toContain('Funds not received');
    pick('Reason', 'Other');
    fill('John Doe', 'Name');
    fillMessage('About my order');
    await next();
    expect(sentRequest()).toMatchObject({ transaction: { uid: undefined, orderUid: 'order-1' } });
  });

  it('offers the form when an order has no issue yet (the lookup is refused)', async () => {
    mockLoadSupportIssue.mockRejectedValue(new Error('Not found'));
    await renderScreen('?quote=order-3');
    expect(mockLoadSupportIssue).toHaveBeenCalledWith('order-3');
    expect(screen.getByRole('combobox', { name: 'Reason' })).toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('opens the chat of the issue an order has already', async () => {
    mockChatState = { isLoading: false, supportIssue: { uid: 'existing' } };
    await renderScreen('?order=order-2');
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/support/chat/existing' });
  });

  it('sends a limit request with its fields', async () => {
    await renderScreen('?issue-type=LimitRequest');
    for (const [name, value] of [
      ['limit', '100000'],
      ['investmentDate', 'Now'],
      ['fundOrigin', 'Savings'],
      ['message', 'From my savings'],
    ])
      fill(name, value);
    pick('Issue type', 'Limit increase request');
    await next();
    expect(sentRequest()).toMatchObject({
      type: 'LimitRequest',
      limitRequest: {
        limit: '100000',
        investmentDate: 'Now',
        fundOrigin: 'Savings',
        fundOriginText: 'From my savings',
      },
    });
  });

  describe('security type', () => {
    const issueTypes = () =>
      Array.from(screen.getByRole('combobox', { name: 'Issue type' }).querySelectorAll('option')).map(
        (option) => option.textContent,
      );

    function withSignal(canCreateSecurityIssue?: boolean): void {
      mockUser = {
        user: {
          accountId: MOCK_ACCOUNT,
          mail: 'name@example.com',
          kyc: { level: 50 },
          capabilities: { ...VERIFIED, canCreateSecurityIssue },
        },
        isUserLoading: false,
      };
    }

    it.each([
      ['picked in the form', ''],
      ['selected by a link', '?issue-type=SecurityIssue'],
    ])('sends a security issue %s, without asking for a reason', async (_, search) => {
      withSignal(true);
      await renderScreen(search);
      if (!search) pick('Issue type', 'Security');
      expect(screen.queryByRole('combobox', { name: 'Reason' })).not.toBeInTheDocument();
      fill('John Doe', 'Name');
      fillMessage('My account was taken over');
      await next();

      expect(sentRequest()).toEqual({
        type: 'SecurityIssue',
        name: 'Name',
        reason: 'Other',
        message: 'My account was taken over',
        file: undefined,
        fileName: undefined,
      });
      expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/support/chat/uid-1' });
    });

    it.each([
      ['an older API sends no signal', undefined],
      ['the API signals off', false],
    ])('is not offered while %s, and its link opens the empty form', async (_, signal) => {
      withSignal(signal);
      await renderScreen('?issue-type=SecurityIssue');

      expect(issueTypes()).toContain('Bug report');
      expect(issueTypes()).not.toContain('Security');
      expect(screen.getByRole('combobox', { name: 'Issue type' })).toHaveValue('');
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });
  });

  it('sends an account that is not verified to the KYC for a limit request', async () => {
    mockUser = {
      user: { accountId: MOCK_ACCOUNT, mail: 'name@example.com', kyc: { level: 10 }, capabilities: NOT_VERIFIED },
      isUserLoading: false,
    };
    await renderScreen('?issue-type=LimitRequest');
    expect(mockNavigate).toHaveBeenCalledWith('/kyc');
  });
});
