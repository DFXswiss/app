import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { JSX } from 'react';
import { Location, MemoryRouter, MemoryRouterProps, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import KycScreen from '../screens/kyc.screen';
import { AccountErrorCode } from '../util/account-error-code';

type Entry = NonNullable<MemoryRouterProps['initialEntries']>[number];

jest.setTimeout(30000);

const mockGetKycInfo = jest.fn();
const mockContinueKyc = jest.fn();
const mockStartStep = jest.fn();
const mockAddTransferClient = jest.fn();
const mockCancelStep = jest.fn();
const mockReloadUser = jest.fn();
const mockRefreshUser = jest.fn();
const mockLogout = jest.fn();
const mockIsStepDone = jest.fn();
const mockDelay = jest.fn();
const mockGuard = jest.fn();
const mockLayout = jest.fn();
const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
const mockClearParams = jest.fn();

const mockKyc = {
  getKycInfo: mockGetKycInfo,
  continueKyc: mockContinueKyc,
  startStep: mockStartStep,
  addTransferClient: mockAddTransferClient,
  cancelStep: mockCancelStep,
  getFinancialData: jest.fn(),
  setFinancialData: jest.fn(),
  setContactData: jest.fn(),
  setPersonalData: jest.fn(),
  setLegalEntityData: jest.fn(),
  setNationalityData: jest.fn(),
  setRecommendationData: jest.fn(),
  setFileData: jest.fn(),
  setSignatoryPowerData: jest.fn(),
  setBeneficialData: jest.fn(),
  setOperationalData: jest.fn(),
  setManualIdentData: jest.fn(),
  setPhoneChangeData: jest.fn(),
  setAddressChangeData: jest.fn(),
  setNameChangeData: jest.fn(),
  setPaymentData: jest.fn(),
  setRecallData: jest.fn(),
};

const mockSession: { logout: jest.Mock; isLoggedIn: boolean } = { logout: mockLogout, isLoggedIn: false };
const mockUser: {
  user?: { accountId?: number; kyc: { hash: string }; activeAddress?: { address: string } };
  isUserLoading: boolean;
  reloadUser: jest.Mock;
} = {
  user: undefined,
  isUserLoading: false,
  reloadUser: mockReloadUser,
};
const mockAuth: { session?: { account: number } } = {};
const mockWallet = { isInitialized: true };
const mockApp: {
  isInitialized: boolean;
  isWidget: boolean;
  params: { autoStart?: string; address?: string };
  setParams: jest.Mock;
  redirectPath?: string;
  setRedirectPath: jest.Mock;
} = { isInitialized: true, isWidget: false, params: {}, setParams: jest.fn(), setRedirectPath: jest.fn() };
const mockParams: { lang?: string } = { lang: 'EN' };
const mockDevice = { isMobile: false };
const mockNav = { navigate: mockNavigate, goBack: mockGoBack, clearParams: mockClearParams };
const COUNTRY = { id: 1, symbol: 'CH', name: 'Switzerland' };
// requestLimitIncrease of the session account's user, as useKycHelper reads it from the API
const mockKycHelper = { canRequestLimitIncrease: false };
const mockSettings = {
  translate: (_namespace: string, text: string, values?: Record<string, string>) =>
    values ? Object.entries(values).reduce((result, [key, value]) => result.replace(`{{${key}}}`, value), text) : text,
  translateError: (key: string) => key,
  changeLanguage: jest.fn(),
  language: { symbol: 'EN' },
  allowedCountries: [COUNTRY],
  allowedOrganizationCountries: [COUNTRY],
  nationalityCountries: [COUNTRY],
};

jest.mock('@dfx.swiss/react', () => ({
  AccountType: { PERSONAL: 'Personal', ORGANIZATION: 'Organization' },
  DocumentType: { ID: 'Id' },
  GenderType: { FEMALE: 'Female' },
  GoodsCategory: { OTHER: 'Other' },
  GoodsType: { SERVICE: 'Service' },
  KycLevel: { Link: 10, Sell: 30, Completed: 50 },
  KycStepName: {
    CONTACT_DATA: 'ContactData',
    PERSONAL_DATA: 'PersonalData',
    LEGAL_ENTITY: 'LegalEntity',
    COMMERCIAL_REGISTER: 'CommercialRegister',
    SOLE_PROPRIETORSHIP_CONFIRMATION: 'SoleProprietorshipConfirmation',
    OWNER_DIRECTORY: 'OwnerDirectory',
    NATIONALITY_DATA: 'NationalityData',
    RECOMMENDATION: 'Recommendation',
    SIGNATORY_POWER: 'SignatoryPower',
    AUTHORITY: 'Authority',
    BENEFICIAL_OWNER: 'BeneficialOwner',
    OPERATIONAL_ACTIVITY: 'OperationalActivity',
    IDENT: 'Ident',
    FINANCIAL_DATA: 'FinancialData',
    ADDITIONAL_DOCUMENTS: 'AdditionalDocuments',
    RESIDENCE_PERMIT: 'ResidencePermit',
    STATUTES: 'Statutes',
    DFX_APPROVAL: 'DfxApproval',
    PAYMENT_AGREEMENT: 'PaymentAgreement',
    RECALL_AGREEMENT: 'RecallAgreement',
    PHONE_CHANGE: 'PhoneChange',
    ADDRESS_CHANGE: 'AddressChange',
    NAME_CHANGE: 'NameChange',
  },
  KycStepStatus: {
    NOT_STARTED: 'NotStarted',
    IN_PROGRESS: 'InProgress',
    IN_REVIEW: 'InReview',
    FAILED: 'Failed',
    COMPLETED: 'Completed',
    ON_HOLD: 'OnHold',
  },
  KycStepType: {
    VIDEO: 'Video',
    AUTO: 'Auto',
    SUMSUB_VIDEO: 'SumsubVideo',
    SUMSUB_AUTO: 'SumsubAuto',
    MANUAL: 'Manual',
  },
  KycStepCancelable: ['PhoneChange'],
  KycStepReason: { ACCOUNT_MERGE_REQUESTED: 'AccountMergeRequested' },
  LegalEntity: { AG: 'AG' },
  MerchantCategory: { OTHER: 'Other' },
  QuestionType: { CONFIRMATION: 'Confirmation', SINGLE_CHOICE: 'Single', MULTIPLE_CHOICE: 'Multiple' },
  SignatoryPower: { SOLE: 'Sole' },
  StoreType: { ONLINE: 'Online' },
  SupportIssueType: { NOTIFICATION_OF_CHANGES: 'NotificationOfChanges' },
  UrlType: { BROWSER: 'Browser', TOKEN: 'Token' },
  Utils: { createRules: (rules: Record<string, unknown>) => rules },
  Validations: { Required: {}, Phone: {}, Mail: {}, Custom: (validator: unknown) => ({ validate: validator }) },
  isStepDone: (...args: unknown[]) => mockIsStepDone(...args),
  useKyc: () => mockKyc,
  useSessionContext: () => mockSession,
  useAuthContext: () => mockAuth,
  useUserContext: () => mockUser,
}));

jest.mock('@dfx.swiss/react-components', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  const Stack = ({ children }: any) => React.createElement('div', null, children);
  const Field = ({ name }: any) => React.createElement('div', { 'data-testid': `field-${name}` });
  return {
    DfxIcon: () => React.createElement('span'),
    Form: ({ children, onSubmit }: any) => React.createElement('form', { onSubmit }, children),
    IconColor: { BLUE: 'blue' },
    IconSize: { XL: 'xl' },
    IconVariant: { USER_DATA: 'user', CHEV_LEFT: 'left' },
    SpinnerSize: { LG: 'lg' },
    StyledButton: ({ label, onClick, disabled }: any) =>
      React.createElement('button', { type: 'button', onClick, disabled: Boolean(disabled) }, label),
    StyledButtonColor: { STURDY_WHITE: 'white', GRAY_OUTLINE: 'gray' },
    StyledButtonWidth: { FULL: 'full', MIN: 'min' },
    StyledCheckboxRow: ({ children, onChange }: any) =>
      React.createElement('button', { type: 'button', onClick: () => onChange(true) }, children),
    StyledCollapsible: ({ children, titleContent }: any) => React.createElement('div', null, titleContent, children),
    StyledDropdown: Field,
    StyledDropdownMultiChoice: Field,
    StyledFileUpload: Field,
    StyledHorizontalStack: Stack,
    StyledIconButton: ({ onClick }: any) => React.createElement('button', { type: 'button', onClick }),
    StyledInput: Field,
    StyledLink: ({ label, onClick, url }: any) => React.createElement('a', { href: url, onClick }, label),
    StyledLoadingSpinner: () => React.createElement('div', { 'data-testid': 'loading-spinner' }),
    StyledSearchDropdown: Field,
    StyledVerticalStack: Stack,
  };
});

jest.mock('@sumsub/websdk-react', () => () => <div data-testid="sumsub-sdk" />);
jest.mock('react-device-detect', () => ({
  get isMobile() {
    return mockDevice.isMobile;
  },
}));
jest.mock('react-hook-form', () => ({
  useForm: () => ({
    control: {},
    handleSubmit: (submit: (data: any) => void) => () => submit({}),
    getValues: () => ({}),
    reset: jest.fn(),
    resetField: jest.fn(),
    setValue: jest.fn(),
    formState: { isValid: false, isDirty: false, errors: {} },
  }),
  useWatch: () => undefined,
}));
jest.mock('react-i18next', () => ({ Trans: ({ children }: any) => children }));
jest.mock('react-icons/fa', () => ({ FaHandshake: () => <span /> }));
jest.mock('src/contexts/app-handling.context', () => ({ useAppHandlingContext: () => mockApp }));
jest.mock('src/contexts/layout.context', () => ({ useLayoutContext: () => ({ rootRef: { current: null } }) }));
jest.mock('../contexts/wallet.context', () => ({ useWalletContext: () => mockWallet }));
// when the provider loads the user again is its own rule: session-user-refresh.test.tsx
// confirmedReason names the KYC answer for which a fresh user has answered
const mockSessionUser: { confirmedReason?: string } = {};
jest.mock('src/contexts/session-user.context', () => ({
  useSessionUser: () => ({ refreshUser: mockRefreshUser, confirmedReason: mockSessionUser.confirmedReason }),
}));
jest.mock('src/hooks/app-params.hook', () => ({ useAppParams: () => mockParams }));
jest.mock('../components/error-hint', () => ({
  ErrorHint: ({ message, onBack }: any) => (
    <div>
      <span data-testid="error-hint">{message}</span>
      {onBack && <button onClick={onBack}>Error back</button>}
    </div>
  ),
}));
jest.mock('../components/kyc-status', () => ({
  KycStatusTable: ({ onLimitIncrease }: any) => (
    <div data-testid="kyc-status" data-has-limit-increase={Boolean(onLimitIncrease)}>
      {onLimitIncrease && <button onClick={onLimitIncrease}>Increase limit</button>}
    </div>
  ),
}));
jest.mock('../contexts/settings.context', () => ({ useSettingsContext: () => mockSettings }));
jest.mock('../hooks/guard.hook', () => ({ useUserGuard: (...args: unknown[]) => mockGuard(...args) }));
jest.mock('../hooks/kyc-helper.hook', () => ({
  useKycHelper: () => ({
    nameToString: (value: string) => `step:${value}`,
    accountTypeToString: (value: string) => value,
    legalEntityToString: (value: string) => value,
    legalEntityToDescription: () => undefined,
    signatoryPowerToString: (value: string) => value,
    genderTypeToString: (value: string) => value,
    documentTypeToString: (value: string) => value,
    goodsCategoryToString: (value: string) => value,
    storeTypeToString: (value: string) => value,
    merchantCategoryToString: (value: string) => value,
    canRequestLimitIncrease: mockKycHelper.canRequestLimitIncrease,
  }),
}));
jest.mock('../hooks/layout-config.hook', () => ({ useLayoutOptions: (value: unknown) => mockLayout(value) }));
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => mockNav }));
jest.mock('../util/single-flight', () => ({
  createKeyedSerial: () => (_key: string, task: () => Promise<unknown>) => task(),
}));
jest.mock('../util/utils', () => ({
  delay: (...args: unknown[]) => mockDelay(...args),
  toBase64: jest.fn().mockResolvedValue('base64'),
  url: ({ path }: { path: string }) => path,
}));
jest.mock('../util/validation-rules', () => ({
  AddressZipValidation: {},
  RequiredSwissPaymentTextValidation: {},
  SwissPaymentTextValidation: {},
  normalizeAddressApostrophes: (value: unknown) => value,
  normalizeApostrophes: (value: unknown) => value,
}));
jest.mock('../screens/kyc-redirect.screen', () => ({ IframeMessageType: 'kyc-message' }));

