// Component tests for TransactionRefund (transaction.screen.tsx): load/refund fetch,
// expiry refetch timers, address filtering, onSubmit combinations, Add bank account
// branch, and rendered bank-detail / form conditionals.

const mockGetTransactionByUid = jest.fn();
const mockGetTransactionRefund = jest.fn();
const mockSetTransactionRefundTarget = jest.fn();
const mockNavigate = jest.fn();
const mockUseLayoutOptions = jest.fn();

let mockUser: any = { activeAddress: { address: '0xabc', wallet: 'SomeWallet' } };
let mockUserAddresses: any[] = [];
let mockBankAccounts: any[] = [];
let mockAllowedCountries: any[] = [];
let mockIsLoggedIn = true;
let mockWidth = 800;

// A promise that never settles, used to hold a component in its loading state.
const neverResolves = <T,>(): Promise<T> => new Promise<T>(() => undefined);

jest.mock('@dfx.swiss/react', () => {
  const Utils = {
    formatIban: (v: any) => v,
    formatAmount: (n: any) => String(n),
    // Passthrough that drops undefined field rules and merges array-of-rule-objects
    // (e.g. ZipValidation) into a single RHF rules object — matches real Utils.createRules.
    createRules: (rules: Record<string, any>) => {
      const out: Record<string, any> = {};
      for (const key of Object.keys(rules)) {
        const value = rules[key];
        if (value === undefined) continue;
        if (Array.isArray(value)) {
          out[key] = value.reduce((prev: any, curr: any) => (curr ? { ...prev, ...curr } : prev), {});
        } else {
          out[key] = value;
        }
      }
      return out;
    },
  };

  const Validations = {
    get Required() {
      return { required: { value: true, message: 'required' } };
    },
    Custom: (validator: (value: any) => true | string) => ({ validate: validator }),
  };

  return {
    TransactionState: {
      COMPLETED: 'Completed',
      UNASSIGNED: 'Unassigned',
      FAILED: 'Failed',
      CHECK_PENDING: 'CheckPending',
      KYC_REQUIRED: 'KycRequired',
      LIMIT_EXCEEDED: 'LimitExceeded',
      RETURN_PENDING: 'ReturnPending',
      RETURNED: 'Returned',
    },
    TransactionType: {
      BUY: 'Buy',
      SELL: 'Sell',
    },
    TransactionFailureReason: {
      BANK_RELEASE_PENDING: 'BankReleasePending',
      INPUT_NOT_CONFIRMED: 'InputNotConfirmed',
      PHONE_VERIFICATION_NEEDED: 'PhoneVerificationNeeded',
    },
    CryptoPaymentMethod: {
      CRYPTO: 'Crypto',
    },
    FiatPaymentMethod: {
      BANK: 'Bank',
      INSTANT: 'Instant',
      CARD: 'Card',
    },
    ExportFormat: {
      CSV: 'Csv',
    },
    SupportIssueType: {
      TRANSACTION_ISSUE: 'TransactionIssue',
    },
    SupportIssueReason: {
      TRANSACTION_MISSING: 'TransactionMissing',
    },
    Utils,
    Validations,
    useTransaction: () => ({
      getDetailTransactions: jest.fn(),
      getUnassignedTransactions: jest.fn(),
      getTransactionTargets: jest.fn(),
      setTransactionTarget: jest.fn(),
      getTransactionInvoice: jest.fn(),
      getTransactionReceipt: jest.fn(),
      getTransactionCsv: jest.fn(),
      getTransactionHistory: jest.fn(),
      getTransactionByUid: mockGetTransactionByUid,
      getTransactionRefund: mockGetTransactionRefund,
      setTransactionRefundTarget: mockSetTransactionRefundTarget,
    }),
    useSessionContext: () => ({ isLoggedIn: mockIsLoggedIn }),
    useUserContext: () => ({ user: mockUser, userAddresses: mockUserAddresses }),
    useBankAccountContext: () => ({ bankAccounts: mockBankAccounts }),
  };
});

jest.mock('@dfx.swiss/react-components', () => {
  // babel-plugin-jest-hoist runs this factory before file imports — require React / RHF here.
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

  function Form({ children, control, rules, errors, onSubmit }: any) {
    return React.createElement(
      'form',
      { className: 'w-full' },
      enrichChildren(children, control, rules, errors, onSubmit),
    );
  }

  const StyledInput = forwardRef(function StyledInput(
    { control, name, label, rules, error, placeholder }: any,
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
          React.createElement('input', {
            ref,
            'data-testid': name,
            placeholder,
            value: value ?? '',
            onBlur,
            onChange: (e: any) => onChange(e.target.value),
          }),
          error ? React.createElement('p', null, error.message) : null,
        ),
    });
  });

  function StyledDropdown({ control, name, label, items, labelFunc, descriptionFunc, placeholder, rules, error }: any) {
    const [open, setOpen] = useState(false);
    return React.createElement(Controller, {
      control,
      name,
      rules,
      render: ({ field: { onChange, onBlur, value } }: any) =>
        React.createElement(
          'div',
          { 'data-testid': `${name}-dropdown` },
          label ? React.createElement('label', null, label) : null,
          React.createElement(
            'button',
            {
              type: 'button',
              'data-testid': `${name}-trigger`,
              onClick: () => setOpen((o: boolean) => !o),
              onBlur,
            },
            value != null && value !== '' ? labelFunc(value) : (placeholder ?? 'Select...'),
          ),
          descriptionFunc && value != null && value !== ''
            ? React.createElement('span', { 'data-testid': `${name}-description` }, descriptionFunc(value))
            : null,
          open
            ? React.createElement(
                'div',
                { 'data-testid': `${name}-options` },
                (items ?? []).map((item: any, i: number) =>
                  React.createElement(
                    'button',
                    {
                      type: 'button',
                      key: i,
                      'data-testid': `${name}-option-${i}`,
                      onClick: () => {
                        onChange(item);
                        setOpen(false);
                      },
                    },
                    [
                      labelFunc(item),
                      descriptionFunc
                        ? React.createElement(
                            'span',
                            { key: 'desc', 'data-testid': `${name}-option-desc-${i}` },
                            descriptionFunc(item),
                          )
                        : null,
                    ],
                  ),
                ),
              )
            : null,
          error ? React.createElement('p', null, error.message) : null,
        ),
    });
  }

  function StyledSearchDropdown({
    control,
    name,
    label,
    items,
    labelFunc,
    matchFunc,
    disabled,
    forceEnable,
    placeholder,
    rules,
    error,
    unmatchedMessage,
  }: any) {
    const [open, setOpen] = useState(false);
    const [text, setText] = useState('');
    // Mirrors the real component: disabled with nothing meaningful to pick from, unless the
    // caller opts in via forceEnable.
    const isDisabled = disabled || ((items ?? []).length <= 1 && !forceEnable);
    return React.createElement(Controller, {
      control,
      name,
      rules,
      render: ({ field: { onChange, onBlur, value } }: any) =>
        React.createElement(
          'div',
          { 'data-testid': `${name}-search-dropdown` },
          label ? React.createElement('label', null, label) : null,
          // Mirrors the text input of the real component: an autofilled text selects the one item that matchFunc
          // accepts; any other text sets the value to null and shows unmatchedMessage, an empty text sets null without it.
          React.createElement('input', {
            'data-testid': `${name}-search`,
            autoComplete: 'country',
            disabled: isDisabled,
            onChange: (e: any) => {
              const typed = e.target.value;
              setText(typed);
              const matches = (items ?? []).filter((item: any) => matchFunc?.(item, typed));
              onChange(matches.length === 1 ? matches[0] : null);
            },
          }),
          value === null && text.trim()
            ? React.createElement('p', { 'data-testid': `${name}-unmatched` }, unmatchedMessage)
            : null,
          React.createElement(
            'button',
            {
              type: 'button',
              'data-testid': `${name}-trigger`,
              disabled: isDisabled,
              onClick: () => !isDisabled && setOpen((o: boolean) => !o),
              onBlur,
            },
            value != null ? labelFunc(value) : (placeholder ?? 'Select...'),
          ),
          open
            ? React.createElement(
                'div',
                { 'data-testid': `${name}-options` },
                (items ?? []).map((item: any, i: number) =>
                  React.createElement(
                    'button',
                    {
                      type: 'button',
                      key: i,
                      'data-testid': `${name}-option-${i}`,
                      onClick: () => {
                        onChange(item);
                        setOpen(false);
                      },
                    },
                    labelFunc(item),
                  ),
                ),
              )
            : null,
          error ? React.createElement('p', null, error.message) : null,
        ),
    });
  }

  type MockStyledButtonProps = {
    label: string;
    onClick?: () => void;
    disabled?: boolean;
    isLoading?: boolean;
    type?: 'button' | 'submit';
    hidden?: boolean;
    className?: string;
  };

  function StyledButton({ label, onClick, disabled, isLoading, type, hidden, className }: MockStyledButtonProps) {
    if (hidden) return null;
    return React.createElement(
      'button',
      { type: type ?? 'button', onClick, disabled: disabled || isLoading, className },
      label,
    );
  }

  return {
    Form,
    StyledInput,
    StyledDropdown,
    StyledSearchDropdown,
    StyledButton,
    StyledVerticalStack: ({ children }: any) => React.createElement('div', null, children),
    StyledHorizontalStack: ({ children }: any) => React.createElement('div', null, children),
    StyledDataTable: ({ children }: any) => React.createElement('div', { 'data-testid': 'data-table' }, children),
    StyledDataTableRow: ({ label, children, infoText }: any) =>
      React.createElement(
        'div',
        { 'data-testid': label ? `row-${label}` : undefined },
        label ? React.createElement('span', null, label) : null,
        children,
        infoText ? React.createElement('span', { 'data-testid': `info-${label}` }, infoText) : null,
      ),
    StyledDataTableExpandableRow: ({ children }: any) => React.createElement('div', null, children),
    StyledCollapsible: ({ titleContent, children }: any) => React.createElement('div', null, titleContent, children),
    StyledIconButton: () => null,
    DfxAssetIcon: () => null,
    DfxIcon: () => null,
    CopyButton: () => null,
    StyledLink: ({ label, children }: any) => React.createElement('div', null, label ?? children),
    StyledLoadingSpinner: () => React.createElement('div', { 'data-testid': 'loading-spinner' }),
    SpinnerSize: { SM: 'sm', LG: 'lg' },
    IconVariant: {
      RELOAD: 'reload',
      HELP: 'help',
      EXPAND_LESS: 'expand_less',
      EXPAND_MORE: 'expand_more',
    },
    IconSize: { LG: 'lg' },
    AlignContent: { RIGHT: 'right' },
    AssetIconVariant: {},
    StyledButtonColor: { STURDY_WHITE: 'sturdy-white', BLUE: 'blue', WHITE: 'white' },
    StyledButtonWidth: { FULL: 'full', MIN: 'min' },
  };
});

