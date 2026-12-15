// The settings screen scrolls to its anchor `a=call` only when every section that loads on its own has its final
// height: the user, the bank accounts above the anchor and, with the switch optionalMails on, the Emails section
// below it. A scroll before that leaves the Verification Call heading where a late section pushes it, or short of
// the end of a short page (visual case settings-verification-call 01). useAnchor itself is tested in
// anchor.hook.test.tsx; here only the readiness the screen hands it.

const mockUseAnchor = jest.fn();
let mockIsUserLoading = false;
let mockIsLoadingBankAccounts = false;

jest.mock('@dfx.swiss/react', () => ({
  useBankAccountContext: () => ({
    bankAccounts: undefined,
    updateAccount: jest.fn(),
    isLoading: mockIsLoadingBankAccounts,
  }),
  useFiatContext: () => ({ currencies: [] }),
  useUserContext: () => ({
    user: undefined,
    isUserLoading: mockIsUserLoading,
    userAddresses: [],
    updateCallSettings: jest.fn(),
    deleteAddress: jest.fn(),
    deleteAccount: jest.fn(),
    renameAddress: jest.fn(),
  }),
  Utils: { formatIban: (iban: string) => iban },
  PhoneCallStatus: { COMPLETED: 'Completed', FAILED: 'Failed' },
  PhoneCallTime: {},
}));

jest.mock('@dfx.swiss/react-components', () => ({
  DfxIcon: () => null,
  Form: ({ children }: any) => children,
  IconSize: { LG: 'lg' },
  IconVariant: { EXPAND_MORE: 'expand_more', EXPAND_LESS: 'expand_less' },
  SpinnerSize: { LG: 'lg' },
  StyledButton: () => null,
  StyledButtonWidth: { FULL: 'full' },
  StyledDropdown: () => null,
  StyledDropdownMultiChoice: () => null,
  StyledLoadingSpinner: () => null,
  StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
}));

jest.mock('copy-to-clipboard', () => jest.fn());

jest.mock('react-hook-form', () => ({
  useForm: () => ({ control: {}, setValue: jest.fn(), formState: { errors: {} } }),
  useWatch: () => undefined,
}));

jest.mock('react-i18next', () => ({ Trans: ({ children }: any) => children }));

jest.mock('src/components/actionable-list', () => ({ __esModule: true, default: () => null }));

jest.mock('src/components/overlay/confirmation-overlay', () => ({ ConfirmationOverlay: () => null }));

jest.mock('src/components/overlay/edit-bank-overlay', () => ({ EditBankAccount: () => null }));

jest.mock('src/components/overlay/edit-overlay', () => ({ EditOverlay: () => null }));

jest.mock('src/components/payment/add-bank-account', () => ({ AddBankAccount: () => null }));

// the section's first read ends when the test clicks this button
jest.mock('src/components/settings/optional-mails-setting', () => ({
  OptionalMailsSetting: ({ onLoaded }: { onLoaded?: () => void }) => (
    <button type="button" onClick={() => onLoaded?.()}>
      mails loaded
    </button>
  ),
}));

jest.mock('src/config/labels', () => ({
  addressLabel: (address: { address: string }) => address.address,
  PhoneCallTimeLabels: {},
}));

jest.mock('src/contexts/app-handling.context', () => ({ useAppHandlingContext: () => ({ isEmbedded: false }) }));

jest.mock('src/contexts/layout.context', () => ({ useLayoutContext: () => ({ rootRef: { current: null } }) }));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string) => text,
    language: undefined,
    currency: undefined,
    availableLanguages: [],
    changeLanguage: jest.fn(),
    changeCurrency: jest.fn(),
  }),
}));

jest.mock('src/contexts/wallet.context', () => ({ useWalletContext: () => ({ setWallet: jest.fn() }) }));

jest.mock('src/contexts/window.context', () => ({ useWindowContext: () => ({ width: 1024 }) }));

jest.mock('src/hooks/anchor.hook', () => ({
  useAnchor: (...args: unknown[]) => mockUseAnchor(...args),
}));

jest.mock('src/hooks/guard.hook', () => ({ useUserGuard: () => undefined }));

jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));

jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));

jest.mock('src/util/utils', () => ({
  blankedAddress: (value: string) => value,
  sortAddressesByBlockchain: () => 0,
}));

import { fireEvent, render, screen } from '@testing-library/react';
import { FeatureFlags } from 'src/config/feature-flags';
import SettingsScreen from 'src/screens/settings.screen';

const SHIPPED_OPTIONAL_MAILS = FeatureFlags.optionalMails;

function lastAnchorCall(): unknown[] {
  return mockUseAnchor.mock.calls[mockUseAnchor.mock.calls.length - 1];
}

beforeEach(() => {
  mockUseAnchor.mockClear();
  mockIsUserLoading = false;
  mockIsLoadingBankAccounts = false;
});

afterEach(() => {
  FeatureFlags.optionalMails = SHIPPED_OPTIONAL_MAILS;
});

describe('Settings anchor a=call', () => {
  it('scrolls to the Verification Call heading only after the Emails section has loaded', () => {
    FeatureFlags.optionalMails = true;
    render(<SettingsScreen />);

    expect(lastAnchorCall()[0]).toBe('call');
    expect(lastAnchorCall()[2]).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'mails loaded' }));

    expect(lastAnchorCall()[2]).toBe(true);
    expect((lastAnchorCall()[1] as { current: HTMLElement | null }).current).toHaveTextContent('Verification Call');
  });

  it('waits for no Emails section when the switch optionalMails is off', () => {
    FeatureFlags.optionalMails = false;
    render(<SettingsScreen />);

    expect(lastAnchorCall()[2]).toBe(true);
  });

  it.each([
    ['the user', true, false],
    ['the bank accounts', false, true],
  ])('waits while %s still load', (_case, isUserLoading, isLoadingBankAccounts) => {
    FeatureFlags.optionalMails = false;
    mockIsUserLoading = isUserLoading;
    mockIsLoadingBankAccounts = isLoadingBankAccounts;

    render(<SettingsScreen />);

    expect(lastAnchorCall()[2]).toBe(false);
  });
});
