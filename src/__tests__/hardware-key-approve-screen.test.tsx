// The page on which staff approve the YubiKey they registered on the dashboard (/hardware-key/approve), with its hook.
// Faked: the API, the local helper and the browser's WebAuthn; the auth context is a small real React state, so a new
// token re-renders the page as the SDK's context does. The proof gate in front of the page has its own tests
// (hardware-key-gate.test.tsx, app-routes.test.tsx).

import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { createContext, PropsWithChildren, useRef, useState } from 'react';
import { TextDecoder, TextEncoder } from 'util';

interface FakeAuth {
  token?: string;
  live: { current?: string }; // the token as the SDK's context answers it: new at once, before the page renders again
  setToken: (token?: string) => void;
  isLoggedIn: boolean;
}

const mockAuthContext = createContext<FakeAuth | undefined>(undefined);
const mockLogout = jest.fn(() => Promise.resolve());
const mockNavigate = jest.fn();
const mockSetToken = jest.fn();
const mockLayoutOptions = jest.fn();
const mockGetUser = jest.fn();
const mockClaims = (token: string) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
let mockIsInitialized = true;

jest.mock('@dfx.swiss/react', () => ({
  useAuthContext: () => {
    const auth = jest.requireActual('react').useContext(mockAuthContext) as FakeAuth;
    return {
      session: auth.token ? mockClaims(auth.token) : undefined,
      getAuthToken: () => auth.live.current,
      setAuthToken: (token?: string) => {
        // a token the mock answers has overtaken the one set here: the page renders only that one
        auth.setToken(mockSetToken(token) ?? token);
      },
    };
  },
  useSessionContext: () => ({
    isLoggedIn: (jest.requireActual('react').useContext(mockAuthContext) as FakeAuth).isLoggedIn,
    logout: mockLogout,
  }),
  // read by the real SessionUserProvider only, in the tests of the signed-in account
  useUserContext: () => ({}),
  useUser: () => ({ getUser: mockGetUser }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { MD: 'md', LG: 'lg' },
  StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
  StyledButtonWidth: { FULL: 'full' },
  StyledLoadingSpinner: ({ size }: { size: string }) => <div data-testid={`spinner-${size}`} />,
  StyledButton: ({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) => (
    <button type="button" onClick={onClick} disabled={disabled}>
      {label}
    </button>
  ),
}));

jest.mock('src/contexts/wallet.context', () => ({ useWalletContext: () => ({ isInitialized: mockIsInitialized }) }));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: (o: unknown) => mockLayoutOptions(o) }));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string, params: Record<string, string> = {}) =>
      Object.entries(params).reduce((text, [name, value]) => text.replace(`{{${name}}}`, value), key),
  }),
}));
jest.mock('src/components/hardware-key/hardware-key-illustration', () => ({
  HardwareKeyIllustration: () => <div data-testid="illustration" />,
}));

const mockAuth = {
  getStatus: jest.fn(),
  getOwnKeys: jest.fn(),
  createLoginChallenge: jest.fn(),
  createWebAuthnLoginOptions: jest.fn(),
  verifyWebAuthnLogin: jest.fn(),
};
const mockApproval = {
  getSelfApprovals: jest.fn(),
  createSelfApprovalChallenge: jest.fn(),
  verifySelfApproval: jest.fn(),
  createSelfApprovalWebAuthnOptions: jest.fn(),
  verifySelfApprovalWebAuthn: jest.fn(),
};
// the token the API client of the latest render holds: a request sends that one
let mockClientToken: string | undefined;
jest.mock('src/hooks/hardware-key.hook', () => ({
  ...jest.requireActual('src/hooks/hardware-key.hook'),
  // new objects in every render, as the real hooks may give: the page must not start over for them
  useHardwareKeyAuth: () => {
    const token = (jest.requireActual('react').useContext(mockAuthContext) as FakeAuth).token;
    mockClientToken = token;
    return { ...mockAuth };
  },
  useHardwareKeySelfApproval: () => ({ ...mockApproval }),
}));

const mockHelper = { getHelperStatus: jest.fn(), signWithHelper: jest.fn() };
jest.mock('src/util/hardware-key-helper', () => ({
  ...jest.requireActual('src/util/hardware-key-helper'),
  getHelperStatus: (timeout?: number) => mockHelper.getHelperStatus(timeout),
  signWithHelper: (message: string, namespace: string) => mockHelper.signWithHelper(message, namespace),
}));

// the open connection of the list: the test sends the lists of the latest one (its own tests:
// hardware-key-approval-stream.test.ts), which like the real one hands on nothing after its stop. A test that sets
// mockWithRealStream runs the real one, against its own fetch
interface FakeStream {
  token: string;
  send: (keys: unknown[]) => void;
  missing: () => void; // the API has no such connection (404)
  stop: jest.Mock;
}
const mockStreams: FakeStream[] = [];
let mockWithRealStream = false;
jest.mock('src/util/hardware-key-approval-stream', () => ({
  followSelfApprovals: (token: string, onList: (keys: unknown[]) => void, onMissing: () => void) => {
    if (mockWithRealStream)
      return jest.requireActual('src/util/hardware-key-approval-stream').followSelfApprovals(token, onList, onMissing);
    const stop = jest.fn();
    const isOpen = () => stop.mock.calls.length === 0;
    mockStreams.push({
      token,
      stop,
      send: (keys) => isOpen() && onList(keys),
      missing: () => isOpen() && onMissing(),
    });
    return stop;
  },
}));
const push = (keys: unknown[], stream = mockStreams[mockStreams.length - 1]) => act(() => stream.send(keys));
const openStreams = () => mockStreams.filter(({ stop }) => stop.mock.calls.length === 0);

const mockWebAuthn = { supported: true, get: jest.fn() };
jest.mock('src/util/hardware-key-webauthn', () => ({
  ...jest.requireActual('src/util/hardware-key-webauthn'),
  isWebAuthnSupported: () => mockWebAuthn.supported,
  getHardwareKeyAssertion: (options: unknown, signal: AbortSignal) => mockWebAuthn.get(options, signal),
}));

import { SessionUserProvider } from 'src/contexts/session-user.context';
import { approveErrorStep, loadErrorStep, useHardwareKeyApprove } from 'src/hooks/hardware-key-approve.hook';
import { HardwareKeyErrorCode } from 'src/hooks/hardware-key.hook';
import HardwareKeyApproveScreen from 'src/screens/hardware-key-approve.screen';
import { HardwareKeyHelperError, HELPER_PROBE_TIMEOUT_MS } from 'src/util/hardware-key-helper';
import { HardwareKeyWebAuthnError } from 'src/util/hardware-key-webauthn';

function jwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.signature`;
}

const PIV_KEY = 1;
const BROWSER_KEY = 2;
const PIV_SESSION = jwt({ role: 'Compliance', hardwareKey: PIV_KEY });
const BROWSER_SESSION = jwt({ role: 'Compliance', hardwareKey: BROWSER_KEY });
const NAMESPACE = 'approval@api.dfx.swiss';
const SESSION_KEY = 'dfx.authenticationToken'; // where the SDK stores the token, for every tab

const FIRST = { id: 11, comparisonCode: 'K7QM-2XRP', created: '2026-12-31T08:05:00.000Z' };
const SECOND = { id: 12, comparisonCode: 'B4TN-9WLC', created: '2026-12-30T16:40:00.000Z' };
const approvedKey = (id: number) => ({ id, status: 'Active', path: 'WebAuthn', approved: true });

const apiError = (statusCode?: number, code?: string) => Object.assign(new Error('api'), { statusCode, code });
const helperError = (kind: 'unreachable' | 'refused' | 'denied' | 'invalid', code?: string) =>
  new HardwareKeyHelperError(kind, kind, code);
const cancelled = () => new HardwareKeyWebAuthnError('cancelled', 'cancelled');

const status = (fields: Record<string, unknown> = {}) => ({
  required: true,
  keyState: 'Active',
  proven: true,
  approvalRequired: true,
  keySelfApproval: true,
  paths: ['Piv', 'WebAuthn'],
  nextStep: 'Done',
  ...fields,
});

// replaces the session from outside the page, as a sign-in in another tab or the renewal of the proof does
let setSession: (token?: string) => void;
const replaceSession = (token?: string) => act(() => setSession(token));

function Auth({ children, initial, isLoggedIn }: PropsWithChildren<{ initial?: string; isLoggedIn: boolean }>) {
  const [token, setRendered] = useState(initial);
  const live = useRef(initial);
  // as the SDK does: every token the tab holds is the stored one as well
  const store = (next?: string) =>
    next ? localStorage.setItem(SESSION_KEY, next) : localStorage.removeItem(SESSION_KEY);
  useState(() => store(initial));
  const setToken = (next?: string) => {
    store(next);
    live.current = next;
    setRendered(next);
  };
  setSession = setToken;
  return <mockAuthContext.Provider value={{ token, live, setToken, isLoggedIn }}>{children}</mockAuthContext.Provider>;
}

function renderPage(initial: string | undefined = PIV_SESSION, isLoggedIn = true) {
  return render(
    <Auth initial={initial} isLoggedIn={isLoggedIn}>
      <HardwareKeyApproveScreen />
    </Auth>,
  );
}

const heading = (name: string) => screen.findByRole('heading', { name });
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const buttons = () => screen.queryAllByRole('button').map((b) => b.textContent);
const choose = async (code: string) => fireEvent.click(await screen.findByRole('radio', { name: new RegExp(code) }));

async function confirm(initial?: string): Promise<void> {
  renderPage(initial);
  await choose(FIRST.comparisonCode);
  await click('Approve this YubiKey');
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function expectNoApprovalRequest(): void {
  Object.values(mockApproval).forEach((request) => expect(request).not.toHaveBeenCalled());
  expect(mockStreams).toEqual([]);
}

const TITLES = {
  browser: 'Confirm in your browser',
  cancelled: 'The confirmation was cancelled',
  cannotConfirm: 'This device cannot confirm the approval yet',
  choose: 'Compare the codes',
  done: 'Your YubiKey is approved',
  error: 'This step could not be completed',
  keyRefused: 'The YubiKey you signed in with cannot approve another one',
  none: 'No registration waits for you',
  notOffered: 'This is not available at the moment',
  prove: 'First confirm who you are',
  sessionChanged: 'Your sign-in changed in another tab',
  signIn: 'Please sign in again',
  touch: 'Touch your YubiKey',
  wrongKey: 'This is not your registered YubiKey',
};

beforeEach(() => {
  jest.resetAllMocks();
  localStorage.clear();
  mockStreams.length = 0;
  mockWithRealStream = false;
  mockLogout.mockResolvedValue(undefined);
  mockIsInitialized = true;
  mockWebAuthn.supported = true;
  mockAuth.getStatus.mockResolvedValue(status());
  mockAuth.getOwnKeys.mockResolvedValue([
    { id: PIV_KEY, path: 'Piv' },
    { id: BROWSER_KEY, path: 'WebAuthn' },
  ]);
  mockAuth.createLoginChallenge.mockResolvedValue({ challenge: 'helper-login' });
  mockAuth.createWebAuthnLoginOptions.mockResolvedValue({ challenge: 'login' });
  mockAuth.verifyWebAuthnLogin.mockResolvedValue({ accessToken: BROWSER_SESSION });
  mockApproval.getSelfApprovals.mockResolvedValue([FIRST]);
  mockApproval.createSelfApprovalChallenge.mockResolvedValue({
    challenge: 'c1',
    message: 'approve me',
    namespace: NAMESPACE,
    expiry: '2026-12-31T08:10:00.000Z',
  });
  mockApproval.verifySelfApproval.mockResolvedValue(approvedKey(FIRST.id));
  mockApproval.createSelfApprovalWebAuthnOptions.mockResolvedValue({ challenge: 'approval' });
  mockApproval.verifySelfApprovalWebAuthn.mockResolvedValue(approvedKey(FIRST.id));
  mockHelper.getHelperStatus.mockResolvedValue({ version: '2.0.0', keyPresent: true, namespaces: [NAMESPACE] });
  mockHelper.signWithHelper.mockResolvedValue('SIGNATURE');
  mockWebAuthn.get.mockResolvedValue({
    credentialId: 'cred',
    clientDataJSON: 'cd',
    authenticatorData: 'ad',
    signature: 'sig',
  });
});

describe('the session', () => {
  it('waits for the wallet before it decides anything', () => {
    mockIsInitialized = false;
    renderPage();

    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(mockLayoutOptions).toHaveBeenCalledWith({ title: 'Approve your YubiKey for the dashboard' });
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockAuth.getStatus).not.toHaveBeenCalled();
  });

  it.each([
    ['no session', '', false],
    ['a token without a sign-in', PIV_SESSION, false],
    ['a sign-in without a token', '', true],
  ])('sends %s to the login and back here', (_, token, isLoggedIn) => {
    renderPage(token, isLoggedIn);

    expect(mockNavigate).toHaveBeenCalledWith('/login', { setRedirect: true });
    expect(mockAuth.getStatus).not.toHaveBeenCalled();
  });

  // the status of the API decides, never the role in the token
  it.each([
    ['a customer', { role: 'User' }],
    ['a staff role', { role: 'Support' }],
  ])('says calmly that nothing is offered to %s with no key that counts and no proof to give', async (_, claims) => {
    mockAuth.getStatus.mockResolvedValue(status({ required: false, proven: false, paths: [] }));
    renderPage(jwt(claims));

    expect(await heading(TITLES.notOffered)).toBeInTheDocument();
    expect(mockAuth.createLoginChallenge).not.toHaveBeenCalled();
    expect(mockAuth.createWebAuthnLoginOptions).not.toHaveBeenCalled();
    expect(mockAuth.getOwnKeys).not.toHaveBeenCalled();
    expectNoApprovalRequest();
  });

  // the API asks for the proof nowhere yet, but its approval counts only for a proven session
  it.each([
    ['a key of the DFX YubiKey app', ['Piv', 'WebAuthn'], 'createLoginChallenge', 'createWebAuthnLoginOptions'],
    ['a key of the browser only', ['WebAuthn'], 'createWebAuthnLoginOptions', 'createLoginChallenge'],
  ] as const)('offers the staff sign-in to an unproven session with %s', async (_, paths, asked, notAsked) => {
    mockAuth.getStatus.mockResolvedValue(status({ required: false, proven: false, paths }));
    renderPage(jwt({ role: 'Compliance' }));

    expect(await heading(TITLES.prove)).toHaveFocus();
    expect(mockAuth[asked]).toHaveBeenCalledTimes(1);
    expect(mockAuth[notAsked]).not.toHaveBeenCalled();
    expectNoApprovalRequest();

    await click('Sign in with your YubiKey');
    expect(mockNavigate).toHaveBeenCalledWith('/hardware-key', {
      replace: true,
      state: { hardwareKeyTarget: '/hardware-key/approve' },
    });
    expect(mockLogout).not.toHaveBeenCalled();
  });

  // the paths belong to the account: the customer session of a staff member has them as well
  it('offers no staff sign-in to a session that the API gives no challenge', async () => {
    mockAuth.getStatus.mockResolvedValue(status({ required: false, proven: false }));
    mockAuth.createLoginChallenge.mockRejectedValue(apiError(403, HardwareKeyErrorCode.NOT_REQUIRED));
    renderPage(jwt({ role: 'User' }));

    expect(await heading(TITLES.notOffered)).toBeInTheDocument();
    expectNoApprovalRequest();
  });

  it('shows an error, not a missing offer, when the question for a challenge gets no answer', async () => {
    mockAuth.getStatus.mockResolvedValue(status({ required: false, proven: false }));
    mockAuth.createLoginChallenge.mockRejectedValueOnce(apiError(500));
    renderPage(jwt({ role: 'Compliance' }));

    expect(await heading(TITLES.error)).toBeInTheDocument();
    await click('Try again');
    expect(await heading(TITLES.prove)).toBeInTheDocument();
  });

  it('asks for a new sign-in when the API counts the proof of the session no more', async () => {
    mockAuth.getStatus.mockResolvedValue(status({ required: true, proven: false }));
    renderPage();

    expect(await heading(TITLES.signIn)).toBeInTheDocument();
    expectNoApprovalRequest();
  });

  it('opens for a proven session whatever role its token names', async () => {
    renderPage(jwt({ role: 'RoleOfTheFuture', hardwareKey: PIV_KEY }));

    expect(await heading(TITLES.choose)).toBeInTheDocument();
  });
});

describe('a session replaced while the page is open', () => {
  const OTHER_SESSION = jwt({ role: 'Support', hardwareKey: 9 });

  it('drops the list and the choice, and loads the page again for the new session', async () => {
    renderPage();
    await choose(FIRST.comparisonCode);
    const list = deferred<unknown>();
    mockApproval.getSelfApprovals.mockReturnValue(list.promise);

    replaceSession(OTHER_SESSION);

    expect(screen.queryByText(FIRST.comparisonCode)).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    await waitFor(() => expect(mockApproval.getSelfApprovals).toHaveBeenCalledTimes(2));
    expect(mockClientToken).toBe(OTHER_SESSION);
    await act(async () => list.resolve([FIRST, SECOND]));

    // also a key with the same id is not chosen any more
    screen.getAllByRole('radio').forEach((radio) => expect(radio).not.toBeChecked());
    expect(screen.getByRole('button', { name: 'Approve this YubiKey' })).toBeDisabled();
  });

  it('never shows the late list of the session before', async () => {
    const [before, after] = [deferred<unknown>(), deferred<unknown>()];
    mockApproval.getSelfApprovals.mockReturnValueOnce(before.promise).mockReturnValueOnce(after.promise);
    renderPage();
    await waitFor(() => expect(mockApproval.getSelfApprovals).toHaveBeenCalledTimes(1));

    replaceSession(OTHER_SESSION);
    await waitFor(() => expect(mockApproval.getSelfApprovals).toHaveBeenCalledTimes(2));
    await act(async () => before.resolve([FIRST]));
    expect(screen.queryByText(FIRST.comparisonCode)).not.toBeInTheDocument();
    await act(async () => after.resolve([SECOND]));

    expect(screen.getByText(SECOND.comparisonCode)).toBeVisible();
    expect(screen.queryByText(FIRST.comparisonCode)).not.toBeInTheDocument();
  });

  it('never replaces the new token by the late sign-in of the session before', async () => {
    mockHelper.getHelperStatus.mockRejectedValue(helperError('unreachable'));
    const signIn = deferred<unknown>();
    mockAuth.verifyWebAuthnLogin.mockReturnValue(signIn.promise);
    await confirm();
    await click('Confirm with two touches');
    await waitFor(() => expect(mockAuth.verifyWebAuthnLogin).toHaveBeenCalled());

    replaceSession(OTHER_SESSION);
    expect(await heading(TITLES.choose)).toBeInTheDocument();
    await act(async () => signIn.resolve({ accessToken: BROWSER_SESSION }));

    expect(mockSetToken).not.toHaveBeenCalled();
    expect(mockClientToken).toBe(OTHER_SESSION);
    expect(screen.getByRole('heading', { name: TITLES.choose })).toBeInTheDocument();
    expect(mockApproval.createSelfApprovalWebAuthnOptions).not.toHaveBeenCalled();
  });

  // the answer arrives after the new token was set, and before the page rendered with it
  it.each([
    ['sign-in', (late: ReturnType<typeof deferred>) => late.resolve({ accessToken: BROWSER_SESSION })],
    ['refusal', (late: ReturnType<typeof deferred>) => late.reject(apiError(500))],
  ])('drops a late %s also before the page renders the new token', async (_, answer) => {
    mockHelper.getHelperStatus.mockRejectedValue(helperError('unreachable'));
    const signIn = deferred<unknown>();
    mockAuth.verifyWebAuthnLogin.mockReturnValue(signIn.promise);
    await confirm();
    await click('Confirm with two touches');
    await waitFor(() => expect(mockAuth.verifyWebAuthnLogin).toHaveBeenCalled());

    await act(async () => {
      setSession(OTHER_SESSION);
      answer(signIn);
      for (let i = 0; i < 10; i++) await Promise.resolve();
      // still the render of the session before
      expect(mockClientToken).toBe(PIV_SESSION);
    });

    expect(mockSetToken).not.toHaveBeenCalled();
    expect(mockClientToken).toBe(OTHER_SESSION);
    expect(await heading(TITLES.choose)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: TITLES.error })).not.toBeInTheDocument();
  });

  // the SDK of this tab does not see a sign-in of another one: only the stored token tells
  describe.each([
    ['signed in', OTHER_SESSION],
    ['signed out', null],
  ])('in another tab, which %s', (_, stored) => {
    const changeInOtherTab = () =>
      stored ? localStorage.setItem(SESSION_KEY, stored) : localStorage.removeItem(SESSION_KEY);

    const expectChangeKept = async (): Promise<void> => {
      expect(await heading(TITLES.sessionChanged)).toHaveFocus();
      expect(buttons()).toEqual(['Load the page again']);
      expect(mockSetToken).not.toHaveBeenCalled();
      expect(localStorage.getItem(SESSION_KEY)).toBe(stored);
      expect(mockApproval.createSelfApprovalWebAuthnOptions).not.toHaveBeenCalled();
      // the list is followed no more
      expect(openStreams()).toEqual([]);
    };

    it('before the sign-in starts: asks for no touch and keeps that session', async () => {
      mockHelper.getHelperStatus.mockRejectedValue(helperError('unreachable'));
      await confirm();
      await heading(TITLES.browser);

      changeInOtherTab();
      await click('Confirm with two touches');

      await expectChangeKept();
      expect(mockAuth.createWebAuthnLoginOptions).not.toHaveBeenCalled();
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
      expect(mockAuth.verifyWebAuthnLogin).not.toHaveBeenCalled();
    });

    it('before the sign-in is stored: drops its token and keeps that session', async () => {
      mockHelper.getHelperStatus.mockRejectedValue(helperError('unreachable'));
      const signIn = deferred<unknown>();
      mockAuth.verifyWebAuthnLogin.mockReturnValueOnce(signIn.promise);
      await confirm();
      await click('Confirm with two touches');
      await waitFor(() => expect(mockAuth.verifyWebAuthnLogin).toHaveBeenCalled());

      changeInOtherTab();
      await act(async () => signIn.resolve({ accessToken: BROWSER_SESSION }));

      await expectChangeKept();
    });

    it.each([
      ['the session expired', TITLES.signIn, HardwareKeyErrorCode.PROOF_REQUIRED],
      ['its key cannot approve', TITLES.keyRefused, HardwareKeyErrorCode.APPROVAL_PENDING],
    ])('before "Sign in again" where %s: keeps that session and says so', async (_reason, title, code) => {
      mockApproval.getSelfApprovals.mockRejectedValue(apiError(403, code));
      renderPage();
      expect(await heading(title)).toBeInTheDocument();

      changeInOtherTab();
      await click('Sign in again');

      await expectChangeKept();
      expect(mockLogout).not.toHaveBeenCalled();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('before "Sign in again" after a refused confirmation: closes the connection of the list', async () => {
      mockApproval.verifySelfApproval.mockRejectedValue(apiError(403, HardwareKeyErrorCode.PROOF_REQUIRED));
      await confirm();
      expect(await heading(TITLES.signIn)).toBeInTheDocument();
      expect(openStreams()).toHaveLength(1);

      changeInOtherTab();
      await click('Sign in again');

      await expectChangeKept();
      expect(mockStreams).toHaveLength(1);
      expect(mockLogout).not.toHaveBeenCalled();
    });

    // the real reader of the connection against a fetch of the test
    it.each<[string, boolean]>([
      ['open', false],
      ['waiting for its retry', true],
    ])('ends the connection of the list that is %s, and takes and asks for nothing more', async (_, isBroken) => {
      const realFetch = global.fetch;
      Object.assign(global, { TextDecoder, TextEncoder });
      jest.useFakeTimers();
      try {
        mockWithRealStream = true;
        const chunk = deferred<{ done: boolean; value?: Uint8Array }>();
        // one chunk, then silence
        const read = jest
          .fn()
          .mockReturnValueOnce(chunk.promise)
          .mockReturnValue(new Promise(() => undefined));
        const fetchMock = jest.fn((_url: string, _init: RequestInit) =>
          Promise.resolve({ ok: true, status: 200, body: { getReader: () => ({ read }) } }),
        );
        global.fetch = fetchMock as unknown as typeof fetch;
        mockHelper.getHelperStatus.mockRejectedValue(helperError('unreachable'));
        const { result } = renderHook(() => useHardwareKeyApprove(), {
          wrapper: ({ children }: PropsWithChildren) => (
            <Auth initial={PIV_SESSION} isLoggedIn>
              {children}
            </Auth>
          ),
        });
        await waitFor(() => expect(result.current.step).toBe('choose'));
        act(() => result.current.choose(FIRST));
        act(() => result.current.confirm());
        await waitFor(() => expect(result.current.step).toBe('browser'));
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const signal = fetchMock.mock.calls[0][1].signal as AbortSignal;
        // the connection ended: its retry waits now
        if (isBroken) await act(async () => chunk.resolve({ done: true }));
        expect(signal.aborted).toBe(isBroken);

        changeInOtherTab();
        act(() => result.current.confirmInBrowser());
        expect(result.current.step).toBe('session-changed');
        expect(signal.aborted).toBe(true);
        const shown = result.current;

        const late = new TextEncoder().encode(`data: ${JSON.stringify([FIRST, SECOND])}\n\n`);
        await act(async () => chunk.resolve({ done: false, value: late }));
        await act(async () => {
          jest.advanceTimersByTime(10 * 60_000);
          window.dispatchEvent(new Event('online'));
          document.dispatchEvent(new Event('visibilitychange'));
        });

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(result.current.step).toBe('session-changed');
        expect(result.current.keys).toEqual([FIRST]);
        expect(result.current).toBe(shown); // not rendered again
      } finally {
        jest.useRealTimers();
        global.fetch = realFetch;
      }
    });

    it('offers to load the page again, which takes the session that is stored now', async () => {
      const { location } = window;
      const reload = jest.fn();
      Object.defineProperty(window, 'location', { value: { ...location, reload }, writable: true, configurable: true });
      try {
        mockHelper.getHelperStatus.mockRejectedValue(helperError('unreachable'));
        await confirm();
        await heading(TITLES.browser);
        changeInOtherTab();
        await click('Confirm with two touches');
        await click('Load the page again');

        expect(reload).toHaveBeenCalledTimes(1);
        await expectChangeKept();
      } finally {
        Object.defineProperty(window, 'location', { value: location, writable: true, configurable: true });
      }
    });
  });

  it('starts no approval when another token arrives in place of the one of its own sign-in', async () => {
    mockHelper.getHelperStatus.mockRejectedValue(helperError('unreachable'));
    mockSetToken.mockReturnValueOnce(OTHER_SESSION);
    const signIn = deferred<unknown>();
    mockAuth.verifyWebAuthnLogin.mockReturnValue(signIn.promise);
    await confirm();
    await click('Confirm with two touches');
    await waitFor(() => expect(mockAuth.verifyWebAuthnLogin).toHaveBeenCalled());

    await act(async () => signIn.resolve({ accessToken: BROWSER_SESSION }));

    expect(await heading(TITLES.choose)).toBeInTheDocument();
    expect(mockSetToken).toHaveBeenCalledWith(BROWSER_SESSION);
    expect(mockClientToken).toBe(OTHER_SESSION);
    expect(mockAuth.getStatus).toHaveBeenCalledTimes(2);
    expect(mockApproval.createSelfApprovalWebAuthnOptions).not.toHaveBeenCalled();
  });

  it('closes the open prompt, and sends nothing of its late answer', async () => {
    const touch = deferred<unknown>();
    mockWebAuthn.get.mockReturnValue(touch.promise);
    await confirm(BROWSER_SESSION);
    await waitFor(() => expect(mockWebAuthn.get).toHaveBeenCalled());

    replaceSession(OTHER_SESSION);

    expect((mockWebAuthn.get.mock.calls[0][1] as AbortSignal).aborted).toBe(true);
    await act(async () => touch.resolve({ credentialId: 'late' }));
    expect(await heading(TITLES.choose)).toBeInTheDocument();
    expect(mockApproval.verifySelfApprovalWebAuthn).not.toHaveBeenCalled();
  });

  it('shows no late approval of the session before', async () => {
    const answer = deferred<unknown>();
    mockApproval.verifySelfApproval.mockReturnValue(answer.promise);
    await confirm();
    await waitFor(() => expect(mockApproval.verifySelfApproval).toHaveBeenCalled());

    replaceSession(OTHER_SESSION);
    await act(async () => answer.resolve(approvedKey(FIRST.id)));

    expect(await heading(TITLES.choose)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: TITLES.done })).not.toBeInTheDocument();
  });

  it('shows nothing any more once the session is gone, and leads to the login', async () => {
    renderPage();
    await choose(FIRST.comparisonCode);

    replaceSession(undefined);

    expect(screen.queryByText(FIRST.comparisonCode)).not.toBeInTheDocument();
    expect(mockNavigate).toHaveBeenCalledWith('/login', { setRedirect: true });
    expect(mockAuth.getStatus).toHaveBeenCalledTimes(1);
  });
});

describe('the signal of the API', () => {
  it.each([
    ['off', status({ keySelfApproval: false })],
    ['absent (an API without the approval)', status({ keySelfApproval: undefined })],
    ['a text', status({ keySelfApproval: 'true' })],
    ['a number', status({ keySelfApproval: 1 })],
    ['an object', status({ keySelfApproval: {} })],
    ['no status at all', null],
  ])(
    'says calmly that the approval is not available when the signal is %s, and calls none of its routes',
    async (_, answer) => {
      mockAuth.getStatus.mockResolvedValue(answer);
      renderPage();

      expect(await heading(TITLES.notOffered)).toHaveFocus();
      expect(buttons()).toEqual([]);
      expect(mockAuth.getOwnKeys).not.toHaveBeenCalled();
      expectNoApprovalRequest();
    },
  );

  it('counts an API without the hardware-key routes (404) as one that does not offer the approval', async () => {
    mockAuth.getStatus.mockRejectedValue(apiError(404));
    renderPage();

    expect(await heading(TITLES.notOffered)).toBeInTheDocument();
    expectNoApprovalRequest();
  });

  it('shows an error, not a missing offer, when the status gets no answer, and reads it again', async () => {
    mockAuth.getStatus.mockRejectedValueOnce(apiError());
    renderPage();

    expect(await heading(TITLES.error)).toBeInTheDocument();
    expectNoApprovalRequest();
    await click('Try again');
    expect(await heading(TITLES.choose)).toBeInTheDocument();
  });
});

describe('the signed-in account beside the choice', () => {
  const ACCOUNT = { id: 41, mail: 'first@example.com' };
  const OTHER = { id: 42, mail: 'second@example.com' };
  const sessionOf = ({ id }: { id: number }) => jwt({ role: 'Compliance', account: id, hardwareKey: PIV_KEY });
  const userOf = ({ id, mail }: { id: number; mail?: string }) => ({ accountId: id, mail });
  const shown = async () =>
    Array.from((await screen.findByTestId('hardware-key-approve-account')).children).map((line) => line.textContent);
  const SIGNED_IN = 'You are signed in with this account:';

  // with the real provider of the session's user
  const renderWithUser = () =>
    render(
      <Auth initial={sessionOf(ACCOUNT)} isLoggedIn>
        <SessionUserProvider>
          <HardwareKeyApproveScreen />
        </SessionUserProvider>
      </Auth>,
    );

  it('names the account by its e-mail address and number', async () => {
    mockGetUser.mockResolvedValue(userOf(ACCOUNT));
    renderWithUser();

    expect(await screen.findByText(ACCOUNT.mail)).toBeVisible();
    expect(await shown()).toEqual([SIGNED_IN, ACCOUNT.mail, 'DFX account 41']);
  });

  it.each([
    ['has no e-mail address', () => mockGetUser.mockResolvedValue(userOf({ id: ACCOUNT.id }))],
    ['could not be loaded', () => mockGetUser.mockRejectedValue(apiError(500))],
  ])('names it by its number when the user %s', async (_, arrange) => {
    arrange();
    renderWithUser();

    expect(await heading(TITLES.choose)).toBeInTheDocument();
    expect(await shown()).toEqual([SIGNED_IN, 'DFX account 41']);
  });

  it('changes with the session, and shows nothing of the account before', async () => {
    const [late, next] = [deferred<unknown>(), deferred<unknown>()];
    mockGetUser.mockReturnValueOnce(late.promise).mockReturnValueOnce(next.promise);
    renderWithUser();
    expect(await shown()).toEqual([SIGNED_IN, 'DFX account 41']);

    replaceSession(sessionOf(OTHER));
    expect(await shown()).toEqual([SIGNED_IN, 'DFX account 42']);
    // the answer for the session before arrives after the change
    await act(async () => late.resolve(userOf(ACCOUNT)));
    expect(await shown()).toEqual([SIGNED_IN, 'DFX account 42']);

    await act(async () => next.resolve(userOf(OTHER)));
    expect(await shown()).toEqual([SIGNED_IN, OTHER.mail, 'DFX account 42']);

    // an address shown already goes with its session as well
    mockGetUser.mockReturnValueOnce(deferred<unknown>().promise);
    replaceSession(sessionOf(ACCOUNT));
    expect(screen.queryByText(OTHER.mail)).not.toBeInTheDocument();
    expect(await shown()).toEqual([SIGNED_IN, 'DFX account 41']);
  });
});

describe('the keys that wait', () => {
  it('says so when nothing waits, and looks again only on the click', async () => {
    mockApproval.getSelfApprovals.mockResolvedValueOnce([]);
    renderPage();

    expect(await heading(TITLES.none)).toBeInTheDocument();
    expect(mockApproval.getSelfApprovals).toHaveBeenCalledTimes(1);

    await click('Check again');
    expect(await heading(TITLES.choose)).toBeInTheDocument();
    expect(mockApproval.getSelfApprovals).toHaveBeenCalledTimes(2);
  });

  it('never polls', async () => {
    jest.useFakeTimers();
    try {
      mockApproval.getSelfApprovals.mockResolvedValue([]);
      renderPage();
      expect(await heading(TITLES.none)).toBeInTheDocument();
      await act(async () => {
        jest.advanceTimersByTime(10 * 60 * 1000);
      });

      expect(mockAuth.getStatus).toHaveBeenCalledTimes(1);
      expect(mockApproval.getSelfApprovals).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('shows one key with its code and time, chooses nothing by itself and asks for the comparison', async () => {
    renderPage();

    const only = await screen.findByRole('radio');
    expect(only).not.toBeChecked();
    expect(screen.getByText(FIRST.comparisonCode)).toBeVisible();
    expect(screen.getByText(/^Registered on 31\.12\.2026/)).toBeVisible();
    expect(screen.getByText(/only when both codes are the same/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Approve this YubiKey' })).toBeDisabled();

    fireEvent.click(only);
    expect(only).toBeChecked();
    expect(screen.getByRole('button', { name: 'Approve this YubiKey' })).toBeEnabled();
    expect(mockApproval.createSelfApprovalChallenge).not.toHaveBeenCalled();
  });

  it('approves exactly the chosen one of several keys', async () => {
    mockApproval.getSelfApprovals.mockResolvedValue([FIRST, SECOND]);
    mockApproval.verifySelfApproval.mockResolvedValue(approvedKey(SECOND.id));
    renderPage();

    await choose(FIRST.comparisonCode);
    await choose(SECOND.comparisonCode);
    expect(screen.getAllByRole('radio').map((radio) => (radio as HTMLInputElement).checked)).toEqual([false, true]);
    await click('Approve this YubiKey');

    expect(await heading(TITLES.done)).toBeInTheDocument();
    expect(mockApproval.createSelfApprovalChallenge).toHaveBeenCalledWith(SECOND.id);
    expect(mockApproval.verifySelfApproval).toHaveBeenCalledWith({
      keyId: SECOND.id,
      challenge: 'c1',
      signature: 'SIGNATURE',
    });
    expect(screen.getByText(`Comparison code: ${SECOND.comparisonCode}`)).toBeVisible();
  });

  it('confirms nothing without a chosen key', async () => {
    const { result } = renderHook(() => useHardwareKeyApprove(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <Auth initial={PIV_SESSION} isLoggedIn>
          {children}
        </Auth>
      ),
    });
    await waitFor(() => expect(result.current.step).toBe('choose'));

    act(() => result.current.confirm());

    expect(result.current.step).toBe('choose');
    expect(mockHelper.getHelperStatus).not.toHaveBeenCalled();
  });
});

describe('the list while the page is open', () => {
  const LEFT = 'The YubiKey you chose no longer waits for approval. Nothing is chosen now.';
  const codes = () =>
    screen.queryAllByRole('radio').map((radio) => (radio as HTMLInputElement).labels?.[0].textContent);
  const followed = () => waitFor(() => expect(openStreams()).toHaveLength(1));

  async function openEmpty(): Promise<void> {
    mockApproval.getSelfApprovals.mockResolvedValue([]);
    renderPage();
    expect(await heading(TITLES.none)).toBeInTheDocument();
    await followed();
  }

  it('shows the first list of the connection, opened with the session after the read', async () => {
    const list = deferred<unknown>();
    mockApproval.getSelfApprovals.mockReturnValue(list.promise);
    renderPage();
    await waitFor(() => expect(mockApproval.getSelfApprovals).toHaveBeenCalled());
    expect(mockStreams).toEqual([]);

    await act(async () => list.resolve([FIRST]));
    expect(mockStreams.map(({ token }) => token)).toEqual([PIV_SESSION]);
    push([SECOND]);

    expect(codes()).toEqual([expect.stringContaining(SECOND.comparisonCode)]);
  });

  it('shows a key registered later without a reload, and chooses nothing', async () => {
    await openEmpty();
    expect(screen.getByText(/It then appears here by itself/)).toBeVisible();

    push([FIRST]);

    expect(await heading(TITLES.choose)).toHaveFocus();
    expect(screen.getByRole('radio')).not.toBeChecked();
    // one read and one connection: nothing was asked again
    expect(mockAuth.getStatus).toHaveBeenCalledTimes(1);
    expect(mockApproval.getSelfApprovals).toHaveBeenCalledTimes(1);
    expect(mockStreams).toHaveLength(1);
  });

  it('adds a further key next to the chosen one, and keeps the choice', async () => {
    renderPage();
    await choose(FIRST.comparisonCode);
    await followed();

    push([SECOND, FIRST]);

    expect(codes()).toHaveLength(2);
    expect(screen.getByRole('radio', { name: new RegExp(FIRST.comparisonCode) })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Approve this YubiKey' })).toBeEnabled();
  });

  it('drops a key that waits no more, and says nothing about one that was not chosen', async () => {
    mockApproval.getSelfApprovals.mockResolvedValue([FIRST, SECOND]);
    renderPage();
    await choose(SECOND.comparisonCode);
    await followed();

    push([SECOND]);
    expect(codes()).toHaveLength(1);
    expect(screen.getByRole('radio')).toBeChecked();
    expect(screen.queryByText(LEFT)).not.toBeInTheDocument();
  });

  it('clears the choice and says so calmly when the chosen key waits no more', async () => {
    mockApproval.getSelfApprovals.mockResolvedValue([FIRST, SECOND]);
    renderPage();
    await choose(FIRST.comparisonCode);
    await followed();

    push([SECOND]);

    expect(screen.getByRole('status')).toHaveTextContent(LEFT);
    expect(screen.getByRole('radio')).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Approve this YubiKey' })).toBeDisabled();
    expect(mockHelper.getHelperStatus).not.toHaveBeenCalled();

    // the sentence stays until the person goes on
    push([SECOND, FIRST]);
    expect(screen.getByText(LEFT)).toBeVisible();
    await choose(SECOND.comparisonCode);
    expect(screen.queryByText(LEFT)).not.toBeInTheDocument();
  });

  it('says so as well when no other key waits', async () => {
    renderPage();
    await choose(FIRST.comparisonCode);
    await followed();

    push([]);

    expect(await heading(TITLES.none)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(LEFT);
  });

  it.each([
    [
      'the browser is offered',
      TITLES.browser,
      () => mockHelper.getHelperStatus.mockRejectedValue(helperError('unreachable')),
    ],
    [
      'the touched key was wrong',
      TITLES.wrongKey,
      () => mockApproval.verifySelfApproval.mockRejectedValue(apiError(403, HardwareKeyErrorCode.NOT_REGISTERED)),
    ],
    [
      'the answer of the approval was lost',
      TITLES.error,
      () => mockApproval.verifySelfApproval.mockRejectedValue(apiError()),
    ],
  ])('leads back to the list when the chosen key leaves while %s', async (_, title, arrange) => {
    arrange();
    await confirm();
    expect(await heading(title)).toBeInTheDocument();

    push([FIRST, SECOND]);
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    push([SECOND]);
    expect(await heading(TITLES.choose)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(LEFT);

    // the page is on its list again: it follows the next change
    push([]);
    expect(await heading(TITLES.none)).toBeInTheDocument();
  });

  it('never disturbs a running touch, whose own answer decides', async () => {
    const touch = deferred<unknown>();
    mockWebAuthn.get.mockReturnValue(touch.promise);
    await confirm(BROWSER_SESSION);
    await waitFor(() => expect(mockWebAuthn.get).toHaveBeenCalled());

    push([FIRST, SECOND]);
    push([SECOND]);

    expect(screen.getByRole('heading', { name: TITLES.touch })).toBeInTheDocument();
    expect((mockWebAuthn.get.mock.calls[0][1] as AbortSignal).aborted).toBe(false);
    await act(async () => touch.resolve({ credentialId: 'cred' }));

    expect(await heading(TITLES.done)).toBeInTheDocument();
    expect(mockApproval.verifySelfApprovalWebAuthn).toHaveBeenCalledWith(expect.objectContaining({ keyId: FIRST.id }));
    expect(screen.getByText(`Comparison code: ${FIRST.comparisonCode}`)).toBeVisible();
  });

  // the chosen key leaves the list while the confirmation runs, which then ends without a result
  async function expectChoiceCleared(title: string): Promise<void> {
    expect(await heading(title)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(LEFT);
    screen.queryAllByRole('radio').forEach((radio) => expect(radio).not.toBeChecked());
    expect(screen.queryByRole('button', { name: /Try again|Confirm with two touches/ })).not.toBeInTheDocument();
  }

  it.each([
    ['a cancelled touch', cancelled()],
    ['a wrong key', apiError(403, HardwareKeyErrorCode.NOT_REGISTERED)],
    ['an error', apiError(500)],
    ['a device that cannot confirm', new HardwareKeyWebAuthnError('unsupported', 'unsupported')],
  ])('clears the choice after %s when the chosen key waits no more', async (_, error) => {
    const touch = deferred<unknown>();
    mockWebAuthn.get.mockReturnValue(touch.promise);
    await confirm(BROWSER_SESSION);
    await waitFor(() => expect(mockWebAuthn.get).toHaveBeenCalled());

    push([SECOND]);
    expect(screen.getByRole('heading', { name: TITLES.touch })).toBeInTheDocument();
    await act(async () => touch.reject(error));

    await expectChoiceCleared(TITLES.choose);
    expect(codes()).toEqual([expect.stringContaining(SECOND.comparisonCode)]);
    expect(screen.getByRole('button', { name: 'Approve this YubiKey' })).toBeDisabled();
  });

  it('offers no confirmation in the browser for a chosen key that waits no more', async () => {
    const helper = deferred<unknown>();
    mockHelper.getHelperStatus.mockReturnValue(helper.promise);
    await confirm();
    await waitFor(() => expect(mockHelper.getHelperStatus).toHaveBeenCalled());

    push([]);
    await act(async () => helper.reject(helperError('unreachable')));

    await expectChoiceCleared(TITLES.none);
  });

  it('asks for no second touch when the chosen key left during the first one', async () => {
    mockHelper.getHelperStatus.mockRejectedValue(helperError('unreachable'));
    const first = deferred<unknown>();
    mockWebAuthn.get.mockReturnValueOnce(first.promise);
    await confirm();
    await click('Confirm with two touches');
    await waitFor(() => expect(mockWebAuthn.get).toHaveBeenCalled());

    push([SECOND]);
    await act(async () => first.resolve({ credentialId: 'login-cred' }));

    await expectChoiceCleared(TITLES.choose);
    expect(mockSetToken).toHaveBeenCalledWith(BROWSER_SESSION);
    expect(mockApproval.createSelfApprovalWebAuthnOptions).not.toHaveBeenCalled();
    expect(openStreams().map(({ token }) => token)).toEqual([BROWSER_SESSION]);
  });

  it('keeps the approval on the page when the approved key leaves the list', async () => {
    const answer = deferred<unknown>();
    mockApproval.verifySelfApproval.mockReturnValue(answer.promise);
    await confirm();
    await waitFor(() => expect(mockApproval.verifySelfApproval).toHaveBeenCalled());

    // the connection may bring the change before the answer of the approval, and once more after it
    push([]);
    expect(screen.getByRole('heading', { name: 'Checking your YubiKey' })).toBeInTheDocument();
    await act(async () => answer.resolve(approvedKey(FIRST.id)));
    push([]);

    expect(screen.getByRole('heading', { name: TITLES.done })).toBeInTheDocument();
    expect(screen.getByText(`Comparison code: ${FIRST.comparisonCode}`)).toBeVisible();
  });

  it('works from the read and "Check again" without any list of the connection', async () => {
    mockApproval.getSelfApprovals.mockResolvedValueOnce([]);
    renderPage();
    expect(await heading(TITLES.none)).toBeInTheDocument();

    await click('Check again');
    await choose(FIRST.comparisonCode);
    await click('Approve this YubiKey');

    expect(await heading(TITLES.done)).toBeInTheDocument();
  });

  it('fetches a newer registration with "Check again" on a list that shows an older one', async () => {
    mockApproval.getSelfApprovals.mockResolvedValueOnce([SECOND]).mockResolvedValueOnce([FIRST, SECOND]);
    mockApproval.verifySelfApproval.mockResolvedValue(approvedKey(FIRST.id));
    renderPage();
    await choose(SECOND.comparisonCode);
    expect(buttons()).toEqual(['Approve this YubiKey', 'Check again']);

    // the connection sends nothing in this test
    await click('Check again');
    await waitFor(() => expect(codes()).toHaveLength(2));
    screen.getAllByRole('radio').forEach((radio) => expect(radio).not.toBeChecked());
    expect(mockApproval.getSelfApprovals).toHaveBeenCalledTimes(2);

    await choose(FIRST.comparisonCode);
    await click('Approve this YubiKey');
    expect(await heading(TITLES.done)).toBeInTheDocument();
    expect(mockApproval.createSelfApprovalChallenge).toHaveBeenCalledWith(FIRST.id);
  });

  it('opens one new connection for each "Check again", in place of the one before', async () => {
    await openEmpty();
    await click('Check again');
    await waitFor(() => expect(mockStreams).toHaveLength(2));

    expect(openStreams()).toEqual([mockStreams[1]]);
    push([FIRST], mockStreams[0]);
    expect(screen.getByRole('heading', { name: TITLES.none })).toBeInTheDocument();
  });

  it('opens no connection when the API refuses the list', async () => {
    mockApproval.getSelfApprovals.mockRejectedValue(apiError(403, HardwareKeyErrorCode.APPROVAL_PENDING));
    renderPage();

    expect(await heading(TITLES.keyRefused)).toBeInTheDocument();
    expect(mockStreams).toEqual([]);
  });

  describe('when the API has no such connection (404)', () => {
    type Touch = ReturnType<typeof deferred>;
    const missing = () => act(() => mockStreams[mockStreams.length - 1].missing());

    it.each([
      ['the list', async () => void renderPage(), TITLES.choose],
      [
        'the offer of the browser',
        async () => {
          mockHelper.getHelperStatus.mockRejectedValue(helperError('unreachable'));
          await confirm();
        },
        TITLES.browser,
      ],
    ])('says calmly that the approval is not available in place of %s', async (_, arrange, title) => {
      await arrange();
      expect(await heading(title)).toBeInTheDocument();
      await followed();

      missing();

      expect(await heading(TITLES.notOffered)).toHaveFocus();
      expect(buttons()).toEqual([]);
      expect(codes()).toEqual([]);
      expect(mockStreams).toHaveLength(1);
    });

    it.each([
      ['shows the approval', (touch: Touch) => touch.resolve({ credentialId: 'c' }), TITLES.done],
      [
        'says so after a touch that ended without a result',
        (touch: Touch) => touch.reject(cancelled()),
        TITLES.notOffered,
      ],
    ])('never disturbs a running touch, and %s', async (_, end, title) => {
      const touch = deferred<unknown>();
      mockWebAuthn.get.mockReturnValue(touch.promise);
      await confirm(BROWSER_SESSION);
      await waitFor(() => expect(mockWebAuthn.get).toHaveBeenCalled());

      missing();
      expect(screen.getByRole('heading', { name: TITLES.touch })).toBeInTheDocument();
      expect((mockWebAuthn.get.mock.calls[0][1] as AbortSignal).aborted).toBe(false);
      await act(async () => end(touch));

      expect(await heading(title)).toBeInTheDocument();
      expect(buttons()).toEqual([]);
    });

    it('asks anew after the next load of the page', async () => {
      const touch = deferred<unknown>();
      mockWebAuthn.get.mockReturnValueOnce(touch.promise);
      mockApproval.verifySelfApprovalWebAuthn.mockRejectedValueOnce(
        apiError(409, HardwareKeyErrorCode.STATUS_CONFLICT),
      );
      await confirm(BROWSER_SESSION);
      await waitFor(() => expect(mockWebAuthn.get).toHaveBeenCalled());
      missing();
      await act(async () => touch.resolve({ credentialId: 'c' }));
      await click('Back to the list');
      await choose(FIRST.comparisonCode);

      // the new connection works: a cancelled touch leads to its own screen again
      mockWebAuthn.get.mockRejectedValueOnce(cancelled());
      await click('Approve this YubiKey');
      expect(await heading(TITLES.cancelled)).toBeInTheDocument();
    });
  });

  it('closes the connection when the page goes away', async () => {
    const { unmount } = renderPage();
    await followed();

    unmount();

    expect(openStreams()).toEqual([]);
  });

  it('shows no list of the session before under a new token', async () => {
    const OTHER_SESSION = jwt({ role: 'Support', hardwareKey: 9 });
    await openEmpty();

    replaceSession(OTHER_SESSION);
    push([FIRST], mockStreams[0]);
    await waitFor(() => expect(mockStreams).toHaveLength(2));
    push([FIRST], mockStreams[0]);

    expect(await heading(TITLES.none)).toBeInTheDocument();
    expect(mockStreams[0].stop).toHaveBeenCalled();
    expect(openStreams().map(({ token }) => token)).toEqual([OTHER_SESSION]);
    push([SECOND]);
    expect(codes()).toEqual([expect.stringContaining(SECOND.comparisonCode)]);
  });

  it('follows with the new token after the own sign-in in the browser', async () => {
    mockHelper.getHelperStatus.mockRejectedValue(helperError('unreachable'));
    await confirm();
    await click('Confirm with two touches');

    expect(await heading(TITLES.done)).toBeInTheDocument();
    expect(mockStreams.map(({ token }) => token)).toEqual([PIV_SESSION, BROWSER_SESSION]);
    expect(openStreams()).toEqual([mockStreams[1]]);
  });
});

describe('with the DFX YubiKey app', () => {
  it('signs only in the namespace the API names, and shows the result from the answer', async () => {
    const answer = deferred<unknown>();
    mockApproval.verifySelfApproval.mockReturnValue(answer.promise);
    await confirm();

    expect(await heading('Checking your YubiKey')).toBeInTheDocument();
    expect(screen.getByTestId('spinner-md')).toBeInTheDocument();
    await waitFor(() => expect(mockApproval.verifySelfApproval).toHaveBeenCalled());
    expect(mockHelper.getHelperStatus).toHaveBeenCalledWith(HELPER_PROBE_TIMEOUT_MS);
    expect(mockHelper.signWithHelper).toHaveBeenCalledWith('approve me', NAMESPACE);
    expect(screen.queryByRole('heading', { name: TITLES.done })).not.toBeInTheDocument();

    await act(async () => answer.resolve(approvedKey(FIRST.id)));

    expect(await heading(TITLES.done)).toBeInTheDocument();
    expect(buttons()).toEqual([]);
    // no further read: the answer of the approval is the result
    expect(mockAuth.getStatus).toHaveBeenCalledTimes(1);
    expect(mockApproval.getSelfApprovals).toHaveBeenCalledTimes(1);
    expect(mockWebAuthn.get).not.toHaveBeenCalled();
  });

  it.each([
    ['names none', { id: FIRST.id, approved: false }],
    ['leaves it out', { id: FIRST.id }],
    ['is about another key', approvedKey(SECOND.id)],
    ['names no key', { approved: true }],
  ])('claims no approval for an answer that %s', async (_, answer) => {
    mockApproval.verifySelfApproval.mockResolvedValue(answer);
    await confirm();

    expect(await heading(TITLES.error)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: TITLES.done })).not.toBeInTheDocument();
  });

  // decided before the app is asked to sign: its status is enough
  const cannotSign: [string, () => void][] = [
    ['does not answer', () => mockHelper.getHelperStatus.mockRejectedValue(helperError('unreachable'))],
    ['answers its status with an error', () => mockHelper.getHelperStatus.mockRejectedValue(helperError('refused'))],
    ['has no YubiKey', () => mockHelper.getHelperStatus.mockResolvedValue({ version: '2.0.0', keyPresent: false })],
    [
      'names other namespaces only',
      () =>
        mockHelper.getHelperStatus.mockResolvedValue({
          version: '1.1.0',
          keyPresent: true,
          namespaces: ['login@api.dfx.swiss', 'enrollment@api.dfx.swiss'],
        }),
    ],
    ['names no namespaces', () => mockHelper.getHelperStatus.mockResolvedValue({ version: '1.0.0', keyPresent: true })],
  ];

  async function expectBrowserOffer(): Promise<void> {
    expect(await heading(TITLES.browser)).toBeInTheDocument();
    expect(buttons()).toEqual(['Confirm with two touches', 'Back to the list']);
    expect(mockApproval.verifySelfApproval).not.toHaveBeenCalled();
    // the touches start only on the click
    expect(mockAuth.createWebAuthnLoginOptions).not.toHaveBeenCalled();
  }

  it.each(cannotSign)('offers the browser without asking the app to sign when it %s', async (_, arrange) => {
    arrange();
    await confirm();

    await expectBrowserOffer();
    expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
  });

  it('compares with the namespace of the challenge, not with one it knows itself', async () => {
    mockApproval.createSelfApprovalChallenge.mockResolvedValue({
      challenge: 'c1',
      message: 'approve me',
      namespace: 'renamed@api.dfx.swiss',
      expiry: '2026-12-31T08:10:00.000Z',
    });
    await confirm();

    await expectBrowserOffer();
    expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
  });

  it.each([
    ['refuses the namespace', helperError('denied', 'namespace_refused')],
    ['refuses the message', helperError('denied', 'message_refused')],
    ['is gone meanwhile', helperError('unreachable')],
    ['gives an unreadable answer', helperError('invalid')],
  ])('offers the browser when the app names the namespace but %s', async (_, error) => {
    mockHelper.signWithHelper.mockRejectedValue(error);
    await confirm();

    await expectBrowserOffer();
    expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the account has no key for the browser', () => mockAuth.getStatus.mockResolvedValue(status({ paths: ['Piv'] }))],
    [
      'this browser has no WebAuthn',
      () => {
        mockWebAuthn.supported = false;
      },
    ],
  ])('says calmly that this device cannot confirm yet when %s', async (_, arrange) => {
    arrange();
    mockHelper.getHelperStatus.mockRejectedValue(helperError('unreachable'));
    await confirm();

    expect(await heading(TITLES.cannotConfirm)).toBeInTheDocument();
    expect(screen.getByText(/^Nothing was approved\. Ask a DFX administrator/)).toBeVisible();
    await click('Back to the list');
    expect(await heading(TITLES.choose)).toBeInTheDocument();
    expect(screen.getByRole('radio')).not.toBeChecked();
  });

  it('repeats the same confirmation after a wrong key', async () => {
    mockApproval.verifySelfApproval.mockRejectedValueOnce(apiError(403, HardwareKeyErrorCode.NOT_REGISTERED));
    await confirm();

    expect(await heading(TITLES.wrongKey)).toBeInTheDocument();
    await click('Try again');
    expect(await heading(TITLES.done)).toBeInTheDocument();
    expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(2);
    expect(mockWebAuthn.get).not.toHaveBeenCalled();
  });
});

describe('the two touches in the browser after the app could not confirm', () => {
  beforeEach(() => mockHelper.getHelperStatus.mockRejectedValue(helperError('unreachable')));

  it('signs in with the first touch and approves with the second, sent with the new session', async () => {
    const [first, second] = [deferred<unknown>(), deferred<unknown>()];
    mockWebAuthn.get.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    let approvalToken: string | undefined;
    mockApproval.createSelfApprovalWebAuthnOptions.mockImplementation(() => {
      approvalToken = mockClientToken;
      return Promise.resolve({ challenge: 'approval' });
    });
    await confirm();
    await click('Confirm with two touches');

    expect(await heading(TITLES.touch)).toBeInTheDocument();
    expect(
      screen.getByText('First of two touches, with the YubiKey that you already use on this site: it signs you in.'),
    ).toBeVisible();
    await act(async () => first.resolve({ credentialId: 'login-cred' }));

    expect(await screen.findByText('Second touch, with the same YubiKey: it approves your new YubiKey.')).toBeVisible();
    expect(mockAuth.verifyWebAuthnLogin).toHaveBeenCalledWith({ challenge: 'login', credentialId: 'login-cred' });
    expect(mockSetToken).toHaveBeenCalledWith(BROWSER_SESSION);
    expect(approvalToken).toBe(BROWSER_SESSION);
    await act(async () => second.resolve({ credentialId: 'approval-cred' }));

    expect(await heading(TITLES.done)).toBeInTheDocument();
    expect(mockApproval.verifySelfApprovalWebAuthn).toHaveBeenCalledTimes(1);
    expect(mockApproval.verifySelfApprovalWebAuthn).toHaveBeenCalledWith({
      keyId: FIRST.id,
      challenge: 'approval',
      credentialId: 'approval-cred',
    });
    // the new token does not load the page again
    expect(mockAuth.getStatus).toHaveBeenCalledTimes(1);
  });

  it('repeats the sign-in in the browser after a cancelled first touch', async () => {
    mockWebAuthn.get.mockRejectedValueOnce(cancelled());
    await confirm();
    await click('Confirm with two touches');

    expect(await heading(TITLES.cancelled)).toBeInTheDocument();
    expect(mockSetToken).not.toHaveBeenCalled();
    await click('Try again');
    expect(await heading(TITLES.done)).toBeInTheDocument();
    expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(1);
    expect(mockAuth.createWebAuthnLoginOptions).toHaveBeenCalledTimes(2);
  });

  it('repeats only the approval after a cancelled second touch', async () => {
    mockWebAuthn.get.mockResolvedValueOnce({ credentialId: 'login-cred' }).mockRejectedValueOnce(cancelled());
    await confirm();
    await click('Confirm with two touches');

    expect(await heading(TITLES.cancelled)).toBeInTheDocument();
    await click('Try again');
    expect(await heading(TITLES.done)).toBeInTheDocument();
    expect(mockAuth.verifyWebAuthnLogin).toHaveBeenCalledTimes(1);
    expect(mockApproval.createSelfApprovalWebAuthnOptions).toHaveBeenCalledTimes(2);
  });

  it.each([HardwareKeyErrorCode.NOT_REGISTERED, HardwareKeyErrorCode.APPROVAL_PENDING])(
    'says that this device cannot confirm when the API refuses the options with %s, without a touch',
    async (code) => {
      mockAuth.createWebAuthnLoginOptions.mockRejectedValue(apiError(403, code));
      await confirm();
      await click('Confirm with two touches');

      expect(await heading(TITLES.cannotConfirm)).toBeInTheDocument();
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
    },
  );

  it('shows an error when the options get no answer, without a touch', async () => {
    mockAuth.createWebAuthnLoginOptions.mockRejectedValue(apiError(500));
    await confirm();
    await click('Confirm with two touches');

    expect(await heading(TITLES.error)).toBeInTheDocument();
    expect(mockWebAuthn.get).not.toHaveBeenCalled();
  });

  it('names a wrong key when the API refuses the touched one', async () => {
    mockAuth.verifyWebAuthnLogin.mockRejectedValue(apiError(403, HardwareKeyErrorCode.NOT_REGISTERED));
    await confirm();
    await click('Confirm with two touches');

    expect(await heading(TITLES.wrongKey)).toBeInTheDocument();
    expect(mockApproval.createSelfApprovalWebAuthnOptions).not.toHaveBeenCalled();
  });
});

describe('a session proven in the browser', () => {
  it('confirms there with one touch, without the DFX YubiKey app and without another sign-in', async () => {
    const touch = deferred<unknown>();
    mockWebAuthn.get.mockReturnValue(touch.promise);
    await confirm(BROWSER_SESSION);

    expect(await heading(TITLES.touch)).toBeInTheDocument();
    expect(screen.getByText('Use the YubiKey that you already use on this site, not the new one.')).toBeVisible();
    expect(screen.queryByText(/two touches|second touch/i)).not.toBeInTheDocument();
    await act(async () => touch.resolve({ credentialId: 'cred' }));

    expect(await heading(TITLES.done)).toBeInTheDocument();
    expect(mockHelper.getHelperStatus).not.toHaveBeenCalled();
    expect(mockAuth.createWebAuthnLoginOptions).not.toHaveBeenCalled();
  });

  it('claims no approval for an answer about another key', async () => {
    mockApproval.verifySelfApprovalWebAuthn.mockResolvedValue(approvedKey(SECOND.id));
    await confirm(BROWSER_SESSION);

    expect(await heading(TITLES.error)).toBeInTheDocument();
  });

  it('approves only the second key after the first one was chosen and cancelled', async () => {
    mockApproval.getSelfApprovals.mockResolvedValue([FIRST, SECOND]);
    mockApproval.createSelfApprovalWebAuthnOptions.mockImplementation((id: number) =>
      Promise.resolve({ challenge: `approval-${id}` }),
    );
    mockApproval.verifySelfApprovalWebAuthn.mockResolvedValue(approvedKey(SECOND.id));
    mockWebAuthn.get.mockRejectedValueOnce(cancelled()).mockResolvedValueOnce({ credentialId: 'cred' });
    await confirm(BROWSER_SESSION);
    expect(await heading(TITLES.cancelled)).toBeInTheDocument();
    expect(mockApproval.createSelfApprovalWebAuthnOptions.mock.calls).toEqual([[FIRST.id]]);

    await click('Back to the list');
    await choose(SECOND.comparisonCode);
    await click('Approve this YubiKey');

    expect(await heading(TITLES.done)).toBeInTheDocument();
    expect(mockApproval.createSelfApprovalWebAuthnOptions.mock.calls).toEqual([[FIRST.id], [SECOND.id]]);
    expect(mockWebAuthn.get.mock.calls[1][0]).toEqual({ challenge: `approval-${SECOND.id}` });
    // the only verification of the whole visit: nothing of the first key
    expect(mockApproval.verifySelfApprovalWebAuthn.mock.calls).toEqual([
      [{ keyId: SECOND.id, challenge: `approval-${SECOND.id}`, credentialId: 'cred' }],
    ]);
    expect(screen.getByText(`Comparison code: ${SECOND.comparisonCode}`)).toBeVisible();
  });

  it('closes the open prompt when the page goes away, and ignores its late answer', async () => {
    const touch = deferred<unknown>();
    mockWebAuthn.get.mockReturnValue(touch.promise);
    const { unmount } = renderPage(BROWSER_SESSION);
    await choose(FIRST.comparisonCode);
    await click('Approve this YubiKey');
    await waitFor(() => expect(mockWebAuthn.get).toHaveBeenCalled());
    const signal = mockWebAuthn.get.mock.calls[0][1] as AbortSignal;
    expect(signal.aborted).toBe(false);

    unmount();

    expect(signal.aborted).toBe(true);
    await act(async () => touch.resolve({ credentialId: 'late' }));
    expect(mockApproval.verifySelfApprovalWebAuthn).not.toHaveBeenCalled();
  });

  it('ignores a late refusal of a request that the page left behind', async () => {
    const list = deferred<unknown>();
    mockApproval.getSelfApprovals.mockReturnValue(list.promise);
    const { unmount } = renderPage(BROWSER_SESSION);
    await waitFor(() => expect(mockApproval.getSelfApprovals).toHaveBeenCalled());

    unmount();
    await act(async () => list.reject(apiError(500)));

    expect(mockNavigate).not.toHaveBeenCalled();
  });
});

// both clicks reach the button before the page renders again (one act)
describe('a repeated click on the confirmation', () => {
  it.each([
    ['with the DFX YubiKey app', PIV_SESSION, 'createSelfApprovalChallenge', 'verifySelfApproval'],
    ['in the browser', BROWSER_SESSION, 'createSelfApprovalWebAuthnOptions', 'verifySelfApprovalWebAuthn'],
  ] as const)('sends one challenge and one verification %s', async (_, session, challenge, verification) => {
    renderPage(session);
    await choose(FIRST.comparisonCode);
    const button = screen.getByRole('button', { name: 'Approve this YubiKey' });

    await act(async () => {
      button.click();
      button.click();
    });

    expect(await heading(TITLES.done)).toBeInTheDocument();
    expect(mockApproval[challenge]).toHaveBeenCalledTimes(1);
    expect(mockApproval[verification]).toHaveBeenCalledTimes(1);
  });
});

describe('the refusals of the API', () => {
  it.each([
    [409, HardwareKeyErrorCode.STATUS_CONFLICT, 'This YubiKey is already approved', ['Back to the list']],
    [404, HardwareKeyErrorCode.NOT_FOUND, 'This registration no longer exists', ['Back to the list']],
    [
      403,
      HardwareKeyErrorCode.SELF_APPROVAL_NOT_ALLOWED,
      'A DFX administrator has to approve this YubiKey',
      ['Back to the list'],
    ],
    [401, HardwareKeyErrorCode.SIGNATURE_INVALID, TITLES.wrongKey, ['Try again', 'Back to the list']],
    [401, HardwareKeyErrorCode.CHALLENGE_INVALID, TITLES.error, ['Try again']],
    [403, HardwareKeyErrorCode.PROOF_REQUIRED, TITLES.signIn, ['Sign in again']],
    [500, undefined, TITLES.error, ['Try again']],
  ])('shows %s %s on its own screen', async (statusCode, code, title, actions) => {
    mockApproval.verifySelfApproval.mockRejectedValue(apiError(statusCode, code));
    await confirm();

    expect(await heading(title)).toHaveFocus();
    expect(buttons()).toEqual(actions);
  });

  // before any key is chosen there is no confirmation to try again: each state offers what helps
  const listRefusals = {
    keyRefused: [
      apiError(403, HardwareKeyErrorCode.APPROVAL_PENDING),
      apiError(403, HardwareKeyErrorCode.SELF_APPROVAL_NOT_ALLOWED),
      apiError(403, HardwareKeyErrorCode.NOT_REGISTERED),
      apiError(403, HardwareKeyErrorCode.PENDING),
      apiError(403, HardwareKeyErrorCode.REJECTED),
      apiError(403, HardwareKeyErrorCode.REVOKED),
      apiError(401, HardwareKeyErrorCode.SIGNATURE_INVALID),
      apiError(401, HardwareKeyErrorCode.CLIENT_DATA_INVALID),
      apiError(401, HardwareKeyErrorCode.COUNTER_REGRESSION),
    ],
    signIn: [
      apiError(403, HardwareKeyErrorCode.PROOF_REQUIRED),
      apiError(403, HardwareKeyErrorCode.SESSION_MISMATCH),
      apiError(403, HardwareKeyErrorCode.NOT_REQUIRED),
      apiError(401),
    ],
    error: [
      apiError(409, HardwareKeyErrorCode.STATUS_CONFLICT),
      apiError(404, HardwareKeyErrorCode.NOT_FOUND),
      apiError(401, HardwareKeyErrorCode.CHALLENGE_INVALID),
      apiError(503, HardwareKeyErrorCode.WEBAUTHN_UNAVAILABLE),
      apiError(403, 'SomeCodeOfTheFuture'),
      apiError(404),
      apiError(500),
      apiError(),
    ],
  };
  const named = (errors: ReturnType<typeof apiError>[]) =>
    errors.map((e): [string, unknown] => [`${e.statusCode ?? 'no answer'} ${e.code ?? ''}`.trim(), e]);

  async function expectSignInAgain(): Promise<void> {
    await click('Sign in again');
    expect(mockNavigate).toHaveBeenCalledWith('/login', { setRedirect: true });
    await waitFor(() => expect(mockLogout).toHaveBeenCalledTimes(1));
  }

  it.each(named(listRefusals.keyRefused))(
    'says that the key of the session cannot approve when the list is refused with %s',
    async (_, error) => {
      mockApproval.getSelfApprovals.mockRejectedValue(error);
      renderPage();

      expect(await heading(TITLES.keyRefused)).toHaveFocus();
      expect(buttons()).toEqual(['Sign in again', 'Check again']);
      expect(loadErrorStep(error)).toBe('key-refused');
      await expectSignInAgain();
    },
  );

  it('sends an inactive user to an administrator', async () => {
    const error = apiError(403, HardwareKeyErrorCode.USER_INACTIVE);
    mockApproval.getSelfApprovals.mockRejectedValue(error);
    renderPage();

    expect(await heading(TITLES.notOffered)).toBeInTheDocument();
    expect(screen.getByText(/ask a DFX administrator/)).toBeVisible();
    expect(loadErrorStep(error)).toBe('not-offered');
  });

  it('reads the list again after an administrator approved the key of the session', async () => {
    mockApproval.getSelfApprovals.mockRejectedValueOnce(apiError(403, HardwareKeyErrorCode.APPROVAL_PENDING));
    renderPage();

    expect(await heading(TITLES.keyRefused)).toBeInTheDocument();
    await click('Check again');
    expect(await heading(TITLES.choose)).toBeInTheDocument();
  });

  it.each(named(listRefusals.signIn))(
    'asks for a new sign-in and comes back here when the list is refused with %s',
    async (_, error) => {
      mockApproval.getSelfApprovals.mockRejectedValue(error);
      renderPage();

      expect(await heading(TITLES.signIn)).toBeInTheDocument();
      expect(buttons()).toEqual(['Sign in again']);
      expect(loadErrorStep(error)).toBe('session-expired');
      await expectSignInAgain();
    },
  );

  it.each(named(listRefusals.error))(
    'shows an error that a new load can solve when the list ends with %s',
    async (_, error) => {
      mockApproval.getSelfApprovals.mockRejectedValueOnce(error);
      renderPage();

      expect(await heading(TITLES.error)).toBeInTheDocument();
      expect(buttons()).toEqual(['Try again']);
      expect(loadErrorStep(error)).toBe('error');
      await click('Try again');
      expect(await heading(TITLES.choose)).toBeInTheDocument();
    },
  );

  it.each([
    ['already-approved', apiError(409, HardwareKeyErrorCode.STATUS_CONFLICT)],
    ['gone', apiError(404, HardwareKeyErrorCode.NOT_FOUND)],
    ['not-allowed', apiError(403, HardwareKeyErrorCode.SELF_APPROVAL_NOT_ALLOWED)],
    ['wrong-key', apiError(403, HardwareKeyErrorCode.NOT_REGISTERED)],
    ['wrong-key', apiError(403, HardwareKeyErrorCode.PENDING)],
    ['wrong-key', apiError(403, HardwareKeyErrorCode.REJECTED)],
    ['wrong-key', apiError(403, HardwareKeyErrorCode.REVOKED)],
    ['wrong-key', apiError(403, HardwareKeyErrorCode.APPROVAL_PENDING)],
    ['wrong-key', apiError(401, HardwareKeyErrorCode.SIGNATURE_INVALID)],
    ['wrong-key', apiError(401, HardwareKeyErrorCode.CLIENT_DATA_INVALID)],
    ['wrong-key', apiError(401, HardwareKeyErrorCode.COUNTER_REGRESSION)],
    ['session-expired', apiError(403, HardwareKeyErrorCode.PROOF_REQUIRED)],
    ['session-expired', apiError(403, HardwareKeyErrorCode.SESSION_MISMATCH)],
    ['session-expired', apiError(401)],
    ['cannot-confirm', apiError(503, HardwareKeyErrorCode.WEBAUTHN_UNAVAILABLE)],
    ['cannot-confirm', new HardwareKeyWebAuthnError('unsupported', 'unsupported')],
    ['cancelled', cancelled()],
    ['error', new HardwareKeyWebAuthnError('failed', 'failed')],
    ['error', apiError(401, HardwareKeyErrorCode.CHALLENGE_INVALID)],
    ['error', apiError(403, 'SomeCodeOfTheFuture')],
    ['error', apiError(404)],
    ['error', undefined],
  ])('leads to %s for %o', (step, error) => {
    expect(approveErrorStep(error)).toBe(step);
  });
});
