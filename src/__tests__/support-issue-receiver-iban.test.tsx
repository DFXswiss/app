// Component tests for the advisory free-text receiver IBAN check on SupportIssueScreen
// (src/screens/support-issue.screen.tsx). The check must never block or delay submit, and a hint
// must never belong to a value that is no longer in the field.
//
// @dfx.swiss/react and @dfx.swiss/react-components are fully mocked here (object-literal factories,
// no requireActual): loading the real packages under this repo's test command fails on their ESM
// `export` syntax, so this mock has to stand in completely rather than spread over the real module.
// StyledInput is wired through react-hook-form Controller so useWatch('receiverIban') updates and
// focus/blur bubble to the wrapper div that gates non-positive hints.

const mockCheckReceiveIban = jest.fn();
let mockBankAccounts: { iban: string; label?: string }[] | undefined;
// The test config resets every mock implementation before each test, so the defaults of these two (a load that
// finds nothing, a file read as 'BASE64') sit in the mock factories below; a test overrides them once.
const mockLoadSupportIssue = jest.fn<Promise<unknown> | undefined, [string]>();
let mockSupportIssue: { uid: string } | undefined;
// whether the support context still loads an issue (useSupportChatContext().isLoading)
let mockIssueLoading = false;
const mockToBase64 = jest.fn<Promise<string> | undefined, [File]>();
/** An IBAN the mocked Utils.formatIban cannot format (returns undefined for it). */
const UNFORMATTABLE_IBAN = 'XX00UNFORMATTABLE';
let mockLayoutOptions: { onBack?: () => void } | undefined;
const mockCreateSupportIssue = jest.fn();
const mockNavigate = jest.fn();
const mockClearParams = jest.fn();
const mockTranslate = jest.fn((_ns: string, key: string) => key);
const mockUseUserContext = jest.fn(() => ({
  user: undefined as { accountId?: number; mail?: string; kyc?: { level: number }; capabilities?: object } | undefined,
  isUserLoading: false,
}));
// The account of the signed-in session (useAuthContext). The users of these tests belong to account 1 unless they name
// another accountId (mockWithAccount keeps one object per user, so the screen sees a stable user); a test that signs
// another account in sets mockSessionAccount.
const MOCK_USER_ACCOUNT = 1;
let mockSessionAccount: number | undefined = MOCK_USER_ACCOUNT;
// The token the SDK sends with (useAuthContext().getAuthToken, read when called). The SDK changes it at once when
// another account signs in and the session only with the next render.
const MOCK_USER_TOKEN = 'token-of-account-1';
let mockAuthToken: string | undefined = MOCK_USER_TOKEN;
// Called each time the screen reads the token (a test that follows when the screen checks its form sets it).
let mockOnGetAuthToken: (() => void) | undefined;
const mockUsersWithAccount = new WeakMap<object, object>();
function mockWithAccount<T extends { user?: object }>(context: T): T {
  const { user } = context;
  if (user === undefined || 'accountId' in user) return context;
  if (!mockUsersWithAccount.has(user)) mockUsersWithAccount.set(user, { accountId: MOCK_USER_ACCOUNT, ...user });
  return { ...context, user: mockUsersWithAccount.get(user) };
}

// The /v2/user capabilities of the two gates of this screen, as the API sends them.
const WITH_MAIL = {
  createSupportTicket: { available: true },
  requestLimitIncrease: { available: true },
};
const WITHOUT_MAIL = {
  createSupportTicket: { available: false, missingPrerequisite: 'Email' },
  requestLimitIncrease: { available: true },
};
// The account's own ticket form is shown only to a signed-in account the API offers a ticket (a signed-out visitor is
// sent to /login by useUserGuard), so the form tests start from such an account.
const SIGNED_IN_SESSION = () => ({ isLoggedIn: true, logout: jest.fn() });
const SIGNED_IN_USER = () => ({
  user: { mail: 'a@b.c', kyc: { level: 50 }, capabilities: WITH_MAIL },
  isUserLoading: false,
});
const mockUseSessionContext = jest.fn(() => ({
  isLoggedIn: false,
  logout: jest.fn(),
}));

// The answer SessionUserProvider hands out (src/contexts/session-user.context.tsx, which has its own tests): the user
// the current session loaded itself, once per session, settled also when that load failed or found no user. Like the
// real provider it does not follow the SDK's updates within a session; it is not in until a test names it
// (setMockSessionAnswer). The screen reads it only while the SDK holds no user of the session's account
// (useCustomerUser).
// isDisputed: the SDK replaced its user after that answer and no load since has answered (the provider's own rule).
// isNewest: that answer is newer than the SDK's user (the provider's own rule).
type MockSessionAnswer = { user?: object; isDisputed?: boolean; isNewest?: boolean };
let mockSessionAnswer: MockSessionAnswer | undefined;
const mockSessionAnswerListeners = new Set<() => void>();
function setMockSessionAnswer(answer: MockSessionAnswer | undefined) {
  mockSessionAnswer = answer;
  mockSessionAnswerListeners.forEach((listener) => listener());
}
function mockUseSessionUser(): { user?: object; isSettled: boolean; isDisputed?: boolean; isNewest?: boolean } {
  // called only while a component renders, after the imports below are loaded
  const named = useSyncExternalStore(
    (listener: () => void) => {
      mockSessionAnswerListeners.add(listener);
      return () => mockSessionAnswerListeners.delete(listener);
    },
    () => mockSessionAnswer,
  );
  return {
    user: named?.user,
    isSettled: named !== undefined && mockUseSessionContext().isLoggedIn,
    isDisputed: named?.isDisputed,
    isNewest: named?.isNewest,
  };
}

jest.mock('src/contexts/session-user.context', () => ({
  useSessionUser: () => mockUseSessionUser(),
}));

jest.mock('@dfx.swiss/react', () => {
  const SupportIssueType = {
    GENERIC_ISSUE: 'GenericIssue',
    TRANSACTION_ISSUE: 'TransactionIssue',
    VERIFICATION_CALL: 'VerificationCall',
    KYC_ISSUE: 'KycIssue',
    LIMIT_REQUEST: 'LimitRequest',
    PARTNERSHIP_REQUEST: 'PartnershipRequest',
    NOTIFICATION_OF_CHANGES: 'NotificationOfChanges',
    BUG_REPORT: 'BugReport',
    SECURITY_ISSUE: 'SecurityIssue',
  };

  const SupportIssueReason = {
    OTHER: 'Other',
    DATA_REQUEST: 'DataRequest',
    FUNDS_NOT_RECEIVED: 'FundsNotReceived',
    TRANSACTION_MISSING: 'TransactionMissing',
    REJECT_CALL: 'RejectCall',
    REPEAT_CALL: 'RepeatCall',
    NAME_CHANGED: 'NameChanged',
    ADDRESS_CHANGED: 'AddressChanged',
    CIVIL_STATUS_CHANGED: 'CivilStatusChanged',
  };

  const ReceiveIbanStatus = {
    DFX_IBAN: 'DfxIban',
    NOT_MATCHED: 'NotMatched',
    INVALID_IBAN: 'InvalidIban',
    LOGIN_REQUIRED: 'LoginRequired',
  };

  const TransactionState = {
    WAITING_FOR_PAYMENT: 'WaitingForPayment',
  };

  const KycLevel = { Link: 0, Sell: 30, Completed: 50 };

  // Mirrors the screen's only two calls into the real Utils: createRules merges an array of rule
  // objects per field into a single object (a falsy entry, e.g. a condition that evaluated to
  // `false`, is skipped and does not contribute keys), and formatIban is a pass-through here since
  // no assertion in this file depends on its formatting - except for UNFORMATTABLE_IBAN, which it
  // cannot format (undefined), as the real one does for an input that is no IBAN.
  const Utils = {
    createRules: (rules: Record<string, any>) => {
      for (const property in rules) {
        if (Array.isArray(rules[property])) {
          rules[property] = rules[property].reduce(
            (prev: any, curr: any) => (prev ? { ...prev, ...curr } : undefined),
            {},
          );
        }
      }
      return rules;
    },
    formatIban: (iban: string) => (iban === 'XX00UNFORMATTABLE' ? undefined : iban),
  };

  // Mirrors the screen's calls into the real Validations: Required returns a react-hook-form
  // "required" rule with message 'required'; Custom wraps an arbitrary validator function as a
  // react-hook-form "validate" rule (the validator itself decides pass/fail per field); Iban fails
  // with a sentinel so that if the receiver field ever gained Validations.Iban, submission tests
  // with non-IBAN free text would fail instead of staying green.
  const Validations = {
    get Required() {
      return { required: { value: true, message: 'required' } };
    },
    Custom: (validator: (value: any) => true | string) => ({ validate: validator }),
    Iban: (_countries: unknown[]) => ({ validate: () => 'iban' }),
  };

  return {
    SupportIssueType,
    SupportIssueReason,
    ReceiveIbanStatus,
    TransactionState,
    KycLevel,
    FiatPaymentMethod: {},
    FileType: {},
    FundOrigin: {},
    InvestmentDate: {},
    Limit: {},
    PaymentQuoteStatus: {},
    PhoneCallTime: {},
    TransactionFailureReason: {},
    UserRole: {},
    Utils,
    Validations,
    useAuthContext: () => ({
      session: { account: mockSessionAccount },
      getAuthToken: () => {
        mockOnGetAuthToken?.();
        return mockAuthToken;
      },
    }),
    useBank: () => ({ checkReceiveIban: mockCheckReceiveIban }),
    useBankAccountContext: () => ({ bankAccounts: mockBankAccounts }),
    useSessionContext: () => mockUseSessionContext(),
    // A new ticket goes through the SDK's plain request (support-ticket.hook.ts), answered with the ticket.
    useSupportChat: () => ({
      createIssue: (request: unknown) =>
        Promise.resolve(mockCreateSupportIssue(request)).then((uid: unknown) => ({ uid })),
    }),
    useSupportChatContext: () => ({
      loadSupportIssue: (uid: string) => mockLoadSupportIssue(uid) ?? Promise.resolve(undefined),
      isLoading: mockIssueLoading,
      supportIssue: mockSupportIssue,
    }),
    useUserContext: () => mockWithAccount(mockUseUserContext()),
  };
});

jest.mock('@dfx.swiss/react-components', () => {
  // babel-plugin-jest-hoist moves this factory above the module's imports, so React and
  // react-hook-form (imported normally further down for the tests themselves) are not yet
  // in scope here and must be required directly instead.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  const { Children, cloneElement, forwardRef, isValidElement, useState } = React;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Controller } = require('react-hook-form');

  function enrichChildren(children: any, control: any, rules: any, errors: any, onSubmit: any): any {
    return Children.map(children, (child: any) => {
      if (!isValidElement(child)) return child;
      const childProps: any = child.props ?? {};
      const nextChildren = enrichChildren(childProps.children, control, rules, errors, onSubmit);
      if (childProps.name) {
        return cloneElement(child, {
          control,
          rules: rules?.[childProps.name],
          error: errors?.[childProps.name],
          onSubmit,
          children: nextChildren,
        });
      }
      return cloneElement(child, { children: nextChildren });
    });
  }

  // This mock intentionally does not attach an onSubmit handler to the <form> element itself; it only
  // forwards onSubmit to children that carry a name prop (same as control/rules/error). That is deliberate:
  // a form-level onSubmit would let a native submit-button click fire submission even without the screen's
  // own onClick handler, which would hide a missing handler as a bug.
  function Form({ children, control, rules, errors, onSubmit }: any) {
    return React.createElement(
      'form',
      { className: 'w-full' },
      enrichChildren(children, control, rules, errors, onSubmit),
    );
  }

  const StyledInput = forwardRef(function StyledInput(
    { control, name, label, rules, error, placeholder, loading, multiLine, disabled }: any,
    ref: any,
  ) {
    return React.createElement(Controller, {
      control,
      name,
      rules,
      render: ({ field: { onChange, onBlur, value } }: any) =>
        React.createElement(
          'div',
          null,
          label ? React.createElement('label', null, label) : null,
          React.createElement(
            'div',
            { className: 'relative' },
            loading ? React.createElement('svg', { 'data-testid': `${name}-spinner` }) : null,
            multiLine
              ? React.createElement('textarea', {
                  ref,
                  placeholder,
                  value: value ?? '',
                  disabled,
                  onBlur,
                  onChange: (e: any) => onChange(e.target.value),
                })
              : React.createElement('input', {
                  ref,
                  placeholder,
                  value: value ?? '',
                  disabled,
                  onBlur,
                  onChange: (e: any) => onChange(e.target.value),
                }),
          ),
          error ? React.createElement('p', null, error.message) : null,
        ),
    });
  });

  // An open dropdown renders each option's description (descriptionFunc) next to its button, so the button's
  // accessible name stays the label alone.
  function StyledDropdown({ control, name, label, items, labelFunc, descriptionFunc, placeholder, disabled }: any) {
    const [open, setOpen] = useState(false);
    return React.createElement(Controller, {
      control,
      name,
      render: ({ field: { onChange, value } }: any) =>
        React.createElement(
          'div',
          null,
          label ? React.createElement('label', null, label) : null,
          React.createElement(
            'button',
            {
              type: 'button',
              disabled,
              onClick: () => setOpen((o: boolean) => !o),
            },
            value != null ? labelFunc(value) : placeholder,
          ),
          open
            ? React.createElement(
                'div',
                null,
                items.map((item: any, i: number) =>
                  React.createElement(
                    'div',
                    { key: i },
                    React.createElement(
                      'button',
                      {
                        type: 'button',
                        onClick: () => {
                          onChange(item);
                          setOpen(false);
                        },
                      },
                      labelFunc(item),
                    ),
                    descriptionFunc ? React.createElement('span', null, descriptionFunc(item)) : null,
                  ),
                ),
              )
            : null,
        ),
    });
  }

  function StyledButton({ label, onClick, disabled, isLoading, type }: any) {
    return React.createElement('button', { type: type ?? 'button', onClick, disabled: disabled || isLoading }, label);
  }

  const StyledVerticalStack = ({ children }: any) => React.createElement('div', null, children);
  const StyledLoadingSpinner = () => null;
  const StyledLink = ({ label }: any) => React.createElement('a', null, label);
  // A file input wired through react-hook-form, so the screen's file rules run on the chosen file.
  const StyledFileUpload = ({ control, name, rules, error }: any) =>
    React.createElement(Controller, {
      control,
      name,
      rules,
      render: ({ field: { onChange } }: any) =>
        React.createElement(
          'div',
          null,
          React.createElement('input', {
            type: 'file',
            'data-testid': `${name}-upload`,
            onChange: (e: any) => onChange(e.target.files?.[0]),
          }),
          error ? React.createElement('p', null, error.message) : null,
        ),
    });
  const SpinnerSize = { SM: 'sm', LG: 'lg' };
  const StyledButtonWidth = { FULL: 'full', MIN: 'min' };

  return {
    Form,
    StyledInput,
    StyledDropdown,
    StyledButton,
    StyledVerticalStack,
    StyledLoadingSpinner,
    StyledLink,
    StyledFileUpload,
    SpinnerSize,
    StyledButtonWidth,
  };
});