function step(name: string, overrides: Record<string, any> = {}) {
  return {
    name,
    status: 'InProgress',
    type: 'Auto',
    session: { url: 'step-url', type: 'Browser' },
    ...overrides,
  };
}

function info(overrides: Record<string, any> = {}) {
  return {
    kycLevel: 0,
    language: { symbol: 'EN' },
    kycClients: [],
    kycSteps: [],
    tradingLimit: 1000,
    ...overrides,
  };
}

function session(currentStep?: Record<string, any>, overrides: Record<string, any> = {}) {
  return { ...info(), currentStep, ...overrides };
}

let routerNavigate: ReturnType<typeof useNavigate> | undefined;
let routerLocation: Location | undefined;

function RouterProbe(): null {
  routerNavigate = useNavigate();
  routerLocation = useLocation();
  return null;
}

function tree(path: Entry) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              <RouterProbe />
              <KycScreen />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  );
}

// Lets clearParams and navigate move the real router, like the app's navigation hook does (replace, no state).
function routeNavigation() {
  mockClearParams.mockImplementation((keys: string[]) => {
    const location = routerLocation as Location;
    const params = new URLSearchParams(location.search);
    keys.forEach((key) => params.delete(key));
    (routerNavigate as ReturnType<typeof useNavigate>)(
      { pathname: location.pathname, search: `?${params}` },
      { replace: true },
    );
  });
  mockNavigate.mockImplementation((to: { search: string }) => {
    const location = routerLocation as Location;
    (routerNavigate as ReturnType<typeof useNavigate>)({ pathname: location.pathname, search: to.search });
  });
}

const CODE_PROMPT =
  'This link belongs to a different account than the one you are signed in with. If you open the link, the data you enter is saved to that account.';

function stepPrompt(label: string): string {
  return `Do you want to start the step "${label}"?`;
}

function renderPath(path: Entry) {
  return render(tree(path));
}

function DropAddress(): JSX.Element {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate({ pathname: '/kyc', search: 'code=CODE' })}>
      drop address
    </button>
  );
}

async function settle() {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

async function overview(data: Record<string, any>, path = '/kyc?code=CODE') {
  mockGetKycInfo.mockResolvedValueOnce(data);
  const rendered = renderPath(path);
  await screen.findByTestId('kyc-status', undefined, { timeout: 10000 });
  await settle();
  return rendered;
}

async function renderStep(name: string, currentStep = step(name), suffix = '') {
  mockStartStep.mockResolvedValueOnce(session(currentStep));
  const rendered = renderPath(`/kyc?code=CODE&step=${name}${suffix}`);
  await waitFor(() => expect(mockClearParams).toHaveBeenCalledWith(['step']), { timeout: 10000 });
  await settle();
  return rendered;
}

function layout(): any {
  const calls = mockLayout.mock.calls;
  return calls[calls.length - 1][0];
}

function deferred() {
  let resolve: (value: Record<string, any>) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<Record<string, any>>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

let openSpy: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  mockKycHelper.canRequestLimitIncrease = false;
  mockSessionUser.confirmedReason = undefined;
  sessionStorage.removeItem('dfx.kyc.redirect');
  sessionStorage.removeItem('dfx.kyc.address');
  mockUser.user = undefined;
  mockSession.isLoggedIn = false;
  mockUser.isUserLoading = false;
  mockAuth.session = undefined;
  mockWallet.isInitialized = true;
  routerNavigate = undefined;
  routerLocation = undefined;
  mockApp.isInitialized = true;
  mockApp.isWidget = false;
  mockApp.params = {};
  mockApp.redirectPath = undefined;
  mockParams.lang = 'EN';
  mockDevice.isMobile = false;
  mockSettings.language = { symbol: 'EN' };
  // as isStepDone of @dfx.swiss/core: a step completed, in review or on hold is done
  mockIsStepDone.mockImplementation((value: any) => ['Completed', 'InReview', 'OnHold'].includes(value?.status));
  mockDelay.mockResolvedValue(undefined);
  mockReloadUser.mockResolvedValue(undefined);
  mockGetKycInfo.mockResolvedValue(info());
  mockContinueKyc.mockResolvedValue(session());
  mockStartStep.mockImplementation((_code: string, name: string, type: string) =>
    Promise.resolve(session(step(name, { type }))),
  );
  mockAddTransferClient.mockResolvedValue(undefined);
  mockCancelStep.mockResolvedValue(undefined);
  mockKyc.getFinancialData.mockResolvedValue({ questions: [], responses: [] });
  mockKyc.setFinancialData.mockResolvedValue({ status: 'InProgress' });
  Object.values(mockKyc).forEach((method) => {
    if (!method.getMockImplementation()) method.mockResolvedValue(undefined);
  });
  openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);
});

afterEach(() => {
  openSpy.mockRestore();
  jest.useRealTimers();
});

