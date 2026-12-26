// Component-level: ConnectMail builds redirectUri via relativeUrl so magic-link return
// keeps personal-iban and other query params from redirectPath / current search.

const mockSignInWithMail = jest.fn();
const mockRequestMailLoginCode = jest.fn();
const mockSignInWithMailCode = jest.fn();
const mockRedirectPath = jest.fn();
const mockIsWidget = jest.fn();
const mockWidgetPersonalIban = jest.fn();
const mockNavigate = jest.fn();
const mockUseAppParams = jest.fn();
const mockUseLocation = jest.fn();
// a live DFX session, and what this page load's own link brought for a sign-in (SEC-275)
let mockLoggedIn = false;
let mockLinkParams: Record<string, string | undefined> = {};

jest.mock('@dfx.swiss/react', () => ({
  Utils: { createRules: () => ({}) },
  Validations: { Required: undefined, Mail: undefined, Custom: () => undefined },
  useSessionContext: () => ({ logout: jest.fn(), isLoggedIn: mockLoggedIn }),
  // the mail sign-in without the key of a pending invite stays the SDK's
  useApi: () => ({ call: jest.fn() }),
  useAuth: () => ({
    requestMailLoginCode: mockRequestMailLoginCode,
    signInWithMail: mockSignInWithMail,
    signInWithMailCode: mockSignInWithMailCode,
  }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  Form: ({ children }: any) => <div>{children}</div>,
  // Ignore disabled so we can exercise handleSubmit without RHF touch/isValid gating.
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

jest.mock('react-router-dom', () => ({
  useLocation: () => mockUseLocation(),
}));

jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({
    redirectPath: mockRedirectPath(),
    isWidget: mockIsWidget(),
    widgetPersonalIban: mockWidgetPersonalIban(),
    // no pending invite: the mail sign-in stays the SDK's
    inviteKeyForSignIn: () => Promise.resolve(undefined),
    // a sign-in that replaces a session sends only what this page load's own link brought (app-handling.context.tsx)
    signInParams: (replacesSession?: boolean) => (replacesSession ? mockLinkParams : mockUseAppParams()),
  }),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string) => key,
    translateError: (key: string) => key,
  }),
}));

jest.mock('../contexts/wallet.context', () => ({
  useWalletContext: () => ({ setSession: jest.fn() }),
}));

jest.mock('../hooks/app-params.hook', () => ({
  useAppParams: () => mockUseAppParams(),
}));

