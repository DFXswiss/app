// SessionUserProvider: loads the user once per session through the SDK's user fetch and hands out
// only an answer requested for the current session, so nothing decides on another session's data.
// Every fetch is held in a deferred promise and settled by the test, so the order of the answers is
// the test's choice (#1702).

type MockSession = { address?: string; user?: number; account: number; role: string };

interface Deferred {
  resolve: (user: object) => void;
  reject: (reason: unknown) => void;
}

let mockIsLoggedIn = true;
let mockSession: MockSession | undefined;
// The SDK's own user context: still holds and loads the previous session's user. The provider must
// not hand it out; a replaced user of the session's account is only a reason to load again.
let mockSdkUser: object | undefined;
let mockSdkUserLoading = false;
const mockFetches: Deferred[] = [];
// The implementation is set in beforeEach: the Jest setup resets mock implementations before each test.
const mockGetUser = jest.fn();

function holdFetches(): void {
  mockGetUser.mockImplementation(
    () =>
      new Promise<object>((resolve, reject) => {
        mockFetches.push({ resolve, reject });
      }),
  );
}

jest.mock('@dfx.swiss/react', () => ({
  useAuthContext: () => ({ session: mockSession }),
  useSessionContext: () => ({ isLoggedIn: mockIsLoggedIn }),
  useUser: () => ({ getUser: mockGetUser }),
  useUserContext: () => ({ user: mockSdkUser, isUserLoading: mockSdkUserLoading }),
}));

import { act, render, renderHook, screen } from '@testing-library/react';
import { StrictMode, useEffect, useLayoutEffect } from 'react';
import {
  RETRY_DELAYS_MS,
  SessionUserProvider,
  sessionIdentity,
  useSessionUser,
} from 'src/contexts/session-user.context';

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

// An answer of the API is the user of the session's account (every session here is of account 1) unless it names another.
async function answer(index: number, user: object): Promise<void> {
  await act(async () => mockFetches[index].resolve(user && { accountId: 1, ...user }));
}

const foreignUser = { name: 'foreign user', accountId: 2 };

async function fail(index: number): Promise<void> {
  await act(async () => mockFetches[index].reject(new Error('Network error')));
}

