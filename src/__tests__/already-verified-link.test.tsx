import { fireEvent, render, screen } from '@testing-library/react';

let mockUser: { kyc: { level: number }; capabilities?: object } | undefined;
const mockNavigate = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useUserContext: () => ({ user: mockUser }),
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

// The API derives canLinkVerifiedAccount from the KYC level (true exactly at level 0); the link reads only the
// capability, so the level beside it decides nothing.
describe('AlreadyVerifiedLink', () => {
  beforeEach(() => {
    mockUser = undefined;
    mockNavigate.mockReset();
  });

  it('links an account the API still lets link', () => {
    mockUser = { kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: true } };
    render(<AlreadyVerifiedLink />);

    const link = screen.getByRole('button', { name: 'screens/kyc:I am already verified with DFX' });
    expect(link).toHaveAttribute('data-dark', 'true');
    fireEvent.click(link);
    expect(mockNavigate).toHaveBeenCalledWith('/link', { setRedirect: true });
  });

  it.each([
    ['no user', undefined],
    ['a verified account', { kyc: { level: 30 }, capabilities: { canLinkVerifiedAccount: false } }],
    ['an older API without the capability at level 0', { kyc: { level: 0 } }],
    ['a value that is not true', { kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: 'true' } }],
  ])('renders nothing for %s', (_, user) => {
    mockUser = user;
    render(<AlreadyVerifiedLink />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
