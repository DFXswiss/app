import { fireEvent, render, screen } from '@testing-library/react';

// The user of the session's account; which answer that is when the account changes: session-user-refresh.test.tsx.
let mockUser: { kyc: { level: number }; capabilities?: object } | undefined;
let mockIsSettled = true;
const mockNavigate = jest.fn();

jest.mock('../hooks/customer-user.hook', () => ({
  useCustomerUser: () => ({ user: mockUser, isSettled: mockIsSettled }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  StyledLink: ({ label, onClick, dark }: { label: string; onClick: () => void; dark: boolean }) => (
    <button type="button" data-dark={String(dark)} onClick={onClick}>
      {label}
    </button>
  ),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (scope: string, value: string) => `${scope}:${value}` }),
}));

jest.mock('../hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import { AlreadyVerifiedLink } from '../components/already-verified-link';

// canLinkVerifiedAccount of the API alone decides, whatever the level beside it: only an explicit true shows the link,
// and a missing or malformed field counts as false.
describe('AlreadyVerifiedLink', () => {
  beforeEach(() => {
    mockUser = undefined;
    mockIsSettled = true;
    mockNavigate.mockReset();
  });

  // The trade screens offer the link only for the settled user of the session's account; the link reads the same answer,
  // so a user still loading (a reload of the same account, the answer of a new session) shows no link by itself.
  it('renders nothing while the user of the session account is still loading, and links once it settled', () => {
    mockUser = { kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: true } };
    mockIsSettled = false;
    const { rerender } = render(<AlreadyVerifiedLink />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();

    mockIsSettled = true;
    rerender(<AlreadyVerifiedLink />);
    expect(screen.getByRole('button', { name: 'screens/kyc:I am already verified with DFX' })).toBeInTheDocument();
  });

  it.each([
    ['the API lets the account link', { kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: true } }],
    ['level 30 with the field true', { kyc: { level: 30 }, capabilities: { canLinkVerifiedAccount: true } }],
  ])('links when %s', (_, user) => {
    mockUser = user;
    render(<AlreadyVerifiedLink />);

    const link = screen.getByRole('button', { name: 'screens/kyc:I am already verified with DFX' });
    expect(link).toHaveAttribute('data-dark', 'true');
    fireEvent.click(link);
    expect(mockNavigate).toHaveBeenCalledWith('/link', { setRedirect: true });
  });

  it.each([
    ['no user', undefined],
    ['the API denies it at level 0', { kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: false } }],
    ['the API denies it at level 30', { kyc: { level: 30 }, capabilities: { canLinkVerifiedAccount: false } }],
    ['a missing field at level 0', { kyc: { level: 0 } }],
    ['a missing field at level 0 with other capabilities', { kyc: { level: 0 }, capabilities: {} }],
    ['a missing field at level 50', { kyc: { level: 50 }, capabilities: {} }],
    ['a non-boolean value at level 0', { kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: 'true' } }],
    ['a null value at level 0', { kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: null } }],
  ])('renders nothing for %s', (_, user) => {
    mockUser = user;
    render(<AlreadyVerifiedLink />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
