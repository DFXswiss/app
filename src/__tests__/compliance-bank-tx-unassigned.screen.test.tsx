// Unit tests for ComplianceBankTxUnassignedScreen: load/error/empty states, DBIT highlight,
// admin-only assign form, single-row expansion, save validation, and reload-on-success. Staff never assign a customer's
// payment to a buy route here (the customer confirms it through the unassigned-transaction mail), so neither a buy
// suggestion nor a staff buy assignment shows, also when an older API still sends them.
// With an API that previews an assignment (canPreviewBankTxAssignment) the admin checks it, sees the customer, the route
// and the effects, and confirms exactly that; the last describe holds that flow, every other one an API without it.

let mockSessionRole = 'Admin';
// The identity of the session (sessionIdentity), which also changes between two sessions of the same role.
let mockSession = 'session-1';
// The handlers the last render gave to the confirmation and to each button by its label: a test calls one after a change
// to stand in for a click that was already on its way.
let mockOnConfirm: () => void;
const mockOnClick: Record<string, () => void> = {};
// An API that does not name the preview of an assignment: the page saves the type and the buy ID as typed.
const WITHOUT_PREVIEW = { canPreviewBankTxAssignment: undefined };
// Fields that differ from the role's capabilities, also ones an older API may still send (canAssignBankTxToBuy of the
// removed assignment).
let mockExtraCapabilities: Record<string, unknown> = {};
const mockGetUnassignedBankTx = jest.fn();
const mockGetAssignmentPreview = jest.fn();
const mockAssignBankTx = jest.fn();
const mockResendUnassignedTxMail = jest.fn();
const mockNavigate = jest.fn();
const mockUseSupportStaffGuard = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useAuthContext: () => ({ session: { role: mockSessionRole } }),
  UserRole: {
    ADMIN: 'Admin',
    SUPPORT: 'Support',
    COMPLIANCE: 'Compliance',
    MARKETING: 'Marketing',
  },
}));