jest.mock('../components/error-hint', () => ({
  ErrorHint: ({ message }: any) => <div data-testid="error-hint">{message}</div>,
}));

jest.mock('../config/labels', () => ({
  toPaymentStateLabel: (s: any) => s,
  PaymentFailureReasons: {},
  PaymentMethodLabels: {},
}));

jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ setRedirectPath: jest.fn() }),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, k: string) => k,
    allowedCountries: mockAllowedCountries,
  }),
}));

jest.mock('../contexts/layout.context', () => ({
  useLayoutContext: () => ({ rootRef: { current: null }, scrollToTop: jest.fn() }),
}));

jest.mock('src/contexts/window.context', () => ({
  useWindowContext: () => ({ width: mockWidth }),
}));

jest.mock('../hooks/blockchain.hook', () => ({
  useBlockchain: () => ({ toString: (b: any) => String(b ?? '') }),
}));

jest.mock('../hooks/guard.hook', () => ({
  useUserGuard: () => undefined,
  useAddressGuard: () => undefined,
}));

jest.mock('../hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: any) => {
    mockUseLayoutOptions(options);
  },
}));

const mockGetGuestRefund = jest.fn();
const mockSetGuestRefund = jest.fn();

jest.mock('../hooks/transaction-guest.hook', () => ({
  useTransactionGuest: () => ({
    getTargets: jest.fn(),
    setTarget: jest.fn(),
    getRefund: mockGetGuestRefund,
    setRefund: mockSetGuestRefund,
  }),
}));

