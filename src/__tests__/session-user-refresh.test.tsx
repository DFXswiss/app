// Which user the customer KYC gates read when several answers are on their way, with the real SessionUserProvider,
// useCustomerUser, useKycHelper and the real screens on top of a small copy of the SDK's user context: reloadUser has no
// order (the last answer wins), tells no failure, and switches one loading flag, as in the SDK. Every GET of the user is
// settled by the test, so the order of the answers is its choice.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ReactNode, useState, type JSX } from 'react';
import { MemoryRouter } from 'react-router-dom';

interface MockUser {
  accountId: number;
  kyc: { hash: string; level: number };
  tradingLimit: { limit: number; period: string };
  activeAddress: { address: string };
  capabilities: object;
}

const mockFetches: { resolve: (user: MockUser) => void; reject: (reason: Error) => void }[] = [];
const mockGetUser = jest.fn();
const mockGetKycInfo = jest.fn();
const mockStartStep = jest.fn();
const mockKyc = { getKycInfo: mockGetKycInfo, startStep: mockStartStep };
const mockUserApi = { getUser: mockGetUser };
const mockSession = { isLoggedIn: true, isInitialized: true, logout: () => undefined };
const mockAuth: Record<number, object> = {
  1: { session: { address: 'address', account: 1, role: 'User' } },
  2: { session: { address: 'address', account: 2, role: 'User' } },
  // another address of account 1
  3: { session: { address: 'other address', account: 1, role: 'User' } },
};
const mockSdk = {
  account: 1,
  user: undefined as MockUser | undefined,
  isUserLoading: false,
  loads: 0,
  listeners: new Set<() => void>(),
  set(change: object) {
    Object.assign(mockSdk, change);
    mockSdk.listeners.forEach((listener) => listener());
  },
  // as in the SDK: resolves at once, the last answer wins, a failure shows nowhere
  async reloadUser() {
    mockSdk.loads++;
    mockSdk.set({ isUserLoading: true });
    mockGetUser()
      .then((user: MockUser) => mockSdk.set({ user }))
      .catch(() => undefined)
      .finally(() => mockSdk.set({ isUserLoading: false }));
  },
};

