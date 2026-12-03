import { fireEvent, render, screen } from '@testing-library/react';

let mockUser: { kyc: { level: number } } | undefined;
const mockNavigate = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  KycLevel: { Completed: 30 },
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

function DefaultLink(): JSX.Element {
  return AlreadyVerifiedLink();
}

describe('AlreadyVerifiedLink', () => {
  beforeEach(() => {
    mockUser = undefined;
    mockNavigate.mockReset();
  });

  it('uses the default props and links an unverified context user', () => {
    mockUser = { kyc: { level: 0 } };
    render(<DefaultLink />);

    const link = screen.getByRole('button', { name: 'screens/kyc:I am already verified with DFX' });
    expect(link).toHaveAttribute('data-dark', 'true');
    fireEvent.click(link);
    expect(mockNavigate).toHaveBeenCalledWith('/link', { setRedirect: true });
  });

  it('uses an incoming incomplete level only when explicitly enabled', () => {
    mockUser = { kyc: { level: 0 } };
    const { rerender } = render(<AlreadyVerifiedLink kycLevel={12} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();

    rerender(<AlreadyVerifiedLink kycLevel={12} showForIncomplete />);
    fireEvent.click(screen.getByRole('button'));
    expect(mockNavigate).toHaveBeenCalledWith('/login', { setRedirect: true });
  });

  it.each([undefined, 30, 50])('renders nothing for a non-actionable level %s', (kycLevel) => {
    render(<AlreadyVerifiedLink kycLevel={kycLevel} showForIncomplete />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
