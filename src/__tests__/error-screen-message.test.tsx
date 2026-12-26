// The error screen is reachable by any link. A message in its URL is therefore not the app's: it is
// shown only when it is one of the texts the backend's mail-login redirect sends, and then as the
// app's own translation. App screens hand their message over in router state, which no link can set.

let mockUser: { accountId: number } | undefined;
jest.mock('@dfx.swiss/react', () => ({ useUserContext: () => ({ user: mockUser }) }));
jest.mock('src/dto/safe.dto', () => ({}));
jest.mock('@dfx.swiss/react-components', () => ({
  IconVariant: { HELP: 'help' },
  StyledButtonColor: { GRAY_OUTLINE: 'gray' },
  StyledButton: ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button onClick={onClick}>{label}</button>
  ),
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (ns: string, key: string) => `${ns}:${key}` }),
}));
const mockNavigate = jest.fn();
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: jest.fn() }));

const mockReportClientError = jest.fn();
jest.mock('src/util/client-error', () => ({
  ...jest.requireActual('src/util/client-error'),
  reportClientError: (...args: unknown[]) => mockReportClientError(...args),
  reloadOnceForChunkError: jest.fn(),
  isEmbedded: () => false,
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Outlet, RouterProvider, createMemoryRouter } from 'react-router-dom';
import ErrorScreen from '../screens/error.screen';

const GENERIC =
  'screens/error:Please return to the previous page. If this problem persists, please contact our support.';

function renderAt(entry: string | { pathname: string; search?: string; state?: unknown }): void {
  const router = createMemoryRouter([{ path: '/', element: <Outlet />, errorElement: <ErrorScreen /> }], {
    initialEntries: [entry],
  });
  render(<RouterProvider router={router} />);
}

describe('ErrorScreen message', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUser = undefined;
  });

  it('does not show an arbitrary message from the URL', async () => {
    renderAt('/error?msg=Your%20account%20is%20locked.%20Call%20%2B41%2000%20000%2000%2000');

    expect(await screen.findByText(GENERIC)).toBeInTheDocument();
    expect(screen.queryByText(/account is locked/)).not.toBeInTheDocument();
  });

  it('shows the generic text without a message and offers the support', async () => {
    renderAt('/error');

    expect(await screen.findByText(GENERIC)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'navigation/links:Support' }));
    expect(mockNavigate).toHaveBeenCalledWith('/support');
  });

  // The wallet is a product of its own: its error page leads back into the wallet, never to the main app.
  it.each(['/wallet', '/wallet/ultra', '/wallet/unknown'])(
    'offers the way back to the wallet instead of the support on %s',
    async (path) => {
      const router = createMemoryRouter([{ path: '/', element: <Outlet />, errorElement: <ErrorScreen /> }], {
        initialEntries: [path],
      });
      render(<RouterProvider router={router} />);

      expect(await screen.findByText(GENERIC)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'navigation/links:Support' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'screens/home:Back to wallet' }));
      expect(mockNavigate).toHaveBeenCalledWith('/wallet');
      expect(mockNavigate).not.toHaveBeenCalledWith('/support');
    },
  );

  it.each(['Login link expired', 'User data is merged', 'The country of IP address is not allowed'])(
    'shows the translation of the known backend text %j',
    async (message) => {
      renderAt(`/error?msg=${encodeURIComponent(message)}`);

      expect(await screen.findByText(`screens/error:${message}`)).toBeInTheDocument();
      expect(screen.queryByText(GENERIC)).not.toBeInTheDocument();
    },
  );

  it('does not translate a near miss of a known text', async () => {
    renderAt(`/error?msg=${encodeURIComponent('Login link expired. Call +41 00 000 00 00')}`);

    expect(await screen.findByText(GENERIC)).toBeInTheDocument();
  });

  it('shows the message an app screen handed over in router state', async () => {
    renderAt({ pathname: '/error', state: { msg: 'Job job-uid failed, contact support if this persists.' } });

    expect(await screen.findByText('Job job-uid failed, contact support if this persists.')).toBeInTheDocument();
  });

  it('shows the generic text when the router state carries an empty message', async () => {
    renderAt({ pathname: '/error', state: { msg: '' } });

    expect(await screen.findByText(GENERIC)).toBeInTheDocument();
  });

  it('prefers the router state over a message in the URL', async () => {
    renderAt({
      pathname: '/error',
      search: '?msg=Login%20link%20expired',
      state: { msg: 'The address could not be added' },
    });

    expect(await screen.findByText('The address could not be added')).toBeInTheDocument();
  });

  it('reports nothing when it is opened as a route of its own without a message', async () => {
    const router = createMemoryRouter([{ path: '/error', element: <ErrorScreen /> }], { initialEntries: ['/error'] });
    render(<RouterProvider router={router} />);

    expect(await screen.findByText(GENERIC)).toBeInTheDocument();
    expect(mockReportClientError).not.toHaveBeenCalled();
  });

  it('reports only the first message while it stays open', async () => {
    const router = createMemoryRouter([{ path: '/error', element: <ErrorScreen /> }], {
      initialEntries: [{ pathname: '/error', state: { msg: 'first' } }],
    });
    render(<RouterProvider router={router} />);
    await screen.findByText('first');

    await act(async () => router.navigate('/error', { state: { msg: 'second' } }));

    expect(screen.getByText('second')).toBeInTheDocument();
    expect(mockReportClientError).toHaveBeenCalledTimes(1);
    expect(mockReportClientError.mock.calls[0][0]).toMatchObject({ message: 'first' });
  });

  it('reports the router-state message as a handled error', async () => {
    renderAt({ pathname: '/error', state: { msg: 'The address could not be added' } });

    await waitFor(() => expect(mockReportClientError).toHaveBeenCalledTimes(1));
    expect(mockReportClientError.mock.calls[0][0]).toMatchObject({
      message: 'The address could not be added',
      name: 'HandledError',
    });
    expect(mockReportClientError.mock.calls[0][1]).toBe('/error');
  });
});
