// The two in-app callers of reportClientError, wired to the real module: only fetch is replaced, so
// what is asserted is the body that would reach the API. Their own tests replace reportClientError
// and therefore never see what is sent.
jest.mock('@dfx.swiss/react', () => ({ useUserContext: () => ({ user: undefined }) }));
jest.mock('src/dto/safe.dto', () => ({}));
jest.mock('src/config/api', () => ({ Api: { url: 'https://api.example.com', version: 'v1' } }));
jest.mock('src/version', () => ({ REACT_APP_BUILD_ID: '42-99' }));

jest.mock('@dfx.swiss/react-components', () => ({
  IconVariant: { HELP: 'help' },
  StyledButtonColor: { GRAY_OUTLINE: 'gray' },
  StyledButton: ({ label }: { label: string }) => <button>{label}</button>,
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_key: string, value: string) => value }),
}));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: jest.fn() }));

import { render, renderHook, waitFor } from '@testing-library/react';
import { MemoryRouter, Outlet, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { useReportDisplayedError } from '../hooks/report-displayed-error.hook';
import ErrorScreen from '../screens/error.screen';
import { forgetReportedErrors } from '../util/client-error';

// The shape of the guest action secret in /tx/:id/:secret links.
const SECRET = 'ab'.repeat(32);

function sentBodies(): string[] {
  return (global.fetch as jest.Mock).mock.calls.map(([, init]) => init.body as string);
}

describe('client error reports on a guest transaction link', () => {
  beforeEach(() => {
    forgetReportedErrors();
    global.fetch = jest.fn().mockResolvedValue({ ok: true }) as jest.Mock;
  });

  it.each([
    [`/tx/T1234/${SECRET}/refund`, '/tx/T1234/:secret/refund'],
    [`/tx/T1234/${SECRET}/assign`, '/tx/T1234/:secret/assign'],
    [`/tx/T1234/${SECRET}`, '/tx/T1234/:secret'],
  ])('a displayed error on %s is reported without the secret', async (path, route) => {
    renderHook(() => useReportDisplayedError('Transaction not refundable'), {
      wrapper: ({ children }) => <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>,
    });

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    const [body] = sentBodies();
    expect(body).not.toContain(SECRET);
    expect(JSON.parse(body).route).toBe(route);
  });

  // The router's error screen reports a render failure of the screen and a path no route matches.
  it.each([
    ['a render failure', `/tx/T1234/${SECRET}/refund`, '/tx/T1234/:secret/refund'],
    ['an unmatched path', `/tx/T1234/${SECRET}/unknown`, '/tx/T1234/:secret/unknown'],
  ])('the error screen reports %s without the secret', async (_case, path, route) => {
    const Boom = (): JSX.Element => {
      throw new Error('boom');
    };
    const router = createMemoryRouter(
      [
        {
          path: '/',
          element: <Outlet />,
          errorElement: <ErrorScreen />,
          children: [{ path: 'tx/:id/:secret/refund', element: <Boom /> }],
        },
      ],
      { initialEntries: [path] },
    );

    render(<RouterProvider router={router} />);

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    const [body] = sentBodies();
    expect(body).not.toContain(SECRET);
    expect(JSON.parse(body).route).toBe(route);
  });
});