jest.mock('@dfx.swiss/react-components', () => {
  // babel-plugin-jest-hoist runs this factory before file imports — require React / RHF here.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Children, cloneElement, isValidElement, useState } = React;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Controller } = require('react-hook-form');

  function enrichChildren(
    children: React.ReactNode,
    control: unknown,
    errors: Record<string, unknown> | undefined,
  ): React.ReactNode {
    return Children.map(children, (child: React.ReactNode) => {
      if (!isValidElement(child)) return child;
      const childProps = child.props as { name?: string; children?: React.ReactNode };
      const nextChildren = enrichChildren(childProps.children, control, errors);
      if (childProps.name) {
        return cloneElement(child, {
          control,
          error: errors?.[childProps.name],
          children: nextChildren,
        });
      }
      return cloneElement(child, { children: nextChildren });
    });
  }

  function Form({
    children,
    control,
    errors,
  }: {
    children: React.ReactNode;
    control: unknown;
    errors?: Record<string, unknown>;
  }) {
    return <form className="w-full">{enrichChildren(children, control, errors)}</form>;
  }

  function StyledDropdown({
    control,
    name,
    items,
    labelFunc,
    placeholder,
    label,
  }: {
    control: unknown;
    name: string;
    items: string[];
    labelFunc: (item: string) => string;
    placeholder?: string;
    label?: string;
  }) {
    const [open, setOpen] = useState(false);
    return (
      <Controller
        control={control}
        name={name}
        render={({ field: { onChange, value } }: { field: { onChange: (v: string) => void; value: string } }) => (
          <div data-testid={`${name}-dropdown`}>
            {label ? <label>{label}</label> : null}
            <button type="button" data-testid={`${name}-trigger`} onClick={() => setOpen((o: boolean) => !o)}>
              {value ? labelFunc(value) : (placeholder ?? 'Select...')}
            </button>
            {open ? (
              <div data-testid={`${name}-options`}>
                {(items ?? []).map((item: string, i: number) => (
                  <button
                    type="button"
                    key={i}
                    data-testid={`${name}-option-${i}`}
                    onClick={() => {
                      onChange(item);
                      setOpen(false);
                    }}
                  >
                    {labelFunc(item)}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )}
      />
    );
  }

  function StyledInput({
    control,
    name,
    label,
    placeholder,
    type,
  }: {
    control: unknown;
    name: string;
    label?: string;
    placeholder?: string;
    type?: string;
  }) {
    return (
      <Controller
        control={control}
        name={name}
        render={({
          field: { onChange, onBlur, value },
        }: {
          field: { onChange: (v: string) => void; onBlur: () => void; value: string };
        }) => (
          <div>
            {label ? <label htmlFor={name}>{label}</label> : null}
            <input
              id={name}
              data-testid={`${name}-input`}
              type={type ?? 'text'}
              placeholder={placeholder}
              value={value ?? ''}
              onBlur={onBlur}
              onChange={(e) => onChange(e.target.value)}
            />
          </div>
        )}
      />
    );
  }

  return {
    Form,
    StyledDropdown,
    StyledInput,
    StyledButton: ({
      label,
      onClick,
      disabled,
      isLoading,
    }: {
      label: string;
      onClick: () => void;
      disabled?: boolean;
      isLoading?: boolean;
    }) => {
      mockOnClick[label] = onClick;
      return (
        <button type="button" onClick={onClick} disabled={disabled || isLoading}>
          {label}
        </button>
      );
    },
    StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    StyledLoadingSpinner: ({ size }: { size?: string }) => <div data-testid="loading-spinner" data-size={size} />,
    SpinnerSize: { SM: 'sm', LG: 'lg' },
    StyledButtonWidth: { FULL: 'full', MIN: 'min' },
    StyledButtonColor: { BLUE: 'blue', STURDY_WHITE: 'sturdy-white' },
  };
});

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

jest.mock('src/contexts/layout.context', () => ({
  useLayoutContext: () => ({ rootRef: { current: null } }),
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string, values?: Record<string, string | number>) =>
      key.replace(/\{\{(\w+)\}\}/g, (_match: string, name: string) => String(values?.[name])),
  }),
}));

// The dialog as its callers see it: title, message and both answers while open, nothing while closed. Modal itself is
// tested by the overlay and confirm dialog tests.
jest.mock('src/components/confirm-dialog', () => ({
  ConfirmDialog: ({
    isOpen,
    title,
    message,
    confirmLabel,
    isLoading,
    children,
    onConfirm,
    onCancel,
  }: {
    isOpen: boolean;
    title?: string;
    message: string;
    confirmLabel?: string;
    isLoading?: boolean;
    children?: React.ReactNode;
    onConfirm: () => void;
    onCancel: () => void;
  }) => {
    if (isOpen) mockOnConfirm = onConfirm;
    return isOpen ? (
      <div role="dialog" aria-label={title} data-loading={String(!!isLoading)}>
        <p>{message}</p>
        {children}
        <button type="button" onClick={onCancel}>
          Dialog cancel
        </button>
        <button type="button" onClick={onConfirm}>
          Dialog {confirmLabel}
        </button>
      </div>
    ) : null;
  },
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

// The API's answer for the session (capabilities of GET /v2/user), standing in for the role of mockSessionRole.
jest.mock('src/contexts/session-user.context', () => {
  const { staffCapabilitiesForRole } = jest.requireActual('src/__fixtures__/staff-capabilities');
  return {
    useSessionUser: () => ({
      session: mockSession,
      user: { capabilities: { ...staffCapabilitiesForRole(mockSessionRole), ...mockExtraCapabilities } },
    }),
  };
});

jest.mock('src/hooks/guard.hook', () => ({
  useSupportStaffGuard: (...args: unknown[]) => mockUseSupportStaffGuard(...args),
}));

jest.mock('src/hooks/bank-tx-assignment.hook', () => ({
  useBankTxAssignment: () => ({
    getUnassignedBankTx: mockGetUnassignedBankTx,
    getAssignmentPreview: mockGetAssignmentPreview,
    assignBankTx: mockAssignBankTx,
    resendUnassignedTxMail: mockResendUnassignedTxMail,
  }),
  AssignableBankTxTypes: ['Internal', 'BuyCrypto', 'BuyFiat'],
}));

let mockLayoutOptions: unknown;
jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => {
    mockLayoutOptions = options;
  },
}));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { UserRole } from '@dfx.swiss/react';
import ComplianceBankTxUnassignedScreen from 'src/screens/compliance-bank-tx-unassigned.screen';
import { formatSwissDate } from 'src/util/utils';

beforeEach(() => {
  mockExtraCapabilities = WITHOUT_PREVIEW;
  mockSession = 'session-1';
});

// The buy suggestion an older API still sends with every entry (removed from GET bankTx/unassigned).
const OLD_API_SUGGESTION = {
  buyCandidateId: 7,
  buyCandidateUserDataId: 447637,
  buyCandidateReason: 'Iban',
  buyCandidateRoutes: [{ id: 7, assetName: 'USDC', blockchain: 'Ethereum', bankUsage: 'AAAA-1111-BBBB' }],
};

// Local fixture shape (mirrors UnassignedBankTx); avoid importing the production type from the
// mocked hook module so the test stays independent of the mock export surface.
interface UnassignedBankTxFixture {
  id: number;
  accountServiceRef: string;
  amount: number;
  currency: string;
  type: string;
  creditDebitIndicator?: string;
  name?: string;
  iban?: string;
  remittanceInfo?: string;
  bookingDate?: string;
  boundUserDataId?: number;
  boundByStaff?: boolean;
  mailSendDate?: string;
  mailResendAllowed?: boolean;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: Error) => void;
}

function createDeferred<T>(): Deferred<T> {
  const controls = {
    resolve: (_value: T) => {
      throw new Error('deferred not initialized');
    },
    reject: (_reason: Error) => {
      throw new Error('deferred not initialized');
    },
  };
  const promise = new Promise<T>((resolve, reject) => {
    controls.resolve = resolve;
    controls.reject = reject;
  });
  return { promise, resolve: controls.resolve, reject: controls.reject };
}

function baseEntry(overrides: Partial<UnassignedBankTxFixture> = {}): UnassignedBankTxFixture {
  return {
    id: 42,
    accountServiceRef: 'ref-42',
    amount: 100.5,
    currency: 'EUR',
    creditDebitIndicator: 'CRDT',
    type: 'Pending',
    name: 'Alice Example',
    iban: 'CH9300762011623852957',
    remittanceInfo: 'Invoice 1',
    bookingDate: '2026-06-12T12:00:00.000Z',
    ...overrides,
  };
}

async function renderWithData(entries: UnassignedBankTxFixture[]): Promise<ReturnType<typeof render>> {
  mockGetUnassignedBankTx.mockResolvedValue(entries);
  const view = render(<ComplianceBankTxUnassignedScreen />);
  await waitFor(() => {
    expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
  });
  return view;
}

async function openAssignForm(buttonIndex = 0): Promise<void> {
  const buttons = screen.getAllByRole('button', { name: 'Assign' });
  fireEvent.click(buttons[buttonIndex]);
  await waitFor(() => {
    expect(screen.getByTestId('type-dropdown')).toBeInTheDocument();
  });
}

async function selectType(typeLabel: string): Promise<void> {
  fireEvent.click(screen.getByTestId('type-trigger'));
  await waitFor(() => {
    expect(screen.getByTestId('type-options')).toBeInTheDocument();
  });
  fireEvent.click(screen.getByRole('button', { name: typeLabel }));
}

describe('ComplianceBankTxUnassignedScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSessionRole = UserRole.ADMIN;
    mockGetUnassignedBankTx.mockResolvedValue([]);
    mockAssignBankTx.mockResolvedValue(undefined);
  });

  it('calls the support-staff guard on render', () => {
    render(<ComplianceBankTxUnassignedScreen />);
    expect(mockUseSupportStaffGuard).toHaveBeenCalledWith();
  });

  it('shows the loading spinner while the initial fetch is in flight and no table yet', async () => {
    const deferred = createDeferred<UnassignedBankTxFixture[]>();
    mockGetUnassignedBankTx.mockReturnValue(deferred.promise);

    render(<ComplianceBankTxUnassignedScreen />);

    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();

    deferred.resolve([]);
    await waitFor(() => {
      expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
    });
  });

  it('shows only ErrorHint on fetch failure (no table, no empty-state text)', async () => {
    mockGetUnassignedBankTx.mockRejectedValue(new Error('Network down'));

    render(<ComplianceBankTxUnassignedScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Network down');
    });

    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByText('No unassigned bank transactions')).not.toBeInTheDocument();
    expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
  });

  it('stringifies non-Error load failures into the error hint', async () => {
    mockGetUnassignedBankTx.mockRejectedValue('boom');

    render(<ComplianceBankTxUnassignedScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('boom');
    });
  });

  it('shows the empty-state text when the response is a successful empty list', async () => {
    mockGetUnassignedBankTx.mockResolvedValue([]);

    render(<ComplianceBankTxUnassignedScreen />);

    await waitFor(() => {
      expect(screen.getByText('No unassigned bank transactions')).toBeInTheDocument();
    });

    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
  });

  it('renders populated rows as admin with id, amount, name, iban and type', async () => {
    await renderWithData([baseEntry()]);

    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.getByText(/100\.5\s+EUR/)).toBeInTheDocument();
    expect(screen.getByText('Alice Example')).toBeInTheDocument();
    expect(screen.getByText('CH9300762011623852957')).toBeInTheDocument();
    expect(screen.getByText('Pending')).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('marks DBIT rows with text-dfxRed-100 and leaves CRDT rows without that class', async () => {
    await renderWithData([
      baseEntry({ id: 1, name: 'Debit User', creditDebitIndicator: 'DBIT' }),
      baseEntry({ id: 2, name: 'Credit User', creditDebitIndicator: 'CRDT' }),
    ]);

    const debitCell = screen.getByText('DBIT');
    expect(debitCell.className).toContain('text-dfxRed-100');
    expect(debitCell.className).toContain('font-semibold');

    const creditCell = screen.getByText('CRDT');
    expect(creditCell.className).not.toContain('text-dfxRed-100');
    expect(creditCell.className).toContain('text-dfxBlue-800');
  });

  it('renders dashes for missing optional fields without throwing', async () => {
    await renderWithData([
      baseEntry({
        id: 99,
        name: undefined,
        iban: undefined,
        remittanceInfo: undefined,
        bookingDate: undefined,
        creditDebitIndicator: undefined,
      }),
    ]);

    const row = screen.getByText('99').closest('tr');
    expect(row).not.toBeNull();
    if (row) {
      const cells = row.querySelectorAll('td');
      // booking date, direction, sender (name over IBAN), remittance
      expect(cells[1].textContent).toBe('-');
      expect(cells[3].textContent).toBe('-');
      expect(cells[4].textContent).toBe('--');
      expect(cells[5].textContent).toBe('-');
    }
  });

  it('uses the full page width and lets the remittance info wrap', async () => {
    await renderWithData([baseEntry({ remittanceInfo: 'Eingang IP Example a long text without a route code' })]);

    expect(mockLayoutOptions).toEqual(expect.objectContaining({ backButton: true, noMaxWidth: true }));
    const remittance = screen.getByText('Eingang IP Example a long text without a route code');
    expect(remittance.className).toContain('whitespace-normal');
    expect(remittance.className).toContain('break-words');
    // name and IBAN share one compact column, the IBAN small under the name
    expect(screen.getByText('CH9300762011623852957').className).toContain('text-xs');
    expect(screen.getByText('Alice Example').closest('td')).toBe(
      screen.getByText('CH9300762011623852957').closest('td'),
    );
  });

  it('shows no buy suggestion, reason or customer link, also when an older API still sends them', async () => {
    await renderWithData([{ ...baseEntry({ id: 42 }), ...OLD_API_SUGGESTION }]);

    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Id',
      'Booking date',
      'Amount',
      'Direction',
      'Sender',
      'Remittance info',
      'Type',
      'Customer confirmation',
      'Assign',
    ]);
    expect(screen.queryByText('Buy candidate')).not.toBeInTheDocument();
    expect(screen.queryByText('7')).not.toBeInTheDocument();
    expect(screen.queryByText('Sender IBAN')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Customer/ })).not.toBeInTheDocument();
  });

  it('shows the Assign column and button for ADMIN', async () => {
    mockSessionRole = UserRole.ADMIN;
    await renderWithData([baseEntry()]);

    expect(screen.getByRole('columnheader', { name: 'Assign' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Assign' })).toBeInTheDocument();
  });

  it('hides Assign column, button and form for SUPPORT', async () => {
    mockSessionRole = UserRole.SUPPORT;
    await renderWithData([baseEntry()]);

    expect(screen.queryByRole('columnheader', { name: 'Assign' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('type-dropdown')).not.toBeInTheDocument();
  });

  it('hides Assign column, button and form for COMPLIANCE', async () => {
    mockSessionRole = UserRole.COMPLIANCE;
    await renderWithData([baseEntry()]);

    expect(screen.queryByRole('columnheader', { name: 'Assign' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('type-dropdown')).not.toBeInTheDocument();
  });

  it('opens the assign form with every type, no type chosen and an empty buy id, whatever an older API suggests', async () => {
    await renderWithData([{ ...baseEntry(), ...OLD_API_SUGGESTION }]);
    await openAssignForm();

    expect(screen.getByTestId('type-trigger')).toHaveTextContent('Select...');
    expect((screen.getByTestId('buyId-input') as HTMLInputElement).value).toBe('');
    expect(screen.queryByTestId('route-picker')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('type-trigger'));
    expect(screen.getByTestId('type-options').querySelectorAll('button')).toHaveLength(3);
  });

  it('keeps only one assign form open at a time and resets it for the next row', async () => {
    await renderWithData([baseEntry({ id: 1, name: 'First' }), baseEntry({ id: 2, name: 'Second' })]);

    await openAssignForm(0);
    expect(screen.getAllByTestId('type-dropdown')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('buyId-input'), { target: { value: '15' } });

    // Second row still shows Assign; opening it closes the first form
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }));
    await waitFor(() => {
      expect(screen.getAllByTestId('type-dropdown')).toHaveLength(1);
    });
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);

    const buyIdInput = screen.getByTestId('buyId-input') as HTMLInputElement;
    expect(buyIdInput.value).toBe('');
  });

  it('closes the form when the same Assign button is clicked again (Cancel)', async () => {
    await renderWithData([baseEntry()]);
    await openAssignForm();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => {
      expect(screen.queryByTestId('type-dropdown')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Assign' })).toBeInTheDocument();
  });

  it('disables Save until a type is chosen; BuyCrypto needs a buy id; other types do not', async () => {
    await renderWithData([baseEntry()]);
    await openAssignForm();

    const saveButton = screen.getByRole('button', { name: 'Save' });
    expect(saveButton).toBeDisabled();

    await selectType('BuyCrypto');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    fireEvent.change(screen.getByTestId('buyId-input'), { target: { value: '15' } });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled();
    });

    // Switch to a non-BuyCrypto type and clear buy id — still submittable
    await selectType('Internal');
    fireEvent.change(screen.getByTestId('buyId-input'), { target: { value: '' } });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled();
    });
  });

  it('saves successfully, closes the form and reloads the list', async () => {
    await renderWithData([baseEntry({ id: 42 })]);
    await openAssignForm();
    await selectType('BuyCrypto');
    fireEvent.change(screen.getByTestId('buyId-input'), { target: { value: '7' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mockAssignBankTx).toHaveBeenCalledWith(42, { type: 'BuyCrypto', buyId: 7 });
    });
    await waitFor(() => {
      expect(screen.queryByTestId('type-dropdown')).not.toBeInTheDocument();
    });
    expect(mockGetUnassignedBankTx).toHaveBeenCalledTimes(2);
  });

  it('disables all row buttons while a save is in flight and re-enables them after success', async () => {
    const assignDeferred = createDeferred<void>();
    const reloadDeferred = createDeferred<UnassignedBankTxFixture[]>();
    const entries = [baseEntry({ id: 1, name: 'First' }), baseEntry({ id: 2, name: 'Second' })];
    mockAssignBankTx.mockReturnValue(assignDeferred.promise);
    mockGetUnassignedBankTx.mockResolvedValueOnce(entries).mockReturnValueOnce(reloadDeferred.promise);

    render(<ComplianceBankTxUnassignedScreen />);
    await waitFor(() => {
      expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
    });
    await openAssignForm(0);
    await selectType('BuyCrypto');
    fireEvent.change(screen.getByTestId('buyId-input'), { target: { value: '1' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Assign' })).toBeDisabled();
    });

    assignDeferred.resolve(undefined);
    await waitFor(() => {
      expect(mockGetUnassignedBankTx).toHaveBeenCalledTimes(2);
      const assignButtons = screen.getAllByRole('button', { name: 'Assign' });
      expect(assignButtons).toHaveLength(2);
      assignButtons.forEach((button) => expect(button).toBeDisabled());
    });

    reloadDeferred.resolve(entries);
    await waitFor(() => {
      expect(screen.queryByTestId('type-dropdown')).not.toBeInTheDocument();
      const assignButtons = screen.getAllByRole('button', { name: 'Assign' });
      expect(assignButtons).toHaveLength(2);
      assignButtons.forEach((button) => expect(button).not.toBeDisabled());
    });
  });

  it('saves a non-BuyCrypto type without a buy id', async () => {
    await renderWithData([baseEntry({ id: 42 })]);
    await openAssignForm();
    await selectType('Internal');

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mockAssignBankTx).toHaveBeenCalledWith(42, { type: 'Internal' });
    });
  });

  it('keeps the form open with the input retained when assign fails', async () => {
    mockAssignBankTx.mockRejectedValue(new Error('Assign failed'));
    await renderWithData([baseEntry()]);
    await openAssignForm();
    await selectType('Internal');
    fireEvent.change(screen.getByTestId('buyId-input'), { target: { value: '99' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Assign failed');
    });
    expect(screen.getByTestId('type-dropdown')).toBeInTheDocument();
    expect((screen.getByTestId('buyId-input') as HTMLInputElement).value).toBe('99');
    expect(mockGetUnassignedBankTx).toHaveBeenCalledTimes(1);
  });

  it('stringifies non-Error assign failures into the assign error hint', async () => {
    mockAssignBankTx.mockRejectedValue('server-down');
    await renderWithData([baseEntry()]);
    await openAssignForm();
    await selectType('Internal');

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('server-down');
    });
  });

  it('rejects a non-integer buy id with a whole-number message and does not call assignBankTx', async () => {
    await renderWithData([baseEntry()]);
    await openAssignForm();
    await selectType('BuyCrypto');
    fireEvent.change(screen.getByTestId('buyId-input'), { target: { value: '12.5' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent(/whole number/i);
    });
    expect(mockAssignBankTx).not.toHaveBeenCalled();
    expect(screen.getByTestId('type-dropdown')).toBeInTheDocument();
  });

  it('rejects a buy id above the safe integer range with a whole-number message', async () => {
    await renderWithData([baseEntry()]);
    await openAssignForm();
    await selectType('BuyCrypto');
    fireEvent.change(screen.getByTestId('buyId-input'), {
      target: { value: '9007199254740992' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent(/whole number/i);
    });
    expect(mockAssignBankTx).not.toHaveBeenCalled();
    expect(screen.getByTestId('type-dropdown')).toBeInTheDocument();
  });

  it('does not call assign when Save is clicked without a selected type', async () => {
    await renderWithData([baseEntry()]);
    await openAssignForm();

    // The button being disabled is what prevents the call - the handler has no guard of its own,
    // so this asserts the disabled state and that a click on it stays without effect.
    const saveButton = screen.getByRole('button', { name: 'Save' });
    expect(saveButton).toBeDisabled();
    fireEvent.click(saveButton);

    expect(mockAssignBankTx).not.toHaveBeenCalled();
  });
});

