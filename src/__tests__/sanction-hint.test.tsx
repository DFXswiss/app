let mockUser: object | undefined;

jest.mock('@dfx.swiss/react', () => ({
  useUserContext: () => ({ user: mockUser }),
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

// The API decides whether the screening notice applies (capability screeningNoticeRequired of /v2/user); the app
// compares no KYC level for it.
describe('SanctionHint', () => {
  it('shows the notice when the API requires it', () => {
    mockUser = { kyc: { level: 50 }, capabilities: { screeningNoticeRequired: true } };

    render(<SanctionHint />);

    expect(screen.getByTestId('sanction-hint')).toHaveTextContent('Your account is not verified');
  });

  it.each([
    ['the API does not require it', { kyc: { level: 0 }, capabilities: { screeningNoticeRequired: false } }],
    ['an older API sends no capability', { kyc: { level: 0 } }],
    ['no user is loaded', undefined],
  ])('shows nothing when %s', (_, user) => {
    mockUser = user;

    render(<SanctionHint />);

    expect(screen.queryByTestId('sanction-hint')).toBeNull();
  });
});
