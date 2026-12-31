// KycScreen identity forms: contact confirmation, personal and organization details,
// legal-entity evidence, and nationality selection.

const mockStartStep = jest.fn();
const mockContinueKyc = jest.fn();
const mockGetKycInfo = jest.fn();
const mockSetContactData = jest.fn();
const mockSetPersonalData = jest.fn();
const mockSetLegalEntityData = jest.fn();
const mockSetNationalityData = jest.fn();
const mockReloadUser = jest.fn();
const mockReportClientError = jest.fn();
const mockToBase64 = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  AccountType: { PERSONAL: 'Personal', ORGANIZATION: 'Organization' },
  KycLevel: { Link: 10, Sell: 30, Completed: 50 },
  KycStepName: {
    CONTACT_DATA: 'ContactData',
    PERSONAL_DATA: 'PersonalData',
    LEGAL_ENTITY: 'LegalEntity',
    NATIONALITY_DATA: 'NationalityData',
  },
  KycStepStatus: {
    NOT_STARTED: 'NotStarted',
    IN_PROGRESS: 'InProgress',
    FAILED: 'Failed',
    COMPLETED: 'Completed',
  },
  KycStepType: {
    VIDEO: 'Video',
    AUTO: 'Auto',
    MANUAL: 'Manual',
    SUMSUB_VIDEO: 'SumsubVideo',
    SUMSUB_AUTO: 'SumsubAuto',
  },
  KycStepCancelable: [],
  KycStepReason: { ACCOUNT_MERGE_REQUESTED: 'AccountMergeRequested' },
  LegalEntity: { AG: 'AG', OTHER: 'Other' },
  UrlType: { BROWSER: 'Browser' },
  isStepDone: (step: { status?: string }) => step.status === 'Completed',
  Utils: {
    createRules: (rules: Record<string, any>) =>
      Object.fromEntries(
        Object.entries(rules).map(([key, value]) => [
          key,
          Array.isArray(value) ? value.reduce((previous, current) => ({ ...previous, ...current }), {}) : value,
        ]),
      ),
  },
  Validations: {
    get Required() {
      return { required: { value: true, message: 'required' } };
    },
    get Mail() {
      return { validate: (value: string) => value.includes('@') || 'mail' };
    },
    get Phone() {
      return { validate: () => true };
    },
    Custom: (validator: (value: any) => true | string) => ({ validate: validator }),
  },
  useKyc: () => ({
    startStep: mockStartStep,
    continueKyc: mockContinueKyc,
    getKycInfo: mockGetKycInfo,
    addTransferClient: jest.fn(),
    cancelStep: jest.fn(),
    setContactData: mockSetContactData,
    setPersonalData: mockSetPersonalData,
    setLegalEntityData: mockSetLegalEntityData,
    setNationalityData: mockSetNationalityData,
  }),
  useUserContext: () => ({ user: undefined, reloadUser: mockReloadUser }),
  useSessionContext: () => ({ logout: jest.fn() }),
  useAuthContext: () => ({}),
}));