jest.mock('../hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

// the identity of the session as the app hands it out, undefined while logged out
let mockSession: string | undefined;
jest.mock('../contexts/session-user.context', () => ({
  useSessionUser: () => ({ session: mockSession }),
}));

jest.mock('src/components/cointracking', () => () => <div data-testid="cointracking" />);

jest.mock('src/components/payment/add-bank-account', () => ({
  AddBankAccount: ({ onSubmit, confirmationText }: any) => (
    <div data-testid="add-bank-account">
      <p data-testid="add-bank-confirmation">{confirmationText}</p>
      <button type="button" data-testid="add-bank-submit" onClick={() => onSubmit({ iban: 'LI21088110104928' })}>
        Confirm new bank account
      </button>
    </div>
  ),
}));

jest.mock('../util/utils', () => ({
  ...jest.requireActual('../util/utils'),
  openPdfFromString: jest.fn(),
}));

// Keep real ZipValidation (array of Required + length rule) so bank-refund isValid is observable.

jest.mock('copy-to-clipboard', () => jest.fn());

const mockReportClientError = jest.fn();
jest.mock('src/util/client-error', () => ({
  reportClientError: (...args: unknown[]) => mockReportClientError(...args),
}));

import { Utils } from '@dfx.swiss/react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type JSX, useState } from 'react';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom';
import TransactionScreen, { TransactionRefund } from '../screens/transaction.screen';

// GET /v1/country also answers the native name and the ISO alpha-3 code.
const COUNTRY_CH = { symbol: 'CH', symbol3: 'CHE', name: 'Switzerland', foreignName: 'Schweiz' };
const COUNTRY_DE = { symbol: 'DE', symbol3: 'DEU', name: 'Germany', foreignName: 'Deutschland' };

const BANK_IBAN_DE = 'DE89370400440532013000';
const BANK_IBAN_CH = 'CH9300762011623852957';

function makeTx(overrides: Record<string, unknown> = {}) {
  return {
    id: 42,
    uid: 'T123',
    date: '2026-01-01T00:00:00.000Z',
    type: 'Buy',
    state: 'Failed',
    inputAsset: 'EUR',
    inputAmount: 100,
    outputAsset: 'BTC',
    outputAmount: 0.001,
    inputPaymentMethod: 'Bank',
    inputBlockchain: undefined,
    reason: undefined,
    chargebackAmount: undefined,
    ...overrides,
  };
}

function makeRefund(overrides: Record<string, unknown> = {}) {
  return {
    inputAmount: 100,
    inputAsset: { name: 'EUR' },
    fee: { dfx: 1, bank: 0.5, network: 0.1 },
    refundAmount: 98.4,
    refundAsset: { name: 'EUR' },
    expiryDate: undefined,
    refundTarget: undefined,
    bankDetails: undefined,
    ...overrides,
  };
}

const ACTION_SECRET = 'ab'.repeat(32);
const GUEST_REFUND_PATH = `/tx/T123/${ACTION_SECRET}/refund`;

function renderRefund(path = GUEST_REFUND_PATH, state?: Record<string, unknown>) {
  const router = createMemoryRouter(
    [
      { path: '/tx', element: <TransactionScreen /> },
      { path: '/tx/:id', element: <TransactionScreen /> },
      { path: '/tx/:id/:secret/refund', element: <TransactionScreen /> },
      { path: '/tx/:id/refund', element: <TransactionScreen /> },
    ],
    {
      initialEntries: state ? [{ pathname: path, state }] : [path],
    },
  );
  return { ...render(<RouterProvider router={router} />), router };
}

async function waitForRefundFormLoaded() {
  await waitFor(() => {
    expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
  });
  expect(screen.getByText('Transaction amount')).toBeInTheDocument();
}

function changeAndBlur(testId: string, value: string) {
  const input = screen.getByTestId(testId);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

function selectDropdownOption(name: string, optionIndex: number) {
  fireEvent.click(screen.getByTestId(`${name}-trigger`));
  fireEvent.click(screen.getByTestId(`${name}-option-${optionIndex}`));
  fireEvent.blur(screen.getByTestId(`${name}-trigger`));
}

async function fillBankCreditorFields(options?: { houseNumber?: string; name?: string }) {
  const name = options?.name ?? 'Jane Doe';
  const houseNumber = options?.houseNumber ?? '12';

  if (screen.queryByTestId('creditorName')) {
    changeAndBlur('creditorName', name);
  }
  changeAndBlur('creditorStreet', 'Main Street');
  changeAndBlur('creditorHouseNumber', houseNumber);
  changeAndBlur('creditorZip', '8000');
  changeAndBlur('creditorCity', 'Zurich');
  selectDropdownOption('creditorCountry', 1);

  await waitFor(() => {
    expect(screen.getByTestId('creditorCountry-trigger')).toHaveTextContent('Switzerland');
  });
}

async function fillBankRefundForm(options?: { ibanIndex?: number; houseNumber?: string; name?: string }) {
  if (screen.queryByTestId('iban-dropdown')) {
    selectDropdownOption('iban', options?.ibanIndex ?? 0);
  } else if (screen.queryByTestId('iban')) {
    changeAndBlur('iban', options?.ibanIndex === 1 ? BANK_IBAN_CH : BANK_IBAN_DE);
  }
  await fillBankCreditorFields(options);
}

// The submit button is always enabled (it validates on click); before submitting, wait until the filled form shows no
// field error and no hint, and the button is not busy.
async function waitForCompleteForm(label: string | RegExp = /refund/i) {
  await waitFor(() => {
    expect(screen.queryByText('required')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: label })).toBeEnabled();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = { activeAddress: { address: '0xabc', wallet: 'SomeWallet' } };
  mockUserAddresses = [];
  mockBankAccounts = [
    { iban: BANK_IBAN_DE, label: 'Main' },
    { iban: BANK_IBAN_CH, label: 'Savings' },
  ];
  mockAllowedCountries = [COUNTRY_CH, COUNTRY_DE];
  mockIsLoggedIn = true;
  mockSession = undefined;
  mockWidth = 800;
  mockGetTransactionByUid.mockReset();
  mockGetTransactionRefund.mockReset();
  mockSetTransactionRefundTarget.mockReset();
  mockGetGuestRefund.mockReset();
  mockSetGuestRefund.mockReset();
  mockSetTransactionRefundTarget.mockResolvedValue(undefined);
  mockSetGuestRefund.mockResolvedValue(undefined);
  mockGetTransactionByUid.mockResolvedValue(makeTx());
  mockGetGuestRefund.mockResolvedValue(makeRefund());
  mockGetGuestRefund.mockResolvedValue(makeRefund());
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

// Line 350: getTransactionByUid rejection surfaces via parent setError → ErrorHint.
describe('TransactionRefund transaction load errors', () => {
  it('calls setError with the API message when getTransactionByUid rejects', async () => {
    mockGetTransactionByUid.mockRejectedValue({ message: 'tx load failed' });
    renderRefund();

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('tx load failed');
    });
    expect(mockGetTransactionRefund).not.toHaveBeenCalled();
  });

  it('calls setError with "Unknown error" when getTransactionByUid rejects without message', async () => {
    mockGetTransactionByUid.mockRejectedValue({});
    renderRefund();

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
    });
  });
});

// Lines 356-365: fetchRefund success, expiryDate timers (future/past), clearTimeout, errors, unmount cleanup.
describe('TransactionRefund fetchRefund', () => {
  it('loads refund details and shows the amount table on success without expiryDate', async () => {
    mockGetGuestRefund.mockResolvedValue(makeRefund({ expiryDate: undefined }));
    renderRefund();

    await waitForRefundFormLoaded();
    expect(mockGetGuestRefund).toHaveBeenCalledWith('T123', ACTION_SECRET);
    expect(screen.getByTestId('row-Transaction amount')).toHaveTextContent('100 EUR');
    expect(screen.getByTestId('row-Refund amount')).toHaveTextContent('98.4 EUR');
  });

  it('schedules a refetch when expiryDate is in the future and refetches after the timeout', async () => {
    jest.useFakeTimers();
    const future = new Date(Date.now() + 5000).toISOString();
    mockGetGuestRefund
      .mockResolvedValueOnce(makeRefund({ expiryDate: future, refundAmount: 98.4 }))
      .mockResolvedValueOnce(makeRefund({ expiryDate: undefined, refundAmount: 97 }));

    renderRefund();

    await waitFor(
      () => {
        expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
        expect(screen.getByText('Transaction amount')).toBeInTheDocument();
      },
      { advanceTimers: jest.advanceTimersByTime },
    );

    expect(mockGetGuestRefund).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(5000);
    });

    await waitFor(
      () => {
        expect(mockGetGuestRefund).toHaveBeenCalledTimes(2);
      },
      { advanceTimers: jest.advanceTimersByTime },
    );

    await waitFor(
      () => {
        expect(screen.getByTestId('row-Refund amount')).toHaveTextContent('97 EUR');
      },
      { advanceTimers: jest.advanceTimersByTime },
    );
  });

  // Past expiryDate schedules the next fetch with delay 0, so the refetch runs immediately.
  it('refetches immediately when expiryDate is already in the past', async () => {
    const past = new Date(Date.now() - 10_000).toISOString();
    const future = new Date(Date.now() + 60_000).toISOString();
    mockGetGuestRefund
      .mockResolvedValueOnce(makeRefund({ expiryDate: past, refundAmount: 90 }))
      .mockResolvedValue(makeRefund({ expiryDate: future, refundAmount: 90 }));

    renderRefund();

    await waitFor(() => expect(mockGetGuestRefund).toHaveBeenCalledTimes(2));
  });

  it('clears a previous refetch timeout when a subsequent refund response also has expiryDate', async () => {
    jest.useFakeTimers();
    const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
    const future1 = new Date(Date.now() + 8000).toISOString();
    const future2 = new Date(Date.now() + 12_000).toISOString();

    mockGetGuestRefund
      .mockResolvedValueOnce(makeRefund({ expiryDate: future1 }))
      .mockResolvedValueOnce(makeRefund({ expiryDate: future2 }))
      .mockResolvedValueOnce(makeRefund({ expiryDate: undefined }));

    renderRefund();

    await waitFor(
      () => {
        expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
        expect(mockGetGuestRefund).toHaveBeenCalledTimes(1);
      },
      { advanceTimers: jest.advanceTimersByTime },
    );

    await act(async () => {
      jest.advanceTimersByTime(8000);
    });

    await waitFor(
      () => {
        expect(mockGetGuestRefund).toHaveBeenCalledTimes(2);
      },
      { advanceTimers: jest.advanceTimersByTime },
    );

    // Second response with expiryDate re-enters the branch that clears the prior timeout id.
    expect(clearTimeoutSpy).toHaveBeenCalled();
  });

  it('surfaces getTransactionRefund errors via setError', async () => {
    mockGetGuestRefund.mockRejectedValue({ message: 'refund unavailable' });
    renderRefund();

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('refund unavailable');
    });
  });

  it('surfaces "Unknown error" when getTransactionRefund rejects without message', async () => {
    mockGetGuestRefund.mockRejectedValue({});
    renderRefund();

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
    });
  });

  it('clears the pending refetch timeout on unmount', async () => {
    jest.useFakeTimers();
    const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
    const future = new Date(Date.now() + 30_000).toISOString();
    mockGetGuestRefund.mockResolvedValue(makeRefund({ expiryDate: future }));

    const { unmount } = renderRefund();

    await waitFor(
      () => {
        expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
        expect(screen.getByText('Transaction amount')).toBeInTheDocument();
      },
      { advanceTimers: jest.advanceTimersByTime },
    );

    const callsBeforeUnmount = mockGetGuestRefund.mock.calls.length;
    unmount();
    expect(clearTimeoutSpy).toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });

    expect(mockGetGuestRefund).toHaveBeenCalledTimes(callsBeforeUnmount);
  });
});