jest.mock('src/contexts/layout.context', () => ({
  useLayoutContext: () => ({ rootRef: { current: null } }),
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (ns: string, key: string) => mockTranslate(ns, key),
    translateError: (message: string) => message,
    allowedCountries: [],
  }),
}));

const mockUseUserGuard = jest.fn();

jest.mock('src/hooks/guard.hook', () => ({
  useUserGuard: (...args: unknown[]) => mockUseUserGuard(...args),
}));

jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: { onBack?: () => void }) => {
    mockLayoutOptions = options;
  },
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({
    navigate: mockNavigate,
    goBack: jest.fn(),
    setParams: jest.fn(),
    clearParams: mockClearParams,
  }),
}));

jest.mock('src/components/payment/add-bank-account', () => ({
  AddBankAccount: ({ onSubmit }: { onSubmit: (account: { iban: string }) => void }) =>
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('react').createElement(
      'button',
      { type: 'button', 'data-testid': 'add-bank-account', onClick: () => onSubmit({ iban: 'CH5604835012345678009' }) },
      'Save bank account',
    ),
}));

// The transaction list offers one transaction that still waits for its payment and one that does not.
jest.mock('src/screens/transaction.screen', () => ({
  TransactionList: ({ onSelectTransaction }: { onSelectTransaction: (uid: string, state: string) => void }) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const React = require('react');
    return React.createElement(
      'div',
      { 'data-testid': 'transaction-list' },
      React.createElement(
        'button',
        { type: 'button', onClick: () => onSelectTransaction('T-WAIT', 'WaitingForPayment') },
        'Pick waiting transaction',
      ),
      React.createElement(
        'button',
        { type: 'button', onClick: () => onSelectTransaction('T-DONE', 'Completed') },
        'Pick completed transaction',
      ),
    );
  },
}));

// Called on every render of the limit fields, so a test sees whether they were shown at all, also for a single render.
const mockLimitFieldsRendered = jest.fn();

// The limit fields of the real component, reduced to one button per field that sets a value.
jest.mock('src/components/support-issue/limit-request-fields', () => ({
  LimitRequestFields: ({ control, rules }: any) => {
    mockLimitFieldsRendered();
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const React = require('react');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { Controller } = require('react-hook-form');
    return React.createElement(
      React.Fragment,
      null,
      ['limit', 'investmentDate', 'fundOrigin'].map((name) =>
        React.createElement(Controller, {
          key: name,
          control,
          name,
          rules: rules?.[name],
          render: ({ field: { onChange } }: any) =>
            React.createElement('button', { type: 'button', onClick: () => onChange(`${name}-value`) }, `Set ${name}`),
        }),
      ),
      // the file upload of the real limit fields, which the screen reads before it sends the request
      React.createElement(Controller, {
        key: 'file',
        control,
        name: 'file',
        rules: rules?.file,
        render: ({ field: { onChange } }: any) =>
          React.createElement(
            'button',
            {
              type: 'button',
              onClick: () => onChange(new File(['%PDF'], 'proof.pdf', { type: 'application/pdf' })),
            },
            'Set file',
          ),
      }),
    );
  },
}));

jest.mock('src/util/utils', () => ({
  ...jest.requireActual('src/util/utils'),
  toBase64: (file: File) => mockToBase64(file) ?? Promise.resolve('BASE64'),
}));

jest.mock('src/components/error-hint', () => {
  // Same hoisting reason as the @dfx.swiss/react-components mock above: this factory runs
  // before the file's imports, so React has to be required here rather than imported.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  return {
    ErrorHint: ({ message }: { message: string }) =>
      React.createElement('div', { 'data-testid': 'error-hint' }, message),
  };
});

import { ReceiveIbanStatus, SupportIssueReason, SupportIssueType } from '@dfx.swiss/react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useLayoutEffect, useState, useSyncExternalStore, type JSX } from 'react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import SupportIssueScreen from 'src/screens/support-issue.screen';

beforeEach(() => {
  mockSessionAccount = MOCK_USER_ACCOUNT;
  mockAuthToken = MOCK_USER_TOKEN;
  mockOnGetAuthToken = undefined;
  mockSessionAnswer = undefined;
});

const ReceiverIbanCheckDelay = 500;

const HINTS = {
  [ReceiveIbanStatus.DFX_IBAN]: 'We have recognized this IBAN.',
  [ReceiveIbanStatus.NOT_MATCHED]:
    'We could not recognize this IBAN with the information available to us. You can submit your request anyway.',
  [ReceiveIbanStatus.INVALID_IBAN]: 'This does not look like a valid IBAN.',
  [ReceiveIbanStatus.LOGIN_REQUIRED]: 'Please log in so that we can also check your personal IBAN.',
} as const;

const UNAVAILABLE_HINT = 'We could not check this IBAN at the moment. You can submit your request anyway.';

/** 21 alphanumerics — above the 15-char check threshold in support-issue.screen.tsx. */
const VALID_NORMALIZED = 'CH9300762011623852957';
const VALID_FORMATTED = 'CH93 0076 2011 6238 5295 7';
/** 13 alphanumerics — below the threshold. */
const BELOW_THRESHOLD = 'CH93007620116';
/** Exactly 14 alphanumerics — one character below ReceiverIbanCheckMinLength (15). */
const EXACTLY_BELOW_THRESHOLD = 'CH930076201162';
/** Exactly 15 alphanumerics — exactly ReceiverIbanCheckMinLength. */
const EXACTLY_AT_THRESHOLD = 'CH9300762011623';
/**
 * 16 characters including dashes, but only 13 alphanumerics after the same normalization the screen
 * applies (iban?.replace(/[^A-Za-z0-9]/g, '')). Must not cross the threshold via separators.
 */
const DASHED_BELOW_THRESHOLD = 'LI75-0881-1010-5';

const MISSING_PATH = `?issue-type=${SupportIssueType.TRANSACTION_ISSUE}&reason=${SupportIssueReason.TRANSACTION_MISSING}`;
const FUNDS_PATH = `?issue-type=${SupportIssueType.TRANSACTION_ISSUE}&reason=${SupportIssueReason.FUNDS_NOT_RECEIVED}`;

function renderScreen(search = MISSING_PATH) {
  const router = createMemoryRouter([{ path: '/support/issue', element: <SupportIssueScreen /> }], {
    initialEntries: [`/support/issue${search}`],
  });
  return { ...render(<RouterProvider router={router} />), router };
}

/**
 * Pick type/reason through StyledDropdown so react-hook-form runs field validation.
 * URL setValue in the screen does not pass shouldValidate, which leaves isValid false for submit tests.
 */
function chooseDropdownOption(closedButtonName: RegExp, optionName: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name: closedButtonName }));
  const options = screen.getAllByRole('button', { name: optionName });
  fireEvent.click(options[options.length - 1]);
}

function selectTransactionMissingViaUi() {
  chooseDropdownOption(/Select\.\.\./i, /^Transaction issue$/i);
  chooseDropdownOption(/Select\.\.\./i, /^Transaction missing$/i);
}

function getReceiverIbanInput(): HTMLInputElement {
  const label = screen.getByText('Receiver IBAN', { selector: 'label' });
  const stack = label.parentElement;
  if (!stack) throw new Error('Receiver IBAN label has no parent');
  const input = stack.querySelector('input');
  if (!input) throw new Error('Receiver IBAN input not found');
  return input as HTMLInputElement;
}

function getReceiverIbanFieldRoot(): HTMLElement {
  const input = getReceiverIbanInput();
  // StyledInput stack (label + input row + optional error) sits inside the focus-tracking wrapper.
  const stack = input.parentElement?.parentElement;
  if (!stack) throw new Error('Receiver IBAN field root not found');
  return stack;
}

function receiverHasLoadingSpinner(): boolean {
  const input = getReceiverIbanInput();
  const relative = input.parentElement;
  if (!relative) return false;
  // StyledInput renders an SVG next to the input when loading.
  return relative.querySelector('svg') != null;
}

function getNextButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: /^Next$/i }) as HTMLButtonElement;
}

async function advanceDebounce(ms = ReceiverIbanCheckDelay) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  // Flush the checkReceiveIban promise microtasks started by the debounced effect.
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function typeReceiverIban(value: string) {
  const input = getReceiverIbanInput();
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  return input;
}

function fillTransactionMissingForm(receiverIban: string) {
  const ibanInputs = screen.getAllByPlaceholderText('XX XXXX XXXX XXXX XXXX X');
  fireEvent.change(ibanInputs[0], { target: { value: 'DE89370400440532013000' } });
  fireEvent.change(ibanInputs[1], { target: { value: receiverIban } });

  const today = new Date().toISOString().split('T')[0];
  fireEvent.change(screen.getByPlaceholderText(today), { target: { value: '2024-06-15' } });
  fireEvent.change(screen.getByPlaceholderText('John Doe'), { target: { value: 'Test User' } });

  const descriptionLabel = screen.getByText('Description', { selector: 'label' });
  const textarea = descriptionLabel.parentElement?.querySelector('textarea');
  if (!textarea) throw new Error('Description textarea not found');
  fireEvent.change(textarea, { target: { value: 'I am missing a bank transfer.' } });
}