describe('KycScreen overview and parameter loading', () => {
  it('asks a signed-in user before using a code of another account', async () => {
    mockSession.isLoggedIn = true;
    mockUser.user = { kyc: { hash: 'USER' } };
    renderPath('/kyc?code=CODE');
    expect(await screen.findByText(CODE_PROMPT, undefined, { timeout: 10000 })).toBeInTheDocument();
    await settle();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
    expect(mockContinueKyc).not.toHaveBeenCalled();
    expect(mockStartStep).not.toHaveBeenCalled();
    expect(mockGuard).toHaveBeenCalledWith('/login', false);
    expect(screen.getByRole('button', { name: 'Continue with my account' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open link' })).toBeInTheDocument();
    expect(layout()).toMatchObject({ title: 'DFX KYC', backButton: true, noPadding: false });
  });

  it('uses the URL code when signed out, renders Start, and exposes the normal layout', async () => {
    mockUser.user = { kyc: { hash: 'USER' } };
    await overview(info({ kycSteps: [step('ContactData', { status: 'NotStarted' })] }));
    expect(mockGetKycInfo).toHaveBeenCalledWith('CODE');
    expect(mockGetKycInfo).not.toHaveBeenCalledWith('USER');
    expect(screen.queryByText(CODE_PROMPT)).not.toBeInTheDocument();
    expect(mockGuard).toHaveBeenCalledWith('/login', false);
    expect(await screen.findByRole('button', { name: 'Start' }, { timeout: 10000 })).toBeInTheDocument();
    expect(layout()).toMatchObject({ title: 'DFX KYC', backButton: true, noPadding: false });
  });

  it('uses the user code and adopts the KYC language when no language is fixed', async () => {
    mockUser.user = { kyc: { hash: 'USER' } };
    mockParams.lang = undefined;
    await overview(info({ language: { symbol: 'DE' } }), '/kyc');
    expect(mockGetKycInfo).toHaveBeenCalledWith('USER');
    expect(mockSettings.changeLanguage).toHaveBeenCalledWith({ symbol: 'DE' });
  });

  it('guards and remains loading without a code', async () => {
    renderPath('/kyc');
    await waitFor(() => expect(mockGuard).toHaveBeenCalledWith('/login', true), { timeout: 10000 });
    expect(mockGetKycInfo).not.toHaveBeenCalled();
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
  });

  it.each([
    ['Ident/VIDEO:3', 'SumsubVideo', 3],
    ['Ident/auto:0', 'SumsubAuto', 0],
    ['Ident/Manual', 'Manual', undefined],
    ['Ident', undefined, undefined],
  ])('maps explicit step parameter %s', async (parameter, type, sequence) => {
    await renderStep('Ident', step('Ident', { type }), parameter.slice('Ident'.length));
    expect(mockStartStep).toHaveBeenCalledWith('CODE', 'Ident', type, sequence);
    expect(mockClearParams).toHaveBeenCalledWith(['step']);
  });

  it.each([
    ['step', { message: 'step failed' }, 'step failed'],
    ['step', {}, 'Unknown error'],
    ['info', { message: 'info failed' }, 'info failed'],
    ['info', {}, 'Unknown error'],
  ])('shows %s request errors with a fallback', async (kind, failure, expected) => {
    if (kind === 'step') {
      mockStartStep.mockRejectedValueOnce(failure);
    } else {
      mockGetKycInfo.mockRejectedValueOnce(failure);
    }
    renderPath(`/kyc?code=CODE${kind === 'step' ? '&step=PersonalData' : ''}`);
    expect(await screen.findByTestId('error-hint', undefined, { timeout: 10000 })).toHaveTextContent(expected);
  });
});

describe('KycScreen links with the code of another account', () => {
  beforeEach(() => {
    mockSession.isLoggedIn = true;
    mockUser.user = { kyc: { hash: 'USER' } };
  });

  it('continues with the own account and drops the URL code', async () => {
    routeNavigation();
    renderPath('/kyc?code=CODE');
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with my account' }, { timeout: 10000 }));
    expect(mockClearParams).toHaveBeenCalledWith(['code']);
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('USER'), { timeout: 10000 });
    expect(await screen.findByTestId('kyc-status', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(routerLocation?.search).not.toContain('code=');
    expect(mockGetKycInfo).not.toHaveBeenCalledWith('CODE');
    expect(screen.queryByText(CODE_PROMPT)).not.toBeInTheDocument();
  });

  it('opens the link with the URL code after a click and asks again on the next visit', async () => {
    const first = renderPath('/kyc?code=CODE');
    fireEvent.click(await screen.findByRole('button', { name: 'Open link' }, { timeout: 10000 }));
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('CODE'), { timeout: 10000 });
    expect(await screen.findByTestId('kyc-status', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockGetKycInfo).not.toHaveBeenCalledWith('USER');
    expect(screen.queryByText(CODE_PROMPT)).not.toBeInTheDocument();
    first.unmount();

    mockGetKycInfo.mockClear();
    renderPath('/kyc?code=CODE');
    expect(await screen.findByText(CODE_PROMPT, undefined, { timeout: 10000 })).toBeInTheDocument();
    await settle();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
  });

  it('does not ask when the URL code is the own code', async () => {
    await overview(info(), '/kyc?code=USER');
    expect(mockGetKycInfo).toHaveBeenCalledWith('USER');
    expect(screen.queryByText(CODE_PROMPT)).not.toBeInTheDocument();
  });

  it('waits for the signed-in user before using any code', async () => {
    mockUser.user = undefined;
    const rendered = renderPath('/kyc?code=CODE');
    await settle();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
    expect(mockGuard).toHaveBeenCalledWith('/login', false);
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();

    mockUser.user = { kyc: { hash: 'USER' } };
    rendered.rerender(tree('/kyc?code=CODE'));
    expect(await screen.findByText(CODE_PROMPT, undefined, { timeout: 10000 })).toBeInTheDocument();
    await settle();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
  });

  it('asks for the code first and then for the step', async () => {
    renderPath('/kyc?code=CODE&step=PersonalData');
    fireEvent.click(await screen.findByRole('button', { name: 'Open link' }, { timeout: 10000 }));
    expect(await screen.findByText(stepPrompt('step:PersonalData'), undefined, { timeout: 10000 })).toBeInTheDocument();
    await settle();
    expect(mockStartStep).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(mockStartStep).toHaveBeenCalledWith('CODE', 'PersonalData', undefined, undefined), {
      timeout: 10000,
    });
  });

  it('does not carry an opened link over to another account', async () => {
    const rendered = renderPath('/kyc?code=CODE');
    fireEvent.click(await screen.findByRole('button', { name: 'Open link' }, { timeout: 10000 }));
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('CODE'), { timeout: 10000 });
    await settle();

    mockGetKycInfo.mockClear();
    mockUser.user = { kyc: { hash: 'OTHER' } };
    rendered.rerender(tree('/kyc?code=CODE'));
    expect(await screen.findByText(CODE_PROMPT, undefined, { timeout: 10000 })).toBeInTheDocument();
    await settle();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
  });

  it('waits for the user of the session account and loads it once', async () => {
    mockAuth.session = { account: 2 };
    mockUser.user = { accountId: 1, kyc: { hash: 'PREVIOUS' } };
    const rendered = renderPath('/kyc');
    await settle();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    expect(mockReloadUser).toHaveBeenCalledTimes(1);

    mockUser.isUserLoading = true;
    rendered.rerender(tree('/kyc'));
    mockUser.isUserLoading = false;
    rendered.rerender(tree('/kyc'));
    await settle();
    expect(mockReloadUser).toHaveBeenCalledTimes(1);
    expect(mockGetKycInfo).not.toHaveBeenCalled();

    mockUser.user = { accountId: 2, kyc: { hash: 'CURRENT' } };
    rendered.rerender(tree('/kyc'));
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('CURRENT'), { timeout: 10000 });
    expect(mockGetKycInfo).not.toHaveBeenCalledWith('PREVIOUS');
  });

  it('does not offer the account choice for the previous account while the session user loads', async () => {
    routeNavigation();
    mockAuth.session = { account: 2 };
    mockUser.user = { accountId: 1, kyc: { hash: 'PREVIOUS' } };
    const rendered = renderPath('/kyc?code=CODE');
    await settle();
    expect(screen.queryByRole('button', { name: 'Continue with my account' })).not.toBeInTheDocument();
    expect(screen.queryByText(CODE_PROMPT)).not.toBeInTheDocument();
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    expect(mockClearParams).not.toHaveBeenCalledWith(['code']);

    mockUser.user = { accountId: 2, kyc: { hash: 'CURRENT' } };
    rendered.rerender(tree('/kyc?code=CODE'));
    expect(await screen.findByText(CODE_PROMPT, undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(routerLocation?.search).toContain('code=CODE');
    expect(mockGetKycInfo).not.toHaveBeenCalled();
  });

  it('hides the previous account overview while the session user loads', async () => {
    mockAuth.session = { account: 1 };
    mockUser.user = { accountId: 1, kyc: { hash: 'USER' } };
    const rendered = await overview(info(), '/kyc');

    mockAuth.session = { account: 2 };
    rendered.rerender(tree('/kyc'));
    await settle();
    expect(screen.queryByTestId('kyc-status')).not.toBeInTheDocument();
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
  });

  it('clears the previous account overview when the session user changes', async () => {
    mockAuth.session = { account: 1 };
    mockUser.user = { accountId: 1, kyc: { hash: 'FIRST' } };
    const rendered = await overview(info({ kycSteps: [step('ContactData')] }), '/kyc');

    const next = deferred();
    mockGetKycInfo.mockImplementation((code: string) => (code === 'SECOND' ? next.promise : Promise.resolve(info())));
    mockAuth.session = { account: 2 };
    mockUser.user = { accountId: 2, kyc: { hash: 'SECOND' } };
    rendered.rerender(tree('/kyc'));
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('SECOND'), { timeout: 10000 });
    expect(screen.queryByTestId('kyc-status')).not.toBeInTheDocument();
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();

    await act(async () => {
      next.resolve(info());
    });
    expect(await screen.findByTestId('kyc-status', undefined, { timeout: 10000 })).toBeInTheDocument();
  });

  it.each([
    ['result', (pending: ReturnType<typeof deferred>) => pending.resolve(session(step('PersonalData')))],
    [
      'code handoff',
      (pending: ReturnType<typeof deferred>) =>
        pending.reject({ statusCode: 401, switchToCode: 'HANDOFF', message: 'switch' }),
    ],
  ])('drops the %s of a continuation started for the previous account', async (_label, settlePrevious) => {
    mockAuth.session = { account: 1 };
    mockUser.user = { accountId: 1, kyc: { hash: 'FIRST' } };
    const rendered = await overview(info({ kycSteps: [step('ContactData')] }), '/kyc');

    const previous = deferred();
    mockContinueKyc.mockImplementationOnce(() => previous.promise);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalledWith('FIRST'), { timeout: 10000 });

    mockAuth.session = { account: 2 };
    mockUser.user = { accountId: 2, kyc: { hash: 'SECOND' } };
    rendered.rerender(tree('/kyc'));
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('SECOND'), { timeout: 10000 });
    expect(await screen.findByTestId('kyc-status', undefined, { timeout: 10000 })).toBeInTheDocument();

    await act(async () => {
      settlePrevious(previous);
    });
    await settle();
    expect(layout()).toMatchObject({ title: 'DFX KYC' });
    expect(screen.getByTestId('kyc-status')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockLogout).not.toHaveBeenCalled();
  });

  it.each([
    ['result', (pending: ReturnType<typeof deferred>) => pending.resolve(session(step('PersonalData')))],
    [
      'code handoff',
      (pending: ReturnType<typeof deferred>) =>
        pending.reject({ statusCode: 401, switchToCode: 'HANDOFF', message: 'switch' }),
    ],
  ])('drops the %s of a continuation that ends while the session user loads', async (_label, settlePrevious) => {
    mockAuth.session = { account: 1 };
    mockUser.user = { accountId: 1, kyc: { hash: 'FIRST' } };
    const rendered = await overview(info({ kycSteps: [step('ContactData')] }), '/kyc');

    const previous = deferred();
    mockContinueKyc.mockImplementationOnce(() => previous.promise);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalledWith('FIRST'), { timeout: 10000 });

    // the session belongs to another account, the user of that account is not loaded yet
    mockAuth.session = { account: 2 };
    rendered.rerender(tree('/kyc'));
    await settle();

    await act(async () => {
      settlePrevious(previous);
    });
    await settle();
    expect(layout()).toMatchObject({ title: 'DFX KYC' });
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockLogout).not.toHaveBeenCalled();
  });

  it('does not continue a deferred action for the previous code after the account changed', async () => {
    mockAuth.session = { account: 1 };
    mockUser.user = { accountId: 1, kyc: { hash: 'FIRST' } };
    mockGetKycInfo.mockImplementation(() =>
      Promise.resolve(info({ kycSteps: [step('ContactData', { status: 'Completed' })] })),
    );
    const consent = deferred();
    mockAddTransferClient.mockImplementationOnce(() => consent.promise);
    const rendered = renderPath('/kyc?client=CLIENT');
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }, { timeout: 10000 }));
    await waitFor(() => expect(mockAddTransferClient).toHaveBeenCalledWith('FIRST', 'CLIENT'), { timeout: 10000 });

    mockAuth.session = { account: 2 };
    mockUser.user = { accountId: 2, kyc: { hash: 'SECOND' } };
    rendered.rerender(tree('/kyc?client=CLIENT'));
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('SECOND'), { timeout: 10000 });

    await act(async () => {
      consent.resolve(undefined as never);
    });
    await settle();
    expect(mockContinueKyc).not.toHaveBeenCalledWith('FIRST');
  });

  it('does not show the wallet hint of the previous account while the session user loads', async () => {
    mockApp.params = { address: '0xdef' };
    mockAuth.session = { account: 2 };
    mockUser.user = { accountId: 1, kyc: { hash: 'PREVIOUS' }, activeAddress: { address: '0xabc' } };
    renderPath('/kyc?code=CODE');
    await settle();
    expect(screen.queryByText(/This page was opened for wallet/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Logout' })).not.toBeInTheDocument();
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
  });

  it('does not load the user again while it is already loading', async () => {
    mockAuth.session = { account: 2 };
    mockUser.user = { accountId: 1, kyc: { hash: 'PREVIOUS' } };
    mockUser.isUserLoading = true;
    renderPath('/kyc');
    await settle();
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
  });

  it('loads the own code when the user belongs to the session account', async () => {
    mockAuth.session = { account: 1 };
    mockUser.user = { accountId: 1, kyc: { hash: 'USER' } };
    // The KYC answer has no open step and the user grants the limit request: that grant is confirmed once with a fresh
    // user of the session's account (the provider's own load), while the SDK's user is not loaded again.
    mockKycHelper.canRequestLimitIncrease = true;
    await overview(info(), '/kyc');
    expect(mockGetKycInfo).toHaveBeenCalledWith('USER');
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockRefreshUser.mock.calls).toEqual([['0|']]);
  });

  it('keeps the code handoff that signs out', async () => {
    routeNavigation();
    mockLogout.mockImplementation(() => {
      mockSession.isLoggedIn = false;
    });
    mockGetKycInfo.mockRejectedValueOnce({ statusCode: 401, switchToCode: 'OTHER', message: 'switch' });
    renderPath('/kyc');
    await waitFor(
      () => expect(mockNavigate).toHaveBeenCalledWith({ search: '?code=OTHER' }, { clearParams: ['kyc-redirect'] }),
      { timeout: 10000 },
    );
    expect(mockLogout).toHaveBeenCalled();
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('OTHER'), { timeout: 10000 });
    expect(screen.queryByText(CODE_PROMPT)).not.toBeInTheDocument();
  });
});

describe('KycScreen step links for a signed-in user', () => {
  beforeEach(() => {
    mockSession.isLoggedIn = true;
    mockUser.user = { kyc: { hash: 'USER' } };
  });

  it('asks before starting a step from the URL and starts it on Start', async () => {
    renderPath('/kyc?step=PersonalData');
    expect(await screen.findByText(stepPrompt('step:PersonalData'), undefined, { timeout: 10000 })).toBeInTheDocument();
    await settle();
    expect(mockStartStep).not.toHaveBeenCalled();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(mockStartStep).toHaveBeenCalledWith('USER', 'PersonalData', undefined, undefined), {
      timeout: 10000,
    });
    await waitFor(() => expect(mockClearParams).toHaveBeenCalledWith(['step']), { timeout: 10000 });
  });

  it('drops the step on Cancel and shows the overview', async () => {
    routeNavigation();
    renderPath('/kyc?step=PersonalData');
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }, { timeout: 10000 }));
    expect(mockClearParams).toHaveBeenCalledWith(['step']);
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('USER'), { timeout: 10000 });
    expect(await screen.findByTestId('kyc-status', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockStartStep).not.toHaveBeenCalled();
  });

  it('starts a step opened inside the app without asking', async () => {
    renderPath({
      pathname: '/kyc',
      search: '?step=PersonalData',
      state: { kycStep: 'PersonalData', kycOwner: 'USER' },
    });
    await waitFor(() => expect(mockStartStep).toHaveBeenCalledWith('USER', 'PersonalData', undefined, undefined), {
      timeout: 10000,
    });
    expect(screen.queryByText(stepPrompt('step:PersonalData'))).not.toBeInTheDocument();
  });

  it('asks before starting an in-app step on the code of another account', async () => {
    renderPath({
      pathname: '/kyc',
      search: '?code=CODE&step=PersonalData',
      state: { kycStep: 'PersonalData', kycOwner: 'USER' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Open link' }, { timeout: 10000 }));
    expect(await screen.findByText(stepPrompt('step:PersonalData'), undefined, { timeout: 10000 })).toBeInTheDocument();
    await settle();
    expect(mockStartStep).not.toHaveBeenCalled();
  });

  it('asks again for a step confirmed on another code', async () => {
    renderPath('/kyc?step=PersonalData');
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }, { timeout: 10000 }));
    await waitFor(() => expect(mockStartStep).toHaveBeenCalledWith('USER', 'PersonalData', undefined, undefined), {
      timeout: 10000,
    });
    await settle();

    act(() => {
      (routerNavigate as ReturnType<typeof useNavigate>)({ pathname: '/kyc', search: '?code=CODE&step=PersonalData' });
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Open link' }, { timeout: 10000 }));
    expect(await screen.findByText(stepPrompt('step:PersonalData'), undefined, { timeout: 10000 })).toBeInTheDocument();
    await settle();
    expect(mockStartStep).not.toHaveBeenCalledWith('CODE', 'PersonalData', undefined, undefined);
  });

  it('asks when the in-app state was set for another account', async () => {
    renderPath({
      pathname: '/kyc',
      search: '?step=PersonalData',
      state: { kycStep: 'PersonalData', kycOwner: 'OTHER' },
    });
    expect(await screen.findByText(stepPrompt('step:PersonalData'), undefined, { timeout: 10000 })).toBeInTheDocument();
    await settle();
    expect(mockStartStep).not.toHaveBeenCalled();
  });

  it('does not carry a confirmed step over to another account', async () => {
    const rendered = renderPath('/kyc?step=PersonalData');
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }, { timeout: 10000 }));
    await waitFor(() => expect(mockStartStep).toHaveBeenCalledWith('USER', 'PersonalData', undefined, undefined), {
      timeout: 10000,
    });
    await settle();

    mockUser.user = { kyc: { hash: 'OTHER' } };
    rendered.rerender(tree('/kyc?step=PersonalData'));
    expect(await screen.findByText(stepPrompt('step:PersonalData'), undefined, { timeout: 10000 })).toBeInTheDocument();
    await settle();
    expect(mockStartStep).not.toHaveBeenCalledWith('OTHER', 'PersonalData', undefined, undefined);
  });

  it('asks when the in-app state names another step', async () => {
    renderPath({ pathname: '/kyc', search: '?step=PersonalData', state: { kycStep: 'Ident' } });
    expect(await screen.findByText(stepPrompt('step:PersonalData'), undefined, { timeout: 10000 })).toBeInTheDocument();
    await settle();
    expect(mockStartStep).not.toHaveBeenCalled();
  });

  it('does not continue automatically while the step confirmation is pending', async () => {
    mockApp.params = { autoStart: 'true' };
    mockApp.setParams.mockImplementation((update: Record<string, string | undefined>) =>
      Object.assign(mockApp.params, update),
    );
    renderPath('/kyc?step=PersonalData');
    expect(await screen.findByText(stepPrompt('step:PersonalData'), undefined, { timeout: 10000 })).toBeInTheDocument();
    await settle();
    expect(mockContinueKyc).not.toHaveBeenCalled();
    expect(mockStartStep).not.toHaveBeenCalled();
    expect(mockApp.setParams).toHaveBeenCalledWith({ autoStart: undefined });

    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(mockStartStep).toHaveBeenCalledWith('USER', 'PersonalData', undefined, undefined), {
      timeout: 10000,
    });
    await settle();
    expect(mockContinueKyc).not.toHaveBeenCalled();
  });

  it('shows the raw name of an unknown step', async () => {
    renderPath('/kyc?step=Unknown');
    expect(await screen.findByText(stepPrompt('Unknown'), undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockStartStep).not.toHaveBeenCalled();
  });
});