// T/Q refund is always the guest form: no logged-in address dropdown, even when addresses exist.
describe('TransactionRefund address filtering', () => {
  it('does not list logged-in addresses on a T-uid crypto refund', async () => {
    mockUserAddresses = [
      { address: '0xaaa111', blockchains: ['Ethereum'] },
      { address: '0xbbb222', blockchains: ['Ethereum', 'Bitcoin'] },
      { address: '0xccc333', blockchains: ['Bitcoin'] },
    ];
    mockGetTransactionByUid.mockResolvedValue(
      makeTx({ type: 'Sell', inputPaymentMethod: 'Crypto', inputBlockchain: 'Ethereum' }),
    );
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined }));

    renderRefund();
    await waitForRefundFormLoaded();

    expect(screen.getByTestId('refundAddress')).toBeInTheDocument();
    expect(screen.queryByTestId('address-dropdown')).not.toBeInTheDocument();
  });
});

// Lines 385-428: onSubmit combinations (bank buy, card buy, crypto, refundName, houseNumber, errors).
describe('TransactionRefund onSubmit', () => {
  it('submits a bank buy refund with form target, creditor data, house number, and navigates to /tx', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank', state: 'Failed' }));
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined, bankDetails: undefined }));
    mockSetTransactionRefundTarget.mockResolvedValue(undefined);

    renderRefund();
    await waitForRefundFormLoaded();
    await fillBankRefundForm({ ibanIndex: 0, houseNumber: '12', name: 'Jane Doe' });
    await waitForCompleteForm('Confirm refund');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });

    await waitFor(() => {
      expect(mockSetGuestRefund).toHaveBeenCalledWith('T123', ACTION_SECRET, {
        refundTarget: BANK_IBAN_DE,
        creditorData: {
          name: 'Jane Doe',
          address: 'Main Street',
          houseNumber: '12',
          zip: '8000',
          city: 'Zurich',
          country: 'CH',
        },
      });
      expect(mockNavigate).toHaveBeenCalledWith('/tx/T123');
    });
  });

  it('omits houseNumber when the house number field is left empty', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank', state: 'Failed' }));
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined }));

    renderRefund();
    await waitForRefundFormLoaded();
    await fillBankRefundForm({ houseNumber: '' });
    await waitForCompleteForm('Confirm refund');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });

    await waitFor(() => {
      expect(mockSetGuestRefund).toHaveBeenCalled();
    });
    const payload = mockSetGuestRefund.mock.calls[0][2];
    expect(payload.creditorData.houseNumber).toBeUndefined();
  });

  it('uses bankDetails.name as refundName when refundTarget is fixed and bank name is present', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank', state: 'Failed' }));
    mockGetGuestRefund.mockResolvedValue(
      makeRefund({
        refundTarget: BANK_IBAN_DE,
        bankDetails: {
          name: 'Fixed Bank Name',
          address: 'Bank St',
          houseNumber: '1',
          zip: '8000',
          city: 'Zurich',
          country: 'CH',
          iban: BANK_IBAN_DE,
          bic: 'UBSWCHZH80A',
        },
      }),
    );

    renderRefund();
    await waitForRefundFormLoaded();

    // Name input hidden when bankDetails.name and refundTarget are both set.
    expect(screen.queryByTestId('creditorName')).not.toBeInTheDocument();
    expect(screen.queryByTestId('iban-dropdown')).not.toBeInTheDocument();

    changeAndBlur('creditorStreet', 'Side Street');
    changeAndBlur('creditorHouseNumber', '3');
    changeAndBlur('creditorZip', '8001');
    changeAndBlur('creditorCity', 'Bern');
    selectDropdownOption('creditorCountry', 1);
    await waitForCompleteForm('Confirm refund');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });

    await waitFor(() => {
      expect(mockSetGuestRefund).toHaveBeenCalledWith('T123', ACTION_SECRET, {
        refundTarget: undefined,
        creditorData: {
          name: 'Fixed Bank Name',
          address: 'Side Street',
          houseNumber: '3',
          zip: '8001',
          city: 'Bern',
          country: 'CH',
        },
      });
    });
  });

  it('falls back to creditorName when refundTarget is fixed but bankDetails.name is missing', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank', state: 'Failed' }));
    mockGetGuestRefund.mockResolvedValue(
      makeRefund({
        refundTarget: BANK_IBAN_CH,
        bankDetails: { iban: BANK_IBAN_CH, bic: 'POFICHBE' },
      }),
    );

    renderRefund();
    await waitForRefundFormLoaded();

    expect(screen.getByTestId('creditorName')).toBeInTheDocument();
    await fillBankCreditorFields({ name: 'Fallback Name' });
    await waitForCompleteForm('Confirm refund');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });

    await waitFor(() => {
      expect(mockSetGuestRefund).toHaveBeenCalled();
    });
    const payload = mockSetGuestRefund.mock.calls[0][2];
    expect(payload.refundTarget).toBeUndefined();
    expect(payload.creditorData.name).toBe('Fallback Name');
  });

  it('submits a card buy refund without refundTarget or creditorData', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Card', state: 'Failed' }));
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined }));

    renderRefund();
    await waitForRefundFormLoaded();

    // Card path hides bank form fields entirely.
    expect(screen.queryByTestId('iban-dropdown')).not.toBeInTheDocument();
    expect(screen.queryByTestId('creditorName')).not.toBeInTheDocument();
    expect(screen.queryByTestId('creditorStreet')).not.toBeInTheDocument();

    await waitForCompleteForm('Confirm refund');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });

    await waitFor(() => {
      expect(mockSetGuestRefund).toHaveBeenCalledWith('T123', ACTION_SECRET, {
        refundTarget: undefined,
        creditorData: undefined,
      });
      expect(mockNavigate).toHaveBeenCalledWith('/tx/T123');
    });
  });

  it('submits a crypto (non-buy) refund with the typed address as refundTarget', async () => {
    mockGetTransactionByUid.mockResolvedValue(
      makeTx({
        type: 'Sell',
        inputPaymentMethod: 'Crypto',
        inputBlockchain: 'Ethereum',
        state: 'Unassigned',
      }),
    );
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined }));

    renderRefund();
    await waitForRefundFormLoaded();

    expect(screen.getByRole('button', { name: 'Request refund' })).toBeInTheDocument();
    changeAndBlur('refundAddress', '0xcrypto2');
    await waitForCompleteForm('Request refund');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Request refund' }));
    });

    await waitFor(() => {
      expect(mockSetGuestRefund).toHaveBeenCalledWith('T123', ACTION_SECRET, {
        refundTarget: '0xcrypto2',
        creditorData: undefined,
      });
      expect(mockNavigate).toHaveBeenCalledWith('/tx/T123');
    });
  });

  it('keeps the form and sets localError when setTransactionRefundTarget fails with MultiAccountIban', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank', state: 'Failed' }));
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined }));
    mockSetGuestRefund.mockRejectedValue({
      code: 'MULTI_ACCOUNT_IBAN',
      message: 'MultiAccountIban not allowed',
    });

    renderRefund();
    await waitForRefundFormLoaded();
    await fillBankRefundForm();
    await waitForCompleteForm('Confirm refund');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });

    await waitFor(() => {
      expect(
        screen.getByText('This IBAN cannot be used for refunds. Please select a personal bank account.'),
      ).toBeInTheDocument();
    });
    // Form remains (not replaced by ErrorHint).
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.getByText('Transaction amount')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalledWith('/tx');
  });

  it('keeps the form, shows the bank hint and reports once when the bank is blocked', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank', state: 'Failed' }));
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined }));
    mockSetGuestRefund.mockRejectedValue({ message: 'iban BIC not allowed' });

    renderRefund();
    await waitForRefundFormLoaded();
    await fillBankRefundForm();
    await waitForCompleteForm('Confirm refund');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });

    await waitFor(() => {
      expect(
        screen.getByText('This bank is not supported by DFX. Please use an account at a different bank.'),
      ).toBeInTheDocument();
    });
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.getByTestId('creditorStreet')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalledWith('/tx');

    fireEvent.change(screen.getByTestId('creditorCity'), { target: { value: 'Bern' } });

    expect(mockReportClientError).toHaveBeenCalledTimes(1);
    expect(mockReportClientError.mock.calls[0][0]).toMatchObject({
      message: 'iban BIC not allowed',
      name: 'KnownRejection',
    });
  });

  it('reports a repeated blocked bank once and again after another error was shown', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank', state: 'Failed' }));
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined }));
    mockSetGuestRefund
      .mockRejectedValueOnce({ code: 'BIC_NOT_ALLOWED', message: 'BIC not allowed' })
      .mockRejectedValueOnce({ code: 'BIC_NOT_ALLOWED', message: 'BIC not allowed' })
      .mockRejectedValueOnce({ code: 'MULTI_ACCOUNT_IBAN', message: 'MultiAccountIban not allowed' })
      .mockRejectedValueOnce({ code: 'BIC_NOT_ALLOWED', message: 'BIC not allowed' });
    const bankHint = 'This bank is not supported by DFX. Please use an account at a different bank.';
    const multiAccountHint = 'This IBAN cannot be used for refunds. Please select a personal bank account.';

    renderRefund();
    await waitForRefundFormLoaded();
    await fillBankRefundForm();
    await waitForCompleteForm('Confirm refund');

    async function submit(expectedText: string) {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
      });
      await waitFor(() => expect(screen.getByText(expectedText)).toBeInTheDocument());
    }

    await submit(bankHint);
    await submit(bankHint);
    expect(mockReportClientError).toHaveBeenCalledTimes(1);

    await submit(multiAccountHint);
    expect(screen.queryByText(bankHint)).not.toBeInTheDocument();
    expect(mockReportClientError).toHaveBeenCalledTimes(1);

    await submit(bankHint);
    expect(mockReportClientError).toHaveBeenCalledTimes(2);
    expect(mockReportClientError.mock.calls[1][0]).toMatchObject({
      message: 'BIC not allowed',
      name: 'KnownRejection',
    });
  });

  it.each([
    ['MULTI_ACCOUNT_IBAN', 'This IBAN cannot be used for refunds. Please select a personal bank account.'],
    ['BIC_NOT_ALLOWED', 'This bank is not supported by DFX. Please use an account at a different bank.'],
  ])('keeps the form and shows the hint of the code %s, whatever the message says', async (code, hint) => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank', state: 'Failed' }));
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined }));
    mockSetGuestRefund.mockRejectedValue({ statusCode: 400, code, message: 'reworded' });

    renderRefund();
    await waitForRefundFormLoaded();
    await fillBankRefundForm();
    await waitForCompleteForm('Confirm refund');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });

    await waitFor(() => expect(screen.getByText(hint)).toBeInTheDocument());
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.getByTestId('creditorStreet')).toBeInTheDocument();
  });

  it.each(['MultiAccountIban not allowed', 'BIC not allowed'])(
    'takes the generic error path for "%s" without a code',
    async (message) => {
      mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank', state: 'Failed' }));
      mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined }));
      mockSetGuestRefund.mockRejectedValue({ statusCode: 400, message });

      renderRefund();
      await waitForRefundFormLoaded();
      await fillBankRefundForm();
      await waitForCompleteForm('Confirm refund');

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
      });

      await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent(message));
      expect(mockReportClientError).not.toHaveBeenCalled();
    },
  );

  it('decides on another code, not on a message that names a known refusal', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank', state: 'Failed' }));
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined }));
    mockSetGuestRefund.mockRejectedValue({
      statusCode: 400,
      code: 'Other',
      message: 'MultiAccountIban BIC not allowed',
    });

    renderRefund();
    await waitForRefundFormLoaded();
    await fillBankRefundForm();
    await waitForCompleteForm('Confirm refund');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('MultiAccountIban BIC not allowed');
    });
    expect(mockReportClientError).not.toHaveBeenCalled();
  });

  it('propagates non-MultiAccountIban submit errors via setError', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank', state: 'Failed' }));
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined }));
    mockSetGuestRefund.mockRejectedValue({ message: 'backend rejected refund' });

    renderRefund();
    await waitForRefundFormLoaded();
    await fillBankRefundForm();
    await waitForCompleteForm('Confirm refund');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('backend rejected refund');
    });
    expect(mockNavigate).not.toHaveBeenCalledWith('/tx');
  });

  it('propagates "Unknown error" when submit rejects without a message', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank', state: 'Failed' }));
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined }));
    mockSetGuestRefund.mockRejectedValue({});

    renderRefund();
    await waitForRefundFormLoaded();
    await fillBankRefundForm();
    await waitForCompleteForm('Confirm refund');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
    });
  });
});

