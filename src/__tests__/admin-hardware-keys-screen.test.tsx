// The admin page of the staff YubiKeys: lists, approve / reject / revoke with a confirmation that names person and
// key, failed loads and saves, and late answers of an older load.

let mockIsLoggedIn = true;
const mockAdminGuard = jest.fn();
const mockLayoutOptions = jest.fn();
const mockAdmin = { getKeys: jest.fn(), approveKey: jest.fn(), rejectKey: jest.fn(), revokeKey: jest.fn() };

jest.mock('@dfx.swiss/react', () => ({ useSessionContext: () => ({ isLoggedIn: mockIsLoggedIn }) }));
jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledButtonColor: { STURDY_WHITE: 'sturdy-white', RED: 'red', BLUE: 'blue' },
  StyledButtonWidth: { MIN: 'min' },
  StyledLoadingSpinner: () => <div data-testid="spinner" />,
  StyledVerticalStack: ({ children }: { children: JSX.Element }) => <div>{children}</div>,
  StyledButton: ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
}));
jest.mock('src/components/confirm-dialog', () => ({
  ConfirmDialog: (props: {
    isOpen: boolean;
    title?: string;
    message: string;
    confirmLabel?: string;
    destructive?: boolean;
    isLoading?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
  }) =>
    props.isOpen ? (
      <div role="dialog" aria-label={props.title} data-destructive={String(props.destructive)}>
        <p>{props.message}</p>
        {props.isLoading && <span>saving</span>}
        <button type="button" onClick={props.onCancel}>
          Cancel
        </button>
        <button type="button" onClick={props.onConfirm}>
          {`Confirm: ${props.confirmLabel}`}
        </button>
      </div>
    ) : null,
}));
jest.mock('src/hooks/guard.hook', () => ({ useHardwareKeyAdminGuard: () => mockAdminGuard() }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: (o: unknown) => mockLayoutOptions(o) }));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string, params?: Record<string, string>) =>
      Object.entries(params ?? {}).reduce((text, [name, value]) => text.split(`{{${name}}}`).join(value), key),
  }),
}));
jest.mock('src/hooks/hardware-key.hook', () => ({
  ...jest.requireActual('src/hooks/hardware-key.hook'),
  useHardwareKeyAdmin: () => mockAdmin,
}));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StaffHardwareKey } from 'src/hooks/hardware-key.hook';
import AdminHardwareKeysScreen from 'src/screens/admin-hardware-keys.screen';

const pendingKey: StaffHardwareKey = {
  id: 1,
  userDataId: 101,
  name: 'Test Person',
  mail: 'person@example.com',
  fingerprint: 'SHA256:pending',
  serial: 12345678,
  firmware: '5.7.1',
  status: 'Pending' as StaffHardwareKey['status'],
  path: 'Piv' as StaffHardwareKey['path'],
  created: '2026-12-01T10:00:00.000Z',
};
const mailOnlyKey: StaffHardwareKey = {
  ...pendingKey,
  id: 2,
  userDataId: 102,
  name: undefined,
  fingerprint: 'SHA256:mailonly',
  serial: undefined,
  firmware: undefined,
  path: undefined,
};
const activeKey: StaffHardwareKey = {
  ...pendingKey,
  id: 3,
  userDataId: 103,
  name: undefined,
  mail: undefined,
  fingerprint: 'SHA256:active',
  status: 'Active' as StaffHardwareKey['status'],
  path: 'WebAuthn' as StaffHardwareKey['path'],
  serial: undefined,
  firmware: undefined,
  lastUsed: '2026-12-05T08:30:00.000Z',
};
// the same person's YubiKey on the helper path: another key, which a revocation of activeKey leaves active
const unusedKey: StaffHardwareKey = {
  ...activeKey,
  id: 4,
  fingerprint: 'SHA256:unused',
  path: 'Piv' as StaffHardwareKey['path'],
  lastUsed: undefined,
};

function answerLists(pending: StaffHardwareKey[], active: StaffHardwareKey[]): void {
  mockAdmin.getKeys.mockImplementation((status: string) => Promise.resolve(status === 'Pending' ? pending : active));
}

const section = (name: string) => screen.findByRole('region', { name });

beforeEach(() => {
  jest.clearAllMocks();
  mockIsLoggedIn = true;
  answerLists([pendingKey, mailOnlyKey], [activeKey, unusedKey]);
  mockAdmin.approveKey.mockResolvedValue({});
  mockAdmin.rejectKey.mockResolvedValue({});
  mockAdmin.revokeKey.mockResolvedValue({});
});