describe('ComplianceBankTxUnassignedScreen without a staff buy assignment', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // an older API that still grants the removed staff assignment and sends its suggestion
    mockExtraCapabilities = { ...WITHOUT_PREVIEW, canAssignBankTxToBuy: true };
    mockAssignBankTx.mockResolvedValue(undefined);
  });

  it.each([UserRole.SUPPORT, UserRole.COMPLIANCE, UserRole.MARKETING, 'User', undefined])(
    'offers the role %s no assignment, only the list',
    async (role) => {
      mockSessionRole = role as string;
      await renderWithData([{ ...baseEntry(), ...OLD_API_SUGGESTION }]);

      expect(screen.getByText('Alice Example')).toBeInTheDocument();
      expect(screen.queryByRole('columnheader', { name: 'Assign' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('type-dropdown')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Customer/ })).not.toBeInTheDocument();
    },
  );

  it('sends a BuyCrypto assignment of Admin through the admin update PUT bankTx/:id only', async () => {
    mockSessionRole = UserRole.ADMIN;
    await renderWithData([{ ...baseEntry({ id: 42 }), ...OLD_API_SUGGESTION }]);
    await openAssignForm();
    await selectType('BuyCrypto');
    fireEvent.change(screen.getByTestId('buyId-input'), { target: { value: '15' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mockAssignBankTx).toHaveBeenCalledWith(42, { type: 'BuyCrypto', buyId: 15 });
    });
    expect(mockAssignBankTx).toHaveBeenCalledTimes(1);
  });
});