jest.mock('@dfx.swiss/react-components', () => {
  // babel-plugin-jest-hoist runs this factory before file imports.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Controller } = require('react-hook-form');

  const errorAt = (errors: any, name: string) => name.split('.').reduce((error, key) => error?.[key], errors);

  function enrich(children: any, form: any): any {
    return React.Children.map(children, (child: any) => {
      if (!React.isValidElement(child)) return child;
      const props: any = child.props;
      const nested = enrich(props.children, form);
      if (!props.name) return React.cloneElement(child, { children: nested });
      return React.cloneElement(child, {
        control: form.control,
        rules: form.rules?.[props.name],
        error: errorAt(form.errors, props.name),
        translate: form.translate,
        children: nested,
      });
    });
  }

  const Form = ({ children, ...form }: any) => React.createElement('form', null, enrich(children, form));

  const field = (renderField: (field: any) => any) =>
    function Field({ control, name, rules, error, translate, ...props }: any) {
      return React.createElement(Controller, {
        control,
        name,
        rules,
        render: ({ field: controlledField }: any) =>
          React.createElement(
            'div',
            null,
            renderField({ ...controlledField, ...props, name }),
            error ? React.createElement('p', null, translate(error.message)) : null,
          ),
      });
    };

  const StyledInput = field(({ name, value, onChange, onBlur }) =>
    React.createElement('input', {
      'data-testid': name,
      value: value ?? '',
      onBlur,
      onChange: (event: any) => onChange(event.target.value),
    }),
  );

  const StyledFileUpload = field(({ name, onChange }) =>
    React.createElement('input', {
      'data-testid': name,
      type: 'file',
      onChange: (event: any) => onChange(event.target.files[0]),
    }),
  );

  // Mirrors the text input of the real StyledSearchDropdown: an autofilled text selects the one item matchFunc accepts;
  // any other text sets the value to null and shows unmatchedMessage, an empty text sets null without it.
  function SearchText({ name, items, matchFunc, unmatchedMessage, onChange }: any) {
    const [unmatched, setUnmatched] = React.useState(false);
    return React.createElement(
      React.Fragment,
      null,
      React.createElement('input', {
        'data-testid': `${name}-search`,
        onChange: (event: any) => {
          const text = event.target.value;
          const matches = items.filter((item: any) => matchFunc(item, text));
          onChange(matches.length === 1 ? matches[0] : null);
          setUnmatched(matches.length !== 1 && !!text.trim());
        },
      }),
      unmatched ? React.createElement('p', { 'data-testid': `${name}-unmatched` }, unmatchedMessage) : null,
    );
  }

  const dropdown = field(
    ({
      name,
      value,
      onChange,
      onBlur,
      items = [],
      labelFunc,
      descriptionFunc,
      filterFunc,
      matchFunc,
      unmatchedMessage,
    }: any) => {
      const firstItem = items[0];
      const filterResults =
        firstItem && filterFunc
          ? [undefined, firstItem.name, firstItem.symbol, 'not-present'].map((search) => filterFunc(firstItem, search))
          : [];
      const matchResults =
        firstItem && matchFunc
          ? [firstItem.name, undefined, 'not-present'].map((search) => matchFunc(firstItem, search))
          : [];

      return React.createElement(
        'div',
        null,
        items.map((item: any, index: number) =>
          React.createElement(
            'button',
            {
              key: index,
              type: 'button',
              'data-testid': `${name}-option-${index}`,
              'data-description': descriptionFunc ? descriptionFunc(item) : undefined,
              onClick: () => {
                onChange(item);
                onBlur();
              },
            },
            labelFunc(item),
          ),
        ),
        filterFunc
          ? React.createElement('output', { 'data-testid': `${name}-filter-results` }, filterResults.join(','))
          : null,
        matchFunc
          ? React.createElement('output', { 'data-testid': `${name}-match-results` }, matchResults.join(','))
          : null,
        matchFunc ? React.createElement('output', { 'data-testid': `${name}-value` }, value?.symbol ?? '') : null,
        matchFunc ? React.createElement(SearchText, { name, items, matchFunc, unmatchedMessage, onChange }) : null,
      );
    },
  );

  const StyledButton = ({ label, onClick, disabled, isLoading }: any) =>
    React.createElement('button', { type: 'button', onClick, disabled: disabled || isLoading }, label);

  const Stack = ({ children }: any) => React.createElement('div', null, children);

  return {
    DfxIcon: () => React.createElement('div', { 'data-testid': 'user-data-icon' }),
    Form,
    IconColor: { BLUE: 'blue' },
    IconVariant: { USER_DATA: 'user-data' },
    StyledInput,
    StyledFileUpload,
    StyledDropdown: dropdown,
    StyledSearchDropdown: dropdown,
    StyledButton,
    StyledVerticalStack: Stack,
    StyledHorizontalStack: Stack,
    StyledLoadingSpinner: () => React.createElement('div', { 'data-testid': 'loading-spinner' }),
    SpinnerSize: { LG: 'lg' },
    StyledButtonColor: { STURDY_WHITE: 'sturdy-white', GRAY_OUTLINE: 'gray-outline' },
    StyledButtonWidth: { FULL: 'full', MIN: 'min' },
  };
});

jest.mock('@sumsub/websdk-react', () => () => null);

jest.mock('src/util/client-error', () => ({
  reportClientError: (...args: unknown[]) => mockReportClientError(...args),
}));

jest.mock('../util/utils', () => ({
  ...jest.requireActual('../util/utils'),
  toBase64: (...args: unknown[]) => mockToBase64(...args),
}));

const mockAppHandling = { isInitialized: true, isWidget: false, params: {}, setParams: jest.fn() };
jest.mock('src/contexts/app-handling.context', () => ({ useAppHandlingContext: () => mockAppHandling }));

jest.mock('../contexts/wallet.context', () => ({ useWalletContext: () => ({ isInitialized: true }) }));
jest.mock('src/contexts/layout.context', () => ({
  useLayoutContext: () => ({ rootRef: { current: null } }),
}));

let mockAppParams: Record<string, string | undefined> = { lang: 'EN' };
jest.mock('src/hooks/app-params.hook', () => ({
  useAppParams: () => mockAppParams,
}));

// GET /v1/country also answers the native name and the ISO alpha-3 code.
const COUNTRY_CH = { id: 1, symbol: 'CH', symbol3: 'CHE', name: 'Switzerland', foreignName: 'Schweiz' };
const COUNTRY_DE = { id: 2, symbol: 'DE', symbol3: 'DEU', name: 'Germany', foreignName: 'Deutschland' };

const mockSettings = {
  translate: (_namespace: string, text: string) => text,
  translateError: (key: string) => `error:${key}`,
  changeLanguage: jest.fn(),
  allowedCountries: [COUNTRY_DE, COUNTRY_CH],
  allowedOrganizationCountries: [COUNTRY_DE, COUNTRY_CH],
  nationalityCountries: [COUNTRY_CH, COUNTRY_DE] as Array<typeof COUNTRY_CH> | undefined,
};

// the country lists answer asynchronously; a test can let them arrive late with lateCountries()
const mockSettingsUpdates = new Set<() => void>();
jest.mock('../contexts/settings.context', () => {
  // babel-plugin-jest-hoist runs this factory before file imports.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  return {
    useSettingsContext: () => {
      const [, update] = React.useReducer((count: number) => count + 1, 0);
      React.useEffect(() => {
        mockSettingsUpdates.add(update);
        return () => {
          mockSettingsUpdates.delete(update);
        };
      }, []);
      return mockSettings;
    },
  };
});
jest.mock('../components/kyc-status', () => ({ KycStatusTable: () => null }));
jest.mock('../hooks/guard.hook', () => ({ useUserGuard: () => undefined }));

