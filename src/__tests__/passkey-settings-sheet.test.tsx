const mockChangeLanguage = jest.fn();
// The API may answer a language without a foreign name; the sheet then shows its name.
const LANGUAGES = [
  { id: 1, symbol: 'DE', name: 'German', foreignName: 'Deutsch' },
  { id: 2, symbol: 'EN', name: 'English', foreignName: 'English' },
  { id: 3, symbol: 'IT', name: 'Italian', foreignName: '' },
];

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string) => text,
    availableLanguages: LANGUAGES,
    language: LANGUAGES[1],
    changeLanguage: (language: unknown) => mockChangeLanguage(language),
  }),
}));

// The hardware-key row navigates; these tests do not open it.
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));

import { fireEvent, render, screen, within } from '@testing-library/react';
import PasskeySettingsSheet from '../components/home/wallet/passkey-settings-sheet';

function renderSheet(overrides: Partial<Parameters<typeof PasskeySettingsSheet>[0]> = {}) {
  const props = {
    busy: false,
    currency: 'CHF' as const,
    onCurrencyChange: jest.fn(),
    onWords: jest.fn(),
    onRefresh: jest.fn(),
    onStatus: jest.fn(),
    onDiagnostics: jest.fn(),
    onAnotherPasskey: jest.fn(),
    onSignOut: jest.fn(),
    onRevoke: jest.fn(),
    onCancel: jest.fn(),
    onClose: jest.fn(),
    ...overrides,
  };
  render(<PasskeySettingsSheet {...props} />);
  return props;
}

describe('PasskeySettingsSheet', () => {
  it('lists the languages, marks the current one and changes it', () => {
    renderSheet();
    const group = screen.getByRole('group', { name: 'Language' });
    const german = within(group).getByRole('button', { name: 'Deutsch' });
    expect(german).toHaveAttribute('aria-pressed', 'false');
    expect(german).toHaveAttribute('lang', 'de');
    expect(within(group).getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: 'Italian' })).toHaveAttribute('lang', 'it');
    fireEvent.click(german);
    expect(mockChangeLanguage).toHaveBeenCalledWith(LANGUAGES[0]);
  });

  it('offers Sign out with the sentence what it does', () => {
    const props = renderSheet();
    const signOut = screen.getByRole('button', { name: 'Sign out' });
    expect(signOut).toHaveTextContent('Locks the wallet. Your passkey opens it again.');
    fireEvent.click(signOut);
    expect(props.onSignOut).toHaveBeenCalledTimes(1);
  });

  it('disables Sign out while the wallet is busy', () => {
    renderSheet({ busy: true });
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeDisabled();
  });
});