describe('SupportIssueScreen receiver IBAN check', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockTranslate.mockImplementation((_ns: string, key: string) => key);
    mockUseSessionContext.mockReturnValue(SIGNED_IN_SESSION());
    mockUseUserContext.mockReturnValue(SIGNED_IN_USER());
    mockCheckReceiveIban.mockReset();
    mockCreateSupportIssue.mockReset();
    mockCreateSupportIssue.mockResolvedValue('issue-uid-1');
  });

  afterEach(async () => {
    await act(async () => {
      jest.runOnlyPendingTimers();
      await Promise.resolve();
      await Promise.resolve();
    });
    jest.useRealTimers();
  });

  // --- A. Visibility ---
  it('shows the free-text receiver IBAN field for TRANSACTION_MISSING', () => {
    renderScreen(MISSING_PATH);
    expect(screen.getByText('Receiver IBAN', { selector: 'label' })).toBeInTheDocument();
  });

  it('does not render the receiver IBAN field for FUNDS_NOT_RECEIVED', () => {
    renderScreen(FUNDS_PATH);
    expect(screen.queryByText('Receiver IBAN', { selector: 'label' })).not.toBeInTheDocument();
  });

  // --- B. Threshold ---
  it('does not call checkReceiveIban when the normalized value is shorter than 15 characters', async () => {
    renderScreen();
    await typeReceiverIban(BELOW_THRESHOLD);
    await advanceDebounce();
    expect(mockCheckReceiveIban).not.toHaveBeenCalled();
  });

  it('does not call checkReceiveIban at exactly 14 normalized characters (one below the threshold)', async () => {
    renderScreen();
    await typeReceiverIban(EXACTLY_BELOW_THRESHOLD);
    await advanceDebounce();
    expect(mockCheckReceiveIban).not.toHaveBeenCalled();
  });

  it('calls checkReceiveIban exactly once at exactly 15 normalized characters (the threshold)', async () => {
    mockCheckReceiveIban.mockResolvedValue({ status: ReceiveIbanStatus.NOT_MATCHED });
    renderScreen();
    await typeReceiverIban(EXACTLY_AT_THRESHOLD);
    await advanceDebounce();
    expect(mockCheckReceiveIban).toHaveBeenCalledTimes(1);
    expect(mockCheckReceiveIban).toHaveBeenCalledWith(EXACTLY_AT_THRESHOLD);
  });

  // --- C. Normalization ---
  it('does not treat separators as part of the length threshold', async () => {
    renderScreen();
    // 16 raw characters, 13 alphanumerics after normalization — still incomplete.
    await typeReceiverIban(DASHED_BELOW_THRESHOLD);
    await advanceDebounce();
    expect(mockCheckReceiveIban).not.toHaveBeenCalled();
  });

  it('sends the normalized IBAN without spaces when the threshold is met', async () => {
    mockCheckReceiveIban.mockResolvedValue({ status: ReceiveIbanStatus.DFX_IBAN });
    renderScreen();
    await typeReceiverIban(VALID_FORMATTED);
    await advanceDebounce();
    expect(mockCheckReceiveIban).toHaveBeenCalledTimes(1);
    expect(mockCheckReceiveIban).toHaveBeenCalledWith(VALID_NORMALIZED);
  });

  // --- D. Debounce ---
  it('debounces rapid keystrokes into a single check for the final value', async () => {
    mockCheckReceiveIban.mockResolvedValue({ status: ReceiveIbanStatus.NOT_MATCHED });
    renderScreen();
    const input = getReceiverIbanInput();

    fireEvent.change(input, { target: { value: 'CH930076201162385295' } });
    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    fireEvent.change(input, { target: { value: 'CH9300762011623852956' } });
    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    fireEvent.change(input, { target: { value: VALID_NORMALIZED } });
    // Still within the 500ms window of the last keystroke — no request yet.
    expect(mockCheckReceiveIban).not.toHaveBeenCalled();

    await advanceDebounce();
    expect(mockCheckReceiveIban).toHaveBeenCalledTimes(1);
    expect(mockCheckReceiveIban).toHaveBeenCalledWith(VALID_NORMALIZED);
  });

  it('does not trigger a new check for a formatting-only edit that keeps the normalized value equal', async () => {
    mockCheckReceiveIban.mockResolvedValue({ status: ReceiveIbanStatus.NOT_MATCHED });
    renderScreen();
    const input = getReceiverIbanInput();

    fireEvent.change(input, { target: { value: VALID_FORMATTED } });
    await advanceDebounce();
    expect(mockCheckReceiveIban).toHaveBeenCalledTimes(1);
    expect(mockCheckReceiveIban).toHaveBeenCalledWith(VALID_NORMALIZED);

    fireEvent.blur(input);
    expect(screen.getByText(HINTS[ReceiveIbanStatus.NOT_MATCHED])).toBeInTheDocument();

    // Same alphanumerics, different separators (dashes instead of spaces) - normalizeIban strips
    // both, so this must not read as a changed value: no new check, and the hint must not flicker.
    const reformatted = 'CH93-0076-2011-6238-5295-7';
    fireEvent.change(input, { target: { value: reformatted } });
    expect(screen.getByText(HINTS[ReceiveIbanStatus.NOT_MATCHED])).toBeInTheDocument();

    await advanceDebounce();
    expect(mockCheckReceiveIban).toHaveBeenCalledTimes(1);
  });

  // --- E. Reset on change ---
  it('clears an existing hint immediately when the customer changes the value', async () => {
    mockCheckReceiveIban.mockResolvedValue({ status: ReceiveIbanStatus.DFX_IBAN });
    renderScreen();
    const input = await typeReceiverIban(VALID_NORMALIZED);
    await advanceDebounce();
    expect(screen.getByText(HINTS[ReceiveIbanStatus.DFX_IBAN])).toBeInTheDocument();

    fireEvent.change(input, { target: { value: `${VALID_NORMALIZED}0` } });
    // Hint is cleared on normalizedReceiver change before any new answer arrives.
    expect(screen.queryByText(HINTS[ReceiveIbanStatus.DFX_IBAN])).not.toBeInTheDocument();
  });

  it('clears a visible unavailable hint immediately when the customer changes the value', async () => {
    mockCheckReceiveIban.mockRejectedValue({ statusCode: 429 });
    renderScreen();
    const input = await typeReceiverIban(VALID_NORMALIZED);
    await advanceDebounce();
    fireEvent.blur(input);
    expect(screen.getByText(UNAVAILABLE_HINT)).toBeInTheDocument();

    fireEvent.change(input, { target: { value: `${VALID_NORMALIZED}0` } });
    expect(screen.queryByText(UNAVAILABLE_HINT)).not.toBeInTheDocument();
  });

  it('clears a visible loading spinner immediately when the customer changes the value', async () => {
    mockCheckReceiveIban.mockImplementation(() => new Promise(() => undefined));
    renderScreen();
    const input = await typeReceiverIban(VALID_NORMALIZED);
    await act(async () => {
      jest.advanceTimersByTime(ReceiverIbanCheckDelay);
    });
    expect(receiverHasLoadingSpinner()).toBe(true);

    fireEvent.change(input, { target: { value: `${VALID_NORMALIZED}0` } });
    expect(receiverHasLoadingSpinner()).toBe(false);
  });

  // --- F. Stale response ---
  it('ignores a slow response for a previous value so it cannot overwrite the current hint', async () => {
    const resolvers: Array<(value: { status: string }) => void> = [];
    mockCheckReceiveIban.mockImplementation(
      () =>
        new Promise<{ status: string }>((resolve) => {
          resolvers.push(resolve);
        }),
    );

    renderScreen();
    const input = getReceiverIbanInput();
    const first = 'CH9300762011623852957';
    const second = 'DE89370400440532013000';

    fireEvent.change(input, { target: { value: first } });
    await advanceDebounce();
    expect(resolvers).toHaveLength(1);

    fireEvent.change(input, { target: { value: second } });
    await advanceDebounce();
    expect(resolvers).toHaveLength(2);

    await act(async () => {
      resolvers[1]({ status: ReceiveIbanStatus.DFX_IBAN });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText(HINTS[ReceiveIbanStatus.DFX_IBAN])).toBeInTheDocument();

    await act(async () => {
      resolvers[0]({ status: ReceiveIbanStatus.NOT_MATCHED });
      await Promise.resolve();
      await Promise.resolve();
    });
    // Late NOT_MATCHED for the first IBAN must not replace the DFX hint for the current value.
    expect(screen.getByText(HINTS[ReceiveIbanStatus.DFX_IBAN])).toBeInTheDocument();
    expect(screen.queryByText(HINTS[ReceiveIbanStatus.NOT_MATCHED])).not.toBeInTheDocument();
  });

  it('ignores a stale rejection for a previous value so it cannot overwrite the current hint', async () => {
    const deferred: Array<{ resolve: (value: { status: string }) => void; reject: (reason?: unknown) => void }> = [];
    mockCheckReceiveIban.mockImplementation(
      () =>
        new Promise<{ status: string }>((resolve, reject) => {
          deferred.push({ resolve, reject });
        }),
    );

    renderScreen();
    const input = getReceiverIbanInput();
    const first = 'CH9300762011623852957';
    const second = 'DE89370400440532013000';

    fireEvent.change(input, { target: { value: first } });
    await advanceDebounce();
    expect(deferred).toHaveLength(1);

    fireEvent.change(input, { target: { value: second } });
    await advanceDebounce();
    expect(deferred).toHaveLength(2);

    await act(async () => {
      deferred[1].resolve({ status: ReceiveIbanStatus.DFX_IBAN });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText(HINTS[ReceiveIbanStatus.DFX_IBAN])).toBeInTheDocument();

    await act(async () => {
      deferred[0].reject({ statusCode: 429 });
      await Promise.resolve();
      await Promise.resolve();
    });
    // A late rejection for the first (stale) IBAN must not replace the current DFX hint,
    // nor show the "check unavailable" hint that a current rejection would trigger.
    expect(screen.getByText(HINTS[ReceiveIbanStatus.DFX_IBAN])).toBeInTheDocument();
    expect(screen.queryByText(UNAVAILABLE_HINT)).not.toBeInTheDocument();
  });

  // --- G. Stale debounced value ---
  it('does not request a check while the debounced value no longer matches the field', async () => {
    mockCheckReceiveIban.mockResolvedValue({ status: ReceiveIbanStatus.DFX_IBAN });
    renderScreen();
    const input = getReceiverIbanInput();
    const first = 'CH9300762011623852957';
    const second = 'DE89370400440532013000';

    fireEvent.change(input, { target: { value: first } });
    await advanceDebounce();
    expect(mockCheckReceiveIban).toHaveBeenCalledTimes(1);
    expect(mockCheckReceiveIban).toHaveBeenLastCalledWith(first);

    // After the change, debounced still holds `first` until the delay elapses; the effect must not
    // call checkReceiveIban with that stale debounced value (iban !== normalizedReceiver guard).
    fireEvent.change(input, { target: { value: second } });
    expect(mockCheckReceiveIban).toHaveBeenCalledTimes(1);

    await advanceDebounce();
    expect(mockCheckReceiveIban).toHaveBeenCalledTimes(2);
    expect(mockCheckReceiveIban).toHaveBeenLastCalledWith(second);
  });

  // --- H. Focus gating ---
  it('shows DFX_IBAN immediately while the field is focused', async () => {
    mockCheckReceiveIban.mockResolvedValue({ status: ReceiveIbanStatus.DFX_IBAN });
    renderScreen();
    const input = await typeReceiverIban(VALID_NORMALIZED);
    // Keep focus: non-positive hints wait for blur, positive confirmation may appear immediately.
    fireEvent.focus(input);
    await advanceDebounce();
    expect(screen.getByText(HINTS[ReceiveIbanStatus.DFX_IBAN])).toBeInTheDocument();
  });

  it.each([
    [ReceiveIbanStatus.NOT_MATCHED, HINTS[ReceiveIbanStatus.NOT_MATCHED]],
    [ReceiveIbanStatus.INVALID_IBAN, HINTS[ReceiveIbanStatus.INVALID_IBAN]],
    [ReceiveIbanStatus.LOGIN_REQUIRED, HINTS[ReceiveIbanStatus.LOGIN_REQUIRED]],
  ] as const)('hides %s while focused and shows it after blur', async (status, hint) => {
    mockCheckReceiveIban.mockResolvedValue({ status });
    renderScreen();
    const input = await typeReceiverIban(VALID_NORMALIZED);
    fireEvent.focus(input);
    await advanceDebounce();
    expect(screen.queryByText(hint)).not.toBeInTheDocument();

    fireEvent.blur(input);
    expect(screen.getByText(hint)).toBeInTheDocument();
  });

  it('hides the unavailable hint while focused and shows it after blur', async () => {
    mockCheckReceiveIban.mockRejectedValue({ statusCode: 429 });
    renderScreen();
    const input = await typeReceiverIban(VALID_NORMALIZED);
    fireEvent.focus(input);
    await advanceDebounce();
    expect(screen.queryByText(UNAVAILABLE_HINT)).not.toBeInTheDocument();

    fireEvent.blur(input);
    expect(screen.getByText(UNAVAILABLE_HINT)).toBeInTheDocument();
  });

  // --- I. Hint texts and colors ---
  it.each([
    [ReceiveIbanStatus.DFX_IBAN, HINTS[ReceiveIbanStatus.DFX_IBAN], 'text-dfxGreen-100'],
    [ReceiveIbanStatus.NOT_MATCHED, HINTS[ReceiveIbanStatus.NOT_MATCHED], 'text-dfxGray-800'],
    [ReceiveIbanStatus.INVALID_IBAN, HINTS[ReceiveIbanStatus.INVALID_IBAN], 'text-dfxGray-800'],
    [ReceiveIbanStatus.LOGIN_REQUIRED, HINTS[ReceiveIbanStatus.LOGIN_REQUIRED], 'text-dfxGray-800'],
  ] as const)('renders the configured hint text and color for %s', async (status, hint, colorClass) => {
    mockCheckReceiveIban.mockResolvedValue({ status });
    renderScreen();
    const input = await typeReceiverIban(VALID_NORMALIZED);
    await advanceDebounce();
    if (status !== ReceiveIbanStatus.DFX_IBAN) {
      fireEvent.blur(input);
    }
    const element = screen.getByText(hint);
    expect(element).toBeInTheDocument();
    expect(element).toHaveClass(colorClass);
  });

  it('passes the receiver IBAN hint through translate with the screens/support namespace', async () => {
    mockCheckReceiveIban.mockResolvedValue({ status: ReceiveIbanStatus.DFX_IBAN });
    renderScreen();
    await typeReceiverIban(VALID_NORMALIZED);
    await advanceDebounce();

    expect(mockTranslate).toHaveBeenCalledWith('screens/support', HINTS[ReceiveIbanStatus.DFX_IBAN]);
    expect(screen.getByText(HINTS[ReceiveIbanStatus.DFX_IBAN])).toBeInTheDocument();
  });

  // --- J. Failure / rate limit ---
  it.each([
    [429, { statusCode: 429, message: 'Too Many Requests' }],
    [500, { statusCode: 500, message: 'Internal Server Error' }],
  ] as const)(
    'shows the unavailable hint after a rejected check (%s) without treating it as a form error, and submits the raw receiver IBAN',
    async (_statusCode, rejection) => {
      mockCheckReceiveIban.mockRejectedValue(rejection);
      renderScreen('');
      selectTransactionMissingViaUi();
      fillTransactionMissingForm(VALID_FORMATTED);
      await advanceDebounce();
      fireEvent.blur(getReceiverIbanInput());

      expect(screen.getByText(UNAVAILABLE_HINT)).toBeInTheDocument();
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
      // No validation error message attached to the receiver field from the check failure.
      expect(within(getReceiverIbanFieldRoot()).queryByText('required')).not.toBeInTheDocument();
      expect(getNextButton()).not.toBeDisabled();

      await act(async () => {
        fireEvent.click(getNextButton());
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mockCreateSupportIssue).toHaveBeenCalled();
      const request = mockCreateSupportIssue.mock.calls[0][0];
      expect(request.transaction.receiverIban).toBe(VALID_FORMATTED);
    },
  );

  // --- K. Spinner ---
  it('sets loading on the input while the check runs and clears it on success', async () => {
    let resolveCheck!: (value: { status: string }) => void;
    mockCheckReceiveIban.mockImplementation(
      () =>
        new Promise<{ status: string }>((resolve) => {
          resolveCheck = resolve;
        }),
    );

    renderScreen();
    await typeReceiverIban(VALID_NORMALIZED);
    await act(async () => {
      jest.advanceTimersByTime(ReceiverIbanCheckDelay);
    });
    // Effect has started the request; spinner is on before the promise settles.
    expect(receiverHasLoadingSpinner()).toBe(true);

    await act(async () => {
      resolveCheck({ status: ReceiveIbanStatus.DFX_IBAN });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(receiverHasLoadingSpinner()).toBe(false);
  });

  it('clears the loading spinner when the check is rejected', async () => {
    let rejectCheck!: (reason?: unknown) => void;
    mockCheckReceiveIban.mockImplementation(
      () =>
        new Promise<never>((_resolve, reject) => {
          rejectCheck = reject;
        }),
    );

    renderScreen();
    await typeReceiverIban(VALID_NORMALIZED);
    await act(async () => {
      jest.advanceTimersByTime(ReceiverIbanCheckDelay);
    });
    expect(receiverHasLoadingSpinner()).toBe(true);

    await act(async () => {
      rejectCheck({ statusCode: 500 });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(receiverHasLoadingSpinner()).toBe(false);
  });

  // --- L. Never blocks submit ---
  it('does not set a receiverIban field error or disable submit for a negative check result', async () => {
    mockCheckReceiveIban.mockResolvedValue({ status: ReceiveIbanStatus.INVALID_IBAN });
    renderScreen('');
    selectTransactionMissingViaUi();
    fillTransactionMissingForm(VALID_NORMALIZED);
    await advanceDebounce();
    fireEvent.blur(getReceiverIbanInput());

    expect(screen.getByText(HINTS[ReceiveIbanStatus.INVALID_IBAN])).toBeInTheDocument();
    expect(within(getReceiverIbanFieldRoot()).queryByText('required')).not.toBeInTheDocument();
    expect(getNextButton()).not.toBeDisabled();
  });

  it('does not set a receiverIban field error or disable submit for a non-IBAN free-text value', async () => {
    // Below the check threshold, so no backend call; still non-empty free text that Validations.Iban
    // would reject if it were ever added to the receiverIban rules. Submit should pass the raw value through.
    renderScreen('');
    selectTransactionMissingViaUi();
    fillTransactionMissingForm('not-a-valid-iban!!');
    fireEvent.blur(getReceiverIbanInput());
    await act(async () => {
      await Promise.resolve();
    });

    expect(within(getReceiverIbanFieldRoot()).queryByText('required')).not.toBeInTheDocument();
    expect(within(getReceiverIbanFieldRoot()).queryByText('iban')).not.toBeInTheDocument();
    expect(getNextButton()).not.toBeDisabled();
    expect(mockCheckReceiveIban).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(getNextButton());
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockCreateSupportIssue).toHaveBeenCalled();
    const request = mockCreateSupportIssue.mock.calls[0][0];
    expect(request.transaction.receiverIban).toBe('not-a-valid-iban!!');
  });

  it('does not disable submit while a check is still in flight', async () => {
    mockCheckReceiveIban.mockImplementation(() => new Promise(() => undefined));
    renderScreen('');
    selectTransactionMissingViaUi();
    fillTransactionMissingForm(VALID_NORMALIZED);
    await act(async () => {
      jest.advanceTimersByTime(ReceiverIbanCheckDelay);
    });
    expect(receiverHasLoadingSpinner()).toBe(true);
    expect(getNextButton()).not.toBeDisabled();
  });

  it('submits the raw receiver IBAN while a check is still unresolved (in flight)', async () => {
    mockCheckReceiveIban.mockImplementation(() => new Promise(() => undefined));
    renderScreen('');
    selectTransactionMissingViaUi();
    fillTransactionMissingForm(VALID_FORMATTED);
    await act(async () => {
      jest.advanceTimersByTime(ReceiverIbanCheckDelay);
    });
    expect(receiverHasLoadingSpinner()).toBe(true);

    await act(async () => {
      fireEvent.click(getNextButton());
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockCreateSupportIssue).toHaveBeenCalled();
    const request = mockCreateSupportIssue.mock.calls[0][0];
    expect(request.transaction.receiverIban).toBe(VALID_FORMATTED);
  });

  it.each([
    ReceiveIbanStatus.DFX_IBAN,
    ReceiveIbanStatus.NOT_MATCHED,
    ReceiveIbanStatus.INVALID_IBAN,
    ReceiveIbanStatus.LOGIN_REQUIRED,
  ] as const)('submits the raw, unnormalized receiver IBAN the customer typed for %s', async (status) => {
    mockCheckReceiveIban.mockResolvedValue({ status });
    renderScreen('');
    selectTransactionMissingViaUi();
    fillTransactionMissingForm(VALID_FORMATTED);
    await advanceDebounce();
    fireEvent.blur(getReceiverIbanInput());

    expect(getNextButton()).not.toBeDisabled();
    await act(async () => {
      fireEvent.click(getNextButton());
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockCreateSupportIssue).toHaveBeenCalled();
    const request = mockCreateSupportIssue.mock.calls[0][0];
    // onSubmit passes data.receiverIban through unchanged (spaces kept).
    expect(request.transaction.receiverIban).toBe(VALID_FORMATTED);
  });

  // --- M. Whitespace-only ---
  it('treats whitespace-only receiver IBAN as empty (invalid) and accepts a non-empty non-IBAN', async () => {
    renderScreen();
    const input = getReceiverIbanInput();

    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.blur(input);
    await act(async () => {
      await Promise.resolve();
    });
    expect(within(getReceiverIbanFieldRoot()).getByText('required')).toBeInTheDocument();
    expect(mockCheckReceiveIban).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: 'not-a-valid-iban!!' } });
    fireEvent.blur(input);
    await act(async () => {
      await Promise.resolve();
    });
    expect(within(getReceiverIbanFieldRoot()).queryByText('required')).not.toBeInTheDocument();
  });

  it('disables submit when the receiver IBAN field is left untouched', async () => {
    renderScreen('');
    selectTransactionMissingViaUi();

    const ibanInputs = screen.getAllByPlaceholderText('XX XXXX XXXX XXXX XXXX X');
    fireEvent.change(ibanInputs[0], { target: { value: 'DE89370400440532013000' } }); // sender only
    const today = new Date().toISOString().split('T')[0];
    fireEvent.change(screen.getByPlaceholderText(today), { target: { value: '2024-06-15' } });
    fireEvent.change(screen.getByPlaceholderText('John Doe'), { target: { value: 'Test User' } });
    const descriptionLabel = screen.getByText('Description', { selector: 'label' });
    const textarea = descriptionLabel.parentElement?.querySelector('textarea');
    if (!textarea) throw new Error('Description textarea not found');
    fireEvent.change(textarea, { target: { value: 'I am missing a bank transfer.' } });
    // Blur without ever entering a value - still "left untouched" in the sense this test is
    // about, but this is what makes react-hook-form actually run validation for the field, so
    // isValid genuinely reflects whether Validations.Required still applies to it.
    fireEvent.blur(getReceiverIbanInput());
    await act(async () => {
      await Promise.resolve();
    });

    expect(getNextButton()).toBeDisabled();
    expect(mockCheckReceiveIban).not.toHaveBeenCalled();
  });

  // --- N. Reason change ---
  it('hides the field and does not issue further checks after leaving TRANSACTION_MISSING', async () => {
    mockCheckReceiveIban.mockResolvedValue({ status: ReceiveIbanStatus.DFX_IBAN });
    renderScreen();
    await typeReceiverIban(VALID_NORMALIZED);
    await advanceDebounce();
    expect(mockCheckReceiveIban).toHaveBeenCalledTimes(1);
    expect(screen.getByText(HINTS[ReceiveIbanStatus.DFX_IBAN])).toBeInTheDocument();

    chooseDropdownOption(/Transaction missing/i, /^Other$/i);

    expect(screen.queryByText('Receiver IBAN', { selector: 'label' })).not.toBeInTheDocument();
    expect(screen.queryByText(HINTS[ReceiveIbanStatus.DFX_IBAN])).not.toBeInTheDocument();
    // Reason change only clears state; it must not start another check.
    expect(mockCheckReceiveIban).toHaveBeenCalledTimes(1);
  });
});

describe('SupportIssueScreen mail gate', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockTranslate.mockImplementation((_ns: string, key: string) => key);
    mockUseSessionContext.mockReturnValue({ isLoggedIn: false, logout: jest.fn() });
    mockUseUserContext.mockReturnValue({ user: undefined, isUserLoading: false });
    mockCheckReceiveIban.mockReset();
    mockCreateSupportIssue.mockReset();
    mockCreateSupportIssue.mockResolvedValue('issue-uid-1');
  });

  afterEach(async () => {
    await act(async () => {
      jest.runOnlyPendingTimers();
      await Promise.resolve();
      await Promise.resolve();
    });
    jest.useRealTimers();
  });

  it('redirects logged-in users without mail to /account/mail and hides the form', () => {
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true, logout: jest.fn() });
    mockUseUserContext.mockReturnValue({
      user: { mail: undefined, kyc: { level: 50 }, capabilities: WITHOUT_MAIL },
      isUserLoading: false,
    });
    renderScreen('');

    expect(mockNavigate).toHaveBeenCalledWith('/account/mail', { setRedirect: true });
    expect(screen.queryByText('Email address', { selector: 'label' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Next$/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Issue type', { selector: 'label' })).not.toBeInTheDocument();
    expect(mockCreateSupportIssue).not.toHaveBeenCalled();
  });

  it('keeps the form hidden and does not redirect while a logged-in user is still loading', () => {
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true, logout: jest.fn() });
    mockUseUserContext.mockReturnValue({ user: undefined, isUserLoading: true });
    renderScreen('');

    expect(mockNavigate).not.toHaveBeenCalledWith('/account/mail', expect.anything());
    expect(screen.queryByText('Issue type', { selector: 'label' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Next$/i })).not.toBeInTheDocument();
  });

  it('shows the form for logged-in users with mail and does not send mail on create', async () => {
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true, logout: jest.fn() });
    mockUseUserContext.mockReturnValue({
      user: { mail: 'a@b.c', kyc: { level: 50 }, capabilities: WITH_MAIL },
      isUserLoading: false,
    });
    mockCheckReceiveIban.mockResolvedValue({ status: ReceiveIbanStatus.DFX_IBAN });
    renderScreen('');

    expect(mockNavigate).not.toHaveBeenCalledWith('/account/mail', expect.anything());
    expect(screen.queryByText('Email address', { selector: 'label' })).not.toBeInTheDocument();

    selectTransactionMissingViaUi();
    fillTransactionMissingForm(VALID_FORMATTED);
    await advanceDebounce();
    fireEvent.blur(getReceiverIbanInput());

    expect(getNextButton()).not.toBeDisabled();
    await act(async () => {
      fireEvent.click(getNextButton());
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockCreateSupportIssue).toHaveBeenCalled();
    const request = mockCreateSupportIssue.mock.calls[0][0];
    expect(request.mail).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(request, 'mail')).toBe(false);
  });

  it.each([
    ['logged out', { user: undefined, isUserLoading: false }],
    ['still initializing', { user: undefined, isUserLoading: true }],
    [
      'logged out with a user still held from the last session',
      { user: { mail: 'a@b.c', kyc: { level: 50 }, capabilities: WITH_MAIL }, isUserLoading: false },
    ],
  ])('keeps the account ticket form hidden while the session is %s', (_, userContext) => {
    mockUseSessionContext.mockReturnValue({ isLoggedIn: false, logout: jest.fn() });
    mockUseUserContext.mockReturnValue(userContext);
    renderScreen('');

    expect(mockNavigate).not.toHaveBeenCalledWith('/account/mail', expect.anything());
    expect(screen.queryByText('Email address', { selector: 'label' })).not.toBeInTheDocument();
    expect(screen.queryByText('Issue type', { selector: 'label' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Next$/i })).not.toBeInTheDocument();
    expect(screen.queryByText('A support ticket cannot be created for this account.')).not.toBeInTheDocument();
  });

  it('does not redirect logged-in users without mail to /account/mail on the guest/quote path', () => {
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true, logout: jest.fn() });
    mockUseUserContext.mockReturnValue({
      user: { mail: undefined, kyc: { level: 50 }, capabilities: WITHOUT_MAIL },
      isUserLoading: false,
    });
    renderScreen('?quote=Qtest');

    expect(mockNavigate).not.toHaveBeenCalledWith('/account/mail', expect.anything());
    expect(screen.getByText('Issue type', { selector: 'label' })).toBeInTheDocument();
  });

  it('keeps the quote-path latch after the URL quote param is cleared on the same instance', async () => {
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true, logout: jest.fn() });
    mockUseUserContext.mockReturnValue({
      user: { mail: undefined, kyc: { level: 50 }, capabilities: WITHOUT_MAIL },
      isUserLoading: false,
    });
    const { router } = renderScreen('?quote=Qtest');

    expect(mockNavigate).not.toHaveBeenCalledWith('/account/mail', expect.anything());
    expect(screen.getByText('Issue type', { selector: 'label' })).toBeInTheDocument();

    await act(async () => {
      await router.navigate('/support/issue');
    });

    expect(mockNavigate).not.toHaveBeenCalledWith('/account/mail', expect.anything());
    expect(screen.getByText('Issue type', { selector: 'label' })).toBeInTheDocument();
  });

  // The API decides the mail gate (capability createSupportTicket); the account's mail field and KYC level decide
  // nothing in the app.
  it('follows the API, not the mail field: a user with mail the API asks a mail for is sent to /account/mail', () => {
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true, logout: jest.fn() });
    mockUseUserContext.mockReturnValue({
      user: { mail: 'a@b.c', kyc: { level: 50 }, capabilities: WITHOUT_MAIL },
      isUserLoading: false,
    });
    renderScreen('');

    expect(mockNavigate).toHaveBeenCalledWith('/account/mail', { setRedirect: true });
    expect(screen.queryByText('Issue type', { selector: 'label' })).not.toBeInTheDocument();
  });

  // The ticket form is open to every account the API allows a ticket for, whatever its KYC level. The API accepts a ticket of
  // every account with a mail (support-issue.service), so a rejected or terminated account with a mail reaches the
  // ticket form instead of a KYC step it cannot complete.
  it.each([
    ['with mail at KYC level 0', 0],
    ['with mail at KYC level Rejected (-20)', -20],
    ['with mail at KYC level Terminated (-10)', -10],
  ])('shows the ticket form for an account %s', (_, level) => {
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true, logout: jest.fn() });
    mockUseUserContext.mockReturnValue({
      user: { mail: 'a@b.c', kyc: { level }, capabilities: WITH_MAIL },
      isUserLoading: false,
    });
    renderScreen('');

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByText('Issue type', { selector: 'label' })).toBeInTheDocument();
  });

  it('shows the form for a user without mail at KYC level 0 when the API asks for no mail', () => {
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true, logout: jest.fn() });
    mockUseUserContext.mockReturnValue({
      user: { mail: undefined, kyc: { level: 0 }, capabilities: WITH_MAIL },
      isUserLoading: false,
    });
    renderScreen('');

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByText('Issue type', { selector: 'label' })).toBeInTheDocument();
  });

  // The ticket form fails closed: without an explicit available capability it stays closed, and only a missing
  // `Email` named by the API sends the account to the mail capture.
  it.each([
    ['of an older API without capabilities', { mail: 'a@b.c', kyc: { level: 50 } }],
    [
      'whose ticket the API refuses without a prerequisite',
      {
        mail: 'a@b.c',
        kyc: { level: 50 },
        capabilities: { createSupportTicket: { available: false }, requestLimitIncrease: { available: true } },
      },
    ],
    [
      'whose ticket the API refuses for another prerequisite',
      {
        mail: 'a@b.c',
        kyc: { level: 50 },
        capabilities: {
          createSupportTicket: { available: false, missingPrerequisite: 'Kyc' },
          requestLimitIncrease: { available: true },
        },
      },
    ],
  ])('keeps the ticket form closed for a user %s', (_, user) => {
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true, logout: jest.fn() });
    mockUseUserContext.mockReturnValue({ user, isUserLoading: false });
    renderScreen('');

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByText('A support ticket cannot be created for this account.')).toBeInTheDocument();
    expect(screen.queryByText('Issue type', { selector: 'label' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Next$/i })).not.toBeInTheDocument();
    expect(mockCreateSupportIssue).not.toHaveBeenCalled();
  });

  // A session whose own user load failed or found no user is answered (settled) without a user: its form stays closed
  // with the hint instead of waiting for an answer nobody fetches.
  it('keeps the ticket form closed for a session whose user load found no user', () => {
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true, logout: jest.fn() });
    setMockSessionAnswer({ user: undefined });
    renderScreen('');

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByText('A support ticket cannot be created for this account.')).toBeInTheDocument();
    expect(screen.queryByText('Issue type', { selector: 'label' })).not.toBeInTheDocument();
  });

  it('does not redirect logged-in users without mail to /account/mail on the guest/tx path', () => {
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true, logout: jest.fn() });
    mockUseUserContext.mockReturnValue({
      user: { mail: undefined, kyc: { level: 50 }, capabilities: WITHOUT_MAIL },
      isUserLoading: false,
    });
    renderScreen('?tx=T1E448FF200A877DC');

    expect(mockNavigate).not.toHaveBeenCalledWith('/account/mail', expect.anything());
    expect(screen.getByText('Issue type', { selector: 'label' })).toBeInTheDocument();
  });
});

