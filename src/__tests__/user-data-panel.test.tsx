// Component tests for UserDataPanel: every section of the customer box, the buttons next to id, status
// and depositLimit, the KYC link copy buttons, and that a reactivation updates the shown status from the
// PUT response for the account it came from.

let mockSession: { role?: string } | undefined = { role: 'Compliance' };
let mockUser: object | undefined;
const mockCopy = jest.fn();
let mockIsCopying = false;
let mockInRouter = true;
const mockNavigate = jest.fn();
const mockReactivateProps: { userDataId?: number; onReactivated?: (info: unknown) => void } = {};
const mockAccountAccessProps: {
  userDataId?: number;
  provisionalApprovalDate?: string;
  kycLevel?: number;
  users?: { id: number; role: string }[];
  onChanged?: () => void;
} = {};
const mockOnboardingFeeProps: {
  userDataId?: number;
  users?: unknown[];
  onChanged?: () => void;
} = {};
const mockEditFormProps: {
  userDataId?: number;
  userData?: UserDataDetail;
  fields?: readonly string[];
  onSaved?: () => void;
  onCancel?: () => void;
} = {};
const mockOrganizationFormProps: {
  userDataId?: number;
  organization?: OrganizationDetail;
  fields?: readonly string[];
  onSave?: (userDataId: number, payload: Record<string, string | number>, comment: string) => Promise<void>;
  onCancel?: () => void;
} = {};
const mockMutateUserData = jest.fn();
const mockOrganizationFormMounts = { count: 0 };
const mockRiskStatusProps: {
  userDataId?: number;
  currentRiskStatus?: string;
  onChanged?: () => void;
} = {};
const mockAccountMergeProps: {
  userDataId?: number;
  userData?: UserDataDetail;
  onMerged?: (remaining: number) => void;
} = {};