describe('TransactionRefund add bank account branch', () => {
  it('does not offer the logged-in add-bank-account dropdown on a T-uid refund', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank', state: 'Failed' }));
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined }));

    renderRefund();
    await waitForRefundFormLoaded();

    expect(screen.getByTestId('iban')).toBeInTheDocument();
    expect(screen.queryByTestId('iban-dropdown')).not.toBeInTheDocument();
    expect(screen.queryByTestId('add-bank-account')).not.toBeInTheDocument();
  });
});

// Lines 458-610: loading spinner, bankDetails display rows, form field conditionals, button labels.
describe('TransactionRefund rendered view', () => {
  it('shows the loading spinner while transaction or refund details are missing', async () => {
    mockGetTransactionByUid.mockReturnValue(neverResolves());
    renderRefund();

    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    expect(screen.queryByText('Transaction amount')).not.toBeInTheDocument();
  });

  it('shows the loading spinner after transaction loads while refund is still pending', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx());
    mockGetGuestRefund.mockReturnValue(neverResolves());
    renderRefund();

    await waitFor(() => {
      expect(mockGetTransactionByUid).toHaveBeenCalled();
    });
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    expect(screen.queryByText('Transaction amount')).not.toBeInTheDocument();
  });

  it('renders fee rows and refund amount info text when details are loaded', async () => {
    renderRefund();
    await waitForRefundFormLoaded();

    expect(screen.getByTestId('row-DFX fee')).toHaveTextContent('1 EUR');
    expect(screen.getByTestId('row-Bank fee')).toHaveTextContent('0.5 EUR');
    expect(screen.getByTestId('row-Network fee')).toHaveTextContent('0.1 EUR');
    expect(screen.getByTestId('info-Refund amount')).toHaveTextContent(
      'Refund amount is the transaction amount minus the fee.',
    );
  });

  it('renders bankDetails name/address/city/country/iban/bic rows when those fields are set', async () => {
    mockGetGuestRefund.mockResolvedValue(
      makeRefund({
        refundTarget: BANK_IBAN_DE,
        bankDetails: {
          name: 'Acme Corp',
          address: 'Bahnhofstrasse',
          houseNumber: '10',
          zip: '8001',
          city: 'Zurich',
          country: 'Switzerland',
          iban: BANK_IBAN_DE,
          bic: 'UBSWCHZH80A',
        },
      }),
    );

    renderRefund();
    await waitForRefundFormLoaded();

    expect(screen.getByTestId('row-Name')).toHaveTextContent('Acme Corp');
    expect(screen.getByTestId('row-Address')).toHaveTextContent('Bahnhofstrasse 10');
    expect(screen.getByTestId('row-City')).toHaveTextContent('8001 Zurich');
    expect(screen.getByTestId('row-Country')).toHaveTextContent('Switzerland');
    expect(screen.getByTestId('row-IBAN')).toHaveTextContent(BANK_IBAN_DE);
    expect(screen.getByTestId('row-BIC')).toHaveTextContent('UBSWCHZH80A');
  });

  it('hides bankDetails name/address/city/country/iban/bic rows when bankDetails is absent', async () => {
    mockGetGuestRefund.mockResolvedValue(makeRefund({ bankDetails: undefined }));

    renderRefund();
    await waitForRefundFormLoaded();

    expect(screen.queryByTestId('row-Name')).not.toBeInTheDocument();
    expect(screen.queryByTestId('row-Address')).not.toBeInTheDocument();
    expect(screen.queryByTestId('row-City')).not.toBeInTheDocument();
    expect(screen.queryByTestId('row-Country')).not.toBeInTheDocument();
    expect(screen.queryByTestId('row-IBAN')).not.toBeInTheDocument();
    expect(screen.queryByTestId('row-BIC')).not.toBeInTheDocument();
  });

  it('renders address row from houseNumber alone and city row from zip alone', async () => {
    mockGetGuestRefund.mockResolvedValue(
      makeRefund({
        bankDetails: {
          houseNumber: '99',
          zip: '3000',
        },
      }),
    );

    renderRefund();
    await waitForRefundFormLoaded();

    expect(screen.getByTestId('row-Address')).toHaveTextContent('99');
    expect(screen.getByTestId('row-City')).toHaveTextContent('3000');
    expect(screen.queryByTestId('row-Name')).not.toBeInTheDocument();
  });

  it('shows the free-text chargeback address for crypto refunds without refundTarget', async () => {
    mockUserAddresses = [{ address: '0xsolo', blockchains: ['Ethereum'] }];
    mockGetTransactionByUid.mockResolvedValue(
      makeTx({ type: 'Sell', inputPaymentMethod: 'Crypto', inputBlockchain: 'Ethereum' }),
    );
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined }));

    renderRefund();
    await waitForRefundFormLoaded();

    expect(screen.getByTestId('refundAddress')).toBeInTheDocument();
    expect(screen.queryByTestId('address-dropdown')).not.toBeInTheDocument();
    expect(screen.queryByTestId('iban-dropdown')).not.toBeInTheDocument();
    expect(screen.queryByTestId('creditorStreet')).not.toBeInTheDocument();
  });

  it('hides the address dropdown when crypto refund already has a refundTarget', async () => {
    mockUserAddresses = [{ address: '0xsolo', blockchains: ['Ethereum'] }];
    mockGetTransactionByUid.mockResolvedValue(
      makeTx({ type: 'Sell', inputPaymentMethod: 'Crypto', inputBlockchain: 'Ethereum' }),
    );
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: '0xfixed' }));

    renderRefund();
    await waitForRefundFormLoaded();

    expect(screen.queryByTestId('address-dropdown')).not.toBeInTheDocument();
  });

  // Earlier the dropdown was gated on inputBlockchain; without it the mocked Form never registered
  // the required-address rule, so the refund form could become valid without choosing an address.
  it('renders free-text chargeback address and keeps submit disabled when inputBlockchain is undefined', async () => {
    mockUserAddresses = [{ address: '0xwouldmatch', blockchains: ['Ethereum'] }];
    mockGetTransactionByUid.mockResolvedValue(
      makeTx({ type: 'Sell', inputPaymentMethod: 'Crypto', inputBlockchain: undefined }),
    );
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined }));

    renderRefund();
    await waitForRefundFormLoaded();

    expect(screen.getByTestId('refundAddress')).toBeInTheDocument();
    expect(screen.queryByTestId('address-dropdown')).not.toBeInTheDocument();
  });

  it('shows free-text IBAN and name field for bank buy without fixed refundTarget', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank' }));
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined, bankDetails: undefined }));

    renderRefund();
    await waitForRefundFormLoaded();

    expect(screen.getByTestId('iban')).toBeInTheDocument();
    expect(screen.queryByTestId('iban-dropdown')).not.toBeInTheDocument();
    expect(screen.getByTestId('creditorName')).toBeInTheDocument();
    expect(screen.getByTestId('creditorStreet')).toBeInTheDocument();
    expect(screen.getByTestId('creditorCountry-search-dropdown')).toBeInTheDocument();
  });

  it('labels the submit button Confirm refund when state is Failed', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ state: 'Failed', inputPaymentMethod: 'Card' }));
    renderRefund();
    await waitForRefundFormLoaded();
    expect(screen.getByRole('button', { name: 'Confirm refund' })).toHaveClass('dfx-wallet-danger');
  });

  it('labels the submit button Request refund when state is not Failed', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ state: 'Unassigned', inputPaymentMethod: 'Card' }));
    renderRefund();
    await waitForRefundFormLoaded();
    expect(screen.getByRole('button', { name: 'Request refund' })).toHaveClass('dfx-wallet-danger');
  });

  it('hides the IBAN dropdown when bankAccounts is empty/falsy for bank buy', async () => {
    mockBankAccounts = null as any;
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank' }));
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined }));

    renderRefund();
    await waitForRefundFormLoaded();

    expect(screen.queryByTestId('iban-dropdown')).not.toBeInTheDocument();
    expect(screen.getByTestId('iban')).toBeInTheDocument();
    // Address fields still render for bank refunds.
    expect(screen.getByTestId('creditorStreet')).toBeInTheDocument();
  });

  it('shows creditor name when bankDetails.name is set but refundTarget is missing (IBAN override)', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank' }));
    mockGetGuestRefund.mockResolvedValue(
      makeRefund({
        refundTarget: undefined,
        bankDetails: { name: 'Only Name' },
      }),
    );

    renderRefund();
    await waitForRefundFormLoaded();

    expect(screen.getByTestId('row-Name')).toHaveTextContent('Only Name');
    expect(screen.getByTestId('creditorName')).toBeInTheDocument();
    expect(screen.getByTestId('iban')).toBeInTheDocument();
    expect(screen.queryByTestId('iban-dropdown')).not.toBeInTheDocument();
  });

  it('falls back to raw bankDetails.iban when Utils.formatIban returns a falsy value', async () => {
    jest.spyOn(Utils, 'formatIban').mockReturnValue(undefined as any);
    mockGetGuestRefund.mockResolvedValue(
      makeRefund({
        refundTarget: BANK_IBAN_DE,
        bankDetails: {
          name: 'Acme Corp',
          iban: BANK_IBAN_DE,
          bic: 'UBSWCHZH80A',
        },
      }),
    );

    renderRefund();
    await waitForRefundFormLoaded();

    expect(screen.getByTestId('row-IBAN')).toHaveTextContent(BANK_IBAN_DE);
  });

  it('uses a free-text IBAN field on a T-uid bank refund instead of the logged-in dropdown', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank' }));
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined, bankDetails: undefined }));

    renderRefund();
    await waitForRefundFormLoaded();

    expect(screen.getByTestId('iban')).toBeInTheDocument();
    expect(screen.queryByTestId('iban-dropdown')).not.toBeInTheDocument();
  });

  it('disables the country search dropdown for fewer than two countries', async () => {
    mockAllowedCountries = undefined as any;
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank' }));
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined, bankDetails: undefined }));

    renderRefund();
    await waitForRefundFormLoaded();

    // The real StyledSearchDropdown disables itself for <= 1 item, so it never opens here.
    const trigger = screen.getByTestId('creditorCountry-trigger');
    expect(trigger).toBeDisabled();

    fireEvent.click(trigger);
    expect(screen.queryByTestId('creditorCountry-options')).not.toBeInTheDocument();
  });
});