jest.mock('../hooks/kyc-helper.hook', () => ({
  useKycHelper: () => ({
    nameToString: (name: string) => name,
    accountTypeToString: (type: string) => `Account ${type}`,
    legalEntityToString: (entity: string) => `Entity ${entity}`,
    legalEntityToDescription: (entity: string) => (entity === 'AG' ? 'Organization with shareholders' : undefined),
  }),
}));

jest.mock('../hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));

const mockNavigation = { navigate: jest.fn(), goBack: jest.fn(), clearParams: jest.fn() };
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => mockNavigation }));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, NavigateFunction, Route, Routes, useNavigate } from 'react-router-dom';
import KycScreen from '../screens/kyc.screen';

jest.setTimeout(30000);

const PROOF = new File(['proof'], 'register.pdf', { type: 'application/pdf' });
let activeStepName = 'ContactData';
// the country the API names for the connection; undefined: the field is missing from the session answer
let connectionCountry: string | undefined = 'CH';

function session(stepName: string, withStepSession = true) {
  const currentStep = {
    name: stepName,
    status: 'InProgress',
    ...(withStepSession ? { session: { url: 'step-url', type: 'Browser' } } : {}),
  };

  return {
    kycLevel: 0,
    language: { symbol: 'EN' },
    kycClients: [],
    kycSteps: [currentStep],
    currentStep,
    ...(connectionCountry ? { connectionCountry } : {}),
  };
}

let routerNavigate: NavigateFunction | undefined;

function RouterProbe() {
  routerNavigate = useNavigate();
  return null;
}

// As in the app: once the step of a link has started, its parameter leaves the address, and the screen loads the plain
// KYC info (GET /v2/kyc), which carries neither the step nor the country of the connection.
function reloadInfoAfterStepLink() {
  mockNavigation.clearParams.mockImplementation(() => routerNavigate?.('?code=kyc-code', { replace: true }));
  mockGetKycInfo.mockImplementation(() =>
    Promise.resolve({ ...session(activeStepName), currentStep: undefined, connectionCountry: undefined }),
  );
}

async function renderStep(
  stepName: string,
  { path = '/kyc', withStepSession = true }: { path?: string; withStepSession?: boolean } = {},
) {
  activeStepName = stepName;
  mockStartStep.mockResolvedValue(session(stepName, withStepSession));
  render(
    <MemoryRouter initialEntries={[`${path}?code=kyc-code&step=${stepName}`]}>
      <RouterProbe />
      <Routes>
        <Route path="/kyc" element={<KycScreen />} />
        <Route path="/contact" element={<KycScreen />} />
        <Route path="/profile" element={<KycScreen />} />
      </Routes>
    </MemoryRouter>,
  );
  await waitFor(() => expect(mockStartStep).toHaveBeenCalled(), { timeout: 10000 });
  await waitFor(() => expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument(), { timeout: 10000 });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function typeField(name: string, value: string) {
  await act(async () => {
    fireEvent.change(screen.getByTestId(name), { target: { value } });
    fireEvent.blur(screen.getByTestId(name));
  });
}

async function pick(name: string, index: number) {
  const option = await screen.findByTestId(`${name}-option-${index}`, undefined, { timeout: 10000 });
  await act(async () => {
    fireEvent.click(option);
  });
}

async function lateCountries(lists: Partial<Pick<typeof mockSettings, 'allowedCountries' | 'nationalityCountries'>>) {
  await act(async () => {
    Object.assign(mockSettings, lists);
    mockSettingsUpdates.forEach((update) => update());
  });
}

async function upload(name = 'file') {
  await act(async () => {
    fireEvent.change(screen.getByTestId(name), { target: { files: [PROOF] } });
  });
}

async function clickButton(label: string) {
  await screen.findByRole('button', { name: label }, { timeout: 10000 });
  await waitFor(() => expect(screen.getByRole('button', { name: label })).toBeEnabled(), { timeout: 10000 });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: label }));
  });
}

async function enterContactMail(mail = 'person@example.com') {
  await typeField('mail', mail);
  await clickButton('Next');
  expect(await screen.findByText(mail, undefined, { timeout: 10000 })).toBeInTheDocument();
}

async function fillPersonalData(organization = false) {
  await pick('accountType', organization ? 1 : 0);
  await screen.findByTestId('firstName', undefined, { timeout: 10000 });
  await typeField('firstName', 'D’Arcy');
  await typeField('lastName', 'O’Brien');
  await typeField('address.street', 'Main Street');
  await typeField('address.houseNumber', '3‘a');
  await typeField('address.zip', '8000');
  await typeField('address.city', 'Zürich');
  await pick('address.country', 1);
  await typeField('phone', '+41791234567');
  if (organization) {
    await typeField('organizationName', 'Example Organization');
    await typeField('organizationAddress.street', 'Business Road');
    await typeField('organizationAddress.houseNumber', '8’b');
    await typeField('organizationAddress.zip', '10115');
    await typeField('organizationAddress.city', 'Berlin');
    await pick('organizationAddress.country', 0);
  }
}

