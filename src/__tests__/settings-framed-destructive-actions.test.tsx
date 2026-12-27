// SEC-090: a third-party page can frame the app (README, iframe integration) or embed it as the widget and reach
// /settings by in-app navigation. Embedded, the settings must not offer the irreversible account actions (delete
// the account, an address, a bank account), so a decoy laid over the frame cannot make the customer confirm them;
// a link opens the settings in their own tab instead. Top-level, the actions stay as they are.

const mockUpdateAccount = jest.fn();
const mockDeleteAddress = jest.fn();
const mockDeleteAccount = jest.fn();
const mockRenameAddress = jest.fn();
const mockSetWallet = jest.fn();
let mockIsEmbedded = true;

const mockUser = {
  kyc: { phoneCallAccepted: false, preferredPhoneTimes: [], phoneCallStatus: 'Completed' },
  activeAddress: { address: '0xactive', wallet: 'MetaMask', label: 'Active', isCustody: false },
  disabledAddresses: [],
};
const mockAddresses = [{ address: '0xactive', wallet: 'MetaMask', label: 'Active', isCustody: false }];
const mockBankAccount = { id: 7, label: 'Main', iban: 'CH9300762011623852957', default: false };

jest.mock('@dfx.swiss/react', () => ({
  PhoneCallStatus: { COMPLETED: 'Completed', FAILED: 'Failed' },
  PhoneCallTime: {},
  Utils: { formatIban: (iban: string) => iban },
  useFiatContext: () => ({ currencies: [] }),
  useUserContext: () => ({
    user: mockUser,
    isUserLoading: false,
    userAddresses: [...mockAddresses],
    updateCallSettings: jest.fn(),
    deleteAddress: mockDeleteAddress,
    deleteAccount: mockDeleteAccount,
    renameAddress: mockRenameAddress,
  }),
  useBankAccountContext: () => ({
    bankAccounts: [mockBankAccount],
    updateAccount: mockUpdateAccount,
    isLoading: false,
  }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  DfxIcon: () => null,
  Form: ({ children }: any) => <div>{children}</div>,
  IconSize: { LG: 'lg' },
  IconVariant: { EXPAND_MORE: 'expand_more', EXPAND_LESS: 'expand_less' },
  SpinnerSize: { LG: 'lg' },
  StyledButton: ({ label, onClick }: any) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
  StyledButtonWidth: { FULL: 'full' },
  StyledDropdown: () => null,
  StyledDropdownMultiChoice: () => null,
  StyledLoadingSpinner: () => null,
  StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
}));

// Renders every menu entry the screen offers (hidden ones left out, as the real overflow menu does).
jest.mock('src/components/actionable-list', () => ({
  __esModule: true,
  default: ({ items }: any) => (
    <div>
      {(items ?? []).map((item: any) => (
        <div key={item.key}>
          {(item.menuItems ?? [])
            .filter((menu: any) => !menu.hidden)
            .map((menu: any) => (
              <button
                key={`${item.key}-${menu.label}`}
                type="button"
                data-testid={`menu-${item.key}-${menu.label}`}
                onClick={menu.onClick}
              >
                {menu.label}
              </button>
            ))}
        </div>
      ))}
    </div>
  ),
}));
jest.mock('src/components/overlay/confirmation-overlay', () => ({
  ConfirmationOverlay: ({ onConfirm }: any) => (
    <button type="button" data-testid="overlay-confirm" onClick={() => onConfirm()}>
      Confirm
    </button>
  ),
}));
jest.mock('src/components/overlay/edit-bank-overlay', () => ({ EditBankAccount: () => null }));
jest.mock('src/components/overlay/edit-overlay', () => ({
  EditOverlay: () => <div data-testid="edit-overlay" />,
}));
jest.mock('src/components/payment/add-bank-account', () => ({ AddBankAccount: () => null }));
jest.mock('src/components/settings/optional-mails-setting', () => ({ OptionalMailsSetting: () => null }));
jest.mock('copy-to-clipboard', () => jest.fn());
jest.mock('react-hook-form', () => ({
  useForm: () => ({ control: {}, setValue: jest.fn(), formState: { errors: {} } }),
  useWatch: () => undefined,
}));
jest.mock('react-i18next', () => ({ Trans: ({ children }: any) => children }));
jest.mock('src/config/labels', () => ({
  addressLabel: (address: { address: string }) => address.address,
  PhoneCallTimeLabels: {},
}));
jest.mock('src/contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ isEmbedded: mockIsEmbedded }),
}));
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
jest.mock('src/contexts/wallet.context', () => ({ useWalletContext: () => ({ setWallet: mockSetWallet }) }));
jest.mock('src/contexts/window.context', () => ({ useWindowContext: () => ({ width: 1024 }) }));
jest.mock('src/hooks/anchor.hook', () => ({ useAnchor: () => undefined }));
jest.mock('src/hooks/guard.hook', () => ({ useUserGuard: () => undefined }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('src/util/utils', () => ({
  blankedAddress: (value: string) => value,
  sortAddressesByBlockchain: () => 0,
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import SettingsScreen, {
  OverlayType,
  SETTINGS_FRAMED_BODY,
  SETTINGS_FRAMED_LINK,
  SettingsOverlay,
} from 'src/screens/settings.screen';

const NOTHING_DELETED = () => {
  expect(mockDeleteAccount).not.toHaveBeenCalled();
  expect(mockDeleteAddress).not.toHaveBeenCalled();
  expect(mockUpdateAccount).not.toHaveBeenCalledWith(mockBankAccount.id, { active: false });
  expect(mockSetWallet).not.toHaveBeenCalled();
};

function expectFrameNote(): void {
  expect(screen.getByText(SETTINGS_FRAMED_BODY)).toBeInTheDocument();
  const link = screen.getByRole('link', { name: SETTINGS_FRAMED_LINK });
  expect(link).toHaveAttribute('href', `${window.location.origin}/settings`);
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noopener');
}

describe('Settings destructive actions in a frame or the widget (SEC-090)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsEmbedded = true;
  });

  it('offers no account deletion behind the Danger Zone, only the note with a link to its own tab', () => {
    render(<SettingsScreen />);

    expect(screen.queryByText(SETTINGS_FRAMED_BODY)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Danger Zone' }));

    expectFrameNote();
    expect(screen.queryByRole('button', { name: 'Delete account' })).not.toBeInTheDocument();
    NOTHING_DELETED();
  });

  it('offers no delete entry for an address or a bank account, and keeps the other entries', () => {
    render(<SettingsScreen />);

    expect(screen.getByTestId('menu-0xactive-Copy')).toBeInTheDocument();
    expect(screen.getByTestId('menu-0xactive-Rename')).toBeInTheDocument();
    expect(screen.queryByTestId('menu-0xactive-Delete')).not.toBeInTheDocument();
    expect(screen.getByTestId('menu-7-Copy')).toBeInTheDocument();
    expect(screen.getByTestId('menu-7-Edit')).toBeInTheDocument();
    expect(screen.getByTestId('menu-7-Set default')).toBeInTheDocument();
    expect(screen.queryByTestId('menu-7-Delete')).not.toBeInTheDocument();
    expect(screen.queryByTestId('overlay-confirm')).not.toBeInTheDocument();
    NOTHING_DELETED();
  });

  it.each([
    ['delete account', OverlayType.DELETE_ACCOUNT, undefined],
    ['delete address', OverlayType.DELETE_ADDRESS, mockAddresses[0]],
    ['delete bank account', OverlayType.DELETE_BANK_ACCOUNT, mockBankAccount],
  ])('refuses the %s confirmation itself and shows the note instead', async (_name, type, data) => {
    const onClose = jest.fn();
    render(<SettingsOverlay type={type} data={data as any} onClose={onClose} />);

    expectFrameNote();
    expect(screen.queryByTestId('overlay-confirm')).not.toBeInTheDocument();
    NOTHING_DELETED();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('still renders the reversible rename overlay', () => {
    render(<SettingsOverlay type={OverlayType.RENAME_ADDRESS} data={mockAddresses[0] as any} onClose={jest.fn()} />);

    expect(screen.getByTestId('edit-overlay')).toBeInTheDocument();
    expect(screen.queryByText(SETTINGS_FRAMED_BODY)).not.toBeInTheDocument();
  });
});

describe('Settings destructive actions top-level (unchanged)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsEmbedded = false;
    mockDeleteAccount.mockResolvedValue(undefined);
    mockDeleteAddress.mockResolvedValue(undefined);
    mockUpdateAccount.mockResolvedValue(undefined);
  });

  it('offers and runs account deletion without the note', async () => {
    render(<SettingsScreen />);

    fireEvent.click(screen.getByRole('button', { name: 'Danger Zone' }));
    expect(screen.queryByText(SETTINGS_FRAMED_BODY)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: SETTINGS_FRAMED_LINK })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    await act(async () => {
      fireEvent.click(screen.getByTestId('overlay-confirm'));
    });

    expect(mockDeleteAccount).toHaveBeenCalledWith();
    expect(mockSetWallet).toHaveBeenCalledWith();
  });

  it('offers and runs address and bank account deletion', async () => {
    const { unmount } = render(<SettingsScreen />);

    fireEvent.click(screen.getByTestId('menu-0xactive-Delete'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('overlay-confirm'));
    });
    expect(mockDeleteAddress).toHaveBeenCalledWith('0xactive');

    unmount();
    render(<SettingsScreen />);
    fireEvent.click(screen.getByTestId('menu-7-Delete'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('overlay-confirm'));
    });
    expect(mockUpdateAccount).toHaveBeenCalledWith(7, { active: false });
  });
});