jest.mock('../hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import { act, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import ConnectMail from '../components/home/wallet/connect-mail';
import type { WalletType } from '../contexts/wallet.context';
import { isInviteDelivered } from '../util/invite-delivery';
import { LOGIN_RETURN_TTL_MS, rememberLoginReturn } from '../util/login-return';

describe('ConnectMail login redirect', () => {
  const originalEnv = process.env.REACT_APP_PUBLIC_URL;
  const originalLocation = window.location;
  let locationStub: { href: string; search: string; origin: string; pathname: string };
  let onCancel: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    window.sessionStorage.clear();
    window.localStorage.clear();
    delete process.env.REACT_APP_PUBLIC_URL;
    mockSignInWithMail.mockResolvedValue(undefined);
    mockRequestMailLoginCode.mockResolvedValue({ secret: 'secret' });
    mockIsWidget.mockReturnValue(false);
    mockWidgetPersonalIban.mockReturnValue(undefined);
    mockUseAppParams.mockReturnValue({ wallet: undefined, recommendationCode: undefined });
    mockUseLocation.mockReturnValue({ search: '?user=user@example.com', pathname: '/connect' });
    mockLoggedIn = false;
    mockLinkParams = {};
    onCancel = jest.fn();

    locationStub = {
      href: 'http://localhost/login',
      search: '',
      origin: 'http://localhost',
      pathname: '/login',
    };

    Object.defineProperty(window, 'location', {
      configurable: true,
      value: locationStub,
      writable: true,
    });
  });

  afterAll(() => {
    if (originalEnv === undefined) {
      delete process.env.REACT_APP_PUBLIC_URL;
    } else {
      process.env.REACT_APP_PUBLIC_URL = originalEnv;
    }
    Object.defineProperty(window, 'location', {
      configurable: true,
      writable: true,
      value: originalLocation,
    });
  });

  function renderConnectMail(isConnect = false) {
    return render(
      <ConnectMail
        rootRef={createRef<HTMLDivElement>()}
        wallet={'Mail' as WalletType}
        blockchain={undefined}
        isConnect={isConnect}
        onLogin={jest.fn()}
        onCancel={onCancel}
        onSwitch={jest.fn()}
      />,
    );
  }

  async function submitNext(request: jest.Mock = mockSignInWithMail) {
    await act(async () => {
      screen.getByRole('button', { name: 'Next' }).click();
    });
    await waitFor(() => expect(request).toHaveBeenCalled());
  }

  it('includes personal-iban in redirectUri when redirectPath carries it', async () => {
    mockRedirectPath.mockReturnValue('/buy?personal-iban=frick');

    renderConnectMail();
    await submitNext();

    const redirectUri = mockSignInWithMail.mock.calls[0][1] as string;
    expect(redirectUri).toContain('personal-iban=frick');
    expect(redirectUri.startsWith('http://localhost/buy')).toBe(true);
  });

  // The page of LOGIN_RETURN_PATHS is the mail callback only while its target is fresh in this tab (Review 2 of #2183).
  it('names the partner onboarding-fee page as the callback while its target is fresh', async () => {
    mockRedirectPath.mockReturnValue('/partner/onboarding-fee');
    rememberLoginReturn('/partner/onboarding-fee');
    mockUseLocation.mockReturnValue({ search: '?user=user@example.com', pathname: '/login' });

    renderConnectMail();
    await submitNext();

    expect(mockSignInWithMail.mock.calls[0][1]).toBe('http://localhost/partner/onboarding-fee');
  });

  it('does not name the page after the target expired, and continues as a plain /login sign-in', async () => {
    mockRedirectPath.mockReturnValue('/partner/onboarding-fee');
    rememberLoginReturn('/partner/onboarding-fee', Date.now() - LOGIN_RETURN_TTL_MS - 1);
    mockUseLocation.mockReturnValue({ search: '?user=user@example.com', pathname: '/login' });

    renderConnectMail();
    await submitNext();

    expect(mockSignInWithMail.mock.calls[0][1]).toBe('http://localhost/buy');
  });

  // Review 1 of #2309: the limit is checked when the mail is requested, not when the form rendered.
  it('does not name the page when the target expires between the render and the request', async () => {
    mockRedirectPath.mockReturnValue('/partner/onboarding-fee');
    const renderedAt = Date.now();
    rememberLoginReturn('/partner/onboarding-fee', renderedAt);
    mockUseLocation.mockReturnValue({ search: '?user=user@example.com', pathname: '/login' });
    renderConnectMail();

    const now = jest.spyOn(Date, 'now').mockReturnValue(renderedAt + LOGIN_RETURN_TTL_MS + 1);
    try {
      await submitNext();
    } finally {
      now.mockRestore();
    }

    expect(mockSignInWithMail.mock.calls[0][1]).toBe('http://localhost/buy');
  });

  it('copies personal-iban from the live search when present, but no other query keys (A4)', async () => {
    mockRedirectPath.mockReturnValue('/buy');
    locationStub.search = '?user=alice@example.com&personal-iban=frick&arbitrary=value';

    renderConnectMail();
    await submitNext();

    const redirectUri = mockSignInWithMail.mock.calls[0][1] as string;
    expect(redirectUri).toContain('personal-iban=frick');
    expect(redirectUri).not.toContain('user=');
    expect(redirectUri).not.toContain('arbitrary=');
  });

  it('does not append a query string when redirectPath has no extra params', async () => {
    mockRedirectPath.mockReturnValue('/buy');
    locationStub.search = '';

    renderConnectMail();
    await submitNext();

    const redirectUri = mockSignInWithMail.mock.calls[0][1] as string;
    expect(redirectUri).toBe('http://localhost/buy');
    expect(redirectUri).not.toContain('?');
  });

  it('does not carry the redirect URI in the code login target when embedded', async () => {
    window.sessionStorage.setItem('dfx.srv.redirectUri', 'https://app.coinsnap.io/done');
    mockIsWidget.mockReturnValue(true);
    mockRedirectPath.mockReturnValue('/sell');

    renderConnectMail();
    await submitNext(mockRequestMailLoginCode);

    expect(mockRequestMailLoginCode.mock.calls[0][1]).toBe('http://localhost/sell');
  });

  it('uses the app origin from the env when embedded on another site', async () => {
    process.env.REACT_APP_PUBLIC_URL = 'https://app.example.com';
    locationStub.origin = 'https://embedding.example.org';
    locationStub.search = '?foo=bar&personal-iban=yapeal';
    mockIsWidget.mockReturnValue(true);
    mockWidgetPersonalIban.mockReturnValue('frick');
    mockRedirectPath.mockReturnValue('/buy');

    renderConnectMail();
    await submitNext(mockRequestMailLoginCode);

    expect(mockRequestMailLoginCode.mock.calls[0][1]).toBe('https://app.example.com/buy?personal-iban=frick');
    expect(mockSignInWithMail).not.toHaveBeenCalled();
  });

  it('uses the app origin when embedded without a personal-iban attribute', async () => {
    process.env.REACT_APP_PUBLIC_URL = 'https://app.example.com';
    locationStub.origin = 'https://embedding.example.org';
    locationStub.search = '?foo=bar&personal-iban=yapeal';
    mockIsWidget.mockReturnValue(true);
    mockWidgetPersonalIban.mockReturnValue(undefined);
    mockRedirectPath.mockReturnValue('/buy');

    renderConnectMail();
    await submitNext(mockRequestMailLoginCode);

    expect(mockRequestMailLoginCode.mock.calls[0][1]).toBe('https://app.example.com/buy');
    expect(mockSignInWithMail).not.toHaveBeenCalled();
  });

  it('falls back to window.location.origin when the env var is unset', async () => {
    locationStub.origin = 'https://embedding.example.org';
    locationStub.search = '?foo=bar&personal-iban=frick';
    mockRedirectPath.mockReturnValue('/buy');

    renderConnectMail();
    await submitNext();

    expect(mockSignInWithMail.mock.calls[0][1]).toBe('https://embedding.example.org/buy?personal-iban=frick');
  });

  it('keeps the path and params after the origin identical with and without the env var', async () => {
    locationStub.origin = 'https://embedding.example.org';
    locationStub.search = '?foo=bar&personal-iban=frick';
    mockRedirectPath.mockReturnValue('/buy');

    const { unmount } = renderConnectMail();
    await submitNext();
    const withoutEnv = mockSignInWithMail.mock.calls[0][1] as string;

    unmount();
    jest.clearAllMocks();
    mockSignInWithMail.mockResolvedValue(undefined);
    process.env.REACT_APP_PUBLIC_URL = 'https://app.example.com';

    renderConnectMail();
    await submitNext();
    const withEnv = mockSignInWithMail.mock.calls[0][1] as string;

    expect(withoutEnv.slice('https://embedding.example.org'.length)).toBe(
      withEnv.slice('https://app.example.com'.length),
    );
  });

  it('passes undefined as redirectUri when redirectPath is undefined', async () => {
    mockRedirectPath.mockReturnValue(undefined);
    mockUseLocation.mockReturnValue({ search: '?user=user@example.com', pathname: '/connect' });

    renderConnectMail();
    await submitNext();

    expect(mockSignInWithMail.mock.calls[0][1]).toBeUndefined();
  });

  it('uses /account as the callback path without a login target when a redirect-uri is stored', async () => {
    window.sessionStorage.setItem('dfx.srv.redirectUri', 'https://app.coinsnap.io/return/');
    mockRedirectPath.mockReturnValue(undefined);
    mockUseLocation.mockReturnValue({ search: '?user=user@example.com', pathname: '/' });

    renderConnectMail();
    await submitNext();

    const redirectUri = new URL(mockSignInWithMail.mock.calls[0][1] as string);
    expect(redirectUri.pathname).toBe('/account');
    expect(redirectUri.searchParams.get('redirect-uri')).toBe('https://app.coinsnap.io/return/');
  });

  it('keeps the login target as the callback path when a redirect-uri is stored', async () => {
    window.sessionStorage.setItem('dfx.srv.redirectUri', 'https://app.coinsnap.io/return/');
    mockRedirectPath.mockReturnValue('/buy');
    mockUseLocation.mockReturnValue({ search: '?user=user@example.com', pathname: '/' });

    renderConnectMail();
    await submitNext();

    const redirectUri = new URL(mockSignInWithMail.mock.calls[0][1] as string);
    expect(redirectUri.pathname).toBe('/buy');
    expect(redirectUri.searchParams.get('redirect-uri')).toBe('https://app.coinsnap.io/return/');
  });

  it('uses /buy as redirectUri on /login when redirectPath is undefined', async () => {
    mockRedirectPath.mockReturnValue(undefined);
    mockUseLocation.mockReturnValue({ search: '?user=user@example.com', pathname: '/login' });

    renderConnectMail();
    await submitNext();

    expect(mockSignInWithMail.mock.calls[0][1]).toBe('http://localhost/buy');
  });

  it('passes recommendationCode and wallet from useAppParams as third/fourth arguments', async () => {
    mockRedirectPath.mockReturnValue('/buy');
    mockUseAppParams.mockReturnValue({ wallet: 'DFX', recommendationCode: 'REC1' });

    renderConnectMail();
    await submitNext();

    expect(mockSignInWithMail.mock.calls[0][2]).toBe('REC1');
    expect(mockSignInWithMail.mock.calls[0][3]).toBe('DFX');
  });

  it('sends the wallet of an invitation link instead of the wallet param', async () => {
    mockRedirectPath.mockReturnValue('/buy');
    mockUseAppParams.mockReturnValue({ wallet: 'DFX', invite: 'Partner', recommendationCode: undefined });

    renderConnectMail();
    await submitNext();

    expect(mockSignInWithMail.mock.calls[0][3]).toBe('Partner');
  });

  // SEC-275: a mail sign-in over a live session (the code login logs it out at the end) replaces that session, so it
  // sends only what this page load's own link brought, never what an earlier visit or the signed-in identity stored
  describe('over a live session of another account', () => {
    beforeEach(() => {
      mockLoggedIn = true;
      mockRedirectPath.mockReturnValue('/buy');
      mockUseAppParams.mockReturnValue({ wallet: 'Earlier', invite: 'Invited', recommendationCode: 'REC-EARLIER' });
    });

    it('sends no wallet, invite or recommendation code an earlier visit stored', async () => {
      renderConnectMail();
      await submitNext();

      expect(mockSignInWithMail.mock.calls[0][2]).toBeUndefined();
      expect(mockSignInWithMail.mock.calls[0][3]).toBeUndefined();
    });

    it('sends what this page load own link brought, also with a code request', async () => {
      mockLinkParams = { wallet: 'Link', invite: 'Partner', recommendationCode: 'REC-LINK' };
      mockIsWidget.mockReturnValue(true);

      renderConnectMail();
      await submitNext(mockRequestMailLoginCode);

      expect(mockRequestMailLoginCode.mock.calls[0][2]).toBe('REC-LINK');
      expect(mockRequestMailLoginCode.mock.calls[0][3]).toBe('Partner');
    });

    it('sends the stored values as before when it connects to the session instead of replacing it', async () => {
      renderConnectMail(true);
      await submitNext();

      expect(mockSignInWithMail.mock.calls[0][2]).toBe('REC-EARLIER');
      expect(mockSignInWithMail.mock.calls[0][3]).toBe('Invited');
    });
  });

  // A mail sign-in signs in the mail account, not the passkey wallet's address: the passkey wallet still signs in for
  // the invitation on its own.
  it('leaves the invite due for the passkey wallet after a sign-in mail', async () => {
    mockRedirectPath.mockReturnValue('/buy');
    mockUseAppParams.mockReturnValue({ invite: 'Partner', recommendationCode: undefined });

    renderConnectMail();
    await submitNext();

    await waitFor(() =>
      expect(
        screen.getByText('We have sent an email with further instructions to the address provided.'),
      ).toBeInTheDocument(),
    );
    expect(isInviteDelivered('Partner')).toBe(false);
  });

  it('leaves the invite due for the passkey wallet after a sign-in code request', async () => {
    mockIsWidget.mockReturnValue(true);
    mockRedirectPath.mockReturnValue('/buy');
    mockUseAppParams.mockReturnValue({ invite: 'Partner', recommendationCode: undefined });

    renderConnectMail();
    await submitNext(mockRequestMailLoginCode);

    // the code screen replaces the form once the request has answered
    await waitFor(() =>
      expect(
        screen.getByText('We have sent you an email with a 6-digit code. Please enter it here to log in.'),
      ).toBeInTheDocument(),
    );
    expect(mockRequestMailLoginCode.mock.calls[0][3]).toBe('Partner');
    expect(isInviteDelivered('Partner')).toBe(false);
  });

  it('shows the confirmation and Back navigates to the root clearing user', async () => {
    mockRedirectPath.mockReturnValue('/buy');

    renderConnectMail();
    await submitNext();

    await waitFor(() =>
      expect(
        screen.getByText('We have sent an email with further instructions to the address provided.'),
      ).toBeInTheDocument(),
    );

    screen.getByRole('button', { name: 'Back' }).click();
    expect(onCancel).toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/' }, { clearParams: ['user'] });
  });

  it('shows the API error message when signInWithMail rejects with a message', async () => {
    mockRedirectPath.mockReturnValue('/buy');
    mockSignInWithMail.mockRejectedValue({ message: 'boom' });

    renderConnectMail();
    await act(async () => {
      screen.getByRole('button', { name: 'Next' }).click();
    });

    await waitFor(() => expect(screen.getByText('boom')).toBeInTheDocument());
    expect(screen.getByText('Connection failed!')).toBeInTheDocument();
  });

  it('shows Unknown error when signInWithMail rejects without a message', async () => {
    mockRedirectPath.mockReturnValue('/buy');
    mockSignInWithMail.mockRejectedValue({});

    renderConnectMail();
    await act(async () => {
      screen.getByRole('button', { name: 'Next' }).click();
    });

    await waitFor(() => expect(screen.getByText('Unknown error')).toBeInTheDocument());
  });

  it('treats a missing user query param as undefined mail default', async () => {
    mockUseLocation.mockReturnValue({ search: '', pathname: '/connect' });
    mockRedirectPath.mockReturnValue('/buy');

    renderConnectMail();
    await submitNext();

    expect(mockSignInWithMail.mock.calls[0][0]).toBeUndefined();
  });
});