beforeEach(() => {
  jest.clearAllMocks();
  mockNavigation.clearParams.mockReset();
  mockAppParams = { lang: 'EN' };
  connectionCountry = 'CH';
  activeStepName = 'ContactData';
  mockSettings.nationalityCountries = [COUNTRY_CH, COUNTRY_DE];
  mockSettings.allowedCountries = [COUNTRY_DE, COUNTRY_CH];
  mockSettings.allowedOrganizationCountries = [COUNTRY_DE, COUNTRY_CH];
  mockContinueKyc.mockImplementation(() => Promise.resolve(session(activeStepName)));
  mockGetKycInfo.mockImplementation(() => Promise.resolve(session(activeStepName)));
  mockSetContactData.mockResolvedValue({ status: 'InProgress' });
  mockSetPersonalData.mockResolvedValue(undefined);
  mockSetLegalEntityData.mockResolvedValue(undefined);
  mockSetNationalityData.mockResolvedValue(undefined);
  mockToBase64.mockResolvedValue('data:application/pdf;base64,cHJvb2Y=');
});

describe('KycScreen contact data', () => {
  it('shows the profile introduction and lets the user revise the email confirmation', async () => {
    await renderStep('ContactData', { path: '/contact' });
    expect(screen.getByTestId('user-data-icon')).toBeInTheDocument();
    expect(screen.getByText('Please fill in personal information to continue')).toBeInTheDocument();
    await enterContactMail();
    await clickButton('Change');
    expect(screen.getByTestId('mail')).toHaveValue('person@example.com');
    expect(mockSetContactData).not.toHaveBeenCalled();
  });

  it('returns without calling the API when the step has no session', async () => {
    await renderStep('ContactData', { withStepSession: false });
    expect(screen.queryByTestId('user-data-icon')).not.toBeInTheDocument();
    await enterContactMail();
    await clickButton('Confirm');
    expect(mockSetContactData).not.toHaveBeenCalled();
  });

  it('continues KYC after a completed contact response', async () => {
    mockSetContactData.mockResolvedValue({ status: 'Completed' });
    await renderStep('ContactData');
    await enterContactMail();
    await clickButton('Confirm');
    expect(mockSetContactData).toHaveBeenCalledWith('kyc-code', 'step-url', { mail: 'person@example.com' });
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalledWith('kyc-code'), { timeout: 10000 });
  });

  it('opens the account-link explanation for a merge response', async () => {
    mockSetContactData.mockResolvedValue({ status: 'Failed', reason: 'AccountMergeRequested' });
    await renderStep('ContactData');
    await enterContactMail();
    await clickButton('Confirm');
    expect(await screen.findByText(/already have an account/, undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockContinueKyc).not.toHaveBeenCalled();
  });

  it('shows a failed response reason and lets the user return', async () => {
    mockSetContactData.mockResolvedValue({ status: 'Failed', reason: 'Email verification failed' });
    await renderStep('ContactData');
    await enterContactMail();
    await clickButton('Confirm');
    expect(await screen.findByText('Email verification failed', undefined, { timeout: 10000 })).toBeInTheDocument();
    await clickButton('Back');
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('kyc-code'), { timeout: 10000 });
  });

  it('keeps the confirmation visible for a nonfailed response that is not complete', async () => {
    await renderStep('ContactData');
    await enterContactMail();
    await clickButton('Confirm');
    expect(await screen.findByRole('button', { name: 'Confirm' }, { timeout: 10000 })).toBeEnabled();
    expect(screen.queryByText(/Something went wrong/)).not.toBeInTheDocument();
    expect(mockContinueKyc).not.toHaveBeenCalled();
  });
});

describe('KycScreen personal data', () => {
  it('submits normalized organization data and exercises both search matching outcomes', async () => {
    await renderStep('PersonalData');
    expect(screen.queryByTestId('firstName')).not.toBeInTheDocument();
    await fillPersonalData(true);
    expect(screen.getByTestId('address.country-filter-results')).toHaveTextContent('true,true,true,false');
    expect(screen.getByTestId('address.country-match-results')).toHaveTextContent('true,false,false');
    expect(screen.getByTestId('organizationAddress.country-filter-results')).toHaveTextContent('true,true,true,false');
    expect(screen.getByTestId('organizationAddress.country-match-results')).toHaveTextContent('true,false,false');
    await clickButton('Next');
    expect(mockSetPersonalData).toHaveBeenCalledWith('kyc-code', 'step-url', {
      accountType: 'Organization',
      firstName: "D'Arcy",
      lastName: "O'Brien",
      address: {
        street: 'Main Street',
        houseNumber: "3'a",
        zip: '8000',
        city: 'Zürich',
        country: COUNTRY_CH,
      },
      phone: '+41791234567',
      organizationName: 'Example Organization',
      organizationAddress: {
        street: 'Business Road',
        houseNumber: "8'b",
        zip: '10115',
        city: 'Berlin',
        country: COUNTRY_DE,
      },
    });
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalledWith('kyc-code'), { timeout: 10000 });
  });

  it('returns to the profile flow after saving personal-only data', async () => {
    await renderStep('PersonalData', { path: '/profile' });
    await fillPersonalData();
    expect(screen.queryByTestId('organizationName')).not.toBeInTheDocument();
    await clickButton('Next');
    expect(mockSetPersonalData).toHaveBeenCalledWith(
      'kyc-code',
      'step-url',
      expect.objectContaining({
        accountType: 'Personal',
        organizationName: undefined,
        organizationAddress: expect.objectContaining({
          street: undefined,
          zip: undefined,
          city: undefined,
          country: undefined,
        }),
      }),
    );
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('kyc-code'), { timeout: 10000 });
    expect(mockContinueKyc).not.toHaveBeenCalled();
  });

  it('returns without calling the API when the step has no session', async () => {
    await renderStep('PersonalData', { withStepSession: false });
    await fillPersonalData();
    await clickButton('Next');
    expect(mockSetPersonalData).not.toHaveBeenCalled();
  });

  it.each([
    [{ message: 'Personal data failed' }, 'Personal data failed'],
    [{}, 'Unknown error'],
  ])('shows the API error fallback for %j', async (apiError, expectedMessage) => {
    mockSetPersonalData.mockRejectedValue(apiError);
    await renderStep('PersonalData');
    await fillPersonalData();
    await clickButton('Next');
    expect(await screen.findByText(expectedMessage, undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockSetPersonalData).toHaveBeenCalledWith(
      'kyc-code',
      'step-url',
      expect.objectContaining({ accountType: 'Personal' }),
    );
  });

  it('preselects the country for an account type chosen after the plain KYC info replaced the session', async () => {
    reloadInfoAfterStepLink();
    await renderStep('PersonalData');
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('kyc-code'), { timeout: 10000 });

    await pick('accountType', 0);

    expect(await screen.findByTestId('address.country-value', undefined, { timeout: 10000 })).toHaveTextContent('CH');
  });

  it('lists the residence country and the organization country from separate allow-lists, sorted by name', async () => {
    mockSettings.allowedCountries = [COUNTRY_CH];
    mockSettings.allowedOrganizationCountries = [
      { id: 3, symbol: 'US', symbol3: 'USA', name: 'United States', foreignName: 'United States' },
      COUNTRY_DE,
    ];

    await renderStep('PersonalData');
    await pick('accountType', 1);
    await screen.findByTestId('address.country-option-0', undefined, { timeout: 10000 });

    expect(screen.getByTestId('address.country-option-0')).toHaveTextContent('Switzerland');
    expect(screen.queryByTestId('address.country-option-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('organizationAddress.country-option-0')).toHaveTextContent('Germany');
    expect(screen.getByTestId('organizationAddress.country-option-1')).toHaveTextContent('United States');
  });
});