describe('AdminHardwareKeysScreen', () => {
  // the guard of the API's hardware-key administration (Admin and SuperAdmin), not the Admin-only guard
  it('is an admin page with its own title', async () => {
    render(<AdminHardwareKeysScreen />);
    await section('Waiting for approval');
    expect(mockAdminGuard).toHaveBeenCalled();
    expect(mockLayoutOptions).toHaveBeenCalledWith({ title: 'Hardware keys', backButton: true, noMaxWidth: true });
  });

  it('shows a spinner until both lists are there', () => {
    mockAdmin.getKeys.mockReturnValue(new Promise(() => undefined));
    render(<AdminHardwareKeysScreen />);
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
  });

  it('does not load without a session', () => {
    mockIsLoggedIn = false;
    render(<AdminHardwareKeysScreen />);
    expect(mockAdmin.getKeys).not.toHaveBeenCalled();
  });

  it('lists the pending keys with person, account, code, serial, firmware and time', async () => {
    render(<AdminHardwareKeysScreen />);
    const pending = within(await section('Waiting for approval'));

    expect(pending.getByText('Test Person')).toBeInTheDocument();
    expect(pending.getAllByText('person@example.com')).toHaveLength(2);
    expect(pending.getByText('#101')).toBeInTheDocument();
    expect(pending.getByText('SHA256:pending')).toBeInTheDocument();
    expect(pending.getByText('Serial: 12345678')).toBeInTheDocument();
    expect(pending.getByText('Firmware: 5.7.1')).toBeInTheDocument();
    expect(pending.getByText('Serial: -')).toBeInTheDocument();
    expect(pending.getByText('Firmware: -')).toBeInTheDocument();
    expect(pending.queryByText('Last used')).not.toBeInTheDocument();
    expect(mockAdmin.getKeys).toHaveBeenCalledWith('Pending');
    expect(mockAdmin.getKeys).toHaveBeenCalledWith('Active');
  });

  it('shows the path of every key: helper (PIV) or browser (WebAuthn)', async () => {
    render(<AdminHardwareKeysScreen />);
    const pending = within(await section('Waiting for approval'));
    const active = within(await section('Active keys'));

    expect(pending.getByRole('columnheader', { name: 'Path' })).toBeInTheDocument();
    expect(active.getByRole('columnheader', { name: 'Path' })).toBeInTheDocument();
    expect(pending.getByText('Helper (PIV)')).toBeInTheDocument();
    // a key without a path (an API that does not send it) shows a dash
    const noPathRow = within(pending.getByText('SHA256:mailonly').closest('tr') as HTMLElement);
    // columns: person, account, code, path
    expect(noPathRow.getAllByRole('cell')[3]).toHaveTextContent(/^-$/);
    const webAuthnRow = within(active.getByText('SHA256:active').closest('tr') as HTMLElement);
    expect(webAuthnRow.getByText('Browser (WebAuthn)')).toBeInTheDocument();
    const pivRow = within(active.getByText('SHA256:unused').closest('tr') as HTMLElement);
    expect(pivRow.getByText('Helper (PIV)')).toBeInTheDocument();
  });

  it('lists the active keys with their last use', async () => {
    render(<AdminHardwareKeysScreen />);
    const active = within(await section('Active keys'));

    expect(active.getByText('Last used')).toBeInTheDocument();
    expect(active.getByText('SHA256:active')).toBeInTheDocument();
    expect(active.getAllByText('-').length).toBeGreaterThan(0);
  });

  it('says when a list is empty', async () => {
    answerLists([], []);
    render(<AdminHardwareKeysScreen />);

    expect(await screen.findByText('No YubiKey is waiting for approval.')).toBeInTheDocument();
    expect(screen.getByText('No YubiKey is active.')).toBeInTheDocument();
  });

  it('approves a key after a confirmation that names the person and the code', async () => {
    render(<AdminHardwareKeysScreen />);
    const pending = within(await section('Waiting for approval'));
    fireEvent.click(pending.getAllByRole('button', { name: 'Approve' })[0]);

    const dialog = screen.getByRole('dialog', { name: 'Approve this YubiKey?' });
    expect(dialog).toHaveAttribute('data-destructive', 'false');
    expect(
      within(dialog).getByText(
        'Only approve when Test Person has read you this code from their own computer, where ssh-keygen -lf shows it for the public key of their YubiKey: SHA256:pending. From then on, this YubiKey opens the staff area for Test Person.',
      ),
    ).toBeInTheDocument();

    answerLists([mailOnlyKey], [pendingKey, activeKey]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm: Approve' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mockAdmin.approveKey).toHaveBeenCalledWith(1);
    expect(within(await section('Active keys')).getByText('SHA256:pending')).toBeInTheDocument();
  });

  it('names the ssh-keygen check also for a key without a path (an API that knows PIV keys only)', async () => {
    render(<AdminHardwareKeysScreen />);
    fireEvent.click(within(await section('Waiting for approval')).getAllByRole('button', { name: 'Approve' })[1]);

    const dialog = screen.getByRole('dialog', { name: 'Approve this YubiKey?' });
    expect(within(dialog).getByText(/where ssh-keygen -lf shows it/)).toHaveTextContent('SHA256:mailonly');
  });

  it('names the one ssh-keygen check for every pending key, whatever its path', async () => {
    const webAuthnPending = { ...pendingKey, path: 'WebAuthn' as StaffHardwareKey['path'] };
    answerLists([webAuthnPending], [activeKey]);
    render(<AdminHardwareKeysScreen />);
    fireEvent.click(within(await section('Waiting for approval')).getByRole('button', { name: 'Approve' }));

    const dialog = screen.getByRole('dialog', { name: 'Approve this YubiKey?' });
    // a Pending key is always a PIV key: there is no other approve text
    expect(
      within(dialog).getByText(
        'Only approve when Test Person has read you this code from their own computer, where ssh-keygen -lf shows it for the public key of their YubiKey: SHA256:pending. From then on, this YubiKey opens the staff area for Test Person.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/in person or by phone/)).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm: Approve' }));
    await waitFor(() => expect(mockAdmin.approveKey).toHaveBeenCalledWith(1));
  });

  it('rejects a key, naming the person by mail when there is no name', async () => {
    render(<AdminHardwareKeysScreen />);
    const pending = within(await section('Waiting for approval'));
    fireEvent.click(pending.getAllByRole('button', { name: 'Reject' })[1]);

    const dialog = screen.getByRole('dialog', { name: 'Reject this YubiKey?' });
    expect(dialog).toHaveAttribute('data-destructive', 'true');
    expect(
      within(dialog).getByText('The YubiKey SHA256:mailonly of person@example.com will not open the staff area.'),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm: Reject' }));
    await waitFor(() => expect(mockAdmin.rejectKey).toHaveBeenCalledWith(2));
  });

  it('revokes one key, naming its path and the account when there is neither name nor mail', async () => {
    render(<AdminHardwareKeysScreen />);
    const active = within(await section('Active keys'));
    fireEvent.click(active.getAllByRole('button', { name: 'Revoke' })[0]);

    // per key: the other keys of the person, also the same YubiKey on the other path, stay active
    const dialog = screen.getByRole('dialog', { name: 'Revoke this key?' });
    expect(
      within(dialog).getByText(
        'The key SHA256:active of #103 (Browser (WebAuthn)) stops working within half a minute. The other keys of #103 stay active, also the same YubiKey on the other path, and must be revoked separately.',
      ),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm: Revoke' }));
    await waitFor(() => expect(mockAdmin.revokeKey).toHaveBeenCalledWith(3));
  });

  it('closes the confirmation without a change on cancel', async () => {
    render(<AdminHardwareKeysScreen />);
    fireEvent.click(within(await section('Active keys')).getAllByRole('button', { name: 'Revoke' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockAdmin.revokeKey).not.toHaveBeenCalled();
  });

  it('shows the saving state while the change runs', async () => {
    let release: () => void = () => undefined;
    mockAdmin.approveKey.mockReturnValue(new Promise<void>((resolve) => (release = resolve)));
    render(<AdminHardwareKeysScreen />);
    fireEvent.click(within(await section('Waiting for approval')).getAllByRole('button', { name: 'Approve' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm: Approve' }));

    expect(await screen.findByText('saving')).toBeInTheDocument();
    await act(async () => release());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('says when a change failed and reloads the lists', async () => {
    mockAdmin.rejectKey.mockRejectedValue(new Error('conflict'));
    render(<AdminHardwareKeysScreen />);
    fireEvent.click(within(await section('Waiting for approval')).getAllByRole('button', { name: 'Reject' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm: Reject' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The change could not be saved. The lists show the current state; please try again.',
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockAdmin.getKeys).toHaveBeenCalledTimes(4);
  });

  it('offers a retry when the lists cannot be loaded', async () => {
    mockAdmin.getKeys.mockRejectedValueOnce(new Error('down'));
    render(<AdminHardwareKeysScreen />);

    expect(await screen.findByText('The hardware keys could not be loaded.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await section('Waiting for approval')).toBeInTheDocument();
  });

  it('keeps the lists of the newest load when an older answer arrives late', async () => {
    const resolvers: ((keys: StaffHardwareKey[]) => void)[] = [];
    let failSecond: () => void = () => undefined;
    mockAdmin.getKeys
      // first load: both lists answer late
      .mockReturnValueOnce(new Promise((resolve) => resolvers.push(resolve)))
      .mockReturnValueOnce(new Promise((resolve) => resolvers.push(resolve)))
      // second load: fails late
      .mockReturnValueOnce(new Promise((_resolve, reject) => (failSecond = () => reject(new Error('late')))))
      .mockReturnValueOnce(new Promise(() => undefined));
    const { rerender } = render(<AdminHardwareKeysScreen />);

    // two newer loads replace the first ones (the session flips twice), then the old answers arrive
    for (let i = 0; i < 2; i++) {
      mockIsLoggedIn = false;
      rerender(<AdminHardwareKeysScreen />);
      mockIsLoggedIn = true;
      rerender(<AdminHardwareKeysScreen />);
    }
    expect(await section('Waiting for approval')).toBeInTheDocument();

    await act(async () => {
      resolvers.forEach((resolve) => resolve([]));
      failSecond();
    });
    expect(screen.getByText('SHA256:pending')).toBeInTheDocument();
    expect(screen.queryByText('The hardware keys could not be loaded.')).not.toBeInTheDocument();
  });
});
