// /settings in the look of DESIGN.md (src/screens/settings-page.screen.tsx): which rendering gets it, and that every
// control of it does what the old screen does. The shared components, the forms and the hooks are the real ones; the
// contexts of the app are replaced.

const mockChangeLanguage = jest.fn();
const mockChangeCurrency = jest.fn();
const mockUpdateCallSettings = jest.fn();
const mockUpdateAccount = jest.fn();
const mockCreateAccount = jest.fn();
const mockDeleteAddress = jest.fn();
const mockDeleteAccount = jest.fn();
const mockRenameAddress = jest.fn();
const mockSetWallet = jest.fn();
const mockNavigate = jest.fn();
const mockUseAnchor = jest.fn();
const mockUseLayoutOptions = jest.fn();
const mockCopy = jest.fn();
const mockGetMailPreference = jest.fn();
const mockSetMailPreference = jest.fn();
const mockReport = jest.fn();

const LANGUAGES = [
  { id: 1, name: 'German', foreignName: 'Deutsch', symbol: 'DE' },
  { id: 2, name: 'English', foreignName: 'English', symbol: 'EN' },
];
const CURRENCIES = ['CHF', 'EUR', 'USD', 'GBP', 'SEK'].map((name, index) => ({ id: index + 1, name }));
const MAIN = { id: 1, label: 'Main', iban: 'CH9300762011623852957', default: true, preferredCurrency: CURRENCIES[0] };
const SECOND = { id: 2, iban: 'DE89370400440532013000', default: false };
const WALLET = {
  address: '0xactive',
  blockchains: ['Ethereum'],
  wallet: 'MetaMask',
  label: 'Savings',
  explorerUrl: 'https://example.invalid/a',
};
const LEDGER = {
  address: '0xsecond',
  blockchains: ['Ethereum'],
  wallet: 'Ledger',
  explorerUrl: 'https://example.invalid/b',
};
const DELETED = {
  address: '0xdead',
  blockchains: ['Ethereum'],
  wallet: 'Old wallet',
  explorerUrl: 'https://example.invalid/c',
};
const CUSTODY = { address: '0xcustody', blockchains: ['Ethereum'], wallet: 'Custody', isCustody: true };

const mockState: any = {};
const mockRoot = { current: null as HTMLElement | null };

jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  useFiatContext: () => ({ currencies: mockState.currencies }),
  useSessionContext: () => ({ isLoggedIn: true }),
  useUserContext: () => ({
    user: mockState.user,
    isUserLoading: mockState.isUserLoading,
    userAddresses: [...mockState.addresses],
    updateCallSettings: mockUpdateCallSettings,
    deleteAddress: mockDeleteAddress,
    deleteAccount: mockDeleteAccount,
    renameAddress: mockRenameAddress,
  }),
  useBankAccountContext: () => ({
    bankAccounts: mockState.bankAccounts,
    isLoading: mockState.isLoadingBankAccounts,
    updateAccount: mockUpdateAccount,
    createAccount: mockCreateAccount,
  }),
}));
jest.mock('copy-to-clipboard', () => (text: string) => mockCopy(text));
jest.mock('react-i18next', () => ({ Trans: ({ children }: any) => children }));
jest.mock('src/contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ isEmbedded: mockState.isEmbedded }),
}));
jest.mock('src/contexts/layout.context', () => ({
  useLayoutContext: () => ({ rootRef: mockRoot, modalRootRef: mockRoot }),
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_section: string, text: string, values: Record<string, string> = {}) =>
      text.replace(/{{(\w+)}}/g, (_, name: string) => values[name]),
    translateError: (key: string) => `error: ${key}`,
    language: mockState.language,
    currency: mockState.currency,
    availableLanguages: LANGUAGES,
    allowedCountries: [{ symbol: 'CH', ibanAllowed: true }],
    changeLanguage: mockChangeLanguage,
    changeCurrency: mockChangeCurrency,
  }),
}));
jest.mock('src/contexts/wallet.context', () => ({ useWalletContext: () => ({ setWallet: mockSetWallet }) }));
jest.mock('src/contexts/window.context', () => ({ useWindowContext: () => ({ width: 1280 }) }));
jest.mock('src/hooks/anchor.hook', () => ({ useAnchor: (...args: unknown[]) => mockUseAnchor(...args) }));
jest.mock('src/hooks/guard.hook', () => ({ useUserGuard: () => undefined }));
jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockUseLayoutOptions(options),
}));
jest.mock('src/hooks/mail-preference.hook', () => ({
  useMailPreference: () => ({ getMailPreference: mockGetMailPreference, setMailPreference: mockSetMailPreference }),
}));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('src/hooks/report-displayed-error.hook', () => ({
  useReportDisplayedError: (...args: unknown[]) => mockReport(...args),
}));
jest.mock('../screens/settings.screen', () => ({
  __esModule: true,
  default: () => <div>The old look</div>,
}));

