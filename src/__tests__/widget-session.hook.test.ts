// safe-storage reports failures through client-error, whose imports Jest cannot load here
jest.mock('../util/client-error', () => ({
  reportClientError: jest.fn(),
}));

import { renderHook } from '@testing-library/react';
import { clearWidgetSessionStorage, useWidgetSessionReset, WIDGET_SESSION_KEYS } from '../hooks/widget-session.hook';

const TOKEN_KEY = 'dfx.authenticationToken';

function fillHostStorage(): void {
  localStorage.setItem(TOKEN_KEY, 'earlier-customer-jwt');
  localStorage.setItem('dfx.srv.activeWallet', 'MetaMask');
  localStorage.setItem('dfx.srv.queryParams', '{"redirect":"/sell","type":"Address"}');
  localStorage.setItem('dfx.srv.language', 'de');
  localStorage.setItem('host.key', 'host');
  sessionStorage.setItem('host.session', 'host');
}

describe('widget session storage (SEC-076)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    fillHostStorage();
  });

  it('names the stored token, the active wallet and the stored parameters', () => {
    expect(WIDGET_SESSION_KEYS).toEqual([TOKEN_KEY, 'dfx.srv.activeWallet', 'dfx.srv.queryParams']);
  });

  it('clearWidgetSessionStorage removes only those keys, never the host page storage', () => {
    clearWidgetSessionStorage();

    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(localStorage.getItem('dfx.srv.activeWallet')).toBeNull();
    expect(localStorage.getItem('dfx.srv.queryParams')).toBeNull();
    expect(localStorage.getItem('dfx.srv.language')).toBe('de');
    expect(localStorage.getItem('host.key')).toBe('host');
    expect(sessionStorage.getItem('host.session')).toBe('host');
  });

  it('useWidgetSessionReset clears during the first render of a mount', () => {
    let tokenDuringFirstRender: string | null | undefined;
    renderHook(() => {
      useWidgetSessionReset();
      tokenDuringFirstRender ??= localStorage.getItem(TOKEN_KEY);
    });

    expect(tokenDuringFirstRender).toBeNull();
    expect(localStorage.getItem('dfx.srv.queryParams')).toBeNull();
  });

  it('useWidgetSessionReset keeps a session started in the same mount across re-renders', () => {
    const { rerender } = renderHook(() => useWidgetSessionReset());
    localStorage.setItem(TOKEN_KEY, 'this-customer-jwt');

    rerender();

    expect(localStorage.getItem(TOKEN_KEY)).toBe('this-customer-jwt');
  });

  it('useWidgetSessionReset clears again for a new mount', () => {
    const first = renderHook(() => useWidgetSessionReset());
    localStorage.setItem(TOKEN_KEY, 'this-customer-jwt');
    first.unmount();

    renderHook(() => useWidgetSessionReset());

    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
  });
});