describe('KycScreen results of a code that is no longer shown', () => {
  function moveTo(search: string) {
    act(() => {
      (routerNavigate as ReturnType<typeof useNavigate>)({ pathname: '/kyc', search });
    });
  }

  it.each([
    ['an error', { message: 'stale' }],
    ['a code handoff', { statusCode: 401, switchToCode: 'HANDOFF', message: 'switch' }],
    ['a second factor request', { code: 'TFA_REQUIRED', message: 'tfa' }],
  ])('drops %s of the previous code', async (_label, failure) => {
    const previous = deferred();
    mockGetKycInfo.mockImplementation((code: string) =>
      code === 'ONE' ? previous.promise : Promise.resolve(info({ kycSteps: [step('ContactData')] })),
    );
    renderPath('/kyc?code=ONE');
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('ONE'), { timeout: 10000 });
    moveTo('?code=TWO');
    expect(await screen.findByTestId('kyc-status', undefined, { timeout: 10000 })).toBeInTheDocument();

    await act(async () => {
      previous.reject(failure);
    });
    await settle();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockApp.setParams).not.toHaveBeenCalledWith({ autoStart: 'true' });
  });

  it('drops the information of the previous code', async () => {
    mockParams.lang = undefined;
    const previous = deferred();
    mockGetKycInfo.mockImplementation((code: string) =>
      code === 'ONE' ? previous.promise : Promise.resolve(info({ language: { symbol: 'EN' } })),
    );
    renderPath('/kyc?code=ONE');
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('ONE'), { timeout: 10000 });
    moveTo('?code=TWO');
    await waitFor(() => expect(mockSettings.changeLanguage).toHaveBeenCalledWith({ symbol: 'EN' }), {
      timeout: 10000,
    });

    await act(async () => {
      previous.resolve(info({ language: { symbol: 'DE' } }));
    });
    await settle();
    expect(mockSettings.changeLanguage).not.toHaveBeenCalledWith({ symbol: 'DE' });
  });

  it('does not open the previous step with the next code', async () => {
    renderPath('/kyc?code=ONE&step=FinancialData');
    await waitFor(() => expect(mockKyc.getFinancialData).toHaveBeenCalledWith('ONE', 'step-url', expect.anything()), {
      timeout: 10000,
    });

    moveTo('?code=TWO');
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('TWO'), { timeout: 10000 });
    await settle();
    expect(mockKyc.getFinancialData.mock.calls.filter(([code]) => code === 'TWO')).toEqual([]);
  });

  it('keeps the spinner when a dropped request of the previous code ends', async () => {
    const previous = deferred();
    const current = deferred();
    mockGetKycInfo.mockImplementation((code: string) => (code === 'ONE' ? previous.promise : current.promise));
    renderPath('/kyc?code=ONE');
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('ONE'), { timeout: 10000 });
    moveTo('?code=TWO');
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('TWO'), { timeout: 10000 });

    await act(async () => {
      previous.resolve(info());
    });
    await settle();
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();

    await act(async () => {
      current.resolve(info());
    });
    expect(await screen.findByTestId('kyc-status', undefined, { timeout: 10000 })).toBeInTheDocument();
  });

  it('does not keep a consent of the previous account after the account changes', async () => {
    mockSession.isLoggedIn = true;
    mockAuth.session = { account: 1 };
    mockUser.user = { accountId: 1, kyc: { hash: 'FIRST' } };
    mockGetKycInfo.mockImplementation((code: string) =>
      Promise.resolve(
        info({
          kycClients: code === 'SECOND' ? ['CLIENT'] : [],
          kycSteps: [step('ContactData', { status: 'Completed' })],
        }),
      ),
    );
    const rendered = renderPath('/kyc?client=CLIENT');
    expect(await screen.findByText(/I hereby authorize/, undefined, { timeout: 10000 })).toBeInTheDocument();

    mockAuth.session = { account: 2 };
    mockUser.user = { accountId: 2, kyc: { hash: 'SECOND' } };
    rendered.rerender(tree('/kyc?client=CLIENT'));
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('SECOND'), { timeout: 10000 });
    await settle();

    const next = screen.queryByRole('button', { name: 'Next' });
    if (next) fireEvent.click(next);
    await settle();
    expect(mockAddTransferClient).not.toHaveBeenCalled();
    expect(screen.queryByText(/I hereby authorize/)).not.toBeInTheDocument();
    expect(screen.getByTestId('kyc-status')).toBeInTheDocument();
  });

  it('drops a started step of the previous code', async () => {
    routeNavigation();
    const previous = deferred();
    mockStartStep.mockImplementation((code: string, name: string, type: string) =>
      code === 'ONE' ? previous.promise : Promise.resolve(session(step(name, { type }))),
    );
    renderPath('/kyc?code=ONE&step=PersonalData');
    await waitFor(() => expect(mockStartStep).toHaveBeenCalledWith('ONE', 'PersonalData', undefined, undefined), {
      timeout: 10000,
    });
    moveTo('?code=TWO&step=PersonalData');
    await waitFor(() => expect(mockClearParams).toHaveBeenCalledWith(['step']), { timeout: 10000 });
    await settle();
    expect(mockClearParams).toHaveBeenCalledTimes(1);

    await act(async () => {
      previous.resolve(session(step('PersonalData')));
    });
    await settle();
    expect(mockClearParams).toHaveBeenCalledTimes(1);
  });

  it('does not reload the user or go back for a continuation of the previous code', async () => {
    const previous = deferred();
    mockGetKycInfo.mockResolvedValue(info({ kycLevel: 0 }));
    mockContinueKyc.mockImplementation((code: string) =>
      code === 'ONE' ? previous.promise : Promise.resolve(session(step('PersonalData'), { kycLevel: 0 })),
    );
    renderPath('/profile/kyc?code=ONE');
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalledWith('ONE'), { timeout: 10000 });
    act(() => {
      (routerNavigate as ReturnType<typeof useNavigate>)({ pathname: '/profile/kyc', search: '?code=TWO' });
    });
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalledWith('TWO'), { timeout: 10000 });

    await act(async () => {
      previous.resolve(session(undefined, { kycLevel: 20, personalDataComplete: true }));
    });
    await settle();
    expect(mockReloadUser).not.toHaveBeenCalled();
    expect(mockGoBack).not.toHaveBeenCalled();
  });

  it('does not clear the automatic continuation when that of the previous code ends', async () => {
    mockApp.params = { autoStart: 'true' };
    const previous = deferred();
    mockContinueKyc.mockImplementation((code: string) => (code === 'ONE' ? previous.promise : deferred().promise));
    renderPath('/kyc?code=ONE');
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalledWith('ONE'), { timeout: 10000 });
    moveTo('?code=TWO');
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalledWith('TWO'), { timeout: 10000 });

    await act(async () => {
      previous.resolve(session(step('PersonalData')));
    });
    await settle();
    expect(mockApp.setParams).not.toHaveBeenCalledWith({ autoStart: undefined });
  });

  it.each([
    ['a continuation', '?code=ONE'],
    ['a started step', '?code=ONE&step=PersonalData'],
  ])(
    'does not go back or change the URL when the user reload of %s of the previous code ends',
    async (_label, search) => {
      const reload = deferred();
      mockReloadUser.mockReturnValueOnce(reload.promise);
      mockGetKycInfo.mockResolvedValue(info({ kycLevel: 0 }));
      mockStartStep.mockResolvedValue(session(undefined, { kycLevel: 20, personalDataComplete: true }));
      mockContinueKyc.mockImplementation((code: string) =>
        code === 'ONE'
          ? Promise.resolve(session(undefined, { kycLevel: 20, personalDataComplete: true }))
          : deferred().promise,
      );
      renderPath(`/profile/kyc${search}`);
      await waitFor(() => expect(mockReloadUser).toHaveBeenCalledTimes(1), { timeout: 10000 });
      act(() => {
        (routerNavigate as ReturnType<typeof useNavigate>)({ pathname: '/profile/kyc', search: '?code=TWO' });
      });
      await waitFor(() => expect(mockContinueKyc).toHaveBeenCalledWith('TWO'), { timeout: 10000 });

      await act(async () => {
        reload.resolve({});
      });
      await settle();
      expect(mockGoBack).not.toHaveBeenCalled();
      expect(mockClearParams).not.toHaveBeenCalledWith(['step']);
    },
  );
});

