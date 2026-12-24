// The user the current session loaded (SessionUserProvider, src/contexts/session-user.context.tsx, which has its own
// tests); undefined while that answer is not in or found no user.
let mockSessionUser: object | undefined;
// The user the SDK's user context still holds: after another account signed in on top of a signed-in session it can be
// the previous account's, so the notice must never read it.
let mockHeldUser: object | undefined;

jest.mock('@dfx.swiss/react', () => ({
  useUserContext: () => ({ user: mockHeldUser }),
}));

jest.mock('src/contexts/session-user.context', () => ({
  useSessionUser: () => ({ user: mockSessionUser, isSettled: mockSessionUser !== undefined }),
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

const REQUIRED = { kyc: { level: 0 }, capabilities: { screeningNoticeRequired: true } };
const NOT_REQUIRED = { kyc: { level: 0 }, capabilities: { screeningNoticeRequired: false } };

// The API decides whether the screening notice applies (capability screeningNoticeRequired of /v2/user); the app
// compares no KYC level for it.
describe('SanctionHint', () => {
  beforeEach(() => {
    mockHeldUser = undefined;
  });

  it('shows the notice when the API requires it', () => {
    mockSessionUser = { ...REQUIRED, kyc: { level: 50 } };

    render(<SanctionHint />);

    expect(screen.getByTestId('sanction-hint')).toHaveTextContent('Your account is not verified');
  });

  it.each([
    ['the API does not require it', NOT_REQUIRED],
    ['an older API sends no capability', { kyc: { level: 0 } }],
    ['the user of the session is not loaded', undefined],
  ])('shows nothing when %s', (_, user) => {
    mockSessionUser = user;

    render(<SanctionHint />);

    expect(screen.queryByTestId('sanction-hint')).toBeNull();
  });

  // the SDK keeps the user of the previous session when another account signs in on top, and loads no new one
  it('follows the answer of the session, not a user the SDK still holds from another account', () => {
    mockHeldUser = { accountId: 1, ...NOT_REQUIRED };
    mockSessionUser = { accountId: 2, ...REQUIRED };

    const { rerender } = render(<SanctionHint />);

    expect(screen.getByTestId('sanction-hint')).toBeInTheDocument();

    mockHeldUser = { accountId: 1, ...REQUIRED };
    mockSessionUser = { accountId: 2, ...NOT_REQUIRED };
    rerender(<SanctionHint />);

    expect(screen.queryByTestId('sanction-hint')).toBeNull();
  });
});