jest.mock('@dfx.swiss/react', () => {
  const { useEffect, useReducer } = jest.requireActual('react');
  // the SDK ships ES modules that Jest does not transform: every member of an enum is its own name
  const names = new Proxy({}, { get: (_target, name) => name });
  const enums = [
    'AccountType',
    'Blockchain',
    'DocumentType',
    'GenderType',
    'GoodsCategory',
    'GoodsType',
    'KycStepName',
    'KycStepReason',
    'KycStepStatus',
    'KycStepType',
    'LegalEntity',
    'LimitPeriod',
    'MerchantCategory',
    'QuestionType',
    'SignatoryPower',
    'StoreType',
    'SupportIssueType',
    'TransactionError',
    'TransactionType',
    'UrlType',
  ];
  return {
    ...Object.fromEntries(enums.map((name) => [name, names])),
    KycLevel: { Completed: 50 },
    KycStepCancelable: [],
    Utils: { formatAmount: (amount: number) => `${amount}` },
    Validations: { Required: {}, Phone: {}, Mail: {}, Custom: (validate: unknown) => ({ validate }) },
    isStepDone: (step: { status: string }) => ['COMPLETED', 'IN_REVIEW', 'ON_HOLD'].includes(step.status),
    // as in the SDK: the same objects until something changes, so no effect runs for a mere render
    useAuthContext: () => mockAuth[mockSdk.account],
    useSessionContext: () => mockSession,
    useKyc: () => mockKyc,
    useUser: () => mockUserApi,
    useUserContext: () => {
      const [, update] = useReducer((count: number) => count + 1, 0);
      useEffect(() => {
        mockSdk.listeners.add(update);
        return () => mockSdk.listeners.delete(update);
      }, []);
      return { user: mockSdk.user, isUserLoading: mockSdk.isUserLoading, reloadUser: mockSdk.reloadUser };
    },
  };
});
jest.mock('@dfx.swiss/react-components', () => {
  const names = new Proxy({}, { get: (_target, name) => name });
  const box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const button = ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button onClick={onClick}>{label}</button>
  );
  return {
    AlignContent: names,
    IconColor: names,
    IconSize: names,
    IconVariant: names,
    SpinnerSize: names,
    StyledButtonColor: names,
    StyledButtonWidth: names,
    StyledButton: button,
    StyledLink: button,
    StyledIconButton: ({ onClick }: { onClick: () => void }) => (
      <button aria-label="Increase limit" onClick={onClick} />
    ),
    StyledDataTable: box,
    StyledDataTableExpandableRow: box,
    StyledDataTableRow: box,
    StyledInfoText: box,
    StyledVerticalStack: box,
    StyledLoadingSpinner: () => <div data-testid="spinner" />,
  };
});
jest.mock('@sumsub/websdk-react', () => () => null);
jest.mock('react-i18next', () => ({ Trans: ({ children }: { children?: ReactNode }) => <span>{children}</span> }));
jest.mock('../App', () => ({ Service: { BUY: 'buy', SELL: 'sell', SWAP: 'swap', CONNECT: 'connect' } }));
jest.mock('../components/home/wallet/custody-assets', () => ({ CustodyAssets: [] }));
// The passkey wallet inside the home screen: its page /wallet/kyc is the KYC screen in its wallet mode.
jest.mock('../components/home/connect-wrapper', () => ({
  ConnectWrapper: () => {
    const Kyc = jest.requireActual('../screens/kyc.screen').default;
    return <Kyc wallet={mockWalletPage} />;
  },
}));
const mockLayout = { rootRef: { current: null } };
const mockResize = { current: null };
// The wallet of the home screen with its one page; the callbacks are as stable as in the real one.
const mockWalletPage = { redirectUri: 'https://app.example/wallet/kyc', onDone: jest.fn(), setBack: jest.fn() };
jest.mock('../contexts/layout.context', () => ({ useLayoutContext: () => mockLayout }));
jest.mock('../hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
jest.mock('../hooks/guard.hook', () => ({ useUserGuard: () => undefined }));
jest.mock('../hooks/resize-observer.hook', () => ({ useResizeObserver: () => mockResize }));
const mockHandling = {
  isInitialized: true,
  hasSession: true,
  canClose: false,
  isEmbedded: false,
  params: {},
  setParams: () => undefined,
  closeServices: () => undefined,
  setRedirectPath: () => undefined,
};
jest.mock('../contexts/app-handling.context', () => ({
  CloseType: { CANCEL: 'cancel' },
  useAppHandlingContext: () => mockHandling,
}));
const mockParams = { lang: 'EN', setParams: () => undefined };
jest.mock('../hooks/app-params.hook', () => ({ useAppParams: () => mockParams }));
const mockSettings = {
  language: { symbol: 'EN' },
  // only the limit of a quote error hint is filled in; every other text stays its key
  translate: (_namespace: string, text: string, values?: { limit?: string }) =>
    values?.limit !== undefined ? text.replace('{{limit}}', values.limit) : text,
  changeLanguage: () => undefined,
};
jest.mock('../hooks/report-displayed-error.hook', () => ({ useReportDisplayedError: () => undefined }));
jest.mock('../contexts/settings.context', () => ({ useSettingsContext: () => mockSettings }));
const mockWallet = { isInitialized: true, activeWallet: undefined };
jest.mock('../contexts/wallet.context', () => ({
  WalletType: { PASSKEY: 'Passkey', MAIL: 'Mail', ADDRESS: 'Address', META_MASK: 'MetaMask' },
  supportsBlockchain: () => true,
  useWalletContext: () => mockWallet,
}));

import { AlreadyVerifiedLink } from '../components/already-verified-link';
import { KycStatus } from '../components/kyc-status';
import { QuoteErrorHint } from '../components/quote-error-hint';
import { RETRY_DELAYS_MS, SessionUserProvider } from '../contexts/session-user.context';
import HomeScreen from '../screens/home.screen';
import KycScreen from '../screens/kyc.screen';

function user(isLimitOffered: boolean, accountId = 1, canLinkVerifiedAccount = false): MockUser {
  return {
    accountId,
    kyc: { hash: `CODE-${accountId}`, level: 30 },
    tradingLimit: { limit: 1000, period: 'DAY' },
    activeAddress: { address: 'address' },
    capabilities: { requestLimitIncrease: { available: isLimitOffered }, canLinkVerifiedAccount },
  };
}

function kycInfo(kycLevel: number, status = 'COMPLETED') {
  return {
    kycLevel,
    kycSteps: [{ name: 'IDENT', status }],
    kycClients: [],
    language: { symbol: 'EN' },
    tradingLimit: { limit: 1000, period: 'DAY' },
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

async function answer(index: number, value: MockUser): Promise<void> {
  await act(async () => mockFetches[index].resolve(value));
  await settle();
}

async function fail(index: number): Promise<void> {
  await act(async () => mockFetches[index].reject(new Error('unavailable')));
  await settle();
}

// The app keeps the provider for its whole life, while the pages below it come and go.
function App({ children }: { children: ReactNode }): JSX.Element {
  const [isOpen, setIsOpen] = useState(true);
  return (
    <SessionUserProvider>
      <button onClick={() => setIsOpen((open) => !open)}>toggle page</button>
      {isOpen && children}
    </SessionUserProvider>
  );
}

function open(page: JSX.Element, path = '/'): void {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App>{page}</App>
    </MemoryRouter>,
  );
}

// A login: the provider and the SDK both load the user, the SDK's answer first, and both answers still deny the limit
// request. The other order: 'the SDK gets its first user while the refresh runs'.
async function login(page: JSX.Element, path = '/'): Promise<void> {
  open(page, path);
  await act(async () => mockSdk.set({ user: user(false) }));
  await settle();
  await answer(0, user(false));
}

async function visitAgain(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'toggle page' }));
  fireEvent.click(screen.getByRole('button', { name: 'toggle page' }));
  await settle();
}

