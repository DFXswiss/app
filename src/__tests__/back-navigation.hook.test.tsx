const mockNavigate = jest.fn();

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { hasAppHistory, isOwnPage, parentPage, parentPaths, useBackNavigation } from 'src/hooks/back-navigation.hook';

// The way back of a page (CONTRIBUTING.md, "Navigation: the way back"): back one step with history inside the app,
// else to the nearest parent page, never nowhere.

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
  const back = useBackNavigation();
  return (
    <button type="button" onClick={back}>
      Back
    </button>
  );
}

describe('useBackNavigation', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    window.history.replaceState(null, '', '/');
  });

  describe('hasAppHistory', () => {
    it('reads the position of a browser router when the history state is its own', () => {
      expect(hasAppHistory({ key: 'k2' }, { idx: 2, key: 'k2' })).toBe(true);
      // the first page of the tab, also after a reload or a redirect that replaced it
      expect(hasAppHistory({ key: 'k0' }, { idx: 0, key: 'k0' })).toBe(false);
    });

    it("ignores a history state that is not the router's own (a widget on a host page)", () => {
      expect(hasAppHistory({ key: 'default' }, { idx: 5, key: 'host' })).toBe(false);
      expect(hasAppHistory({ key: 'abc' }, { idx: 5, key: 'host' })).toBe(true);
    });

    it('falls back to the key of the first location without a history state', () => {
      expect(hasAppHistory({ key: 'default' }, null)).toBe(false);
      expect(hasAppHistory({ key: 'xyz' }, undefined)).toBe(true);
      expect(hasAppHistory({ key: 'xyz' }, { idx: 'no number', key: 'xyz' })).toBe(true);
      expect(hasAppHistory({ key: 'default' })).toBe(false);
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