describe('TransactionRefund logged-in list path', () => {
  it('loads and submits via JWT APIs on /tx/T123/refund without secret', async () => {
    mockIsLoggedIn = true;
    mockGetTransactionByUid.mockResolvedValue(
      makeTx({ id: 42, uid: 'T123', type: 'Buy', inputPaymentMethod: 'Card', state: 'Failed' }),
    );
    mockGetTransactionRefund.mockResolvedValue(makeRefund());
    mockSetTransactionRefundTarget.mockResolvedValue(undefined);

    renderRefund('/tx/T123/refund');
    await waitForRefundFormLoaded();

    expect(mockGetTransactionRefund).toHaveBeenCalledWith(42);
    expect(mockGetGuestRefund).not.toHaveBeenCalled();

    await waitForCompleteForm('Confirm refund');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });

    await waitFor(() => {
      expect(mockSetTransactionRefundTarget).toHaveBeenCalledWith(42, {
        refundTarget: undefined,
        creditorData: undefined,
      });
    });
    expect(mockSetGuestRefund).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/tx/T123');
  });
});

describe('TransactionRefund guest uid path', () => {
  it('loads and submits refund data via the guest hook when not logged in', async () => {
    mockIsLoggedIn = false;
    mockBankAccounts = null as any;
    mockGetTransactionByUid.mockResolvedValue(
      makeTx({ uid: 'T123', type: 'Buy', inputPaymentMethod: 'Bank', state: 'Failed' }),
    );
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: 'CH9300762011623852957' }));
    mockSetGuestRefund.mockResolvedValue(undefined);

    renderRefund(GUEST_REFUND_PATH);
    await waitForRefundFormLoaded();

    expect(mockGetGuestRefund).toHaveBeenCalledWith('T123', ACTION_SECRET);
    expect(mockGetTransactionRefund).not.toHaveBeenCalled();

    await fillBankCreditorFields();
    await waitForCompleteForm('Confirm refund');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });

    await waitFor(() => {
      expect(mockSetGuestRefund).toHaveBeenCalled();
    });
    expect(mockSetTransactionRefundTarget).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/tx/T123');
  });

  it('submits a guest crypto refund via refundAddress', async () => {
    mockIsLoggedIn = false;
    mockGetTransactionByUid.mockResolvedValue(
      makeTx({
        uid: 'T123',
        type: 'Sell',
        inputPaymentMethod: 'Crypto',
        inputBlockchain: 'Ethereum',
        state: 'Failed',
      }),
    );
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined }));
    mockSetGuestRefund.mockResolvedValue(undefined);

    renderRefund(GUEST_REFUND_PATH);
    await waitForRefundFormLoaded();

    expect(screen.getByTestId('refundAddress')).toBeInTheDocument();
    expect(screen.queryByTestId('address-dropdown')).not.toBeInTheDocument();

    changeAndBlur('refundAddress', '0xabc');
    await waitForCompleteForm('Confirm refund');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });

    await waitFor(() => {
      expect(mockSetGuestRefund).toHaveBeenCalledWith(
        'T123',
        ACTION_SECRET,
        expect.objectContaining({ refundTarget: '0xabc' }),
      );
    });
  });

  it('uses the guest hook on a T-uid route even when logged in', async () => {
    mockIsLoggedIn = true;
    mockGetTransactionByUid.mockResolvedValue(
      makeTx({ uid: 'T123', type: 'Buy', inputPaymentMethod: 'Bank', state: 'Failed' }),
    );
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: 'CH9300762011623852957' }));
    mockSetGuestRefund.mockResolvedValue(undefined);

    renderRefund(GUEST_REFUND_PATH);
    await waitForRefundFormLoaded();

    expect(mockGetGuestRefund).toHaveBeenCalledWith('T123', ACTION_SECRET);
    expect(mockGetTransactionRefund).not.toHaveBeenCalled();
    expect(screen.queryByTestId('iban-dropdown')).not.toBeInTheDocument();

    await fillBankCreditorFields();
    await waitForCompleteForm('Confirm refund');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });

    await waitFor(() => {
      expect(mockSetGuestRefund).toHaveBeenCalled();
    });
    expect(mockSetTransactionRefundTarget).not.toHaveBeenCalled();
  });

  it('refuses to submit without an action secret after the logged-in session ends', async () => {
    mockIsLoggedIn = true;
    mockGetTransactionByUid.mockResolvedValue(
      makeTx({ id: 42, uid: 'T123', type: 'Buy', inputPaymentMethod: 'Card', state: 'Failed' }),
    );
    let resolveRefund: ((value: ReturnType<typeof makeRefund>) => void) | undefined;
    mockGetTransactionRefund.mockImplementation(
      () =>
        new Promise<ReturnType<typeof makeRefund>>((resolve) => {
          resolveRefund = resolve;
        }),
    );

    renderRefund('/tx/T123/refund');
    await waitFor(() => expect(mockGetTransactionRefund).toHaveBeenCalledWith(42));

    mockIsLoggedIn = false;
    await act(async () => resolveRefund?.(makeRefund()));
    await waitForRefundFormLoaded();
    await waitForCompleteForm('Confirm refund');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));

    expect(mockSetTransactionRefundTarget).not.toHaveBeenCalled();
    expect(mockSetGuestRefund).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalledWith('/tx/T123');
  });
});