const offersLimit = () => screen.queryByRole('button', { name: 'Increase limit' }) !== null;

beforeEach(() => {
  mockFetches.length = 0;
  mockSdk.listeners.clear();
  Object.assign(mockSdk, { account: 1, user: undefined, isUserLoading: false, loads: 0 });
  mockGetUser.mockReset().mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        mockFetches.push({ resolve, reject });
      }),
  );
  mockGetKycInfo.mockReset().mockImplementation(async () => kycInfo(50));
  mockStartStep.mockReset();
});

describe('the KYC status', () => {
  it('keeps the granted limit request when an older user answer arrives last', async () => {
    // the SDK's own load starts first, the KYC info completes the KYC while it still runs
    let answerKyc: (info: object) => void = () => undefined;
    mockGetKycInfo.mockImplementationOnce(() => new Promise((resolve) => (answerKyc = resolve)));
    await login(<KycStatus />);
    await act(async () => mockSdk.reloadUser());
    await act(async () => answerKyc(kycInfo(50)));
    await settle();
    expect(mockFetches).toHaveLength(3);
    expect(offersLimit()).toBe(false);

    // the grant of the newer answer waits while the SDK's own load still runs
    await answer(2, user(true));
    expect(offersLimit()).toBe(false);

    // The older answer replaces the SDK's user. Its age is unknown, so the grant is disputed until the load this starts
    // has answered; that load carries the mounted KYC answer, so its answer confirms it in the same view, and the grant
    // stays on the visits after it without another load.
    await answer(1, user(false));
    expect(offersLimit()).toBe(false);
    expect(mockFetches).toHaveLength(4);
    await answer(3, user(true));
    expect(offersLimit()).toBe(true);

    await visitAgain();
    expect(offersLimit()).toBe(true);
    expect(mockFetches).toHaveLength(4);
  });

  // The load of the dispute fails: the mounted KYC status grants nothing, and a try of the dispute, at once when the
  // browser is online again, confirms the KYC answer in the same view.
  it('grants in the same view once a try of a failed dispute answers', async () => {
    let answerKyc: (info: object) => void = () => undefined;
    mockGetKycInfo.mockImplementationOnce(() => new Promise((resolve) => (answerKyc = resolve)));
    await login(<KycStatus />);
    await act(async () => mockSdk.reloadUser());
    await act(async () => answerKyc(kycInfo(50)));
    await settle();
    await answer(2, user(true));
    await answer(1, user(false));
    await fail(3);
    expect(offersLimit()).toBe(false);

    await act(async () => window.dispatchEvent(new Event('online')));
    await settle();
    expect(mockFetches).toHaveLength(5);
    expect(offersLimit()).toBe(false);
    await answer(4, user(true));
    expect(offersLimit()).toBe(true);
  });

  // A grant, then a denial of the SDK, then a failed load: the old grant does not come back by itself, and the next
  // visit loads the user again.
  it('does not go back to a disputed grant when the load after the denial fails', async () => {
    let answerKyc: (info: object) => void = () => undefined;
    mockGetKycInfo.mockImplementationOnce(() => new Promise((resolve) => (answerKyc = resolve)));
    await login(<KycStatus />);
    await act(async () => mockSdk.reloadUser());
    await act(async () => answerKyc(kycInfo(50)));
    await settle();
    // the grant of the newer answer waits while the SDK's own load still runs
    await answer(2, user(true));
    expect(offersLimit()).toBe(false);

    await answer(1, user(false));
    expect(mockFetches).toHaveLength(4);
    await fail(3);
    expect(offersLimit()).toBe(false);
    await settle();
    expect(mockFetches).toHaveLength(4);

    await visitAgain();
    expect(mockFetches).toHaveLength(5);
    expect(offersLimit()).toBe(false);
    await answer(4, user(true));
    expect(offersLimit()).toBe(true);
  });

  // The inverse order of the first case: the SDK's own load starts first, the provider's refresh answers after it with a
  // denial, and the older load of the SDK returns a grant last. Neither answer is known to be the newest, so nothing is
  // granted until a load that started after the SDK's answer has answered; a failed load keeps it that way.
  it('grants nothing when an older grant of the SDK arrives after a newer denial, also after a failed reload', async () => {
    let answerKyc: (info: object) => void = () => undefined;
    mockGetKycInfo.mockImplementationOnce(() => new Promise((resolve) => (answerKyc = resolve)));
    await login(<KycStatus />);
    await act(async () => mockSdk.reloadUser());
    await act(async () => answerKyc(kycInfo(50)));
    await settle();
    expect(mockFetches).toHaveLength(3);

    await answer(2, user(false));
    expect(offersLimit()).toBe(false);
    await answer(1, user(true));
    expect(mockSdk.user?.capabilities).toEqual({
      requestLimitIncrease: { available: true },
      canLinkVerifiedAccount: false,
    });
    expect(mockFetches).toHaveLength(4);
    expect(offersLimit()).toBe(false);

    await fail(3);
    expect(offersLimit()).toBe(false);

    await visitAgain();
    expect(mockFetches).toHaveLength(5);
    await answer(4, user(false));
    expect(offersLimit()).toBe(false);
  });

  // A downgrade: the user known so far grants the limit request, the KYC info read now is level 30 with a step back in
  // review. The grant is withheld while the user is loaded again and after that load failed; the fresh user decides.
  it('withholds a grant that a fresh downgraded KYC info contradicts until a fresh user answered', async () => {
    mockGetKycInfo.mockImplementation(async () => kycInfo(30, 'IN_REVIEW'));
    open(<KycStatus />);
    await act(async () => mockSdk.set({ user: user(true) }));
    await settle();
    await answer(0, user(true));
    expect(mockFetches).toHaveLength(2);
    expect(offersLimit()).toBe(false);

    await fail(1);
    expect(offersLimit()).toBe(false);
    expect(mockFetches).toHaveLength(2);

    await visitAgain();
    expect(mockFetches).toHaveLength(3);
    await answer(2, user(false));
    expect(offersLimit()).toBe(false);
    await visitAgain();
    expect(mockFetches).toHaveLength(3);
    expect(offersLimit()).toBe(false);
  });

  it('offers the limit request of the downgraded KYC info once the fresh user still grants it', async () => {
    mockGetKycInfo.mockImplementation(async () => kycInfo(30, 'IN_REVIEW'));
    await login(<KycStatus />);
    await answer(1, user(true));
    expect(offersLimit()).toBe(true);
    await visitAgain();
    expect(offersLimit()).toBe(true);
    expect(mockFetches).toHaveLength(2);
  });

  it('loads the user once per KYC answer, and on the next visit again after a failed load', async () => {
    await login(<KycStatus />);
    expect(mockFetches).toHaveLength(2);
    await fail(1);
    expect(mockFetches).toHaveLength(2);

    await visitAgain();
    expect(mockFetches).toHaveLength(3);
    await answer(2, user(false));
    expect(offersLimit()).toBe(false);
    await visitAgain();
    expect(mockFetches).toHaveLength(3);
  });

  // The load of the mounted KYC answer failed: the same view asks again once the wait is over, without a new visit.
  it('asks again for the mounted KYC answer after a failed load once the wait is over', async () => {
    await login(<KycStatus />);
    await fail(1);
    expect(mockFetches).toHaveLength(2);

    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[0])));
    await settle();
    expect(mockFetches).toHaveLength(3);
    expect(offersLimit()).toBe(false);
    await answer(2, user(true));
    expect(offersLimit()).toBe(true);
  });

  it.each([
    ['the browser is online again', () => window.dispatchEvent(new Event('online'))],
    ['the page is visible again', () => document.dispatchEvent(new Event('visibilitychange'))],
  ])('asks again for the mounted KYC answer after a failed load at once when %s', async (_, event) => {
    await login(<KycStatus />);
    await fail(1);
    await act(async () => event());
    await settle();
    expect(mockFetches).toHaveLength(3);
    await answer(2, user(true));
    expect(offersLimit()).toBe(true);
  });

  // The SDK has its user, the KYC is complete, and the refresh fails while the first load of the provider still runs; that
  // slower first load then answers with a grant. The failed reason counts as not loaded, and the answer changes the
  // handed-out user: the same view asks again at once, and the answer of that load offers the limit request.
  it('asks again for the KYC answer after its refresh failed and the slower first load answered', async () => {
    mockSdk.user = user(false);
    open(<KycStatus />);
    await settle();
    expect(mockFetches).toHaveLength(2);
    await fail(1);
    await answer(0, user(true));
    expect(offersLimit()).toBe(false);
    expect(mockFetches).toHaveLength(3);

    await answer(2, user(true));
    expect(offersLimit()).toBe(true);
  });

  // Another address of the same account: the session changes, the mounted KYC answer and its need do not. The KYC status
  // asks again for the new session, and the load of that session confirms the answer; before it and after a failed one
  // nothing is granted.
  it.each([
    ['answers', true],
    ['fails', false],
  ])(
    'asks again for the mounted KYC answer after a switch to another address, granting once that load %s',
    async (_, ok) => {
      await login(<KycStatus />);
      await answer(1, user(true));
      expect(offersLimit()).toBe(true);

      await act(async () => mockSdk.set({ account: 3 }));
      await settle();
      expect(mockFetches).toHaveLength(3);
      expect(offersLimit()).toBe(false);

      await (ok ? answer(2, user(true)) : fail(2));
      expect(offersLimit()).toBe(ok);
      await settle();
      expect(mockFetches).toHaveLength(3);
    },
  );

  // The account screen mounts KycStatus again while the refresh runs: the new one starts no second load and shows the
  // answer of the running load, also after a later visit.
  it('keeps one refresh when its parent mounts it again during the reload, and shows the answer of that refresh', async () => {
    await login(<KycStatus />);
    expect(mockFetches).toHaveLength(2);

    await visitAgain();
    expect(mockFetches).toHaveLength(2);
    expect(offersLimit()).toBe(false);

    await answer(1, user(true));
    expect(offersLimit()).toBe(true);
    await visitAgain();
    expect(offersLimit()).toBe(true);
    expect(mockFetches).toHaveLength(2);
  });

  // The other order of the login: the provider answers first and KycStatus asks for a fresh user before the SDK has one.
  // The SDK's user that arrives then is of unknown age, so the refresh's answer cannot be told newer than it: the provider
  // loads once more for the mounted KYC answer, and the grant of that load counts for a newly approved customer in the
  // same view.
  it('offers the limit request of a newly approved customer when the SDK gets its first user while the refresh runs', async () => {
    open(<KycStatus />);
    await answer(0, user(false));
    expect(mockFetches).toHaveLength(2);

    await act(async () => mockSdk.set({ user: user(false) }));
    await settle();
    expect(mockFetches).toHaveLength(3);
    await answer(1, user(true));
    expect(offersLimit()).toBe(false);
    await answer(2, user(true));
    expect(offersLimit()).toBe(true);
    expect(mockFetches).toHaveLength(3);
  });

  it('offers the limit request again when the SDK gets its first user after the refresh answered', async () => {
    open(<KycStatus />);
    await answer(0, user(false));
    await answer(1, user(true));
    expect(offersLimit()).toBe(true);

    await act(async () => mockSdk.set({ user: user(false) }));
    await settle();
    expect(mockFetches).toHaveLength(3);
    expect(offersLimit()).toBe(false);
    await answer(2, user(true));
    expect(offersLimit()).toBe(true);
    expect(mockFetches).toHaveLength(3);
  });

  // A confirmed grant, then the SDK replaces its user with a downgrade: the load of the dispute carries the mounted KYC
  // answer, and its fresh denial decides in the same view; a later visit with the same KYC answer loads nothing more.
  it('denies in the same view when a dispute replaced a granted user and its load denies', async () => {
    await login(<KycStatus />);
    await answer(1, user(true));
    expect(offersLimit()).toBe(true);

    await act(async () => mockSdk.set({ user: user(false) }));
    await settle();
    expect(mockFetches).toHaveLength(3);
    expect(offersLimit()).toBe(false);
    await answer(2, user(false));
    expect(offersLimit()).toBe(false);

    await visitAgain();
    expect(mockFetches).toHaveLength(3);
    expect(offersLimit()).toBe(false);
  });

  // A confirmed denial, then the SDK replaces its user with a reapproval: the grant counts once the load of the dispute,
  // which carries the mounted KYC answer, has answered, in the same view.
  it('grants in the same view when a dispute replaced a denied user and its load grants', async () => {
    await login(<KycStatus />);
    await answer(1, user(false));
    expect(offersLimit()).toBe(false);

    await act(async () => mockSdk.set({ user: user(true) }));
    await settle();
    expect(mockFetches).toHaveLength(3);
    expect(offersLimit()).toBe(false);
    await answer(2, user(true));
    expect(offersLimit()).toBe(true);

    await visitAgain();
    expect(mockFetches).toHaveLength(3);
    expect(offersLimit()).toBe(true);
  });
});