describe('ComplianceBankTxUnassignedScreen customer confirmation and mail resend', () => {
  const BOUND = {
    boundUserDataId: 447637,
    boundByStaff: false,
    mailSendDate: '2026-12-20T10:00:00.000Z',
    mailResendAllowed: true,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockSessionRole = UserRole.SUPPORT;
    mockResendUnassignedTxMail.mockResolvedValue(undefined);
  });

  function rowOf(id: number): HTMLElement {
    return screen.getByRole('cell', { name: String(id) }).closest('tr') as HTMLElement;
  }

  async function confirmResend(id = 42): Promise<void> {
    fireEvent.click(within(rowOf(id)).getByRole('button', { name: 'Resend mail' }));
    expect(screen.getByRole('dialog', { name: 'Resend the mail?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dialog Resend mail' }));
  }

  it('shows a bound credit as waiting for its customer, links the account and names the last mail', async () => {
    await renderWithData([baseEntry({ id: 42, ...BOUND })]);

    const row = within(rowOf(42));
    expect(row.getByText('Waits for customer confirmation')).toBeInTheDocument();
    expect(row.getByText(`Mail sent ${formatSwissDate(BOUND.mailSendDate)}`)).toBeInTheDocument();
    expect(row.queryByText('Bound by staff')).not.toBeInTheDocument();

    fireEvent.click(row.getByRole('button', { name: 'Customer #447637' }));
    expect(mockNavigate).toHaveBeenCalledWith('/compliance/user/447637');
  });

  it('marks a credit staff bound and one without a mail yet', async () => {
    await renderWithData([baseEntry({ id: 42, ...BOUND, boundByStaff: true, mailSendDate: undefined })]);

    const row = within(rowOf(42));
    expect(row.getByText('Bound by staff')).toBeInTheDocument();
    expect(row.getByText('No mail sent yet')).toBeInTheDocument();
  });

  it('shows an unbound credit as bound to nobody, without a customer link or a resend', async () => {
    await renderWithData([baseEntry({ id: 42, boundByStaff: false, mailResendAllowed: false })]);

    const row = within(rowOf(42));
    expect(row.getByText('Not bound to a customer')).toBeInTheDocument();
    expect(row.getByText('No mail sent yet')).toBeInTheDocument();
    expect(row.queryByText('Waits for customer confirmation')).not.toBeInTheDocument();
    expect(row.queryByRole('button', { name: /Customer/ })).not.toBeInTheDocument();
  });

  it('states no binding, no mail and no resend for an answer without the confirmation fields', async () => {
    await renderWithData([
      baseEntry({ id: 42 }),
      baseEntry({ id: 43, boundUserDataId: 447637, mailSendDate: '2026-12-20T10:00:00.000Z' }),
    ]);

    for (const id of [42, 43]) {
      const row = within(rowOf(id));
      const cells = row.getAllByRole('cell');
      expect(cells[7].textContent).toBe('-');
      expect(row.queryByText('Not bound to a customer')).not.toBeInTheDocument();
      expect(row.queryByText('Waits for customer confirmation')).not.toBeInTheDocument();
      expect(row.queryByText('No mail sent yet')).not.toBeInTheDocument();
      expect(row.queryByText(/Mail sent/)).not.toBeInTheDocument();
      expect(row.queryByRole('button', { name: /Customer/ })).not.toBeInTheDocument();
      expect(row.queryByRole('button', { name: 'Resend mail' })).not.toBeInTheDocument();
    }
  });

  it('states the binding and the mail when the answer carries only one of the confirmation fields', async () => {
    await renderWithData([baseEntry({ id: 42, mailResendAllowed: false })]);

    const row = within(rowOf(42));
    expect(row.getByText('Not bound to a customer')).toBeInTheDocument();
    expect(row.getByText('No mail sent yet')).toBeInTheDocument();
  });

  it.each([
    ['the API refuses it', { ...BOUND, mailResendAllowed: false }],
    ['an older API leaves the field out', { ...BOUND, mailResendAllowed: undefined }],
  ])('offers no resend when %s', async (_, fields) => {
    await renderWithData([baseEntry({ id: 42, ...fields })]);

    expect(screen.queryByRole('button', { name: 'Resend mail' })).not.toBeInTheDocument();
  });

  it('offers the resend to every staff role the list admits, only on the rows the API allows', async () => {
    mockSessionRole = UserRole.ADMIN;
    await renderWithData([baseEntry({ id: 1, ...BOUND }), baseEntry({ id: 2, ...BOUND, mailResendAllowed: false })]);

    expect(within(rowOf(1)).getByRole('button', { name: 'Resend mail' })).toBeInTheDocument();
    expect(within(rowOf(2)).queryByRole('button', { name: 'Resend mail' })).not.toBeInTheDocument();
  });

  it('asks first and sends nothing when the dialog is cancelled', async () => {
    await renderWithData([baseEntry({ id: 42, ...BOUND })]);

    fireEvent.click(screen.getByRole('button', { name: 'Resend mail' }));
    expect(
      screen.getByText(
        'The customer receives the mail about the unassigned transaction again, with a new link. The link of the earlier mail stops working.',
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dialog cancel' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockResendUnassignedTxMail).not.toHaveBeenCalled();
    expect(mockGetUnassignedBankTx).toHaveBeenCalledTimes(1);
  });

  it('orders the resend on confirmation, locks the button while it runs, reloads the list and says the mail follows', async () => {
    const resend = createDeferred<void>();
    mockResendUnassignedTxMail.mockReturnValue(resend.promise);
    // the API only queues the mail (202): the reloaded row still shows the earlier mail date until the job has run
    mockGetUnassignedBankTx.mockResolvedValue([baseEntry({ id: 42, ...BOUND })]);
    render(<ComplianceBankTxUnassignedScreen />);
    await waitFor(() => expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument());

    await confirmResend();

    expect(mockResendUnassignedTxMail).toHaveBeenCalledWith(42);
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveAttribute('data-loading', 'true'));
    expect(within(rowOf(42)).getByRole('button', { name: 'Resend mail' })).toBeDisabled();

    resend.resolve(undefined);
    await waitFor(() =>
      expect(screen.getByTestId('resend-feedback')).toHaveTextContent('The mail will be sent shortly.'),
    );
    expect(screen.getByTestId('resend-feedback').className).not.toContain('text-dfxRed-100');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(mockGetUnassignedBankTx).toHaveBeenCalledTimes(2));
    expect(within(rowOf(42)).getByText(`Mail sent ${formatSwissDate(BOUND.mailSendDate)}`)).toBeInTheDocument();
    expect(within(rowOf(42)).getByRole('button', { name: 'Resend mail' })).not.toBeDisabled();
  });

  it('shows the outcome only in the row of its credit and clears it on the next resend', async () => {
    mockGetUnassignedBankTx.mockResolvedValue([baseEntry({ id: 1, ...BOUND }), baseEntry({ id: 2, ...BOUND })]);
    render(<ComplianceBankTxUnassignedScreen />);
    await waitFor(() => expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument());

    await confirmResend(1);
    await waitFor(() => expect(within(rowOf(1)).getByTestId('resend-feedback')).toBeInTheDocument());
    expect(within(rowOf(2)).queryByTestId('resend-feedback')).not.toBeInTheDocument();

    fireEvent.click(within(rowOf(2)).getByRole('button', { name: 'Resend mail' }));
    expect(screen.queryByTestId('resend-feedback')).not.toBeInTheDocument();
  });

  it.each([
    // every 400 keeps the API's message: the account without a mail address and the clerk of the session
    // (StaffActorService) alike
    [400, 'Account has no mail address', 'Account has no mail address'],
    [
      400,
      'Staff identification requires a verified name on this account.',
      'Staff identification requires a verified name on this account.',
    ],
    [400, 'Staff account is missing', 'Staff account is missing'],
    [404, 'Not Found', 'This credit was not found, or resending the mail is switched off.'],
    // every 409 has one sentence: already assigned (no longer unassigned), not bound, or another owner
    [
      409,
      'BankTx is no longer unassigned',
      'The mail was not resent: the credit was already assigned, or it is no longer bound to this customer.',
    ],
    [
      409,
      'BankTx is not bound to an account',
      'The mail was not resent: the credit was already assigned, or it is no longer bound to this customer.',
    ],
    [
      409,
      'Owner rule does not name the bound account',
      'The mail was not resent: the credit was already assigned, or it is no longer bound to this customer.',
    ],
    // no other status has a sentence of its own: it shows the API's message
    [500, 'Internal server error', 'Internal server error'],
  ])('explains the answer %s "%s" and reloads the list', async (statusCode, message, text) => {
    mockResendUnassignedTxMail.mockRejectedValue({ statusCode, message });
    await renderWithData([baseEntry({ id: 42, ...BOUND })]);

    await confirmResend();

    await waitFor(() => expect(screen.getByTestId('resend-feedback')).toHaveTextContent(text));
    expect(screen.getByTestId('resend-feedback').className).toContain('text-dfxRed-100');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(mockGetUnassignedBankTx).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: 'Resend mail' })).not.toBeDisabled();
    expect(screen.getByTestId('resend-feedback')).toHaveTextContent(text);
  });

  it('shows the state of the reloaded list after a refusal and keeps the feedback in the row', async () => {
    mockResendUnassignedTxMail.mockRejectedValue({ statusCode: 409, message: 'BankTx is not bound to an account' });
    mockGetUnassignedBankTx
      .mockResolvedValueOnce([baseEntry({ id: 42, ...BOUND })])
      .mockResolvedValueOnce([baseEntry({ id: 42, boundByStaff: false, mailResendAllowed: false })]);
    render(<ComplianceBankTxUnassignedScreen />);
    await waitFor(() => expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument());

    await confirmResend();

    await waitFor(() => expect(within(rowOf(42)).getByText('Not bound to a customer')).toBeInTheDocument());
    expect(within(rowOf(42)).queryByRole('button', { name: 'Resend mail' })).not.toBeInTheDocument();
    expect(within(rowOf(42)).getByTestId('resend-feedback')).toHaveTextContent('The mail was not resent');
    expect(screen.getAllByTestId('resend-feedback')).toHaveLength(1);
    expect(mockGetUnassignedBankTx).toHaveBeenCalledTimes(2);
  });

  const ALREADY_ASSIGNED =
    'The mail was not resent: the credit was already assigned, or it is no longer bound to this customer.';

  it('shows the refusal above the list, with its credit, when the reload no longer returns the credit', async () => {
    mockResendUnassignedTxMail.mockRejectedValue({ statusCode: 409, message: 'BankTx is no longer unassigned' });
    mockGetUnassignedBankTx
      .mockResolvedValueOnce([baseEntry({ id: 42, ...BOUND }), baseEntry({ id: 43, ...BOUND })])
      .mockResolvedValueOnce([baseEntry({ id: 43, ...BOUND })]);
    render(<ComplianceBankTxUnassignedScreen />);
    await waitFor(() => expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument());

    await confirmResend(42);

    await waitFor(() => expect(screen.queryByRole('cell', { name: '42' })).not.toBeInTheDocument());
    const line = screen.getByTestId('resend-feedback');
    expect(line).toHaveAttribute('role', 'status');
    expect(line).toHaveTextContent(`Bank transaction 42: ${ALREADY_ASSIGNED}`);
    expect(line.className).toContain('text-dfxRed-100');
    expect(line.closest('tr')).toBeNull();
    expect(within(rowOf(43)).queryByTestId('resend-feedback')).not.toBeInTheDocument();
  });

  it('shows the refusal above the empty list when the reload returns no credit', async () => {
    mockResendUnassignedTxMail.mockRejectedValue({ statusCode: 409, message: 'BankTx is no longer unassigned' });
    mockGetUnassignedBankTx.mockResolvedValueOnce([baseEntry({ id: 42, ...BOUND })]).mockResolvedValueOnce([]);
    render(<ComplianceBankTxUnassignedScreen />);
    await waitFor(() => expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument());

    await confirmResend();

    await waitFor(() => expect(screen.getByText('No unassigned bank transactions')).toBeInTheDocument());
    expect(screen.getByTestId('resend-feedback')).toHaveTextContent(`Bank transaction 42: ${ALREADY_ASSIGNED}`);
  });

  it.each([
    [
      'a refusal',
      () => mockResendUnassignedTxMail.mockRejectedValue({ statusCode: 404, message: 'Not Found' }),
      'This credit was not found, or resending the mail is switched off.',
      'text-dfxRed-100',
    ],
    [
      'an accepted order',
      () => mockResendUnassignedTxMail.mockResolvedValue(undefined),
      'The mail will be sent shortly.',
      'text-dfxBlue-800',
    ],
  ])('shows the outcome of %s next to the error when the reload fails', async (_, setUp, text, colour) => {
    setUp();
    mockGetUnassignedBankTx
      .mockResolvedValueOnce([baseEntry({ id: 42, ...BOUND })])
      .mockRejectedValueOnce(new Error('Reload failed'));
    render(<ComplianceBankTxUnassignedScreen />);
    await waitFor(() => expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument());

    await confirmResend();

    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('Reload failed'));
    const line = screen.getByTestId('resend-feedback');
    expect(line).toHaveTextContent(`Bank transaction 42: ${text}`);
    expect(line.className).toContain(colour);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it.each([
    ['an error', new Error('Network down'), 'Network down'],
    ['an API error of another status', { statusCode: 502, message: 'Bad gateway' }, 'Bad gateway'],
    ['a plain value', 'boom', 'boom'],
    ['nothing', undefined, 'undefined'],
  ])('shows the text of %s it does not know', async (_, failure, text) => {
    mockResendUnassignedTxMail.mockRejectedValue(failure);
    await renderWithData([baseEntry({ id: 42, ...BOUND })]);

    await confirmResend();

    await waitFor(() => expect(screen.getByTestId('resend-feedback')).toHaveTextContent(text));
  });
});

