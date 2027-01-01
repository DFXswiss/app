// The user the SDK's user context holds (kept up to date within a session by verifyMail and reloadUser); after another
// account signed in on top of a signed-in session it can still be the previous account's.
let mockSdkUser: object | undefined;
let mockSessionAccount: number | undefined;
// The answer SessionUserProvider loaded for the current session itself (src/contexts/session-user.context.tsx, which has
// its own tests): loaded once per session, it does not follow the SDK's updates; undefined while it is not in.
// isRefreshing: a later load of the same session runs.
let mockSessionAnswer: { user?: object; isRefreshing?: boolean } | undefined;

jest.mock('@dfx.swiss/react', () => ({
  useUserContext: () => ({ user: mockSdkUser, isUserLoading: false }),
  useAuthContext: () => ({ session: mockSessionAccount === undefined ? undefined : { account: mockSessionAccount } }),
}));

jest.mock('src/contexts/session-user.context', () => ({
  useSessionUser: () => ({
    user: mockSessionAnswer?.user,
    isSettled: mockSessionAnswer !== undefined,
    isRefreshing: mockSessionAnswer?.isRefreshing,
  }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  IconColor: { BLUE: 'blue' },
  StyledInfoText: ({ children }: { children: unknown }) => <p data-testid="sanction-hint">{children as string}</p>,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_: string, text: string) => text }),
}));

import { render, screen } from '@testing-library/react';
import { SanctionHint } from 'src/components/sanction-hint';

const REQUIRED = { capabilities: { screeningNoticeRequired: true } };
const NOT_REQUIRED = { capabilities: { screeningNoticeRequired: false } };

function sdkUser(accountId: number, answer: object) {
  return { accountId, kyc: { level: 0 }, ...answer };
}

// The API decides whether the screening notice applies (capability screeningNoticeRequired of /v2/user); the app
// compares no KYC level for it.
describe('SanctionHint', () => {
  beforeEach(() => {
    mockSessionAccount = 1;
    mockSessionAnswer = undefined;
  });

  it('shows the notice when the API requires it', () => {
    mockSdkUser = { ...sdkUser(1, REQUIRED), kyc: { level: 50 } };

    render(<SanctionHint />);

    expect(screen.getByTestId('sanction-hint')).toHaveTextContent('Your account is not verified');
  });

  it.each([
    ['the API does not require it', sdkUser(1, NOT_REQUIRED)],
    ['an older API sends no capability', sdkUser(1, {})],
    ['no user is loaded', undefined],
  ])('shows nothing when %s', (_, user) => {
    mockSdkUser = user;

    render(<SanctionHint />);

    expect(screen.queryByTestId('sanction-hint')).toBeNull();
  });

  // The SDK keeps the user of the previous session when another account signs in on top, and loads no new one; each
  // case starts with one fixed answer of the new session and the opposite answer in the SDK's stale user.
  it.each([
    ['shows the notice', REQUIRED, NOT_REQUIRED, true],
    ['shows nothing', NOT_REQUIRED, REQUIRED, false],
  ])(
    '%s from the answer of the session, not from a user the SDK still holds from another account',
    (_, sessionAnswer, staleAnswer, shown) => {
      mockSessionAccount = 2;
      mockSdkUser = sdkUser(1, staleAnswer);
      mockSessionAnswer = { user: sdkUser(2, sessionAnswer) };

      render(<SanctionHint />);

      expect(screen.queryByTestId('sanction-hint') !== null).toBe(shown);
    },
  );

  // The notice follows only the settled answer of the session: nothing while a reload of it runs, and nothing when that
  // reload ends with the notice not required.
  it('shows the notice only for the settled answer of the session, also when a reload ends without it', () => {
    mockSessionAccount = 2;
    mockSdkUser = sdkUser(1, NOT_REQUIRED);
    mockSessionAnswer = { user: sdkUser(2, REQUIRED), isRefreshing: true };
    const { rerender } = render(<SanctionHint />);
    expect(screen.queryByTestId('sanction-hint')).toBeNull();

    mockSessionAnswer = { user: sdkUser(2, NOT_REQUIRED) };
    rerender(<SanctionHint />);
    expect(screen.queryByTestId('sanction-hint')).toBeNull();

    mockSessionAnswer = { user: sdkUser(2, REQUIRED) };
    rerender(<SanctionHint />);
    expect(screen.getByTestId('sanction-hint')).toBeInTheDocument();
  });

  // A reload of the SDK user within the same session (a KYC step) reaches the notice, while the session's own answer,
  // loaded once, stays fixed at the state from before; each case changes only the SDK user.
  it.each([
    ['hides the notice', REQUIRED, NOT_REQUIRED, false],
    ['shows the notice', NOT_REQUIRED, REQUIRED, true],
  ])('%s after a reload of the user within the session', (_, before, after, shown) => {
    mockSdkUser = sdkUser(1, before);
    mockSessionAnswer = { user: sdkUser(1, before) };

    const { rerender } = render(<SanctionHint />);

    expect(screen.queryByTestId('sanction-hint') !== null).toBe(!shown);

    mockSdkUser = sdkUser(1, after);
    rerender(<SanctionHint />);

    expect(screen.queryByTestId('sanction-hint') !== null).toBe(shown);
  });
});