describe('the KYC screen /kyc', () => {
  // A step that is finished already is shown with Continue, which reads the KYC info again.
  async function openFinishedStep(): Promise<void> {
    mockGetKycInfo.mockImplementation(async () => kycInfo(30));
    mockStartStep.mockResolvedValue({ ...kycInfo(30), currentStep: { name: 'IDENT', status: 'COMPLETED' } });
    await login(<KycScreen />, '/kyc?step=IDENT');
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await settle();
    expect(mockFetches).toHaveLength(2);
  }

  it('loads the user again when Continue finds a higher level with the same steps', async () => {
    await openFinishedStep();
    await answer(1, user(false));

    mockGetKycInfo.mockImplementation(async () => kycInfo(50));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await settle();
    expect(mockFetches).toHaveLength(3);
    await answer(2, user(true));
    expect(offersLimit()).toBe(true);
  });

  it('loads the user again when Continue finds the same KYC after a failed load', async () => {
    await openFinishedStep();
    await fail(1);
    expect(mockFetches).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await settle();
    expect(mockFetches).toHaveLength(3);
    await answer(2, user(true));
    expect(offersLimit()).toBe(true);
  });
});

describe('the passkey wallet page /wallet/kyc inside the home screen', () => {
  // The home screen replaces the wallet with a spinner while the SDK loads the user, so a reload there would mount the
  // KYC screen again and, with every step in review and no grant, start the next reload.
  it('stays on the status of a KYC in review, without loading the user again', async () => {
    mockGetKycInfo.mockImplementation(async () => kycInfo(30, 'IN_REVIEW'));
    await login(<HomeScreen />, '/wallet/kyc');

    expect(screen.getByText('Level {{level}}')).toBeInTheDocument();
    expect(screen.queryByTestId('spinner')).not.toBeInTheDocument();
    expect(mockSdk.loads).toBe(0);
    expect(mockFetches).toHaveLength(1);
    const reads = mockGetKycInfo.mock.calls.length;
    await settle();
    expect(mockGetKycInfo).toHaveBeenCalledTimes(reads);
  });

  // A load of the SDK replaces the wallet with the home screen's spinner and mounts the KYC screen again afterwards. With
  // every step done and no grant the page still asks for no fresh user, so the new mount starts no further load; the
  // SDK's new user disputes the provider's answer, whose one load leaves the SDK's loading flag and the page alone.
  it('mounts the page again after a load of the SDK without loading the user again', async () => {
    mockGetKycInfo.mockImplementation(async () => kycInfo(30));
    await login(<HomeScreen />, '/wallet/kyc');
    expect(screen.getByText('Level {{level}}')).toBeInTheDocument();
    const readsBefore = mockGetKycInfo.mock.calls.length;

    await act(async () => mockSdk.reloadUser());
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
    expect(screen.queryByText('Level {{level}}')).not.toBeInTheDocument();
    await answer(1, user(false));
    expect(screen.queryByTestId('spinner')).not.toBeInTheDocument();
    expect(screen.getByText('Level {{level}}')).toBeInTheDocument();
    const readsAfter = mockGetKycInfo.mock.calls.length;
    expect(readsAfter).toBeGreaterThan(readsBefore);

    await settle();
    expect(mockSdk.loads).toBe(1);
    expect(mockFetches).toHaveLength(3);
    expect(screen.queryByTestId('spinner')).not.toBeInTheDocument();
    expect(mockGetKycInfo).toHaveBeenCalledTimes(readsAfter);
  });
});