describe('ComplianceBankTxUnassignedScreen with the preview of an assignment', () => {
  const SUGGESTION = { buyCandidateId: 7, buyCandidateReason: 'BankUsage' };
  const REASON = 'The remittance info contains the bank usage of this route.';
  const STILL_LISTED =
    'Nothing was saved: the assignment changed since the check. Look at the new check and confirm again.';
  const ASSIGNED_MEANWHILE = 'Nothing was saved: the credit was assigned meanwhile.';

  // The API's answer for a credit of 100.5 EUR to buy route 7 of customer 8801.
  function buyPreview(overrides: Record<string, unknown> = {}) {
    return {
      type: 'BuyCrypto',
      bankTx: { id: 42, amount: 100.5, currency: 'EUR', name: 'Alice Example', type: 'Pending' },
      buy: { id: 7, active: true, bankUsage: 'AAAA-1111-BBBB', asset: { name: 'USDC', blockchain: 'Ethereum' } },
      customer: { id: 8801, name: 'Alice Example', kycLevel: 50, status: 'Active' },
      effects: ['TransactionCreated', 'AmlCheck'],
      warnings: [],
      refusals: [],
      previewToken: 'token-1',
      ...overrides,
    };
  }

  function typePreview(overrides: Record<string, unknown> = {}) {
    return buyPreview({
      type: 'Internal',
      buy: undefined,
      customer: undefined,
      effects: ['TypeSet'],
      previewToken: 'token-2',
      ...overrides,
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockExtraCapabilities = {};
    mockSessionRole = UserRole.ADMIN;
    mockGetAssignmentPreview.mockResolvedValue(buyPreview());
    mockAssignBankTx.mockResolvedValue(undefined);
  });

  async function checkBuyId(buyId: string): Promise<void> {
    await selectType('BuyCrypto');
    fireEvent.change(await screen.findByTestId('buyId-input'), { target: { value: buyId } });
    fireEvent.click(screen.getByRole('button', { name: 'Check assignment' }));
  }

  async function openAndCheck(buyId = '7'): Promise<void> {
    await openAssignForm();
    await checkBuyId(buyId);
  }

  async function confirmSave(): Promise<void> {
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Dialog Save' }));
  }

  function expectNothingToSave(): void {
    expect(screen.queryByTestId('assignment-preview')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(mockAssignBankTx).not.toHaveBeenCalled();
  }

  it('shows the suggestion with its reason and neither selects, checks nor saves it by itself', async () => {
    await renderWithData([{ ...baseEntry(), ...SUGGESTION }]);
    await openAssignForm();

    const suggestion = screen.getByTestId('buy-suggestion');
    expect(suggestion).toHaveTextContent('Suggested buy route: buy ID 7');
    expect(suggestion).toHaveTextContent(REASON);
    expect(screen.getByTestId('type-trigger')).toHaveTextContent('Select...');
    expect(screen.queryByTestId('buyId-input')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check assignment' })).toBeDisabled();
    expect(mockGetAssignmentPreview).not.toHaveBeenCalled();
    expectNothingToSave();
  });

  it.each([
    ['an unknown reason', 'SomethingNew'],
    ['no reason', undefined],
  ])('shows a suggestion with %s without stating one', async (_, buyCandidateReason) => {
    await renderWithData([{ ...baseEntry(), ...SUGGESTION, buyCandidateReason }]);
    await openAssignForm();

    expect(screen.getByTestId('buy-suggestion')).toHaveTextContent(
      /^Suggested buy route: buy ID 7Use this suggestion$/,
    );
  });

  it('shows no suggestion for a credit without one', async () => {
    await renderWithData([baseEntry()]);
    await openAssignForm();

    expect(screen.queryByTestId('buy-suggestion')).not.toBeInTheDocument();
  });

  it('takes the suggestion over on click, checks it, and saves exactly what the confirmation showed', async () => {
    await renderWithData([{ ...baseEntry(), ...SUGGESTION }]);
    await openAssignForm();

    fireEvent.click(screen.getByRole('button', { name: 'Use this suggestion' }));

    expect(await screen.findByTestId('assignment-preview')).toBeInTheDocument();
    expect(mockGetAssignmentPreview).toHaveBeenCalledWith(42, 'BuyCrypto', 7);
    expect(screen.getByTestId('type-trigger')).toHaveTextContent('BuyCrypto');
    expect((screen.getByTestId('buyId-input') as HTMLInputElement).value).toBe('7');
    expect(mockAssignBankTx).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('dialog', { name: 'Save this assignment?' })).toHaveTextContent(
      'On saving, 100.5 EUR of bank transaction 42 go to customer #8801 (Alice Example) on buy route 7 (USDC, Ethereum): the transaction of the customer is created, the AML check of the payment follows.',
    );
    expect(mockAssignBankTx).not.toHaveBeenCalled();

    mockGetUnassignedBankTx.mockResolvedValue([]);
    fireEvent.click(screen.getByRole('button', { name: 'Dialog Save' }));

    await waitFor(() => expect(screen.getByText('No unassigned bank transactions')).toBeInTheDocument());
    expect(mockAssignBankTx).toHaveBeenCalledTimes(1);
    expect(mockAssignBankTx).toHaveBeenCalledWith(42, { type: 'BuyCrypto', buyId: 7, previewToken: 'token-1' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByTestId('assign-notice')).not.toBeInTheDocument();
  });

  it('checks a typed buy ID and opens the customer of the preview', async () => {
    await renderWithData([baseEntry()]);
    await openAndCheck('7');

    const customer = within(await screen.findByRole('region', { name: 'Customer' }));
    expect(mockGetAssignmentPreview).toHaveBeenCalledWith(42, 'BuyCrypto', 7);
    fireEvent.click(customer.getByRole('button', { name: 'Customer #8801' }));
    expect(mockNavigate).toHaveBeenCalledWith('/compliance/user/8801');
  });

  it('checks a type without a route without a buy ID and saves it without one', async () => {
    mockGetAssignmentPreview.mockResolvedValue(typePreview());
    await renderWithData([baseEntry()]);
    await openAssignForm();
    await selectType('Internal');
    expect(screen.queryByTestId('buyId-input')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Check assignment' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(mockGetAssignmentPreview).toHaveBeenCalledWith(42, 'Internal', undefined);
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'On saving, bank transaction 42 over 100.5 EUR gets the type Internal: the type of the bank transaction is set.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Dialog Save' }));

    await waitFor(() =>
      expect(mockAssignBankTx).toHaveBeenCalledWith(42, { type: 'Internal', previewToken: 'token-2' }),
    );
  });

  it.each(['12.5', '9007199254740992'])('refuses the buy ID %s before asking the API', async (buyId) => {
    await renderWithData([baseEntry()]);
    await openAndCheck(buyId);

    expect(screen.getByTestId('error-hint')).toHaveTextContent('Buy ID must be a whole number');
    expect(mockGetAssignmentPreview).not.toHaveBeenCalled();
    expectNothingToSave();
  });

  it('needs a buy ID before a buy route can be checked', async () => {
    await renderWithData([baseEntry()]);
    await openAssignForm();
    await selectType('BuyCrypto');

    expect(await screen.findByTestId('buyId-input')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check assignment' })).toBeDisabled();
  });

  it.each([
    ['BuyRouteUnknown', 'There is no buy route with this ID.'],
    ['AlreadyAssigned', 'This bank transaction is already assigned.'],
    ['SomethingNew', 'The server refuses it with SomethingNew.'],
  ])('blocks saving on the refusal %s and says why', async (code, text) => {
    // also with a token: the refusal alone blocks
    mockGetAssignmentPreview.mockResolvedValue(buyPreview({ refusals: [code] }));
    await renderWithData([baseEntry()]);
    await openAndCheck();

    expect(await screen.findByTestId('assignment-refusals')).toHaveTextContent(text);
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([undefined, ''])('blocks saving when the preview carries the token %p', async (previewToken) => {
    mockGetAssignmentPreview.mockResolvedValue(buyPreview({ previewToken }));
    await renderWithData([baseEntry()]);
    await openAndCheck();

    expect(await screen.findByTestId('assignment-refusals')).toHaveTextContent(
      'The answer of the check is incomplete. Check the assignment again.',
    );
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['another bank transaction', buyPreview({ bankTx: { id: 43, amount: 100.5, currency: 'EUR' } })],
    ['no amount', buyPreview({ bankTx: { id: 42, currency: 'EUR' } })],
    ['no currency', buyPreview({ bankTx: { id: 42, amount: 100.5 } })],
    ['another type', typePreview()],
    [
      'another buy route',
      buyPreview({ buy: { id: 8, active: true, bankUsage: 'X', asset: { name: 'USDC', blockchain: 'Ethereum' } } }),
    ],
    ['no customer', buyPreview({ customer: undefined })],
    ['no route', buyPreview({ buy: undefined })],
    ['a route without its asset', buyPreview({ buy: { id: 7, active: true, bankUsage: 'X' } })],
    ['no list of refusals', buyPreview({ refusals: undefined })],
    ['a warning that is no code', buyPreview({ warnings: [{ code: 'AccountBlocked' }] })],
  ])('counts an answer with %s as a failed check, and allows a new one', async (_, answer) => {
    mockGetAssignmentPreview.mockResolvedValueOnce(answer);
    await renderWithData([baseEntry()]);
    await openAndCheck();

    const failed = await screen.findByTestId('assignment-check-failed');
    expect(failed).toHaveTextContent('The assignment could not be checked, so it cannot be saved. Try again.');
    expect(failed).toHaveTextContent('The answer of the check does not fit this assignment.');
    expectNothingToSave();

    const check = screen.getByRole('button', { name: 'Check assignment' });
    expect(check).not.toBeDisabled();
    fireEvent.click(check);
    expect(await screen.findByTestId('assignment-preview')).toBeInTheDocument();
  });

  it('shows every warning in the preview and again in the confirmation, and still allows saving', async () => {
    mockGetAssignmentPreview.mockResolvedValue(buyPreview({ warnings: ['BoundToOtherAccount', 'SomethingNew'] }));
    await renderWithData([baseEntry()]);
    await openAndCheck();

    const texts = ['This credit is bound to another customer.', 'The server warns about SomethingNew.'];
    const inPreview = within(await screen.findByTestId('assignment-preview')).getByTestId('assignment-warnings');
    texts.forEach((text) => expect(inPreview).toHaveTextContent(text));

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const inDialog = within(screen.getByRole('dialog')).getByTestId('assignment-warnings');
    texts.forEach((text) => expect(inDialog).toHaveTextContent(text));
  });

  it.each([
    ['an error', new Error('Network down'), 'Network down'],
    ['an API refusal', { statusCode: 404, message: 'BankTx not found' }, 'BankTx not found'],
  ])('blocks saving when the check fails with %s, and allows a new check', async (_, failure, text) => {
    mockGetAssignmentPreview.mockRejectedValueOnce(failure);
    await renderWithData([baseEntry()]);
    await openAndCheck();

    const failed = await screen.findByTestId('assignment-check-failed');
    expect(failed).toHaveTextContent('The assignment could not be checked, so it cannot be saved. Try again.');
    expect(failed).toHaveTextContent(text);
    expectNothingToSave();

    fireEvent.click(screen.getByRole('button', { name: 'Check assignment' }));
    expect(await screen.findByTestId('assignment-preview')).toBeInTheDocument();
    expect(screen.queryByTestId('assignment-check-failed')).not.toBeInTheDocument();
  });

  it('discards the preview on every edit, also when the old value comes back', async () => {
    await renderWithData([baseEntry()]);
    await openAndCheck();
    expect(await screen.findByTestId('assignment-preview')).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('buyId-input'), { target: { value: '70' } });
    await waitFor(() => expectNothingToSave());
    fireEvent.change(screen.getByTestId('buyId-input'), { target: { value: '7' } });
    expectNothingToSave();

    fireEvent.click(screen.getByRole('button', { name: 'Check assignment' }));
    expect(await screen.findByTestId('assignment-preview')).toBeInTheDocument();
    await selectType('Internal');
    await waitFor(() => expectNothingToSave());
  });

  it('ignores the late answer of a check an edit replaced', async () => {
    const late = createDeferred<unknown>();
    mockGetAssignmentPreview.mockReturnValueOnce(late.promise);
    await renderWithData([baseEntry()]);
    await openAndCheck();
    expect(screen.getByRole('button', { name: 'Check assignment' })).toBeDisabled();

    fireEvent.change(screen.getByTestId('buyId-input'), { target: { value: '8' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Check assignment' })).not.toBeDisabled());
    await act(async () => late.resolve(buyPreview()));

    expectNothingToSave();
  });

  it('forgets the preview when the form closes or another row opens', async () => {
    await renderWithData([baseEntry({ id: 42 }), baseEntry({ id: 43 })]);
    await openAndCheck();
    expect(await screen.findByTestId('assignment-preview')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Assign' }));
    await waitFor(() => expectNothingToSave());

    mockGetAssignmentPreview.mockResolvedValue(buyPreview({ bankTx: { id: 43, amount: 100.5, currency: 'EUR' } }));
    await checkBuyId('7');
    expect(await screen.findByTestId('assignment-preview')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expectNothingToSave();
  });

  it('saves nothing when the confirmation is cancelled and keeps the preview', async () => {
    await renderWithData([baseEntry()]);
    await openAndCheck();
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dialog cancel' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('assignment-preview')).toBeInTheDocument();
    expect(mockAssignBankTx).not.toHaveBeenCalled();
  });

  it('locks the dialog and the rows while the save runs', async () => {
    const save = createDeferred<void>();
    mockAssignBankTx.mockReturnValue(save.promise);
    await renderWithData([baseEntry()]);
    await openAndCheck();
    await confirmSave();

    await waitFor(() => expect(screen.getByRole('dialog')).toHaveAttribute('data-loading', 'true'));
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Check assignment' })).toBeDisabled();

    save.resolve(undefined);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Assign' })).not.toBeDisabled());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('checks a changed assignment again after a 409 and saves only after a new confirmation', async () => {
    mockAssignBankTx.mockRejectedValueOnce({ statusCode: 409, message: 'any text' });
    await renderWithData([{ ...baseEntry(), ...SUGGESTION }]);
    await openAndCheck();
    await screen.findByTestId('assignment-preview');
    mockGetAssignmentPreview.mockResolvedValue(
      buyPreview({ customer: { id: 9902, kycLevel: 20, status: 'Active' }, previewToken: 'token-3' }),
    );
    await confirmSave();

    await waitFor(() => expect(screen.getByTestId('assign-notice')).toHaveTextContent(STILL_LISTED));
    expect(await screen.findByRole('button', { name: 'Customer #9902' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockGetUnassignedBankTx).toHaveBeenCalledTimes(2);
    expect(mockGetAssignmentPreview).toHaveBeenCalledTimes(2);
    expect(mockAssignBankTx).toHaveBeenCalledTimes(1);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled());
    await confirmSave();
    await waitFor(() =>
      expect(mockAssignBankTx).toHaveBeenLastCalledWith(42, {
        type: 'BuyCrypto',
        buyId: 7,
        previewToken: 'token-3',
      }),
    );
    await waitFor(() => expect(screen.queryByTestId('assign-notice')).not.toBeInTheDocument());
  });

  it.each([
    ['taking the suggestion over', () => fireEvent.click(screen.getByRole('button', { name: 'Use this suggestion' }))],
    ['a new check', () => fireEvent.click(screen.getByRole('button', { name: 'Check assignment' }))],
    ['an edit', () => fireEvent.change(screen.getByTestId('buyId-input'), { target: { value: '8' } })],
  ])('clears the notice of the refused save on %s', async (_, goOn) => {
    mockAssignBankTx.mockRejectedValueOnce({ statusCode: 409, message: 'any text' });
    await renderWithData([{ ...baseEntry(), ...SUGGESTION }]);
    await openAndCheck();
    await confirmSave();
    await waitFor(() => expect(screen.getByTestId('assign-notice')).toHaveTextContent(STILL_LISTED));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Check assignment' })).not.toBeDisabled());

    goOn();

    await waitFor(() => expect(screen.queryByTestId('assign-notice')).not.toBeInTheDocument());
  });

  it('keeps the notice of the refused save when an edit stops the check that follows it', async () => {
    const recheck = createDeferred<unknown>();
    mockAssignBankTx.mockRejectedValueOnce({ statusCode: 409, message: 'any text' });
    mockGetAssignmentPreview.mockResolvedValueOnce(buyPreview()).mockReturnValueOnce(recheck.promise);
    await renderWithData([baseEntry()]);
    await openAndCheck();
    await confirmSave();
    await waitFor(() => expect(mockGetAssignmentPreview).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('assign-notice')).toHaveTextContent(STILL_LISTED);

    fireEvent.change(screen.getByTestId('buyId-input'), { target: { value: '8' } });
    await act(async () => recheck.resolve(buyPreview()));

    expect(screen.getByTestId('assign-notice')).toHaveTextContent(STILL_LISTED);
    expect(screen.queryByTestId('assignment-preview')).not.toBeInTheDocument();
    expect(mockAssignBankTx).toHaveBeenCalledTimes(1);
  });

  it('makes the list and the form inert while the confirmation is open', async () => {
    await renderWithData([baseEntry()]);
    await openAndCheck();
    const save = await screen.findByRole('button', { name: 'Save' });
    const list = screen.getByRole('table').parentElement;
    expect(list).not.toHaveAttribute('inert');

    fireEvent.click(save);
    expect(list).toHaveAttribute('inert');
    expect(list).toContainElement(screen.getByRole('button', { name: 'Check assignment' }));
    expect(list).not.toContainElement(screen.getByRole('dialog'));

    fireEvent.click(screen.getByRole('button', { name: 'Dialog cancel' }));
    expect(list).not.toHaveAttribute('inert');
  });

  it.each([
    ['a refusal', { refusals: ['AlreadyAssigned'], previewToken: undefined }],
    ['no token', { previewToken: undefined }],
    ['a new token', { previewToken: 'token-3' }],
  ])('ends the confirmation when another check begins, also one that answers %s', async (_, answer) => {
    const second = createDeferred<unknown>();
    mockGetAssignmentPreview.mockResolvedValueOnce(buyPreview()).mockReturnValueOnce(second.promise);
    await renderWithData([baseEntry()]);
    await openAndCheck();
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    const confirmFirst = mockOnConfirm;

    // fireEvent reaches the form although it is inert
    fireEvent.click(screen.getByRole('button', { name: 'Check assignment' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await act(async () => confirmFirst());

    await act(async () => second.resolve(buyPreview(answer)));
    expect(screen.getByTestId('assignment-preview')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await act(async () => confirmFirst());

    expect(mockAssignBankTx).not.toHaveBeenCalled();
  });

  it('sends nothing for a confirmation an edit discarded', async () => {
    await renderWithData([baseEntry()]);
    await openAndCheck();
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    const confirmFirst = mockOnConfirm;

    fireEvent.change(screen.getByTestId('buyId-input'), { target: { value: '8' } });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await act(async () => confirmFirst());

    expectNothingToSave();
  });

  const CHANGES: [string, () => void][] = [
    ['the session becomes one of Support', () => (mockSessionRole = UserRole.SUPPORT)],
    ['the preview is no longer granted', () => (mockExtraCapabilities = { canPreviewBankTxAssignment: false })],
    ['the assignment is no longer granted', () => (mockExtraCapabilities = { canAssignBankTx: false })],
    ['another admin signs in', () => (mockSession = 'session-2')],
  ];

  it.each(CHANGES)('discards the check and its confirmation and sends nothing when %s', async (_, change) => {
    const view = await renderWithData([baseEntry()]);
    await openAndCheck();
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('customer #8801');
    const confirmBefore = mockOnConfirm;

    change();
    view.rerender(<ComplianceBankTxUnassignedScreen />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText(/8801/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('type-dropdown')).not.toBeInTheDocument();
    await act(async () => confirmBefore());
    expectNothingToSave();

    // the check stays discarded when the earlier session and its grant come back
    mockSessionRole = UserRole.ADMIN;
    mockExtraCapabilities = {};
    mockSession = 'session-1';
    view.rerender(<ComplianceBankTxUnassignedScreen />);
    await openAssignForm();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expectNothingToSave();
  });

  it('ignores the answer of a check of the session before', async () => {
    const late = createDeferred<unknown>();
    mockGetAssignmentPreview.mockReturnValueOnce(late.promise);
    const view = await renderWithData([baseEntry()]);
    await openAndCheck();

    mockSession = 'session-2';
    view.rerender(<ComplianceBankTxUnassignedScreen />);
    await openAssignForm();
    await act(async () => late.resolve(buyPreview()));

    expectNothingToSave();
  });

  it('reloads the list after a save of the session before, without touching the form open now', async () => {
    const save = createDeferred<void>();
    mockAssignBankTx.mockReturnValue(save.promise);
    const view = await renderWithData([baseEntry()]);
    await openAndCheck();
    await confirmSave();

    mockSession = 'session-2';
    view.rerender(<ComplianceBankTxUnassignedScreen />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // no second save overlaps the running one
    expect(screen.getByRole('button', { name: 'Assign' })).toBeDisabled();

    await act(async () => save.resolve(undefined));
    expect(mockGetUnassignedBankTx).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Assign' })).not.toBeDisabled();
  });

  it.each([
    ['a 409', { statusCode: 409, message: 'any text' }],
    ['an error', new Error('Network down')],
  ])('shows nothing of %s that answers a save of the session before', async (_, failure) => {
    const save = createDeferred<void>();
    mockAssignBankTx.mockReturnValue(save.promise);
    const view = await renderWithData([baseEntry()]);
    await openAndCheck();
    await confirmSave();

    mockSession = 'session-2';
    view.rerender(<ComplianceBankTxUnassignedScreen />);
    await act(async () => save.reject(failure as Error));

    expect(screen.getByRole('button', { name: 'Assign' })).not.toBeDisabled();
    expect(screen.queryByTestId('assign-notice')).not.toBeInTheDocument();
    await openAssignForm();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(mockGetAssignmentPreview).toHaveBeenCalledTimes(1);
  });

  it('starts no new check when the session changes while the list reloads after a 409', async () => {
    const reload = createDeferred<UnassignedBankTxFixture[]>();
    mockAssignBankTx.mockRejectedValue({ statusCode: 409, message: 'any text' });
    const view = await renderWithData([baseEntry()]);
    await openAndCheck();
    mockGetUnassignedBankTx.mockReturnValue(reload.promise);
    await confirmSave();
    await waitFor(() => expect(mockGetUnassignedBankTx).toHaveBeenCalledTimes(2));

    mockSession = 'session-2';
    view.rerender(<ComplianceBankTxUnassignedScreen />);
    await act(async () => reload.resolve([baseEntry()]));

    expect(screen.queryByTestId('assign-notice')).not.toBeInTheDocument();
    expect(mockGetAssignmentPreview).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Assign' })).not.toBeDisabled();
  });

  it('sends no assignment as typed once the API previews it', async () => {
    mockExtraCapabilities = WITHOUT_PREVIEW;
    const view = await renderWithData([baseEntry()]);
    await openAssignForm();
    await selectType('Internal');
    const saveAsTyped = mockOnClick.Save;

    mockExtraCapabilities = {};
    view.rerender(<ComplianceBankTxUnassignedScreen />);
    expect(screen.getByRole('button', { name: 'Check assignment' })).toBeInTheDocument();
    await act(async () => saveAsTyped());

    expectNothingToSave();
  });

  it('says that another admin assigned the credit when the reloaded list no longer holds it', async () => {
    mockAssignBankTx.mockRejectedValue({ statusCode: 409, message: 'any text' });
    await renderWithData([baseEntry({ id: 42 }), baseEntry({ id: 43 })]);
    await openAndCheck();
    mockGetUnassignedBankTx.mockResolvedValue([baseEntry({ id: 43 })]);
    await confirmSave();

    await waitFor(() =>
      expect(screen.getByTestId('assign-notice')).toHaveTextContent(`Bank transaction 42: ${ASSIGNED_MEANWHILE}`),
    );
    expect(screen.queryByTestId('type-dropdown')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockGetAssignmentPreview).toHaveBeenCalledTimes(1);

    // the next form starts without it
    await waitFor(() => expect(screen.getByRole('button', { name: 'Assign' })).not.toBeDisabled());
    await openAssignForm();
    expect(screen.queryByTestId('assign-notice')).not.toBeInTheDocument();
  });

  it('says that nothing was saved next to the error when the list cannot be reloaded after a 409', async () => {
    mockAssignBankTx.mockRejectedValue({ statusCode: 409, message: 'any text' });
    await renderWithData([baseEntry()]);
    await openAndCheck();
    mockGetUnassignedBankTx.mockRejectedValue(new Error('Reload failed'));
    await confirmSave();

    await waitFor(() => expect(screen.getByTestId('assign-notice')).toBeInTheDocument());
    expect(screen.getByTestId('assign-notice')).toHaveTextContent(
      /^Bank transaction 42: Nothing was saved: the assignment changed since the check\.$/,
    );
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Reload failed');
    expect(mockGetAssignmentPreview).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['an API error', { statusCode: 500, message: 'Internal server error' }, 'Internal server error'],
    ['an error', new Error('Network down'), 'Network down'],
    ['nothing', undefined, 'undefined'],
  ])('uses up the preview when the save fails with %s, without saying nothing was saved', async (_, failure, text) => {
    mockAssignBankTx.mockRejectedValue(failure);
    await renderWithData([baseEntry()]);
    await openAndCheck();
    await confirmSave();

    await waitFor(() =>
      expect(screen.getByTestId('error-hint')).toHaveTextContent(
        `The server did not confirm the assignment. Check it again before you save. ${text}`,
      ),
    );
    expect(screen.queryByTestId('assignment-preview')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('assign-notice')).not.toBeInTheDocument();
    expect((screen.getByTestId('buyId-input') as HTMLInputElement).value).toBe('7');
    expect(mockGetUnassignedBankTx).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['leaves it out', undefined],
    ['denies it', false],
    ['sends no boolean', 'true'],
  ])('keeps the plain form without a suggestion or a check when the API %s', async (_, granted) => {
    mockExtraCapabilities = { canPreviewBankTxAssignment: granted };
    await renderWithData([{ ...baseEntry(), ...SUGGESTION }]);
    await openAssignForm();

    expect(screen.queryByTestId('buy-suggestion')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check assignment' })).not.toBeInTheDocument();
    await selectType('BuyCrypto');
    fireEvent.change(screen.getByTestId('buyId-input'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockAssignBankTx).toHaveBeenCalledWith(42, { type: 'BuyCrypto', buyId: 7 }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockGetAssignmentPreview).not.toHaveBeenCalled();
  });

  it.each([UserRole.SUPPORT, UserRole.COMPLIANCE])(
    'offers %s neither a suggestion nor an assignment, also when only the preview were granted',
    async (role) => {
      mockSessionRole = role;
      mockExtraCapabilities = { canPreviewBankTxAssignment: true };
      await renderWithData([{ ...baseEntry(), ...SUGGESTION }]);

      expect(screen.getByText('Alice Example')).toBeInTheDocument();
      expect(screen.queryByText(/Suggested buy route/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument();
      expect(mockGetAssignmentPreview).not.toHaveBeenCalled();
    },
  );
});