describe('KycScreen overview actions and load protection', () => {
  it('continues started and fresh workflows', async () => {
    const first = await overview(info({ kycSteps: [step('ContactData')] }));
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }, { timeout: 10000 }));
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalledWith('CODE'), { timeout: 10000 });
    first.unmount();

    mockGetKycInfo.mockResolvedValueOnce(info({ kycSteps: [step('ContactData', { status: 'NotStarted' })] }));
    renderPath('/kyc?code=CODE');
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }, { timeout: 10000 }));
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalledTimes(2), { timeout: 10000 });
  });

  it.each([
    [{ message: 'continue failed' }, 'continue failed'],
    [{}, 'Unknown error'],
  ])('shows continuation failures', async (failure, expected) => {
    mockContinueKyc.mockRejectedValueOnce(failure);
    await overview(info({ kycSteps: [step('ContactData', { status: 'NotStarted' })] }));
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }, { timeout: 10000 }));
    expect(await screen.findByTestId('error-hint', undefined, { timeout: 10000 })).toHaveTextContent(expected);
  });

  it('continues an incomplete limit request', async () => {
    await overview(info({ kycSteps: [step('ContactData')] }));
    fireEvent.click(await screen.findByRole('button', { name: 'Increase limit' }, { timeout: 10000 }));
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalled(), { timeout: 10000 });
  });

  function signInOwnAccount() {
    mockSession.isLoggedIn = true;
    mockAuth.session = { account: 1 };
    mockUser.user = { accountId: 1, kyc: { hash: 'OWN' } };
  }

  it('navigates a completed KYC of the session account to the limit request the fresh user allows', async () => {
    signInOwnAccount();
    mockKycHelper.canRequestLimitIncrease = true;
    mockSessionUser.confirmedReason = '10|ContactData:Completed';
    await overview(info({ kycLevel: 10, kycSteps: [step('ContactData', { status: 'Completed' })] }), '/kyc');
    fireEvent.click(await screen.findByRole('button', { name: 'Increase limit' }, { timeout: 10000 }));
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/support/issue', search: '?issue-type=LimitRequest' });
  });

  it('hides workflow actions after completion of the session account without the limit request', async () => {
    signInOwnAccount();
    await overview(info({ kycLevel: 50, kycSteps: [step('ContactData', { status: 'Completed' })] }), '/kyc');
    expect(await screen.findByTestId('kyc-status', undefined, { timeout: 10000 })).toHaveAttribute(
      'data-has-limit-increase',
      'false',
    );
    expect(screen.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
  });

  // An approval after the login within one session: the KYC answer is complete, the user loaded at the login still says
  // no. The user of the same account is loaded again, and its fresh capability offers the limit request.
  it('loads the user again for a completed own KYC and offers the limit request of the fresh user', async () => {
    signInOwnAccount();
    const rendered = await overview(
      info({ kycLevel: 50, kycSteps: [step('ContactData', { status: 'Completed' })] }),
      '/kyc',
    );
    expect(mockRefreshUser).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('kyc-status')).toHaveAttribute('data-has-limit-increase', 'false');

    mockKycHelper.canRequestLimitIncrease = true;
    mockSessionUser.confirmedReason = '50|ContactData:Completed';
    rendered.rerender(tree('/kyc'));
    fireEvent.click(await screen.findByRole('button', { name: 'Increase limit' }, { timeout: 10000 }));
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/support/issue', search: '?issue-type=LimitRequest' });
    expect(mockRefreshUser).toHaveBeenCalledTimes(1);
  });

  // A downgrade after the login: the user loaded before still grants the limit request, the fresh KYC answer is level 30
  // with a step back in review. The grant is withheld until a user loaded for this answer has answered, also after a
  // failed load; then the fresh user decides.
  it('withholds a grant of the session account that a fresh downgraded KYC answer contradicts', async () => {
    signInOwnAccount();
    mockKycHelper.canRequestLimitIncrease = true;
    const reason = '30|ContactData:Completed,Ident:InReview';
    const rendered = await overview(
      info({
        kycLevel: 30,
        kycSteps: [step('ContactData', { status: 'Completed' }), step('Ident', { status: 'InReview' })],
      }),
      '/kyc',
    );
    expect(mockRefreshUser.mock.calls).toEqual([[reason]]);
    expect(screen.getByTestId('kyc-status')).toHaveAttribute('data-has-limit-increase', 'false');

    // the load failed: nothing is confirmed, the old grant still counts for nothing
    rendered.rerender(tree('/kyc'));
    await settle();
    expect(screen.getByTestId('kyc-status')).toHaveAttribute('data-has-limit-increase', 'false');

    // the fresh user of the downgraded account denies it
    mockKycHelper.canRequestLimitIncrease = false;
    mockSessionUser.confirmedReason = reason;
    rendered.rerender(tree('/kyc'));
    expect(screen.getByTestId('kyc-status')).toHaveAttribute('data-has-limit-increase', 'false');

    // or it still allows it: the fresh answer decides
    mockKycHelper.canRequestLimitIncrease = true;
    rendered.rerender(tree('/kyc'));
    expect(screen.getByTestId('kyc-status')).toHaveAttribute('data-has-limit-increase', 'true');
    expect(mockRefreshUser).toHaveBeenCalledTimes(1);
  });

  it('loads the user again only once for the same completed answer when the fresh user still says no', async () => {
    signInOwnAccount();
    const rendered = await overview(
      info({ kycLevel: 50, kycSteps: [step('ContactData', { status: 'Completed' })] }),
      '/kyc',
    );
    rendered.rerender(tree('/kyc'));
    await settle();
    expect(mockRefreshUser).toHaveBeenCalledTimes(1);
  });

  // As in the SDK, a step in review or on hold counts as done: the user is loaded again once, the KYC stays on the screen.
  it.each(['InReview', 'OnHold'])(
    'loads the user again only once for an own KYC whose last step is %s',
    async (status) => {
      signInOwnAccount();
      const rendered = await overview(
        info({
          kycLevel: 30,
          kycSteps: [step('ContactData', { status: 'Completed' }), step('Ident', { status })],
        }),
        '/kyc',
      );
      rendered.rerender(tree('/kyc'));
      await settle();
      expect(mockRefreshUser).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('kyc-status')).toBeInTheDocument();
    },
  );

  it('does not load the user again for a completed KYC of another account or a signed-out visitor', async () => {
    const first = await overview(info({ kycLevel: 50, kycSteps: [step('ContactData', { status: 'Completed' })] }));
    first.unmount();
    await openOtherAccountCode(info({ kycLevel: 50, kycSteps: [step('ContactData', { status: 'Completed' })] }));
    expect(mockRefreshUser).not.toHaveBeenCalled();
  });

  // A visitor of a KYC code link without a session has no account whose capability could be read: the level of the
  // KYC answer decides as before, and the server enforces the limit request after the login.
  it('offers a signed-out visitor the limit request after completion at the completed level', async () => {
    await overview(info({ kycLevel: 50, kycSteps: [step('ContactData', { status: 'Completed' })] }));
    fireEvent.click(await screen.findByRole('button', { name: 'Increase limit' }, { timeout: 10000 }));
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/support/issue', search: '?issue-type=LimitRequest' });
  });

  it('hides workflow actions of a signed-out visitor after completion below the completed level', async () => {
    // a capability of another loaded user decides nothing for the visitor
    mockKycHelper.canRequestLimitIncrease = true;
    await overview(info({ kycLevel: 10, kycSteps: [step('ContactData', { status: 'Completed' })] }));
    expect(await screen.findByTestId('kyc-status', undefined, { timeout: 10000 })).toHaveAttribute(
      'data-has-limit-increase',
      'false',
    );
    expect(screen.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
  });

  // A signed-in user who opens another account's KYC code: the session account's capability says nothing about the
  // KYC shown, so the level of that KYC answer decides as for a signed-out visitor.
  async function openOtherAccountCode(data: Record<string, any>) {
    signInOwnAccount();
    mockGetKycInfo.mockResolvedValueOnce(data);
    renderPath('/kyc?code=CODE');
    fireEvent.click(await screen.findByRole('button', { name: 'Open link' }, { timeout: 10000 }));
    await screen.findByTestId('kyc-status', undefined, { timeout: 10000 });
    await settle();
    expect(mockGetKycInfo).toHaveBeenCalledWith('CODE');
  }

  it("hides the limit request of another account's incomplete KYC although the session account may request it", async () => {
    mockKycHelper.canRequestLimitIncrease = true;
    await openOtherAccountCode(info({ kycLevel: 10, kycSteps: [step('ContactData', { status: 'Completed' })] }));
    expect(screen.getByTestId('kyc-status')).toHaveAttribute('data-has-limit-increase', 'false');
    expect(screen.queryByRole('button', { name: 'Increase limit' })).not.toBeInTheDocument();
  });

  it("offers the limit request of another account's completed KYC although the session account may not", async () => {
    mockKycHelper.canRequestLimitIncrease = false;
    await openOtherAccountCode(info({ kycLevel: 50, kycSteps: [step('ContactData', { status: 'Completed' })] }));
    fireEvent.click(screen.getByRole('button', { name: 'Increase limit' }));
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/support/issue', search: '?issue-type=LimitRequest' });
  });

  // The own KYC code in the link is the session account's KYC: its capability decides, not the level.
  it('lets the capability of the session account decide for its own KYC code from the link', async () => {
    signInOwnAccount();
    mockKycHelper.canRequestLimitIncrease = false;
    const first = await overview(
      info({ kycLevel: 50, kycSteps: [step('ContactData', { status: 'Completed' })] }),
      '/kyc?code=OWN',
    );
    expect(mockGetKycInfo).toHaveBeenCalledWith('OWN');
    expect(screen.getByTestId('kyc-status')).toHaveAttribute('data-has-limit-increase', 'false');
    first.unmount();

    mockKycHelper.canRequestLimitIncrease = true;
    mockSessionUser.confirmedReason = '10|ContactData:Completed';
    await overview(info({ kycLevel: 10, kycSteps: [step('ContactData', { status: 'Completed' })] }), '/kyc?code=OWN');
    fireEvent.click(screen.getByRole('button', { name: 'Increase limit' }));
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/support/issue', search: '?issue-type=LimitRequest' });
  });

  it.each(['resolve', 'reject'])('ignores stale %s results and keeps the newest result', async (result) => {
    const oldRequest = deferred();
    const newRequest = deferred();
    mockContinueKyc.mockReset().mockReturnValueOnce(oldRequest.promise).mockReturnValueOnce(newRequest.promise);
    await overview(info({ kycSteps: [step('PersonalData', { status: 'NotStarted' })] }));
    const start = await screen.findByRole('button', { name: 'Start' }, { timeout: 10000 });
    act(() => {
      fireEvent.click(start);
      fireEvent.click(start);
    });
    expect(mockContinueKyc).toHaveBeenCalledTimes(2);

    if (result === 'resolve') {
      await act(async () => oldRequest.resolve(session(step('PersonalData', { status: 'Failed', reason: 'old' }))));
      await act(async () => newRequest.resolve(session(step('PersonalData', { status: 'Failed', reason: 'new' }))));
      expect(await screen.findByText('new', undefined, { timeout: 10000 })).toBeInTheDocument();
    } else {
      await act(async () => oldRequest.reject({ message: 'old' }));
      await act(async () => newRequest.reject({ message: 'new' }));
      expect(await screen.findByTestId('error-hint', undefined, { timeout: 10000 })).toHaveTextContent('new');
    }
    expect(screen.queryByText('old')).not.toBeInTheDocument();
  });
});

// The GET of the KYC state is no pure read: for an account whose mail belongs to another account the API asks for a
// merge, sends a mail and marks the contact step failed with it. So the app never sends it again by itself, whatever
// the failure. A step is started once as well, since that changes something.
describe('KycScreen after a failed answer', () => {
  it.each([503, 0])('asks for the KYC state exactly once after the status %s and shows the failure', async (status) => {
    mockGetKycInfo.mockRejectedValueOnce({ statusCode: status, message: 'Service Unavailable' });
    renderPath('/kyc?code=CODE');
    expect(await screen.findByText('Service Unavailable', undefined, { timeout: 10000 })).toBeInTheDocument();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    });
    expect(mockGetKycInfo).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403])('does not ask again after the answer %s', async (statusCode) => {
    mockGetKycInfo.mockRejectedValueOnce({ statusCode, message: 'refused' });
    renderPath('/kyc?code=CODE');
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledTimes(1), { timeout: 10000 });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    });
    expect(mockGetKycInfo).toHaveBeenCalledTimes(1);
  });

  it('starts a step once, also when the answer is a 503', async () => {
    mockStartStep.mockRejectedValueOnce({ statusCode: 503, message: 'Service Unavailable' });
    renderPath('/kyc?code=CODE&step=PersonalData');
    expect(await screen.findByText('Service Unavailable', undefined, { timeout: 10000 })).toBeInTheDocument();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    });
    expect(mockStartStep).toHaveBeenCalledTimes(1);
  });
});

