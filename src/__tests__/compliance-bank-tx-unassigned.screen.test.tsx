// Unit tests for ComplianceBankTxUnassignedScreen: load/error/empty states, DBIT highlight,
// admin-only assign form, single-row expansion, save validation, and reload-on-success. Staff never assign a customer's
// payment to a buy route here (the customer confirms it through the unassigned-transaction mail), so neither a buy
// suggestion nor a staff buy assignment shows, also when an older API still sends them.

let mockSessionRole = 'Admin';
// Fields an older API may still send in the session's capabilities (canAssignBankTxToBuy of the removed assignment).
let mockExtraCapabilities: Record<string, unknown> = {};
const mockGetUnassignedBankTx = jest.fn();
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
    }) => (
      <button type="button" onClick={onClick} disabled={disabled || isLoading}>
        {label}
      </button>
    ),
    StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    StyledLoadingSpinner: ({ size }: { size?: string }) => <div data-testid="loading-spinner" data-size={size} />,
    SpinnerSize: { SM: 'sm', LG: 'lg' },
    StyledButtonWidth: { FULL: 'full', MIN: 'min' },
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
    onConfirm,
    onCancel,
  }: {
    isOpen: boolean;
    title?: string;
    message: string;
    confirmLabel?: string;
    isLoading?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
  }) =>
    isOpen ? (
      <div role="dialog" aria-label={title} data-loading={String(!!isLoading)}>
        <p>{message}</p>
        <button type="button" onClick={onCancel}>
          Dialog cancel
        </button>
        <button type="button" onClick={onConfirm}>
          Dialog {confirmLabel}
        </button>
      </div>
    ) : null,
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

// The API's answer for the session (capabilities of GET /v2/user), standing in for the role of mockSessionRole.
jest.mock('src/contexts/session-user.context', () => {
  const { staffCapabilitiesForRole } = jest.requireActual('src/__fixtures__/staff-capabilities');
  return {
    useSessionUser: () => ({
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

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { UserRole } from '@dfx.swiss/react';
import ComplianceBankTxUnassignedScreen from 'src/screens/compliance-bank-tx-unassigned.screen';
import { formatSwissDate } from 'src/util/utils';

beforeEach(() => {
  mockExtraCapabilities = {};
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

async function renderWithData(entries: UnassignedBankTxFixture[]): Promise<void> {
  mockGetUnassignedBankTx.mockResolvedValue(entries);
  render(<ComplianceBankTxUnassignedScreen />);
  await waitFor(() => {
    expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
  });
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
    mockExtraCapabilities = { canAssignBankTxToBuy: true };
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