// SEC-082: the mail and KYC data of a link only pre-fill these forms; nothing is sent before the customer submits.
describe('KycScreen forms pre-filled from the link', () => {
  const LINK_DATA = {
    lang: 'EN',
    mail: ' link@example.com ',
    accountType: 'Organization',
    firstName: 'Linda',
    lastName: 'Link',
    phone: '+41790000000',
    street: 'Link Street',
    houseNumber: '5',
    zip: '3000',
    city: 'Bern',
    country: 'CH',
    organizationName: 'Link AG',
    organizationStreet: 'Org Street',
    organizationHouseNumber: '6',
    organizationZip: '10115',
    organizationCity: 'Berlin',
    organizationCountry: 'Germany',
  };

  it('shows the mail of the link in the contact form and sends it only after the confirmation', async () => {
    mockAppParams = LINK_DATA;
    mockSetContactData.mockResolvedValue({ status: 'Completed' });
    await renderStep('ContactData');

    expect(screen.getByTestId('mail')).toHaveValue('link@example.com');
    expect(mockSetContactData).not.toHaveBeenCalled();

    await clickButton('Next');
    expect(await screen.findByText('link@example.com', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockSetContactData).not.toHaveBeenCalled();

    await clickButton('Confirm');
    expect(mockSetContactData).toHaveBeenCalledWith('kyc-code', 'step-url', { mail: 'link@example.com' });
  });

  it('starts the contact form empty for a blank mail in the link', async () => {
    mockAppParams = { lang: 'EN', mail: '   ' };
    await renderStep('ContactData');

    expect(screen.getByTestId('mail')).toHaveValue('');
  });

  it('shows the KYC data of the link in the personal-data form and sends them only on submit', async () => {
    mockAppParams = LINK_DATA;
    await renderStep('PersonalData');

    expect(await screen.findByTestId('firstName', undefined, { timeout: 10000 })).toHaveValue('Linda');
    expect(screen.getByTestId('lastName')).toHaveValue('Link');
    expect(screen.getByTestId('phone')).toHaveValue('+41790000000');
    expect(screen.getByTestId('address.street')).toHaveValue('Link Street');
    expect(screen.getByTestId('address.houseNumber')).toHaveValue('5');
    expect(screen.getByTestId('address.zip')).toHaveValue('3000');
    expect(screen.getByTestId('address.city')).toHaveValue('Bern');
    expect(screen.getByTestId('organizationName')).toHaveValue('Link AG');
    expect(screen.getByTestId('organizationAddress.street')).toHaveValue('Org Street');
    expect(screen.getByTestId('organizationAddress.city')).toHaveValue('Berlin');
    expect(mockSetPersonalData).not.toHaveBeenCalled();

    await clickButton('Next');

    expect(mockSetPersonalData).toHaveBeenCalledWith('kyc-code', 'step-url', {
      accountType: 'Organization',
      firstName: 'Linda',
      lastName: 'Link',
      phone: '+41790000000',
      address: { street: 'Link Street', houseNumber: '5', zip: '3000', city: 'Bern', country: COUNTRY_CH },
      organizationName: 'Link AG',
      organizationAddress: {
        street: 'Org Street',
        houseNumber: '6',
        zip: '10115',
        city: 'Berlin',
        country: COUNTRY_DE,
      },
    });
  });

  it('drops the addresses of the link when the customer chooses another account type', async () => {
    mockAppParams = LINK_DATA;
    await renderStep('PersonalData');
    await screen.findByTestId('firstName', undefined, { timeout: 10000 });

    await pick('accountType', 0);

    await waitFor(() => expect(screen.getByTestId('address.street')).toHaveValue(''), { timeout: 10000 });
    expect(screen.getByTestId('firstName')).toHaveValue('Linda');
    expect(screen.queryByTestId('organizationName')).not.toBeInTheDocument();

    await typeField('address.street', 'Own Street');
    await typeField('address.zip', '8000');
    await typeField('address.city', 'Zürich');
    await clickButton('Next');

    // the organization of the link was shown before the switch, but a Personal submit carries none of it
    expect(mockSetPersonalData).toHaveBeenCalledWith('kyc-code', 'step-url', {
      accountType: 'Personal',
      firstName: 'Linda',
      lastName: 'Link',
      phone: '+41790000000',
      address: { street: 'Own Street', houseNumber: undefined, zip: '8000', city: 'Zürich', country: COUNTRY_CH },
      organizationName: undefined,
      organizationAddress: {
        street: undefined,
        houseNumber: undefined,
        zip: undefined,
        city: undefined,
        country: undefined,
      },
    });
    expect(JSON.stringify(mockSetPersonalData.mock.calls[0][2])).not.toMatch(/Link AG|Org Street/);
  });

  it('sends no organization value of a Personal link that names an organization', async () => {
    mockAppParams = { ...LINK_DATA, accountType: 'Personal' };
    await renderStep('PersonalData');

    expect(await screen.findByTestId('firstName', undefined, { timeout: 10000 })).toHaveValue('Linda');
    expect(screen.getByTestId('address.street')).toHaveValue('Link Street');
    expect(screen.queryByTestId('organizationName')).not.toBeInTheDocument();

    await clickButton('Next');

    expect(mockSetPersonalData).toHaveBeenCalledWith('kyc-code', 'step-url', {
      accountType: 'Personal',
      firstName: 'Linda',
      lastName: 'Link',
      phone: '+41790000000',
      address: { street: 'Link Street', houseNumber: '5', zip: '3000', city: 'Bern', country: COUNTRY_CH },
      organizationName: undefined,
      organizationAddress: {
        street: undefined,
        houseNumber: undefined,
        zip: undefined,
        city: undefined,
        country: undefined,
      },
    });
    expect(JSON.stringify(mockSetPersonalData.mock.calls[0][2])).not.toMatch(/Link AG|Org Street|10115/);
  });

  it('shows the organization of the link once the customer switches to that account type', async () => {
    mockAppParams = { ...LINK_DATA, accountType: undefined };
    await renderStep('PersonalData');

    await pick('accountType', 0);
    expect(await screen.findByTestId('address.street', undefined, { timeout: 10000 })).toHaveValue('Link Street');
    expect(screen.queryByTestId('organizationName')).not.toBeInTheDocument();

    await pick('accountType', 1);

    expect(await screen.findByTestId('organizationName', undefined, { timeout: 10000 })).toHaveValue('Link AG');
    expect(screen.getByTestId('organizationAddress.street')).toHaveValue('Org Street');
  });

  it('keeps the address the customer entered when the country list arrives late', async () => {
    mockSettings.allowedCountries = [COUNTRY_DE];
    mockAppParams = LINK_DATA;
    await renderStep('PersonalData');
    expect(await screen.findByTestId('address.street', undefined, { timeout: 10000 })).toHaveValue('Link Street');

    await typeField('address.street', 'Own Street');
    await typeField('address.city', 'Basel');
    await pick('address.country', 0);
    await typeField('organizationAddress.street', 'Own Org Street');

    await lateCountries({ allowedCountries: [COUNTRY_DE, COUNTRY_CH] });

    expect(screen.getByTestId('address.street')).toHaveValue('Own Street');
    expect(screen.getByTestId('address.city')).toHaveValue('Basel');
    expect(screen.getByTestId('organizationAddress.street')).toHaveValue('Own Org Street');

    await clickButton('Next');

    expect(mockSetPersonalData).toHaveBeenCalledWith(
      'kyc-code',
      'step-url',
      expect.objectContaining({
        address: { street: 'Own Street', houseNumber: '5', zip: '3000', city: 'Basel', country: COUNTRY_DE },
        organizationAddress: {
          street: 'Own Org Street',
          houseNumber: '6',
          zip: '10115',
          city: 'Berlin',
          country: COUNTRY_DE,
        },
      }),
    );
  });

  it('fills only an empty country when the country list arrives late', async () => {
    mockSettings.allowedCountries = [COUNTRY_DE];
    mockAppParams = { ...LINK_DATA, accountType: 'Personal', country: undefined };
    await renderStep('PersonalData');
    expect(await screen.findByTestId('address.street', undefined, { timeout: 10000 })).toHaveValue('Link Street');
    expect(screen.getByTestId('address.country-value')).toBeEmptyDOMElement();

    await lateCountries({ allowedCountries: [COUNTRY_DE, COUNTRY_CH] });

    expect(screen.getByTestId('address.street')).toHaveValue('Link Street');
    await clickButton('Next');
    expect(mockSetPersonalData).toHaveBeenCalledWith(
      'kyc-code',
      'step-url',
      expect.objectContaining({
        address: { street: 'Link Street', houseNumber: '5', zip: '3000', city: 'Bern', country: COUNTRY_CH },
      }),
    );
  });

  it('keeps a country text that names none when the country list arrives late', async () => {
    mockSettings.allowedCountries = [COUNTRY_DE];
    mockAppParams = { ...LINK_DATA, accountType: 'Personal', country: undefined };
    await renderStep('PersonalData');
    expect(await screen.findByTestId('address.street', undefined, { timeout: 10000 })).toHaveValue('Link Street');

    await act(async () => {
      fireEvent.change(screen.getByTestId('address.country-search'), { target: { value: 'Schwei' } });
    });
    await lateCountries({ allowedCountries: [COUNTRY_DE, COUNTRY_CH] });

    expect(screen.getByTestId('address.country-value')).toBeEmptyDOMElement();
    expect(screen.getByTestId('address.country-unmatched')).toHaveTextContent('Please select a country from the list');
    await clickButton('Next');
    expect(await screen.findByText('error:required', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockSetPersonalData).not.toHaveBeenCalled();
  });
});

describe('KycScreen country autofill', () => {
  // A browser fills the country with the name in its own language: the value is set without focus and only a change
  // event follows.
  async function autofill(name: string, text: string) {
    await act(async () => {
      fireEvent.change(screen.getByTestId(`${name}-search`), { target: { value: text } });
    });
  }

  async function fillPersonalAddressWithoutCountry() {
    connectionCountry = undefined;
    await renderStep('PersonalData');
    await pick('accountType', 0);
    await screen.findByTestId('firstName', undefined, { timeout: 10000 });
    await typeField('firstName', 'Anna');
    await typeField('lastName', 'Muster');
    await typeField('address.street', 'Main Street');
    await typeField('address.houseNumber', '3');
    await typeField('address.zip', '8000');
    await typeField('address.city', 'Zurich');
    await typeField('phone', '+41791234567');
  }

  it.each(['Schweiz', 'Suisse', 'Svizzera', 'CHE'])(
    'selects Switzerland for the autofilled address country %p and submits it',
    async (text) => {
      await fillPersonalAddressWithoutCountry();
      expect(screen.getByTestId('address.country-value')).toBeEmptyDOMElement();

      await autofill('address.country', text);
      expect(screen.getByTestId('address.country-value')).toHaveTextContent('CH');
      await clickButton('Next');

      expect(mockSetPersonalData).toHaveBeenCalledWith(
        'kyc-code',
        'step-url',
        expect.objectContaining({ address: expect.objectContaining({ city: 'Zurich', country: COUNTRY_CH }) }),
      );
    },
  );

  it('names the empty country when Next is clicked after an unknown text', async () => {
    await fillPersonalAddressWithoutCountry();

    await autofill('address.country', 'Schwei');
    expect(screen.getByTestId('address.country-value')).toBeEmptyDOMElement();
    expect(screen.getByTestId('address.country-unmatched')).toHaveTextContent('Please select a country from the list');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await clickButton('Next');

    expect(await screen.findByText('error:required', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Please complete the marked fields.');
    expect(mockSetPersonalData).not.toHaveBeenCalled();
  });

  it('names the missing nationality when Next is clicked', async () => {
    await renderStep('NationalityData');
    await autofill('nationality', 'Atlantis');

    await clickButton('Next');

    expect(await screen.findByText('error:required', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Please complete the marked fields.');
    expect(mockSetNationalityData).not.toHaveBeenCalled();
  });

  it('selects the nationality a browser fills in French', async () => {
    await renderStep('NationalityData');
    await autofill('nationality', 'Allemagne');
    await clickButton('Next');
    expect(mockSetNationalityData).toHaveBeenCalledWith('kyc-code', 'step-url', { nationality: COUNTRY_DE });
  });
});

describe('KycScreen legal entity data', () => {
  it('renders labels and both present and absent entity descriptions', async () => {
    await renderStep('LegalEntity');
    expect(screen.getByTestId('legalEntity-option-0')).toHaveTextContent('Entity AG');
    expect(screen.getByTestId('legalEntity-option-0')).toHaveAttribute(
      'data-description',
      'Organization with shareholders',
    );
    expect(screen.getByTestId('legalEntity-option-1')).toHaveTextContent('Entity Other');
    expect(screen.getByTestId('legalEntity-option-1')).toHaveAttribute('data-description', '');
  });

  it('reports a missing file without attempting conversion', async () => {
    await renderStep('LegalEntity');
    await pick('legalEntity', 0);
    await clickButton('Next');
    expect(await screen.findByText('No file selected', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockToBase64).not.toHaveBeenCalled();
    expect(mockSetLegalEntityData).not.toHaveBeenCalled();
  });

  it('reports an empty file conversion result', async () => {
    mockToBase64.mockResolvedValue(undefined);
    await renderStep('LegalEntity');
    await pick('legalEntity', 0);
    await upload();
    await clickButton('Next');
    expect(await screen.findByText('No file selected', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockToBase64).toHaveBeenCalledWith(PROOF);
    expect(mockSetLegalEntityData).not.toHaveBeenCalled();
  });

  it('returns without converting the file when the step has no session', async () => {
    await renderStep('LegalEntity', { withStepSession: false });
    await pick('legalEntity', 0);
    await upload();
    await clickButton('Next');
    expect(mockToBase64).not.toHaveBeenCalled();
    expect(mockSetLegalEntityData).not.toHaveBeenCalled();
  });

  it('uploads the selected entity evidence and continues KYC', async () => {
    await renderStep('LegalEntity');
    await pick('legalEntity', 0);
    await upload();
    await clickButton('Next');
    expect(mockSetLegalEntityData).toHaveBeenCalledWith('kyc-code', 'step-url', {
      legalEntity: 'AG',
      file: 'data:application/pdf;base64,cHJvb2Y=',
      fileName: 'register.pdf',
    });
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalledWith('kyc-code'), { timeout: 10000 });
  });

  it.each([
    [{ message: 'Legal entity failed' }, 'Legal entity failed'],
    [{}, 'Unknown error'],
  ])('shows the upload API error fallback for %j', async (apiError, expectedMessage) => {
    mockSetLegalEntityData.mockRejectedValue(apiError);
    await renderStep('LegalEntity');
    await pick('legalEntity', 1);
    await upload();
    await clickButton('Next');
    expect(await screen.findByText(expectedMessage, undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockSetLegalEntityData).toHaveBeenCalledWith(
      'kyc-code',
      'step-url',
      expect.objectContaining({ legalEntity: 'Other', fileName: 'register.pdf' }),
    );
  });
});

describe('KycScreen nationality data', () => {
  it('preselects the country of the connection and submits it', async () => {
    await renderStep('NationalityData');
    expect(screen.getByTestId('nationality-value')).toHaveTextContent('CH');
    expect(mockSetNationalityData).not.toHaveBeenCalled();

    await clickButton('Next');
    expect(mockSetNationalityData).toHaveBeenCalledWith('kyc-code', 'step-url', { nationality: COUNTRY_CH });
  });

  it.each([
    ['names no country', undefined],
    ['names a country that is not offered', 'US'],
  ])('starts empty when the API %s', async (_, country) => {
    connectionCountry = country;
    await renderStep('NationalityData');
    expect(screen.getByTestId('nationality-value')).toBeEmptyDOMElement();
  });

  it('preselects the country when the country list arrives late', async () => {
    mockSettings.nationalityCountries = undefined;
    await renderStep('NationalityData');
    expect(screen.getByTestId('nationality-value')).toBeEmptyDOMElement();

    await lateCountries({ nationalityCountries: [COUNTRY_CH, COUNTRY_DE] });
    expect(screen.getByTestId('nationality-value')).toHaveTextContent('CH');
  });

  it('preselects the country of a late list after the plain KYC info replaced the session', async () => {
    reloadInfoAfterStepLink();
    mockSettings.nationalityCountries = undefined;
    await renderStep('NationalityData');
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('kyc-code'), { timeout: 10000 });

    await lateCountries({ nationalityCountries: [COUNTRY_CH, COUNTRY_DE] });
    expect(screen.getByTestId('nationality-value')).toHaveTextContent('CH');
  });

  it('keeps a nationality the customer cleared when the country list changes', async () => {
    await renderStep('NationalityData');
    expect(screen.getByTestId('nationality-value')).toHaveTextContent('CH');
    for (const text of ['Switz', '']) {
      await act(async () => {
        fireEvent.change(screen.getByTestId('nationality-search'), { target: { value: text } });
      });
    }
    expect(screen.getByTestId('nationality-value')).toBeEmptyDOMElement();

    await lateCountries({ nationalityCountries: [COUNTRY_DE, COUNTRY_CH] });
    expect(screen.getByTestId('nationality-value')).toBeEmptyDOMElement();
  });

  it('keeps the nationality the customer chose when the country list arrives late', async () => {
    mockSettings.nationalityCountries = [COUNTRY_DE];
    await renderStep('NationalityData');
    await pick('nationality', 0);

    await lateCountries({ nationalityCountries: [COUNTRY_CH, COUNTRY_DE] });
    expect(screen.getByTestId('nationality-value')).toHaveTextContent('DE');
  });

  it('uses an empty list when nationality countries are unavailable', async () => {
    mockSettings.nationalityCountries = undefined;
    await renderStep('NationalityData');
    expect(screen.queryByTestId('nationality-option-0')).not.toBeInTheDocument();
    await clickButton('Next');
    expect(await screen.findByText('error:required', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockSetNationalityData).not.toHaveBeenCalled();
  });

  it('submits the nationality and exercises every search and match result', async () => {
    await renderStep('NationalityData');
    expect(screen.getByTestId('nationality-filter-results')).toHaveTextContent('true,true,true,false');
    expect(screen.getByTestId('nationality-match-results')).toHaveTextContent('true,false,false');
    // sorted by name: Germany, Switzerland
    await pick('nationality', 1);
    await clickButton('Next');
    expect(mockSetNationalityData).toHaveBeenCalledWith('kyc-code', 'step-url', { nationality: COUNTRY_CH });
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalledWith('kyc-code'), { timeout: 10000 });
  });

  it('returns without calling the API when the step has no session', async () => {
    await renderStep('NationalityData', { withStepSession: false });
    await pick('nationality', 1);
    await clickButton('Next');
    expect(mockSetNationalityData).not.toHaveBeenCalled();
  });

  it.each([
    [{ message: 'Nationality failed' }, 'Nationality failed'],
    [{}, 'Unknown error'],
  ])('shows the nationality API error fallback for %j', async (apiError, expectedMessage) => {
    mockSetNationalityData.mockRejectedValue(apiError);
    await renderStep('NationalityData');
    await pick('nationality', 0);
    await clickButton('Next');
    expect(await screen.findByText(expectedMessage, undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockSetNationalityData).toHaveBeenCalledWith('kyc-code', 'step-url', { nationality: COUNTRY_DE });
  });
});