describe('KycScreen API error routing', () => {
  it('switches codes and logs out on a code handoff', async () => {
    mockGetKycInfo.mockRejectedValueOnce({ statusCode: 401, switchToCode: 'OTHER', message: 'switch' });
    renderPath('/kyc?code=CODE');
    await waitFor(
      () => expect(mockNavigate).toHaveBeenCalledWith({ search: '?code=OTHER' }, { clearParams: ['kyc-redirect'] }),
      { timeout: 10000 },
    );
    expect(mockLogout).toHaveBeenCalled();
  });

  it('does not carry the return parameter or the stored return target into the switched account', async () => {
    const target = '/kyc?code=CODE&kyc-redirect=https%3A%2F%2Fshares.realunit.ch%2Fdone';
    const order: string[] = [];
    mockNavigate.mockImplementation(() => order.push('navigate'));
    mockLogout.mockImplementation(() => order.push('logout'));
    sessionStorage.setItem('dfx.kyc.redirect', target);
    mockApp.redirectPath = target;
    mockGetKycInfo.mockRejectedValueOnce({ statusCode: 401, switchToCode: 'OTHER', message: 'switch' });
    renderPath(target);
    await waitFor(() => expect(mockLogout).toHaveBeenCalled(), { timeout: 10000 });
    expect(mockNavigate).toHaveBeenCalledWith({ search: '?code=OTHER' }, { clearParams: ['kyc-redirect'] });
    expect(order).toEqual(['navigate', 'logout']);
    expect(sessionStorage.getItem('dfx.kyc.redirect')).toBeNull();
    expect(mockApp.setRedirectPath).toHaveBeenCalledWith(undefined);
  });

  it('keeps a return target outside the KYC screen on a code handoff', async () => {
    mockApp.redirectPath = '/sell';
    mockGetKycInfo.mockRejectedValueOnce({ statusCode: 401, switchToCode: 'OTHER', message: 'switch' });
    renderPath('/profile?code=CODE');
    await waitFor(() => expect(mockLogout).toHaveBeenCalled(), { timeout: 10000 });
    expect(mockApp.setRedirectPath).not.toHaveBeenCalled();
  });

  it('switches codes when removing the stored return target throws', async () => {
    const original = window.sessionStorage;
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => original.getItem(key),
        setItem: (key: string, value: string) => original.setItem(key, value),
        removeItem: () => {
          throw new Error('blocked');
        },
        clear: () => original.clear(),
        key: (index: number) => original.key(index),
        get length() {
          return original.length;
        },
      },
    });
    try {
      mockGetKycInfo.mockRejectedValueOnce({ statusCode: 401, switchToCode: 'OTHER', message: 'switch' });
      renderPath('/kyc?code=CODE');
      await waitFor(() => expect(mockLogout).toHaveBeenCalled(), { timeout: 10000 });
      expect(mockNavigate).toHaveBeenCalledWith({ search: '?code=OTHER' }, { clearParams: ['kyc-redirect'] });
    } finally {
      Object.defineProperty(window, 'sessionStorage', { configurable: true, value: original });
    }
  });

  it('does not switch for an unauthorized response without a switch code', async () => {
    mockGetKycInfo.mockRejectedValueOnce({ statusCode: 401, message: 'unauthorized' });
    renderPath('/kyc?code=CODE');
    expect(await screen.findByText('unauthorized', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockLogout).not.toHaveBeenCalled();
  });

  it('routes TFA errors', async () => {
    mockGetKycInfo.mockRejectedValueOnce({ code: 'TFA_REQUIRED', message: 'tfa' });
    renderPath('/kyc?code=CODE');
    expect(await screen.findByText('tfa', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockApp.setParams).toHaveBeenCalledWith({ autoStart: 'true' });
    expect(mockNavigate).toHaveBeenCalledWith('/2fa', { setRedirect: true });
  });

  it('shows and retries the merge hint', async () => {
    mockGetKycInfo
      .mockRejectedValueOnce({
        statusCode: 409,
        code: AccountErrorCode.ACCOUNT_MERGE_REQUESTED,
        message: 'Account already exists - account merge request sent',
      })
      .mockResolvedValueOnce(info());
    renderPath('/kyc?code=CODE');
    fireEvent.click(await screen.findByRole('button', { name: 'OK' }, { timeout: 10000 }));
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledTimes(2), { timeout: 10000 });
    expect(await screen.findByTestId('kyc-status', undefined, { timeout: 10000 })).toBeInTheDocument();
  });

  it.each([
    [
      { statusCode: 409, code: AccountErrorCode.ACCOUNT_EXISTS, message: 'Account already exists' },
      'Account already exists',
    ],
    // the merge message without its code is no merge answer: no hint, the message is shown
    [
      { statusCode: 409, message: 'Account already exists - account merge request sent' },
      'Account already exists - account merge request sent',
    ],
    [{ statusCode: 409, message: 'generic conflict' }, 'generic conflict'],
    [{ statusCode: 409 }, 'Unknown error'],
  ])('shows ordinary conflict errors', async (failure, expected) => {
    mockGetKycInfo.mockRejectedValueOnce(failure);
    renderPath('/kyc?code=CODE');
    expect(await screen.findByText(expected, undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'OK' })).not.toBeInTheDocument();
  });
});

describe('KycScreen startup and route modes', () => {
  it('waits for initialization', async () => {
    mockApp.isInitialized = false;
    const rendered = renderPath('/kyc?code=CODE');
    await settle();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();

    mockApp.isInitialized = true;
    rendered.rerender(tree('/kyc?code=CODE'));
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('CODE'), { timeout: 10000 });
  });

  it('ignores a later re-initialization of the wallet context', async () => {
    const rendered = await overview(info(), '/kyc?code=CODE');
    expect(mockGetKycInfo).toHaveBeenCalledTimes(1);

    // changed app parameters make the wallet context initialize again
    mockWallet.isInitialized = false;
    rendered.rerender(tree('/kyc?code=CODE'));
    expect(screen.getByTestId('kyc-status')).toBeInTheDocument();
    mockWallet.isInitialized = true;
    rendered.rerender(tree('/kyc?code=CODE'));
    await settle();
    expect(mockGetKycInfo).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('kyc-status')).toBeInTheDocument();
  });

  it('waits until a session from the link is applied', async () => {
    mockWallet.isInitialized = false;
    const rendered = renderPath('/kyc?code=CODE&step=PersonalData');
    await settle();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
    expect(mockStartStep).not.toHaveBeenCalled();
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();

    mockWallet.isInitialized = true;
    rendered.rerender(tree('/kyc?code=CODE&step=PersonalData'));
    await waitFor(() => expect(mockStartStep).toHaveBeenCalledWith('CODE', 'PersonalData', undefined, undefined), {
      timeout: 10000,
    });
  });

  it('auto-starts and clears its parameter', async () => {
    mockApp.params = { autoStart: 'true' };
    renderPath('/kyc?code=CODE');
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalledWith('CODE'), { timeout: 10000 });
    await waitFor(() => expect(mockApp.setParams).toHaveBeenCalledWith({ autoStart: undefined }), { timeout: 10000 });
  });

  it('keeps auto-start pending while the code is missing', async () => {
    mockApp.params = { autoStart: 'true' };
    renderPath('/kyc');
    await waitFor(() => expect(mockGuard).toHaveBeenCalled(), { timeout: 10000 });
    expect(mockContinueKyc).not.toHaveBeenCalled();
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
  });

  // SEC-082: the KYC data of a link are no longer sent before the start, so the start waits for nothing
  it('auto-starts at once, also with KYC data in the link', async () => {
    mockApp.params = { autoStart: 'true', accountType: 'Personal', firstName: 'Eve' } as never;
    renderPath('/kyc?code=CODE');
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalledWith('CODE'), { timeout: 10000 });
  });

  // The completion of each mode is a fact of the API's KYC answer: contact data for /contact, personal data for
  // /profile (KycLevel.Sell, level 20). The app compares no KYC level.
  const CONTACT_COMPLETE = { kycLevel: 10, contactDataComplete: true, personalDataComplete: false };
  const PERSONAL_COMPLETE = { kycLevel: 20, contactDataComplete: true, personalDataComplete: true };

  it.each([
    ['/profile/kyc', PERSONAL_COMPLETE],
    ['/contact/kyc', CONTACT_COMPLETE],
  ])('goes back from %s when the API reports its data as complete', async (path, facts) => {
    mockGetKycInfo.mockResolvedValueOnce(info(facts));
    renderPath(`${path}?code=CODE`);
    await waitFor(() => expect(mockGoBack).toHaveBeenCalled(), { timeout: 10000 });
    expect(mockContinueKyc).not.toHaveBeenCalled();
  });

  it.each([
    ['/profile/kyc', PERSONAL_COMPLETE],
    ['/contact/kyc', CONTACT_COMPLETE],
  ])('continues %s, reloads the user, delays, and goes back', async (path, facts) => {
    mockGetKycInfo.mockResolvedValueOnce(info({ kycLevel: 0 }));
    mockContinueKyc.mockResolvedValueOnce(session(undefined, facts));
    renderPath(`${path}?code=CODE`);
    await waitFor(() => expect(mockReloadUser).toHaveBeenCalled(), { timeout: 10000 });
    expect(mockDelay).toHaveBeenCalledWith(0.01);
    expect(mockGoBack).toHaveBeenCalled();
  });

  it('keeps profile mode open while only the contact data is complete', async () => {
    mockGetKycInfo.mockResolvedValueOnce(info(CONTACT_COMPLETE));
    mockContinueKyc.mockResolvedValueOnce(session(step('ContactData'), CONTACT_COMPLETE));
    renderPath('/profile/kyc?code=CODE');
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalled(), { timeout: 10000 });
    expect(mockGoBack).not.toHaveBeenCalled();
    expect(mockReloadUser).not.toHaveBeenCalled();
  });

  it('does not end a mode on a KYC level without the facts (older API)', async () => {
    mockGetKycInfo.mockResolvedValueOnce(info({ kycLevel: 50 }));
    mockContinueKyc.mockResolvedValueOnce(session(step('ContactData'), { kycLevel: 50 }));
    renderPath('/contact/kyc?code=CODE');
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalled(), { timeout: 10000 });
    expect(mockGoBack).not.toHaveBeenCalled();
  });

  it('keeps contact mode open below its required level', async () => {
    mockGetKycInfo.mockResolvedValueOnce(info({ kycLevel: 0 }));
    mockContinueKyc.mockResolvedValueOnce(session(step('ContactData'), { kycLevel: 0 }));
    renderPath('/contact/kyc?code=CODE');
    expect(await screen.findByTestId('field-mail', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockReloadUser).not.toHaveBeenCalled();
  });
});

