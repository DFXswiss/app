const mockNavigate = jest.fn();

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { createBrowserRouter, createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom';
import {
  browserDepth,
  hasAppHistory,
  isOwnPage,
  parentPage,
  parentPaths,
  TrackedRouter,
  trackAppHistory,
  useBackNavigation,
  useTrackAppHistory,
} from 'src/hooks/back-navigation.hook';
import { FeatureFlags } from 'src/config/feature-flags';

// The way back of a page (CONTRIBUTING.md, "Navigation: the way back"): back one step with a page of the app before
// it, else to the nearest parent page, never nowhere.

const ROUTES = [
  {
    path: '/',
    children: [
      { index: true },
      { path: 'buy' },
      { path: 'buy/info' },
      { path: 'compliance' },
      { path: 'compliance/user/:id' },
      { path: 'compliance/user/:id/kyc-step/:stepId' },
      { path: 'compliance/*' },
    ],
  },
];

function Probe(): JSX.Element {
  useTrackAppHistory();
  const back = useBackNavigation();
  return (
    <button type="button" onClick={back}>
      Back
    </button>
  );
}

// A data router whose navigations the test drives by hand.
function fakeRouter(key: string): TrackedRouter & { emit: (key: string, action: string) => void } {
  let listener: (state: TrackedRouter['state']) => void = () => undefined;
  const router = {
    state: { location: { key }, historyAction: 'POP' },
    subscribe: (next: typeof listener) => {
      listener = next;
      return () => undefined;
    },
    emit: (next: string, action: string) => {
      router.state = { location: { key: next }, historyAction: action };
      listener(router.state);
    },
  };
  return router;
}

function probeRoutes(): { path: string; element: JSX.Element }[] {
  return ['/', '/buy', '/buy/info', '/compliance', '/compliance/user/:id', '/compliance/*'].map((path) => ({
    path,
    element: <Probe />,
  }));
}

describe('useBackNavigation', () => {
  const shippedInternalPages = FeatureFlags.internalPages;

  afterAll(() => {
    FeatureFlags.internalPages = shippedInternalPages;
  });

  beforeEach(() => {
    FeatureFlags.internalPages = true;
    mockNavigate.mockReset();
    window.history.replaceState(null, '', '/');
  });

  describe('browserDepth', () => {
    it("reads the position a browser router keeps when the state is the router's own for the location", () => {
      expect(browserDepth('k2', { idx: 2, key: 'k2' })).toBe(2);
      expect(browserDepth('k0', { idx: 0, key: 'k0' })).toBe(0);
    });

    it('counts a foreign, wiped or malformed state as the first page', () => {
      expect(browserDepth('mine', { idx: 5, key: 'host' })).toBe(0);
      expect(browserDepth('mine', null)).toBe(0);
      expect(browserDepth('mine', undefined)).toBe(0);
      expect(browserDepth('mine', { idx: 'no number', key: 'mine' })).toBe(0);
      expect(browserDepth('mine')).toBe(0);
    });
  });

  describe('trackAppHistory', () => {
    it('counts a push one page deeper, keeps the depth on a replace and returns to it on a pop', () => {
      const router = fakeRouter('first');
      trackAppHistory(router, () => null);
      expect(hasAppHistory({ key: 'first' }, router)).toBe(false);

      // a redirect of the first page (the URL parameters the app strips, a guard) stays the first page
      router.emit('first-replaced', 'REPLACE');
      expect(hasAppHistory({ key: 'first-replaced' }, router)).toBe(false);

      router.emit('second', 'PUSH');
      expect(hasAppHistory({ key: 'second' }, router)).toBe(true);
      router.emit('second-replaced', 'REPLACE');
      expect(hasAppHistory({ key: 'second-replaced' }, router)).toBe(true);

      router.emit('first-replaced', 'POP');
      expect(hasAppHistory({ key: 'first-replaced' }, router)).toBe(false);

      // a state update of the same location (a loader) changes nothing
      router.emit('first-replaced', 'POP');
      expect(hasAppHistory({ key: 'first-replaced' }, router)).toBe(false);
    });

    it('takes the depth the browser kept for a page from before a reload', () => {
      const router = fakeRouter('reloaded');
      const states: Record<string, unknown> = {
        reloaded: { idx: 3, key: 'reloaded' },
        older: { idx: 2, key: 'older' },
      };
      let current = 'reloaded';
      trackAppHistory(router, () => states[current]);
      expect(hasAppHistory({ key: 'reloaded' }, router)).toBe(true);

      current = 'older';
      router.emit('older', 'POP');
      expect(hasAppHistory({ key: 'older' }, router)).toBe(true);

      current = 'unknown';
      router.emit('unknown', 'POP');
      expect(hasAppHistory({ key: 'unknown' }, router)).toBe(false);
    });

    it('follows a router once, however often it is asked', () => {
      const router = fakeRouter('a');
      const subscribe = jest.spyOn(router, 'subscribe');
      trackAppHistory(router);
      trackAppHistory(router);
      hasAppHistory({ key: 'a' }, router);
      expect(subscribe).toHaveBeenCalledTimes(1);
    });

    it('falls back to the browser for a location it has not seen, and to the key without a data router', () => {
      const router = fakeRouter('seen');
      trackAppHistory(router, () => null);
      expect(hasAppHistory({ key: 'unseen' }, router)).toBe(false);
      expect(hasAppHistory({ key: 'default' })).toBe(false);
      expect(hasAppHistory({ key: 'xyz' })).toBe(true);
    });
  });

  it('lists the parent paths nearest first, up to the start page', () => {
    expect(parentPaths('/compliance/user/7/kyc-step/9')).toEqual([
      '/compliance/user/7/kyc-step',
      '/compliance/user/7',
      '/compliance/user',
      '/compliance',
      '/',
    ]);
    expect(parentPaths('/buy')).toEqual(['/']);
    expect(parentPaths('/')).toEqual(['/']);
  });

  it('chooses the nearest parent that is a page of its own, never a catch-all', () => {
    expect(isOwnPage(ROUTES, '/compliance/user/7')).toBe(true);
    expect(isOwnPage(ROUTES, '/compliance/user/7/kyc-step')).toBe(false);
    expect(isOwnPage(ROUTES, '/unknown')).toBe(false);
    expect(parentPage('/compliance/user/7/kyc-step/9', ROUTES)).toBe('/compliance/user/7');
    expect(parentPage('/buy/info', ROUTES)).toBe('/buy');
    expect(parentPage('/unknown/deep', ROUTES)).toBe('/');
    // without a route table every candidate counts
    expect(parentPage('/a/b/c')).toBe('/a/b');
  });

  it('passes over the staff pages while the switch internalPages is off', () => {
    FeatureFlags.internalPages = false;
    expect(parentPage('/compliance/user/7/kyc-step/9', ROUTES)).toBe('/');
    // without a route table every other candidate counts
    expect(parentPage('/support/dashboard/issue/3')).toBe('/support');
    expect(parentPage('/buy/info', ROUTES)).toBe('/buy');
    // an encoded address is the same page to the router
    expect(parentPage('/%63ompliance/user/7', ROUTES)).toBe('/');
    expect(parentPage('/support/%64ashboard/issue/3')).toBe('/support');
    // so is one with an encoded dot segment, which the memory router of the widget keeps
    expect(parentPage('/compliance/%2e%2E/x')).toBe('/');
    expect(parentPage('/compliance/.%2e/buy/x')).toBe('/');
    expect(parentPage('/support/%2e/../user/7')).toBe('/support/%2e/..');
  });

  it('opens the encoded parent page while the switch internalPages is on', () => {
    expect(parentPage('/%63ompliance/user/7/kyc-step/9', ROUTES)).toBe('/%63ompliance/user/7');
    expect(parentPage('/compliance/%2e%2E/x')).toBe('/compliance/%2e%2E');
  });

  it('opens the start page when no candidate is a page of its own', () => {
    expect(parentPage('/a/b', [{ path: '/a/b' }])).toBe('/');
  });

  describe('with a plain MemoryRouter (no data router)', () => {
    it('goes back one step when a page of the app comes before', () => {
      render(
        <MemoryRouter initialEntries={['/buy', '/buy/info']} initialIndex={1}>
          <Probe />
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      expect(mockNavigate).toHaveBeenCalledWith(-1);
    });

    it('opens the parent page in place of a page opened directly', () => {
      render(
        <MemoryRouter initialEntries={['/buy/info']}>
          <Probe />
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      expect(mockNavigate).toHaveBeenCalledWith('/buy', { replace: true });
    });
  });

  describe('with the browser router of the app', () => {
    // The review case: the app opened with a URL parameter it strips (lang, session, ...). The app replaces the URL
    // through the router (a new key) and then the address bar; an earlier version wiped the router's state there.
    it('opens the parent page for a page opened with stripped URL parameters, also when the state was wiped', async () => {
      window.history.replaceState(null, '', '/buy/info?lang=de');
      const router = createBrowserRouter(probeRoutes());
      render(<RouterProvider router={router} />);
      await act(async () => {
        await router.navigate('/buy/info', { replace: true });
      });
      window.history.replaceState(undefined, '', '/buy/info');

      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      expect(mockNavigate).toHaveBeenCalledWith('/buy', { replace: true });
      expect(mockNavigate).not.toHaveBeenCalledWith(-1);
    });

    it('goes back one step after a navigation inside the app', async () => {
      window.history.replaceState(null, '', '/buy');
      const router = createBrowserRouter(probeRoutes());
      render(<RouterProvider router={router} />);
      await act(async () => {
        await router.navigate('/buy/info');
      });

      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      expect(mockNavigate).toHaveBeenCalledWith(-1);
    });
  });

  describe('with the memory router of the widget', () => {
    it('opens the parent page after a redirect of the first entry, whatever the host page keeps', async () => {
      window.history.replaceState({ idx: 4, key: 'host' }, '', '/host-page');
      const router = createMemoryRouter(probeRoutes(), { initialEntries: ['/buy/info?lang=de'] });
      render(<RouterProvider router={router} />);
      await act(async () => {
        await router.navigate('/buy/info', { replace: true });
      });

      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      expect(mockNavigate).toHaveBeenCalledWith('/buy', { replace: true });
    });
  });
});