// The other branches of the screen: notification of changes, the transaction list with its way back, the sender
// IBAN of an account with bank accounts and the add-account form, and a failed submission.
describe('SupportIssueScreen form branches', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockBankAccounts = undefined;
    mockLayoutOptions = undefined;
    mockTranslate.mockImplementation((_ns: string, key: string) => key);
    mockCreateSupportIssue.mockReset();
    mockCreateSupportIssue.mockResolvedValue('issue-uid-1');
    mockUseSessionContext.mockReturnValue(SIGNED_IN_SESSION());
    mockUseUserContext.mockReturnValue(SIGNED_IN_USER());
  });

  function signIn() {
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true, logout: jest.fn() });
    mockUseUserContext.mockReturnValue({
      user: { mail: 'a@b.c', kyc: { level: 50 }, capabilities: WITH_MAIL },
      isUserLoading: false,
    });
  }

  it('shows the contact data hint for a notification of changes', () => {
    renderScreen('');
    chooseDropdownOption(/Select\.\.\./i, /^Notification of changes$/i);

    expect(screen.getByText(/can be changed directly in your/)).toBeInTheDocument();
  });

  it('opens the transaction list from the transaction dropdown and returns to the form with the back button', () => {
    renderScreen(FUNDS_PATH);
    const transactionLabel = screen.getByText('Transaction');
    const dropdown = transactionLabel.parentElement?.querySelector('button');
    if (!dropdown) throw new Error('transaction dropdown not found');
    fireEvent.click(dropdown);
    fireEvent.click(screen.getByRole('button', { name: 'Select transaction' }));

    expect(screen.getByTestId('transaction-list')).toBeInTheDocument();
    expect(screen.queryByText('Issue type', { selector: 'label' })).not.toBeInTheDocument();

    act(() => mockLayoutOptions?.onBack?.());

    expect(screen.queryByTestId('transaction-list')).not.toBeInTheDocument();
    expect(screen.getByText('Issue type', { selector: 'label' })).toBeInTheDocument();
    expect(mockLayoutOptions?.onBack).toBeUndefined();
  });

  it('offers the bank accounts of a signed-in account as sender IBAN and opens the add-account form', () => {
    signIn();
    mockBankAccounts = [{ iban: 'CH9300762011623852957' }];
    renderScreen(MISSING_PATH);

    chooseDropdownOption(/Select\.\.\./i, /^Add bank account$/i);
    expect(screen.getByTestId('add-bank-account')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('add-bank-account'));

    expect(screen.queryByTestId('add-bank-account')).not.toBeInTheDocument();
    expect(screen.getByText('Sender IBAN', { selector: 'label' })).toBeInTheDocument();
  });

  it('shows the error of a failed submission', async () => {
    jest.useFakeTimers();
    try {
      mockCreateSupportIssue.mockRejectedValue({ message: 'boom' });
      renderScreen('');
      selectTransactionMissingViaUi();
      fillTransactionMissingForm('not-a-valid-iban!!');
      fireEvent.blur(getReceiverIbanInput());
      await act(async () => {
        await Promise.resolve();
      });
      expect(getNextButton()).not.toBeDisabled();

      await act(async () => {
        fireEvent.click(getNextButton());
      });
      await act(async () => {
        for (let i = 0; i < 10; i++) await Promise.resolve();
      });

      expect(mockCreateSupportIssue).toHaveBeenCalled();
      expect(screen.getByTestId('error-hint')).toHaveTextContent('boom');
    } finally {
      jest.useRealTimers();
    }
  });
});

