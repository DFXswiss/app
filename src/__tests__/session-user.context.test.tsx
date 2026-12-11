// SessionUserProvider: reloads the SDK user when the session changes while logged in and hands out
// only the user loaded for the current session, so nothing decides on the previous session's data.

type MockSession = { address?: string; user?: number; account: number; role: string };

let mockIsLoggedIn = true;
let mockSession: MockSession | undefined;
let mockUser: object | undefined;
let mockIsUserLoading = false;
const mockReloadUser = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useAuthContext: () => ({ session: mockSession }),
  useSessionContext: () => ({ isLoggedIn: mockIsLoggedIn }),
  useUserContext: () => ({ user: mockUser, isUserLoading: mockIsUserLoading, reloadUser: mockReloadUser }),
}));

import { render, renderHook, screen } from '@testing-library/react';
import { SessionUserProvider, sessionIdentity, useSessionUser } from 'src/contexts/session-user.context';

const partnerSession: MockSession = { address: '0xa', user: 1, account: 1, role: 'Partner' };
const userSession: MockSession = { address: '0xb', user: 2, account: 1, role: 'User' };
const partnerUser = { name: 'partner user' };
const plainUser = { name: 'plain user' };

function Probe(): JSX.Element {
  const { user } = useSessionUser();
  return <div data-testid="user">{user ? (user as unknown as { name: string }).name : 'none'}</div>;
}

function tree(): JSX.Element {
  return (
    <SessionUserProvider>
      <Probe />
    </SessionUserProvider>
  );
}

function shown(): string | null {
  return screen.getByTestId('user').textContent;
}

describe('SessionUserProvider', () => {
  beforeEach(() => {
    mockIsLoggedIn = true;
    mockSession = partnerSession;
    mockUser = partnerUser;
    mockIsUserLoading = false;
    mockReloadUser.mockReset();
  });

  it('names a session by address, user, account and role', () => {
    expect(sessionIdentity(partnerSession)).toBe(JSON.stringify(['0xa', 1, 1, 'Partner']));
  });

  it('hands out no user without the provider', () => {
    const { result } = renderHook(() => useSessionUser());
    expect(result.current.user).toBeUndefined();
  });

  it('hands out the user already loaded for the session it meets on mount, without a reload', () => {
    render(tree());
    expect(shown()).toBe('partner user');
    expect(mockReloadUser).not.toHaveBeenCalled();
  });

  it('hands out no user while logged out', () => {
    mockIsLoggedIn = false;
    render(tree());
    expect(shown()).toBe('none');
  });

  it('hands out no user while logged in without a session', () => {
    mockSession = undefined;
    render(tree());
    expect(shown()).toBe('none');
  });

  it('waits for the load that runs when it mounts', () => {
    mockIsUserLoading = true;
    const view = render(tree());
    expect(shown()).toBe('none');

    mockUser = { name: 'reloaded' };
    mockIsUserLoading = false;
    view.rerender(tree());
    expect(shown()).toBe('reloaded');
    expect(mockReloadUser).not.toHaveBeenCalled();
  });

  it('leaves the load at login to the SDK and hands the user out once it arrived', () => {
    mockIsLoggedIn = false;
    mockUser = undefined;
    const view = render(tree());

    mockIsLoggedIn = true;
    view.rerender(tree());
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(shown()).toBe('none');

    mockIsUserLoading = true;
    view.rerender(tree());
    mockUser = partnerUser;
    mockIsUserLoading = false;
    view.rerender(tree());
    expect(shown()).toBe('partner user');
  });

  it('reloads the user on a switch while logged in and hides the old one until the new one arrived', () => {
    const view = render(tree());

    mockSession = userSession;
    view.rerender(tree());
    expect(mockReloadUser).toHaveBeenCalledTimes(1);
    expect(shown()).toBe('none');

    // A render before the load started changes nothing.
    view.rerender(tree());
    expect(shown()).toBe('none');

    mockIsUserLoading = true;
    view.rerender(tree());
    expect(shown()).toBe('none');

    mockUser = plainUser;
    mockIsUserLoading = false;
    view.rerender(tree());
    expect(shown()).toBe('plain user');
    expect(mockReloadUser).toHaveBeenCalledTimes(1);
  });

  it('reloads when only the role of the session changes', () => {
    const view = render(tree());
    mockSession = { ...partnerSession, role: 'Admin' };
    view.rerender(tree());
    expect(mockReloadUser).toHaveBeenCalledTimes(1);
    expect(shown()).toBe('none');
  });

  it('keeps the old user hidden when the reload brings no new user', () => {
    const view = render(tree());
    mockSession = userSession;
    view.rerender(tree());
    mockIsUserLoading = true;
    view.rerender(tree());
    mockIsUserLoading = false;
    view.rerender(tree());
    expect(shown()).toBe('none');
  });

  it('keeps waiting when the load ends without a user', () => {
    const view = render(tree());
    mockSession = userSession;
    view.rerender(tree());
    mockIsUserLoading = true;
    mockUser = undefined;
    view.rerender(tree());
    mockIsUserLoading = false;
    view.rerender(tree());
    expect(shown()).toBe('none');
  });

  it('waits again when the session comes back before its user was reloaded', () => {
    const view = render(tree());
    mockSession = userSession;
    view.rerender(tree());
    mockSession = partnerSession;
    view.rerender(tree());
    expect(mockReloadUser).toHaveBeenCalledTimes(2);
    expect(shown()).toBe('none');
  });

  it('hands out a user that changes within the same session without a reload', () => {
    const view = render(tree());
    mockUser = { name: 'updated' };
    view.rerender(tree());
    expect(shown()).toBe('updated');
    expect(mockReloadUser).not.toHaveBeenCalled();
  });

  it('drops the user at logout and does not hand out a later user of no session', () => {
    const view = render(tree());
    mockIsLoggedIn = false;
    view.rerender(tree());
    expect(shown()).toBe('none');

    mockIsUserLoading = true;
    view.rerender(tree());
    mockIsUserLoading = false;
    mockUser = plainUser;
    view.rerender(tree());
    expect(shown()).toBe('none');
    expect(mockReloadUser).not.toHaveBeenCalled();
  });
});
