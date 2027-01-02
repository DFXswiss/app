// The user the SDK's user context holds (kept up to date within a session by verifyMail and reloadUser); after another
// account signed in on top of a signed-in session it can still be the previous account's.
let mockSdkUser: object | undefined;
let mockSessionAccount: number | undefined;
// The answer SessionUserProvider loaded for the current session itself (src/contexts/session-user.context.tsx, which has
// its own tests): loaded once per session, it does not follow the SDK's updates; undefined while it is not in.
let mockSessionAnswer: { user?: object } | undefined;
// whether the SDK loads its user again, and whether SessionUserProvider runs a later load of the same session (its
// answer so far stays handed out)
let mockIsUserLoading = false;
let mockIsRefreshing = false;

jest.mock('@dfx.swiss/react', () => ({
  useUserContext: () => ({ user: mockSdkUser, isUserLoading: mockIsUserLoading }),
  useAuthContext: () => ({ session: mockSessionAccount === undefined ? undefined : { account: mockSessionAccount } }),
}));

jest.mock('src/contexts/session-user.context', () => ({
  useSessionUser: () => ({
    user: mockSessionAnswer?.user,
    isSettled: mockSessionAnswer !== undefined,
    isRefreshing: mockIsRefreshing,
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
    mockIsUserLoading = false;
    mockIsRefreshing = false;
  });

  // A refresh of the session's own answer keeps the answer from before handed out; the notice waits for the new one.
  it('shows nothing while a refresh of the session answer runs, and keeps nothing after it denies the notice', () => {
    mockSessionAccount = 2;
    mockSdkUser = sdkUser(1, NOT_REQUIRED);
    mockSessionAnswer = { user: sdkUser(2, REQUIRED) };

    const { rerender } = render(<SanctionHint />);

    expect(screen.getByTestId('sanction-hint')).toBeInTheDocument();

    mockIsRefreshing = true;
    rerender(<SanctionHint />);

    expect(screen.queryByTestId('sanction-hint')).toBeNull();

    mockIsRefreshing = false;
    mockSessionAnswer = { user: sdkUser(2, NOT_REQUIRED) };
    rerender(<SanctionHint />);

    expect(screen.queryByTestId('sanction-hint')).toBeNull();
  });

  it('shows nothing while the SDK loads the user of the session account again, then follows its answer', () => {
    mockSdkUser = sdkUser(1, REQUIRED);
    mockIsUserLoading = true;

    const { rerender } = render(<SanctionHint />);

    expect(screen.queryByTestId('sanction-hint')).toBeNull();

    mockIsUserLoading = false;
    rerender(<SanctionHint />);

    expect(screen.getByTestId('sanction-hint')).toBeInTheDocument();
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
