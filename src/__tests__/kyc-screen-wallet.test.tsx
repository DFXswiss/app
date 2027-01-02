import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, MemoryRouterProps, Route, Routes } from 'react-router-dom';
import KycScreen from '../screens/kyc.screen';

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
    TAX_RESIDENCE: 'TaxResidence',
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
jest.mock('src/contexts/session-user.context', () => ({ useSessionUser: () => ({ refreshUser: mockRefreshUser }) }));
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
jest.mock('../hooks/layout-config.hook', () => ({
  useLayoutOptions: (value: unknown, enabled?: boolean) => mockLayout(value, enabled),
}));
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
// The form of the step TaxResidence (kyc-tax-residence.test.tsx tests the form itself): it saves the declaration with
// onDone and leaves with onBack, the two ways out the flow hands every step.
jest.mock('../components/kyc-tax-residence', () => ({
  KycTaxResidence: ({ code, step, onDone, onBack }: any) => (
    <div>
      <span data-testid="tax-residence-step">{`${code}:${step.session?.url}`}</span>
      <button type="button" onClick={onDone}>
        Save declaration
      </button>
      <button type="button" onClick={onBack}>
        Leave declaration
      </button>
    </div>
  ),
}));
// The app's two-factor screen, framed in place on the wallet page (tfa-screen-wallet.test.tsx tests the screen itself).
const mockTfaProps = jest.fn();
jest.mock('../screens/tfa.screen', () => ({
  __esModule: true,
  default: (props: { wallet?: { kycCode: string; onDone: () => void } }) => {
    mockTfaProps(props);
    return (
      <button type="button" onClick={props.wallet?.onDone}>
        Code verified
      </button>
    );
  },
}));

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

function tree(path: Entry) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              <KycScreen />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  );
}

const CODE_PROMPT =
  'This link belongs to a different account than the one you are signed in with. If you open the link, the data you enter is saved to that account.';

function renderPath(path: Entry) {
  return render(tree(path));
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

let openSpy: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  mockKycHelper.canRequestLimitIncrease = false;
  sessionStorage.removeItem('dfx.kyc.redirect');
  sessionStorage.removeItem('dfx.kyc.address');
  mockUser.user = undefined;
  mockSession.isLoggedIn = false;
  mockUser.isUserLoading = false;
  mockAuth.session = undefined;
  mockWallet.isInitialized = true;
  mockApp.isInitialized = true;
  mockApp.isWidget = false;
  mockApp.params = {};
  mockApp.redirectPath = undefined;
  mockParams.lang = 'EN';
  mockDevice.isMobile = false;
  mockSettings.language = { symbol: 'EN' };
  mockIsStepDone.mockImplementation((value: any) => value?.status === 'Completed');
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

// The KYC flow on the passkey wallet's page /wallet/kyc (wallet-kyc.tsx): the same flow as /kyc, inside the wallet.
const REDIRECT_URI = 'https://app.example/wallet/kyc?return=buy';
const mockOnDone = jest.fn();
// The wallet page's Back registration: the last handler the flow named, as the desk keeps it.
const mockSetBack = jest.fn();
function registeredBack(): (() => void) | undefined {
  const calls = mockSetBack.mock.calls;
  return calls.length ? (calls[calls.length - 1][0] as (() => void) | undefined) : undefined;
}

function walletTree(path: Entry) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              <KycScreen wallet={{ redirectUri: REDIRECT_URI, onDone: mockOnDone, setBack: mockSetBack }} />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  );
}

async function walletOverview(data: Record<string, any>, path: Entry = '/wallet/kyc?return=buy') {
  mockGetKycInfo.mockResolvedValueOnce(data);
  const rendered = render(walletTree(path));
  await screen.findByTestId('kyc-status', undefined, { timeout: 10000 });
  await settle();
  return rendered;
}