describe('SessionUserProvider', () => {
  beforeEach(() => {
    mockIsLoggedIn = true;
    mockSession = partnerSession;
    mockSdkUser = partnerUser;
    mockSdkUserLoading = false;
    mockFetches.length = 0;
    mockGetUser.mockReset();
    holdFetches();
  });

  it('names a session by address, user, account and role', () => {
    expect(sessionIdentity(partnerSession)).toBe(JSON.stringify(['0xa', 1, 1, 'Partner']));
  });

  it('hands out no user without the provider', () => {
    const { result } = renderHook(() => useSessionUser());
    expect(result.current.user).toBeUndefined();
  });

  it('loads nothing and hands out no user while logged out', () => {
    mockIsLoggedIn = false;
    render(tree());
    expect(shown()).toBe('none');
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('loads nothing and hands out no user while logged in without a session', () => {
    mockSession = undefined;
    render(tree());
    expect(shown()).toBe('none');
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('loads the user of the session it meets and hands it out once it answered, not the SDK user before', async () => {
    render(tree());
    expect(mockGetUser).toHaveBeenCalledTimes(1);
    expect(shown()).toBe('none');

    await answer(0, { name: 'loaded' });
    expect(shown()).toBe('loaded');
  });

  it('loads the user at login', async () => {
    mockIsLoggedIn = false;
    const view = render(tree());

    mockIsLoggedIn = true;
    view.rerender(tree());
    expect(mockGetUser).toHaveBeenCalledTimes(1);
    expect(shown()).toBe('none');

    await answer(0, partnerUser);
    expect(shown()).toBe('partner user');
  });

  it('loads again on a switch while logged in and hides the old user until the new one answered', async () => {
    const view = render(tree());
    await answer(0, partnerUser);
    expect(shown()).toBe('partner user');

    mockSession = userSession;
    view.rerender(tree());
    expect(mockGetUser).toHaveBeenCalledTimes(2);
    expect(shown()).toBe('none');

    await answer(1, plainUser);
    expect(shown()).toBe('plain user');
  });

  // (a) of Review 2: the switch comes while the previous session's load still runs.
  it('drops the answer of a load that ran across a switch when it arrives first', async () => {
    mockSdkUserLoading = true;
    const view = render(tree());

    mockSession = userSession;
    view.rerender(tree());
    await answer(0, partnerUser);
    expect(shown()).toBe('none');

    await answer(1, plainUser);
    expect(shown()).toBe('plain user');
  });

  // (b) of Review 2: the previous session's load answers in the very render of the switch.
  it('does not hand out the previous answer in the render of the switch', async () => {
    const view = render(tree());

    await act(async () => {
      mockFetches[0].resolve(partnerUser);
      mockSdkUserLoading = true;
      mockSession = userSession;
      view.rerender(tree());
    });
    expect(shown()).toBe('none');

    await answer(1, plainUser);
    expect(shown()).toBe('plain user');
  });

  it('keeps the new answer when the old one arrives after it', async () => {
    const view = render(tree());
    mockSession = userSession;
    view.rerender(tree());

    await answer(1, plainUser);
    expect(shown()).toBe('plain user');
    await answer(0, partnerUser);
    expect(shown()).toBe('plain user');
  });

  it('hands out no user when the load fails, also not the previous one', async () => {
    const view = render(tree());
    await answer(0, partnerUser);

    mockSession = userSession;
    view.rerender(tree());
    await fail(1);
    expect(shown()).toBe('none');
  });

  it('loads again when only the role of the session changes', async () => {
    const view = render(tree());
    await answer(0, partnerUser);

    mockSession = { ...partnerSession, role: 'Admin' };
    view.rerender(tree());
    expect(mockGetUser).toHaveBeenCalledTimes(2);
    expect(shown()).toBe('none');
  });

  it('waits for a new answer when a session comes back', async () => {
    const view = render(tree());
    await answer(0, partnerUser);

    mockSession = userSession;
    view.rerender(tree());
    mockSession = partnerSession;
    view.rerender(tree());
    expect(mockGetUser).toHaveBeenCalledTimes(3);
    expect(shown()).toBe('none');

    await answer(2, { name: 'partner again' });
    expect(shown()).toBe('partner again');
  });

  it('does not load again while the session stays the same', async () => {
    const view = render(tree());
    await answer(0, partnerUser);
    mockSdkUser = { name: 'sdk update' };
    view.rerender(tree());
    expect(mockGetUser).toHaveBeenCalledTimes(1);
    expect(shown()).toBe('partner user');
  });

  it('drops the user at logout and an answer that arrives afterwards', async () => {
    const view = render(tree());
    mockIsLoggedIn = false;
    view.rerender(tree());
    expect(shown()).toBe('none');

    await answer(0, partnerUser);
    expect(shown()).toBe('none');
  });

  it('drops an answer that arrives after the provider is gone', async () => {
    const view = render(tree());
    view.unmount();
    await answer(0, partnerUser);
    expect(mockGetUser).toHaveBeenCalledTimes(1);
  });

  // The identity of the current session, for a reader that binds its wait for the user to it (the wallet's buy).
  it('names the current session, none while logged out', () => {
    function SessionProbe(): JSX.Element {
      const { session } = useSessionUser();
      return <div data-testid="session">{String(session)}</div>;
    }
    const tree = () => (
      <SessionUserProvider>
        <SessionProbe />
      </SessionUserProvider>
    );
    const view = render(tree());
    expect(screen.getByTestId('session').textContent).toBe(sessionIdentity(partnerSession));
    mockSession = userSession;
    view.rerender(tree());
    expect(screen.getByTestId('session').textContent).toBe(sessionIdentity(userSession));
    mockIsLoggedIn = false;
    view.rerender(tree());
    expect(screen.getByTestId('session').textContent).toBe('undefined');
  });

  // A later load of the same session: asked for with a reason, or started because the SDK replaced its user.
  describe('loads the user of the session again', () => {
    let current: ReturnType<typeof useSessionUser>;

    function RefreshProbe(): JSX.Element {
      current = useSessionUser();
      return <Probe />;
    }

    function refreshTree(): JSX.Element {
      return (
        <SessionUserProvider>
          <RefreshProbe />
        </SessionUserProvider>
      );
    }

    const refresh = (reason: string) => act(async () => current.refreshUser?.(reason));

    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    it('once per reason, keeps the user meanwhile and names it the newest', async () => {
      mockSdkUser = undefined;
      const view = render(refreshTree());
      await answer(0, { name: 'login' });
      expect(current).toMatchObject({ isNewest: false, isRefreshing: false });

      mockSdkUser = { name: 'sdk', accountId: 1 };
      view.rerender(refreshTree());
      await refresh('first');
      await refresh('first');
      expect(mockGetUser).toHaveBeenCalledTimes(2);
      expect(shown()).toBe('login');
      expect(current).toMatchObject({ isSettled: true, isRefreshing: true });

      await answer(1, { name: 'fresh' });
      expect(shown()).toBe('fresh');
      expect(current).toMatchObject({ isNewest: true, isRefreshing: false });
      await refresh('first');
      expect(mockGetUser).toHaveBeenCalledTimes(2);
      await refresh('second');
      expect(mockGetUser).toHaveBeenCalledTimes(3);
    });

    it('takes the answer of the load that started last, whatever the order of the answers', async () => {
      render(refreshTree());
      await refresh('first');
      await refresh('second');
      await answer(2, { name: 'newest' });
      await answer(1, { name: 'older' });
      await fail(0);
      expect(shown()).toBe('newest');
    });

    it.each([
      ['a failure', () => fail(1)],
      ['an empty answer', () => answer(1, undefined as never)],
    ])('for the same reason after %s, which keeps the user known so far', async (_, end) => {
      render(refreshTree());
      await answer(0, partnerUser);
      await refresh('first');
      await end();
      expect(shown()).toBe('partner user');
      expect(current.isRefreshing).toBe(false);

      await refresh('first');
      expect(mockGetUser).toHaveBeenCalledTimes(3);
    });

    it('when the SDK replaces its user of the account after a newer load, and never for one of another account', async () => {
      const view = render(refreshTree());
      await answer(0, partnerUser);

      mockSdkUser = { name: 'sdk of unknown age', accountId: 1 };
      view.rerender(refreshTree());
      expect(mockGetUser).toHaveBeenCalledTimes(2);
      expect(shown()).toBe('partner user');
      await answer(1, { name: 'loaded for it' });
      expect(shown()).toBe('loaded for it');

      mockSdkUser = { name: 'other account', accountId: 2 };
      view.rerender(refreshTree());
      expect(mockGetUser).toHaveBeenCalledTimes(2);
    });

    // The age of the SDK's new user is unknown, so from then on the answer here is disputed: it is no longer the newest
    // until a load that started at or after that moment answers. A failed load leaves it disputed.
    it('no longer names its user the newest once the SDK replaced its own, until a later load answers', async () => {
      const view = render(refreshTree());
      await answer(0, partnerUser);
      expect(current.isNewest).toBe(true);

      mockSdkUser = { name: 'sdk of unknown age', accountId: 1 };
      view.rerender(refreshTree());
      expect(mockGetUser).toHaveBeenCalledTimes(2);
      expect(current).toMatchObject({ isNewest: false, isDisputed: true, isRefreshing: true });

      await fail(1);
      expect(shown()).toBe('partner user');
      expect(current).toMatchObject({ isNewest: false, isDisputed: true, isRefreshing: false });

      await refresh('again');
      expect(current.isNewest).toBe(false);
      await answer(2, { name: 'fresh' });
      expect(shown()).toBe('fresh');
      expect(current).toMatchObject({ isNewest: true, isDisputed: false });
    });

    // confirmedReason tells a reader that the user is at least as new as the KYC answer behind a reason.
    it('confirms a reason only with the answer of its own load or a later one, and only for its session', async () => {
      const view = render(refreshTree());
      await refresh('first');
      await answer(0, partnerUser);
      expect(current.confirmedReason).toBeUndefined();

      await answer(1, { name: 'fresh' });
      expect(current.confirmedReason).toBe('first');

      mockSession = userSession;
      view.rerender(refreshTree());
      expect(current.confirmedReason).toBeUndefined();
    });

    // A confirmed reason belongs to the session it was confirmed in: neither a logout and a login with the same identity
    // nor a way to another session and back brings it back before a load of the new session confirms it again.
    it('drops the confirmed reason at a logout and login of the same session and on a way back to it', async () => {
      const view = render(refreshTree());
      await answer(0, partnerUser);
      await refresh('first');
      await answer(1, { name: 'fresh' });
      expect(current.confirmedReason).toBe('first');

      mockIsLoggedIn = false;
      view.rerender(refreshTree());
      mockIsLoggedIn = true;
      view.rerender(refreshTree());
      expect(current.confirmedReason).toBeUndefined();
      await answer(2, partnerUser);
      expect(current.confirmedReason).toBeUndefined();

      await refresh('first');
      expect(mockGetUser).toHaveBeenCalledTimes(4);
      await answer(3, { name: 'fresh again' });
      expect(current.confirmedReason).toBe('first');

      mockSession = userSession;
      view.rerender(refreshTree());
      mockSession = partnerSession;
      view.rerender(refreshTree());
      expect(current.confirmedReason).toBeUndefined();
      await answer(5, partnerUser);
      expect(current.confirmedReason).toBeUndefined();
    });

    // A layout effect runs in the commit before every passive effect: the value it reads in the commit in which the SDK
    // replaces its user is already disputed and no longer the newest.
    it('is disputed in the very commit in which the SDK replaces its user, before the passive effects run', async () => {
      const seen: { isDisputed?: boolean; isNewest?: boolean }[] = [];
      function LayoutProbe(): JSX.Element {
        const { isDisputed, isNewest } = useSessionUser();
        useLayoutEffect(() => {
          seen.push({ isDisputed, isNewest });
        });
        return <Probe />;
      }
      const layoutTree = () => (
        <SessionUserProvider>
          <LayoutProbe />
        </SessionUserProvider>
      );

      const view = render(layoutTree());
      await answer(0, partnerUser);
      expect(seen[seen.length - 1]).toEqual({ isDisputed: false, isNewest: true });

      seen.length = 0;
      mockSdkUser = { name: 'sdk of unknown age', accountId: 1 };
      view.rerender(layoutTree());
      expect(seen[0]).toEqual({ isDisputed: true, isNewest: false });
      expect(seen[seen.length - 1]).toEqual({ isDisputed: true, isNewest: false });
    });

    // A reader that asks once per session (useFreshUserForKyc) asks in the very commit of a change of the session, before
    // the provider took the change, and for the reason it asked for before: the load of the new session carries it.
    it.each([
      ['another address, user and role', userSession, 'answers', true],
      ['another address, user and role', userSession, 'fails', false],
      ['only another address', { ...partnerSession, address: '0xc' }, 'answers', true],
      ['only another address', { ...partnerSession, address: '0xc' }, 'fails', false],
    ])(
      'carries a reason asked in a change to %s of the account into the new load, confirmed only when it %s',
      async (_, next, _end, ok) => {
        function AskingProbe(): JSX.Element {
          current = useSessionUser();
          const { refreshUser, session } = current;
          useEffect(() => refreshUser?.('kyc'), [session]);
          return <Probe />;
        }
        const askingTree = () => (
          <SessionUserProvider>
            <AskingProbe />
          </SessionUserProvider>
        );

        // the first commit is a change too, from no session to the first one
        const view = render(askingTree());
        expect(mockGetUser).toHaveBeenCalledTimes(1);
        await answer(0, partnerUser);
        expect(current.confirmedReason).toBe('kyc');

        // another session of the same account
        mockSession = next;
        view.rerender(askingTree());
        expect(mockGetUser).toHaveBeenCalledTimes(2);
        expect(current.confirmedReason).toBeUndefined();
        await (ok ? answer(1, plainUser) : fail(1));
        expect(current.confirmedReason).toBe(ok ? 'kyc' : undefined);
      },
    );

    // An answer counts only when its accountId equals the session's account; any other answer counts as a failed load.
    it('hands out no user when the first load answers with another account, and settles without one', async () => {
      render(refreshTree());
      await answer(0, foreignUser);
      expect(shown()).toBe('none');
      expect(current).toMatchObject({ user: undefined, isSettled: true });
    });

    it('keeps the user known so far and confirms nothing when a refresh answers with another account', async () => {
      render(refreshTree());
      await answer(0, partnerUser);
      await refresh('first');
      await answer(1, foreignUser);
      expect(shown()).toBe('partner user');
      expect(current.confirmedReason).toBeUndefined();

      // as after a failure, the same reason loads again
      await refresh('first');
      expect(mockGetUser).toHaveBeenCalledTimes(3);
      await answer(2, { name: 'fresh' });
      expect(current.confirmedReason).toBe('first');
    });

    it('keeps the dispute and tries again when the load of a dispute answers with another account', async () => {
      jest.useFakeTimers();
      const view = render(refreshTree());
      await answer(0, partnerUser);
      mockSdkUser = { name: 'sdk of unknown age', accountId: 1 };
      view.rerender(refreshTree());
      await answer(1, foreignUser);
      expect(shown()).toBe('partner user');
      expect(current.isDisputed).toBe(true);

      await act(async () => jest.advanceTimersByTime(RETRY_DELAYS_MS[0]));
      expect(mockGetUser).toHaveBeenCalledTimes(3);
      await answer(2, { name: 'fresh' });
      expect(shown()).toBe('fresh');
      expect(current.isDisputed).toBe(false);
    });

    // A failed load of a dispute is tried again after each wait of RETRY_DELAYS_MS and then after its last wait every
    // time, so a reader never waits for a try nobody plans; a request in between loads at once and can end the dispute.
    it('keeps trying a failed load of a dispute on a capped backoff, and loads at once with a request', async () => {
      jest.useFakeTimers();
      const view = render(refreshTree());
      await answer(0, partnerUser);
      mockSdkUser = { name: 'sdk of unknown age', accountId: 1 };
      view.rerender(refreshTree());
      expect(mockGetUser).toHaveBeenCalledTimes(2);

      const last = RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1];
      const waits = [...RETRY_DELAYS_MS, last, last, last];
      for (let i = 0; i < waits.length; i++) {
        await fail(i + 1);
        await act(async () => jest.advanceTimersByTime(waits[i] - 1));
        expect(mockGetUser).toHaveBeenCalledTimes(i + 2);
        await act(async () => jest.advanceTimersByTime(1));
        expect(mockGetUser).toHaveBeenCalledTimes(i + 3);
      }
      expect(current.isDisputed).toBe(true);

      await refresh('next');
      expect(mockGetUser).toHaveBeenCalledTimes(waits.length + 3);
      await answer(waits.length + 2, { name: 'fresh' });
      expect(shown()).toBe('fresh');
      expect(current).toMatchObject({ isDisputed: false, confirmedReason: 'next' });
    });

    it('tries a failed load of a dispute again at once when the browser is online again or the page visible', async () => {
      jest.useFakeTimers();
      const view = render(refreshTree());
      await answer(0, partnerUser);
      mockSdkUser = { name: 'sdk of unknown age', accountId: 1 };
      view.rerender(refreshTree());
      await fail(1);
      await act(async () => window.dispatchEvent(new Event('online')));
      expect(mockGetUser).toHaveBeenCalledTimes(3);

      await fail(2);
      const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      await act(async () => document.dispatchEvent(new Event('visibilitychange')));
      expect(mockGetUser).toHaveBeenCalledTimes(3);
      visibility.mockReturnValue('visible');
      await act(async () => document.dispatchEvent(new Event('visibilitychange')));
      expect(mockGetUser).toHaveBeenCalledTimes(4);

      // nothing waits while that try runs, and the try planned before it was taken along
      await act(async () => window.dispatchEvent(new Event('online')));
      await act(async () => jest.advanceTimersByTime(600000));
      expect(mockGetUser).toHaveBeenCalledTimes(4);
      await answer(3, { name: 'fresh' });
      expect(current.isDisputed).toBe(false);
    });

    // The load of the reason asked for last failed: the provider loads nothing itself for it, a reader that still shows
    // the reason asks again when askAgain changes, after the wait or at once when the browser is online again.
    it('changes askAgain after a failed load of the reason asked last, once the wait is over or at once online', async () => {
      jest.useFakeTimers();
      render(refreshTree());
      await answer(0, partnerUser);
      await refresh('first');
      const before = current.askAgain as number;
      await fail(1);
      await act(async () => jest.advanceTimersByTime(RETRY_DELAYS_MS[0] - 1));
      expect(current.askAgain).toBe(before);
      await act(async () => jest.advanceTimersByTime(1));
      expect(current.askAgain).toBe(before + 1);
      expect(mockGetUser).toHaveBeenCalledTimes(2);

      await refresh('first');
      await fail(2);
      await act(async () => window.dispatchEvent(new Event('online')));
      expect(current.askAgain).toBe(before + 2);

      // the reader asked again itself before the wait was over: the planned try asks for nothing more
      await refresh('first');
      await fail(3);
      await refresh('first');
      expect(mockGetUser).toHaveBeenCalledTimes(5);
      await act(async () => jest.advanceTimersByTime(600000));
      expect(current.askAgain).toBe(before + 2);

      // the failed load of a reason asked before the last one plans no try
      await refresh('second');
      await fail(4);
      await act(async () => jest.advanceTimersByTime(600000));
      expect(current.askAgain).toBe(before + 2);
    });

    // A refresh for a reason starts, the SDK then replaces its user, and the load of that dispute carries the reason. When
    // the refresh fails, the reason waits for the load of the dispute, not for the refresh: after that load answered, no
    // try asks for the reason again and the reason loads nothing more. A failed load that is the pending one of its
    // reason is still tried again.
    it.each([
      ['after the wait', () => act(async () => jest.advanceTimersByTime(600000))],
      ['when the browser is online again', () => act(async () => window.dispatchEvent(new Event('online')))],
    ])('tries no reason again %s when its refresh fails after a dispute load took it over', async (_, tryAgain) => {
      jest.useFakeTimers();
      const view = render(refreshTree());
      await answer(0, partnerUser);
      await refresh('R');
      mockSdkUser = { name: 'sdk of unknown age', accountId: 1 };
      view.rerender(refreshTree());
      expect(mockGetUser).toHaveBeenCalledTimes(3);
      const before = current.askAgain as number;

      await fail(1);
      await answer(2, { name: 'fresh' });
      expect(current).toMatchObject({ isDisputed: false, confirmedReason: 'R' });
      await tryAgain();
      expect(current.askAgain).toBe(before);
      await refresh('R');
      expect(mockGetUser).toHaveBeenCalledTimes(3);

      // the pending load of a reason that fails is tried again
      await refresh('S');
      expect(mockGetUser).toHaveBeenCalledTimes(4);
      await fail(3);
      await tryAgain();
      expect(current.askAgain).toBe(before + 1);
      await refresh('S');
      expect(mockGetUser).toHaveBeenCalledTimes(5);
    });

    // The SDK replaces its user, and while the load of that dispute runs a reader asks for a reason. When the load of the
    // dispute fails first, the load of the reason carries the dispute: the reason keeps its place and no try is planned.
    it('leaves a failed load of a dispute to a later load of a reason, whose answer confirms the reason', async () => {
      jest.useFakeTimers();
      const view = render(refreshTree());
      await answer(0, partnerUser);
      mockSdkUser = { name: 'sdk of unknown age', accountId: 1 };
      view.rerender(refreshTree());
      await refresh('S');
      expect(mockGetUser).toHaveBeenCalledTimes(3);
      const before = current.askAgain as number;

      await fail(1);
      await act(async () => jest.advanceTimersByTime(600000));
      await act(async () => window.dispatchEvent(new Event('online')));
      expect(mockGetUser).toHaveBeenCalledTimes(3);
      expect(current).toMatchObject({ isDisputed: true, askAgain: before });
      await refresh('S');
      expect(mockGetUser).toHaveBeenCalledTimes(3);

      await answer(2, { name: 'fresh' });
      expect(shown()).toBe('fresh');
      expect(current).toMatchObject({ isDisputed: false, confirmedReason: 'S', askAgain: before });
      await refresh('S');
      await act(async () => jest.advanceTimersByTime(600000));
      expect(mockGetUser).toHaveBeenCalledTimes(3);
    });

    // As above, but the load of the reason fails too: the dispute is tried again, and that try carries the reason.
    it.each([
      ['after the wait', () => act(async () => jest.advanceTimersByTime(RETRY_DELAYS_MS[0]))],
      ['when the browser is online again', () => act(async () => window.dispatchEvent(new Event('online')))],
    ])('retries the dispute with the reason %s when the later reason load fails too', async (_, tryAgain) => {
      jest.useFakeTimers();
      const view = render(refreshTree());
      await answer(0, partnerUser);
      mockSdkUser = { name: 'sdk of unknown age', accountId: 1 };
      view.rerender(refreshTree());
      await refresh('S');
      await fail(1);
      await act(async () => jest.advanceTimersByTime(600000));
      await fail(2);
      expect(mockGetUser).toHaveBeenCalledTimes(3);
      expect(current.isDisputed).toBe(true);

      await tryAgain();
      expect(mockGetUser).toHaveBeenCalledTimes(4);
      await refresh('S');
      expect(mockGetUser).toHaveBeenCalledTimes(4);
      await answer(3, { name: 'fresh' });
      expect(current).toMatchObject({ isDisputed: false, confirmedReason: 'S' });
    });

    // A new replacement of the SDK's user starts a new dispute load, which carries the reason: a failed load of the reason
    // that carried the dispute before plans no try of its own.
    it('plans no try for a failed load of a reason that carried a dispute once a new dispute load runs', async () => {
      jest.useFakeTimers();
      const view = render(refreshTree());
      await answer(0, partnerUser);
      mockSdkUser = { name: 'sdk of unknown age', accountId: 1 };
      view.rerender(refreshTree());
      await refresh('S');
      await fail(1);
      mockSdkUser = { name: 'another sdk user', accountId: 1 };
      view.rerender(refreshTree());
      expect(mockGetUser).toHaveBeenCalledTimes(4);

      await fail(2);
      await act(async () => jest.advanceTimersByTime(600000));
      expect(mockGetUser).toHaveBeenCalledTimes(4);
      await answer(3, { name: 'fresh' });
      expect(current).toMatchObject({ isDisputed: false, confirmedReason: 'S' });
    });

    // The load of a dispute fails, then the load of the reason that carried it: the try of the dispute waits. A reader
    // that asks for the reason before that try (a remount) starts a load that carries the dispute: the planned try is
    // cancelled, and only a failure of that load plans it again.
    it.each([
      ['after the wait', () => act(async () => jest.advanceTimersByTime(600000))],
      ['when the browser is online again', () => act(async () => window.dispatchEvent(new Event('online')))],
    ])('gives a waiting dispute try to a new reason load %s, tried again only on its failure', async (_, tryAgain) => {
      jest.useFakeTimers();
      const view = render(refreshTree());
      await answer(0, partnerUser);
      mockSdkUser = { name: 'sdk of unknown age', accountId: 1 };
      view.rerender(refreshTree());
      await refresh('S');
      await fail(1);
      await fail(2);
      expect(current.isDisputed).toBe(true);

      await refresh('S');
      expect(mockGetUser).toHaveBeenCalledTimes(4);
      await tryAgain();
      expect(mockGetUser).toHaveBeenCalledTimes(4);
      await refresh('S');
      expect(mockGetUser).toHaveBeenCalledTimes(4);

      await fail(3);
      await tryAgain();
      expect(mockGetUser).toHaveBeenCalledTimes(5);
      await refresh('S');
      expect(mockGetUser).toHaveBeenCalledTimes(5);
      await answer(4, { name: 'fresh' });
      expect(current).toMatchObject({ isDisputed: false, confirmedReason: 'S' });
    });

    // The load of a dispute fails with no later load running, so its try waits; a reason asked then starts a load that
    // carries the dispute: no try follows, and its answer ends the dispute and confirms the reason.
    it('cancels the waiting try of a failed dispute load for a later reason load, whose answer ends it', async () => {
      jest.useFakeTimers();
      const view = render(refreshTree());
      await answer(0, partnerUser);
      mockSdkUser = { name: 'sdk of unknown age', accountId: 1 };
      view.rerender(refreshTree());
      await fail(1);

      await refresh('T');
      expect(mockGetUser).toHaveBeenCalledTimes(3);
      await act(async () => jest.advanceTimersByTime(600000));
      await act(async () => window.dispatchEvent(new Event('online')));
      expect(mockGetUser).toHaveBeenCalledTimes(3);
      expect(current.isDisputed).toBe(true);

      await answer(2, { name: 'fresh' });
      expect(current).toMatchObject({ isDisputed: false, confirmedReason: 'T' });
      await act(async () => jest.advanceTimersByTime(600000));
      expect(mockGetUser).toHaveBeenCalledTimes(3);
    });

    // A load of a dispute that fails after the provider is gone no longer counts: it plans no try, and neither does the
    // browser coming back online.
    it('plans no try when the load of a dispute fails after the provider is gone', async () => {
      jest.useFakeTimers();
      const view = render(refreshTree());
      await answer(0, partnerUser);
      mockSdkUser = { name: 'sdk of unknown age', accountId: 1 };
      view.rerender(refreshTree());
      expect(mockGetUser).toHaveBeenCalledTimes(2);

      view.unmount();
      await fail(1);
      await act(async () => window.dispatchEvent(new Event('online')));
      await act(async () => jest.advanceTimersByTime(600000));
      expect(mockGetUser).toHaveBeenCalledTimes(2);
    });

    // React's StrictMode ends the first mount and mounts again: the load of the first mount no longer counts, the second
    // mount loads the user again and hands out that answer.
    it('loads again on the second mount of StrictMode and hands out its answer', async () => {
      render(<StrictMode>{refreshTree()}</StrictMode>);
      expect(mockGetUser).toHaveBeenCalledTimes(2);
      await answer(0, partnerUser);
      expect(shown()).toBe('none');
      await answer(1, { name: 'second mount' });
      expect(shown()).toBe('second mount');
    });

    // A login without a user of the SDK: the provider's first load started before the SDK had one, so the SDK's first user
    // of the account and that load's answer are of unknown order. When they grant alike the SDK's user is the baseline;
    // when they grant otherwise, in either order, the answer is disputed until a load started then answers. Every later
    // replacement of the SDK's user disputes it too, also one back to an earlier object.
    describe('after a login without a user of the SDK', () => {
      const grant = { capabilities: { requestLimitIncrease: { available: true } } };
      const denial = { capabilities: { requestLimitIncrease: { available: false } } };

      beforeEach(() => {
        mockSdkUser = undefined;
      });

      it("disputes the SDK's first user that grants otherwise than the answer before it", async () => {
        const view = render(refreshTree());
        await answer(0, { name: 'denied', ...denial });
        expect(current).toMatchObject({ isNewest: false, isDisputed: false });

        mockSdkUser = { name: 'older sdk grant', accountId: 1, ...grant };
        view.rerender(refreshTree());
        expect(current).toMatchObject({ isNewest: false, isDisputed: true });
        expect(mockGetUser).toHaveBeenCalledTimes(2);

        await answer(1, { name: 'fresh denial', ...denial });
        expect(shown()).toBe('fresh denial');
        expect(current).toMatchObject({ isNewest: true, isDisputed: false });
      });

      it("disputes the answer that grants otherwise than the SDK's first user before it", async () => {
        const view = render(refreshTree());
        mockSdkUser = { name: 'older sdk grant', accountId: 1, ...grant };
        view.rerender(refreshTree());
        expect(current.isDisputed).toBe(false);
        expect(mockGetUser).toHaveBeenCalledTimes(1);

        await answer(0, { name: 'denied', ...denial });
        expect(current).toMatchObject({ isNewest: false, isDisputed: true });
        expect(mockGetUser).toHaveBeenCalledTimes(2);

        await answer(1, { name: 'fresh grant', ...grant });
        expect(current).toMatchObject({ isNewest: true, isDisputed: false });
      });

      it("takes the SDK's first user that grants alike as the baseline, in either order", async () => {
        const view = render(refreshTree());
        mockSdkUser = { name: 'sdk', accountId: 1, ...denial };
        view.rerender(refreshTree());
        await answer(0, { name: 'denied', ...denial });
        expect(current).toMatchObject({ isNewest: false, isDisputed: false });

        mockSession = userSession;
        mockSdkUser = undefined;
        view.rerender(refreshTree());
        await answer(1, { name: 'denied', ...denial });
        mockSdkUser = { name: 'sdk', accountId: 1, ...denial };
        view.rerender(refreshTree());
        expect(current).toMatchObject({ isNewest: false, isDisputed: false });
        expect(mockGetUser).toHaveBeenCalledTimes(2);
      });

      it.each([
        ['an answer', () => answer(0, { name: 'denied', ...denial })],
        ['a failed load', () => fail(0)],
      ])('disputes every later replacement of the SDK user, also back to the first, after %s', async (_, end) => {
        const view = render(refreshTree());
        await end();
        const first = { name: 'sdk', accountId: 1, ...denial };
        mockSdkUser = first;
        view.rerender(refreshTree());
        expect(mockGetUser).toHaveBeenCalledTimes(1);

        mockSdkUser = { name: 'older sdk grant', accountId: 1, ...grant };
        view.rerender(refreshTree());
        expect(current.isDisputed).toBe(true);
        expect(mockGetUser).toHaveBeenCalledTimes(2);

        mockSdkUser = first;
        view.rerender(refreshTree());
        expect(mockGetUser).toHaveBeenCalledTimes(3);
        await answer(1, { name: 'started before', ...grant });
        expect(current).toMatchObject({ isNewest: false, isDisputed: true });

        await answer(2, { name: 'fresh', ...denial });
        expect(shown()).toBe('fresh');
        expect(current).toMatchObject({ isNewest: true, isDisputed: false });
      });
    });

    it('ends the dispute with a try that answers, and plans no try for a session left or a provider gone', async () => {
      jest.useFakeTimers();
      const view = render(refreshTree());
      await answer(0, partnerUser);
      mockSdkUser = { name: 'sdk of unknown age', accountId: 1 };
      view.rerender(refreshTree());
      await fail(1);
      await act(async () => jest.advanceTimersByTime(RETRY_DELAYS_MS[0]));
      expect(mockGetUser).toHaveBeenCalledTimes(3);
      await answer(2, { name: 'fresh' });
      expect(current.isDisputed).toBe(false);

      // a new dispute whose load fails, then a change of the session: its planned try is dropped
      mockSdkUser = { name: 'sdk again', accountId: 1 };
      view.rerender(refreshTree());
      expect(mockGetUser).toHaveBeenCalledTimes(4);
      await fail(3);
      mockSession = userSession;
      view.rerender(refreshTree());
      expect(mockGetUser).toHaveBeenCalledTimes(5);
      await act(async () => jest.advanceTimersByTime(600000));
      expect(mockGetUser).toHaveBeenCalledTimes(5);

      // the same after the provider is gone
      await answer(4, plainUser);
      mockSdkUser = { name: 'sdk for the user session', accountId: 1 };
      view.rerender(refreshTree());
      expect(mockGetUser).toHaveBeenCalledTimes(6);
      await fail(5);
      view.unmount();
      await act(async () => jest.advanceTimersByTime(600000));
      expect(mockGetUser).toHaveBeenCalledTimes(6);
    });

    it('keeps the dispute when a load that started before the SDK replaced its user answers', async () => {
      const view = render(refreshTree());
      await answer(0, partnerUser);
      await refresh('first');

      mockSdkUser = { name: 'sdk of unknown age', accountId: 1 };
      view.rerender(refreshTree());
      expect(mockGetUser).toHaveBeenCalledTimes(3);

      await answer(1, { name: 'started before' });
      expect(shown()).toBe('started before');
      expect(current.isNewest).toBe(false);

      await answer(2, { name: 'started after' });
      expect(shown()).toBe('started after');
      expect(current.isNewest).toBe(true);
    });

    // A load asked for with a reason that started before the SDK had a user: the SDK's first user arrives while it runs,
    // so its answer can no longer be told newer than the SDK's, and the load started then decides.
    it('when the SDK gets its first user of the account after a load asked for with a reason', async () => {
      mockSdkUser = undefined;
      const view = render(refreshTree());
      await answer(0, { name: 'login' });
      await refresh('first');
      expect(mockGetUser).toHaveBeenCalledTimes(2);

      mockSdkUser = { name: 'sdk of unknown age', accountId: 1 };
      view.rerender(refreshTree());
      expect(mockGetUser).toHaveBeenCalledTimes(3);
      await answer(1, { name: 'started before' });
      expect(current.isNewest).toBe(false);
      await answer(2, { name: 'started after' });
      expect(shown()).toBe('started after');
      expect(current.isNewest).toBe(true);
    });

    it('ends the dispute with the session it belongs to', async () => {
      const view = render(refreshTree());
      await answer(0, partnerUser);
      mockSdkUser = { name: 'sdk of unknown age', accountId: 1 };
      view.rerender(refreshTree());
      expect(current.isNewest).toBe(false);

      mockSession = userSession;
      view.rerender(refreshTree());
      await answer(2, plainUser);
      expect(current.isNewest).toBe(true);
      await fail(1);
      expect(current.isNewest).toBe(true);
    });

    it('not at all while logged out, and a reason of a session left behind does not count for the next', async () => {
      const view = render(refreshTree());
      await answer(0, partnerUser);
      await refresh('first');

      mockIsLoggedIn = false;
      view.rerender(refreshTree());
      await refresh('first');
      expect(mockGetUser).toHaveBeenCalledTimes(2);

      mockIsLoggedIn = true;
      view.rerender(refreshTree());
      await answer(1, { name: 'left behind' });
      expect(shown()).toBe('none');
      await refresh('first');
      expect(mockGetUser).toHaveBeenCalledTimes(4);
    });
  });

  // isSettled tells a reader that must not wait forever (the RealUnit staff gate) "still loading" from "no user for
  // this session".
  describe('isSettled', () => {
    function SettledProbe(): JSX.Element {
      const { isSettled } = useSessionUser();
      return <div data-testid="settled">{String(isSettled)}</div>;
    }

    function settledTree(): JSX.Element {
      return (
        <SessionUserProvider>
          <SettledProbe />
        </SessionUserProvider>
      );
    }

    const settled = (): string | null => screen.getByTestId('settled').textContent;

    it('is not settled while logged out', () => {
      mockIsLoggedIn = false;
      render(settledTree());
      expect(settled()).toBe('false');
    });

    it('settles with the answer of the session and again after a switch only with the new answer', async () => {
      const view = render(settledTree());
      expect(settled()).toBe('false');
      await answer(0, partnerUser);
      expect(settled()).toBe('true');

      mockSession = userSession;
      view.rerender(settledTree());
      expect(settled()).toBe('false');
      await answer(1, plainUser);
      expect(settled()).toBe('true');
    });

    it('settles without a user when the load of the session fails', async () => {
      render(settledTree());
      await fail(0);
      expect(settled()).toBe('true');
    });

    it('is not settled by the failure of a load that ran across a switch', async () => {
      const view = render(settledTree());
      mockSession = userSession;
      view.rerender(settledTree());

      await fail(0);
      expect(settled()).toBe('false');
      await answer(1, plainUser);
      expect(settled()).toBe('true');
    });
  });
});
