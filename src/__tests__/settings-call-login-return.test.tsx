// The mails of the DFX API that ask for a verification call link to /settings?a=call. A signed-out visitor is sent to
// the sign-in by the guard of the settings page (useUserGuard('/login')); the sign-in mail must lead back to the section
// "Verification Call", and nothing else of the address bar may reach the callback of that mail.

const mockSignInWithMail = jest.fn();
const mockHandling: { redirectPath?: string } = {};

jest.mock('@dfx.swiss/react', () => ({
  Utils: { createRules: () => ({}) },
  Validations: { Required: undefined, Mail: undefined, Custom: () => undefined },
  useSessionContext: () => ({ isLoggedIn: false, logout: jest.fn() }),
  useAuthContext: () => ({ session: undefined }),
  useUserContext: () => ({ user: undefined, isUserLoading: false }),
  useApi: () => ({ call: jest.fn() }),
  useAuth: () => ({
    requestMailLoginCode: jest.fn(),
    signInWithMail: mockSignInWithMail,
    signInWithMailCode: jest.fn(),
  }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  Form: ({ children }: any) => <div>{children}</div>,
  StyledButton: ({ label, onClick, type }: any) => (
    <button type={type || 'button'} onClick={onClick}>
      {label}
    </button>
  ),
  StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
  StyledButtonWidth: { MIN: 'min' },
  StyledInput: () => null,
  StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
}));

jest.mock('react-i18next', () => ({
  Trans: ({ children }: any) => <>{children}</>,
}));

jest.mock('../hooks/report-displayed-error.hook', () => ({
  useReportDisplayedError: () => undefined,
}));

// Like the real context: every new target also replaces the stored sign-in target (rememberLoginReturn).
jest.mock('../contexts/app-handling.context', () => {
  const { rememberLoginReturn } = jest.requireActual('../util/login-return');
  return {
    useAppHandlingContext: () => ({
      redirectPath: mockHandling.redirectPath,
      setRedirectPath: (path?: string) => {
        rememberLoginReturn(path);
        mockHandling.redirectPath = path;
      },
      params: {},
      isWidget: false,
      widgetPersonalIban: undefined,
      inviteKeyForSignIn: () => Promise.resolve(undefined),
      signInParams: () => ({}),
      inviteRedeemed: jest.fn(),
    }),
  };
});

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string) => key,
    translateError: (key: string) => key,
  }),
}));

jest.mock('../contexts/wallet.context', () => ({
  useWalletContext: () => ({ isInitialized: true, setSession: jest.fn() }),
}));

jest.mock('../contexts/session-user.context', () => ({
  useSessionUser: () => ({ user: undefined, isSettled: true }),
}));

jest.mock('../hooks/pending-hardware-key-session.hook', () => ({
  usePendingHardwareKeySession: () => false,
}));

import { act, render, screen, waitFor } from '@testing-library/react';
import { createRef, type JSX } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import ConnectMail from '../components/home/wallet/connect-mail';
import type { WalletType } from '../contexts/wallet.context';
import { useUserGuard } from '../hooks/guard.hook';
import { LOGIN_RETURN_KEY, pendingLoginReturnTarget } from '../util/login-return';

function GuardedSettings(): JSX.Element {
  useUserGuard('/login');
  return <div>settings</div>;
}

function Login(): JSX.Element {
  const { pathname } = useLocation();
  return (
    <>
      <div data-testid="at">{pathname}</div>
      <ConnectMail
        rootRef={createRef<HTMLDivElement>()}
        wallet={'Mail' as WalletType}
        blockchain={undefined}
        isConnect={false}
        onLogin={jest.fn()}
        onCancel={jest.fn()}
        onSwitch={jest.fn()}
      />
    </>
  );
}