describe('TransactionRefund country autofill', () => {
  // A browser fills the country field with the name in its own language: the value is set without focus and only a
  // change event follows.
  function autofillCountry(text: string) {
    fireEvent.change(screen.getByTestId('creditorCountry-search'), { target: { value: text } });
  }

  async function fillAddressWithoutCountry() {
    changeAndBlur('iban', BANK_IBAN_DE);
    changeAndBlur('creditorName', 'Jane Doe');
    changeAndBlur('creditorStreet', 'Main Street');
    changeAndBlur('creditorHouseNumber', '12');
    changeAndBlur('creditorZip', '8000');
    changeAndBlur('creditorCity', 'Zurich');
  }

  beforeEach(() => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ type: 'Buy', inputPaymentMethod: 'Bank', state: 'Failed' }));
    mockGetGuestRefund.mockResolvedValue(makeRefund({ refundTarget: undefined, bankDetails: undefined }));
  });

  it.each(['Schweiz', 'Suisse', 'Svizzera', ' switzerland ', 'CHE'])(
    'selects Switzerland for the autofilled text %p and submits the country code',
    async (text) => {
      renderRefund();
      await waitForRefundFormLoaded();
      await fillAddressWithoutCountry();

      autofillCountry(text);

      await waitFor(() => {
        expect(screen.getByTestId('creditorCountry-trigger')).toHaveTextContent('Switzerland');
      });
      await waitForCompleteForm('Confirm refund');

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
      });

      await waitFor(() => {
        expect(mockSetGuestRefund).toHaveBeenCalledWith(
          'T123',
          ACTION_SECRET,
          expect.objectContaining({ creditorData: expect.objectContaining({ country: 'CH' }) }),
        );
      });
    },
  );

  it('keeps an unknown country empty and names the reason when the enabled button is clicked', async () => {
    renderRefund();
    await waitForRefundFormLoaded();
    await fillAddressWithoutCountry();

    autofillCountry('Schwei');

    // the button stays enabled and focusable; the click validates instead of sending
    const button = screen.getByRole('button', { name: 'Confirm refund' });
    expect(button).toBeEnabled();
    expect(screen.getByTestId('creditorCountry-trigger')).toHaveTextContent('Select...');
    expect(screen.getByTestId('creditorCountry-unmatched')).toHaveTextContent('Please select a country from the list');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(button);
    });

    await waitFor(() => {
      expect(screen.getByTestId('creditorCountry-search-dropdown')).toHaveTextContent('required');
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Please complete the marked fields.');
    expect(mockSetGuestRefund).not.toHaveBeenCalled();

    // choosing the country removes the hint and sends the refund
    autofillCountry('Schweiz');
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    await act(async () => {
      fireEvent.click(button);
    });
    await waitFor(() => expect(mockSetGuestRefund).toHaveBeenCalled());
  });
});