describe('the limit in the hint of a quote error', () => {
  // Another account signs in on top of the session: the SDK keeps the first account's user with its limit.
  it('names the limit of the account of the session, not the one of the account before', async () => {
    const first = { ...user(true, 1), tradingLimit: { limit: 1000, period: 'DAY' } };
    mockSdk.user = first;
    render(
      <MemoryRouter>
        <App>
          <QuoteErrorHint type={'BUY' as never} error={'LIMIT_EXCEEDED' as never} />
        </App>
      </MemoryRouter>,
    );
    await answer(0, first);
    expect(screen.getByText(/exceeds your trading limit of 1000 CHF per 24h\./)).toBeInTheDocument();

    await act(async () => mockSdk.set({ account: 2 }));
    expect(screen.queryByText(/1000 CHF/)).not.toBeInTheDocument();
    await answer(1, { ...user(false, 2), tradingLimit: { limit: 50000, period: 'YEAR' } });
    expect(mockSdk.user).toBe(first);
    expect(screen.queryByText(/1000 CHF/)).not.toBeInTheDocument();
    expect(screen.getByText(/transaction volume exceeds 50000 CHF per year\./)).toBeInTheDocument();
  });
});

describe('the link to an already verified account', () => {
  const showsLink = () => screen.queryByRole('button', { name: 'I am already verified with DFX' }) !== null;

  // Another account signs in on top of the session: the SDK keeps the user of the first account and loads no other.
  it.each([
    ['only the first', true, false],
    ['only the second', false, true],
  ])('follows the session to another account and back when the API allows %s account to link', async (_, a, b) => {
    const first = user(false, 1, a);
    mockSdk.user = first;
    render(
      <MemoryRouter>
        <App>
          <AlreadyVerifiedLink />
        </App>
      </MemoryRouter>,
    );
    await answer(0, first);
    expect(showsLink()).toBe(a);

    await act(async () => mockSdk.set({ account: 2 }));
    expect(showsLink()).toBe(false);
    await answer(1, user(false, 2, b));
    expect(mockSdk.user).toBe(first);
    expect(showsLink()).toBe(b);

    await act(async () => mockSdk.set({ account: 1 }));
    expect(showsLink()).toBe(a);
    // the answer loaded for the session now is newer than the user the SDK kept since the first login
    await answer(2, user(false, 1, !a));
    expect(showsLink()).toBe(!a);
  });

  // A login without a user of the SDK: the SDK's first user and the provider's first answer are of unknown order. An older
  // grant of the SDK never outweighs the provider's denial, in either order, and only the answer of a load started after
  // the SDK's last user decides.
  describe('after a login without a user of the SDK', () => {
    function openLink(): void {
      render(
        <MemoryRouter>
          <App>
            <AlreadyVerifiedLink />
          </App>
        </MemoryRouter>,
      );
    }

    it.each([
      ['the denial first', true],
      ['the older grant of the SDK first', false],
    ])('shows no link of an older grant of the SDK beside a denial, with %s', async (_, isDenialFirst) => {
      openLink();
      if (isDenialFirst) await answer(0, user(false, 1, false));
      await act(async () => mockSdk.set({ user: user(false, 1, true) }));
      await settle();
      if (!isDenialFirst) await answer(0, user(false, 1, false));
      expect(showsLink()).toBe(false);
      expect(mockFetches).toHaveLength(2);

      await answer(1, user(false, 1, false));
      expect(showsLink()).toBe(false);
    });

    it("follows every later replacement of the SDK's user, also back to its first one", async () => {
      openLink();
      const first = user(false, 1, false);
      await act(async () => mockSdk.set({ user: first }));
      await settle();
      await answer(0, user(false, 1, false));
      expect(mockFetches).toHaveLength(1);

      await act(async () => mockSdk.set({ user: user(false, 1, true) }));
      await settle();
      await act(async () => mockSdk.set({ user: first }));
      await settle();
      expect(mockFetches).toHaveLength(3);
      expect(showsLink()).toBe(false);

      // the load started before the last replacement settles nothing, the one started after it decides
      await answer(1, user(false, 1, true));
      expect(showsLink()).toBe(false);
      await answer(2, user(false, 1, true));
      expect(showsLink()).toBe(true);
    });
  });
});
