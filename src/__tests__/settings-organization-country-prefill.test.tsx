// SEC-082: the KYC fields of a link (account-type, names, address, organization, phone) are never sent for the
// signed-in account by themselves. On develop, SettingsContext sent them with POST user/data as soon as account-type
// was set; they only pre-fill the KYC personal-data form now. The country selection that used to happen here is
// covered in kyc-prefill.hook.test.tsx. On develop before the fix, these cases fail.

const mockGetCountries = jest.fn();
const mockSetData = jest.fn();
const mockUseUserContext = jest.fn();
const mockUseAppParams = jest.fn();

const mockLanguage = { id: 1, symbol: 'EN' };

const switzerland = {
  id: 1,
  symbol: 'CH',
  name: 'Schweiz',
  kycAllowed: true,
  kycOrganizationAllowed: true,
  nationalityAllowed: true,
};

jest.mock('@dfx.swiss/react', () => ({
  useCountry: () => ({ getCountries: mockGetCountries }),
  useFiatContext: () => ({ currencies: [] }),
  useKyc: () => ({ setData: mockSetData }),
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
  useAppParams: () => mockUseAppParams(),
}));

jest.mock('../hooks/store.hook', () => ({
  useStore: () => ({
    language: { get: jest.fn(), set: jest.fn(), remove: jest.fn() },
    infoBanner: { get: jest.fn(), set: jest.fn(), remove: jest.fn() },
  }),
}));

jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ isInitialized: true }),
}));

import { act, render, waitFor } from '@testing-library/react';
import { SettingsContextProvider, useSettingsContext } from '../contexts/settings.context';

let settings: ReturnType<typeof useSettingsContext>;

function Probe(): null {
  settings = useSettingsContext();
  return null;
}

describe('SettingsContextProvider KYC link parameters (SEC-082)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetCountries.mockResolvedValue([switzerland]);
    mockSetData.mockResolvedValue(undefined);
    mockUseUserContext.mockReturnValue({
      user: { id: 1, mail: undefined, language: mockLanguage, currency: undefined, kyc: { hash: 'kyc-hash' } },
      updateLanguage: jest.fn(),
      updateMail: jest.fn(),
      updatePhone: jest.fn(),
      updateCurrency: jest.fn(),
    });
  });

  it.each(['Personal', 'Organization', 'SoleProprietorship'])(
    'does not send the KYC data of a %s link for a signed-in account at KYC level 0',
    async (accountType) => {
      mockUseAppParams.mockReturnValue({
        mail: 'attacker@example.com',
        accountType,
        firstName: 'Eve',
        lastName: 'Mallory',
        street: 'Main',
        houseNumber: '1',
        zip: '8000',
        city: 'Zurich',
        country: 'CH',
        organizationName: 'Evil AG',
        organizationCountry: 'CH',
        phone: '+41790000000',
        setParams: jest.fn(),
      });

      render(
        <SettingsContextProvider>
          <Probe />
        </SettingsContextProvider>,
      );

      // the countries are loaded, which was the last condition the automatic submission waited for
      await waitFor(() => expect(settings.allowedCountries).toEqual([switzerland]));
      await act(async () => {
        await Promise.resolve();
      });

      expect(mockSetData).not.toHaveBeenCalled();
      expect(settings).not.toHaveProperty('processingKycData');
    },
  );

  it('offers the countries for the KYC forms sorted by name, each list by its own flag', async () => {
    const germany = { ...switzerland, id: 2, symbol: 'DE', name: 'Deutschland', kycOrganizationAllowed: false };
    const usa = { ...switzerland, id: 3, symbol: 'US', name: 'USA', kycAllowed: false, nationalityAllowed: false };
    mockGetCountries.mockResolvedValue([switzerland, usa, germany]);
    mockUseAppParams.mockReturnValue({ setParams: jest.fn() });

    render(
      <SettingsContextProvider>
        <Probe />
      </SettingsContextProvider>,
    );

    await waitFor(() => expect(settings.countries).toEqual([germany, switzerland, usa]));
    expect(settings.allowedCountries).toEqual([germany, switzerland]);
    expect(settings.allowedOrganizationCountries).toEqual([switzerland, usa]);
    expect(settings.nationalityCountries).toEqual([germany, switzerland]);
  });
});