// ConnectMail reads its callback parameters from the browser's address bar, which the MemoryRouter does not move. In
// the browser the guard's navigate('/login') keeps the whole query of the link (relativeUrl), so the address bar shows
// /login with that query while the mail is requested: the test puts it there.
async function mailCallbackFrom(link: string): Promise<string> {
  window.history.replaceState(null, '', `/login${link.slice(link.indexOf('?'))}`);
  render(
    <MemoryRouter initialEntries={[link]}>
      <Routes>
        <Route path="/settings" element={<GuardedSettings />} />
        <Route path="/login" element={<Login />} />
      </Routes>
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.getByTestId('at').textContent).toBe('/login'));
  await act(async () => {
    screen.getByRole('button', { name: 'Next' }).click();
  });
  await waitFor(() => expect(mockSignInWithMail).toHaveBeenCalled());
  return mockSignInWithMail.mock.calls[0][1] as string;
}

describe('the verification-call link from the mail through the sign-in', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    sessionStorage.clear();
    localStorage.clear();
    delete process.env.REACT_APP_PUBLIC_URL;
    mockHandling.redirectPath = undefined;
    mockSignInWithMail.mockResolvedValue(undefined);
  });

  afterEach(() => window.history.replaceState(null, '', '/'));

  it('leads the sign-in mail back to the section "Verification Call"', async () => {
    expect(await mailCallbackFrom('/settings?a=call')).toBe('http://localhost/settings?a=call');
  });

  it('carries no other parameter of the address bar into the callback of the sign-in mail', async () => {
    const callback = await mailCallbackFrom('/settings?code=kyc-hash&a=call&user=a%40b.example&session=token&x=1');

    expect(callback).toBe('http://localhost/settings?a=call');
  });

  it('keeps only the known anchor: another value of a leads back to the plain settings page', async () => {
    expect(await mailCallbackFrom('/settings?a=delete')).toBe('http://localhost/settings');
  });

  // The navigation merges the query with the last value of a key, so a second `a` would open another anchor on the
  // return: such an address names no section.
  it('keeps no section for an address with more than one anchor', async () => {
    expect(await mailCallbackFrom('/settings?a=call&a=other')).toBe('http://localhost/settings');
    expect(mockHandling.redirectPath).toBe('/settings');
  });

  // The address bar is the source of the callback parameters (loginRedirectParams): only the separately allowlisted
  // `personal-iban` comes from it, as before; it is no part of the stored target.
  it('forwards only the allowlisted personal-iban of the address bar beside the section', async () => {
    const callback = await mailCallbackFrom('/settings?a=call&personal-iban=frick&user=a%40b.example');

    expect(callback).toBe('http://localhost/settings?a=call&personal-iban=frick');
    expect(mockHandling.redirectPath).toBe('/settings?a=call');
  });

  // A wallet sign-in and the mail code sign in without a page load and return to this target (start() of
  // home.screen.tsx), so the section is reached by every sign-in, not only by the mail link.
  it('keeps the section as the target of a sign-in in place', async () => {
    await mailCallbackFrom('/settings?code=kyc-hash&a=call&user=a%40b.example');

    expect(mockHandling.redirectPath).toBe('/settings?a=call');
  });

  // A wallet sign-in that loads /login again (a reload, the return of an external wallet) finds the section in this
  // tab's store (LOGIN_RETURN_KEY): exactly the constant, nothing else of the address bar.
  it('keeps exactly the section in the store of this tab for a sign-in that loads /login again', async () => {
    await mailCallbackFrom('/settings?code=kyc-hash&a=call&user=a%40b.example&session=token');

    expect(pendingLoginReturnTarget()).toBe('/settings?a=call');
    const stored = JSON.parse(sessionStorage.getItem(LOGIN_RETURN_KEY) ?? 'null') as { path?: unknown };
    expect(stored.path).toBe('/settings?a=call');
    expect(sessionStorage.getItem(LOGIN_RETURN_KEY)).not.toMatch(/code|user|session|kyc-hash|token/);
  });

  it('keeps nothing in the store for another value of the anchor', async () => {
    await mailCallbackFrom('/settings?a=delete');

    expect(pendingLoginReturnTarget()).toBeUndefined();
    expect(sessionStorage.getItem(LOGIN_RETURN_KEY)).toBeNull();
  });
});