import { Utils } from '@dfx.swiss/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FeatureFlags } from 'src/config/feature-flags';
import { WalletDesignProvider } from 'src/contexts/wallet-design.context';
import { LOAD_ERROR, MANDATORY_MAILS_NOTE, OPTIONAL_MAILS_LABEL, SAVE_ERROR } from 'src/hooks/optional-mails.hook';
import { Suspense } from 'react';
import SettingsPageScreen from '../screens/settings-page.screen';

const SHIPPED_OPTIONAL_MAILS = FeatureFlags.optionalMails;
const GENERIC = 'Something went wrong. Please try again. If the issue persists please reach out to our support.';

const tree = (isStandalone = true) => (
  <Suspense fallback="loading">
    <WalletDesignProvider enabled={isStandalone}>
      <SettingsPageScreen />
    </WalletDesignProvider>
  </Suspense>
);

// Renders the page and lets its first requests end.
async function open() {
  const view = render(tree());
  await act(async () => undefined);
  return view;
}

const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element);
  });
};
const press = (name: string | RegExp) => click(screen.getByRole('button', { name }));
const sheet = () => within(screen.getByRole('dialog'));
const inSheet = (name: string) => click(sheet().getByRole('button', { name }));
const radio = (name: string) => screen.getByRole('radio', { name });
const menuOf = (name: string) => press(`Actions for ${name}`);
const entries = () => screen.getAllByRole('menuitem').map((item) => item.textContent);

async function choose(name: string, entry: string) {
  await menuOf(name);
  await click(screen.getByRole('menuitem', { name: entry }));
}

async function pick(label: string, option: string | RegExp) {
  await click(screen.getByRole('combobox', { name: label }));
  await click(screen.getByRole('option', { name: option }));
}

