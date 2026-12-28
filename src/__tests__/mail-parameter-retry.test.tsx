// SEC-082: the `mail` link parameter is never sent for the signed-in account by itself. A link /?mail=<address>
// made the app call PUT v2/user/mail for a customer without a mail, which the API sets at once; the address only
// pre-fills the mail forms now (kyc-prefill.hook.ts). On develop before the fix, these cases fail.

const mockUpdateUserMail = jest.fn();
const mockUpdateUserPhone = jest.fn();
const mockUseUserContext = jest.fn();
const mockSetParams = jest.fn();

const mockLanguage = { id: 1, symbol: 'EN' };

jest.mock('@dfx.swiss/react', () => ({
  useCountry: () => ({ getCountries: () => Promise.resolve([]) }),
  useFiatContext: () => ({ currencies: [] }),
  useLanguage: () => ({ getDefaultLanguage: (languages: any[]) => languages[0] }),
  useLanguageContext: () => ({ languages: [mockLanguage] }),
  useSettings: () => ({ getInfoBanner: () => Promise.resolve(undefined) }),
  useUserContext: () => mockUseUserContext(),
}));

jest.mock('browser-lang', () => () => 'en');
jest.mock('i18next', () => ({ changeLanguage: jest.fn() }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, defaultValue: string) => defaultValue }),
}));

jest.mock('../hooks/app-params.hook', () => ({
  useAppParams: () => ({
    mail: '  Attacker@Example.COM ',
    setParams: mockSetParams,
  }),
}));

jest.mock('../hooks/store.hook', () => ({
  useStore: () => ({
    language: { get: jest.fn(), set: jest.fn(), remove: jest.fn() },
    infoBanner: { get: jest.fn(), set: jest.fn(), remove: jest.fn() },
  }),
}));

import { act, render } from '@testing-library/react';
import { SettingsContextProvider, useSettingsContext } from '../contexts/settings.context';

let settings: ReturnType<typeof useSettingsContext>;

function Probe(): null {
  settings = useSettingsContext();
  return null;
}

function user(id: number, mail?: string) {
  return { id, mail, language: mockLanguage, currency: undefined, kyc: { hash: 'kyc-hash' } };
}

function userContext(currentUser: ReturnType<typeof user>) {
  return {
    user: currentUser,
    updateLanguage: jest.fn(),
    updateMail: mockUpdateUserMail,
    updatePhone: mockUpdateUserPhone,
    updateCurrency: jest.fn(),
  };
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('SettingsContextProvider mail link parameter (SEC-082)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('does not send the mail of the link for a signed-in account without a mail', async () => {
    mockUseUserContext.mockReturnValue(userContext(user(1)));

    const view = render(
      <SettingsContextProvider>
        <Probe />
      </SettingsContextProvider>,
    );
    await settle();

    // neither a later user object (reload) nor another account sends it
    mockUseUserContext.mockReturnValue(userContext(user(2)));
    view.rerender(
      <SettingsContextProvider>
        <Probe />
      </SettingsContextProvider>,
    );
    await settle();

    expect(mockUpdateUserMail).not.toHaveBeenCalled();
  });

  it('does not send the mail of the link for an account with another mail', async () => {
    mockUseUserContext.mockReturnValue(userContext(user(1, 'customer@example.com')));

    render(
      <SettingsContextProvider>
        <Probe />
      </SettingsContextProvider>,
    );
    await settle();

    expect(mockUpdateUserMail).not.toHaveBeenCalled();
  });

  it('sends a mail and a phone number only when the customer changes them', async () => {
    mockUseUserContext.mockReturnValue(userContext(user(1)));
    render(
      <SettingsContextProvider>
        <Probe />
      </SettingsContextProvider>,
    );
    await settle();

    act(() => settings.changeMail('customer@example.com'));
    act(() => settings.changePhone('+41790000000'));

    expect(mockSetParams).toHaveBeenCalledWith({ mail: 'customer@example.com' });
    expect(mockUpdateUserMail).toHaveBeenCalledWith('customer@example.com');
    expect(mockSetParams).toHaveBeenCalledWith({ phone: '+41790000000' });
    expect(mockUpdateUserPhone).toHaveBeenCalledWith('+41790000000');
  });

  it('keeps values in the generic store', async () => {
    mockUseUserContext.mockReturnValue(userContext(user(1)));
    render(
      <SettingsContextProvider>
        <Probe />
      </SettingsContextProvider>,
    );
    await settle();

    expect(settings.get('key')).toBeUndefined();
    act(() => settings.put('key', 42));
    expect(settings.get('key')).toBe(42);
  });
});
