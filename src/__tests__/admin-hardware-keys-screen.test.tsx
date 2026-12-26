// The admin page of the staff YubiKeys: lists, approve / reject / revoke with a confirmation that names person and
// key, failed loads and saves, and late answers of an older load.

import type { JSX } from 'react';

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
jest.mock('src/hooks/guard.hook', () => ({ useAdminGuard: () => mockAdminGuard() }));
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
  publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPendingKeyOfTheTest',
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
  publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMailOnlyKeyOfTheTest',
  serial: undefined,
  firmware: undefined,
  path: 'Piv' as StaffHardwareKey['path'],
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
    // columns: person, account, code, path
    for (const fingerprint of ['SHA256:pending', 'SHA256:mailonly']) {
      const row = within(pending.getByText(fingerprint).closest('tr') as HTMLElement);
      expect(row.getAllByRole('cell')[3]).toHaveTextContent(/^Helper \(PIV\)$/);
    }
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
        'The key SHA256:active of #103 (Browser (WebAuthn)) stops working within a minute. The other keys of #103 stay active, also the same YubiKey on the other path, and must be revoked separately.',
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

  // The approval of the active keys (stored whatever the position of the API's approval switch)
  describe('approval of active keys', () => {
    const approvedKey: StaffHardwareKey = {
      ...unusedKey,
      approved: true,
      approvedAt: '2026-12-10T09:00:00.000Z',
      approvedBy: 900,
    };
    // approved without an admin of record: a key planted approved (the e2e harness sets approvedAt only), whose
    // approvedBy is null, so the API leaves it out
    const approvedWithoutAdmin: StaffHardwareKey = {
      ...unusedKey,
      id: 5,
      fingerprint: 'SHA256:bare',
      approved: true,
      approvedAt: '2026-12-09T15:00:00.000Z',
    };
    // not approved: the API sends approved false and leaves approvedAt and approvedBy out
    const waitingWebAuthn: StaffHardwareKey = { ...activeKey, approved: false };
    const waitingPiv: StaffHardwareKey = { ...unusedKey, id: 6, fingerprint: 'SHA256:waitingpiv', approved: false };

    const rowOf = (region: HTMLElement, fingerprint: string) =>
      within(within(region).getByText(fingerprint).closest('tr') as HTMLElement);

    it('shows who approved a key and when, and which key waits', async () => {
      answerLists([], [approvedKey, approvedWithoutAdmin, waitingWebAuthn]);
      render(<AdminHardwareKeysScreen />);
      const active = await section('Active keys');

      expect(within(active).getByRole('columnheader', { name: 'Approval' })).toBeInTheDocument();
      const approved = rowOf(active, 'SHA256:unused');
      expect(approved.getByText('Approved')).toBeInTheDocument();
      expect(approved.getByText('by #900')).toBeInTheDocument();
      expect(approved.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();

      // no admin of record: '-' instead of the account, and the time of the approval
      const bare = rowOf(active, 'SHA256:bare');
      expect(bare.getByText('Approved')).toBeInTheDocument();
      expect(bare.getAllByText('-').length).toBeGreaterThanOrEqual(2);
      expect(bare.queryByText(/^by #/)).not.toBeInTheDocument();
      expect(bare.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();

      const waiting = rowOf(active, 'SHA256:active');
      expect(waiting.getByText('Not approved yet')).toBeInTheDocument();
      // the cell does not use the words of the list of Pending keys
      expect(waiting.queryByText('Waiting for approval')).not.toBeInTheDocument();
      expect(waiting.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
      expect(waiting.getByRole('button', { name: 'Revoke' })).toBeInTheDocument();
    });

    // an API from before the approval sends approved on none of its keys
    it('shows no approval state and no approve action for an API without the approval', async () => {
      answerLists([], [{ ...activeKey, id: 7, fingerprint: 'SHA256:old' }]);
      render(<AdminHardwareKeysScreen />);
      const active = await section('Active keys');

      // an API that sends no approval: no state and no action
      const old = rowOf(active, 'SHA256:old');
      expect(old.queryByText('Not approved yet')).not.toBeInTheDocument();
      expect(old.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
      // the pending list has no approval column
      expect(
        within(await section('Waiting for approval')).queryByRole('columnheader', { name: 'Approval' }),
      ).not.toBeInTheDocument();
    });

    it('spans the empty active list over the approval column as well', async () => {
      answerLists([], []);
      render(<AdminHardwareKeysScreen />);
      const cell = await screen.findByText('No YubiKey is active.');
      expect(cell).toHaveAttribute('colspan', '9');
      expect(screen.getByText('No YubiKey is waiting for approval.')).toHaveAttribute('colspan', '7');
    });

    it('approves an active WebAuthn key after a confirmation of the registration in person or by phone', async () => {
      answerLists([], [waitingWebAuthn]);
      render(<AdminHardwareKeysScreen />);
      fireEvent.click(rowOf(await section('Active keys'), 'SHA256:active').getByRole('button', { name: 'Approve' }));

      const dialog = screen.getByRole('dialog', { name: 'Approve this YubiKey?' });
      expect(dialog).toHaveAttribute('data-destructive', 'false');
      expect(
        within(dialog).getByText(
          /^Only approve when #103 has confirmed to you in person or by phone that they registered this YubiKey in their browser on .+\. From then on, this YubiKey opens the staff area for #103\.$/,
        ),
      ).toBeInTheDocument();

      answerLists(
        [],
        [{ ...waitingWebAuthn, approved: true, approvedAt: '2026-12-10T09:00:00.000Z', approvedBy: 900 }],
      );
      fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm: Approve' }));
      await waitFor(() => expect(mockAdmin.approveKey).toHaveBeenCalledWith(3));
      expect(await screen.findByText('by #900')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('approves an active PIV key after the code check with ssh-keygen', async () => {
      answerLists([], [waitingPiv]);
      render(<AdminHardwareKeysScreen />);
      fireEvent.click(
        rowOf(await section('Active keys'), 'SHA256:waitingpiv').getByRole('button', { name: 'Approve' }),
      );

      const dialog = screen.getByRole('dialog', { name: 'Approve this YubiKey?' });
      expect(within(dialog).getByText(/ssh-keygen -lf shows it .*: SHA256:waitingpiv\./)).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm: Approve' }));
      await waitFor(() => expect(mockAdmin.approveKey).toHaveBeenCalledWith(6));
    });

    it.each([
      [
        'HardwareKeySelfApproval',
        403,
        'You cannot approve a YubiKey of your own account. Another administrator has to approve it.',
      ],
      [
        'HardwareKeyProofRequired',
        403,
        'Your sign-in no longer counts for this change: your YubiKey no longer opens the staff area. Sign out, sign in again with a YubiKey that counts and try again.',
      ],
      [
        'HardwareKeyStatusConflict',
        409,
        'The YubiKey is no longer in a state for this change, for example another administrator approved or revoked it meanwhile. The lists show the current state.',
      ],
      ['SomethingElse', 400, 'The change could not be saved. The lists show the current state; please try again.'],
    ])('names the refusal %s plainly and reloads the lists', async (code, statusCode, text) => {
      answerLists([], [waitingWebAuthn]);
      mockAdmin.approveKey.mockRejectedValue({ statusCode, code, message: 'api' });
      render(<AdminHardwareKeysScreen />);
      fireEvent.click(rowOf(await section('Active keys'), 'SHA256:active').getByRole('button', { name: 'Approve' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm: Approve' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(text);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(mockAdmin.getKeys).toHaveBeenCalledTimes(4);
    });

    it('clears the refusal with the next change that goes through', async () => {
      answerLists([], [waitingWebAuthn]);
      mockAdmin.approveKey.mockRejectedValueOnce({ statusCode: 403, code: 'HardwareKeySelfApproval' });
      render(<AdminHardwareKeysScreen />);
      fireEvent.click(rowOf(await section('Active keys'), 'SHA256:active').getByRole('button', { name: 'Approve' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm: Approve' }));
      expect(await screen.findByRole('alert')).toBeInTheDocument();

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      fireEvent.click(rowOf(await section('Active keys'), 'SHA256:active').getByRole('button', { name: 'Revoke' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm: Revoke' }));
      await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    });
  });
});