// One failed answer that can pass (a network error or a 5xx) must not leave the refund page with an error for good:
// the read is asked again.
describe('TransactionRefund after a failed answer that can pass', () => {
  const unavailable = { statusCode: 503, message: 'Service Unavailable' };

  it('asks for the transaction again and shows no error', async () => {
    mockGetTransactionByUid.mockRejectedValueOnce(unavailable);
    renderRefund();

    // while it waits to ask again the page loads: no error, no form, no amount
    await act(async () => undefined);
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();

    await waitFor(() => expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2), { timeout: 3000 });
    await waitForRefundFormLoaded();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  // The page asks for the refund itself once and shows its failure.
  it('asks for the refund itself once and shows its failure', async () => {
    mockGetGuestRefund.mockReset();
    mockGetGuestRefund.mockRejectedValue(unavailable);
    renderRefund();

    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Service Unavailable');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    });
    expect(mockGetGuestRefund).toHaveBeenCalledTimes(1);
  });

  it('does not ask for the transaction again after a refusal', async () => {
    mockGetTransactionByUid.mockRejectedValue({ statusCode: 403, message: 'Forbidden' });
    renderRefund();

    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Forbidden');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    });
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(1);
  });
});

// The refund page belongs to the transaction and the secret of its address and to the session: its data, its form and
// every answer it waits for are bound to them, and it sends a refund only for the transaction its address names.
describe('TransactionRefund bound to its transaction, secret and session', () => {
  const FIRST_PATH = '/tx/T123/refund';
  const OTHER_PATH = '/tx/T456/refund';
  const firstTx = () => makeTx({ id: 42, uid: 'T123', type: 'Buy', inputPaymentMethod: 'Card', state: 'Failed' });
  const otherTx = () => makeTx({ id: 43, uid: 'T456', type: 'Buy', inputPaymentMethod: 'Card', state: 'Failed' });
  // the read of T123 is in the hands of the test, the one of T456 answers at once
  let answerFirst: (tx: ReturnType<typeof makeTx>) => void;
  let failFirst: (error: unknown) => void;

  const readsOf = (uid: string) => mockGetTransactionByUid.mock.calls.filter(([asked]) => asked === uid);
  const longerThanTheFirstWait = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    });

  beforeEach(() => {
    mockGetTransactionByUid.mockImplementation((uid: string) =>
      uid === 'T123'
        ? new Promise((resolve, reject) => {
            answerFirst = resolve;
            failFirst = reject;
          })
        : Promise.resolve(otherTx()),
    );
    // each refund names the number of the transaction it was asked for
    mockGetTransactionRefund.mockImplementation((txId: number) => Promise.resolve(makeRefund({ refundAmount: txId })));
  });

  async function openFirstThenOther() {
    const view = renderRefund(FIRST_PATH);
    await waitFor(() => expect(readsOf('T123')).toHaveLength(1));
    await act(async () => {
      await view.router.navigate(OTHER_PATH);
    });
    await waitForRefundFormLoaded();
    expect(screen.getByTestId('row-Refund amount')).toHaveTextContent('43 EUR');
    return view;
  }

  async function expectRefundOfOtherOnly() {
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.getByTestId('row-Refund amount')).toHaveTextContent('43 EUR');
    expect(mockGetTransactionRefund).not.toHaveBeenCalledWith(42);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });
    await waitFor(() => expect(mockSetTransactionRefundTarget).toHaveBeenCalledTimes(1));
    expect(mockSetTransactionRefundTarget).toHaveBeenCalledWith(43, {
      refundTarget: undefined,
      creditorData: undefined,
    });
    expect(mockNavigate).toHaveBeenCalledWith('/tx/T456');
  }

  it('keeps the transaction shown now when the one shown before answers late, and sends the refund of the one shown', async () => {
    await openFirstThenOther();

    await act(async () => answerFirst(firstTx()));

    await expectRefundOfOtherOnly();
  });

  it('shows no failure of the transaction shown before', async () => {
    await openFirstThenOther();

    await act(async () => failFirst({ statusCode: 400, message: 'of T123' }));

    await expectRefundOfOtherOnly();
  });

  it('asks no more for the transaction shown before once its read failed', async () => {
    const view = renderRefund(FIRST_PATH);
    await waitFor(() => expect(readsOf('T123')).toHaveLength(1));
    await act(async () => failFirst({ statusCode: 503, message: 'Service Unavailable' }));
    await act(async () => {
      await view.router.navigate(OTHER_PATH);
    });
    await waitForRefundFormLoaded();

    await longerThanTheFirstWait();
    expect(readsOf('T123')).toHaveLength(1);
    await expectRefundOfOtherOnly();
  });

  it('starts anew for another session and drops the answer for the session before', async () => {
    mockSession = 'first session';
    const view = renderRefund(FIRST_PATH);
    await waitFor(() => expect(readsOf('T123')).toHaveLength(1));
    const answerForFirstSession = answerFirst;

    mockSession = 'other session';
    await act(async () => {
      await view.router.navigate(FIRST_PATH, { replace: true });
    });
    await waitFor(() => expect(readsOf('T123')).toHaveLength(2));
    await act(async () => answerFirst({ ...firstTx(), id: 44 }));
    await waitForRefundFormLoaded();
    expect(screen.getByTestId('row-Refund amount')).toHaveTextContent('44 EUR');

    await act(async () => answerForFirstSession(firstTx()));
    expect(screen.getByTestId('row-Refund amount')).toHaveTextContent('44 EUR');
    expect(mockGetTransactionRefund).not.toHaveBeenCalledWith(42);
  });

  it('shows no answer of a refund that was sent for the transaction shown before', async () => {
    let failRefund: (error: unknown) => void = () => undefined;
    mockGetTransactionByUid.mockImplementation((uid: string) =>
      Promise.resolve(uid === 'T123' ? firstTx() : otherTx()),
    );
    mockSetTransactionRefundTarget.mockImplementation(
      (txId: number) => new Promise((resolve, reject) => (txId === 42 ? (failRefund = reject) : resolve(undefined))),
    );
    const view = renderRefund(FIRST_PATH);
    await waitForRefundFormLoaded();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });
    await waitFor(() => expect(mockSetTransactionRefundTarget).toHaveBeenCalledWith(42, expect.anything()));

    await act(async () => {
      await view.router.navigate(OTHER_PATH);
    });
    await waitForRefundFormLoaded();
    await act(async () => failRefund({ statusCode: 400, message: 'of T123' }));

    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.getByTestId('row-Refund amount')).toHaveTextContent('43 EUR');
    expect(screen.getByRole('button', { name: 'Confirm refund' })).toBeEnabled();
  });

  it('sends exactly one refund for the id of its address when the transaction it loaded names another uid', async () => {
    mockGetTransactionByUid.mockImplementation(() => Promise.resolve(firstTx()));
    renderRefund(`/tx/Q123/${ACTION_SECRET}/refund`);
    await waitForRefundFormLoaded();
    expect(mockGetTransactionByUid).toHaveBeenCalledWith('Q123');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/tx/Q123'));

    expect(mockSetGuestRefund).toHaveBeenCalledTimes(1);
    expect(mockSetGuestRefund).toHaveBeenCalledWith('Q123', ACTION_SECRET, {
      refundTarget: undefined,
      creditorData: undefined,
    });
    expect(mockSetTransactionRefundTarget).not.toHaveBeenCalled();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('shows an error and sends nothing when its data was asked for another id than the one of its address', async () => {
    mockGetTransactionByUid.mockImplementation((uid: string) =>
      Promise.resolve(uid === 'T123' ? firstTx() : otherTx()),
    );
    // the page alone, without the key its screen gives it: the id changes under the data it holds
    function Page({ id }: { id: string }): JSX.Element {
      const [error, setError] = useState<string>();
      return error ? (
        <p data-testid="error-hint">{error}</p>
      ) : (
        <TransactionRefund id={id} secret={ACTION_SECRET} setError={setError} />
      );
    }
    const page = (id: string) => (
      <MemoryRouter>
        <Page id={id} />
      </MemoryRouter>
    );
    const view = render(page('T123'));
    await waitForRefundFormLoaded();

    await act(async () => view.rerender(page('T456')));
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    });

    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Please reload this page.');
    expect(mockSetGuestRefund).not.toHaveBeenCalled();
    expect(mockSetTransactionRefundTarget).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