describe('KycScreen redirect and consent effects', () => {
  const complete = () => info({ kycSteps: [step('ContactData', { status: 'Completed' })] });

  it('opens a completed HTTPS redirect in the same window', async () => {
    sessionStorage.setItem('dfx.kyc.redirect', '/kyc');
    sessionStorage.setItem('dfx.kyc.address', '0xdef');
    mockGetKycInfo.mockResolvedValueOnce(complete());
    renderPath('/kyc?code=CODE&kyc-redirect=https%3A%2F%2Fshares.realunit.ch%2Fdone');
    await waitFor(() => expect(openSpy).toHaveBeenCalledWith('https://shares.realunit.ch/done', '_self'), {
      timeout: 10000,
    });
    expect(sessionStorage.getItem('dfx.kyc.redirect')).toBeNull();
    expect(sessionStorage.getItem('dfx.kyc.address')).toBeNull();
  });

  it('opens an allowed redirect when removing the stored redirect throws', async () => {
    const original = window.sessionStorage;
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => original.getItem(key),
        setItem: (key: string, value: string) => original.setItem(key, value),
        removeItem: () => {
          throw new Error('blocked');
        },
        clear: () => original.clear(),
        key: (index: number) => original.key(index),
        get length() {
          return original.length;
        },
      },
    });
    try {
      mockGetKycInfo.mockResolvedValueOnce(complete());
      renderPath('/kyc?code=CODE&kyc-redirect=https%3A%2F%2Fshares.realunit.ch%2Fdone');
      await waitFor(() => expect(openSpy).toHaveBeenCalledWith('https://shares.realunit.ch/done', '_self'), {
        timeout: 10000,
      });
    } finally {
      Object.defineProperty(window, 'sessionStorage', { configurable: true, value: original });
    }
  });

  it.each(['http%3A%2F%2Fexample.com', 'invalid-url'])('ignores unsafe redirect %s', async (redirect) => {
    mockGetKycInfo.mockResolvedValueOnce(complete());
    renderPath(`/kyc?code=CODE&kyc-redirect=${redirect}`);
    await screen.findByTestId('kyc-status', undefined, { timeout: 10000 });
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('does not redirect incomplete KYC', async () => {
    await overview(
      info({ kycSteps: [step('ContactData')] }),
      '/kyc?code=CODE&kyc-redirect=https://shares.realunit.ch/done',
    );
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('does not open a completed redirect to another host', async () => {
    mockGetKycInfo.mockResolvedValueOnce(complete());
    renderPath('/kyc?code=CODE&kyc-redirect=https://evil.example');
    await screen.findByTestId('kyc-status', undefined, { timeout: 10000 });
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('does not open a completed redirect with a username', async () => {
    mockGetKycInfo.mockResolvedValueOnce(complete());
    renderPath('/kyc?code=CODE&kyc-redirect=https://user@shares.realunit.ch/done');
    await screen.findByTestId('kyc-status', undefined, { timeout: 10000 });
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('does not open a completed redirect with a password', async () => {
    mockGetKycInfo.mockResolvedValueOnce(complete());
    renderPath('/kyc?code=CODE&kyc-redirect=https://:secret@shares.realunit.ch/done');
    await screen.findByTestId('kyc-status', undefined, { timeout: 10000 });
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('shows a mismatch hint and does not start KYC for a different wallet', async () => {
    mockUser.user = { kyc: { hash: 'USER' }, activeAddress: { address: '0xAbC' } };
    renderPath('/kyc?code=CODE&address=0xdef');
    expect(
      await screen.findByText('This page was opened for wallet 0xdef. Sign out and connect that wallet.', undefined, {
        timeout: 10000,
      }),
    ).toBeInTheDocument();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
    expect(mockStartStep).not.toHaveBeenCalled();
    expect(mockContinueKyc).not.toHaveBeenCalled();
    expect(mockClearParams).toHaveBeenCalledWith(['address']);
    fireEvent.click(screen.getByRole('button', { name: 'Logout' }));
    expect(mockLogout).toHaveBeenCalled();
  });

  it('loads KYC when the wallet address matches ignoring case', async () => {
    mockUser.user = { kyc: { hash: 'USER' }, activeAddress: { address: '0xAbC' } };
    renderPath('/kyc?code=CODE&address=0xabc');
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalled(), { timeout: 10000 });
    expect(mockClearParams).toHaveBeenCalledWith(['address']);
    expect(
      screen.queryByText('This page was opened for wallet 0xabc. Sign out and connect that wallet.'),
    ).not.toBeInTheDocument();
  });

  it('loads KYC when a wallet is connected and no address was requested', async () => {
    mockUser.user = { kyc: { hash: 'USER' }, activeAddress: { address: '0xAbC' } };
    mockApp.params = {};
    renderPath('/kyc?code=CODE');
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalled(), { timeout: 10000 });
    expect(screen.queryByText(/This page was opened for wallet/)).not.toBeInTheDocument();
  });

  it('keeps the mismatch hint after address leaves the search', async () => {
    mockUser.user = { kyc: { hash: 'USER' }, activeAddress: { address: '0xAbC' } };
    render(
      <MemoryRouter initialEntries={['/kyc?code=CODE&address=0xdef']}>
        <Routes>
          <Route
            path="*"
            element={
              <>
                <DropAddress />
                <KycScreen />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(
      await screen.findByText('This page was opened for wallet 0xdef. Sign out and connect that wallet.', undefined, {
        timeout: 10000,
      }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'drop address' }));
    expect(
      screen.getByText('This page was opened for wallet 0xdef. Sign out and connect that wallet.'),
    ).toBeInTheDocument();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
    expect(mockStartStep).not.toHaveBeenCalled();
    expect(mockContinueKyc).not.toHaveBeenCalled();
  });

  it('shows the mismatch hint from the stored address parameter', async () => {
    mockUser.user = { kyc: { hash: 'USER' }, activeAddress: { address: '0xAbC' } };
    mockApp.params = { address: '0xdef' };
    renderPath('/kyc?code=CODE');
    expect(
      await screen.findByText('This page was opened for wallet 0xdef. Sign out and connect that wallet.', undefined, {
        timeout: 10000,
      }),
    ).toBeInTheDocument();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
    expect(mockStartStep).not.toHaveBeenCalled();
    expect(mockContinueKyc).not.toHaveBeenCalled();
  });

  it('shows the mismatch hint when no wallet is connected yet', async () => {
    mockUser.user = undefined;
    mockApp.params = { autoStart: 'true' };
    renderPath('/kyc?code=CODE&address=0xdef&autoStart=true');
    expect(
      await screen.findByText('This page was opened for wallet 0xdef. Sign out and connect that wallet.', undefined, {
        timeout: 10000,
      }),
    ).toBeInTheDocument();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
    expect(mockStartStep).not.toHaveBeenCalled();
    expect(mockContinueKyc).not.toHaveBeenCalled();
  });

  it('shows the mismatch hint when the user has no active address', async () => {
    mockUser.user = { kyc: { hash: 'USER' } };
    renderPath('/kyc?code=CODE&address=0xdef');
    expect(
      await screen.findByText('This page was opened for wallet 0xdef. Sign out and connect that wallet.', undefined, {
        timeout: 10000,
      }),
    ).toBeInTheDocument();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
    expect(mockStartStep).not.toHaveBeenCalled();
    expect(mockContinueKyc).not.toHaveBeenCalled();
  });

  it('shows the mismatch hint for the address stored in the redirect', async () => {
    sessionStorage.setItem('dfx.kyc.redirect', '/kyc?client=Aktionariat&address=0xdef');
    mockUser.user = { kyc: { hash: 'USER' }, activeAddress: { address: '0xAbC' } };
    renderPath('/kyc?code=CODE');
    expect(
      await screen.findByText('This page was opened for wallet 0xdef. Sign out and connect that wallet.', undefined, {
        timeout: 10000,
      }),
    ).toBeInTheDocument();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
    expect(mockStartStep).not.toHaveBeenCalled();
    expect(mockContinueKyc).not.toHaveBeenCalled();
  });

  it('shows the mismatch hint for the stored address when the redirect has none', async () => {
    sessionStorage.setItem('dfx.kyc.redirect', '/kyc?client=Aktionariat');
    sessionStorage.setItem('dfx.kyc.address', '0xdef');
    mockUser.user = { kyc: { hash: 'USER' }, activeAddress: { address: '0xAbC' } };
    renderPath('/kyc?code=CODE');
    expect(
      await screen.findByText('This page was opened for wallet 0xdef. Sign out and connect that wallet.', undefined, {
        timeout: 10000,
      }),
    ).toBeInTheDocument();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
    expect(mockStartStep).not.toHaveBeenCalled();
    expect(mockContinueKyc).not.toHaveBeenCalled();
  });

  it('ignores a leftover address key without a redirect', async () => {
    sessionStorage.setItem('dfx.kyc.address', '0xdef');
    mockApp.params = {};
    mockUser.user = { kyc: { hash: 'USER' }, activeAddress: { address: '0xAbC' } };
    renderPath('/kyc?code=CODE');
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalled(), { timeout: 10000 });
    expect(mockClearParams).not.toHaveBeenCalledWith(['address']);
    expect(
      screen.queryByText('This page was opened for wallet 0xdef. Sign out and connect that wallet.'),
    ).not.toBeInTheDocument();
  });

  it('uses params.address when reading session storage throws', async () => {
    const original = window.sessionStorage;
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      value: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: (key: string, value: string) => original.setItem(key, value),
        removeItem: (key: string) => original.removeItem(key),
        clear: () => original.clear(),
        key: (index: number) => original.key(index),
        get length() {
          return original.length;
        },
      },
    });
    try {
      mockApp.params = { address: '0xdef' };
      mockUser.user = { kyc: { hash: 'USER' }, activeAddress: { address: '0xAbC' } };
      renderPath('/kyc?code=CODE');
      expect(
        await screen.findByText('This page was opened for wallet 0xdef. Sign out and connect that wallet.', undefined, {
          timeout: 10000,
        }),
      ).toBeInTheDocument();
      expect(mockGetKycInfo).not.toHaveBeenCalled();
      expect(mockStartStep).not.toHaveBeenCalled();
      expect(mockContinueKyc).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, 'sessionStorage', { configurable: true, value: original });
    }
  });

  it('shows the search hint when storing the address throws', async () => {
    const original = window.sessionStorage;
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => original.getItem(key),
        setItem: () => {
          throw new Error('blocked');
        },
        removeItem: (key: string) => original.removeItem(key),
        clear: () => original.clear(),
        key: (index: number) => original.key(index),
        get length() {
          return original.length;
        },
      },
    });
    try {
      mockUser.user = { kyc: { hash: 'USER' }, activeAddress: { address: '0xAbC' } };
      renderPath('/kyc?code=CODE&address=0xdef');
      expect(
        await screen.findByText('This page was opened for wallet 0xdef. Sign out and connect that wallet.', undefined, {
          timeout: 10000,
        }),
      ).toBeInTheDocument();
      expect(mockGetKycInfo).not.toHaveBeenCalled();
      expect(mockStartStep).not.toHaveBeenCalled();
      expect(mockContinueKyc).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, 'sessionStorage', { configurable: true, value: original });
    }
  });

  it('submits missing-client consent and continues', async () => {
    mockGetKycInfo.mockResolvedValueOnce(complete());
    renderPath('/kyc?code=CODE&client=CLIENT');
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }, { timeout: 10000 }));
    await waitFor(() => expect(mockAddTransferClient).toHaveBeenCalledWith('CODE', 'CLIENT'), { timeout: 10000 });
    await waitFor(() => expect(mockContinueKyc).toHaveBeenCalledWith('CODE'), { timeout: 10000 });
  });

  it.each([
    [{ message: 'consent failed' }, 'consent failed'],
    [{}, 'Unknown error'],
  ])('shows consent errors', async (failure, expected) => {
    mockGetKycInfo.mockResolvedValueOnce(complete());
    mockAddTransferClient.mockRejectedValueOnce(failure);
    renderPath('/kyc?code=CODE&client=CLIENT');
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }, { timeout: 10000 }));
    expect(await screen.findByTestId('error-hint', undefined, { timeout: 10000 })).toHaveTextContent(expected);
  });

  it('skips consent for an existing client and for incomplete info without currentStep', async () => {
    const first = await overview(info({ kycClients: ['CLIENT'] }), '/kyc?code=CODE&client=CLIENT');
    expect(screen.queryByText(/I hereby authorize/)).not.toBeInTheDocument();
    first.unmount();
    mockGetKycInfo.mockResolvedValueOnce(info({ kycSteps: [step('ContactData')] }));
    renderPath('/kyc?code=CODE&client=CLIENT');
    await screen.findByTestId('kyc-status', undefined, { timeout: 10000 });
    expect(screen.queryByText(/I hereby authorize/)).not.toBeInTheDocument();
  });

  it('prioritizes consent when an incomplete session has currentStep', async () => {
    mockStartStep.mockResolvedValueOnce(
      session(step('PersonalData'), { kycSteps: [step('PersonalData', { status: 'InProgress' })] }),
    );
    renderPath('/kyc?code=CODE&client=CLIENT&step=PersonalData');
    expect(await screen.findByText(/I hereby authorize/, undefined, { timeout: 10000 })).toHaveTextContent('CLIENT');
  });

  it('guards retained consent and reload actions after the user code disappears', async () => {
    mockUser.user = { kyc: { hash: 'USER' } };
    mockGetKycInfo.mockResolvedValueOnce(complete());
    const consentRender = renderPath('/kyc?client=CLIENT');
    await screen.findByText(/I hereby authorize/, undefined, { timeout: 10000 });
    await settle();
    mockUser.user = undefined;
    consentRender.rerender(tree('/kyc?client=CLIENT'));
    // the retained view is unmounted with its code, so nothing of it can be clicked
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    expect(mockAddTransferClient).not.toHaveBeenCalled();
    consentRender.unmount();

    mockUser.user = { kyc: { hash: 'USER' } };
    mockStartStep.mockResolvedValueOnce(
      session(step('PersonalData'), { kycSteps: [step('PersonalData', { status: 'NotStarted' })] }),
    );
    const loadRender = renderPath('/kyc?step=PersonalData');
    await waitFor(() => expect(mockClearParams).toHaveBeenCalled(), { timeout: 10000 });
    await settle();
    mockUser.user = undefined;
    loadRender.rerender(tree('/kyc?step=PersonalData'));
    expect(screen.queryByRole('button', { name: 'Increase limit' })).not.toBeInTheDocument();
    expect(mockContinueKyc).not.toHaveBeenCalled();
  });
});