describe('KycScreen on the wallet page', () => {
  beforeEach(() => {
    mockOnDone.mockReset();
    mockSession.isLoggedIn = true;
    mockUser.user = { kyc: { hash: 'WALLET' }, activeAddress: { address: 'bcrt1-wallet' } };
  });

  it('follows the wallet session only: no code or address from the URL, no sign-in guard, no app layout', async () => {
    mockApp.params = { address: 'bcrt1-other' };
    sessionStorage.setItem('dfx.kyc.redirect', '/kyc?address=bcrt1-stored');
    await walletOverview(info({ kycSteps: [step('ContactData', { status: 'NotStarted' })] }), {
      pathname: '/wallet/kyc',
      search: '?return=buy&code=OTHER&address=bcrt1-other',
    });

    expect(mockGetKycInfo).toHaveBeenCalledWith('WALLET');
    expect(mockGetKycInfo).not.toHaveBeenCalledWith('OTHER');
    expect(screen.queryByText(CODE_PROMPT)).not.toBeInTheDocument();
    expect(screen.queryByText(/This page was opened for wallet/)).not.toBeInTheDocument();
    expect(mockGuard).toHaveBeenCalledWith('/login', false);
    expect(mockGuard).not.toHaveBeenCalledWith('/login', true);
    expect(mockClearParams).not.toHaveBeenCalledWith(['address']);
    expect(sessionStorage.getItem('dfx.kyc.address')).toBeNull();
    // every layout call of the flow is switched off: the wallet page frames it with its own header and Back
    expect(mockLayout.mock.calls.length).toBeGreaterThan(0);
    for (const call of mockLayout.mock.calls) expect(call[1]).toBe(false);
    expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument();
  });

  it('keeps the frame of a pending identity out of the app layout too', async () => {
    mockWallet.isInitialized = false;
    render(walletTree('/wallet/kyc?return=buy'));
    expect(await screen.findByTestId('loading-spinner', undefined, { timeout: 10000 })).toBeInTheDocument();
    for (const call of mockLayout.mock.calls) expect(call[1]).toBe(false);
  });

  it('sends the wallet page as the return page of the confirmation mail', async () => {
    mockStartStep.mockResolvedValueOnce(session(step('ContactData')));
    mockKyc.setContactData.mockResolvedValueOnce({ status: 'Failed', reason: 'AccountMergeRequested' });
    render(walletTree('/wallet/kyc?return=buy&step=ContactData'));
    // a step from the URL is confirmed first, as on the app page
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }, { timeout: 10000 }));
    await screen.findByTestId('field-mail', undefined, { timeout: 10000 });
    await settle();

    fireEvent.submit(screen.getByTestId('field-mail').closest('form') as HTMLFormElement);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));

    await waitFor(() =>
      expect(mockKyc.setContactData).toHaveBeenCalledWith('WALLET', 'step-url', { redirectUri: REDIRECT_URI }),
    );
    // the mail hint stays on the page; OK reads the state again in place
    expect(
      await screen.findByText(/We have just sent you an email/, undefined, { timeout: 10000 }),
    ).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('shows the two-factor step in place instead of opening the app page /2fa, and continues after the code', async () => {
    await walletOverview(info({ kycSteps: [step('PersonalData', { status: 'NotStarted' })] }));
    mockContinueKyc.mockRejectedValueOnce({ code: 'TFA_REQUIRED', message: 'tfa' });
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));

    expect(await screen.findByTestId('wallet-kyc-tfa', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(mockTfaProps).toHaveBeenLastCalledWith({ wallet: expect.objectContaining({ kycCode: 'WALLET' }) });
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockApp.setParams).not.toHaveBeenCalledWith({ autoStart: 'true' });
    // the wallet page's Back leaves the two-factor step for the overview
    expect(registeredBack()).toBeDefined();

    const continues = mockContinueKyc.mock.calls.length;
    mockContinueKyc.mockResolvedValueOnce(session(step('PersonalData'), { kycSteps: [step('PersonalData')] }));
    fireEvent.click(screen.getByRole('button', { name: 'Code verified' }));
    await waitFor(() => expect(mockContinueKyc.mock.calls.length).toBe(continues + 1));
    await waitFor(() => expect(screen.queryByTestId('wallet-kyc-tfa')).not.toBeInTheDocument());
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('leaves the two-factor step with the wallet page Back for the overview', async () => {
    await walletOverview(info({ kycSteps: [step('PersonalData', { status: 'NotStarted' })] }));
    mockContinueKyc.mockRejectedValueOnce({ code: 'TFA_REQUIRED', message: 'tfa' });
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await screen.findByTestId('wallet-kyc-tfa', undefined, { timeout: 10000 });

    await act(async () => registeredBack()?.());
    expect(screen.queryByTestId('wallet-kyc-tfa')).not.toBeInTheDocument();
    expect(screen.getByTestId('kyc-status')).toBeInTheDocument();
  });

  it('ignores a verification that ends after Back left the two-factor step', async () => {
    await walletOverview(info({ kycSteps: [step('PersonalData', { status: 'NotStarted' })] }));
    mockContinueKyc.mockRejectedValueOnce({ code: 'TFA_REQUIRED', message: 'tfa' });
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await screen.findByTestId('wallet-kyc-tfa', undefined, { timeout: 10000 });
    // the handback of the two-factor screen, called once its pending verification ends
    const lateDone = mockTfaProps.mock.calls[mockTfaProps.mock.calls.length - 1][0].wallet.onDone as () => void;
    const continues = mockContinueKyc.mock.calls.length;

    await act(async () => registeredBack()?.());
    expect(screen.queryByTestId('wallet-kyc-tfa')).not.toBeInTheDocument();
    await act(async () => lateDone());
    await settle();

    expect(mockContinueKyc.mock.calls.length).toBe(continues);
    expect(screen.queryByTestId('wallet-kyc-tfa')).not.toBeInTheDocument();
    expect(screen.getByTestId('kyc-status')).toBeInTheDocument();
    expect(registeredBack()).toBeUndefined();
  });

  it('leaves the consent of a client with Back for the overview, and the page without granting it', async () => {
    const complete = info({ kycLevel: 50, kycSteps: [step('ContactData', { status: 'Completed' })], kycClients: [] });
    // every read answers a new object, as the API does, so a reload runs the consent check again
    mockGetKycInfo.mockImplementation(() => Promise.resolve({ ...complete }));
    render(walletTree('/wallet/kyc?return=buy&client=Partner'));
    expect(
      await screen.findByText('I hereby authorize DFX to transfer my KYC data to Partner.', undefined, {
        timeout: 10000,
      }),
    ).toBeInTheDocument();
    expect(registeredBack()).toBeDefined();

    const reads = mockGetKycInfo.mock.calls.length;
    await act(async () => registeredBack()?.());
    await waitFor(() => expect(mockGetKycInfo.mock.calls.length).toBeGreaterThan(reads));
    await settle();

    // the reload with the unchanged client parameter does not open the consent again
    expect(screen.queryByText(/I hereby authorize DFX/)).not.toBeInTheDocument();
    expect(screen.getByTestId('kyc-status')).toBeInTheDocument();
    // no inner way back is left: the wallet page's Back leaves the page
    expect(registeredBack()).toBeUndefined();
    expect(mockAddTransferClient).not.toHaveBeenCalled();
    expect(mockOnDone).not.toHaveBeenCalled();
  });

  it('ends the DFX session of a merged account without leaving the page, so the wallet signs in again', async () => {
    mockGetKycInfo.mockRejectedValueOnce({ statusCode: 401, switchToCode: 'MERGED', message: 'switch' });
    render(walletTree('/wallet/kyc?return=buy'));
    await waitFor(() => expect(mockLogout).toHaveBeenCalled(), { timeout: 10000 });
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockApp.setRedirectPath).not.toHaveBeenCalled();
  });

  it('returns to the wallet page once the last open step is done', async () => {
    await walletOverview(info({ kycSteps: [step('ContactData', { status: 'NotStarted' })] }));
    expect(mockOnDone).not.toHaveBeenCalled();

    mockContinueKyc.mockResolvedValueOnce(
      session(undefined, { kycSteps: [step('ContactData', { status: 'Completed' })] }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(mockOnDone).toHaveBeenCalledTimes(1), { timeout: 10000 });
  });

  it('stays on a status that is complete already and offers Continue, but no limit request', async () => {
    // also where the API would allow the request: it is a support issue of the main app
    mockKycHelper.canRequestLimitIncrease = true;
    await walletOverview(info({ kycLevel: 50, kycSteps: [step('ContactData', { status: 'Completed' })] }));
    expect(mockOnDone).not.toHaveBeenCalled();
    expect(screen.getByTestId('kyc-status')).toHaveAttribute('data-has-limit-increase', 'false');

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(mockOnDone).toHaveBeenCalledTimes(1);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  // The page offers no limit request, so a user that does not allow it is not asked for again.
  it('asks for no fresh user after the last step', async () => {
    await walletOverview(info({ kycLevel: 50, kycSteps: [step('ContactData', { status: 'Completed' })] }));
    expect(mockRefreshUser).not.toHaveBeenCalled();
    expect(mockReloadUser).not.toHaveBeenCalled();
  });

  it('names its inner way back to the wallet page: a step and the mail hint go back to the overview', async () => {
    await walletOverview(info({ kycSteps: [step('ContactData', { status: 'NotStarted' })] }));
    // the overview has no inner way back: the wallet page's Back leaves the page
    expect(registeredBack()).toBeUndefined();

    const started = { kycSteps: [step('ContactData')] };
    mockContinueKyc.mockResolvedValueOnce(session(step('ContactData'), started));
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await screen.findByTestId('field-mail', undefined, { timeout: 10000 });
    const back = registeredBack();
    expect(back).toBeDefined();
    await act(async () => back?.());
    expect(await screen.findByTestId('kyc-status', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(registeredBack()).toBeUndefined();

    // the mail hint: its way back reads the state again in place
    // the started step makes the overview offer Continue, and the verification is not complete
    expect(mockOnDone).not.toHaveBeenCalled();
    mockContinueKyc.mockResolvedValueOnce(session(step('ContactData'), started));
    mockKyc.setContactData.mockResolvedValueOnce({ status: 'Failed', reason: 'AccountMergeRequested' });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.submit((await screen.findByTestId('field-mail')).closest('form') as HTMLFormElement);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await screen.findByText(/We have just sent you an email/, undefined, { timeout: 10000 });
    const reads = mockGetKycInfo.mock.calls.length;
    await act(async () => registeredBack()?.());
    await waitFor(() => expect(mockGetKycInfo.mock.calls.length).toBeGreaterThan(reads));
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('removes its inner way back when it leaves the wallet page', async () => {
    mockStartStep.mockResolvedValueOnce(session(step('ContactData')));
    const view = render(walletTree('/wallet/kyc?return=buy&step=ContactData'));
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }, { timeout: 10000 }));
    await screen.findByTestId('field-mail', undefined, { timeout: 10000 });
    expect(registeredBack()).toBeDefined();
    view.unmount();
    expect(registeredBack()).toBeUndefined();
  });

  it('keeps the limit increase while steps are open', async () => {
    await walletOverview(info({ kycSteps: [step('ContactData', { status: 'NotStarted' })] }));
    expect(screen.getByTestId('kyc-status')).toHaveAttribute('data-has-limit-increase', 'true');
  });

  it('never follows a partner return page of the URL', async () => {
    await walletOverview(info({ kycSteps: [step('ContactData', { status: 'Completed' })] }), {
      pathname: '/wallet/kyc',
      search: `?return=buy&kyc-redirect=${encodeURIComponent('https://shares.realunit.ch/done')}`,
    });
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('shows the change notice of the financial data as text without the link into the main app', async () => {
    mockKyc.getFinancialData.mockResolvedValueOnce({
      questions: [
        {
          key: 'notification_of_changes',
          title: 'Changes',
          description: 'Before app.dfx.swiss/support/issue after',
          type: 'Confirmation',
          options: [{ key: 'accepted', text: 'Accepted' }],
        },
      ],
      responses: [],
    });
    mockStartStep.mockResolvedValueOnce(session(step('FinancialData')));
    render(walletTree('/wallet/kyc?return=buy&step=FinancialData'));
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }, { timeout: 10000 }));

    // one plain text node, no anchor around the address
    expect(
      await screen.findByText('Before app.dfx.swiss/support/issue after', undefined, { timeout: 10000 }),
    ).toBeInTheDocument();
    expect(document.querySelector('a')).toBeNull();
  });

  // The step TaxResidence (DFXswiss/app#2038), which the API hands out only while its switch kycTaxResidence is on.
  describe('the step TaxResidence', () => {
    const open = { kycSteps: [step('TaxResidence')] };

    async function startTaxResidence() {
      await walletOverview(info({ kycSteps: [step('TaxResidence', { status: 'NotStarted' })] }));
      mockContinueKyc.mockResolvedValueOnce(session(step('TaxResidence'), open));
      fireEvent.click(screen.getByRole('button', { name: 'Start' }));
      return screen.findByTestId('tax-residence-step', undefined, { timeout: 10000 });
    }

    it('shows its form inside the page, with the code of the wallet account and the way back of a step', async () => {
      expect(await startTaxResidence()).toHaveTextContent('WALLET:step-url');
      expect(registeredBack()).toBeDefined();
      for (const call of mockLayout.mock.calls) expect(call[1]).toBe(false);
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('completes inside the page and returns to the wallet page once it was the last open step', async () => {
      await startTaxResidence();
      mockContinueKyc.mockResolvedValueOnce(
        session(undefined, { kycSteps: [step('TaxResidence', { status: 'Completed' })] }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Save declaration' }));

      await waitFor(() => expect(mockOnDone).toHaveBeenCalledTimes(1), { timeout: 10000 });
      expect(mockContinueKyc).toHaveBeenLastCalledWith('WALLET');
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(mockApp.setParams).not.toHaveBeenCalledWith({ autoStart: 'true' });
      expect(openSpy).not.toHaveBeenCalled();
    });

    it('goes on with the next open step inside the page after the declaration', async () => {
      await startTaxResidence();
      mockContinueKyc.mockResolvedValueOnce(
        session(step('FinancialData'), {
          kycSteps: [step('TaxResidence', { status: 'Completed' }), step('FinancialData')],
        }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Save declaration' }));

      await waitFor(() => expect(screen.queryByTestId('tax-residence-step')).not.toBeInTheDocument(), {
        timeout: 10000,
      });
      expect(mockOnDone).not.toHaveBeenCalled();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('leaves the form for the overview with the wallet page Back and with its own way back', async () => {
      await startTaxResidence();
      await act(async () => registeredBack()?.());
      expect(screen.queryByTestId('tax-residence-step')).not.toBeInTheDocument();
      expect(await screen.findByTestId('kyc-status', undefined, { timeout: 10000 })).toBeInTheDocument();
      expect(registeredBack()).toBeUndefined();

      mockContinueKyc.mockResolvedValueOnce(session(step('TaxResidence'), open));
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      await screen.findByTestId('tax-residence-step', undefined, { timeout: 10000 });
      // the step stays open on the API's side
      mockGetKycInfo.mockResolvedValue(info(open));
      const reads = mockGetKycInfo.mock.calls.length;
      fireEvent.click(screen.getByRole('button', { name: 'Leave declaration' }));
      await waitFor(() => expect(mockGetKycInfo.mock.calls.length).toBeGreaterThan(reads));
      expect(await screen.findByTestId('kyc-status', undefined, { timeout: 10000 })).toBeInTheDocument();
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(mockOnDone).not.toHaveBeenCalled();
    });
  });
});

describe('KycScreen on the app page keeps its exits', () => {
  it('still links the change notice of the financial data to the support issue', async () => {
    mockSession.isLoggedIn = true;
    mockUser.user = { kyc: { hash: 'USER' } };
    mockKyc.getFinancialData.mockResolvedValueOnce({
      questions: [
        {
          key: 'notification_of_changes',
          title: 'Changes',
          description: 'Before app.dfx.swiss/support/issue after',
          type: 'Confirmation',
          options: [{ key: 'accepted', text: 'Accepted' }],
        },
      ],
      responses: [],
    });
    mockStartStep.mockResolvedValueOnce(session(step('FinancialData')));
    render(
      <MemoryRouter initialEntries={[{ pathname: '/kyc', search: '?step=FinancialData', state: null }]}>
        <Routes>
          <Route path="*" element={<KycScreen />} />
        </Routes>
      </MemoryRouter>,
    );
    // a signed-in user confirms a step from the URL first
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }, { timeout: 10000 }));
    const link = await screen.findByText('app.dfx.swiss/support/issue', { selector: 'a' }, { timeout: 10000 });
    fireEvent.click(link);
    expect(openSpy).toHaveBeenCalledWith('/support/issue', '_blank');
  });

  it('still opens the consent of a client again after Back', async () => {
    mockSession.isLoggedIn = true;
    mockUser.user = { kyc: { hash: 'USER' } };
    const complete = info({ kycLevel: 50, kycSteps: [step('ContactData', { status: 'Completed' })], kycClients: [] });
    // every read answers a new object, as the API does, so a reload runs the consent check again
    mockGetKycInfo.mockImplementation(() => Promise.resolve({ ...complete }));
    renderPath('/kyc?client=Partner');
    await screen.findByText('I hereby authorize DFX to transfer my KYC data to Partner.', undefined, {
      timeout: 10000,
    });

    const back = mockLayout.mock.calls[mockLayout.mock.calls.length - 1][0].onBack as () => void;
    const reads = mockGetKycInfo.mock.calls.length;
    await act(async () => back());
    await waitFor(() => expect(mockGetKycInfo.mock.calls.length).toBeGreaterThan(reads));
    expect(
      await screen.findByText('I hereby authorize DFX to transfer my KYC data to Partner.', undefined, {
        timeout: 10000,
      }),
    ).toBeInTheDocument();
  });

  it('still opens the app page /2fa', async () => {
    mockSession.isLoggedIn = true;
    mockUser.user = { kyc: { hash: 'USER' } };
    await overview(info({ kycSteps: [step('PersonalData', { status: 'NotStarted' })] }), '/kyc');
    mockContinueKyc.mockRejectedValueOnce({ code: 'TFA_REQUIRED', message: 'tfa' });
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/2fa', { setRedirect: true }), {
      timeout: 10000,
    });
    expect(screen.queryByTestId('wallet-kyc-tfa')).not.toBeInTheDocument();
    for (const call of mockLayout.mock.calls) expect(call[1]).not.toBe(false);
  });
});
