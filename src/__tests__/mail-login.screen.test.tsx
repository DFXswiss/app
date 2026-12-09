// A failed mail login hands its message to the error screen in router state: a message in the URL
// would be indistinguishable from one a foreign link put there. The screen must navigate only once
// on failure, because a later navigation carries no state and the message would be lost.
// Unit test of the screen's wiring. The full-stack test in e2e-stack/specs/auth.spec.ts covers the redirect
// the API answers with; the API never answers GET auth/mail/redirect with an error (completeSignInByMail
// turns every failure into a redirect to /error), so the failure path here is only reachable on a transport
// error and is covered by this test.

const mockCall = jest.fn();
jest.mock('@dfx.swiss/react', () => ({
  useApi: () => ({ call: mockCall }),
  useUserContext: () => ({ user: undefined }),
}));
jest.mock('src/dto/safe.dto', () => ({}));
jest.mock('@dfx.swiss/react-components', () => ({
  IconVariant: { HELP: 'help' },
  SpinnerSize: { LG: 'lg' },
  StyledButton: ({ label }: { label: string }) => <button>{label}</button>,
  StyledButtonColor: { GRAY_OUTLINE: 'gray' },
  StyledLoadingSpinner: () => null,
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));
jest.mock('src/contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ redirectPath: undefined, setRedirectPath: jest.fn(), params: {} }),
}));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
const mockReportClientError = jest.fn();
jest.mock('src/util/client-error', () => ({
  ...jest.requireActual('src/util/client-error'),
  reportClientError: (...args: unknown[]) => mockReportClientError(...args),
  reloadOnceForChunkError: jest.fn(),
  isEmbedded: () => false,
}));

import { act, render, screen, waitFor } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import ErrorScreen from 'src/screens/error.screen';
import MailLoginScreen from 'src/screens/mail-login.screen';

function renderAt(path: string): ReturnType<typeof createMemoryRouter> {
  const router = createMemoryRouter(
    [
      { path: '/mail-login', element: <MailLoginScreen /> },
      { path: '/error', element: <ErrorScreen /> },
      { path: '/login', element: <p>login page</p> },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

describe('MailLoginScreen', () => {
  const locationOrig = window.location;

  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(window, 'location', { configurable: true, writable: true, value: { ...locationOrig } });
  });

  afterAll(() => {
    Object.defineProperty(window, 'location', { configurable: true, writable: true, value: locationOrig });
  });

  it('shows the API message of a failed login on the error screen', async () => {
    mockCall.mockRejectedValue({ statusCode: 500, message: 'Service unavailable' });

    const router = renderAt('/mail-login?otp=abc');

    expect(await screen.findByText('Service unavailable')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/error');
    expect(router.state.location.search).not.toContain('otp');
    expect(router.state.location.search).not.toContain('msg');
    expect(mockCall).toHaveBeenCalledWith({ url: 'auth/mail/redirect?code=abc', method: 'GET' });
    await waitFor(() => expect(mockReportClientError).toHaveBeenCalledTimes(1));
    expect(mockReportClientError.mock.calls[0][0]).toMatchObject({ message: 'Service unavailable' });
  });

  it('follows the redirect of a successful login and clears the otp', async () => {
    mockCall.mockResolvedValue({ redirectUrl: 'https://app.example.com/account?session=token' });

    const router = renderAt('/mail-login?otp=abc');

    await waitFor(() => expect(window.location.href).toBe('https://app.example.com/account?session=token'));
    await act(async () => undefined);
    expect(router.state.location.pathname).toBe('/mail-login');
    expect(router.state.location.search).toBe('');
  });

  it('sends a visitor without otp to the login', async () => {
    renderAt('/mail-login');

    expect(await screen.findByText('login page')).toBeInTheDocument();
    expect(mockCall).not.toHaveBeenCalled();
  });
});