describe('KycScreen reload, back, status, and cancellation', () => {
  it.each([
    ['AccountMergeRequested', 'hint'],
    ['Contact rejected', 'error'],
  ])('handles failed contact reason %s', async (reason, view) => {
    await renderStep('ContactData', step('ContactData', { status: 'Failed', reason }));
    if (view === 'hint') {
      expect(await screen.findByText(/already have an account/, undefined, { timeout: 10000 })).toBeInTheDocument();
    } else {
      expect(await screen.findByTestId('error-hint', undefined, { timeout: 10000 })).toHaveTextContent(reason);
    }
  });

  it('backs out of an active step without a request', async () => {
    await renderStep('PersonalData');
    act(() => layout().onBack());
    expect(await screen.findByTestId('kyc-status', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockGetKycInfo).not.toHaveBeenCalled();
  });

  it('reloads when backing out of the link hint and consent', async () => {
    mockGetKycInfo.mockResolvedValueOnce(info());
    const first = await renderStep(
      'ContactData',
      step('ContactData', { status: 'Failed', reason: 'AccountMergeRequested' }),
    );
    act(() => layout().onBack());
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledTimes(1), { timeout: 10000 });
    first.unmount();

    mockGetKycInfo
      .mockResolvedValueOnce(info({ kycSteps: [step('ContactData', { status: 'Completed' })] }))
      .mockResolvedValueOnce(info());
    renderPath('/kyc?code=CODE&client=CLIENT');
    await screen.findByText(/I hereby authorize/, undefined, { timeout: 10000 });
    await settle();
    act(() => layout().onBack());
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledTimes(3), { timeout: 10000 });
  });

  // The overview leaves the KYC page with the way back of the header (CONTRIBUTING.md, "Navigation: the way back").
  it('leaves the overview with the way back of the header and loads nothing', async () => {
    await overview(info());
    const count = mockGetKycInfo.mock.calls.length;
    expect(layout()).toMatchObject({ backButton: true });
    expect(layout().onBack).toBeUndefined();
    expect(mockGetKycInfo).toHaveBeenCalledTimes(count);
  });

  it.each([
    ['Failed', 'reason', 'This step has failed.'],
    ['Failed', undefined, 'This step has failed.'],
    ['Completed', undefined, 'This step has already been finished.'],
  ])('renders the %s step result', async (status, reason, text) => {
    await renderStep('PersonalData', step('PersonalData', { status, reason }));
    expect(await screen.findByText(text, undefined, { timeout: 10000 })).toBeInTheDocument();
    if (reason) {
      expect(await screen.findByText(reason, undefined, { timeout: 10000 })).toBeInTheDocument();
    } else {
      expect(screen.queryByText('reason')).not.toBeInTheDocument();
    }
  });

  it('reloads the result view from Continue', async () => {
    mockGetKycInfo.mockResolvedValueOnce(info());
    await renderStep('PersonalData', step('PersonalData', { status: 'Completed' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }, { timeout: 10000 }));
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('CODE'), { timeout: 10000 });
  });

  // A Recommendation step in review still needs the confirmation of the existing DFX customer: it does not read as
  // finished. The API reports more than one review state as InReview, so the text names only what the step needs.
  const RECOMMENDATION_IN_REVIEW =
    'This step is not finished yet. Your recommendation request must be confirmed by the existing DFX customer.';
  const STEP_RESULTS = [RECOMMENDATION_IN_REVIEW, 'This step has already been finished.', 'This step has failed.'];

  it.each([
    ['Recommendation', 'InReview', RECOMMENDATION_IN_REVIEW],
    ['Recommendation', 'Completed', 'This step has already been finished.'],
    ['Recommendation', 'Failed', 'This step has failed.'],
    ['PersonalData', 'InReview', 'This step has already been finished.'],
  ])('renders the result of the %s step in status %s', async (name, status, text) => {
    await renderStep(name, step(name, { status }));
    expect(await screen.findByText(text, undefined, { timeout: 10000 })).toBeInTheDocument();
    for (const other of STEP_RESULTS.filter((result) => result !== text)) {
      expect(screen.queryByText(other)).not.toBeInTheDocument();
    }
  });

  it('leads a recommendation in review to the overview from Continue', async () => {
    mockGetKycInfo.mockResolvedValueOnce(info({ kycSteps: [step('Recommendation', { status: 'InReview' })] }));
    await renderStep('Recommendation', step('Recommendation', { status: 'InReview' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }, { timeout: 10000 }));
    expect(await screen.findByTestId('kyc-status', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockGetKycInfo).toHaveBeenCalledWith('CODE');
    expect(mockStartStep).toHaveBeenCalledTimes(1);
    expect(mockContinueKyc).not.toHaveBeenCalled();
    expect(screen.queryByText(RECOMMENDATION_IN_REVIEW)).not.toBeInTheDocument();
  });

  it('cancels and reloads a cancelable step', async () => {
    mockGetKycInfo.mockResolvedValueOnce(info());
    await renderStep('PhoneChange');
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }, { timeout: 10000 }));
    await waitFor(() => expect(mockCancelStep).toHaveBeenCalledWith('CODE', 'step-url'), { timeout: 10000 });
    await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('CODE'), { timeout: 10000 });
  });

  it('returns from cancellation without a session', async () => {
    mockDevice.isMobile = true;
    await renderStep('PhoneChange', step('PhoneChange', { session: undefined }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }, { timeout: 10000 }));
    expect(mockCancelStep).not.toHaveBeenCalled();
    expect(layout().noPadding).toBe(false);
  });

  it.each([
    [{ message: 'cancel failed' }, 'cancel failed'],
    [{}, 'Unknown error'],
  ])('shows cancellation failures', async (failure, expected) => {
    mockCancelStep.mockRejectedValueOnce(failure);
    await renderStep('PhoneChange');
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }, { timeout: 10000 }));
    expect(await screen.findByTestId('error-hint', undefined, { timeout: 10000 })).toHaveTextContent(expected);
  });
});

describe('KycScreen embedded callbacks and layout', () => {
  it.each([
    ['Failed', 'back'],
    ['Completed', 'done'],
  ])('routes iframe status %s to %s', async (status, direction) => {
    await renderStep('Ident', step('Ident', { type: 'Auto' }));
    await waitFor(() => expect(document.querySelector('iframe')).toBeInTheDocument(), { timeout: 10000 });
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    act(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'kyc-message', status } })));
    if (direction === 'back') {
      await waitFor(() => expect(mockGetKycInfo).toHaveBeenCalledWith('CODE'), { timeout: 10000 });
    } else {
      await waitFor(() => expect(mockContinueKyc).toHaveBeenCalledWith('CODE'), { timeout: 10000 });
    }
  });

  it('uses no padding only for mobile browser sessions', async () => {
    mockDevice.isMobile = true;
    const first = await renderStep('Ident', step('Ident', { session: { url: 'browser', type: 'Browser' } }));
    expect(layout().noPadding).toBe(true);
    first.unmount();
    mockStartStep.mockResolvedValueOnce(
      session(step('Ident', { type: 'SumsubAuto', session: { url: 'token', type: 'Token' } })),
    );
    renderPath('/kyc?code=CODE&step=Ident');
    await waitFor(() => expect(mockClearParams).toHaveBeenCalledTimes(2), { timeout: 10000 });
    await settle();
    expect(layout().noPadding).toBe(false);
    expect(await screen.findByTestId('sumsub-sdk', undefined, { timeout: 10000 })).toBeInTheDocument();
  });
});

describe('KycEdit switch', () => {
  it.each([
    'ContactData',
    'PersonalData',
    'LegalEntity',
    'CommercialRegister',
    'NationalityData',
    'Recommendation',
    'SignatoryPower',
    'BeneficialOwner',
    'OperationalActivity',
    'FinancialData',
    'AdditionalDocuments',
    'ResidencePermit',
    'Statutes',
    'DfxApproval',
    'PaymentAgreement',
    'RecallAgreement',
    'PhoneChange',
    'AddressChange',
    'NameChange',
    'UnknownStep',
  ])('hits the %s case', async (name) => {
    await renderStep(name);
    expect(layout()).toMatchObject({ title: `step:${name}`, backButton: true });
  });

  it('renders the sole-proprietorship hint', async () => {
    await renderStep('SoleProprietorshipConfirmation');
    expect(
      await screen.findByText(/another document proving the existence of the business/, undefined, {
        timeout: 10000,
      }),
    ).toBeInTheDocument();
  });

  it.each([
    ['OwnerDirectory', 'DE', '11m3MkP0RALZFYRoxZNdY0SwVv8oN3Vl_gzXaIO_YIxY'],
    ['OwnerDirectory', 'FR', '1uRV6Z1D6FYmF6VQZLfXK8GniR7hf5a9phBRqGNYlqW4'],
    ['Authority', 'DE', '1Sqob5OAM93Uwni7U099XOXxztytXfN6i6upO9ymDgGw'],
    ['Authority', 'FR', '17H2f0gAlNpp8e_1aEE6jTbEHbQnoLgr821yWfaSElms'],
  ])('opens the %s %s template', async (name, language, id) => {
    mockSettings.language = { symbol: language };
    await renderStep(name);
    fireEvent.click(await screen.findByRole('button', { name: 'Document template' }, { timeout: 10000 }));
    expect(openSpy).toHaveBeenCalledWith(`https://docs.google.com/document/d/${id}/edit`, '_blank');
  });

  it.each([
    ['OwnerDirectory', '1ICxt-RZihMyiz486NMS4gEJZdgrZG_LVTuDiLMbzyC0'],
    ['Authority', '1PKk0XvX6v7wdcO-bjCVJXj56uuIlDToca6Zpzff_t6g'],
  ])('uses the English %s template as fallback', async (name, id) => {
    mockSettings.language = { symbol: 'ES' };
    await renderStep(name);
    fireEvent.click(await screen.findByRole('button', { name: 'Document template' }, { timeout: 10000 }));
    expect(openSpy).toHaveBeenCalledWith(`https://docs.google.com/document/d/${id}/edit`, '_blank');
  });

  it('switches Ident between manual and non-manual rendering', async () => {
    const manual = await renderStep('Ident', step('Ident', { type: 'Manual' }));
    expect(await screen.findByTestId('field-documentNumber', undefined, { timeout: 10000 })).toBeInTheDocument();
    manual.unmount();
    mockStartStep.mockResolvedValueOnce(
      session(step('Ident', { type: 'SumsubAuto', session: { url: 'token', type: 'Token' } })),
    );
    renderPath('/kyc?code=CODE&step=Ident');
    await waitFor(() => expect(mockClearParams).toHaveBeenCalledTimes(2), { timeout: 10000 });
    await settle();
    expect(await screen.findByTestId('sumsub-sdk', undefined, { timeout: 10000 })).toBeInTheDocument();
  });

  it('renders both editable statuses', async () => {
    const first = await renderStep('ContactData', step('ContactData', { status: 'NotStarted' }));
    expect(layout().title).toBe('step:ContactData');
    first.unmount();
    mockStartStep.mockResolvedValueOnce(session(step('ContactData', { status: 'InProgress' })));
    renderPath('/kyc?code=CODE&step=ContactData');
    await waitFor(() => expect(mockClearParams).toHaveBeenCalledTimes(2), { timeout: 10000 });
    await settle();
    expect(layout().title).toBe('step:ContactData');
  });
});
