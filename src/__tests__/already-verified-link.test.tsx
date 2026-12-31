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

// Where the API sends canLinkVerifiedAccount, it alone decides, whatever the level beside it. An API without the field
// (before DFXswiss/backend#7485) keeps the former rule: the link exactly at KYC level 0. Rejected (-20) and terminated
// (-10) accounts have a level below 0 and see no link.
describe('AlreadyVerifiedLink', () => {
  beforeEach(() => {
    mockUser = undefined;
    mockNavigate.mockReset();
  });

  it.each([
    ['the API lets the account link', { kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: true } }],
    ['level 30 with the field true', { kyc: { level: 30 }, capabilities: { canLinkVerifiedAccount: true } }],
    ['an API without the field at level 0', { kyc: { level: 0 } }],
    ['an API without the field at level 0 with other capabilities', { kyc: { level: 0 }, capabilities: {} }],
    ['a non-boolean value at level 0', { kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: 'true' } }],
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
    ['an API without the field at level 10', { kyc: { level: 10 } }],
    ['an API without the field at level 50', { kyc: { level: 50 }, capabilities: {} }],
    ['an API without the field for a terminated account', { kyc: { level: -10 } }],
    ['an API without the field for a rejected account', { kyc: { level: -20 } }],
    ['a non-boolean value at level 30', { kyc: { level: 30 }, capabilities: { canLinkVerifiedAccount: 'true' } }],
  ])('renders nothing for %s', (_, user) => {
    mockUser = user;
    render(<AlreadyVerifiedLink />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
