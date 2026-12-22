// Unit tests for ComplianceBankTxUnassignedScreen: load/error/empty states, DBIT highlight,
// admin-only assign form, single-row expansion, save validation, and reload-on-success.

let mockSessionRole = 'Admin';
// The API's switch bankTxStaffAssignment as the session's capabilities carry it (canAssignBankTxToBuy).
const mockSwitch = { staffAssign: false };
const mockGetUnassignedBankTx = jest.fn();
const mockAssignBankTx = jest.fn();
const mockAssignBankTxToBuy = jest.fn();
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
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));

// The API's answer for the session (capabilities of GET /v2/user), standing in for the role of mockSessionRole.
jest.mock('src/contexts/session-user.context', () => {
  const { staffCapabilitiesForRole } = jest.requireActual('src/__fixtures__/staff-capabilities');
  return {
    useSessionUser: () => {
      const capabilities = staffCapabilitiesForRole(mockSessionRole);
      return {
        user: {
          capabilities: {
            ...capabilities,
            canAssignBankTxToBuy: capabilities.canAssignBankTxToBuy && mockSwitch.staffAssign,
          },
        },
      };
    },
  };
});

jest.mock('src/hooks/guard.hook', () => ({
  useSupportStaffGuard: (...args: unknown[]) => mockUseSupportStaffGuard(...args),
}));

jest.mock('src/hooks/bank-tx-assignment.hook', () => ({
  useBankTxAssignment: () => ({
    getUnassignedBankTx: mockGetUnassignedBankTx,
    assignBankTx: mockAssignBankTx,
    assignBankTxToBuy: mockAssignBankTxToBuy,
  }),
  AssignableBankTxTypes: ['Internal', 'BuyCrypto', 'BuyFiat'],
}));

const mockSearch = jest.fn();
const mockGetUserData = jest.fn();
jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({ search: mockSearch, getUserData: mockGetUserData }),
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

let mockLayoutOptions: unknown;
jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => {
    mockLayoutOptions = options;
  },
}));

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UserRole } from '@dfx.swiss/react';
import ComplianceBankTxUnassignedScreen from 'src/screens/compliance-bank-tx-unassigned.screen';