jest.mock('react-router-dom', () => ({
  useInRouterContext: () => mockInRouter,
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

jest.mock('@dfx.swiss/react', () => ({
  useAuthContext: () => ({ session: mockSession }),
  UserRole: {
    USER: 'User',
    VIP: 'VIP',
    SUPPORT: 'Support',
    MARKETING: 'Marketing',
    COMPLIANCE: 'Compliance',
    ADMIN: 'Admin',
  },
}));

jest.mock('src/components/compliance/collapsible-section', () => ({
  CollapsibleSection: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <section aria-label={title}>
      <h2>{title}</h2>
      {children}
    </section>
  ),
}));

jest.mock('src/components/compliance/limit-request-modal', () => ({
  LimitRequestModal: ({
    isOpen,
    userDataId,
    defaultName,
    onClose,
    onCreated,
  }: {
    isOpen: boolean;
    userDataId: number;
    defaultName?: string;
    onClose: () => void;
    onCreated?: () => void;
  }) =>
    isOpen ? (
      <div data-testid="limit-request-modal">
        <span>
          modal for {userDataId} as {defaultName ?? 'no name'}
        </span>
        <button type="button" onClick={onClose}>
          close modal
        </button>
        <button type="button" onClick={() => onCreated?.()}>
          created
        </button>
      </div>
    ) : null,
}));

jest.mock('src/components/compliance/reactivate-account', () => ({
  ReactivateAccount: ({
    userDataId,
    onReactivated,
  }: {
    userDataId: number;
    onReactivated: (info: unknown) => void;
  }) => {
    mockReactivateProps.userDataId = userDataId;
    mockReactivateProps.onReactivated = onReactivated;
    return <button type="button">Reactivate</button>;
  },
}));

jest.mock('src/components/compliance/account-access-toggles', () => ({
  AccountAccessToggles: (props: typeof mockAccountAccessProps) => {
    Object.assign(mockAccountAccessProps, props);
    return <div data-testid="account-access-toggles" />;
  },
}));

// The user of the current session (SessionUserProvider): undefined while not loaded for it.
jest.mock('src/contexts/session-user.context', () => ({
  useSessionUser: () => ({ user: mockUser }),
}));

jest.mock('src/components/compliance/onboarding-fee-editor', () => ({
  OnboardingFeeEditor: (props: typeof mockOnboardingFeeProps) => {
    Object.assign(mockOnboardingFeeProps, props);
    return <div data-testid="onboarding-fee-editor" />;
  },
}));

jest.mock('src/components/compliance/user-data-edit-form', () => ({
  UserDataEditForm: (props: typeof mockEditFormProps) => {
    Object.assign(mockEditFormProps, props);
    return (
      <div data-testid="user-data-edit-form">
        <button type="button" onClick={() => props.onSaved?.()}>
          saved edit
        </button>
        <button type="button" onClick={() => props.onCancel?.()}>
          cancel edit
        </button>
      </div>
    );
  },
}));

jest.mock('src/hooks/user-data-operator-mutation.hook', () => ({
  useUserDataOperatorMutation: () => ({ mutateUserData: mockMutateUserData }),
}));

jest.mock('src/components/compliance/organization-edit-form', () => ({
  OrganizationEditForm: (props: typeof mockOrganizationFormProps) => {
    Object.assign(mockOrganizationFormProps, props);
    jest.requireActual<typeof import('react')>('react').useEffect(() => {
      mockOrganizationFormMounts.count += 1;
    }, []);
    return (
      <div data-testid="organization-edit-form">
        <button
          type="button"
          onClick={() => void props.onSave?.(props.userDataId as number, { organizationName: 'New AG' }, 'reason')}
        >
          saved organization
        </button>
        <button type="button" onClick={() => props.onCancel?.()}>
          cancel organization
        </button>
      </div>
    );
  },
}));

jest.mock('src/components/compliance/risk-status-editor', () => ({
  RiskStatusEditor: (props: typeof mockRiskStatusProps) => {
    Object.assign(mockRiskStatusProps, props);
    return <div data-testid="risk-status-editor" />;
  },
}));

jest.mock('src/components/compliance/account-merge-editor', () => ({
  AccountMergeEditor: (props: typeof mockAccountMergeProps) => {
    Object.assign(mockAccountMergeProps, props);
    return <div data-testid="account-merge-editor" />;
  },
}));

jest.mock('src/hooks/clipboard.hook', () => ({
  useClipboard: () => ({ copy: mockCopy, isCopying: mockIsCopying }),
}));

// The helper module pulls in @dfx.swiss/react (ESM this Jest setup cannot parse); the formatters are
// replaced by tagged echoes so the assertions read which formatter a row uses.
jest.mock('src/util/compliance-helpers', () => ({
  display: (value: unknown) => (value === undefined || value === null || value === '' ? '-' : String(value)),
  refName: (ref?: { name?: string; symbol?: string }) => ref?.name ?? ref?.symbol ?? '-',
  formatDate: (value: string) => `d:${value}`,
  formatDateTime: (value: string) => `dt:${value}`,
  formatBirthday: (value: string) => `b:${value}`,
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { UserDataPanel as PanelUnderTest } from 'src/components/compliance/user-data-panel';
import { accountPermissionsForRole } from 'src/__fixtures__/staff-capabilities';

// The panel with the staff actions the API grants the session's role on GET support/:id (a test's own permissions
// prop wins).
function UserDataPanel(props: React.ComponentProps<typeof PanelUnderTest>): JSX.Element {
  return <PanelUnderTest permissions={accountPermissionsForRole(mockSession?.role)} {...props} />;
}
import { FeatureFlags } from 'src/config/feature-flags';
import type { OrganizationDetail, UserDataDetail, UserInfo } from 'src/hooks/compliance.hook';

function detail(overrides: Partial<UserDataDetail> = {}): UserDataDetail {
  return {
    id: 88001,
    created: '2025-07-01T21:20:33.000Z',
    status: 'Deactivated',
    kycStatus: 'Completed',
    kycLevel: 50,
    depositLimit: 100000,
    firstname: 'Ada',
    surname: 'Example',
    birthday: '1980-01-01',
    kycHash: 'abc123',
    provisionalApprovalDate: '2026-10-29T10:00:00.000Z',
    deactivationDate: '2025-07-01T21:35:38.000Z',
    ...overrides,
  } as UserDataDetail;
}

function row(section: string, key: string): HTMLElement {
  const table = within(screen.getByRole('region', { name: section }));
  return table.getByText(key).closest('tr') as HTMLElement;
}

function rowValue(section: string, key: string): string {
  return (row(section, key).querySelectorAll('td')[1] as HTMLElement).textContent ?? '';
}

describe('UserDataPanel', () => {
  beforeEach(() => {
    mockSession = { role: 'Compliance' };
    mockUser = undefined;
    mockCopy.mockReset();
    mockIsCopying = false;
    mockInRouter = true;
    mockNavigate.mockReset();
    mockReactivateProps.userDataId = undefined;
    mockReactivateProps.onReactivated = undefined;
    Object.keys(mockAccountAccessProps).forEach(
      (key) => delete mockAccountAccessProps[key as keyof typeof mockAccountAccessProps],
    );
    Object.keys(mockOnboardingFeeProps).forEach(
      (key) => delete mockOnboardingFeeProps[key as keyof typeof mockOnboardingFeeProps],
    );
    Object.keys(mockEditFormProps).forEach((key) => delete mockEditFormProps[key as keyof typeof mockEditFormProps]);
    Object.keys(mockOrganizationFormProps).forEach(
      (key) => delete mockOrganizationFormProps[key as keyof typeof mockOrganizationFormProps],
    );
    Object.keys(mockRiskStatusProps).forEach(
      (key) => delete mockRiskStatusProps[key as keyof typeof mockRiskStatusProps],
    );
    Object.keys(mockAccountMergeProps).forEach(
      (key) => delete mockAccountMergeProps[key as keyof typeof mockAccountMergeProps],
    );
    delete process.env.REACT_APP_PUBLIC_URL;
  });

  it('renders every section with the formatted values of the account', () => {
    render(<UserDataPanel userData={detail()} userDataId={88001} />);

    expect(rowValue('UserData', 'created')).toBe('dt:2025-07-01T21:20:33.000Z');
    expect(rowValue('UserData', 'kycLevel')).toBe('50');
    expect(within(screen.getByRole('region', { name: 'UserData' })).queryByText('wallet')).toBeNull();
    expect(rowValue('Personal Data', 'firstname / surname')).toBe('Ada Example');
    expect(rowValue('Personal Data', 'street / houseNumber')).toBe('-');
    expect(rowValue('Personal Data', 'birthday')).toBe('b:1980-01-01');
    expect(rowValue('Personal Data', 'country')).toBe('-');
    expect(screen.getByText('No organization linked.')).toBeInTheDocument();
    expect(rowValue('Other', 'deactivationDate')).toBe('d:2025-07-01T21:35:38.000Z');
    expect(rowValue('Other', 'tradeApprovalDate')).toBe('-');
    expect(rowValue('Other', 'provisionalApprovalDate')).toBe('d:2026-10-29T10:00:00.000Z');
    expect(screen.getByRole('region', { name: 'PaymentLink Data' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'PhoneCall' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Volumes' })).toBeInTheDocument();
  });

  it('passes the current account access data and reload handler to the toggles', () => {
    const onAccountAccessChanged = jest.fn();
    const users: UserInfo[] = [
      { id: 42, address: '0x123', role: 'VIP', status: 'Active', created: '2026-10-29T10:00:00.000Z' },
    ];
    const { rerender } = render(
      <UserDataPanel
        userData={detail()}
        userDataId={88001}
        users={users}
        onAccountAccessChanged={onAccountAccessChanged}
      />,
    );

    expect(screen.getByTestId('account-access-toggles')).toBeInTheDocument();
    expect(mockAccountAccessProps).toMatchObject({
      userDataId: 88001,
      provisionalApprovalDate: '2026-10-29T10:00:00.000Z',
      canManage: true,
      applies: true,
      users,
      onChanged: onAccountAccessChanged,
    });

    rerender(<UserDataPanel userData={detail({ id: 88002 })} userDataId={88001} />);
    expect(screen.queryByTestId('account-access-toggles')).not.toBeInTheDocument();
  });

  it('does not render account access toggles without a reload handler', () => {
    render(<UserDataPanel userData={detail()} userDataId={88001} />);

    expect(screen.queryByTestId('account-access-toggles')).not.toBeInTheDocument();
  });

  it('renders the organization rows when the account has one and hides the birthday without a value', () => {
    render(
      <UserDataPanel
        userData={detail({
          birthday: undefined,
          organization: { name: 'DFX AG', street: 'Bahnhofstrasse', houseNumber: '7', country: { symbol: 'CH' } },
        })}
      />,
    );

    expect(rowValue('Organization Data', 'name')).toBe('DFX AG');
    expect(rowValue('Organization Data', 'street / houseNumber')).toBe('Bahnhofstrasse 7');
    expect(rowValue('Organization Data', 'country')).toBe('CH');
    expect(rowValue('Personal Data', 'birthday')).toBe('-');
  });

  it('uses the half width by default and the full width when wide', () => {
    const { container, rerender } = render(<UserDataPanel userData={detail()} />);
    expect(container.firstChild).toHaveClass('w-1/2');

    rerender(<UserDataPanel userData={detail()} wide />);
    expect(container.firstChild).toHaveClass('w-full');
  });

  describe('kycHash row', () => {
    it('links the KYC hash and shows the copy buttons for a session that may copy KYC links', () => {
      process.env.REACT_APP_PUBLIC_URL = 'https://app.dfx.swiss';
      render(<UserDataPanel userData={detail()} canCopyKycLinks />);

      expect(screen.getByRole('link', { name: 'abc123' })).toHaveAttribute('href', '/kyc?code=abc123');
      fireEvent.click(screen.getByRole('button', { name: 'KYC' }));
      expect(mockCopy).toHaveBeenCalledWith('https://app.dfx.swiss/kyc?code=abc123');
      fireEvent.click(screen.getByRole('button', { name: 'Video' }));
      expect(mockCopy).toHaveBeenCalledWith('https://app.dfx.swiss/kyc?code=abc123&step=ident/video');
    });

    it('falls back to the window origin for the copied links and marks a running copy', () => {
      mockIsCopying = true;
      render(<UserDataPanel userData={detail()} canCopyKycLinks />);

      fireEvent.click(screen.getByRole('button', { name: '✓ KYC' }));
      expect(mockCopy).toHaveBeenCalledWith(`${window.location.origin}/kyc?code=abc123`);
      expect(screen.getByRole('button', { name: '✓ Video' })).toBeInTheDocument();
    });

    it('shows the link without copy buttons for other sessions and a dash without a hash', () => {
      const { rerender } = render(<UserDataPanel userData={detail()} />);
      expect(screen.getByRole('link', { name: 'abc123' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'KYC' })).not.toBeInTheDocument();

      rerender(<UserDataPanel userData={detail({ kycHash: undefined })} canCopyKycLinks />);
      expect(rowValue('KYC / AML', 'kycHash')).toBe('-');
    });
  });

  describe('id row', () => {
    it('offers the note button when the screen handles it', () => {
      const onCreateNote = jest.fn();
      render(<UserDataPanel userData={detail()} onCreateNote={onCreateNote} />);

      fireEvent.click(screen.getByRole('button', { name: 'Notiz erstellen' }));
      expect(onCreateNote).toHaveBeenCalledTimes(1);
      expect(rowValue('UserData', 'id')).toContain('88001');
    });

    it('shows the plain id without a handler', () => {
      render(<UserDataPanel userData={detail()} />);

      expect(screen.queryByRole('button', { name: 'Notiz erstellen' })).not.toBeInTheDocument();
      expect(rowValue('UserData', 'id')).toBe('88001');
    });
  });

  describe('depositLimit row', () => {
    it('opens and closes the limit request modal with the customer name and reports a created request', () => {
      const onLimitRequestCreated = jest.fn();
      render(<UserDataPanel userData={detail()} userDataId={88001} onLimitRequestCreated={onLimitRequestCreated} />);

      expect(screen.queryByTestId('limit-request-modal')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Limit Request' }));
      expect(screen.getByText('modal for 88001 as Ada Example')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'created' }));
      expect(onLimitRequestCreated).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: 'close modal' }));
      expect(screen.queryByTestId('limit-request-modal')).not.toBeInTheDocument();
    });

    it('passes no default name when the account has no name', () => {
      render(<UserDataPanel userData={detail({ firstname: undefined, surname: undefined })} userDataId={88001} />);

      fireEvent.click(screen.getByRole('button', { name: 'Limit Request' }));
      expect(screen.getByText('modal for 88001 as no name')).toBeInTheDocument();
    });

    it('shows the plain limit without an account id or without the permission', () => {
      const { rerender } = render(<UserDataPanel userData={detail()} />);
      expect(screen.queryByRole('button', { name: 'Limit Request' })).not.toBeInTheDocument();
      expect(rowValue('UserData', 'depositLimit')).toBe('100000');

      rerender(<UserDataPanel userData={detail()} userDataId={88001} canRequestLimit={false} />);
      expect(screen.queryByRole('button', { name: 'Limit Request' })).not.toBeInTheDocument();
    });
  });

  // The editor follows the API's canManageAccountOnboardingFee capability of the signed-in staff member, not
  // the role: the API grants it to Admin and SuperAdmin with staff clearance while its switch is on.
  describe('onboarding fee editor', () => {
    const granted = { capabilities: { canManageAccountOnboardingFee: true } };

    it('shows the editor when the API grants the capability, with the account id, users and reload handler', () => {
      mockSession = { role: 'SuperAdmin' };
      mockUser = granted;
      const onAccountAccessChanged = jest.fn();
      const users: UserInfo[] = [
        { id: 42, address: '0x123', role: 'User', status: 'NA', created: '2026-10-29T10:00:00.000Z' },
      ];
      render(
        <UserDataPanel
          userData={detail()}
          userDataId={88001}
          users={users}
          onAccountAccessChanged={onAccountAccessChanged}
        />,
      );

      expect(screen.getByTestId('onboarding-fee-editor')).toBeInTheDocument();
      expect(mockOnboardingFeeProps).toMatchObject({
        userDataId: 88001,
        users,
        onChanged: onAccountAccessChanged,
      });
    });

    it('hides the editor when the API reports the capability as not available', () => {
      mockSession = { role: 'Admin' };
      mockUser = { capabilities: { canManageAccountOnboardingFee: false } };
      render(<UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);

      expect(screen.queryByTestId('onboarding-fee-editor')).not.toBeInTheDocument();
    });

    it('hides the editor when the API answer carries no capability', () => {
      mockSession = { role: 'Admin' };
      mockUser = { capabilities: {} };
      render(<UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);

      expect(screen.queryByTestId('onboarding-fee-editor')).not.toBeInTheDocument();
    });

    it('hides the editor while no user is loaded', () => {
      mockSession = { role: 'Admin' };
      render(<UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);

      expect(screen.queryByTestId('onboarding-fee-editor')).not.toBeInTheDocument();
    });

    it('hides the editor without a reload handler', () => {
      mockUser = granted;
      render(<UserDataPanel userData={detail()} userDataId={88001} />);

      expect(screen.queryByTestId('onboarding-fee-editor')).not.toBeInTheDocument();
    });

    it('hides the editor when the row belongs to another account than the route', () => {
      mockUser = granted;
      render(<UserDataPanel userData={detail({ id: 88002 })} userDataId={88001} onAccountAccessChanged={jest.fn()} />);

      expect(screen.queryByTestId('onboarding-fee-editor')).not.toBeInTheDocument();
    });
  });

  describe('risk status editor', () => {
    it.each(['Support', 'Compliance', 'Admin'])(
      'shows the editor to a %s session with the account id, current value and reload handler',
      (role) => {
        mockSession = { role };
        const onAccountAccessChanged = jest.fn();
        render(
          <UserDataPanel
            userData={detail({ riskStatus: 'Blocked' })}
            userDataId={88001}
            onAccountAccessChanged={onAccountAccessChanged}
          />,
        );

        expect(screen.getByTestId('risk-status-editor')).toBeInTheDocument();
        expect(mockRiskStatusProps).toMatchObject({
          userDataId: 88001,
          currentRiskStatus: 'Blocked',
          onChanged: onAccountAccessChanged,
        });
      },
    );

    it('hides the editor for another role', () => {
      mockSession = { role: 'Marketing' };
      render(<UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);

      expect(screen.queryByTestId('risk-status-editor')).not.toBeInTheDocument();
    });

    it('hides the editor without a reload handler', () => {
      mockSession = { role: 'Support' };
      render(<UserDataPanel userData={detail()} userDataId={88001} />);

      expect(screen.queryByTestId('risk-status-editor')).not.toBeInTheDocument();
    });

    it('hides the editor without an account id', () => {
      mockSession = { role: 'Support' };
      render(<UserDataPanel userData={detail()} onAccountAccessChanged={jest.fn()} />);

      expect(screen.queryByTestId('risk-status-editor')).not.toBeInTheDocument();
    });

    it('hides the editor when the row belongs to another account than the route', () => {
      mockSession = { role: 'Support' };
      render(<UserDataPanel userData={detail({ id: 88002 })} userDataId={88001} onAccountAccessChanged={jest.fn()} />);

      expect(screen.queryByTestId('risk-status-editor')).not.toBeInTheDocument();
    });

    it('hides the editor when the session is unknown', () => {
      mockSession = undefined;
      render(<UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);

      expect(screen.queryByTestId('risk-status-editor')).not.toBeInTheDocument();
    });
  });

  describe('account merge editor', () => {
    it.each(['Compliance', 'Admin'])(
      'shows the editor to a %s session with the account id, its row and the reload handler',
      (role) => {
        mockSession = { role };
        const onAccountAccessChanged = jest.fn();
        render(
          <UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={onAccountAccessChanged} />,
        );

        expect(screen.getByTestId('account-merge-editor')).toBeInTheDocument();
        expect(mockAccountMergeProps).toMatchObject({
          userDataId: 88001,
          userData: expect.objectContaining({ id: 88001 }),
        });
      },
    );

    it.each(['Support', 'Marketing', 'User'])('hides the editor from %s, whose PUT the API refuses', (role) => {
      mockSession = { role };
      render(<UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);

      expect(screen.queryByTestId('account-merge-editor')).not.toBeInTheDocument();
    });

    it('hides the editor without a session', () => {
      mockSession = undefined;
      render(<UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);

      expect(screen.queryByTestId('account-merge-editor')).not.toBeInTheDocument();
    });

    it('hides the editor without an account id', () => {
      render(<UserDataPanel userData={detail()} onAccountAccessChanged={jest.fn()} />);

      expect(screen.queryByTestId('account-merge-editor')).not.toBeInTheDocument();
    });

    it('hides the editor when the row belongs to another account than the route', () => {
      render(<UserDataPanel userData={detail({ id: 88002 })} userDataId={88001} onAccountAccessChanged={jest.fn()} />);

      expect(screen.queryByTestId('account-merge-editor')).not.toBeInTheDocument();
    });

    it('hides the editor without a reload handler', () => {
      render(<UserDataPanel userData={detail()} userDataId={88001} />);

      expect(screen.queryByTestId('account-merge-editor')).not.toBeInTheDocument();
    });

    it('hides the editor outside a router', () => {
      mockInRouter = false;
      render(<UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);

      expect(screen.queryByTestId('account-merge-editor')).not.toBeInTheDocument();
    });

    it('reloads the current account when it stays and opens the other one when it does not', () => {
      const onAccountAccessChanged = jest.fn();
      render(<UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={onAccountAccessChanged} />);

      act(() => mockAccountMergeProps.onMerged?.(88001));
      expect(onAccountAccessChanged).toHaveBeenCalledTimes(1);
      expect(mockNavigate).not.toHaveBeenCalled();

      act(() => mockAccountMergeProps.onMerged?.(88002));
      expect(mockNavigate).toHaveBeenCalledWith('/compliance/user/88002');
      expect(onAccountAccessChanged).toHaveBeenCalledTimes(1);
    });
  });

  describe('status row', () => {
    it('offers Reactivate for a deactivated account to Compliance and shows the answered status afterwards', () => {
      render(<UserDataPanel userData={detail()} userDataId={88001} />);

      expect(rowValue('UserData', 'status')).toContain('Deactivated');
      expect(mockReactivateProps.userDataId).toBe(88001);

      // The mocked form reports the PUT response straight away.
      act(() => mockReactivateProps.onReactivated?.({ id: 88001, status: 'NA', deactivationDate: undefined }));

      expect(rowValue('UserData', 'status')).toBe('NA');
      expect(screen.queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument();
      expect(rowValue('Other', 'deactivationDate')).toBe('-');
    });

    it('ignores an answer for another account and keeps the button for the current one', () => {
      render(<UserDataPanel userData={detail()} userDataId={88001} />);

      act(() => mockReactivateProps.onReactivated?.({ id: 88002, status: 'NA' }));

      expect(rowValue('UserData', 'status')).toContain('Deactivated');
      expect(screen.getByRole('button', { name: 'Reactivate' })).toBeInTheDocument();
    });

    it('does not offer Reactivate when the row belongs to a different account than the route', () => {
      render(<UserDataPanel userData={detail({ id: 88001 })} userDataId={88002} />);

      expect(rowValue('UserData', 'status')).toContain('Deactivated');
      expect(screen.queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument();
    });

    it('does not paint a stored answer onto a row that is not that account', () => {
      const { rerender } = render(<UserDataPanel userData={detail({ id: 88002 })} userDataId={88002} />);
      act(() => mockReactivateProps.onReactivated?.({ id: 88002, status: 'NA', deactivationDate: undefined }));
      expect(rowValue('UserData', 'status')).toBe('NA');

      rerender(<UserDataPanel userData={detail({ id: 88001 })} userDataId={88002} />);

      expect(rowValue('UserData', 'status')).toContain('Deactivated');
      expect(rowValue('Other', 'deactivationDate')).toBe('d:2025-07-01T21:35:38.000Z');
      expect(screen.queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument();
    });

    it('does not apply a stored answer for the route when the row is still another account', () => {
      const { rerender } = render(<UserDataPanel userData={detail({ id: 88001 })} userDataId={88001} />);
      act(() => mockReactivateProps.onReactivated?.({ id: 88001, status: 'NA', deactivationDate: undefined }));
      expect(rowValue('UserData', 'status')).toBe('NA');

      rerender(<UserDataPanel userData={detail({ id: 88002 })} userDataId={88001} />);

      expect(rowValue('UserData', 'status')).toContain('Deactivated');
      expect(rowValue('Other', 'deactivationDate')).toBe('d:2025-07-01T21:35:38.000Z');
      expect(screen.queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument();
    });

    it.each(['Active', 'NA', 'KycOnly'])('shows the plain status %s without a button', (status) => {
      render(<UserDataPanel userData={detail({ status })} userDataId={88001} />);

      expect(rowValue('UserData', 'status')).toBe(status);
      expect(screen.queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument();
    });

    it('shows the plain status to a session that may not reactivate, without a session and without an account id', () => {
      mockSession = { role: 'Support' };
      const { rerender } = render(<UserDataPanel userData={detail()} userDataId={88001} />);
      expect(screen.queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument();
      expect(rowValue('UserData', 'status')).toBe('Deactivated');

      mockSession = undefined;
      rerender(<UserDataPanel userData={detail()} userDataId={88001} />);
      expect(screen.queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument();

      mockSession = { role: 'Compliance' };
      rerender(<UserDataPanel userData={detail()} />);
      expect(screen.queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument();
    });
  });

  describe('personal data edit', () => {
    it.each(['Admin', 'Compliance'])('offers the edit entry point to %s', (role) => {
      mockSession = { role };
      render(<UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);

      expect(screen.getByRole('button', { name: 'Edit personal data' })).toBeInTheDocument();
    });

    it.each(['Support', 'User'])('hides the entry point from %s, whose PUT the API refuses', (role) => {
      mockSession = { role };
      render(<UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);

      expect(screen.queryByRole('button', { name: 'Edit personal data' })).not.toBeInTheDocument();
    });

    it('gives the form the fields of the role', () => {
      mockSession = { role: 'Compliance' };
      const { unmount } = render(
        <UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={jest.fn()} />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Edit personal data' }));
      expect(mockEditFormProps.fields).toEqual(['mail', 'phone', 'street', 'houseNumber', 'zip', 'location']);
      unmount();

      mockSession = { role: 'Admin' };
      render(<UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: 'Edit personal data' }));
      expect(mockEditFormProps.fields).toEqual([
        'mail',
        'phone',
        'firstname',
        'surname',
        'street',
        'houseNumber',
        'zip',
        'location',
      ]);
    });

    it('hides the entry point without a reload handler, a permitted role, the current row or an account id', () => {
      mockSession = { role: 'Admin' };
      const { rerender } = render(<UserDataPanel userData={detail()} userDataId={88001} />);
      expect(screen.queryByRole('button', { name: 'Edit personal data' })).not.toBeInTheDocument();

      mockSession = undefined;
      rerender(<UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);
      expect(screen.queryByRole('button', { name: 'Edit personal data' })).not.toBeInTheDocument();

      mockSession = { role: 'User' };
      rerender(<UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);
      expect(screen.queryByRole('button', { name: 'Edit personal data' })).not.toBeInTheDocument();

      mockSession = { role: 'Admin' };
      rerender(
        <UserDataPanel userData={detail({ id: 88002 })} userDataId={88001} onAccountAccessChanged={jest.fn()} />,
      );
      expect(screen.queryByRole('button', { name: 'Edit personal data' })).not.toBeInTheDocument();

      rerender(<UserDataPanel userData={detail()} onAccountAccessChanged={jest.fn()} />);
      expect(screen.queryByRole('button', { name: 'Edit personal data' })).not.toBeInTheDocument();
    });

    it('opens the form for the current account and closes it on cancel', () => {
      const onAccountAccessChanged = jest.fn();
      mockSession = { role: 'Admin' };
      render(<UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={onAccountAccessChanged} />);

      fireEvent.click(screen.getByRole('button', { name: 'Edit personal data' }));

      expect(screen.getByTestId('user-data-edit-form')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Edit personal data' })).not.toBeInTheDocument();
      expect(mockEditFormProps).toMatchObject({
        userDataId: 88001,
        userData: expect.objectContaining({ id: 88001 }),
        onSaved: expect.any(Function),
        onCancel: expect.any(Function),
      });

      fireEvent.click(screen.getByRole('button', { name: 'cancel edit' }));

      expect(screen.queryByTestId('user-data-edit-form')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Edit personal data' })).toBeInTheDocument();
      expect(onAccountAccessChanged).not.toHaveBeenCalled();
    });

    it('closes the form and reloads the account after a clean save', () => {
      const onAccountAccessChanged = jest.fn();
      mockSession = { role: 'Admin' };
      render(<UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={onAccountAccessChanged} />);
      fireEvent.click(screen.getByRole('button', { name: 'Edit personal data' }));

      fireEvent.click(screen.getByRole('button', { name: 'saved edit' }));

      expect(screen.queryByTestId('user-data-edit-form')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Edit personal data' })).toBeInTheDocument();
      expect(onAccountAccessChanged).toHaveBeenCalledTimes(1);
    });

    it('closes the form when the account id changes', () => {
      mockSession = { role: 'Admin' };
      const onAccountAccessChanged = jest.fn();
      const { rerender } = render(
        <UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={onAccountAccessChanged} />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Edit personal data' }));
      expect(screen.getByTestId('user-data-edit-form')).toBeInTheDocument();

      rerender(
        <UserDataPanel
          userData={detail({ id: 88002 })}
          userDataId={88002}
          onAccountAccessChanged={onAccountAccessChanged}
        />,
      );

      expect(screen.queryByTestId('user-data-edit-form')).not.toBeInTheDocument();
    });

    it('does not reopen the form when returning to an account', () => {
      mockSession = { role: 'Admin' };
      const onAccountAccessChanged = jest.fn();
      const { rerender } = render(
        <UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={onAccountAccessChanged} />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Edit personal data' }));
      expect(screen.getByTestId('user-data-edit-form')).toBeInTheDocument();

      rerender(
        <UserDataPanel
          userData={detail({ id: 88002 })}
          userDataId={88002}
          onAccountAccessChanged={onAccountAccessChanged}
        />,
      );
      expect(screen.queryByTestId('user-data-edit-form')).not.toBeInTheDocument();

      rerender(
        <UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={onAccountAccessChanged} />,
      );
      expect(screen.queryByTestId('user-data-edit-form')).not.toBeInTheDocument();
    });
  });

  describe('organization data edit', () => {
    const organization: OrganizationDetail = {
      id: 5,
      name: 'DFX AG',
      street: 'Bahnhofstrasse',
      country: { symbol: 'CH' },
    };
    const withOrganization = (overrides: Partial<UserDataDetail> = {}): UserDataDetail =>
      detail({ accountType: 'Organization', organization, ...overrides });
    const editButton = () => screen.queryByRole('button', { name: 'Edit organization data' });
    const shippedSwitch = FeatureFlags.complianceOrganizationEdit;

    beforeEach(() => {
      mockMutateUserData.mockReset();
      mockMutateUserData.mockResolvedValue(undefined);
      FeatureFlags.complianceOrganizationEdit = true;
    });

    afterEach(() => {
      FeatureFlags.complianceOrganizationEdit = shippedSwitch;
    });

    it.each(['Admin', 'Compliance'])(
      'shows %s the organization read only, without an entry point or a request, while the switch is off',
      (role) => {
        FeatureFlags.complianceOrganizationEdit = false;
        mockSession = { role };
        render(<UserDataPanel userData={withOrganization()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);

        expect(screen.getByText('DFX AG')).toBeInTheDocument();
        expect(editButton()).not.toBeInTheDocument();
        expect(screen.queryByTestId('organization-edit-form')).not.toBeInTheDocument();
        expect(mockMutateUserData).not.toHaveBeenCalled();
      },
    );

    it('offers the entry point to Admin while the switch is on', () => {
      mockSession = { role: 'Admin' };
      render(<UserDataPanel userData={withOrganization()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);

      expect(editButton()).toBeInTheDocument();
    });

    it.each(['Organization', 'SoleProprietorship'])('offers the edit entry point to Admin for a %s account', (type) => {
      mockSession = { role: 'Admin' };
      render(
        <UserDataPanel
          userData={withOrganization({ accountType: type })}
          userDataId={88001}
          onAccountAccessChanged={jest.fn()}
        />,
      );

      expect(editButton()).toBeInTheDocument();
    });

    it.each([['Personal'], [undefined]])(
      'hides the entry point when the API names no organization field (account type %p, whose organization it does not write)',
      (type) => {
        mockSession = { role: 'Admin' };
        render(
          <UserDataPanel
            userData={withOrganization({ accountType: type })}
            userDataId={88001}
            onAccountAccessChanged={jest.fn()}
            permissions={{ ...accountPermissionsForRole('Admin'), editableOrganizationFields: [] }}
          />,
        );

        expect(screen.getByText('DFX AG')).toBeInTheDocument();
        expect(editButton()).not.toBeInTheDocument();
      },
    );

    it.each([
      ['Admin', ['name', 'street', 'houseNumber', 'zip', 'location']],
      ['Compliance', ['street', 'houseNumber', 'zip', 'location']],
    ])('opens the form for %s with the fields the API lets it change', (role, fields) => {
      mockSession = { role };
      render(<UserDataPanel userData={withOrganization()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);

      fireEvent.click(screen.getByRole('button', { name: 'Edit organization data' }));

      expect(mockOrganizationFormProps.fields).toEqual(fields);
    });

    it.each(['Support', 'Marketing', 'User'])(
      'hides the entry point from %s, whose request the API refuses',
      (role) => {
        mockSession = { role };
        render(<UserDataPanel userData={withOrganization()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);

        expect(editButton()).not.toBeInTheDocument();
      },
    );

    it('hides the entry point without an organization, a reload handler, a session, the current row or an account id', () => {
      mockSession = { role: 'Admin' };
      const { rerender } = render(
        <UserDataPanel userData={detail()} userDataId={88001} onAccountAccessChanged={jest.fn()} />,
      );
      expect(screen.getByText('No organization linked.')).toBeInTheDocument();
      expect(editButton()).not.toBeInTheDocument();

      rerender(<UserDataPanel userData={withOrganization()} userDataId={88001} />);
      expect(editButton()).not.toBeInTheDocument();

      mockSession = undefined;
      rerender(<UserDataPanel userData={withOrganization()} userDataId={88001} onAccountAccessChanged={jest.fn()} />);
      expect(editButton()).not.toBeInTheDocument();

      mockSession = { role: 'Admin' };
      rerender(
        <UserDataPanel
          userData={withOrganization({ id: 88002 })}
          userDataId={88001}
          onAccountAccessChanged={jest.fn()}
        />,
      );
      expect(editButton()).not.toBeInTheDocument();

      rerender(<UserDataPanel userData={withOrganization()} onAccountAccessChanged={jest.fn()} />);
      expect(editButton()).not.toBeInTheDocument();
    });

    it('opens the form for the current account and its organization and closes it on cancel', () => {
      const onAccountAccessChanged = jest.fn();
      mockSession = { role: 'Admin' };
      render(
        <UserDataPanel
          userData={withOrganization()}
          userDataId={88001}
          onAccountAccessChanged={onAccountAccessChanged}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Edit organization data' }));

      expect(screen.getByTestId('organization-edit-form')).toBeInTheDocument();
      expect(screen.queryByText('Bahnhofstrasse', { exact: false })).not.toBeInTheDocument();
      expect(editButton()).not.toBeInTheDocument();
      expect(mockOrganizationFormProps).toMatchObject({ userDataId: 88001, organization });
      // The personal data section stays as it is.
      expect(screen.getByRole('button', { name: 'Edit personal data' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'cancel organization' }));

      expect(screen.queryByTestId('organization-edit-form')).not.toBeInTheDocument();
      expect(editButton()).toBeInTheDocument();
      expect(onAccountAccessChanged).not.toHaveBeenCalled();
    });

    it('sends the save of the form, then closes the form and reloads the account', async () => {
      const onAccountAccessChanged = jest.fn();
      mockSession = { role: 'Admin' };
      render(
        <UserDataPanel
          userData={withOrganization()}
          userDataId={88001}
          onAccountAccessChanged={onAccountAccessChanged}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Edit organization data' }));

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'saved organization' }));
      });

      expect(mockMutateUserData).toHaveBeenCalledWith(88001, { organizationName: 'New AG' }, 'reason');
      expect(screen.queryByTestId('organization-edit-form')).not.toBeInTheDocument();
      expect(editButton()).toBeInTheDocument();
      expect(onAccountAccessChanged).toHaveBeenCalledTimes(1);
    });

    it('starts the open form again from reloaded organization values, and only then', () => {
      mockSession = { role: 'Admin' };
      mockOrganizationFormMounts.count = 0;
      const onAccountAccessChanged = jest.fn();
      const { rerender } = render(
        <UserDataPanel
          userData={withOrganization()}
          userDataId={88001}
          onAccountAccessChanged={onAccountAccessChanged}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Edit organization data' }));
      expect(mockOrganizationFormMounts.count).toBe(1);

      rerender(
        <UserDataPanel
          userData={withOrganization({ depositLimit: 5 })}
          userDataId={88001}
          onAccountAccessChanged={onAccountAccessChanged}
        />,
      );
      expect(mockOrganizationFormMounts.count).toBe(1);

      rerender(
        <UserDataPanel
          userData={withOrganization({ organization: { ...organization, zip: '6301' } })}
          userDataId={88001}
          onAccountAccessChanged={onAccountAccessChanged}
        />,
      );
      expect(mockOrganizationFormMounts.count).toBe(2);
      expect(mockOrganizationFormProps.organization).toMatchObject({ zip: '6301' });
    });

    it('does not reopen the form when returning to an account', () => {
      mockSession = { role: 'Admin' };
      const onAccountAccessChanged = jest.fn();
      const { rerender } = render(
        <UserDataPanel
          userData={withOrganization()}
          userDataId={88001}
          onAccountAccessChanged={onAccountAccessChanged}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Edit organization data' }));
      expect(screen.getByTestId('organization-edit-form')).toBeInTheDocument();

      rerender(
        <UserDataPanel
          userData={withOrganization({ id: 88002 })}
          userDataId={88002}
          onAccountAccessChanged={onAccountAccessChanged}
        />,
      );
      expect(screen.queryByTestId('organization-edit-form')).not.toBeInTheDocument();

      rerender(
        <UserDataPanel
          userData={withOrganization()}
          userDataId={88001}
          onAccountAccessChanged={onAccountAccessChanged}
        />,
      );
      expect(screen.queryByTestId('organization-edit-form')).not.toBeInTheDocument();
    });
  });
});