async function fill(label: string, value: string) {
  const field = sheet().getByLabelText(label);
  await act(async () => {
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  FeatureFlags.optionalMails = false;
  mockRoot.current = document.body;
  Object.assign(mockState, {
    language: LANGUAGES[1],
    currency: CURRENCIES[0],
    currencies: CURRENCIES.slice(0, 3),
    user: {
      activeAddress: WALLET,
      disabledAddresses: [DELETED, CUSTODY],
      kyc: { preferredPhoneTimes: [], phoneCallAccepted: false },
    },
    addresses: [WALLET, LEDGER],
    isUserLoading: false,
    bankAccounts: [MAIN, SECOND],
    isLoadingBankAccounts: false,
    isEmbedded: false,
  });
  for (const answer of [
    mockUpdateCallSettings,
    mockUpdateAccount,
    mockCreateAccount,
    mockDeleteAddress,
    mockDeleteAccount,
    mockRenameAddress,
  ]) {
    answer.mockReset().mockResolvedValue(undefined);
  }
  mockGetMailPreference.mockReset().mockResolvedValue({ optionalMails: true });
  mockSetMailPreference.mockReset().mockImplementation((optionalMails) => Promise.resolve({ optionalMails }));
});

afterEach(() => {
  FeatureFlags.optionalMails = SHIPPED_OPTIONAL_MAILS;
});

describe('which look', () => {
  it('is the new one in the standalone app, with its own heading and without a second way back', async () => {
    await open();
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByText('The old look')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
    expect(mockUseLayoutOptions).toHaveBeenLastCalledWith({ title: 'Settings', hasPageHeading: true, noPadding: true });
  });

  it.each([
    ['outside the standalone app', false, false],
    ['embedded, also where the frame calls itself standalone', true, true],
  ])('is the old one %s', async (_case, isStandalone, isEmbedded) => {
    mockState.isEmbedded = isEmbedded;
    render(tree(isStandalone));
    expect(await screen.findByText('The old look')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Danger Zone' })).not.toBeInTheDocument();
  });
});

describe('settings that save themselves', () => {
  it('sends a chosen language once and says so for two seconds', async () => {
    await open();
    const saved = screen.getByTestId('settings-saved-language');
    expect(saved).toBeEmptyDOMElement();
    expect(mockChangeLanguage).not.toHaveBeenCalled();

    jest.useFakeTimers();
    await pick('Language', /^German/);
    expect(mockChangeLanguage).toHaveBeenCalledTimes(1);
    expect(mockChangeLanguage).toHaveBeenCalledWith(LANGUAGES[0]);
    expect(saved).toHaveTextContent('Saved');
    act(() => jest.advanceTimersByTime(2000));
    expect(saved).toBeEmptyDOMElement();
    jest.useRealTimers();
  });

  it('sends a chosen currency, side by side while there are few and from a list while there are many', async () => {
    const { unmount } = await open();
    expect(radio('CHF')).toBeChecked();
    await click(radio('EUR'));
    expect(mockChangeCurrency).toHaveBeenCalledWith(CURRENCIES[1]);
    expect(screen.getByTestId('settings-saved-currency')).toHaveTextContent('Saved');
    unmount();

    mockState.currencies = CURRENCIES;
    await open();
    await pick('Currency', 'SEK');
    expect(mockChangeCurrency).toHaveBeenLastCalledWith(CURRENCIES[4]);
  });

  it('waits for what has not loaded yet', async () => {
    Object.assign(mockState, { language: undefined, currency: undefined, currencies: undefined });
    await open();
    expect(screen.getByRole('combobox', { name: 'Language' })).toHaveTextContent('Select...');
    expect(screen.getByRole('combobox', { name: 'Currency' })).toHaveTextContent('Select...');
    expect(mockChangeCurrency).not.toHaveBeenCalled();
  });

  it('sends the answer about the call, and the times once a call is wanted', async () => {
    await open();
    expect(radio("No, don't call me")).toBeChecked();
    expect(screen.queryByRole('combobox', { name: 'Preferred call time' })).not.toBeInTheDocument();

    await click(radio('Yes, call me'));
    expect(mockUpdateCallSettings).toHaveBeenLastCalledWith(undefined, true);
    expect(screen.getAllByText('Saved')).toHaveLength(1);

    await pick('Preferred call time', '09:00 - 10:00');
    expect(mockUpdateCallSettings).toHaveBeenLastCalledWith(['H9To10']);
    expect(screen.getAllByText('Saved')).toHaveLength(2);
  });

  it('has no chosen answer and no times while the account has none', async () => {
    mockState.user.kyc = { phoneCallAccepted: undefined };
    await open();
    expect(screen.queryByRole('radio', { name: 'Yes, call me', checked: true })).not.toBeInTheDocument();
    await click(radio('Yes, call me'));
    expect(screen.getByRole('combobox', { name: 'Preferred call time' })).toHaveTextContent('Select...');
  });

  it.each(['Completed', 'Failed'])('asks for no call once it is %s', async (phoneCallStatus) => {
    mockState.user.kyc.phoneCallStatus = phoneCallStatus;
    await open();
    expect(screen.queryByRole('heading', { name: 'Verification Call' })).not.toBeInTheDocument();
  });

  it('gives the anchor the heading of the call once all sections have their height', async () => {
    FeatureFlags.optionalMails = true;
    render(tree());
    expect(mockUseAnchor).toHaveBeenLastCalledWith('call', expect.anything(), false);
    await waitFor(() => expect(mockUseAnchor).toHaveBeenLastCalledWith('call', expect.anything(), true));
    expect(screen.getByRole('heading', { name: 'Verification Call' })).toContainElement(
      mockUseAnchor.mock.lastCall?.[1].current,
    );
  });
});

describe('bank accounts', () => {
  it('have the actions of the old list, the destructive one last', async () => {
    await open();
    expect(screen.getByText('Default').closest('li')).toHaveTextContent('Main');
    await menuOf('Main');
    expect(entries()).toEqual(['Copy', 'Edit', 'Delete']);
    await click(screen.getByRole('menuitem', { name: 'Copy' }));
    expect(mockCopy).toHaveBeenCalledWith(MAIN.iban);
    await menuOf('DE 3000');
    expect(entries()).toEqual(['Copy', 'Edit', 'Set default', 'Delete']);
  });

  it('show the spinner in place of the menu while another becomes the default, and keep their rows', async () => {
    let end: () => void = () => undefined;
    mockUpdateAccount.mockReturnValue(new Promise<void>((resolve) => (end = resolve)));
    const { rerender } = await open();
    await choose('DE 3000', 'Set default');
    expect(mockUpdateAccount).toHaveBeenCalledWith(2, { default: true });
    expect(screen.queryByRole('button', { name: 'Actions for DE 3000' })).not.toBeInTheDocument();
    mockState.isLoadingBankAccounts = true;
    rerender(tree());
    expect(screen.getByText('Main')).toBeInTheDocument();
    await act(async () => end());
    expect(screen.getByRole('button', { name: 'Actions for DE 3000' })).toBeInTheDocument();
  });

  it('show an IBAN as it is where it cannot be grouped', async () => {
    const format = jest.spyOn(Utils, 'formatIban').mockReturnValue(null);
    await open();
    expect(screen.getByText('Main').closest('li')).toHaveTextContent(MAIN.iban.slice(0, 8));
    await choose('Main', 'Delete');
    expect(screen.getByRole('dialog')).toHaveTextContent(MAIN.iban.slice(0, 8));
    format.mockRestore();
  });

  it('say that they load, and how to add the first one', async () => {
    Object.assign(mockState, { bankAccounts: undefined, isLoadingBankAccounts: true });
    const { rerender } = await open();
    expect(screen.getByText('Loading …')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add bank account' })).not.toBeInTheDocument();

    Object.assign(mockState, { bankAccounts: [], isLoadingBankAccounts: false });
    rerender(tree());
    expect(screen.getByText('No entries yet')).toBeInTheDocument();
    await press('Add bank account');
    expect(screen.getByRole('dialog', { name: 'Add bank account?' })).toBeInTheDocument();
  });

  it('are left out where they could not be loaded, as before', async () => {
    mockState.bankAccounts = undefined;
    await open();
    expect(screen.queryByRole('heading', { name: 'Your Bank Accounts' })).not.toBeInTheDocument();
  });

  it('are deleted only through their confirmation', async () => {
    await open();
    await choose('DE 3000', 'Delete');
    expect(screen.getByRole('dialog', { name: 'Delete bank account?' })).toHaveTextContent(
      'Are you sure you want to delete the bank account',
    );
    expect(mockUpdateAccount).not.toHaveBeenCalled();
    await inSheet('Delete');
    expect(mockUpdateAccount).toHaveBeenCalledWith(2, { active: false });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('are edited in place', async () => {
    await open();
    await choose('Main', 'Edit');
    const save = () => sheet().getByRole('button', { name: 'Save' });
    expect(sheet().getByLabelText('Label')).toHaveValue('Main');
    await fill('Label', 'Salary');
    await click(sheet().getByRole('radio', { name: 'USD' }));
    await click(save());
    expect(mockUpdateAccount).toHaveBeenCalledWith(1, { label: 'Salary', preferredCurrency: CURRENCIES[2] });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('stay as they are when an edit fails, and keep what was entered', async () => {
    mockUpdateAccount.mockRejectedValueOnce({ message: 'Not now' });
    await open();
    await choose('Main', 'Edit');
    await fill('Label', 'Salary');
    await inSheet('Save');
    expect(sheet().getByRole('alert')).toBeInTheDocument();
    expect(sheet().getByLabelText('Label')).toHaveValue('Salary');
  });

  it('can be edited without a label, a currency or the list of them', async () => {
    mockState.currencies = undefined;
    await open();
    await choose('DE 3000', 'Edit');
    expect(sheet().getByLabelText('Label')).toHaveValue('');
    expect(sheet().getByRole('combobox', { name: 'Currency' })).toHaveTextContent('Select...');
    expect(sheet().getByRole('button', { name: 'Save' })).toBeDisabled();
    await inSheet('Cancel');
    expect(mockUpdateAccount).not.toHaveBeenCalled();
  });
});

describe('adding a bank account', () => {
  const IBAN = 'CH93 0076 2011 6238 5295 7';
  beforeAll(() => {
    process.env.REACT_APP_PUBLIC_URL = 'https://app.example.com';
  });

  const openForm = async () => {
    await open();
    await press('Add bank account');
  };
  const add = () => inSheet('Add bank account');

  it('checks the IBAN at its field, sends it and says what it means', async () => {
    await openForm();
    expect(sheet().getByRole('button', { name: 'Add bank account' })).toBeDisabled();
    await fill('IBAN', 'no iban');
    expect(sheet().getByLabelText('IBAN')).toBeInvalid();
    expect(sheet().getByText(/^error: /)).toHaveClass('ds-field-error');

    await fill('IBAN', IBAN);
    expect(sheet().getByLabelText('IBAN')).toBeValid();
    await add();
    // A label that was not filled in is not sent.
    expect(mockCreateAccount.mock.calls).toEqual([[{ iban: IBAN, label: undefined }]]);
    expect(sheet().getByRole('status')).toHaveTextContent('The bank account has been added');
    await inSheet('OK');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([
    ['MULTI_ACCOUNT_IBAN', /\/support$/, ['/support/issue?issue-type=GenericIssue']],
    ['KYC_ONLY_ACCOUNT', 'Connect your wallet', ['/connect', { setRedirect: true }]],
  ])('names the way out of the refusal %s', async (code, link, target) => {
    mockCreateAccount.mockRejectedValue({ statusCode: 400, code, message: 'refused' });
    await openForm();
    await fill('IBAN', IBAN);
    await add();
    const way = within(sheet().getByRole('alert')).getByRole('link', { name: link });
    expect(way).toHaveAttribute('href', target[0]);
    await click(way);
    expect(mockNavigate).toHaveBeenCalledWith(...target);
  });

  it.each([
    [{ statusCode: 500, message: 'The API failed', code: 'X' }, 'The API failed'],
    [{}, 'Unknown error'],
  ])('shows any other failure above its button: %j', async (failure, text) => {
    mockCreateAccount.mockRejectedValue(failure);
    await openForm();
    await fill('IBAN', IBAN);
    await add();
    expect(sheet().getByRole('alert')).toHaveTextContent(`${GENERIC}${text}`);
    expect(mockReport).toHaveBeenCalledWith(text, undefined);
  });
});

describe('addresses', () => {
  it('have their actions, and the deleted ones stay folded', async () => {
    const opened = jest.spyOn(window, 'open').mockImplementation(() => null);
    await open();
    expect(screen.getByText('Active').closest('li')).toHaveTextContent('Savings');
    expect(screen.queryByText('Old wallet')).not.toBeInTheDocument();
    await menuOf('Savings');
    expect(entries()).toEqual(['Copy', 'Open Explorer', 'Rename', 'Delete']);
    await click(screen.getByRole('menuitem', { name: 'Copy' }));
    expect(mockCopy).toHaveBeenCalledWith('0xactive');

    await press('Show deleted addresses');
    expect(screen.queryByText('Custody')).not.toBeInTheDocument();
    await menuOf('Old wallet');
    expect(entries()).toEqual(['Copy', 'Open Explorer']);
    await click(screen.getByRole('menuitem', { name: 'Open Explorer' }));
    expect(opened).toHaveBeenCalledWith(DELETED.explorerUrl, '_blank');
    await press('Hide deleted addresses');
    expect(screen.queryByText('Old wallet')).not.toBeInTheDocument();
    opened.mockRestore();
  });

  it('say that they load, and how to add one', async () => {
    Object.assign(mockState, { user: undefined, addresses: [], isUserLoading: true });
    const { rerender } = await open();
    expect(screen.getByText('Loading …')).toBeInTheDocument();
    mockState.isUserLoading = false;
    rerender(tree());
    expect(screen.getByText('No entries yet')).toBeInTheDocument();
    await press('Connect your wallet');
    expect(mockNavigate).toHaveBeenCalledWith('/connect');

    mockState.addresses = [WALLET];
    rerender(tree());
    expect(screen.getByText('Savings')).toBeInTheDocument();
    await press('Connect your wallet');
    expect(mockNavigate).toHaveBeenCalledTimes(2);
  });

  it('are renamed, and an empty name is refused at its field', async () => {
    await open();
    await choose('Ledger', 'Rename');
    expect(screen.getByRole('dialog', { name: 'Rename address?' })).toBeInTheDocument();
    expect(sheet().getByLabelText('Address name')).toHaveValue('Ledger');
    await fill('Address name', '');
    expect(sheet().getByText('error: required')).toBeInTheDocument();
    expect(sheet().getByRole('button', { name: 'Save' })).toBeDisabled();
    await fill('Address name', 'Cold');
    mockRenameAddress.mockRejectedValueOnce({ message: 'Not renamed' });
    await inSheet('Save');
    expect(sheet().getByRole('alert')).toHaveTextContent('Not renamed');
    await inSheet('Save');
    expect(mockRenameAddress).toHaveBeenLastCalledWith('0xsecond', 'Cold');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([
    ['Savings', '0xactive', 1],
    ['Ledger', '0xsecond', 0],
  ])('are deleted through a confirmation, and only the active one signs out: %s', async (name, address, signOuts) => {
    await open();
    await choose(name, 'Delete');
    expect(screen.getByRole('dialog', { name: 'Delete address?' })).toHaveTextContent('This action is irreversible.');
    await inSheet('Delete');
    expect(mockDeleteAddress).toHaveBeenCalledWith(address);
    expect(mockSetWallet).toHaveBeenCalledTimes(signOuts);
  });
});

describe('deleting the account', () => {
  const openConfirmation = async () => {
    await open();
    expect(screen.queryByText('Delete account')).not.toBeInTheDocument();
    await press('Danger Zone');
    await press(/^Delete account/);
  };

  it('is the last, closed group, and its confirmation says what is lost', async () => {
    await openConfirmation();
    expect(screen.getByRole('dialog', { name: 'Delete account?' })).toHaveTextContent(
      'Under Swiss law we are required to retain all data for 10 years',
    );
    await inSheet('Cancel');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('cannot be left while it runs, and signs out once it is done', async () => {
    let end: () => void = () => undefined;
    mockDeleteAccount.mockReturnValue(new Promise<void>((resolve) => (end = resolve)));
    await openConfirmation();
    await inSheet('Delete');
    expect(sheet().getByRole('button', { name: 'Close' })).toBeDisabled();
    expect(sheet().getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await inSheet('Delete');
    expect(mockDeleteAccount).toHaveBeenCalledTimes(1);
    await act(async () => end());
    expect(mockSetWallet).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('stays open with what went wrong', async () => {
    mockDeleteAccount.mockRejectedValue({});
    await openConfirmation();
    await inSheet('Delete');
    expect(sheet().getByRole('alert')).toHaveTextContent('Unknown error');
    expect(mockSetWallet).not.toHaveBeenCalled();
  });
});

describe('optional e-mails', () => {
  const control = () => screen.getByRole('switch', { name: OPTIONAL_MAILS_LABEL });
  beforeEach(() => {
    FeatureFlags.optionalMails = true;
  });

  it('are no section and no request while the switch of the app is off', async () => {
    FeatureFlags.optionalMails = false;
    await open();
    expect(screen.queryByRole('heading', { name: 'Emails' })).not.toBeInTheDocument();
    expect(mockGetMailPreference).not.toHaveBeenCalled();
  });

  it('are turned off at once, locked while that is saved, and then say so', async () => {
    let end: (value: { optionalMails: boolean }) => void = () => undefined;
    mockSetMailPreference.mockReturnValue(new Promise((resolve) => (end = resolve)));
    await open();
    expect(control()).toBeChecked();
    expect(control()).toHaveAccessibleDescription(MANDATORY_MAILS_NOTE);

    await click(control());
    expect(mockSetMailPreference).toHaveBeenCalledWith(false);
    expect(control()).not.toBeChecked();
    expect(screen.getByTestId('optional-mails-saving')).toBeInTheDocument();
    await click(control());
    expect(mockSetMailPreference).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();

    await act(async () => end({ optionalMails: false }));
    expect(control()).not.toBeChecked();
    expect(screen.getByText('Saved')).toBeInTheDocument();
  });

  it.each([
    [new Error('Not saved by the API'), 'Not saved by the API'],
    [undefined, SAVE_ERROR],
  ])('go back where saving fails: %s', async (failure, text) => {
    mockSetMailPreference.mockRejectedValue(failure);
    await open();
    await click(control());
    expect(control()).toBeChecked();
    expect(screen.getByRole('alert')).toHaveTextContent(text);
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  });

  it('say that they could not be loaded, and keep the note', async () => {
    mockGetMailPreference.mockRejectedValue(undefined);
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(LOAD_ERROR);
    expect(screen.getByText(MANDATORY_MAILS_NOTE)).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });
});