// The limit increase request follows the API's capability requestLimitIncrease, not the KYC level.
describe('SupportIssueScreen limit increase gate', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTranslate.mockImplementation((_ns: string, key: string) => key);
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true, logout: jest.fn() });
  });

  function withLimitIncrease(requestLimitIncrease: object | undefined, level: number) {
    mockUseUserContext.mockReturnValue({
      user: {
        mail: 'a@b.c',
        kyc: { level },
        capabilities: {
          createSupportTicket: { available: true },
          ...(requestLimitIncrease && { requestLimitIncrease }),
        },
      },
      isUserLoading: false,
    });
  }

  function issueTypeOptions(): string[] {
    fireEvent.click(screen.getByRole('button', { name: /Select\.\.\./i }));
    return screen.getAllByRole('button').map((b) => b.textContent ?? '');
  }

  it('offers the limit increase request when the API allows it, whatever the level', () => {
    withLimitIncrease({ available: true }, 0);
    renderScreen('');

    expect(issueTypeOptions()).toContain('Limit increase request');
    expect(mockNavigate).not.toHaveBeenCalledWith('/kyc');
  });

  it.each([
    ['the API names the missing KYC', { available: false, missingPrerequisite: 'Kyc' }, 50],
    ['the API names no prerequisite', { available: false }, 50],
    ['an older API sends no capability', undefined, 50],
  ])('hides the limit increase request when %s', (_, capability, level) => {
    withLimitIncrease(capability, level);
    renderScreen('');

    expect(issueTypeOptions()).not.toContain('Limit increase request');
  });

  // The limit fields are never rendered for a refused request, not even for the render before the screen leaves for
  // /kyc or resets the form.
  it('sends a limit increase link to the KYC flow when the API names the missing KYC', () => {
    withLimitIncrease({ available: false, missingPrerequisite: 'Kyc' }, 50);
    renderScreen(`?issue-type=${SupportIssueType.LIMIT_REQUEST}`);

    expect(mockNavigate).toHaveBeenCalledWith('/kyc');
    expect(mockLimitFieldsRendered).not.toHaveBeenCalled();
  });

  // Only the prerequisite the API names leads anywhere: without one the link opens the form without the limit request.
  it.each([
    ['the API names no prerequisite', { available: false }],
    ['an older API sends no capability', undefined],
  ])('opens a limit increase link without the limit request when %s', (_, capability) => {
    withLimitIncrease(capability, 50);
    renderScreen(`?issue-type=${SupportIssueType.LIMIT_REQUEST}`);

    expect(mockNavigate).not.toHaveBeenCalledWith('/kyc');
    expect(screen.getByText('Issue type', { selector: 'label' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set limit' })).not.toBeInTheDocument();
    expect(mockLimitFieldsRendered).not.toHaveBeenCalled();
    expect(issueTypeOptions()).not.toContain('Limit increase request');
  });

  // The link selects the limit request, and the form shows its fields (the investment volume first).
  it('opens a limit increase link with the limit request selected when the API allows it', () => {
    withLimitIncrease({ available: true }, 0);
    renderScreen(`?issue-type=${SupportIssueType.LIMIT_REQUEST}`);

    expect(mockNavigate).not.toHaveBeenCalledWith('/kyc');
    expect(screen.getByText('Issue type', { selector: 'label' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Limit increase request' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set limit' })).toBeInTheDocument();
    expect(mockLimitFieldsRendered).toHaveBeenCalled();
  });

  // While SessionUserProvider names its answer disputed (the SDK replaced its user with one of unknown age and no load
  // since has answered, also after that load failed), no user of the session is known to be the newest. The screen waits
  // as while the user loads: it neither refuses the ticket nor drops the limit request the link selected, and the answer
  // that ends the dispute decides.
  it('neither refuses the ticket nor drops a limit request draft while the user is disputed', () => {
    withLimitIncrease({ available: true }, 50);
    setMockSessionAnswer({ user: { accountId: MOCK_USER_ACCOUNT, kyc: { level: 50 } }, isDisputed: true });
    renderScreen(`?issue-type=${SupportIssueType.LIMIT_REQUEST}`);

    expect(screen.queryByText('A support ticket cannot be created for this account.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set limit' })).not.toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalledWith('/kyc');

    act(() => setMockSessionAnswer(undefined));
    expect(screen.queryByText('A support ticket cannot be created for this account.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Limit increase request' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set limit' })).toBeInTheDocument();
  });

  // A user context the test changes while the screen stays mounted, as a reload of the user changes the API's answer.
  function liveUserContext(initial: ReturnType<typeof mockUseUserContext>) {
    let current = initial;
    const listeners = new Set<() => void>();
    mockUseUserContext.mockImplementation(() =>
      useSyncExternalStore(
        (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => current,
      ),
    );
    return (next: ReturnType<typeof mockUseUserContext>) =>
      act(() => {
        current = next;
        listeners.forEach((listener) => listener());
      });
  }

  const limitUser = (requestLimitIncrease: object, createSupportTicket: object = { available: true }) => ({
    user: {
      mail: 'a@b.c',
      kyc: { level: 50 },
      capabilities: { createSupportTicket, requestLimitIncrease },
    },
    isUserLoading: false,
  });

  it.each([
    ['for the missing KYC', { available: false, missingPrerequisite: 'Kyc' }, true],
    ['without a prerequisite', { available: false }, false],
  ])('stops showing the limit fields at once when the API withdraws the limit request %s', (_, withdrawn, toKyc) => {
    const changeUser = liveUserContext(limitUser({ available: true }));
    renderScreen(`?issue-type=${SupportIssueType.LIMIT_REQUEST}`);
    expect(screen.getByRole('button', { name: 'Set limit' })).toBeInTheDocument();

    mockLimitFieldsRendered.mockClear();
    changeUser(limitUser(withdrawn));

    expect(mockLimitFieldsRendered).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Set limit' })).not.toBeInTheDocument();
    expect(mockNavigate.mock.calls.some(([to]) => to === '/kyc')).toBe(toKyc);
  });

  async function settle() {
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
  }

  function fillLimitRequest() {
    chooseDropdownOption(/Select\.\.\./i, /^Limit increase request$/i);
    for (const field of ['limit', 'investmentDate', 'fundOrigin', 'file']) {
      fireEvent.click(screen.getByRole('button', { name: `Set ${field}` }));
    }
  }

  function fillGenericIssue() {
    chooseDropdownOption(/Select\.\.\./i, /^Generic issue$/i);
    fireEvent.change(screen.getByPlaceholderText('John Doe'), { target: { value: 'Test User' } });
    const textarea = screen.getByText('Description', { selector: 'label' }).parentElement?.querySelector('textarea');
    if (!textarea) throw new Error('Description textarea not found');
    fireEvent.change(textarea, { target: { value: 'Please help.' } });
    fireEvent.blur(textarea);
    fireEvent.change(screen.getByTestId('file-upload'), {
      target: { files: [new File(['%PDF'], 'doc.pdf', { type: 'application/pdf' })] },
    });
  }

  // Fills an account ticket with a file and submits it while the file read waits; returns the call that ends the read.
  async function submitWithPendingFileRead(fill = fillLimitRequest): Promise<() => Promise<void>> {
    let finishRead: (base64: string) => void = () => undefined;
    mockToBase64.mockImplementationOnce(() => new Promise<string>((resolve) => (finishRead = resolve)));
    mockCreateSupportIssue.mockResolvedValue('issue-uid-1');

    renderScreen('');
    fill();
    await settle();
    await act(async () => {
      fireEvent.click(getNextButton());
    });
    await settle();
    expect(mockToBase64).toHaveBeenCalled();
    expect(mockCreateSupportIssue).not.toHaveBeenCalled();

    return async () => {
      await act(async () => {
        finishRead('BASE64');
      });
      await settle();
    };
  }

  it('sends a limit increase request with its file once the file is read while the API still allows it', async () => {
    liveUserContext(limitUser({ available: true }));
    const finishRead = await submitWithPendingFileRead();

    await finishRead();

    expect(mockCreateSupportIssue).toHaveBeenCalledTimes(1);
    expect(mockCreateSupportIssue.mock.calls[0][0]).toMatchObject({
      type: SupportIssueType.LIMIT_REQUEST,
      file: 'BASE64',
      fileName: 'proof.pdf',
      limitRequest: { limit: 'limit-value', investmentDate: 'investmentDate-value', fundOrigin: 'fundOrigin-value' },
    });
  });

  it('sends an account ticket with its file once the file is read while the API still offers the ticket', async () => {
    liveUserContext(limitUser({ available: true }));
    const finishRead = await submitWithPendingFileRead(fillGenericIssue);

    await finishRead();

    expect(mockCreateSupportIssue).toHaveBeenCalledTimes(1);
    expect(mockCreateSupportIssue.mock.calls[0][0]).toMatchObject({
      type: SupportIssueType.GENERIC_ISSUE,
      file: 'BASE64',
      fileName: 'doc.pdf',
    });
  });

  // The order of a submission with a file: the file is read once, the form is checked again after the read (the check
  // reads the token, getAuthToken), and the request reaches the SDK in the same microtask as that check, so nothing can
  // change between the check and the send. A microtask queued at the check runs only after the send.
  it('reads the file of an account ticket once, checks the form after the read and sends before a microtask queued at that check runs', async () => {
    liveUserContext(limitUser({ available: true }));
    const finishRead = await submitWithPendingFileRead(fillGenericIssue);
    const events: string[] = [];
    mockOnGetAuthToken = () => {
      events.push('check');
      queueMicrotask(() => events.push('microtask of the check'));
    };
    mockCreateSupportIssue.mockImplementationOnce(() => {
      events.push('send');
      return Promise.resolve('issue-uid-1');
    });

    await finishRead();

    expect(mockToBase64).toHaveBeenCalledTimes(1);
    expect(events.slice(0, 3)).toEqual(['check', 'send', 'microtask of the check']);
  });

  // Every condition that decides whether the form is shown, withdrawn while the file of a submission is being read.
  // The screen reads the same answer again after the read, so neither kind of ticket is sent.
  type ChangeUser = ReturnType<typeof liveUserContext>;
  const withdrawals: { condition: string; limitOnly: boolean; withdraw: (changeUser: ChangeUser) => void }[] = [
    {
      condition: 'the session ends while the user is still held',
      limitOnly: false,
      withdraw: (changeUser) => {
        mockUseSessionContext.mockReturnValue({ isLoggedIn: false, logout: jest.fn() });
        changeUser(limitUser({ available: true }));
      },
    },
    {
      condition: 'the user is being loaded again',
      limitOnly: false,
      withdraw: (changeUser) => changeUser({ ...limitUser({ available: true }), isUserLoading: true }),
    },
    {
      condition: 'the user is gone',
      limitOnly: false,
      withdraw: (changeUser) => changeUser({ user: undefined, isUserLoading: false }),
    },
    {
      condition: 'another account signs in while the user of the previous one is still held',
      limitOnly: false,
      withdraw: (changeUser) => {
        mockSessionAccount = 2;
        changeUser(limitUser({ available: true }));
      },
    },
    {
      condition: 'another account signs in and its user, offered the same, is loaded',
      limitOnly: false,
      withdraw: (changeUser) => {
        mockSessionAccount = 2;
        const next = limitUser({ available: true });
        changeUser({ ...next, user: { ...next.user, accountId: 2 } });
      },
    },
    {
      // the SDK already sends with the new account's token, and the screen has not rendered since
      condition: 'another account signs in and the screen has not rendered since',
      limitOnly: false,
      withdraw: () => {
        mockAuthToken = 'token-of-account-2';
      },
    },
    {
      condition: 'the API withdraws the ticket without a prerequisite',
      limitOnly: false,
      withdraw: (changeUser) => changeUser(limitUser({ available: true }, { available: false })),
    },
    {
      condition: 'the API withdraws the ticket for the missing mail',
      limitOnly: false,
      withdraw: (changeUser) =>
        changeUser(limitUser({ available: true }, { available: false, missingPrerequisite: 'Email' })),
    },
    {
      condition: 'the API withdraws the limit request for the missing KYC',
      limitOnly: true,
      withdraw: (changeUser) => changeUser(limitUser({ available: false, missingPrerequisite: 'Kyc' })),
    },
    {
      condition: 'the API withdraws the limit request without a prerequisite',
      limitOnly: true,
      withdraw: (changeUser) => changeUser(limitUser({ available: false })),
    },
    {
      condition: 'the screen is left',
      limitOnly: false,
      withdraw: () => cleanup(),
    },
  ];
  const kinds = [
    { kind: 'a limit increase request', fill: fillLimitRequest, limit: true },
    { kind: 'an account ticket', fill: fillGenericIssue, limit: false },
  ];

  it.each(
    kinds.flatMap(({ kind, fill, limit }) =>
      withdrawals.filter(({ limitOnly }) => limit || !limitOnly).map((row) => ({ kind, fill, ...row })),
    ),
  )('sends no $kind whose file is still being read when $condition', async ({ fill, withdraw }) => {
    const changeUser = liveUserContext(limitUser({ available: true }));
    const finishRead = await submitWithPendingFileRead(fill);

    withdraw(changeUser);
    await finishRead();

    expect(mockCreateSupportIssue).not.toHaveBeenCalled();
  });

  // The provider's answer is newer than the SDK's user, and the SDK then loads the user of the account again: while that
  // load runs the user is not settled, so a ticket whose file is read meanwhile is not sent; once the load has answered
  // the same form is sent.
  it('sends no account ticket while the SDK reloads the user of the account, also after a newer answer of the provider, and sends it once the reload answered', async () => {
    const changeUser = liveUserContext(limitUser({ available: true }));
    setMockSessionAnswer({
      user: { accountId: MOCK_USER_ACCOUNT, ...limitUser({ available: true }).user },
      isNewest: true,
    });
    const finishRead = await submitWithPendingFileRead(fillGenericIssue);

    changeUser({ ...limitUser({ available: true }), isUserLoading: true });
    await finishRead();
    expect(mockCreateSupportIssue).not.toHaveBeenCalled();

    changeUser(limitUser({ available: true }));
    await settle();
    await act(async () => {
      fireEvent.click(getNextButton());
    });
    await settle();
    expect(mockCreateSupportIssue).toHaveBeenCalledTimes(1);
    expect(mockCreateSupportIssue.mock.calls[0][0]).toMatchObject({ type: SupportIssueType.GENERIC_ISSUE });
  });

  // The SDK's user context keeps the user of the previous session when another account signs in; its capabilities
  // open nothing for the new account, and its mail answer sends nobody to /account/mail.
  it('keeps the account form closed for a user still held from another account', () => {
    mockSessionAccount = 2;
    liveUserContext(limitUser({ available: true }, { available: false, missingPrerequisite: 'Email' }));
    renderScreen(`?issue-type=${SupportIssueType.LIMIT_REQUEST}`);

    expect(screen.queryByRole('button', { name: /Select\.\.\./i })).not.toBeInTheDocument();
    expect(mockLimitFieldsRendered).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  function fillGenericIssueWithoutFile(name = 'Test User', chooseType = true) {
    if (chooseType) chooseDropdownOption(/Select\.\.\./i, /^Generic issue$/i);
    fireEvent.change(screen.getByPlaceholderText('John Doe'), { target: { value: name } });
    const textarea = screen.getByText('Description', { selector: 'label' }).parentElement?.querySelector('textarea');
    if (!textarea) throw new Error('Description textarea not found');
    fireEvent.change(textarea, { target: { value: 'Please help.' } });
    fireEvent.blur(textarea);
  }

  // The SDK sends with another account's token at once and changes the session only with the next render; a form shown
  // before that switch is not sent, also without a file, whose ticket has no await before it is sent.
  it("sends no account ticket without a file whose form was shown before the SDK switched to another account's token", async () => {
    liveUserContext(limitUser({ available: true }));
    mockCreateSupportIssue.mockResolvedValue('issue-uid-1');
    renderScreen('');
    fillGenericIssueWithoutFile();
    await settle();
    expect(getNextButton()).not.toBeDisabled();

    mockAuthToken = 'token-of-account-2';
    await act(async () => {
      fireEvent.click(getNextButton());
    });
    await settle();

    expect(mockCreateSupportIssue).not.toHaveBeenCalled();
  });

  // Another account whose user is offered the same: the next form starts empty, and what it sends carries none of the
  // previous account's values or file.
  async function signInOtherAccount(changeUser: ReturnType<typeof liveUserContext>) {
    mockSessionAccount = 2;
    mockAuthToken = 'token-of-account-2';
    const next = limitUser({ available: true });
    changeUser({ ...next, user: { ...next.user, accountId: 2 } });
    await settle();
  }

  async function expectEmptyFormSendingOnlyItsOwnValues() {
    expect(screen.getByRole('button', { name: /Select\.\.\./i })).toBeInTheDocument();
    chooseDropdownOption(/Select\.\.\./i, /^Generic issue$/i);
    expect(screen.getByPlaceholderText('John Doe')).toHaveValue('');
    fillGenericIssueWithoutFile('Other User', false);
    await settle();
    await act(async () => {
      fireEvent.click(getNextButton());
    });
    await settle();

    expect(mockCreateSupportIssue).toHaveBeenCalledTimes(1);
    expect(mockCreateSupportIssue.mock.calls[0][0]).toMatchObject({ name: 'Other User' });
    expect(mockCreateSupportIssue.mock.calls[0][0].file).toBeUndefined();
    expect(mockCreateSupportIssue.mock.calls[0][0].fileName).toBeUndefined();
  }

  it('discards the unsent draft and file of an account when another account signs in', async () => {
    const changeUser = liveUserContext(limitUser({ available: true }));
    mockCreateSupportIssue.mockResolvedValue('issue-uid-1');
    renderScreen('');
    fillGenericIssue();
    await settle();

    await signInOtherAccount(changeUser);

    await expectEmptyFormSendingOnlyItsOwnValues();
    expect(mockToBase64).not.toHaveBeenCalled();
  });

  // The SDK keeps the previous account's user when another account signs in on top, and loads no new one; the new
  // session's own answer (SessionUserProvider) decides the form, which opens empty or shows that account's refusal.
  async function signInOtherAccountWhileTheSdkKeepsThePreviousUser(changeUser: ReturnType<typeof liveUserContext>) {
    mockSessionAccount = 2;
    mockAuthToken = 'token-of-account-2';
    changeUser(limitUser({ available: true }));
    await settle();
    expect(screen.queryByRole('button', { name: /Select\.\.\./i })).not.toBeInTheDocument();
    expect(screen.queryByText('A support ticket cannot be created for this account.')).not.toBeInTheDocument();
  }

  it("opens another account's empty form from its own answer while the SDK keeps the previous user", async () => {
    const changeUser = liveUserContext(limitUser({ available: true }));
    mockCreateSupportIssue.mockResolvedValue('issue-uid-1');
    renderScreen('');
    fillGenericIssue();
    await settle();

    await signInOtherAccountWhileTheSdkKeepsThePreviousUser(changeUser);
    const next = limitUser({ available: true });
    act(() => setMockSessionAnswer({ user: { ...next.user, accountId: 2 } }));
    await settle();

    await expectEmptyFormSendingOnlyItsOwnValues();
    expect(mockToBase64).not.toHaveBeenCalled();
  });

  it("shows another account's refusal from its own answer while the SDK keeps the previous user", async () => {
    const changeUser = liveUserContext(limitUser({ available: true }));
    renderScreen('');
    await settle();

    await signInOtherAccountWhileTheSdkKeepsThePreviousUser(changeUser);
    const refused = limitUser({ available: false }, { available: false });
    act(() => setMockSessionAnswer({ user: { ...refused.user, accountId: 2 } }));
    await settle();

    expect(screen.getByText('A support ticket cannot be created for this account.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Select\.\.\./i })).not.toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  // verifyMail updates the SDK user within the session; the way back from /account/mail opens the form without another
  // redirect, while the session's own answer, loaded once, still holds the state from before the mail.
  it('opens the form on the way back after the mail was verified within the session', async () => {
    const withoutMail = { mail: undefined, kyc: { level: 0 }, capabilities: WITHOUT_MAIL };
    const changeUser = liveUserContext({ user: withoutMail, isUserLoading: false });
    setMockSessionAnswer({ user: { accountId: MOCK_USER_ACCOUNT, ...withoutMail } });
    renderScreen('');
    expect(mockNavigate).toHaveBeenCalledWith('/account/mail', { setRedirect: true });

    cleanup();
    mockNavigate.mockClear();
    changeUser({ user: { mail: 'a@b.c', kyc: { level: 0 }, capabilities: WITH_MAIL }, isUserLoading: false });
    renderScreen('');
    await settle();

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Select\.\.\./i })).toBeInTheDocument();
  });

  it('discards the draft and file of a submission refused for an account switch', async () => {
    const changeUser = liveUserContext(limitUser({ available: true }));
    const finishRead = await submitWithPendingFileRead(fillGenericIssue);

    await signInOtherAccount(changeUser);
    await finishRead();
    expect(mockCreateSupportIssue).not.toHaveBeenCalled();

    await expectEmptyFormSendingOnlyItsOwnValues();
  });

  it('discards the draft of an account whose session ended when another account signs in', async () => {
    const changeUser = liveUserContext(limitUser({ available: true }));
    mockCreateSupportIssue.mockResolvedValue('issue-uid-1');
    renderScreen('');
    fillGenericIssue();
    await settle();

    mockSessionAccount = undefined;
    mockAuthToken = undefined;
    mockUseSessionContext.mockReturnValue({ isLoggedIn: false, logout: jest.fn() });
    changeUser({ user: undefined, isUserLoading: false });
    await settle();
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true, logout: jest.fn() });
    await signInOtherAccount(changeUser);

    await expectEmptyFormSendingOnlyItsOwnValues();
  });

  it("keeps what a link preselected when the screen's first account signs in", async () => {
    mockSessionAccount = undefined;
    const changeUser = liveUserContext(limitUser({ available: true }));
    renderScreen(`?issue-type=${SupportIssueType.LIMIT_REQUEST}`);
    expect(screen.queryByRole('button', { name: 'Set limit' })).not.toBeInTheDocument();

    mockSessionAccount = MOCK_USER_ACCOUNT;
    changeUser(limitUser({ available: true }));
    await settle();

    expect(screen.getByRole('button', { name: 'Limit increase request' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set limit' })).toBeInTheDocument();
  });

  // The element that replaces the screen ends the file read in its layout effect: after React removed the screen in
  // that commit and before the passive effects of that commit run. Its layout effect also takes longer than React's
  // scheduler frame (5 ms), so the scheduler yields before the passive effects and the continuation of the read runs in
  // between, as it can in a browser.
  it.each(kinds)(
    'sends no $kind whose file read ends after the screen was removed and before its passive effects ran',
    async ({ fill }) => {
      liveUserContext(limitUser({ available: true }));
      let finishRead: (base64: string) => void = () => undefined;
      mockToBase64.mockImplementationOnce(() => new Promise<string>((resolve) => (finishRead = resolve)));
      mockCreateSupportIssue.mockResolvedValue('issue-uid-1');

      let hide: () => void = () => undefined;
      function EndRead(): null {
        useLayoutEffect(() => {
          finishRead('BASE64');
          const until = Date.now() + 20;
          while (Date.now() < until) {
            // past the scheduler frame
          }
        }, []);
        return null;
      }
      function Host(): JSX.Element {
        const [shown, setShown] = useState(true);
        hide = () => setShown(false);
        return shown ? <SupportIssueScreen /> : <EndRead />;
      }
      const router = createMemoryRouter([{ path: '/support/issue', element: <Host /> }], {
        initialEntries: ['/support/issue'],
      });
      render(<RouterProvider router={router} />);
      fill();
      await settle();
      await act(async () => {
        fireEvent.click(getNextButton());
      });
      await settle();
      expect(mockToBase64).toHaveBeenCalled();

      // Outside act, React runs the passive effects of the removal in a task of their own, as in the browser, so the
      // continuation of the read runs between the commit and those effects.
      const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
      const actEnvironment = environment.IS_REACT_ACT_ENVIRONMENT;
      environment.IS_REACT_ACT_ENVIRONMENT = false;
      try {
        setTimeout(hide, 0);
        await new Promise((resolve) => setTimeout(resolve, 100));
      } finally {
        environment.IS_REACT_ACT_ENVIRONMENT = actEnvironment;
      }

      expect(mockCreateSupportIssue).not.toHaveBeenCalled();
    },
  );
});

describe('SupportIssueScreen tx query param', () => {
  beforeEach(() => {
    mockUseUserGuard.mockReset();
    mockClearParams.mockReset();
    mockUseSessionContext.mockReturnValue({ isLoggedIn: false, logout: jest.fn() });
    mockUseUserContext.mockReturnValue({ user: undefined, isUserLoading: false });
  });

  afterEach(async () => {
    await act(async () => {
      jest.runOnlyPendingTimers();
      await Promise.resolve();
      await Promise.resolve();
    });
    jest.useRealTimers();
  });

  it('skips the login guard when tx is present', () => {
    renderScreen(`?issue-type=${SupportIssueType.TRANSACTION_ISSUE}&tx=T1E448FF200A877DC`);

    expect(mockUseUserGuard).toHaveBeenCalledWith('/login', false);
  });

  it('keeps the login guard active without a tx or order param', () => {
    renderScreen(`?issue-type=${SupportIssueType.TRANSACTION_ISSUE}`);

    expect(mockUseUserGuard).toHaveBeenCalledWith('/login', true);
  });

  it('logs out a logged-in session when tx is present', () => {
    const logout = jest.fn();
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true, logout });
    renderScreen(`?issue-type=${SupportIssueType.TRANSACTION_ISSUE}&tx=T1E448FF200A877DC`);
    expect(logout).toHaveBeenCalled();
  });
});

// What the form sends for each kind of issue, the field rules, the failures of a submission and the quote path.
describe('SupportIssueScreen submission', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockBankAccounts = undefined;
    mockLayoutOptions = undefined;
    mockSupportIssue = undefined;
    mockTranslate.mockImplementation((_ns: string, key: string) => key);
    mockCreateSupportIssue.mockReset();
    mockCreateSupportIssue.mockResolvedValue('issue-uid-1');
    // the order link cases give clearParams the navigation of the real hook; every other case starts without it
    mockClearParams.mockReset();
    mockUseSessionContext.mockReturnValue(SIGNED_IN_SESSION());
    mockUseUserContext.mockReturnValue(SIGNED_IN_USER());
  });

  afterEach(() => {
    mockSupportIssue = undefined;
    mockIssueLoading = false;
  });

  function fillNameAndMessage(message = 'Please help.') {
    fireEvent.change(screen.getByPlaceholderText('John Doe'), { target: { value: 'Test User' } });
    const textarea = screen.getByText('Description', { selector: 'label' }).parentElement?.querySelector('textarea');
    if (!textarea) throw new Error('Description textarea not found');
    fireEvent.change(textarea, { target: { value: message } });
    fireEvent.blur(textarea);
  }

  async function flush() {
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
  }

  async function submit() {
    await flush();
    expect(getNextButton()).not.toBeDisabled();
    await act(async () => {
      fireEvent.click(getNextButton());
    });
    await flush();
  }

  function openTransactionList() {
    const dropdown = screen.getByText('Transaction').parentElement?.querySelector('button');
    if (!dropdown) throw new Error('transaction dropdown not found');
    fireEvent.click(dropdown);
    expect(screen.getByText('Select a transaction to proceed with')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Select transaction' }));
    expect(screen.getByTestId('transaction-list')).toBeInTheDocument();
  }

  function chooseFundsNotReceived() {
    chooseDropdownOption(/Select\.\.\./i, /^Transaction issue$/i);
    chooseDropdownOption(/Select\.\.\./i, /^Funds not received$/i);
  }

  it('loads the issue of a quote and keeps the form when the load fails', async () => {
    mockLoadSupportIssue.mockImplementationOnce(() => Promise.reject(new Error('not found')));
    renderScreen('?quote=Q1');
    await flush();

    expect(mockLoadSupportIssue).toHaveBeenCalledWith('Q1');
    expect(mockNavigate).not.toHaveBeenCalledWith(expect.objectContaining({ pathname: expect.any(String) }));
    expect(screen.getByText('Issue type', { selector: 'label' })).toBeInTheDocument();
  });

  it('opens the chat of the existing issue of a quote once its load ended', async () => {
    mockSupportIssue = { uid: 'ISSUE-1' };
    renderScreen('?order=O1');

    expect(mockLoadSupportIssue).toHaveBeenCalledWith('O1');
    await flush();
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/support/chat/ISSUE-1' });
  });

  // The support context is app-wide and keeps the issue an earlier chat loaded: until the screen's own load of the
  // order ended, that issue is not the order's.
  it('opens no chat of an issue the support context held before the load of the order ended', async () => {
    mockLoadSupportIssue.mockImplementationOnce(() => new Promise(() => undefined));
    mockSupportIssue = { uid: 'OLD-ISSUE' };
    renderScreen('?order=O1');
    await flush();

    expect(mockLoadSupportIssue).toHaveBeenCalledWith('O1');
    expect(mockNavigate).not.toHaveBeenCalledWith({ pathname: expect.stringMatching(/^\/support\/chat\//) });
  });

  // The support context keeps the issue it holds while it loads another one (its ticket list, for example): the chat
  // of an order opens only once the context has finished loading, and then for the issue it loaded.
  it('opens the chat of an order only after the support context finished loading its issue', async () => {
    mockIssueLoading = true;
    mockSupportIssue = { uid: 'OLD-ISSUE' };
    const { router } = renderScreen('?order=O1');

    expect(mockNavigate).not.toHaveBeenCalledWith({ pathname: expect.stringMatching(/^\/support\/chat\//) });

    // the context finished loading: the screen renders again (here through the router, as after clearParams)
    mockIssueLoading = false;
    mockSupportIssue = { uid: 'ISSUE-1' };
    await act(async () => {
      await router.navigate('/support/issue', { replace: true });
    });

    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/support/chat/ISSUE-1' });
    expect(mockNavigate).not.toHaveBeenCalledWith({ pathname: '/support/chat/OLD-ISSUE' });
  });

  it('opens no chat of an issue the support context holds when the screen was opened without an order', () => {
    mockSupportIssue = { uid: 'ISSUE-1' };
    renderScreen('');

    expect(mockNavigate).not.toHaveBeenCalledWith({ pathname: expect.stringMatching(/^\/support\/chat\//) });
  });

  it('sends a generic issue with the reason Other, the file in base64 and no transaction, then opens its chat', async () => {
    renderScreen('');
    chooseDropdownOption(/Select\.\.\./i, /^Generic issue$/i);
    fillNameAndMessage();
    const file = new File(['%PDF'], 'doc.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByTestId('file-upload'), { target: { files: [file] } });
    await submit();

    expect(mockToBase64).toHaveBeenCalledWith(file);
    // the request alone, which carries the file: the SDK reads the file no second time after the screen's last check
    expect(mockCreateSupportIssue).toHaveBeenCalledWith({
      type: SupportIssueType.GENERIC_ISSUE,
      name: 'Test User',
      reason: SupportIssueReason.OTHER,
      message: 'Please help.',
      file: 'BASE64',
      fileName: 'doc.pdf',
    });
    expect(mockCreateSupportIssue.mock.calls[0][0]).not.toHaveProperty('transaction');
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/support/chat/issue-uid-1' });
  });

  it('rejects a file of a type that is not allowed', async () => {
    renderScreen('');
    chooseDropdownOption(/Select\.\.\./i, /^Generic issue$/i);
    fillNameAndMessage();
    const file = new File(['MZ'], 'tool.exe', { type: 'application/x-msdownload' });
    fireEvent.change(screen.getByTestId('file-upload'), { target: { files: [file] } });
    await flush();

    expect(screen.getByText('file_type')).toBeInTheDocument();
    expect(getNextButton()).toBeDisabled();
  });

  it('rejects a description longer than 4000 characters', async () => {
    renderScreen('');
    chooseDropdownOption(/Select\.\.\./i, /^Generic issue$/i);
    fillNameAndMessage('a'.repeat(4001));
    await flush();

    expect(screen.getByText('message_length')).toBeInTheDocument();
    expect(getNextButton()).toBeDisabled();
  });

  it('rejects a transaction date that is not written as YYYY-MM-DD', async () => {
    renderScreen(MISSING_PATH);
    const today = new Date().toISOString().split('T')[0];
    const date = screen.getByPlaceholderText(today);
    fireEvent.change(date, { target: { value: 'yesterday' } });
    fireEvent.blur(date);
    await flush();

    expect(screen.getByText('pattern')).toBeInTheDocument();
  });

  it('sends the uid, sender IBAN and date of a transaction that still waits for its payment', async () => {
    renderScreen('');
    chooseFundsNotReceived();
    openTransactionList();
    fireEvent.click(screen.getByRole('button', { name: 'Pick waiting transaction' }));

    expect(screen.queryByTestId('transaction-list')).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('XX XXXX XXXX XXXX XXXX X'), {
      target: { value: 'DE89370400440532013000' },
    });
    const today = new Date().toISOString().split('T')[0];
    fireEvent.change(screen.getByPlaceholderText(today), { target: { value: '2024-06-15' } });
    fillNameAndMessage();
    await submit();

    expect(mockCreateSupportIssue).toHaveBeenCalled();
    const request = mockCreateSupportIssue.mock.calls[0][0];
    expect(request.reason).toBe(SupportIssueReason.FUNDS_NOT_RECEIVED);
    expect(request.transaction).toEqual({
      uid: 'T-WAIT',
      senderIban: 'DE89370400440532013000',
      date: new Date('2024-06-15'),
    });
  });

  it('sends only the uid of a transaction that does not wait for its payment', async () => {
    renderScreen('');
    chooseFundsNotReceived();
    openTransactionList();
    fireEvent.click(screen.getByRole('button', { name: 'Pick completed transaction' }));

    expect(screen.queryByText('Sender IBAN', { selector: 'label' })).not.toBeInTheDocument();
    fillNameAndMessage();
    await submit();

    expect(mockCreateSupportIssue).toHaveBeenCalled();
    expect(mockCreateSupportIssue.mock.calls[0][0].transaction).toStrictEqual({ uid: 'T-DONE' });
  });

  // The screen's URL may change while the transaction list is open (an in-app link or the browser history to the
  // same screen with another reason). A transaction-missing issue needs no transaction, so the list closes.
  it('closes the transaction list when the reason changes to transaction missing', async () => {
    const { router } = renderScreen(FUNDS_PATH);
    openTransactionList();

    await act(async () => {
      await router.navigate(`/support/issue${MISSING_PATH}`);
    });

    expect(screen.queryByTestId('transaction-list')).not.toBeInTheDocument();
    expect(screen.getByText('Receiver IBAN', { selector: 'label' })).toBeInTheDocument();
  });

  it('sends the quote as order of a transaction issue', async () => {
    renderScreen('?quote=Q1');
    chooseDropdownOption(/Select\.\.\./i, /^Other$/i);
    fillNameAndMessage();
    await submit();

    expect(mockCreateSupportIssue).toHaveBeenCalled();
    const request = mockCreateSupportIssue.mock.calls[0][0];
    expect(request.type).toBe(SupportIssueType.TRANSACTION_ISSUE);
    expect(request.transaction).toStrictEqual({ uid: undefined, orderUid: 'Q1' });
  });

  // The screen clears the link parameters from the address once it has read them (clearParams, as the real navigation
  // hook does): the ticket still belongs to the quote of the link, stays a guest ticket and sends its order.
  it.each(['quote', 'order'])(
    'keeps the order of a %s link after the screen cleared the link parameters from the address',
    async (param) => {
      const rendered: { router?: ReturnType<typeof renderScreen>['router'] } = {};
      mockClearParams.mockImplementation(() => void rendered.router?.navigate('/support/issue', { replace: true }));
      const { router } = renderScreen(`?${param}=Q1`);
      rendered.router = router;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(mockClearParams).toHaveBeenCalled();
      expect(router.state.location.search).toBe('');
      expect(mockUseUserGuard).toHaveBeenLastCalledWith('/login', false);

      chooseDropdownOption(/Select\.\.\./i, /^Other$/i);
      fillNameAndMessage();
      await submit();

      expect(mockCreateSupportIssue).toHaveBeenCalledTimes(1);
      const request = mockCreateSupportIssue.mock.calls[0][0];
      expect(request.type).toBe(SupportIssueType.TRANSACTION_ISSUE);
      expect(request.transaction).toStrictEqual({ uid: undefined, orderUid: 'Q1' });
    },
  );

  it('sends the limit, investment date, fund origin and description of a limit increase request', async () => {
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true, logout: jest.fn() });
    mockUseUserContext.mockReturnValue({
      user: { mail: 'a@b.c', kyc: { level: 50 }, capabilities: WITH_MAIL },
      isUserLoading: false,
    });
    renderScreen('');
    chooseDropdownOption(/Select\.\.\./i, /^Limit increase request$/i);
    fireEvent.click(screen.getByRole('button', { name: 'Set limit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set investmentDate' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set fundOrigin' }));
    await submit();

    expect(mockCreateSupportIssue).toHaveBeenCalled();
    expect(mockCreateSupportIssue.mock.calls[0][0].limitRequest).toStrictEqual({
      limit: 'limit-value',
      investmentDate: 'investmentDate-value',
      fundOrigin: 'fundOrigin-value',
      fundOriginText: undefined,
    });
  });

  it('shows "Unknown error" when the API rejects the issue without a message', async () => {
    mockCreateSupportIssue.mockRejectedValue({});
    renderScreen('');
    chooseDropdownOption(/Select\.\.\./i, /^Generic issue$/i);
    fillNameAndMessage();
    await submit();

    expect(mockCreateSupportIssue).toHaveBeenCalled();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
    expect(mockNavigate).not.toHaveBeenCalledWith(expect.objectContaining({ pathname: expect.any(String) }));
  });

  it.each([
    ['its message', { message: 'read failed' }, 'read failed'],
    ['"Unknown error" without a message', {}, 'Unknown error'],
  ])('shows %s when the file cannot be read, and sends nothing', async (_, failure, shown) => {
    mockToBase64.mockImplementationOnce(() => Promise.reject(failure));
    renderScreen('');
    chooseDropdownOption(/Select\.\.\./i, /^Generic issue$/i);
    fillNameAndMessage();
    fireEvent.change(screen.getByTestId('file-upload'), {
      target: { files: [new File(['x'], 'photo.png', { type: 'image/png' })] },
    });
    await submit();

    expect(mockCreateSupportIssue).not.toHaveBeenCalled();
    expect(screen.getByTestId('error-hint')).toHaveTextContent(shown);
  });

  it('shows the bank accounts with their labels as sender IBAN, also one the IBAN format cannot read', () => {
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true, logout: jest.fn() });
    mockUseUserContext.mockReturnValue({
      user: { mail: 'a@b.c', kyc: { level: 50 }, capabilities: WITH_MAIL },
      isUserLoading: false,
    });
    mockBankAccounts = [{ iban: UNFORMATTABLE_IBAN, label: 'Main account' }];
    renderScreen(MISSING_PATH);

    fireEvent.click(screen.getByRole('button', { name: /Select\.\.\./i }));

    expect(screen.getByText('Main account')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add bank account' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: NoIbanLabel })).toBeInTheDocument();
    // The account whose IBAN cannot be formatted is still offered, with an empty label.
    expect(screen.getByRole('button', { name: '' })).toBeInTheDocument();
  });
});

const NoIbanLabel = 'No IBAN, only account number';