// The tests outside 'switch bankTxStaffAssignment on' run with the API's switch off (the assignment as it was before).
beforeEach(() => {
  mockSwitch.staffAssign = false;
});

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
  buyCandidateId?: number;
  buyCandidateUserDataId?: number;
  buyCandidateReason?: 'Code' | 'Iban' | 'IbanNearCode';
  buyCandidateRoutes?: { id: number; assetName?: string; blockchain?: string; bankUsage: string }[];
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
    buyCandidateId: 7,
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
        buyCandidateId: undefined,
        creditDebitIndicator: undefined,
      }),
    ]);

    const row = screen.getByText('99').closest('tr');
    expect(row).not.toBeNull();
    if (row) {
      const cells = row.querySelectorAll('td');
      // booking date, direction, sender (name over IBAN), remittance, buy candidate
      expect(cells[1].textContent).toBe('-');
      expect(cells[3].textContent).toBe('-');
      expect(cells[4].textContent).toBe('--');
      expect(cells[5].textContent).toBe('-');
      expect(cells[7].textContent).toBe('-');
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

  it('shows neither reason nor customer link of a suggestion while the switch is off', async () => {
    await renderWithData([baseEntry({ buyCandidateUserDataId: 447637, buyCandidateReason: 'Iban' })]);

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

  it('opens the assign form with type select and buy-id field prefilled from buyCandidateId', async () => {
    await renderWithData([baseEntry({ buyCandidateId: 7 })]);
    await openAssignForm();

    expect(screen.getByTestId('type-dropdown')).toBeInTheDocument();
    const buyIdInput = screen.getByTestId('buyId-input') as HTMLInputElement;
    expect(buyIdInput.value).toBe('7');
  });

  it('opens the assign form with an empty buy-id when buyCandidateId is missing', async () => {
    await renderWithData([baseEntry({ buyCandidateId: undefined })]);
    await openAssignForm();

    const buyIdInput = screen.getByTestId('buyId-input') as HTMLInputElement;
    expect(buyIdInput.value).toBe('');
  });

  it('keeps only one assign form open at a time', async () => {
    await renderWithData([
      baseEntry({ id: 1, name: 'First', buyCandidateId: 1 }),
      baseEntry({ id: 2, name: 'Second', buyCandidateId: 2 }),
    ]);

    await openAssignForm(0);
    expect(screen.getAllByTestId('type-dropdown')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();

    // Second row still shows Assign; opening it closes the first form
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }));
    await waitFor(() => {
      expect(screen.getAllByTestId('type-dropdown')).toHaveLength(1);
    });
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);

    const buyIdInput = screen.getByTestId('buyId-input') as HTMLInputElement;
    expect(buyIdInput.value).toBe('2');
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
    await renderWithData([baseEntry({ buyCandidateId: undefined })]);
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
    await renderWithData([baseEntry({ id: 42, buyCandidateId: 7 })]);
    await openAssignForm();
    await selectType('BuyCrypto');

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
    const entries = [
      baseEntry({ id: 1, name: 'First', buyCandidateId: 1 }),
      baseEntry({ id: 2, name: 'Second', buyCandidateId: 2 }),
    ];
    mockAssignBankTx.mockReturnValue(assignDeferred.promise);
    mockGetUnassignedBankTx.mockResolvedValueOnce(entries).mockReturnValueOnce(reloadDeferred.promise);

    render(<ComplianceBankTxUnassignedScreen />);
    await waitFor(() => {
      expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
    });
    await openAssignForm(0);
    await selectType('BuyCrypto');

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
    await renderWithData([baseEntry({ id: 42, buyCandidateId: undefined })]);
    await openAssignForm();
    await selectType('Internal');

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mockAssignBankTx).toHaveBeenCalledWith(42, { type: 'Internal' });
    });
  });

  it('keeps the form open with the input retained when assign fails', async () => {
    mockAssignBankTx.mockRejectedValue(new Error('Assign failed'));
    await renderWithData([baseEntry({ buyCandidateId: undefined })]);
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
    await renderWithData([baseEntry({ buyCandidateId: undefined })]);
    await openAssignForm();
    await selectType('Internal');

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('server-down');
    });
  });

  it('rejects a non-integer buy id with a whole-number message and does not call assignBankTx', async () => {
    await renderWithData([baseEntry({ buyCandidateId: undefined })]);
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
    await renderWithData([baseEntry({ buyCandidateId: undefined })]);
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

describe('ComplianceBankTxUnassignedScreen with the API switch bankTxStaffAssignment on', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSwitch.staffAssign = true;
    mockSessionRole = UserRole.SUPPORT;
    mockGetUnassignedBankTx.mockResolvedValue([]);
    mockAssignBankTx.mockResolvedValue(undefined);
    mockAssignBankTxToBuy.mockResolvedValue(undefined);
  });

  it.each([UserRole.SUPPORT, UserRole.COMPLIANCE, UserRole.ADMIN])(
    'shows the Assign column and button for %s',
    async (role) => {
      mockSessionRole = role;
      await renderWithData([baseEntry()]);

      expect(screen.getByRole('columnheader', { name: 'Assign' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Assign' })).toBeInTheDocument();
    },
  );

  it.each([UserRole.MARKETING, 'User', undefined])('hides the Assign column for the role %s', async (role) => {
    mockSessionRole = role as string;
    await renderWithData([baseEntry()]);

    expect(screen.queryByRole('columnheader', { name: 'Assign' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument();
  });

  it('pre-fills BuyCrypto and the suggested route, shows the reason and links the customer', async () => {
    await renderWithData([
      baseEntry({
        id: 227507,
        buyCandidateId: 1018324,
        buyCandidateUserDataId: 447637,
        buyCandidateReason: 'IbanNearCode',
      }),
    ]);

    expect(screen.getByText('Sender IBAN, similar code')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Customer #447637' }));
    expect(mockNavigate).toHaveBeenCalledWith('/compliance/user/447637');

    await openAssignForm();
    expect(screen.getByTestId('type-trigger')).toHaveTextContent('BuyCrypto');
    expect((screen.getByTestId('buyId-input') as HTMLInputElement).value).toBe('1018324');
    // a suggestion is never saved on its own
    expect(mockAssignBankTxToBuy).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled();
  });

  it('shows the customer of an ambiguous IBAN match without a route and leaves the buy id empty', async () => {
    await renderWithData([
      baseEntry({ buyCandidateId: undefined, buyCandidateUserDataId: 447637, buyCandidateReason: 'Iban' }),
    ]);

    expect(screen.getByText('Sender IBAN')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Customer #447637' })).toBeInTheDocument();

    await openAssignForm();
    expect(screen.getByTestId('type-trigger')).toHaveTextContent('BuyCrypto');
    expect((screen.getByTestId('buyId-input') as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('labels a route found by the code in the reference', async () => {
    await renderWithData([baseEntry({ buyCandidateId: 7, buyCandidateUserDataId: 55, buyCandidateReason: 'Code' })]);

    expect(screen.getByText('Code in reference')).toBeInTheDocument();
  });

  it('offers Support only the type BuyCrypto', async () => {
    await renderWithData([baseEntry()]);
    await openAssignForm();

    fireEvent.click(screen.getByTestId('type-trigger'));
    const options = screen.getByTestId('type-options');
    expect(options.querySelectorAll('button')).toHaveLength(1);
    expect(options).toHaveTextContent('BuyCrypto');
  });

  it('saves a BuyCrypto assignment of Support through the staff route and reloads', async () => {
    await renderWithData([
      baseEntry({ id: 42, buyCandidateId: 7, buyCandidateUserDataId: 55, buyCandidateReason: 'Iban' }),
    ]);
    await openAssignForm();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mockAssignBankTxToBuy).toHaveBeenCalledWith(42, 7);
    });
    expect(mockAssignBankTx).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByTestId('type-dropdown')).not.toBeInTheDocument();
    });
    expect(mockGetUnassignedBankTx).toHaveBeenCalledTimes(2);
  });

  it('lets Admin pick any type, sends BuyCrypto to the staff route and the other types to the admin update', async () => {
    mockSessionRole = UserRole.ADMIN;
    await renderWithData([baseEntry({ id: 42, buyCandidateId: undefined })]);
    await openAssignForm();

    // no suggestion: Admin chooses the type
    expect(screen.getByTestId('type-trigger')).toHaveTextContent('Select...');
    await selectType('BuyCrypto');
    fireEvent.change(screen.getByTestId('buyId-input'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(mockAssignBankTxToBuy).toHaveBeenCalledWith(42, 15);
    });

    await waitFor(() => {
      expect(screen.queryByTestId('type-dropdown')).not.toBeInTheDocument();
    });
    await openAssignForm();
    await selectType('Internal');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(mockAssignBankTx).toHaveBeenCalledWith(42, { type: 'Internal' });
    });
  });

  describe('with the routes of the API (route picker)', () => {
    const usdc = { id: 1013438, assetName: 'USDC', blockchain: 'Ethereum', bankUsage: 'AAAA-1111-BBBB' };
    const usdt = { id: 1018226, assetName: 'USDT', blockchain: 'Ethereum', bankUsage: 'CCCC-2222-DDDD' };

    it('prefills the known customer, lets Support pick one of its routes and saves it through the staff route', async () => {
      await renderWithData([
        baseEntry({
          id: 42,
          buyCandidateId: undefined,
          buyCandidateUserDataId: 436596,
          buyCandidateReason: 'Iban',
          buyCandidateRoutes: [usdc, usdt],
        }),
      ]);
      await openAssignForm();

      expect(screen.getByTestId('route-picker-customer')).toHaveTextContent('#436596');
      expect(screen.queryByTestId('buyId-input')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

      fireEvent.change(screen.getByLabelText('Buy route'), { target: { value: String(usdt.id) } });
      await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled());
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      await waitFor(() => expect(mockAssignBankTxToBuy).toHaveBeenCalledWith(42, usdt.id));
      await waitFor(() => expect(screen.queryByTestId('route-picker')).not.toBeInTheDocument());
      expect(mockGetUnassignedBankTx).toHaveBeenCalledTimes(2);
    });

    it('preselects the only route, so Save is ready at once, but saves only on the click', async () => {
      await renderWithData([
        baseEntry({ buyCandidateId: usdc.id, buyCandidateUserDataId: 55, buyCandidateRoutes: [usdc] }),
      ]);
      await openAssignForm();

      expect((screen.getByLabelText('Buy route') as HTMLSelectElement).value).toBe(String(usdc.id));
      expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled();
      expect(mockAssignBankTxToBuy).not.toHaveBeenCalled();
    });

    it('keeps Save off for a customer without a route', async () => {
      await renderWithData([
        baseEntry({ buyCandidateId: undefined, buyCandidateUserDataId: 55, buyCandidateRoutes: [] }),
      ]);
      await openAssignForm();

      expect(
        screen.getByText('This customer has no active buy route, so the credit cannot be assigned to a buy route.'),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    it('opens the customer search when the API suggests nobody', async () => {
      await renderWithData([baseEntry({ buyCandidateId: undefined, buyCandidateRoutes: [] })]);
      await openAssignForm();

      expect(screen.getByLabelText('Search customer')).toBeInTheDocument();
      expect(screen.getByText('Choose a customer first')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    it('clears an id typed before Admin switches to BuyCrypto, so Save waits for a customer and a route', async () => {
      mockSessionRole = UserRole.ADMIN;
      await renderWithData([baseEntry({ buyCandidateId: undefined, buyCandidateRoutes: [] })]);
      await openAssignForm();

      fireEvent.change(screen.getByTestId('buyId-input'), { target: { value: '15' } });
      await selectType('BuyCrypto');

      expect(screen.getByText('Choose a customer first')).toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled());
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      expect(mockAssignBankTxToBuy).not.toHaveBeenCalled();
      expect(mockAssignBankTx).not.toHaveBeenCalled();
    });

    it('keeps the typed id for Admin and another type', async () => {
      mockSessionRole = UserRole.ADMIN;
      await renderWithData([baseEntry({ buyCandidateId: undefined, buyCandidateRoutes: [] })]);
      await openAssignForm();

      expect(screen.queryByTestId('route-picker')).not.toBeInTheDocument();
      await selectType('Internal');
      expect(screen.getByTestId('buyId-input')).toBeInTheDocument();
      await selectType('BuyCrypto');
      expect(screen.getByTestId('route-picker')).toBeInTheDocument();
    });
  });

  it('keeps the form open with the refusal of the staff route', async () => {
    mockAssignBankTxToBuy.mockRejectedValue(new Error('BankTx type already set'));
    await renderWithData([baseEntry({ buyCandidateId: 7 })]);
    await openAssignForm();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('BankTx type already set');
    });
    expect(screen.getByTestId('type-dropdown')).toBeInTheDocument();
    expect(mockGetUnassignedBankTx).toHaveBeenCalledTimes(1);
  });
});
