// The hardware-key gate in front of the staff screens: one test per state of the guided flow, with a faked local
// helper, a faked WebAuthn of the browser and a faked API. The auth context is a small real React state, so a new
// token re-renders the gate as the SDK's context does. The helper comes first (no touch, no click); WebAuthn is the
// fallback when the helper does not answer. Its prompt starts by itself once the page is in front (visible and
// focused): the page of these tests starts in the background, so the waiting screen of the step 'confirm' shows and a
// test brings the page to the front (bringToFront) to start the prompt; the start at once of a page in front, the wait
// itself and the guards against a second prompt have their own tests ('the automatic YubiKey prompt').
// The buttons other-tab-token, other-tab-pending and other-tab-logout of the harness set the token of this small auth
// state, and the tests name that "another tab". The gate of a running tab today does not see a token another tab
// renewed: the SDK's auth context reads the stored token only while its tab has none, and the one path that takes the
// stored token into a running tab (wallet.context.tsx, after a failed passkey wallet sign-in) is started where no gate
// is mounted. So these tests prove how the gate reacts to a new token in its auth state, not that a token of a real
// second tab reaches it.

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createContext, PropsWithChildren, StrictMode, useState, type JSX } from 'react';

interface FakeAuth {
  token?: string;
  setToken: (token?: string) => void;
  isLoggedIn: boolean;
}

const mockAuthContext = createContext<FakeAuth | undefined>(undefined);
const mockLogout = jest.fn(() => Promise.resolve());
const mockNavigate = jest.fn();
const mockSetToken = jest.fn();
let mockIsInitialized = true;

jest.mock('@dfx.swiss/react', () => ({
  useAuthContext: () => {
    const auth = jest.requireActual('react').useContext(mockAuthContext) as FakeAuth;
    return {
      session: auth.token ? { role: 'Account' } : undefined,
      getAuthToken: () => auth.token,
      setAuthToken: (token?: string) => {
        mockSetToken(token);
        auth.setToken(token);
      },
    };
  },
  useSessionContext: () => ({
    isLoggedIn: (jest.requireActual('react').useContext(mockAuthContext) as FakeAuth).isLoggedIn,
    logout: mockLogout,
  }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { MD: 'md', LG: 'lg' },
  StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
  StyledButtonWidth: { FULL: 'full' },
  StyledLoadingSpinner: () => <div data-testid="spinner" />,
  StyledButton: ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
}));

jest.mock('src/contexts/wallet.context', () => ({ useWalletContext: () => ({ isInitialized: mockIsInitialized }) }));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
const mockLayoutOptions = jest.fn();
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: (o: unknown) => mockLayoutOptions(o) }));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string, params?: Record<string, string>) =>
      Object.entries(params ?? {}).reduce((text, [name, value]) => text.split(`{{${name}}}`).join(value), key),
  }),
}));

const mockApi = {
  getStatus: jest.fn(),
  getOwnKeys: jest.fn(),
  createLoginChallenge: jest.fn(),
  verifyLogin: jest.fn(),
  createEnrollmentChallenge: jest.fn(),
  enroll: jest.fn(),
  createWebAuthnRegistrationOptions: jest.fn(),
  registerWebAuthn: jest.fn(),
  createWebAuthnLoginOptions: jest.fn(),
  verifyWebAuthnLogin: jest.fn(),
};
jest.mock('src/hooks/hardware-key.hook', () => ({
  ...jest.requireActual('src/hooks/hardware-key.hook'),
  useHardwareKeyAuth: () => mockApi,
}));

const mockHelper = { getHelperStatus: jest.fn(), signWithHelper: jest.fn(), getHelperAttestation: jest.fn() };
jest.mock('src/util/hardware-key-helper', () => ({
  ...jest.requireActual('src/util/hardware-key-helper'),
  getHelperStatus: (timeout?: number) => mockHelper.getHelperStatus(timeout),
  signWithHelper: (message: string, namespace: string) => mockHelper.signWithHelper(message, namespace),
  getHelperAttestation: () => mockHelper.getHelperAttestation(),
}));

// signals: the AbortSignal of every prompt, in the order of the calls of get
const mockWebAuthn = {
  supported: true,
  create: jest.fn(),
  get: jest.fn(),
  signals: [] as (AbortSignal | undefined)[],
};
jest.mock('src/util/hardware-key-webauthn', () => ({
  ...jest.requireActual('src/util/hardware-key-webauthn'),
  isWebAuthnSupported: () => mockWebAuthn.supported,
  createHardwareKeyCredential: (options: unknown) => mockWebAuthn.create(options),
  getHardwareKeyAssertion: (options: unknown, signal?: AbortSignal) => {
    mockWebAuthn.signals.push(signal);
    return mockWebAuthn.get(options);
  },
}));

import { HardwareKeyGate } from 'src/components/hardware-key/hardware-key-gate';
import {
  forgetHardwareKeyStatus,
  HARDWARE_KEY_POLL_MS,
  isHelperOutdated,
  signEnrollmentWithHelper,
} from 'src/hooks/hardware-key-gate.hook';
import { HardwareKeyHelperError, HELPER_PROBE_TIMEOUT_MS } from 'src/util/hardware-key-helper';
import { HardwareKeyWebAuthnError } from 'src/util/hardware-key-webauthn';

function jwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.signature`;
}

const inSeconds = (seconds: number) => Math.floor(Date.now() / 1000) + seconds;
const pendingToken = () => jwt({ role: 'Account', hardwareKeyUser: 7, exp: inSeconds(600) });
const provenToken = (seconds = 12 * 3600) => jwt({ role: 'Compliance', hardwareKey: 1, exp: inSeconds(seconds) });

const FINGERPRINT = 'SHA256:registered';
const OTHER_FINGERPRINT = 'SHA256:other';

// The approval of a key by an admin of another account, as the API's HardwareKeyDto sends it (approvedAt, approvedBy);
// a key no admin approved has approved false and neither field (the API leaves them out while they are null)
const APPROVAL = { approved: true, approvedAt: '2026-12-05T09:00:00.000Z', approvedBy: 900 };
// The stored key of a WebAuthn registration: a new key, approved by no admin
const NEW_CREDENTIAL = {
  id: 4,
  status: 'Active',
  path: 'WebAuthn',
  fingerprint: 'SHA256:new-credential',
  publicKey: 'webauthn-es256 MFkw',
  created: '2026-12-06T11:00:00.000Z',
  approved: false,
};

const LOGIN_NAMESPACE = 'login@api.dfx.swiss';
const ENROLLMENT_NAMESPACE = 'enrollment@api.dfx.swiss';

// A helper of the current contract: its status lists both namespaces of the API and its contract version.
const helperWith = (fingerprint: string, fields: Record<string, unknown> = {}) => ({
  version: '1',
  keyPresent: true,
  fingerprint,
  namespaces: [LOGIN_NAMESPACE, ENROLLMENT_NAMESPACE],
  contractVersion: 1,
  ...fields,
});

// A helper from before that contract: its status names no namespaces and
// no contract version, and it signs in the login namespace only, refusing every other one (400 namespace_refused).
const OUTDATED_HELPER = { version: '1', keyPresent: true, publicKey: 'ssh-ed25519 AAAA', fingerprint: FINGERPRINT };
const namespaceRefused = () => new HardwareKeyHelperError('denied', 'status 400', 'namespace_refused');
function withOutdatedHelper(): void {
  mockHelper.getHelperStatus.mockResolvedValue(OUTDATED_HELPER);
  mockHelper.signWithHelper.mockImplementation((_message: string, namespace: string) =>
    namespace === LOGIN_NAMESPACE
      ? Promise.resolve('-----BEGIN SSH SIGNATURE-----')
      : Promise.reject(namespaceRefused()),
  );
}

const apiError = (statusCode: number, code?: string) => Object.assign(new Error('api'), { statusCode, code });
const unreachable = () => new HardwareKeyHelperError('unreachable', 'down');

// A promise the test settles itself, for an answer that arrives later
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

const status = (fields: Record<string, unknown> = {}) => ({
  required: true,
  keyState: 'Active',
  fingerprint: FINGERPRINT,
  proven: false,
  paths: ['Piv'],
  nextStep: 'Login',
  ...fields,
});
const noKey = status({ keyState: 'None', fingerprint: undefined, paths: [], nextStep: 'Register' });
const webAuthnOnly = status({ paths: ['WebAuthn'] });
const bothPaths = status({ paths: ['Piv', 'WebAuthn'] });

function Harness({
  initialToken,
  isLoggedIn = true,
  children,
}: PropsWithChildren<{ initialToken?: string; isLoggedIn?: boolean }>) {
  const [token, setToken] = useState(initialToken);
  return (
    <mockAuthContext.Provider value={{ token, setToken, isLoggedIn }}>
      {children}
      <button type="button" data-testid="other-tab-token" onClick={() => setToken(provenToken(11 * 60 + 30))} />
      <button type="button" data-testid="other-tab-pending" onClick={() => setToken(pendingToken())} />
      <button type="button" data-testid="other-tab-logout" onClick={() => setToken(undefined)} />
    </mockAuthContext.Provider>
  );
}

function Tool(): JSX.Element {
  const [count, setCount] = useState(0);
  return (
    <button type="button" onClick={() => setCount(count + 1)}>
      staff tool {count}
    </button>
  );
}

function renderGate(initialToken: string | undefined = pendingToken(), isLoggedIn = true, proofFor?: string[]) {
  return render(
    <Harness initialToken={initialToken} isLoggedIn={isLoggedIn}>
      <HardwareKeyGate proofFor={proofFor}>
        <Tool />
      </HardwareKeyGate>
    </Harness>,
  );
}

const heading = (name: string) => screen.findByRole('heading', { name });
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const tool = () => screen.findByText('staff tool 0');

// the helper does not answer: the gate takes the WebAuthn fallback
function withoutHelper(): void {
  mockHelper.getHelperStatus.mockRejectedValue(unreachable());
}

// The page as the browser reports it: visible (document.visibilityState) and focused (document.hasFocus()).
const mockPage = { visible: false, focused: false };

// The page changes visibility or focus, with the events of the browser: visibilitychange on the document when the
// visibility changes, focus on the window when it gains the focus.
async function setPage(visible: boolean, focused: boolean): Promise<void> {
  await act(async () => {
    const visibilityChanged = mockPage.visible !== visible;
    const gainedFocus = !mockPage.focused && focused;
    mockPage.visible = visible;
    mockPage.focused = focused;
    if (visibilityChanged) document.dispatchEvent(new Event('visibilitychange'));
    if (gainedFocus) window.dispatchEvent(new Event('focus'));
  });
}

// the person comes to the page: visible and focused, so the waiting prompt starts
const bringToFront = () => setPage(true, true);

beforeEach(() => {
  jest.useRealTimers();
  forgetHardwareKeyStatus();
  jest.clearAllMocks();
  mockPage.visible = false;
  mockPage.focused = false;
  jest.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (mockPage.visible ? 'visible' : 'hidden'));
  jest.spyOn(document, 'hasFocus').mockImplementation(() => mockPage.focused);
  mockWebAuthn.signals = [];
  mockIsInitialized = true;
  mockWebAuthn.supported = true;
  mockApi.getStatus.mockResolvedValue(status());
  mockApi.getOwnKeys.mockResolvedValue([]);
  mockApi.createLoginChallenge.mockResolvedValue({
    challenge: 'c1',
    message: 'sign me',
    namespace: 'login@api.dfx.swiss',
    expiry: '2026-12-06T12:00:00.000Z',
  });
  mockApi.verifyLogin.mockImplementation(() => Promise.resolve({ accessToken: provenToken() }));
  mockApi.createEnrollmentChallenge.mockResolvedValue({
    challenge: 'e1',
    message: 'enroll me',
    namespace: 'enrollment@api.dfx.swiss',
    expiry: '2026-12-06T12:00:00.000Z',
  });
  mockApi.enroll.mockResolvedValue({
    id: 3,
    fingerprint: FINGERPRINT,
    publicKey: 'ssh-ed25519 AAAA',
    status: 'Active',
    path: 'Piv',
    created: '2026-12-06T11:00:00.000Z',
    approved: false,
  });
  mockApi.createWebAuthnRegistrationOptions.mockResolvedValue({ challenge: 'wr1', rp: { id: 'app.dfx.swiss' } });
  mockApi.registerWebAuthn.mockImplementation(() =>
    Promise.resolve({ key: NEW_CREDENTIAL, accessToken: provenToken() }),
  );
  mockApi.createWebAuthnLoginOptions.mockResolvedValue({ challenge: 'wl1', rpId: 'app.dfx.swiss' });
  mockApi.verifyWebAuthnLogin.mockImplementation(() => Promise.resolve({ accessToken: provenToken() }));
  mockHelper.getHelperStatus.mockResolvedValue(
    helperWith(FINGERPRINT, { version: '1.0.0', publicKey: 'ssh-ed25519 AAAA' }),
  );
  mockHelper.signWithHelper.mockResolvedValue('-----BEGIN SSH SIGNATURE-----');
  mockHelper.getHelperAttestation.mockResolvedValue({
    publicKey: 'ssh-ed25519 AAAA',
    attestation: 'ATTESTATION PEM',
    attestationIntermediate: 'F9 PEM',
  });
  mockWebAuthn.create.mockResolvedValue({ credentialId: 'cred', clientDataJSON: 'cd', attestationObject: 'ao' });
  mockWebAuthn.get.mockResolvedValue({
    credentialId: 'cred',
    clientDataJSON: 'cd',
    authenticatorData: 'ad',
    signature: 'sig',
  });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('HardwareKeyGate', () => {
  describe('sessions without a proof requirement', () => {
    it('shows the screen without a session', async () => {
      renderGate(undefined, false);
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.getStatus).not.toHaveBeenCalled();
    });

    it('shows the screen for a customer token without asking the API', async () => {
      renderGate(jwt({ role: 'User', exp: inSeconds(600) }));
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.getStatus).not.toHaveBeenCalled();
    });

    it('shows the screen for an unreadable token', async () => {
      renderGate('not-a-jwt');
      expect(await tool()).toBeInTheDocument();
    });

    it('shows the screen for a proven staff token, in the first render', () => {
      renderGate(provenToken());
      expect(screen.getByText('staff tool 0')).toBeInTheDocument();
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(mockApi.getStatus).not.toHaveBeenCalled();
    });

    it('shows the screen when the API needs no proof, and does not ask again for the same token', async () => {
      mockApi.getStatus.mockResolvedValue(status({ required: false }));
      const token = jwt({ role: 'Admin', exp: inSeconds(3600) });
      const { unmount } = renderGate(token);
      expect(await tool()).toBeInTheDocument();
      unmount();

      renderGate(token);
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.getStatus).toHaveBeenCalledTimes(1);
      expect(mockHelper.getHelperStatus).not.toHaveBeenCalled();
    });

    it('shows the screen when the API has no hardware-key routes (404)', async () => {
      mockApi.getStatus.mockRejectedValue(apiError(404));
      renderGate(jwt({ role: 'Support' }));
      expect(await tool()).toBeInTheDocument();
    });

    it('shows the screen when the session context does not count the token as signed in', async () => {
      renderGate(jwt({ role: 'Support', exp: inSeconds(600) }), false);
      expect(await tool()).toBeInTheDocument();
    });

    it('waits with a spinner while the wallet is not initialised', async () => {
      mockIsInitialized = false;
      renderGate();
      expect(await screen.findByRole('status', { name: 'Loading' })).toBeInTheDocument();
      expect(screen.queryByText('staff tool 0')).not.toBeInTheDocument();
    });
  });

  // The app has no switch of its own for the staff sign-in: the API's switch hardwareKeyLogin decides, through the
  // status answer `required`, whether a staff screen waits for the proof.
  describe("the API's switch hardwareKeyLogin", () => {
    it('opens the screen of a staff role token without a proof while the API does not require it (switch off)', async () => {
      mockApi.getStatus.mockResolvedValue(status({ required: false }));
      renderGate(jwt({ role: 'Support', exp: inSeconds(3600) }));

      expect(await tool()).toBeInTheDocument();
      expect(mockApi.getStatus).toHaveBeenCalledTimes(1);
      expect(mockApi.createLoginChallenge).not.toHaveBeenCalled();
      expect(mockHelper.getHelperStatus).not.toHaveBeenCalled();
    });

    it('asks a staff session for its proof while the API requires it (switch on)', async () => {
      renderGate();

      expect(screen.queryByText('staff tool 0')).not.toBeInTheDocument();
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.getStatus).toHaveBeenCalled();
      expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
    });
  });

  describe('local helper (preferred): no touch, no prompt, no click', () => {
    it('signs in by itself and never calls WebAuthn', async () => {
      renderGate();

      expect(await tool()).toBeInTheDocument();
      expect(mockHelper.getHelperStatus).toHaveBeenCalledWith(HELPER_PROBE_TIMEOUT_MS);
      expect(mockHelper.signWithHelper).toHaveBeenCalledWith('sign me', 'login@api.dfx.swiss');
      expect(mockApi.verifyLogin).toHaveBeenCalledWith('c1', '-----BEGIN SSH SIGNATURE-----');
      expect(mockSetToken).toHaveBeenCalledWith(expect.stringContaining('.'));
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
      expect(mockWebAuthn.create).not.toHaveBeenCalled();
      expect(mockApi.createWebAuthnLoginOptions).not.toHaveBeenCalled();
      expect(mockLayoutOptions).toHaveBeenCalledWith({ title: 'Staff sign-in' });
    });

    it('shows a busy screen while it works, with nothing to do', async () => {
      let release: () => void = () => undefined;
      mockHelper.getHelperStatus.mockReturnValue(
        new Promise((resolve) => {
          release = () => resolve(helperWith(FINGERPRINT));
        }),
      );
      renderGate();

      const busy = await screen.findByTestId('hardware-key-gate-working');
      expect(busy).toHaveAttribute('aria-busy', 'true');
      expect(screen.getByText('This takes a few seconds. You do not need to do anything.')).toBeVisible();
      expect(screen.queryByRole('button', { name: /./ })).not.toBeInTheDocument();

      await act(async () => release());
      expect(await tool()).toBeInTheDocument();
    });

    it('adds the first YubiKey of the account by itself and signs in with it right after', async () => {
      mockApi.getStatus.mockResolvedValue(noKey);
      renderGate();

      expect(await tool()).toBeInTheDocument();
      expect(mockApi.enroll).toHaveBeenCalledWith({
        challenge: 'e1',
        signature: '-----BEGIN SSH SIGNATURE-----',
        publicKey: 'ssh-ed25519 AAAA',
        attestation: 'ATTESTATION PEM',
        attestationIntermediate: 'F9 PEM',
      });
      expect(mockHelper.signWithHelper.mock.calls.map(([, namespace]) => namespace)).toEqual([
        'enrollment@api.dfx.swiss',
        'login@api.dfx.swiss',
      ]);
      expect(mockWebAuthn.create).not.toHaveBeenCalled();
      expect(screen.queryByText('Waiting for approval')).not.toBeInTheDocument();
    });

    it('asks once more silently when the challenge ran out', async () => {
      mockApi.verifyLogin
        .mockRejectedValueOnce(apiError(401, 'HardwareKeyChallengeInvalid'))
        .mockImplementation(() => Promise.resolve({ accessToken: provenToken() }));
      renderGate();

      expect(await tool()).toBeInTheDocument();
      expect(mockApi.createLoginChallenge).toHaveBeenCalledTimes(2);
    });

    it('shows the connection screen when the challenge runs out twice', async () => {
      mockApi.verifyLogin.mockRejectedValue(apiError(401, 'HardwareKeyChallengeInvalid'));
      renderGate();

      expect(await heading('Connection problem')).toBeInTheDocument();
      expect(mockApi.createLoginChallenge).toHaveBeenCalledTimes(2);
    });

    it('treats a helper that refuses its status as a missing YubiKey and continues once it is there', async () => {
      jest.useFakeTimers();
      mockHelper.getHelperStatus.mockRejectedValueOnce(new HardwareKeyHelperError('refused', 'no key'));
      renderGate();

      expect(await heading('Plug in your YubiKey')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /./ })).not.toBeInTheDocument();

      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS['key-missing'] as number);
      });
      expect(await tool()).toBeInTheDocument();
    });

    it('explains a helper that refuses to sign and does not ask it again by itself', async () => {
      jest.useFakeTimers();
      mockHelper.signWithHelper.mockRejectedValueOnce(new HardwareKeyHelperError('denied', 'origin'));
      renderGate();

      expect(await heading('The DFX YubiKey app refused the request')).toBeInTheDocument();
      await act(async () => {
        jest.advanceTimersByTime(3 * (HARDWARE_KEY_POLL_MS.error as number));
      });
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await tool()).toBeInTheDocument();
    });

    it('shows the connection screen for an unreadable helper answer', async () => {
      mockHelper.getHelperStatus.mockRejectedValueOnce(new HardwareKeyHelperError('invalid', 'garbage'));
      renderGate();
      expect(await heading('Connection problem')).toBeInTheDocument();
    });

    it('treats an unreadable signature of the helper as a connection problem and signs again by itself', async () => {
      jest.useFakeTimers();
      mockHelper.signWithHelper.mockRejectedValueOnce(new HardwareKeyHelperError('invalid', 'no signature'));
      renderGate();

      // unlike a refusal ('denied'), the kind 'invalid' is a network error: the gate re-checks by itself
      expect(await heading('Connection problem')).toBeInTheDocument();
      expect(
        screen.queryByRole('heading', { name: 'The DFX YubiKey app refused the request' }),
      ).not.toBeInTheDocument();
      expect(mockApi.verifyLogin).not.toHaveBeenCalled();

      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS.error as number);
      });
      expect(await tool()).toBeInTheDocument();
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(2);
      expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
    });

    // owner decision 2026-12-12: the sign-in of an account with a key on the helper path never adds a YubiKey that is
    // no key of the account; it names it and the page for a further YubiKey
    it('names a YubiKey that is no key of the account and adds nothing: "Try again" and the page for a further one', async () => {
      mockHelper.getHelperStatus.mockResolvedValue({ version: '1', keyPresent: true, fingerprint: OTHER_FINGERPRINT });
      mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyNotRegistered'));
      renderGate();

      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(
        screen.getByText(
          'The YubiKey plugged in is not the one registered for your account. Plug in your registered YubiKey. The sign-in continues by itself.',
        ),
      ).toBeVisible();
      expect(screen.getAllByRole('button').filter((b) => !b.dataset.testid)).toEqual([
        screen.getByRole('button', { name: 'Try again' }),
      ]);
      // only the login signature: no registration of the plugged-in YubiKey
      expect(mockApi.createEnrollmentChallenge).not.toHaveBeenCalled();
      expect(mockApi.enroll).not.toHaveBeenCalled();
      expect(mockHelper.getHelperAttestation).not.toHaveBeenCalled();
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);
      expect(mockHelper.signWithHelper).toHaveBeenCalledWith('sign me', 'login@api.dfx.swiss');

      fireEvent.click(screen.getByRole('link', { name: 'Add a further YubiKey' }));
      expect(mockNavigate).toHaveBeenCalledWith('/hardware-key/add');
      expect(mockApi.enroll).not.toHaveBeenCalled();
    });

    it('asks the helper again on "Try again" and signs in once the registered YubiKey is plugged in', async () => {
      mockHelper.getHelperStatus.mockResolvedValue({ version: '1', keyPresent: true, fingerprint: OTHER_FINGERPRINT });
      mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyNotRegistered'));
      renderGate();

      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      mockHelper.getHelperStatus.mockResolvedValue({ version: '1', keyPresent: true, fingerprint: FINGERPRINT });
      await click('Try again');

      expect(await tool()).toBeInTheDocument();
      expect(mockApi.verifyLogin).toHaveBeenCalledTimes(2);
      expect(mockApi.enroll).not.toHaveBeenCalled();
    });

    it('names an unknown YubiKey and signs again only once the helper names another one', async () => {
      jest.useFakeTimers();
      mockHelper.getHelperStatus.mockResolvedValue({ version: '1', keyPresent: true, fingerprint: OTHER_FINGERPRINT });
      mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyNotRegistered'));
      renderGate();

      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      // the login signature only
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);
      await act(async () => {
        jest.advanceTimersByTime(3 * (HARDWARE_KEY_POLL_MS['wrong-key'] as number));
      });
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);

      mockHelper.getHelperStatus.mockResolvedValue({ version: '1', keyPresent: true, fingerprint: FINGERPRINT });
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS['wrong-key'] as number);
      });
      expect(await tool()).toBeInTheDocument();
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(2);
      expect(mockApi.enroll).not.toHaveBeenCalled();
    });

    it('passes on another refusal of the registration of the own Pending YubiKey', async () => {
      mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyPending'));
      mockApi.enroll.mockRejectedValueOnce(apiError(400, 'HardwareKeyAttestationInvalid'));
      renderGate();

      expect(await heading('This is not a genuine YubiKey')).toBeInTheDocument();
    });

    // a refused registration inside the sign-in has its own screen, like a refused registration of the status
    it.each([
      ['HardwareKeyMismatch', 400],
      ['HardwareKeyPublicKeyInvalid', 400],
      ['HardwareKeyStatusConflict', 409],
    ])(
      'explains %s of the registration of the own Pending YubiKey, without a retry by itself',
      async (code, statusCode) => {
        jest.useFakeTimers();
        mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyPending'));
        mockApi.enroll.mockRejectedValueOnce(apiError(statusCode, code));
        renderGate();

        expect(await heading('The YubiKey could not be registered')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Connection problem' })).not.toBeInTheDocument();
        await act(async () => {
          jest.advanceTimersByTime(3 * (HARDWARE_KEY_POLL_MS.error as number));
        });
        expect(mockApi.enroll).toHaveBeenCalledTimes(1);
        expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);

        // "Try again" starts over on the helper path, never the WebAuthn registration
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await tool()).toBeInTheDocument();
        expect(mockApi.verifyLogin).toHaveBeenCalledTimes(2);
        expect(mockWebAuthn.create).not.toHaveBeenCalled();
      },
    );

    it("registers the account's own Pending YubiKey once and signs in with it, without an admin decision", async () => {
      mockHelper.getHelperStatus.mockResolvedValue(helperWith(OTHER_FINGERPRINT));
      mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyPending'));
      renderGate();

      expect(await tool()).toBeInTheDocument();
      // its own registration activates the Pending key
      expect(mockApi.enroll).toHaveBeenCalledTimes(1);
      expect(mockHelper.signWithHelper).toHaveBeenCalledWith('enroll me', 'enrollment@api.dfx.swiss');
      expect(mockApi.verifyLogin).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('heading', { name: 'This is not your registered YubiKey' })).not.toBeInTheDocument();
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
    });

    it('registers a Pending YubiKey once only: still Pending after that, the connection screen reads the status again', async () => {
      mockApi.verifyLogin
        .mockRejectedValueOnce(apiError(403, 'HardwareKeyPending'))
        .mockRejectedValueOnce(apiError(403, 'HardwareKeyPending'));
      renderGate();

      expect(await heading('Connection problem')).toBeInTheDocument();
      expect(mockApi.enroll).toHaveBeenCalledTimes(1);
      await click('Try again');
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.enroll).toHaveBeenCalledTimes(1);
    });

    it('names the own Pending YubiKey as another one when its registration is refused as registered already', async () => {
      mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyPending'));
      mockApi.enroll.mockRejectedValueOnce(apiError(409, 'HardwareKeyAlreadyRegistered'));
      renderGate();

      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(mockApi.enroll).toHaveBeenCalledTimes(1);
    });

    it.each(['HardwareKeyRejected', 'HardwareKeyRevoked'])(
      '%s of the verification means another key of the account signed',
      async (code) => {
        mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, code));
        renderGate();
        expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      },
    );

    // WebAuthn only when the helper does not answer: an unusable helper YubiKey stays on the helper path, also when the
    // account has a WebAuthn credential
    it.each([
      [
        'no key of the account',
        () => mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyNotRegistered')),
      ],
      ['revoked', () => mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyRevoked'))],
    ])('never switches to WebAuthn while the helper answers with a YubiKey %s', async (_case, refuse) => {
      mockApi.getStatus.mockResolvedValue(bothPaths);
      const helper = helperWith(OTHER_FINGERPRINT);
      mockHelper.getHelperStatus.mockResolvedValue(helper);
      refuse();
      renderGate();

      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(screen.queryByTestId('hardware-key-gate-confirm')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add this YubiKey' })).not.toBeInTheDocument();
      expect(mockApi.createWebAuthnLoginOptions).not.toHaveBeenCalled();
      expect(mockApi.createWebAuthnRegistrationOptions).not.toHaveBeenCalled();
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
      expect(mockWebAuthn.create).not.toHaveBeenCalled();
    });

    it('explains a registration the API refuses and runs it again on request', async () => {
      mockApi.getStatus.mockResolvedValue(noKey);
      mockApi.enroll.mockRejectedValueOnce(apiError(400, 'HardwareKeyAttestationInvalid'));
      renderGate();

      expect(await heading('This is not a genuine YubiKey')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.enroll).toHaveBeenCalledTimes(2);
    });

    // WebAuthn only when the helper does not answer: a refused helper registration leaves no retry behind that opens
    // the WebAuthn registration once the helper answers again
    it('asks the helper again after a refused registration, a stopped helper and a browser without WebAuthn', async () => {
      mockWebAuthn.supported = false;
      mockApi.getStatus.mockResolvedValue(noKey);
      mockApi.enroll.mockRejectedValueOnce(apiError(400, 'HardwareKeyAttestationInvalid'));
      renderGate();

      expect(await heading('This is not a genuine YubiKey')).toBeInTheDocument();

      // the helper stops
      withoutHelper();
      await click('Try again');
      expect(await heading('This browser cannot use your YubiKey')).toBeInTheDocument();

      // the helper is started again
      mockHelper.getHelperStatus.mockResolvedValue(helperWith(FINGERPRINT));
      await click('Check again');

      expect(await tool()).toBeInTheDocument();
      expect(mockApi.enroll).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('button', { name: 'Add this YubiKey' })).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Add your YubiKey' })).not.toBeInTheDocument();
      expect(mockApi.createWebAuthnRegistrationOptions).not.toHaveBeenCalled();
      expect(mockWebAuthn.create).not.toHaveBeenCalled();
    });

    // on the helper path a YubiKey registered already is never a key to sign in with, also for an account without any
    // key: the wrong-key screen asks for another one and re-checks by itself, as for an account with keys
    it('names a YubiKey registered already as another one for an account without a key and re-checks by itself', async () => {
      jest.useFakeTimers();
      mockApi.getStatus.mockResolvedValue(noKey);
      mockHelper.getHelperStatus.mockResolvedValue(helperWith(OTHER_FINGERPRINT));
      mockApi.enroll.mockRejectedValueOnce(apiError(409, 'HardwareKeyAlreadyRegistered'));
      renderGate();

      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'This YubiKey is already registered' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add this YubiKey' })).not.toBeInTheDocument();
      expect(mockApi.createLoginChallenge).not.toHaveBeenCalled();

      // the same YubiKey stays plugged in: the re-checks do not register it again
      await act(async () => {
        jest.advanceTimersByTime(3 * (HARDWARE_KEY_POLL_MS['wrong-key'] as number));
      });
      expect(mockApi.enroll).toHaveBeenCalledTimes(1);

      // another YubiKey is plugged in: the re-check adds it and signs in with it, without a click
      mockHelper.getHelperStatus.mockResolvedValue(helperWith(FINGERPRINT));
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS['wrong-key'] as number);
      });
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.enroll).toHaveBeenCalledTimes(2);
      expect(mockWebAuthn.create).not.toHaveBeenCalled();
    });

    it('keeps a refused registration on its screen instead of retrying by itself', async () => {
      jest.useFakeTimers();
      mockApi.getStatus.mockResolvedValue(noKey);
      mockApi.enroll.mockRejectedValueOnce(apiError(400, 'HardwareKeyMismatch'));
      renderGate();
      expect(await heading('The YubiKey could not be registered')).toBeInTheDocument();

      await act(async () => {
        jest.advanceTimersByTime(3 * (HARDWARE_KEY_POLL_MS.error as number));
      });
      expect(mockApi.enroll).toHaveBeenCalledTimes(1);
    });

    // no answer, or a server error: the registration may have gone through, so the gate reads the status again by
    // itself instead of naming a refusal
    it.each([
      ['an error without a code', () => new TypeError('Failed to fetch')],
      ['a server error without a code', () => apiError(500)],
      ['a server error with a code', () => apiError(503, 'ServiceUnavailable')],
    ])('shows %s of the helper registration as a connection problem and reads the status again', async (_, error) => {
      jest.useFakeTimers();
      mockApi.getStatus.mockResolvedValueOnce(noKey).mockResolvedValueOnce(noKey).mockResolvedValue(status());
      mockApi.enroll.mockRejectedValueOnce(error());
      renderGate();

      expect(await heading('Connection problem')).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'The YubiKey could not be registered' })).not.toBeInTheDocument();
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS.error as number);
      });

      // the API stored the key before its answer got lost: the status names it, the helper signs in without a second
      // registration
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.enroll).toHaveBeenCalledTimes(1);
      expect(mockApi.getStatus).toHaveBeenCalledTimes(3);
    });

    it('starts over when the account got a key in the meantime', async () => {
      mockApi.getStatus.mockResolvedValueOnce(noKey).mockResolvedValueOnce(noKey).mockResolvedValue(status());
      mockApi.enroll.mockRejectedValueOnce(apiError(403, 'HardwareKeyProofRequired'));
      renderGate();

      expect(await heading('Connection problem')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await tool()).toBeInTheDocument();
    });
  });

  // A helper that answers but cannot sign the registration challenge (its status does not list the challenge's
  // namespace, or it refuses it with 400 namespace_refused) sends only the registration step to WebAuthn, with the
  // hint to set the helper up again. It is never asked to sign a challenge in another namespace.
  describe('outdated helper: the registration takes the WebAuthn path', () => {
    const HINT =
      'Your DFX YubiKey app is outdated and cannot register your YubiKey, so this step uses your browser. Set up the DFX YubiKey app again on this computer with setup-yubikey-ssh.sh --person.';
    const hint = () => screen.queryByTestId('hardware-key-helper-outdated');
    const signedNamespaces = () => mockHelper.signWithHelper.mock.calls.map(([, namespace]) => namespace);

    it('registers the first YubiKey over WebAuthn when the helper names no namespaces, without asking it to sign', async () => {
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue(noKey);
      renderGate();

      expect(await heading('Add your YubiKey')).toBeInTheDocument();
      expect(screen.getByTestId('hardware-key-helper-outdated')).toHaveTextContent(HINT);
      expect(
        screen.queryByRole('heading', { name: 'The DFX YubiKey app refused the request' }),
      ).not.toBeInTheDocument();
      // the challenge came from the API, but the helper was not asked: its status does not name the namespace
      expect(mockApi.createEnrollmentChallenge).toHaveBeenCalledTimes(1);
      expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
      expect(mockApi.enroll).not.toHaveBeenCalled();

      await click('Add this YubiKey');
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.registerWebAuthn).toHaveBeenCalledWith(expect.objectContaining({ challenge: 'wr1' }));
      expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
    });

    it('takes the WebAuthn path when the helper names other namespaces only', async () => {
      mockHelper.getHelperStatus.mockResolvedValue(helperWith(FINGERPRINT, { namespaces: [LOGIN_NAMESPACE] }));
      mockApi.getStatus.mockResolvedValue(noKey);
      renderGate();

      expect(await heading('Add your YubiKey')).toBeInTheDocument();
      expect(hint()).toBeInTheDocument();
      expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
    });

    it('takes the WebAuthn path when the helper refuses the namespace it named, and never signs in another one', async () => {
      mockApi.getStatus.mockResolvedValue(noKey);
      mockHelper.signWithHelper.mockRejectedValue(namespaceRefused());
      renderGate();

      expect(await heading('Add your YubiKey')).toBeInTheDocument();
      expect(hint()).toBeInTheDocument();
      // one signature, of the registration challenge in its own namespace: no second try, no other namespace
      expect(mockHelper.signWithHelper.mock.calls).toEqual([['enroll me', ENROLLMENT_NAMESPACE]]);
      expect(mockApi.enroll).not.toHaveBeenCalled();
      expect(mockApi.verifyLogin).not.toHaveBeenCalled();
    });

    it('keeps the refusal screen for any other refusal of the registration signature', async () => {
      mockApi.getStatus.mockResolvedValue(noKey);
      mockHelper.signWithHelper.mockRejectedValue(new HardwareKeyHelperError('denied', 'status 403', 'origin_refused'));
      renderGate();

      expect(await heading('The DFX YubiKey app refused the request')).toBeInTheDocument();
      expect(hint()).not.toBeInTheDocument();
      expect(mockWebAuthn.create).not.toHaveBeenCalled();
    });

    it('keeps the refusal screen when the helper refuses the login namespace', async () => {
      mockHelper.signWithHelper.mockRejectedValue(namespaceRefused());
      renderGate();

      expect(await heading('The DFX YubiKey app refused the request')).toBeInTheDocument();
      expect(hint()).not.toBeInTheDocument();
      expect(signedNamespaces()).toEqual([LOGIN_NAMESPACE]);
    });

    it('signs in through an outdated helper whose YubiKey is a key of the account', async () => {
      withOutdatedHelper();
      renderGate();

      expect(await tool()).toBeInTheDocument();
      expect(signedNamespaces()).toEqual([LOGIN_NAMESPACE]);
      expect(mockApi.createEnrollmentChallenge).not.toHaveBeenCalled();
      expect(mockWebAuthn.create).not.toHaveBeenCalled();
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
    });

    it("adds the browser key over WebAuthn when the helper cannot register the account's own Pending YubiKey", async () => {
      withOutdatedHelper();
      mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyPending'));
      renderGate();

      expect(await heading('Add your YubiKey')).toBeInTheDocument();
      expect(hint()).toBeInTheDocument();
      // the login signature only: the registration challenge is not signed by a helper that does not list its namespace
      expect(signedNamespaces()).toEqual([LOGIN_NAMESPACE]);
      expect(mockApi.createEnrollmentChallenge).toHaveBeenCalledTimes(1);
      expect(mockApi.enroll).not.toHaveBeenCalled();

      await click('Add this YubiKey');
      expect(await tool()).toBeInTheDocument();
    });

    it('confirms with the touch when the account also has a WebAuthn key and the helper cannot register', async () => {
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue(bothPaths);
      mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyPending'));
      renderGate();

      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      expect(hint()).toBeInTheDocument();
      expect(signedNamespaces()).toEqual([LOGIN_NAMESPACE]);

      await bringToFront();
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.verifyWebAuthnLogin).toHaveBeenCalledTimes(1);
    });

    it('registers nothing for an account with WebAuthn keys only: the wrong-key screen, without the hint', async () => {
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      renderGate();

      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Add a further YubiKey' })).toBeVisible();
      expect(hint()).not.toBeInTheDocument();
      expect(mockApi.createEnrollmentChallenge).not.toHaveBeenCalled();
      expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
    });

    it('keeps the hint on a cancelled touch and on a touched YubiKey that is no key of the account', async () => {
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue(bothPaths);
      mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyPending'));
      mockWebAuthn.get.mockRejectedValueOnce(new HardwareKeyWebAuthnError('cancelled', 'cancelled'));
      renderGate();

      await bringToFront();
      expect(await heading('The confirmation was cancelled')).toBeInTheDocument();
      expect(hint()).toBeInTheDocument();

      mockApi.verifyWebAuthnLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyNotRegistered'));
      await click('Try again');
      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(hint()).toBeInTheDocument();
    });

    it('keeps the hint on an error of the WebAuthn registration and does not check again by itself', async () => {
      jest.useFakeTimers();
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue(noKey);
      mockApi.registerWebAuthn.mockRejectedValueOnce(apiError(503));
      renderGate();

      await click('Add this YubiKey');
      expect(await heading('Connection problem')).toBeInTheDocument();
      expect(hint()).toBeInTheDocument();

      // each re-check would ask the API for another registration challenge: the screen waits for "Try again"
      const statusCalls = mockApi.getStatus.mock.calls.length;
      await act(async () => {
        jest.advanceTimersByTime(3 * (HARDWARE_KEY_POLL_MS.error as number));
      });
      expect(screen.getByRole('heading', { name: 'Connection problem' })).toBeInTheDocument();
      expect(mockApi.getStatus).toHaveBeenCalledTimes(statusCalls);
      expect(mockApi.createEnrollmentChallenge).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await heading('Add your YubiKey')).toBeInTheDocument();
      expect(mockApi.createEnrollmentChallenge).toHaveBeenCalledTimes(2);
    });

    // the flag belongs to the step: once the step is done, a later screen (the renewal, its error) shows no hint
    it('shows no hint on an error of the renewal after a registration over the fallback', async () => {
      jest.useFakeTimers();
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue(noKey);
      mockApi.registerWebAuthn.mockResolvedValueOnce({
        key: NEW_CREDENTIAL,
        accessToken: provenToken(11 * 60 + 30),
      });
      renderGate();

      await click('Add this YubiKey');
      expect(await tool()).toBeInTheDocument();

      mockApi.getStatus.mockRejectedValue(apiError(403, 'HardwareKeyUserInactive'));
      await act(async () => {
        jest.advanceTimersByTime(2 * 60 * 1000);
      });
      expect(await heading('The staff area is not available for your account')).toBeInTheDocument();
      expect(hint()).not.toBeInTheDocument();
    });

    it('shows no hint on an error of the renewal after a proof of another tab', async () => {
      jest.useFakeTimers();
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue(noKey);
      renderGate();
      expect(await heading('Add your YubiKey')).toBeInTheDocument();
      expect(hint()).toBeInTheDocument();

      // another tab proves the session: the gate opens without a step of its own
      fireEvent.click(screen.getByTestId('other-tab-token'));
      expect(await tool()).toBeInTheDocument();

      mockApi.getStatus.mockRejectedValue(apiError(503));
      await act(async () => {
        jest.advanceTimersByTime(2 * 60 * 1000);
      });
      expect(await heading('Connection problem')).toBeInTheDocument();
      expect(hint()).not.toBeInTheDocument();
    });

    it('shows no hint under "Please sign in again" when the sign-in runs out on the outdated path', async () => {
      jest.useFakeTimers();
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue(noKey);
      renderGate(jwt({ role: 'Account', hardwareKeyUser: 7, exp: inSeconds(30) }));
      expect(await heading('Add your YubiKey')).toBeInTheDocument();
      expect(hint()).toBeInTheDocument();

      await act(async () => {
        jest.advanceTimersByTime(31_000);
      });
      expect(await heading('Please sign in again')).toBeInTheDocument();
      expect(hint()).not.toBeInTheDocument();
    });

    it('forgets the outdated helper once a set-up helper answers: no stale hint, and the gate looks again by itself', async () => {
      jest.useFakeTimers();
      withOutdatedHelper();
      mockWebAuthn.supported = false;
      mockApi.getStatus.mockResolvedValue(noKey);
      renderGate();
      expect(await heading('This browser cannot use your YubiKey')).toBeInTheDocument();

      // set up again, but no YubiKey plugged in yet
      mockHelper.getHelperStatus.mockResolvedValue({ ...helperWith(FINGERPRINT), keyPresent: false });
      fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
      expect(await heading('Plug in your YubiKey')).toBeInTheDocument();
      expect(hint()).not.toBeInTheDocument();

      // the key-missing screen looks again by itself (an outdated helper would stop that): plugged in, it registers
      mockHelper.getHelperStatus.mockResolvedValue(helperWith(FINGERPRINT));
      mockHelper.signWithHelper.mockResolvedValue('-----BEGIN SSH SIGNATURE-----');
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS['key-missing'] as number);
      });
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.enroll).toHaveBeenCalledTimes(1);
    });

    it('shows no stale hint on a refusal of the set-up helper', async () => {
      withOutdatedHelper();
      mockWebAuthn.supported = false;
      mockApi.getStatus.mockResolvedValue(noKey);
      renderGate();
      expect(await heading('This browser cannot use your YubiKey')).toBeInTheDocument();

      mockHelper.getHelperStatus.mockResolvedValue(helperWith(FINGERPRINT));
      mockHelper.signWithHelper.mockRejectedValue(new HardwareKeyHelperError('denied', 'status 403', 'origin_refused'));
      fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
      expect(await heading('The DFX YubiKey app refused the request')).toBeInTheDocument();
      expect(hint()).not.toBeInTheDocument();
    });

    it('hides the hint while the touch runs', async () => {
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue(noKey);
      mockWebAuthn.create.mockReturnValue(new Promise(() => undefined));
      renderGate();

      await click('Add this YubiKey');
      expect(await heading('Touch your YubiKey')).toBeInTheDocument();
      expect(hint()).not.toBeInTheDocument();
    });

    it('says that neither the browser nor the helper can register, and does not check again by itself', async () => {
      jest.useFakeTimers();
      withOutdatedHelper();
      mockWebAuthn.supported = false;
      mockApi.getStatus.mockResolvedValue(noKey);
      renderGate();

      expect(await heading('This browser cannot use your YubiKey')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Neither this browser nor the DFX YubiKey app on this computer can register your YubiKey. Set up the DFX YubiKey app again on this computer with setup-yubikey-ssh.sh --person, or use a current version of Chrome, Edge, Firefox or Safari. Then press "Check again".',
        ),
      ).toBeInTheDocument();
      // the hint says that the step uses the browser: not where the browser cannot
      expect(hint()).not.toBeInTheDocument();
      await act(async () => {
        jest.advanceTimersByTime(3 * (HARDWARE_KEY_POLL_MS.unsupported as number));
      });
      expect(mockApi.createEnrollmentChallenge).toHaveBeenCalledTimes(1);

      // "Check again" asks the helper again: set up again, it registers its YubiKey itself
      mockHelper.getHelperStatus.mockResolvedValue(helperWith(FINGERPRINT));
      mockHelper.signWithHelper.mockResolvedValue('-----BEGIN SSH SIGNATURE-----');
      fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.enroll).toHaveBeenCalledTimes(1);
    });

    it('shows no hint when the helper does not answer at all', async () => {
      withoutHelper();
      mockApi.getStatus.mockResolvedValue(noKey);
      renderGate();

      expect(await heading('Add your YubiKey')).toBeInTheDocument();
      expect(hint()).not.toBeInTheDocument();
    });
  });

  // with the real client of the helper: a helper that sends the headers of its status and then stalls counts as not
  // answering, so the check ends in the WebAuthn path as for a helper that sends nothing
  describe('a helper whose answer stalls', () => {
    const realFetch = global.fetch;
    afterEach(() => {
      global.fetch = realFetch;
    });

    it('leaves "Checking your YubiKey" for the WebAuthn path once the probe time is up', async () => {
      jest.useFakeTimers();
      global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: () => new Promise(() => undefined) });
      const actual = jest.requireActual('src/util/hardware-key-helper');
      mockHelper.getHelperStatus.mockImplementation((timeout?: number) => actual.getHelperStatus(timeout));
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      renderGate();

      expect(await heading('Checking your YubiKey')).toBeInTheDocument();
      await act(async () => {
        jest.advanceTimersByTime(HELPER_PROBE_TIMEOUT_MS);
      });
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
    });
  });

  describe('signEnrollmentWithHelper', () => {
    const challenge = { message: 'enroll me', namespace: ENROLLMENT_NAMESPACE };

    it('signs the challenge in its own namespace when the helper names it', async () => {
      await expect(signEnrollmentWithHelper(helperWith(FINGERPRINT), challenge)).resolves.toBe(
        '-----BEGIN SSH SIGNATURE-----',
      );
      expect(mockHelper.signWithHelper).toHaveBeenCalledWith('enroll me', ENROLLMENT_NAMESPACE);
    });

    it('does not ask a helper that does not name the namespace', async () => {
      const error = await signEnrollmentWithHelper(OUTDATED_HELPER, challenge).catch((e) => e);
      expect(isHelperOutdated(error)).toBe(true);
      expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
    });

    it('reads a refused namespace as an outdated helper', async () => {
      mockHelper.signWithHelper.mockRejectedValueOnce(namespaceRefused());
      const error = await signEnrollmentWithHelper(helperWith(FINGERPRINT), challenge).catch((e) => e);
      expect(isHelperOutdated(error)).toBe(true);
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['another refusal of the helper', new HardwareKeyHelperError('denied', 'status 403', 'origin_refused')],
      ['a refusal without a code', new HardwareKeyHelperError('denied', 'status 403')],
      ['a helper that stops answering', new HardwareKeyHelperError('unreachable', 'down')],
      ['an error of another kind', new Error('boom')],
    ])('passes on %s unchanged', async (_case, failure) => {
      mockHelper.signWithHelper.mockRejectedValueOnce(failure);
      const error = await signEnrollmentWithHelper(helperWith(FINGERPRINT), challenge).catch((e) => e);
      expect(error).toBe(failure);
      expect(isHelperOutdated(error)).toBe(false);
    });
  });

  describe('WebAuthn fallback: the helper does not answer', () => {
    beforeEach(() => withoutHelper());

    it('waits without a button while the page is in the background, then asks for the touch by itself and signs in; the helper never signs', async () => {
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      renderGate();

      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Confirm with your YubiKey' })).toHaveFocus());
      expect(
        screen.getByText(
          'Plug in your YubiKey: the YubiKey prompt of your browser starts as soon as this page is in front. If nothing happens, click into this page.',
        ),
      ).toBeVisible();
      expect(screen.queryAllByRole('button').filter((b) => !b.dataset.testid)).toEqual([]);
      expect(mockWebAuthn.get).not.toHaveBeenCalled();

      await bringToFront();

      expect(await tool()).toBeInTheDocument();
      expect(mockWebAuthn.get).toHaveBeenCalledWith({ challenge: 'wl1', rpId: 'app.dfx.swiss' });
      expect(mockApi.verifyWebAuthnLogin).toHaveBeenCalledWith({
        challenge: 'wl1',
        credentialId: 'cred',
        clientDataJSON: 'cd',
        authenticatorData: 'ad',
        signature: 'sig',
      });
      expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
      expect(mockApi.createLoginChallenge).not.toHaveBeenCalled();
    });

    it('shows the touch prompt while the browser waits for the YubiKey', async () => {
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      mockWebAuthn.get.mockReturnValue(new Promise(() => undefined));
      renderGate();

      await bringToFront();
      expect(await heading('Touch your YubiKey')).toBeInTheDocument();
      expect(screen.getByTestId('hardware-key-gate-touch')).toHaveAttribute('aria-busy', 'true');
    });

    it('adds the first YubiKey with one button and one touch and signs in at once, without any approval', async () => {
      mockApi.getStatus.mockResolvedValue(noKey);
      renderGate();

      expect(await heading('Add your YubiKey')).toBeInTheDocument();
      await click('Add this YubiKey');

      expect(await tool()).toBeInTheDocument();
      expect(mockWebAuthn.create).toHaveBeenCalledWith({ challenge: 'wr1', rp: { id: 'app.dfx.swiss' } });
      expect(mockApi.registerWebAuthn).toHaveBeenCalledWith({
        challenge: 'wr1',
        credentialId: 'cred',
        clientDataJSON: 'cd',
        attestationObject: 'ao',
      });
      expect(mockApi.verifyWebAuthnLogin).not.toHaveBeenCalled();
      expect(mockApi.enroll).not.toHaveBeenCalled();
    });

    it('explains a cancelled prompt and asks for the touch again on request', async () => {
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      mockWebAuthn.get.mockRejectedValueOnce(new HardwareKeyWebAuthnError('cancelled', 'NotAllowedError'));
      renderGate();

      await bringToFront();
      expect(await heading('The confirmation was cancelled')).toBeInTheDocument();

      await click('Try again');
      expect(await tool()).toBeInTheDocument();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(2);
    });

    it('asks for the registration touch again after a cancelled registration', async () => {
      mockApi.getStatus.mockResolvedValue(noKey);
      mockWebAuthn.create.mockRejectedValueOnce(new HardwareKeyWebAuthnError('cancelled', 'NotAllowedError'));
      renderGate();

      await click('Add this YubiKey');
      expect(await heading('The confirmation was cancelled')).toBeInTheDocument();
      // "Try again" adds the YubiKey already: no second button for the same registration
      expect(screen.queryByRole('button', { name: 'Add this YubiKey' })).not.toBeInTheDocument();
      await click('Try again');
      expect(await tool()).toBeInTheDocument();
      expect(mockWebAuthn.create).toHaveBeenCalledTimes(2);
    });

    it('refuses a security key that is no genuine YubiKey, and a synced passkey', async () => {
      mockApi.getStatus.mockResolvedValue(noKey);
      mockApi.registerWebAuthn.mockRejectedValueOnce(apiError(400, 'HardwareKeyAttestationInvalid'));
      renderGate();

      await click('Add this YubiKey');
      expect(await heading('This is not a genuine YubiKey')).toBeInTheDocument();
      await click('Try again');
      expect(await heading('Add your YubiKey')).toBeInTheDocument();
    });

    it('names an unknown YubiKey at the touch', async () => {
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      mockApi.verifyWebAuthnLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyRevoked'));
      renderGate();

      await bringToFront();
      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(
        screen.getByText('The YubiKey you touched is not registered for your account. Use your registered YubiKey.'),
      ).toBeVisible();
      await click('Try again');
      expect(await tool()).toBeInTheDocument();
    });

    // owner decision 2026-12-12: a further YubiKey is added on /hardware-key/add, never on the sign-in of an account
    // with a registered key; the touch screens offer the confirmation only
    const addButton = () => screen.queryByRole('button', { name: 'Add this YubiKey' });
    const furtherKeyLink = () => screen.queryByRole('link', { name: 'Add a further YubiKey' });

    it('offers no button on the confirmation screen of an account with a registered YubiKey', async () => {
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      renderGate();

      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      expect(screen.queryAllByRole('button').filter((b) => !b.dataset.testid)).toEqual([]);
      expect(addButton()).not.toBeInTheDocument();
      expect(furtherKeyLink()).not.toBeInTheDocument();
      expect(mockApi.createWebAuthnRegistrationOptions).not.toHaveBeenCalled();
    });

    it('explains a cancelled touch with "Try again" only and names the page for a further YubiKey', async () => {
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      // the browser answers a YubiKey without a credential of the account like a cancelled prompt
      mockWebAuthn.get.mockRejectedValueOnce(new HardwareKeyWebAuthnError('cancelled', 'NotAllowedError'));
      renderGate();

      await bringToFront();
      expect(await heading('The confirmation was cancelled')).toBeInTheDocument();
      // one wording for every cause, also a browser that refused to open its window without a click
      expect(
        screen.getByText(
          'The YubiKey was not touched in time, the window of the browser was closed, or the browser did not open its window. Try again.',
        ),
      ).toBeVisible();
      expect(addButton()).not.toBeInTheDocument();
      expect(screen.getByTestId('hardware-key-further-key')).toHaveTextContent(
        'Is this YubiKey not registered for your account yet, for example a replacement for a lost one? Add it first on the page: Add a further YubiKey',
      );
      const link = furtherKeyLink() as HTMLElement;
      expect(link).toHaveAttribute('href', '/hardware-key/add');

      // the link leads to the page; the sign-in registers nothing
      fireEvent.click(link);
      expect(mockNavigate).toHaveBeenCalledWith('/hardware-key/add');
      expect(mockApi.createWebAuthnRegistrationOptions).not.toHaveBeenCalled();
      expect(mockWebAuthn.create).not.toHaveBeenCalled();
    });

    it('says plainly that the touched YubiKey is not registered and names the page for a further one', async () => {
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      mockApi.verifyWebAuthnLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyNotRegistered'));
      renderGate();

      await bringToFront();
      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
      expect(addButton()).not.toBeInTheDocument();
      fireEvent.click(furtherKeyLink() as HTMLElement);
      expect(mockNavigate).toHaveBeenCalledWith('/hardware-key/add');
      expect(mockApi.registerWebAuthn).not.toHaveBeenCalled();
    });

    it('names no page for a further YubiKey after a cancelled first registration', async () => {
      mockApi.getStatus.mockResolvedValue(noKey);
      mockWebAuthn.create.mockRejectedValueOnce(new HardwareKeyWebAuthnError('cancelled', 'NotAllowedError'));
      renderGate();

      await click('Add this YubiKey');
      expect(await heading('The confirmation was cancelled')).toBeInTheDocument();
      expect(furtherKeyLink()).not.toBeInTheDocument();
      // the registration is started by its button, so its cancelled screen keeps its own text
      expect(
        screen.getByText('The YubiKey was not touched in time, or the window of the browser was closed. Try again.'),
      ).toBeVisible();
    });

    it('names a YubiKey whose credential the account has already', async () => {
      mockApi.getStatus.mockResolvedValue(noKey);
      mockWebAuthn.create.mockRejectedValueOnce(new HardwareKeyWebAuthnError('registered', 'InvalidStateError'));
      renderGate();

      await click('Add this YubiKey');
      expect(await heading('This YubiKey is already registered')).toBeInTheDocument();
      // it can be the account's own YubiKey whose registration answer got lost: "Try again" signs in with it
      expect(
        screen.getByText(
          'If this YubiKey is your registered one, press "Try again" to sign in with it. Otherwise use another YubiKey or contact a DFX administrator.',
        ),
      ).toBeVisible();
    });

    // the API stored the key, but its answer got lost: no dead end between the register and the already-registered
    // screen, "Try again" reads the status and ends on the touch screen of the stored key
    it('reaches the touch screen when the answer of a stored registration got lost', async () => {
      mockApi.getStatus.mockResolvedValue(noKey);
      mockApi.registerWebAuthn.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      renderGate();

      await click('Add this YubiKey');
      expect(await heading('Connection problem')).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'The YubiKey could not be registered' })).not.toBeInTheDocument();

      // the browser holds the credential now and refuses a second one for the same YubiKey
      mockWebAuthn.create.mockRejectedValueOnce(new HardwareKeyWebAuthnError('registered', 'InvalidStateError'));
      await click('Try again');
      expect(await heading('Add your YubiKey')).toBeInTheDocument();
      await click('Add this YubiKey');
      expect(await heading('This YubiKey is already registered')).toBeInTheDocument();

      // the status now names the stored credential
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      const statusReads = mockApi.getStatus.mock.calls.length;
      await click('Try again');
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      expect(mockApi.getStatus.mock.calls.length).toBe(statusReads + 1);

      await bringToFront();
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.registerWebAuthn).toHaveBeenCalledTimes(1);
      expect(mockWebAuthn.create).toHaveBeenCalledTimes(2);
    });

    it('reads the status again after the API answers a registration with HardwareKeyAlreadyRegistered', async () => {
      mockApi.getStatus.mockResolvedValue(noKey);
      mockApi.registerWebAuthn.mockRejectedValueOnce(apiError(409, 'HardwareKeyAlreadyRegistered'));
      renderGate();

      await click('Add this YubiKey');
      expect(await heading('This YubiKey is already registered')).toBeInTheDocument();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      await click('Try again');
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
    });

    it('shows a network error during a registration as a connection problem and offers the registration again', async () => {
      jest.useFakeTimers();
      mockApi.getStatus.mockResolvedValue(noKey);
      mockApi.registerWebAuthn.mockRejectedValueOnce(apiError(502));
      renderGate();

      await click('Add this YubiKey');
      expect(await heading('Connection problem')).toBeInTheDocument();
      const statusReads = mockApi.getStatus.mock.calls.length;

      // the gate reads the status again by itself, never a touch by itself: the key was not stored
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS.error as number);
      });
      expect(await heading('Add your YubiKey')).toBeInTheDocument();
      expect(mockApi.getStatus.mock.calls.length).toBe(statusReads + 1);
      expect(mockWebAuthn.create).toHaveBeenCalledTimes(1);

      await click('Add this YubiKey');
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.registerWebAuthn).toHaveBeenCalledTimes(2);
    });

    // a refused registration of the register screen is no one-way street: "Try again" offers the registration again
    it.each([
      [
        'HardwareKeyClientDataInvalid',
        'The sign-in with your YubiKey did not go through',
        () => mockApi.registerWebAuthn.mockRejectedValueOnce(apiError(400, 'HardwareKeyClientDataInvalid')),
      ],
      [
        'another API error',
        'The YubiKey could not be registered',
        () => mockApi.registerWebAuthn.mockRejectedValueOnce(apiError(400, 'HardwareKeyMismatch')),
      ],
    ])('offers the registration again after it is refused by %s', async (_, title, refuse) => {
      mockApi.getStatus.mockResolvedValue(noKey);
      refuse();
      renderGate();

      await click('Add this YubiKey');
      expect(await heading(title)).toBeInTheDocument();
      await click('Try again');

      expect(await heading('Add your YubiKey')).toBeInTheDocument();
      await click('Add this YubiKey');
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.registerWebAuthn).toHaveBeenCalledTimes(2);
    });

    // a refusal of the login options comes before any touch: the keys of the account changed since the status
    it.each(['HardwareKeyRevoked', 'HardwareKeyNotRegistered', 'HardwareKeyPending', 'HardwareKeyRejected'])(
      'reads the status again when the login options are refused with %s, without a wrong-key screen',
      async (code) => {
        mockApi.getStatus.mockResolvedValue(webAuthnOnly);
        mockApi.createWebAuthnLoginOptions.mockRejectedValueOnce(apiError(403, code));
        renderGate();

        expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
        const statusReads = mockApi.getStatus.mock.calls.length;
        // the account's WebAuthn credential is gone: the status now leads to the registration
        mockApi.getStatus.mockResolvedValue(status({ paths: ['Piv'] }));
        await bringToFront();

        expect(await heading('Add your YubiKey')).toBeInTheDocument();
        expect(mockApi.getStatus.mock.calls.length).toBe(statusReads + 1);
        expect(screen.queryByRole('heading', { name: 'This is not your registered YubiKey' })).not.toBeInTheDocument();
        expect(mockWebAuthn.get).not.toHaveBeenCalled();
        expect(mockApi.verifyWebAuthnLogin).not.toHaveBeenCalled();
      },
    );

    it('explains a touch the browser could not complete (kind failed) as a sign-in that did not go through', async () => {
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      mockWebAuthn.get.mockRejectedValueOnce(new HardwareKeyWebAuthnError('failed', 'UnknownError'));
      renderGate();

      await bringToFront();
      expect(await heading('The sign-in with your YubiKey did not go through')).toBeInTheDocument();
      expect(mockApi.verifyWebAuthnLogin).not.toHaveBeenCalled();

      // "Try again" starts the touch from the click, without the waiting screen
      await click('Try again');
      expect(await tool()).toBeInTheDocument();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(2);
    });

    it('explains a registration touch the browser could not complete (kind failed) as a refused registration', async () => {
      mockApi.getStatus.mockResolvedValue(noKey);
      mockWebAuthn.create.mockRejectedValueOnce(new HardwareKeyWebAuthnError('failed', 'UnknownError'));
      renderGate();

      await click('Add this YubiKey');
      expect(await heading('The YubiKey could not be registered')).toBeInTheDocument();
      expect(mockApi.registerWebAuthn).not.toHaveBeenCalled();

      await click('Try again');
      expect(await heading('Add your YubiKey')).toBeInTheDocument();
      expect(mockWebAuthn.create).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['another origin or RP ID', 'HardwareKeyClientDataInvalid'],
      ['a counter that did not grow', 'HardwareKeyCounterRegression'],
      ['an invalid signature', 'HardwareKeySignatureInvalid'],
    ])('explains a refused answer (%s) and never asks for a touch by itself', async (_, code) => {
      jest.useFakeTimers();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      mockApi.verifyWebAuthnLogin.mockRejectedValueOnce(apiError(401, code));
      renderGate();

      await bringToFront();
      expect(await heading('The sign-in with your YubiKey did not go through')).toBeInTheDocument();
      await act(async () => {
        jest.advanceTimersByTime(3 * (HARDWARE_KEY_POLL_MS.error as number));
      });
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
    });

    it('starts the touch straight from "Try again" after a refused signature, never by itself before', async () => {
      jest.useFakeTimers();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      mockApi.verifyWebAuthnLogin.mockRejectedValueOnce(apiError(401, 'HardwareKeySignatureInvalid'));
      renderGate();

      await bringToFront();
      expect(await heading('The sign-in with your YubiKey did not go through')).toBeInTheDocument();
      await act(async () => {
        jest.advanceTimersByTime(3 * (HARDWARE_KEY_POLL_MS.error as number));
      });
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);

      // the click is the gesture: the touch starts at once, also while the window is not focused, without the waiting
      // screen and without reading the status again
      await setPage(true, false);
      const statusReads = mockApi.getStatus.mock.calls.length;
      await click('Try again');
      expect(await tool()).toBeInTheDocument();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(2);
      expect(mockApi.verifyWebAuthnLogin).toHaveBeenCalledTimes(2);
      expect(mockApi.getStatus.mock.calls.length).toBe(statusReads);
    });

    // the answer of a real touch got lost: the status read after the pause is a new arrival at the step, which prompts
    // once more; it needs another real touch, so it is no automatic loop
    it('reads the status again after a connection problem after the touch and then prompts once more', async () => {
      jest.useFakeTimers();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      mockApi.verifyWebAuthnLogin.mockRejectedValueOnce(apiError(500));
      renderGate();

      await bringToFront();
      expect(await heading('Connection problem')).toBeInTheDocument();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS.error as number);
      });
      expect(await tool()).toBeInTheDocument();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(2);
    });

    it('waits on the confirmation screen after a connection problem when the page went to the background', async () => {
      jest.useFakeTimers();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      mockApi.verifyWebAuthnLogin.mockRejectedValueOnce(apiError(500));
      renderGate();

      await bringToFront();
      expect(await heading('Connection problem')).toBeInTheDocument();
      await setPage(false, false);
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS.error as number);
      });
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
    });

    it('explains a browser without WebAuthn and continues by itself once the helper answers', async () => {
      jest.useFakeTimers();
      mockWebAuthn.supported = false;
      renderGate();

      expect(await heading('This browser cannot use your YubiKey')).toBeInTheDocument();
      mockHelper.getHelperStatus.mockResolvedValue(helperWith(FINGERPRINT));
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS.unsupported as number);
      });
      expect(await tool()).toBeInTheDocument();
    });

    it('explains an API without WebAuthn as an unsupported browser', async () => {
      mockApi.getStatus.mockResolvedValue(noKey);
      mockApi.createWebAuthnRegistrationOptions.mockRejectedValueOnce(apiError(503, 'HardwareKeyWebAuthnUnavailable'));
      renderGate();

      await click('Add this YubiKey');
      expect(await heading('This browser cannot use your YubiKey')).toBeInTheDocument();
    });

    // after a refusal of WebAuthn the unsupported screen holds while the helper does not answer: neither the quiet
    // re-check nor "Check again" offers the touch again, which would only fail the same way
    it.each([
      [
        'the browser refuses WebAuthn at the touch',
        () => mockWebAuthn.get.mockRejectedValueOnce(new HardwareKeyWebAuthnError('unsupported', 'NotSupportedError')),
      ],
      [
        'the API has no WebAuthn',
        () => mockApi.createWebAuthnLoginOptions.mockRejectedValueOnce(apiError(503, 'HardwareKeyWebAuthnUnavailable')),
      ],
    ])('keeps the unsupported screen while the helper does not answer when %s', async (_case, refuse) => {
      jest.useFakeTimers();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      refuse();
      renderGate();

      await bringToFront();
      expect(await heading('This browser cannot use your YubiKey')).toBeInTheDocument();
      const probes = mockHelper.getHelperStatus.mock.calls.length;

      for (let tick = 0; tick < 3; tick++) {
        await act(async () => {
          jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS.unsupported as number);
        });
      }
      expect(mockHelper.getHelperStatus.mock.calls.length).toBeGreaterThan(probes);
      expect(screen.getByRole('heading', { name: 'This browser cannot use your YubiKey' })).toBeInTheDocument();
      expect(screen.queryByTestId('hardware-key-gate-confirm')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add this YubiKey' })).not.toBeInTheDocument();

      await click('Check again');
      expect(await heading('This browser cannot use your YubiKey')).toBeInTheDocument();
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1);
      expect(mockApi.createWebAuthnRegistrationOptions).not.toHaveBeenCalled();

      // a helper that starts answering still takes over; for this account (WebAuthn credentials only) it registers
      // nothing (owner decision 2026-12-12) and names the page for a further YubiKey
      mockHelper.getHelperStatus.mockResolvedValue({ version: '1', keyPresent: true, fingerprint: FINGERPRINT });
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS.unsupported as number);
      });
      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Add a further YubiKey' })).toBeVisible();
      expect(mockApi.enroll).not.toHaveBeenCalled();
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1);
    });

    // "Check again" on the unsupported screen of a touch asks the helper first, never offers the touch by itself
    it.each([
      [
        'the browser refuses WebAuthn at the touch',
        () => mockWebAuthn.get.mockRejectedValueOnce(new HardwareKeyWebAuthnError('unsupported', 'NotSupportedError')),
        1,
      ],
      [
        'the API has no WebAuthn',
        () => mockApi.createWebAuthnLoginOptions.mockRejectedValueOnce(apiError(503, 'HardwareKeyWebAuthnUnavailable')),
        0,
      ],
    ])('asks the helper first on "Check again" when %s', async (_case, refuse, touches) => {
      mockApi.getStatus.mockResolvedValue(bothPaths);
      refuse();
      renderGate();

      await bringToFront();
      expect(await heading('This browser cannot use your YubiKey')).toBeInTheDocument();
      expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(1);

      // the helper is started
      mockHelper.getHelperStatus.mockResolvedValue(helperWith(FINGERPRINT));
      await click('Check again');

      expect(await tool()).toBeInTheDocument();
      expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(2);
      expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('heading', { name: 'Confirm with your YubiKey' })).not.toBeInTheDocument();
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1);
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(touches);
      expect(mockApi.verifyWebAuthnLogin).not.toHaveBeenCalled();
    });

    // WebAuthn only when the helper does not answer: a failed touch leaves no retry behind that starts WebAuthn once
    // the helper answers
    it('stays on the helper path after a failed touch once the helper answers with a revoked YubiKey', async () => {
      jest.useFakeTimers();
      mockApi.getStatus.mockResolvedValue(bothPaths);
      mockApi.createWebAuthnLoginOptions.mockRejectedValueOnce(apiError(503, 'HardwareKeyWebAuthnUnavailable'));
      renderGate();

      await bringToFront();
      expect(await heading('This browser cannot use your YubiKey')).toBeInTheDocument();
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1);

      // the helper is started; its YubiKey is revoked
      mockHelper.getHelperStatus.mockResolvedValue(helperWith(OTHER_FINGERPRINT));
      mockApi.verifyLogin.mockRejectedValue(apiError(403, 'HardwareKeyRevoked'));
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS.unsupported as number);
      });
      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);

      await click('Try again');

      // the click asks the helper again, it never returns to the touch
      await waitFor(() => expect(mockApi.verifyLogin).toHaveBeenCalledTimes(2));
      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(screen.queryByTestId('hardware-key-gate-confirm')).not.toBeInTheDocument();
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1);
      expect(mockApi.createWebAuthnRegistrationOptions).not.toHaveBeenCalled();
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
      expect(mockWebAuthn.create).not.toHaveBeenCalled();
    });

    it('never shows a dead end for an account set up for the helper only: the touch adds this YubiKey', async () => {
      // default status: an active key on the helper (PIV) path only
      renderGate();

      expect(await heading('Add your YubiKey')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Your YubiKey is not added for this browser yet. Plug in your YubiKey, press the button and touch the YubiKey when it blinks. It is added to your account and you are signed in right after.',
        ),
      ).toBeVisible();
      expect(screen.queryByRole('heading', { name: 'Your YubiKey is set up for the DFX YubiKey app' })).toBeNull();

      await click('Add this YubiKey');
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.registerWebAuthn).toHaveBeenCalledTimes(1);
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
    });

    it.each(['HardwareKeyNotRegistered', 'HardwareKeyPending', 'HardwareKeyRejected'])(
      'names the touched YubiKey as another one when the API answers %s',
      async (code) => {
        mockApi.getStatus.mockResolvedValue(webAuthnOnly);
        mockApi.verifyWebAuthnLogin.mockRejectedValueOnce(apiError(403, code));
        renderGate();

        await bringToFront();
        expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
        expect(mockApi.verifyWebAuthnLogin).toHaveBeenCalledTimes(1);
      },
    );

    it('names the first YubiKey of an account without any key as such', async () => {
      mockApi.getStatus.mockResolvedValue(noKey);
      renderGate();

      expect(await heading('Add your YubiKey')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Your account has no YubiKey yet. Plug in your YubiKey, press the button and touch the YubiKey when it blinks. You are signed in right after.',
        ),
      ).toBeVisible();
    });
  });

  // Cross-path: an account whose keys are WebAuthn credentials only, on a computer with the helper. The sign-in adds the
  // helper's YubiKey no more (owner decision 2026-12-12): /hardware-key/add does, also with the first factor
  describe('cross-path', () => {
    it('names the helper YubiKey of an account registered on the WebAuthn path, registers nothing and names the page', async () => {
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      renderGate();

      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(screen.getAllByRole('button').filter((b) => !b.dataset.testid)).toEqual([
        screen.getByRole('button', { name: 'Try again' }),
      ]);
      fireEvent.click(screen.getByRole('link', { name: 'Add a further YubiKey' }));
      expect(mockNavigate).toHaveBeenCalledWith('/hardware-key/add');
      // no registration and no login attempt of a YubiKey that cannot be a key of the account on the helper path
      expect(mockApi.createEnrollmentChallenge).not.toHaveBeenCalled();
      expect(mockApi.enroll).not.toHaveBeenCalled();
      expect(mockApi.createLoginChallenge).not.toHaveBeenCalled();
      expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
      // the helper answers, so no touch is offered
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
      expect(mockWebAuthn.create).not.toHaveBeenCalled();
    });

    it('signs in once the YubiKey has been added for the helper (on /hardware-key/add) and "Try again" is pressed', async () => {
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      renderGate();

      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      mockApi.getStatus.mockResolvedValue(bothPaths);
      await click('Try again');

      expect(await tool()).toBeInTheDocument();
      expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
      expect(mockApi.enroll).not.toHaveBeenCalled();
    });
  });

  // the page for a further YubiKey is named for a YubiKey that is no key of this account (HardwareKeyNotRegistered; the
  // API answers a key of another account the same way, and that page then says it is registered already), not for a
  // revoked or rejected one, nor for one refused as registered already (HardwareKeyAlreadyRegistered), which that page
  // would refuse as well
  describe('wrong-key screen and the page for a further YubiKey', () => {
    const link = () => screen.queryByRole('link', { name: 'Add a further YubiKey' });

    it.each(['HardwareKeyRevoked', 'HardwareKeyRejected'])(
      'names no page for a helper YubiKey the API answers %s',
      async (code) => {
        mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, code));
        renderGate();

        expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
        expect(link()).not.toBeInTheDocument();
      },
    );

    it('names no page for a helper YubiKey registered already, for an account without a key', async () => {
      mockApi.getStatus.mockResolvedValue(noKey);
      mockApi.enroll.mockRejectedValueOnce(apiError(409, 'HardwareKeyAlreadyRegistered'));
      renderGate();

      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(link()).not.toBeInTheDocument();
    });

    it('names no page when the own Pending YubiKey is refused as registered already', async () => {
      mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyPending'));
      mockApi.enroll.mockRejectedValueOnce(apiError(409, 'HardwareKeyAlreadyRegistered'));
      renderGate();

      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(link()).not.toBeInTheDocument();
    });

    it.each([
      ['HardwareKeyRevoked', false],
      ['HardwareKeyRejected', false],
      ['HardwareKeyPending', false],
      ['HardwareKeyNotRegistered', true],
    ])('names the page after a touch the API answers %s only for an unknown credential', async (code, named) => {
      withoutHelper();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      mockApi.verifyWebAuthnLogin.mockRejectedValueOnce(apiError(403, code));
      renderGate();

      await bringToFront();
      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(link() !== null).toBe(named);
    });

    it('drops the page of an earlier screen when a registered YubiKey answers next', async () => {
      jest.useFakeTimers();
      mockHelper.getHelperStatus.mockResolvedValue({ version: '1', keyPresent: true, fingerprint: OTHER_FINGERPRINT });
      mockApi.verifyLogin
        .mockRejectedValueOnce(apiError(403, 'HardwareKeyNotRegistered'))
        .mockRejectedValueOnce(apiError(403, 'HardwareKeyRevoked'));
      renderGate();

      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(link()).toBeInTheDocument();

      // another YubiKey, revoked by an admin, is plugged in: the re-check names it without the page
      mockHelper.getHelperStatus.mockResolvedValue({ version: '1', keyPresent: true, fingerprint: 'SHA256:revoked' });
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS['wrong-key'] as number);
      });
      await waitFor(() => expect(mockApi.verifyLogin).toHaveBeenCalledTimes(2));
      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      await waitFor(() => expect(link()).not.toBeInTheDocument());
    });
  });

  describe('machine-readable refusals', () => {
    it('explains an account that may not use the staff area', async () => {
      mockApi.createLoginChallenge.mockRejectedValueOnce(apiError(403, 'HardwareKeyUserInactive'));
      renderGate();

      expect(await heading('The staff area is not available for your account')).toBeInTheDocument();
      expect(screen.getByText(/Please contact a DFX administrator/)).toBeVisible();
    });

    it('opens the screen when the API says the session needs no proof', async () => {
      mockApi.createLoginChallenge.mockRejectedValueOnce(apiError(403, 'HardwareKeyNotRequired'));
      renderGate();
      expect(await tool()).toBeInTheDocument();
    });

    it('starts over when the account lost its key since the status', async () => {
      mockApi.createLoginChallenge.mockRejectedValueOnce(apiError(403, 'HardwareKeyRevoked'));
      renderGate();

      expect(await heading('Connection problem')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await tool()).toBeInTheDocument();
    });

    it.each(['HardwareKeyNotRegistered', 'HardwareKeyPending', 'HardwareKeyRejected'])(
      'starts over with the status when the login challenge is refused with %s',
      async (code) => {
        mockApi.createLoginChallenge.mockRejectedValueOnce(apiError(403, code));
        renderGate();

        // the keys of the account changed since the status: no wrong-key screen, the retry reads the status again
        expect(await heading('Connection problem')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'This is not your registered YubiKey' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await tool()).toBeInTheDocument();
        expect(mockApi.getStatus).toHaveBeenCalledTimes(3);
        expect(mockApi.createLoginChallenge).toHaveBeenCalledTimes(2);
      },
    );
  });

  describe('screens that need the proof before the API requires it', () => {
    const adminToken = () => jwt({ role: 'Admin', exp: inSeconds(3600) });

    beforeEach(() => mockApi.getStatus.mockResolvedValue(status({ required: false })));

    it('proves a role of the list and opens the screen after it', async () => {
      renderGate(adminToken(), true, ['Admin']);
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
    });

    it('proves a SuperAdmin on the admin page, whose list names it', async () => {
      renderGate(jwt({ role: 'SuperAdmin', exp: inSeconds(3600) }), true, ['Admin', 'SuperAdmin']);
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
    });

    it('opens the screen for a role outside the list', async () => {
      renderGate(jwt({ role: 'Compliance', exp: inSeconds(3600) }), true, ['Admin']);
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.verifyLogin).not.toHaveBeenCalled();
    });

    it('opens the screen of a session that carries the proof already', async () => {
      mockApi.getStatus.mockResolvedValue(status({ required: false, proven: true, nextStep: 'Done' }));
      renderGate(adminToken(), true, ['Admin']);
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.verifyLogin).not.toHaveBeenCalled();
    });

    // the route keys in App.tsx give /admin/hardware-keys its own gate; should a gate be reused with another proofFor
    // all the same, its check starts again
    it('checks again and asks for the proof when the same gate gets another proofFor', async () => {
      const token = adminToken();
      const gate = (proofFor?: string[]) => (
        <Harness initialToken={token}>
          <HardwareKeyGate proofFor={proofFor}>
            <Tool />
          </HardwareKeyGate>
        </Harness>
      );
      const { rerender } = render(gate());
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.getStatus).toHaveBeenCalledTimes(1);

      // a new array of the same (no) roles is no other route: no new check
      rerender(gate([]));
      expect(screen.getByText('staff tool 0')).toBeInTheDocument();
      expect(mockApi.getStatus).toHaveBeenCalledTimes(1);

      rerender(gate(['Admin']));
      await waitFor(() => expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1));
      expect(mockApi.getStatus.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(mockHelper.signWithHelper).toHaveBeenCalledWith('sign me', 'login@api.dfx.swiss');
      expect(mockSetToken).toHaveBeenCalledTimes(1);
      expect(await tool()).toBeInTheDocument();
    });
  });

  describe('expired session', () => {
    it('sends the person to the sign-in and back to this page', async () => {
      mockApi.createLoginChallenge.mockRejectedValueOnce(apiError(401));
      renderGate();

      expect(await heading('Please sign in again')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));

      await waitFor(() => expect(mockLogout).toHaveBeenCalled());
      expect(mockNavigate).toHaveBeenCalledWith('/login', { setRedirect: true });
    });

    it('asks for a new sign-in when the session was opened for another role', async () => {
      mockApi.createLoginChallenge.mockRejectedValueOnce(apiError(403, 'HardwareKeySessionMismatch'));
      renderGate();
      expect(await heading('Please sign in again')).toBeInTheDocument();
    });

    it('shows the sign-in screen for a staff token that already ran out', async () => {
      renderGate(jwt({ role: 'Account', hardwareKeyUser: 7, exp: inSeconds(-5) }));
      expect(await heading('Please sign in again')).toBeInTheDocument();
    });

    it('shows the sign-in screen when the pending token runs out while waiting for the touch', async () => {
      jest.useFakeTimers();
      withoutHelper();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      renderGate(jwt({ role: 'Account', hardwareKeyUser: 7, exp: inSeconds(30) }));
      await heading('Confirm with your YubiKey');

      await act(async () => {
        jest.advanceTimersByTime(31_000);
      });
      expect(await heading('Please sign in again')).toBeInTheDocument();
    });

    it('lets the screen redirect itself when the status check finds the session expired', async () => {
      mockApi.getStatus.mockRejectedValueOnce(apiError(401));
      renderGate();
      expect(await heading('Please sign in again')).toBeInTheDocument();
    });
  });

  describe('network and API errors', () => {
    it('shows the connection screen and tries the check again', async () => {
      mockApi.getStatus.mockRejectedValueOnce(apiError(0));
      renderGate();

      expect(await heading('Connection problem')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await tool()).toBeInTheDocument();
    });

    it('tries again by itself', async () => {
      jest.useFakeTimers();
      mockApi.createLoginChallenge.mockRejectedValueOnce(apiError(500));
      renderGate();

      expect(await heading('Connection problem')).toBeInTheDocument();
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS.error as number);
      });
      expect(await tool()).toBeInTheDocument();
    });

    it('starts over when the helper stops answering in the middle', async () => {
      mockHelper.signWithHelper.mockRejectedValueOnce(unreachable());
      renderGate();

      expect(await heading('Connection problem')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await tool()).toBeInTheDocument();
    });

    it('shows the connection screen for an error without a status', async () => {
      mockApi.createLoginChallenge.mockRejectedValueOnce(undefined);
      renderGate();
      expect(await heading('Connection problem')).toBeInTheDocument();
    });
  });

  // The prompt of the WebAuthn path starts by itself on 'confirm': once per arrival, only while the page is in front,
  // never again by itself after a cancelled, refused or wrong touch, and an open prompt is aborted when its attempt ends.
  describe('the automatic YubiKey prompt', () => {
    beforeEach(() => {
      withoutHelper();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
    });

    const WAITING_SCREEN = 'hardware-key-gate-confirm';
    // the prompt stays open until the browser aborts it through its signal, which it then answers like a cancelled one
    const openPrompt = () =>
      mockWebAuthn.get.mockImplementation(() => {
        const signal = mockWebAuthn.signals[mockWebAuthn.signals.length - 1];
        return new Promise((_resolve, reject) =>
          signal?.addEventListener('abort', () => reject(new HardwareKeyWebAuthnError('cancelled', 'AbortError'))),
        );
      });
    // the steps the gate showed, read whenever the page changes
    function watchSteps(): { steps: string[]; stop: () => void } {
      const steps: string[] = [];
      const observer = new MutationObserver(() => {
        const section = document.querySelector('section[data-testid^="hardware-key-gate-"]');
        if (section) steps.push(section.getAttribute('data-testid') as string);
      });
      observer.observe(document.body, { subtree: true, childList: true, attributes: true });
      return { steps, stop: () => observer.disconnect() };
    }

    it('starts the prompt without a click on a page in front, without showing the waiting screen', async () => {
      await bringToFront();
      const watch = watchSteps();
      renderGate();

      expect(await tool()).toBeInTheDocument();
      watch.stop();
      expect(watch.steps).not.toContain(WAITING_SCREEN);
      expect(watch.steps).toContain('hardware-key-gate-touch');
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1);
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
      expect(mockWebAuthn.signals[0]).toBeInstanceOf(AbortSignal);
    });

    it('asks for one prompt per arrival, also when the gate renders again', async () => {
      await bringToFront();
      mockWebAuthn.get.mockReturnValue(new Promise(() => undefined));
      const tree = (
        <Harness initialToken={pendingToken()}>
          <HardwareKeyGate>
            <Tool />
          </HardwareKeyGate>
        </Harness>
      );
      const { rerender } = render(tree);

      expect(await heading('Touch your YubiKey')).toBeInTheDocument();
      for (let round = 0; round < 3; round++) rerender(tree);
      // events of the browser start nothing either
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
      });

      expect(screen.getByRole('heading', { name: 'Touch your YubiKey' })).toBeInTheDocument();
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1);
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
    });

    it("asks for one prompt under React's StrictMode", async () => {
      await bringToFront();
      render(
        <StrictMode>
          <Harness initialToken={pendingToken()}>
            <HardwareKeyGate>
              <Tool />
            </HardwareKeyGate>
          </Harness>
        </StrictMode>,
      );

      expect(await tool()).toBeInTheDocument();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
      expect(mockApi.verifyWebAuthnLogin).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a cancelled prompt', 'AbortError'],
      ['a prompt the browser refused without a click', 'NotAllowedError'],
    ])('starts nothing by itself after %s; "Try again" starts the touch from the click', async (_case, name) => {
      jest.useFakeTimers();
      await bringToFront();
      // getHardwareKeyAssertion answers both refusals of the browser as a cancelled prompt (hardware-key-webauthn.test)
      mockWebAuthn.get.mockRejectedValueOnce(new HardwareKeyWebAuthnError('cancelled', name));
      renderGate();

      expect(await heading('The confirmation was cancelled')).toBeInTheDocument();
      expect(
        screen.getByText(
          'The YubiKey was not touched in time, the window of the browser was closed, or the browser did not open its window. Try again.',
        ),
      ).toBeVisible();
      await act(async () => {
        jest.advanceTimersByTime(5 * 60_000);
      });
      // coming to the front again starts nothing either
      await setPage(false, false);
      await bringToFront();
      expect(screen.getByRole('heading', { name: 'The confirmation was cancelled' })).toBeInTheDocument();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1);

      await click('Try again');
      expect(await tool()).toBeInTheDocument();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(2);
    });

    it('waits on a hidden page and starts once, as soon as it is visible and focused', async () => {
      renderGate();

      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      await setPage(true, false);
      expect(screen.getByTestId(WAITING_SCREEN)).toBeInTheDocument();
      expect(mockApi.createWebAuthnLoginOptions).not.toHaveBeenCalled();

      await setPage(true, true);
      expect(await tool()).toBeInTheDocument();
      // later events of the browser start nothing
      await setPage(false, false);
      await bringToFront();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1);
    });

    it('waits on a visible page whose window is not focused and starts once the person clicks into it', async () => {
      await setPage(true, false);
      renderGate();

      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
      // a visibility change of a page whose window is not focused starts nothing
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(mockApi.createWebAuthnLoginOptions).not.toHaveBeenCalled();

      await setPage(true, true);
      expect(await tool()).toBeInTheDocument();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
    });

    it('asks for no prompt when the page lost the focus while the login options loaded, and starts with fresh options once it is back', async () => {
      await bringToFront();
      let answer: (options: unknown) => void = () => undefined;
      mockApi.createWebAuthnLoginOptions.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      renderGate();

      expect(await heading('Touch your YubiKey')).toBeInTheDocument();
      await setPage(true, false);
      await act(async () => answer({ challenge: 'stale', rpId: 'app.dfx.swiss' }));

      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      expect(mockWebAuthn.get).not.toHaveBeenCalled();

      await setPage(true, true);
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(2);
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
      expect(mockWebAuthn.get).toHaveBeenCalledWith({ challenge: 'wl1', rpId: 'app.dfx.swiss' });
    });

    it('starts nothing once the gate went away while it waited', async () => {
      const { unmount } = renderGate();
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();

      unmount();
      await bringToFront();
      expect(mockApi.createWebAuthnLoginOptions).not.toHaveBeenCalled();
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
    });

    it('starts nothing once the sign-in ran out while it waited', async () => {
      jest.useFakeTimers();
      renderGate(jwt({ role: 'Account', hardwareKeyUser: 7, exp: inSeconds(30) }));
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();

      await act(async () => {
        jest.advanceTimersByTime(31_000);
      });
      expect(await heading('Please sign in again')).toBeInTheDocument();
      await bringToFront();
      expect(mockApi.createWebAuthnLoginOptions).not.toHaveBeenCalled();
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
    });

    it('starts nothing once a new token arrived while it waited', async () => {
      renderGate();
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('other-tab-token'));
      expect(await tool()).toBeInTheDocument();
      await bringToFront();
      expect(mockApi.createWebAuthnLoginOptions).not.toHaveBeenCalled();
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
    });

    it('aborts the open prompt when the gate goes away, so the next staff page can start its own', async () => {
      await bringToFront();
      openPrompt();
      const { unmount } = renderGate();
      expect(await heading('Touch your YubiKey')).toBeInTheDocument();

      unmount();
      expect(mockWebAuthn.signals[0]?.aborted).toBe(true);

      // the next staff page
      mockWebAuthn.get.mockResolvedValue({
        credentialId: 'cred',
        clientDataJSON: 'cd',
        authenticatorData: 'ad',
        signature: 'sig',
      });
      renderGate();
      expect(await tool()).toBeInTheDocument();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(2);
      expect(mockWebAuthn.signals[1]?.aborted).toBe(false);
    });

    it('aborts the open prompt when a new token replaces its attempt; the aborted prompt moves nothing', async () => {
      await bringToFront();
      openPrompt();
      renderGate();
      expect(await heading('Touch your YubiKey')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('other-tab-token'));
      expect(await tool()).toBeInTheDocument();
      expect(mockWebAuthn.signals[0]?.aborted).toBe(true);
      await act(async () => undefined);
      expect(screen.queryByRole('heading', { name: 'The confirmation was cancelled' })).not.toBeInTheDocument();
      expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' });
    });

    it('aborts the open prompt when the sign-in runs out', async () => {
      jest.useFakeTimers();
      await bringToFront();
      openPrompt();
      renderGate(jwt({ role: 'Account', hardwareKeyUser: 7, exp: inSeconds(30) }));
      expect(await heading('Touch your YubiKey')).toBeInTheDocument();

      await act(async () => {
        jest.advanceTimersByTime(31_000);
      });
      expect(await heading('Please sign in again')).toBeInTheDocument();
      expect(mockWebAuthn.signals[0]?.aborted).toBe(true);
      await act(async () => undefined);
      expect(screen.getByRole('heading', { name: 'Please sign in again' })).toBeInTheDocument();
    });

    // the login options refused with the state of a key make the gate read the status again, which reaches 'confirm'
    // and its prompt again: a second refusal in a row ends on the connection problem instead of a loop without a pause
    it('ends on the connection problem after the second refusal of the login options in a row', async () => {
      jest.useFakeTimers();
      await bringToFront();
      mockApi.createWebAuthnLoginOptions.mockRejectedValue(apiError(403, 'HardwareKeyRevoked'));
      renderGate();

      expect(await heading('Connection problem')).toBeInTheDocument();
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(2);
      // the check, then one status read per refusal
      expect(mockApi.getStatus).toHaveBeenCalledTimes(3);
      await act(async () => undefined);
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(2);

      // the look by itself after the pause: one more round, which ends on the same screen at once
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS.error as number);
      });
      await waitFor(() => expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(3));
      expect(await heading('Connection problem')).toBeInTheDocument();
      expect(mockApi.getStatus).toHaveBeenCalledTimes(4);
      expect(mockWebAuthn.get).not.toHaveBeenCalled();

      // the click counts anew: the login options answer now, and the prompt starts
      mockApi.createWebAuthnLoginOptions.mockResolvedValue({ challenge: 'wl1', rpId: 'app.dfx.swiss' });
      await click('Try again');
      expect(await tool()).toBeInTheDocument();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
    });

    it('counts the refusals of the login options anew once login options came', async () => {
      jest.useFakeTimers();
      await bringToFront();
      mockApi.createWebAuthnLoginOptions
        .mockRejectedValueOnce(apiError(403, 'HardwareKeyPending'))
        .mockResolvedValueOnce({ challenge: 'wl1', rpId: 'app.dfx.swiss' })
        .mockRejectedValueOnce(apiError(403, 'HardwareKeyPending'))
        .mockResolvedValueOnce({ challenge: 'wl2', rpId: 'app.dfx.swiss' });
      // the answer of the first touch gets lost
      mockApi.verifyWebAuthnLogin.mockRejectedValueOnce(apiError(502));
      renderGate();

      expect(await heading('Connection problem')).toBeInTheDocument();
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(2);

      // the look by itself: refused once more (the first refusal since the options came), read again, and the prompt of
      // the next arrival starts, without a click
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS.error as number);
      });
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(4);
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(2);
      expect(mockWebAuthn.get).toHaveBeenLastCalledWith({ challenge: 'wl2', rpId: 'app.dfx.swiss' });
    });
  });

  describe('renewal of the proof', () => {
    it('renews through the helper by itself and keeps the screen as it was', async () => {
      jest.useFakeTimers();
      renderGate(provenToken(11 * 60));

      fireEvent.click(await tool());
      expect(screen.getByText('staff tool 1')).toBeInTheDocument();

      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });

      await waitFor(() => expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' }));
      expect(screen.getByText('staff tool 1')).toBeVisible();
      expect(mockSetToken).toHaveBeenCalledTimes(1);
    });

    it('returns with the touch over the open screen in the WebAuthn fallback', async () => {
      jest.useFakeTimers();
      withoutHelper();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      renderGate(provenToken(11 * 60));
      fireEvent.click(await tool());

      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      // the page is in the background: the renewal waits for it, without a button
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      expect(screen.getByText('Your YubiKey confirmation runs out soon. Your page stays as it is.')).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
      expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'none' });
      mockLayoutOptions.mockClear();

      await bringToFront();

      await waitFor(() => expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' }));
      expect(screen.getByText('staff tool 1')).toBeVisible();
      expect(mockLayoutOptions).not.toHaveBeenCalled();
    });

    // a user who lost the covered role: the renewal ends without a new token, and it is not started again for it
    it('renews once only when the API says the session needs no proof any more', async () => {
      jest.useFakeTimers();
      mockApi.createLoginChallenge.mockRejectedValueOnce(apiError(403, 'HardwareKeyNotRequired'));
      renderGate(provenToken(11 * 60));
      fireEvent.click(await tool());

      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      await waitFor(() => expect(mockApi.createLoginChallenge).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' }));

      // until shortly before the token runs out: no further status, challenge or signature
      for (let minute = 0; minute < 9; minute++) {
        await act(async () => {
          jest.advanceTimersByTime(60_000);
        });
      }
      expect(mockApi.getStatus).toHaveBeenCalledTimes(1);
      expect(mockApi.createLoginChallenge).toHaveBeenCalledTimes(1);
      expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
      expect(mockSetToken).not.toHaveBeenCalled();
      expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' });
      expect(screen.getByText('staff tool 1')).toBeVisible();
    });

    it('waits for a proof that runs out further away than one timer can wait', async () => {
      jest.useFakeTimers();
      const sixtyDays = 60 * 24 * 3600;
      renderGate(provenToken(sixtyDays));
      expect(await tool()).toBeInTheDocument();

      // a plain setTimeout with this delay would fire at once
      await act(async () => {
        jest.advanceTimersByTime(2 ** 31);
      });
      expect(mockApi.getStatus).not.toHaveBeenCalled();

      await act(async () => {
        jest.advanceTimersByTime(sixtyDays * 1000 - 2 ** 31 - 9 * 60 * 1000);
      });
      await waitFor(() => expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1));
    });

    it('opens the screen of the session that ended in another tab while the renewal is shown', async () => {
      jest.useFakeTimers();
      withoutHelper();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      renderGate(provenToken(11 * 60));
      await tool();
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('other-tab-logout'));

      await waitFor(() => expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' }));
    });

    // the renewal only waits for the page to come to the front: a new proven token of another tab makes it needless
    it('ends a waiting renewal without a prompt when another tab brings a new proven token', async () => {
      jest.useFakeTimers();
      withoutHelper();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      renderGate(provenToken(11 * 60));
      fireEvent.click(await tool());
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('other-tab-token'));

      await waitFor(() => expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' }));
      expect(screen.getByText('staff tool 1')).toBeVisible();
      // coming to the front later starts nothing
      await bringToFront();
      expect(mockApi.createWebAuthnLoginOptions).not.toHaveBeenCalled();
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
      expect(screen.queryByTestId('hardware-key-gate-confirm')).not.toBeInTheDocument();
    });

    // The renewal reads its status: a new proven token of another tab ends it, and the late status starts nothing.
    it('ends a renewal that reads its status when another tab brings a new proven token', async () => {
      jest.useFakeTimers();
      withoutHelper();
      const read = deferred<ReturnType<typeof status>>();
      mockApi.getStatus.mockReturnValueOnce(read.promise).mockResolvedValue(webAuthnOnly);
      renderGate(provenToken(11 * 60));
      fireEvent.click(await tool());
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect(await screen.findByTestId('hardware-key-gate-working')).toBeInTheDocument();
      expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'none' });

      fireEvent.click(screen.getByTestId('other-tab-token'));

      await waitFor(() => expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' }));
      expect(screen.getByText('staff tool 1')).toBeVisible();
      await act(async () => read.resolve(webAuthnOnly));
      await bringToFront();
      expect(mockApi.getStatus).toHaveBeenCalledTimes(1);
      expect(mockApi.createWebAuthnLoginOptions).not.toHaveBeenCalled();
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
      expect(screen.queryByTestId('hardware-key-gate-confirm')).not.toBeInTheDocument();
      expect(screen.getByText('staff tool 1')).toBeVisible();
    });

    // A session of another tab that waits for its proof (a pending token) makes the renewal check it ('checking'); a
    // proven token of another tab ends that check as well.
    it('ends a renewal that checks a new session when another tab brings a new proven token', async () => {
      jest.useFakeTimers();
      withoutHelper();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      renderGate(provenToken(11 * 60));
      fireEvent.click(await tool());
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      const read = deferred<ReturnType<typeof status>>();
      mockApi.getStatus.mockReturnValueOnce(read.promise);

      fireEvent.click(screen.getByTestId('other-tab-pending'));
      // 'checking' shows the spinner while the status of the new session is read
      await waitFor(() => expect(mockApi.getStatus).toHaveBeenCalledTimes(2));
      expect(screen.getByTestId('spinner')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('other-tab-token'));

      await waitFor(() => expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' }));
      expect(screen.getByText('staff tool 1')).toBeVisible();
      await act(async () => read.resolve(webAuthnOnly));
      await bringToFront();
      expect(mockApi.getStatus).toHaveBeenCalledTimes(2);
      expect(mockApi.createWebAuthnLoginOptions).not.toHaveBeenCalled();
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
      expect(screen.getByText('staff tool 1')).toBeVisible();
    });

    // The prompt started ('touch') and loads its login options: a new proven token of another tab ends the renewal before
    // the browser is asked for the prompt.
    it('ends a renewal that loads its login options when another tab brings a new proven token', async () => {
      jest.useFakeTimers();
      withoutHelper();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      const options = deferred<{ challenge: string; rpId: string }>();
      mockApi.createWebAuthnLoginOptions.mockReturnValueOnce(options.promise);
      await bringToFront();
      renderGate(provenToken(11 * 60));
      fireEvent.click(await tool());
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect(await heading('Touch your YubiKey')).toBeInTheDocument();
      // the renewal's sentence moves to the touch screen
      expect(screen.getByTestId('hardware-key-renewal')).toBeVisible();

      fireEvent.click(screen.getByTestId('other-tab-token'));

      await waitFor(() => expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' }));
      expect(screen.getByText('staff tool 1')).toBeVisible();
      await act(async () => options.resolve({ challenge: 'wl1', rpId: 'app.dfx.swiss' }));
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1);
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
      expect(screen.queryByTestId('hardware-key-gate-touch')).not.toBeInTheDocument();
      expect(screen.getByText('staff tool 1')).toBeVisible();
    });

    // The prompt of the browser is open: the renewal ends as every attempt that ends does, its prompt is aborted, and the
    // abort shows no cancelled screen over the proven session.
    it('aborts the open prompt of a renewal when another tab brings a new proven token', async () => {
      jest.useFakeTimers();
      withoutHelper();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      mockWebAuthn.get.mockImplementation(() => {
        const signal = mockWebAuthn.signals[mockWebAuthn.signals.length - 1];
        return new Promise((_resolve, reject) =>
          signal?.addEventListener('abort', () => reject(new HardwareKeyWebAuthnError('cancelled', 'AbortError'))),
        );
      });
      await bringToFront();
      renderGate(provenToken(11 * 60));
      fireEvent.click(await tool());
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect(await heading('Touch your YubiKey')).toBeInTheDocument();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
      expect(mockWebAuthn.signals[0]?.aborted).toBe(false);

      fireEvent.click(screen.getByTestId('other-tab-token'));

      await waitFor(() => expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' }));
      expect(mockWebAuthn.signals[0]?.aborted).toBe(true);
      await act(async () => undefined);
      expect(screen.queryByTestId('hardware-key-gate-cancelled')).not.toBeInTheDocument();
      expect(screen.getByText('staff tool 1')).toBeVisible();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
      expect(mockApi.verifyWebAuthnLogin).not.toHaveBeenCalled();
      expect(mockSetToken).not.toHaveBeenCalled();
    });

    // The touch is being verified: the renewal ends, and its late token does not replace the one of the other tab.
    it('ends a renewal whose touch is being verified when another tab brings a new proven token', async () => {
      jest.useFakeTimers();
      withoutHelper();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      const verified = deferred<{ accessToken: string }>();
      mockApi.verifyWebAuthnLogin.mockReturnValueOnce(verified.promise);
      await bringToFront();
      renderGate(provenToken(11 * 60));
      fireEvent.click(await tool());
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      await waitFor(() => expect(mockApi.verifyWebAuthnLogin).toHaveBeenCalledTimes(1));
      expect(screen.getByTestId('hardware-key-gate-working')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('other-tab-token'));

      await waitFor(() => expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' }));
      await act(async () => verified.resolve({ accessToken: provenToken() }));
      expect(mockSetToken).not.toHaveBeenCalled();
      expect(screen.getByText('staff tool 1')).toBeVisible();
    });

    // The helper signs the renewal: a new proven token of another tab does not cut the helper path off.
    it('keeps the signature of a helper renewal when another tab brings a new proven token', async () => {
      jest.useFakeTimers();
      const signature = deferred<string>();
      mockHelper.signWithHelper.mockReturnValueOnce(signature.promise);
      renderGate(provenToken(11 * 60));
      fireEvent.click(await tool());
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      await waitFor(() => expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1));
      expect(screen.getByTestId('hardware-key-gate-working')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('other-tab-token'));
      await act(async () => undefined);
      expect(screen.getByTestId('hardware-key-gate-working')).toBeInTheDocument();
      expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'none' });

      await act(async () => signature.resolve('-----BEGIN SSH SIGNATURE-----'));
      await waitFor(() => expect(mockSetToken).toHaveBeenCalledTimes(1));
      expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' });
      expect(screen.getByText('staff tool 1')).toBeVisible();
    });

    // A renewal that registers this browser's YubiKey (the account's keys are on the helper path only, and the helper
    // does not answer): a new proven token of another tab does not cut the registration off.
    it('keeps the WebAuthn registration of a renewal when another tab brings a new proven token', async () => {
      jest.useFakeTimers();
      withoutHelper();
      const credential = deferred<{ credentialId: string; clientDataJSON: string; attestationObject: string }>();
      mockWebAuthn.create.mockReturnValueOnce(credential.promise);
      renderGate(provenToken(11 * 60));
      fireEvent.click(await tool());
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect(await heading('Add your YubiKey')).toBeInTheDocument();
      await click('Add this YubiKey');
      await waitFor(() => expect(mockWebAuthn.create).toHaveBeenCalledTimes(1));

      fireEvent.click(screen.getByTestId('other-tab-token'));
      await act(async () => undefined);
      expect(screen.getByTestId('hardware-key-gate-touch')).toBeInTheDocument();

      await act(async () =>
        credential.resolve({ credentialId: 'cred', clientDataJSON: 'cd', attestationObject: 'ao' }),
      );
      await waitFor(() => expect(mockSetToken).toHaveBeenCalledTimes(1));
      expect(mockApi.registerWebAuthn).toHaveBeenCalledTimes(1);
      expect(screen.getByText('staff tool 1')).toBeVisible();
    });

    // The helper of a renewal is outdated and cannot register the account's own Pending YubiKey: the attempt falls back
    // to WebAuthn and waits on 'confirm' for the page to come in front. The fall-back signs and registers nothing
    // through the helper any more, so a new proven token ends that renewal like any waiting one.
    it('ends a renewal that waits on confirm after an outdated helper when another tab brings a new proven token', async () => {
      jest.useFakeTimers();
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue(bothPaths);
      mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyPending'));
      renderGate(provenToken(11 * 60));
      fireEvent.click(await tool());
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      expect(screen.getByTestId('hardware-key-helper-outdated')).toBeInTheDocument();
      expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'none' });

      fireEvent.click(screen.getByTestId('other-tab-token'));

      await waitFor(() => expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' }));
      expect(screen.getByText('staff tool 1')).toBeVisible();
      // coming to the front later starts nothing
      await bringToFront();
      expect(mockApi.createWebAuthnLoginOptions).not.toHaveBeenCalled();
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
      expect(screen.queryByTestId('hardware-key-gate-confirm')).not.toBeInTheDocument();
      expect(mockSetToken).not.toHaveBeenCalled();
    });

    // The same fall-back while the API's approval switch is on and the account has no WebAuthn path in its status: the
    // fall-back loads the login options to tell whether a WebAuthn credential waits. A new proven token while they load
    // ends the renewal, and the late options start no prompt.
    it('ends a renewal that loads its login options after an outdated helper when another tab brings a new proven token', async () => {
      jest.useFakeTimers();
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue(status({ approvalRequired: true }));
      mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyPending'));
      const options = deferred<{ challenge: string; rpId: string }>();
      mockApi.createWebAuthnLoginOptions.mockReturnValueOnce(options.promise);
      renderGate(provenToken(11 * 60));
      fireEvent.click(await tool());
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      await waitFor(() => expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1));
      expect(mockApi.createEnrollmentChallenge).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'none' });

      fireEvent.click(screen.getByTestId('other-tab-token'));

      await waitFor(() => expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' }));
      expect(screen.getByText('staff tool 1')).toBeVisible();
      await act(async () => options.resolve({ challenge: 'wl1', rpId: 'app.dfx.swiss' }));
      await bringToFront();
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1);
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
      expect(screen.queryByTestId('hardware-key-gate-confirm')).not.toBeInTheDocument();
      expect(mockSetToken).not.toHaveBeenCalled();
      expect(screen.getByText('staff tool 1')).toBeVisible();
    });

    it('starts the renewal of a background tab once, as soon as the tab comes to the front', async () => {
      jest.useFakeTimers();
      withoutHelper();
      mockApi.getStatus.mockResolvedValue(webAuthnOnly);
      renderGate(provenToken(11 * 60));
      fireEvent.click(await tool());
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();

      // visible first, focused later: one prompt, after both
      await setPage(true, false);
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
      await setPage(true, true);
      await waitFor(() => expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' }));
      expect(screen.getByText('staff tool 1')).toBeVisible();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
    });
  });

  describe('answers of an attempt that ended', () => {
    it('drops an answer that arrives after the gate went away', async () => {
      let release: () => void = () => undefined;
      mockHelper.getHelperStatus.mockReturnValueOnce(
        new Promise((resolve) => {
          release = () => resolve(helperWith(FINGERPRINT));
        }),
      );
      const { unmount } = renderGate();
      await screen.findByTestId('hardware-key-gate-working');

      unmount();
      await act(async () => release());

      expect(mockApi.createLoginChallenge).not.toHaveBeenCalled();
    });

    it('drops an error that arrives after the gate went away', async () => {
      let fail: () => void = () => undefined;
      mockHelper.getHelperStatus.mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          fail = () => reject(new HardwareKeyHelperError('invalid', 'garbage'));
        }),
      );
      const { unmount } = renderGate();
      await screen.findByTestId('hardware-key-gate-working');

      unmount();
      await act(async () => fail());

      expect(screen.queryByText('Connection problem')).not.toBeInTheDocument();
    });
  });

  // The API's approval switch: the app has none of its own and follows the status (approvalRequired, nextStep Approval)
  // and the refusal HardwareKeyApprovalPending.
  describe('approval of the key by an admin', () => {
    const WAITS = 'Your YubiKey waits for approval by an admin';
    const WAITS_TEXT =
      'Your YubiKey is registered, but it opens the staff area only after a DFX administrator approved it. Ask an administrator to approve it. This page checks again by itself.';
    const approvalPending = () => apiError(403, 'HardwareKeyApprovalPending');
    // as the API gives it: nextStep Approval lists no path, since no key of the account counts yet
    const waiting = status({ approvalRequired: true, nextStep: 'Approval', paths: [] });
    // an account without a key that counts after the WebAuthn registration of its first key: the status names that
    // key, and the wait
    const waitingNewCredential = { ...waiting, fingerprint: NEW_CREDENTIAL.fingerprint };
    // that key once an admin approved it: it counts on the WebAuthn path
    const approvedNewCredential = status({
      approvalRequired: true,
      paths: ['WebAuthn'],
      fingerprint: NEW_CREDENTIAL.fingerprint,
    });
    const approved = status({ approvalRequired: true });
    // the helper's YubiKey as a key of the account that is active and waits for the approval of an admin
    const waitingHelperKey = { id: 3, status: 'Active', path: 'Piv', fingerprint: FINGERPRINT, approved: false };
    // the approved active PIV key of an account whose outdated helper holds the account's own Pending key (FINGERPRINT):
    // the status names that key, the account's first active one
    const APPROVED_PIV_FINGERPRINT = 'SHA256:approved-piv';
    const outdatedHelperStatus = (paths: string[]) =>
      status({ approvalRequired: true, paths, fingerprint: APPROVED_PIV_FINGERPRINT });

    async function poll(times = 1): Promise<void> {
      await act(async () => {
        jest.advanceTimersByTime(times * (HARDWARE_KEY_POLL_MS['approval-pending'] as number));
      });
    }

    it('with the status Approval, the helper signs nothing and the page waits; it signs in by itself once approved', async () => {
      jest.useFakeTimers();
      mockApi.getStatus.mockResolvedValue(waiting);
      mockApi.getOwnKeys.mockResolvedValue([waitingHelperKey]);
      renderGate();

      expect(await heading(WAITS)).toBeInTheDocument();
      expect(screen.getByText(WAITS_TEXT)).toBeInTheDocument();
      expect(screen.getByTestId('hardware-key-gate-approval-pending')).toBeInTheDocument();
      expect(mockApi.createLoginChallenge).not.toHaveBeenCalled();
      expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
      expect(mockApi.enroll).not.toHaveBeenCalled();

      // still waiting: the re-check keeps the screen and signs nothing
      await poll();
      expect(screen.getByRole('heading', { name: WAITS })).toBeInTheDocument();
      expect(mockHelper.signWithHelper).not.toHaveBeenCalled();

      mockApi.getStatus.mockResolvedValue(approved);
      await poll();
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
    });

    it('with the status Approval and without the helper, no touch is offered; once approved the prompt starts by itself', async () => {
      jest.useFakeTimers();
      withoutHelper();
      mockApi.getStatus.mockResolvedValue(waiting);
      renderGate();

      expect(await heading(WAITS)).toBeInTheDocument();
      expect(screen.queryByTestId('hardware-key-gate-confirm')).not.toBeInTheDocument();
      expect(mockApi.createWebAuthnLoginOptions).not.toHaveBeenCalled();

      // approved while the page is in the background: the confirmation waits for the page
      mockApi.getStatus.mockResolvedValue(status({ approvalRequired: true, paths: ['WebAuthn'] }));
      await poll();
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      expect(mockWebAuthn.get).not.toHaveBeenCalled();

      await bringToFront();
      expect(await tool()).toBeInTheDocument();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
    });

    it('with the status Approval and without the helper, the re-check after the approval prompts at once on a page in front', async () => {
      jest.useFakeTimers();
      withoutHelper();
      await bringToFront();
      mockApi.getStatus.mockResolvedValue(waiting);
      renderGate();

      expect(await heading(WAITS)).toBeInTheDocument();
      mockApi.getStatus.mockResolvedValue(status({ approvalRequired: true, paths: ['WebAuthn'] }));
      await poll();
      expect(await tool()).toBeInTheDocument();
      expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
    });

    // nextStep Approval with the helper answering: the YubiKey in the helper decides the screen, as on a helper path whose
    // keys wait. Nothing is signed and no login challenge is asked for on any of these screens.
    describe('the status Approval with the helper answering', () => {
      const WRONG_KEY = 'This is not your registered YubiKey';

      function expectNothingSigned(): void {
        expect(mockApi.createLoginChallenge).not.toHaveBeenCalled();
        expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
        expect(mockApi.verifyLogin).not.toHaveBeenCalled();
        expect(mockApi.enroll).not.toHaveBeenCalled();
      }

      it('the YubiKey of the account that waits shows the wait, reading the keys of the account once', async () => {
        mockApi.getStatus.mockResolvedValue(waiting);
        mockApi.getOwnKeys.mockResolvedValue([waitingHelperKey]);
        renderGate();

        expect(await heading(WAITS)).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: WRONG_KEY })).not.toBeInTheDocument();
        expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1);
        expectNothingSigned();
      });

      it('a YubiKey that is no key of the account gets the wrong-key screen with the page for a further key, also on its re-checks', async () => {
        jest.useFakeTimers();
        mockApi.getStatus.mockResolvedValue(waiting);
        mockHelper.getHelperStatus.mockResolvedValue(helperWith(OTHER_FINGERPRINT));
        mockApi.getOwnKeys.mockResolvedValue([waitingHelperKey]);
        renderGate();

        expect(await heading(WRONG_KEY)).toBeInTheDocument();
        expect(screen.getByTestId('hardware-key-further-key')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: WAITS })).not.toBeInTheDocument();
        expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1);
        expectNothingSigned();

        // the re-check of the wrong-key screen keeps it for the same YubiKey and asks nothing more
        await act(async () => {
          jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS['wrong-key'] as number);
        });
        expect(screen.getByRole('heading', { name: WRONG_KEY })).toBeInTheDocument();
        expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1);
        expectNothingSigned();

        // the YubiKey of the account that waits plugged in instead: the wait
        mockHelper.getHelperStatus.mockResolvedValue(helperWith(FINGERPRINT));
        await act(async () => {
          jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS['wrong-key'] as number);
        });
        expect(await heading(WAITS)).toBeInTheDocument();
        expectNothingSigned();
      });

      it.each(['Revoked', 'Rejected'])(
        'a %s YubiKey of the account gets the wrong-key screen without the page for a further key',
        async (state) => {
          mockApi.getStatus.mockResolvedValue(waiting);
          mockHelper.getHelperStatus.mockResolvedValue(helperWith(OTHER_FINGERPRINT));
          mockApi.getOwnKeys.mockResolvedValue([
            waitingHelperKey,
            { id: 4, status: state, path: 'Piv', fingerprint: OTHER_FINGERPRINT, approved: false },
          ]);
          renderGate();

          expect(await heading(WRONG_KEY)).toBeInTheDocument();
          expect(screen.queryByTestId('hardware-key-further-key')).not.toBeInTheDocument();
          expect(screen.queryByRole('heading', { name: WAITS })).not.toBeInTheDocument();
          expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1);
          expectNothingSigned();
        },
      );

      it("the account's own Pending YubiKey gets the wrong-key screen with the page for a further key", async () => {
        mockApi.getStatus.mockResolvedValue(waiting);
        mockHelper.getHelperStatus.mockResolvedValue(helperWith(OTHER_FINGERPRINT));
        mockApi.getOwnKeys.mockResolvedValue([
          waitingHelperKey,
          { id: 4, status: 'Pending', path: 'Piv', fingerprint: OTHER_FINGERPRINT, approved: false },
        ]);
        renderGate();

        expect(await heading(WRONG_KEY)).toBeInTheDocument();
        expect(screen.getByTestId('hardware-key-further-key')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: WAITS })).not.toBeInTheDocument();
        expectNothingSigned();
      });

      it('no YubiKey plugged into the helper gets the key-missing screen, without the keys of the account', async () => {
        mockApi.getStatus.mockResolvedValue(waiting);
        mockHelper.getHelperStatus.mockResolvedValue({ version: '1', keyPresent: false });
        renderGate();

        expect(await screen.findByTestId('hardware-key-gate-key-missing')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: WAITS })).not.toBeInTheDocument();
        expect(mockApi.getOwnKeys).not.toHaveBeenCalled();
        expectNothingSigned();
      });

      it('a helper that names no fingerprint waits, without the keys of the account', async () => {
        mockApi.getStatus.mockResolvedValue(waiting);
        mockHelper.getHelperStatus.mockResolvedValue(helperWith(FINGERPRINT, { fingerprint: undefined }));
        renderGate();

        expect(await heading(WAITS)).toBeInTheDocument();
        expect(mockApi.getOwnKeys).not.toHaveBeenCalled();
        expectNothingSigned();
      });

      it('a YubiKey of the account approved between the status and the keys signs in', async () => {
        mockApi.getStatus.mockResolvedValue(waiting);
        mockApi.getOwnKeys.mockResolvedValue([{ ...waitingHelperKey, ...APPROVAL }]);
        renderGate();

        expect(await tool()).toBeInTheDocument();
        expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1);
        expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);
        expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
      });
    });

    it('a helper sign-in refused as waiting for approval shows the wait, and "Check again" signs in after the approval', async () => {
      mockApi.getStatus.mockResolvedValue(approved);
      mockApi.verifyLogin.mockRejectedValueOnce(approvalPending());
      renderGate();

      expect(await heading(WAITS)).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'This is not your registered YubiKey' })).not.toBeInTheDocument();

      await click('Check again');
      expect(await tool()).toBeInTheDocument();
      expect(mockApi.verifyLogin).toHaveBeenCalledTimes(2);
    });

    it('an answer of a re-check of the wait that comes after the sign-in ran out keeps the sign-in screen', async () => {
      jest.useFakeTimers();
      mockApi.getStatus.mockResolvedValue(waiting);
      mockApi.getOwnKeys.mockResolvedValue([waitingHelperKey]);
      renderGate(jwt({ role: 'Account', hardwareKeyUser: 7, exp: inSeconds(20) }));
      expect(await heading(WAITS)).toBeInTheDocument();

      // the re-check of the waiting screen starts before the token runs out; its status answers only after that
      let answer: (value: unknown) => void = () => undefined;
      mockApi.getStatus.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      const reads = mockApi.getStatus.mock.calls.length;
      await poll();
      expect(mockApi.getStatus).toHaveBeenCalledTimes(reads + 1);
      await act(async () => {
        jest.advanceTimersByTime(6_000);
      });
      expect(await heading('Please sign in again')).toBeInTheDocument();

      // the key was approved meanwhile: the late answer would sign in, but the attempt ended with the token
      await act(async () => answer(approved));
      await act(async () => undefined);
      expect(screen.getByRole('heading', { name: 'Please sign in again' })).toBeInTheDocument();
      expect(screen.getByTestId('hardware-key-gate-session-expired')).toBeInTheDocument();
      expect(mockApi.createLoginChallenge).not.toHaveBeenCalled();
      expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
      expect(mockSetToken).not.toHaveBeenCalled();
    });

    // The registration screen of the browser: while the switch is on, the new YubiKey waits for an admin after the
    // touch (the API answers without a token), so the screen never promises a sign-in right after.
    describe('the registration screen of the browser', () => {
      const SIGNED_IN_RIGHT_AFTER = /signed in right after/;
      const FIRST_KEY_WAITS =
        'Your account has no YubiKey yet. Plug in your YubiKey, press the button and touch the YubiKey when it blinks. It opens the staff area only after a DFX administrator approved it.';
      const FURTHER_KEY_WAITS =
        'Your YubiKey is not added for this browser yet. Plug in your YubiKey, press the button and touch the YubiKey when it blinks. It is added to your account and opens the staff area only after a DFX administrator approved it.';
      const FIRST_KEY_SIGNS_IN =
        'Your account has no YubiKey yet. Plug in your YubiKey, press the button and touch the YubiKey when it blinks. You are signed in right after.';
      const FURTHER_KEY_SIGNS_IN =
        'Your YubiKey is not added for this browser yet. Plug in your YubiKey, press the button and touch the YubiKey when it blinks. It is added to your account and you are signed in right after.';
      const APPROVED_BY = /DFX administrator approved it/;

      beforeEach(() => {
        withoutHelper();
        // an account with a key on the helper path: its login options name no WebAuthn credential of the account
        mockApi.createWebAuthnLoginOptions.mockRejectedValue(apiError(403, 'HardwareKeyNotRegistered'));
      });

      it.each([
        ['the first YubiKey', { ...noKey, approvalRequired: true }, FIRST_KEY_WAITS],
        ['a YubiKey for this browser', status({ approvalRequired: true }), FURTHER_KEY_WAITS],
      ])(
        'switch on, %s: says that an administrator approves it, no sign-in right after',
        async (_name, answer, text) => {
          mockApi.getStatus.mockResolvedValue(answer);
          renderGate();

          expect(await heading('Add your YubiKey')).toBeInTheDocument();
          expect(screen.getByText(text)).toBeVisible();
          expect(screen.queryByText(SIGNED_IN_RIGHT_AFTER)).not.toBeInTheDocument();
        },
      );

      it.each([
        ['the first YubiKey', { ...noKey, approvalRequired: false }, FIRST_KEY_SIGNS_IN],
        ['a YubiKey for this browser', status({ approvalRequired: false }), FURTHER_KEY_SIGNS_IN],
        ['a YubiKey for this browser, an API without the switch', status(), FURTHER_KEY_SIGNS_IN],
      ])('switch off, %s: the text stays as it was', async (_name, answer, text) => {
        mockApi.getStatus.mockResolvedValue(answer);
        renderGate();

        expect(await heading('Add your YubiKey')).toBeInTheDocument();
        expect(screen.getByText(text)).toBeVisible();
        expect(screen.queryByText(APPROVED_BY)).not.toBeInTheDocument();
      });

      it('switch on: the touch stores the YubiKey without a token and the waiting screen follows', async () => {
        mockApi.getStatus.mockResolvedValue({ ...noKey, approvalRequired: true });
        mockApi.registerWebAuthn.mockResolvedValueOnce({ key: NEW_CREDENTIAL });
        renderGate();

        expect(await screen.findByText(FIRST_KEY_WAITS)).toBeVisible();
        await click('Add this YubiKey');
        expect(await heading(WAITS)).toBeInTheDocument();
        expect(mockSetToken).not.toHaveBeenCalled();
      });
    });

    // An approved PIV key of the account counts (status Login), the helper holds a further PIV key that waits: the
    // re-checks of the waiting screen do not sign with that YubiKey again until the API reports it approved.
    describe('re-checks of the wait after a signed sign-in of a waiting helper YubiKey', () => {
      // the approved PIV key that makes the status Login on the path Piv
      const countingKey = { id: 2, status: 'Active', path: 'Piv', fingerprint: 'SHA256:counting', ...APPROVAL };
      // the helper's YubiKey, which the sign-in names as waiting until an admin approved it
      const ownKey = (approved: boolean) => ({
        id: 5,
        status: 'Active',
        path: 'Piv',
        fingerprint: FINGERPRINT,
        ...(approved ? APPROVAL : { approved: false }),
      });

      async function signedOnceAndWaiting(): Promise<void> {
        jest.useFakeTimers();
        // the status names the account's first active key, the counting key
        mockApi.getStatus.mockResolvedValue(status({ approvalRequired: true, fingerprint: countingKey.fingerprint }));
        mockApi.verifyLogin.mockRejectedValue(approvalPending());
        mockApi.getOwnKeys.mockResolvedValue([countingKey, ownKey(false)]);
        renderGate();

        expect(await heading(WAITS)).toBeInTheDocument();
        expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);
        expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
      }

      it('asks only for the keys of the account while the YubiKey is not approved, and signs once it is', async () => {
        await signedOnceAndWaiting();
        const steps: string[] = [];
        const observer = new MutationObserver(() => {
          const section = document.querySelector('section[data-testid^="hardware-key-gate-"]');
          if (section) steps.push(section.getAttribute('data-testid') as string);
        });
        observer.observe(document.body, { subtree: true, childList: true, attributes: true });

        for (let look = 1; look <= 3; look++) {
          await poll();
          await waitFor(() => expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(look));
        }
        observer.disconnect();
        expect(screen.getByRole('heading', { name: WAITS })).toBeInTheDocument();
        expect(mockApi.createLoginChallenge).toHaveBeenCalledTimes(1);
        expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);
        expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
        // the screen never flips to the sign-in in between
        expect(steps).not.toContain('hardware-key-gate-working');

        // approved meanwhile: the next look signs in, once
        mockApi.getOwnKeys.mockResolvedValue([countingKey, ownKey(true)]);
        mockApi.verifyLogin.mockReset();
        mockApi.verifyLogin.mockResolvedValue({ accessToken: provenToken() });
        await poll();
        expect(await tool()).toBeInTheDocument();
        expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(2);
        expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
      });

      it('signs at once when the helper names another YubiKey', async () => {
        await signedOnceAndWaiting();
        const looks = mockApi.getOwnKeys.mock.calls.length;
        mockHelper.getHelperStatus.mockResolvedValue(helperWith(OTHER_FINGERPRINT));
        mockApi.verifyLogin.mockReset();
        mockApi.verifyLogin.mockResolvedValue({ accessToken: provenToken() });

        await poll();
        expect(await tool()).toBeInTheDocument();
        expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(2);
        expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(looks);
      });

      // the keys stop listing the YubiKey as waiting because another admin approved it: the re-check signs again, the
      // API accepts that signature and the gate signs in
      it('once the keys of the account list the waiting YubiKey approved, signs again and signs in', async () => {
        await signedOnceAndWaiting();
        mockApi.getOwnKeys.mockResolvedValue([countingKey, ownKey(true)]);
        mockApi.verifyLogin.mockReset();
        mockApi.verifyLogin.mockResolvedValue({ accessToken: provenToken() });

        await poll();
        expect(await tool()).toBeInTheDocument();
        // exactly one more signature, and its verification
        expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(2);
        expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
        expect(mockApi.verifyLogin).toHaveBeenCalledWith('c1', '-----BEGIN SSH SIGNATURE-----');
        expect(mockSetToken).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('heading', { name: WAITS })).not.toBeInTheDocument();
      });

      it('signs again when an admin revoked the waiting YubiKey meanwhile', async () => {
        await signedOnceAndWaiting();
        mockApi.getOwnKeys.mockResolvedValue([countingKey, { ...ownKey(false), status: 'Revoked' }]);
        mockApi.verifyLogin.mockReset();
        mockApi.verifyLogin.mockRejectedValue(apiError(403, 'HardwareKeyRevoked'));

        await poll();
        await waitFor(() => expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(2));
        expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
      });

      it('a helper that names no fingerprint is asked to sign on every re-check, without the keys of the account', async () => {
        jest.useFakeTimers();
        mockHelper.getHelperStatus.mockResolvedValue({ version: '1', keyPresent: true });
        mockApi.getStatus.mockResolvedValue(approved);
        mockApi.verifyLogin.mockRejectedValue(approvalPending());
        renderGate();
        expect(await heading(WAITS)).toBeInTheDocument();

        await poll();
        await waitFor(() => expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(2));
        expect(mockApi.getOwnKeys).not.toHaveBeenCalled();
      });

      it('"Check again" signs again at once, also for the waiting YubiKey', async () => {
        await signedOnceAndWaiting();

        await click('Check again');
        await waitFor(() => expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(2));
        expect(mockApi.getOwnKeys).not.toHaveBeenCalled();
        expect(await heading(WAITS)).toBeInTheDocument();
      });

      it('signs again by itself once the API no longer requires the approval', async () => {
        await signedOnceAndWaiting();
        mockApi.getStatus.mockResolvedValue(status({ approvalRequired: false, fingerprint: countingKey.fingerprint }));
        mockApi.verifyLogin.mockReset();
        mockApi.verifyLogin.mockResolvedValue({ accessToken: provenToken() });

        await poll();
        expect(await tool()).toBeInTheDocument();
        expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(2);
        expect(mockApi.getOwnKeys).not.toHaveBeenCalled();
      });
    });

    it('the first YubiKey added through the helper waits for the approval instead of a failure', async () => {
      // the API's real order: the approval is required, the registration stores the key without approval, and the login
      // challenge of the account whose only active key waits is refused before any login signature
      mockApi.getStatus.mockResolvedValue({ ...noKey, approvalRequired: true });
      mockApi.createLoginChallenge.mockRejectedValue(approvalPending());
      renderGate();

      expect(await heading(WAITS)).toBeInTheDocument();
      expect(mockApi.enroll).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('heading', { name: 'Connection problem' })).not.toBeInTheDocument();
    });

    // An approved WebAuthn credential counts (status Login, path WebAuthn), and the account added a further credential
    // that waits. The API's login options list only the approved one, so the browser answers the touch of the waiting
    // one like a cancelled prompt (NotAllowedError), never with an assertion. A cancelled prompt cannot tell that touch
    // from a prompt that ran out or was closed: the cancelled screen stays (Try again, the page for a further YubiKey),
    // and only when the keys of the account list a WebAuthn credential that waits does it add one conditional sentence.
    describe('a cancelled touch while a WebAuthn credential of the account waits for the approval', () => {
      const approvedCredential = {
        id: 8,
        status: 'Active',
        path: 'WebAuthn',
        fingerprint: 'SHA256:approved',
        ...APPROVAL,
      };
      const waitingCredential = {
        id: 9,
        status: 'Active',
        path: 'WebAuthn',
        fingerprint: 'SHA256:waiting',
        approved: false,
      };
      const CANCELLED = 'The confirmation was cancelled';
      const HINT =
        'If you used a YubiKey you added recently, it opens the staff area only after a DFX administrator approved it.';
      const promptEnded = (kind: 'cancelled' | 'failed' = 'cancelled') =>
        new HardwareKeyWebAuthnError(kind, 'The YubiKey prompt was cancelled or timed out');
      // the status names the account's first active key, the approved credential
      const approvalOn = () =>
        status({ approvalRequired: true, paths: ['WebAuthn'], fingerprint: approvedCredential.fingerprint });

      function touchEnds(keys: unknown[], kind: 'cancelled' | 'failed' = 'cancelled'): void {
        withoutHelper();
        mockApi.getStatus.mockResolvedValue(approvalOn());
        mockApi.getOwnKeys.mockResolvedValue(keys);
        mockWebAuthn.get.mockRejectedValue(promptEnded(kind));
        renderGate();
      }

      function expectPlainCancelledScreen(): void {
        expect(screen.getByRole('heading', { name: CANCELLED })).toBeInTheDocument();
        expect(screen.getByTestId('hardware-key-further-key')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
        expect(screen.queryByTestId('hardware-key-credential-waits')).not.toBeInTheDocument();
        expect(screen.queryByText(HINT)).not.toBeInTheDocument();
      }

      it('the cancelled screen keeps "Try again" and the page for a further YubiKey and adds the conditional hint', async () => {
        touchEnds([approvedCredential, waitingCredential]);

        await bringToFront();
        expect(await screen.findByText(HINT)).toBeInTheDocument();
        expect(screen.getByTestId('hardware-key-credential-waits')).toHaveTextContent(HINT);
        expect(screen.getByRole('heading', { name: CANCELLED })).toBeInTheDocument();
        expect(screen.getByTestId('hardware-key-further-key')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Add a further YubiKey' })).toHaveAttribute(
          'href',
          '/hardware-key/add',
        );
        expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
        // one action: no waiting screen and no "Check again"
        expect(screen.getAllByRole('button', { name: /./ }).filter((b) => !b.dataset.testid)).toHaveLength(1);
        expect(screen.queryByRole('heading', { name: WAITS })).not.toBeInTheDocument();
        // the real order: login options, the prompt, then the keys of the account; no verification
        expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1);
        expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
        expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1);
        expect(mockApi.createWebAuthnLoginOptions.mock.invocationCallOrder[0]).toBeLessThan(
          mockWebAuthn.get.mock.invocationCallOrder[0],
        );
        expect(mockWebAuthn.get.mock.invocationCallOrder[0]).toBeLessThan(
          mockApi.getOwnKeys.mock.invocationCallOrder[0],
        );
        expect(mockApi.verifyWebAuthnLogin).not.toHaveBeenCalled();
      });

      it('the link of the hint screen opens the page for a further YubiKey', async () => {
        touchEnds([approvedCredential, waitingCredential]);

        await bringToFront();
        expect(await screen.findByText(HINT)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('link', { name: 'Add a further YubiKey' }));
        expect(mockNavigate).toHaveBeenCalledWith('/hardware-key/add');
      });

      it('the hint screen does not look again by itself', async () => {
        jest.useFakeTimers();
        touchEnds([approvedCredential, waitingCredential]);

        await bringToFront();
        expect(await screen.findByText(HINT)).toBeInTheDocument();
        const statusReads = mockApi.getStatus.mock.calls.length;

        await poll(4);
        expect(screen.getByText(HINT)).toBeInTheDocument();
        expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1);
        expect(mockApi.getStatus).toHaveBeenCalledTimes(statusReads);
        expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1);
        expect(mockWebAuthn.get).toHaveBeenCalledTimes(1);
      });

      it.each([
        ['the keys of the account list no credential that waits', () => [approvedCredential]],
        [
          'only a PIV key or a revoked credential is not approved',
          () => [
            approvedCredential,
            // every key has its own fingerprint (the API registers each once)
            { ...waitingCredential, path: 'Piv', fingerprint: 'SHA256:waiting-piv' },
            { ...waitingCredential, id: 10, status: 'Revoked', fingerprint: 'SHA256:revoked' },
          ],
        ],
      ])('the plain cancelled screen shows when %s', async (_case, keys) => {
        touchEnds(keys());

        await bringToFront();
        expect(await heading(CANCELLED)).toBeInTheDocument();
        await waitFor(() => expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1));
        await act(async () => undefined);
        expectPlainCancelledScreen();
      });

      it('keys of the account that cannot be read leave the plain cancelled screen', async () => {
        withoutHelper();
        mockApi.getStatus.mockResolvedValue(approvalOn());
        mockApi.getOwnKeys.mockRejectedValue(apiError(500));
        mockWebAuthn.get.mockRejectedValue(promptEnded());
        renderGate();

        await bringToFront();
        expect(await heading(CANCELLED)).toBeInTheDocument();
        await waitFor(() => expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1));
        await act(async () => undefined);
        expectPlainCancelledScreen();
      });

      it('while the API does not require the approval, a cancelled prompt does not read the keys and adds no hint', async () => {
        withoutHelper();
        mockApi.getStatus.mockResolvedValue({ ...webAuthnOnly, fingerprint: approvedCredential.fingerprint });
        mockApi.getOwnKeys.mockResolvedValue([approvedCredential, waitingCredential]);
        mockWebAuthn.get.mockRejectedValue(promptEnded());
        renderGate();

        await bringToFront();
        expect(await heading(CANCELLED)).toBeInTheDocument();
        await act(async () => undefined);
        expectPlainCancelledScreen();
        expect(mockApi.getOwnKeys).not.toHaveBeenCalled();
      });

      it('a failed prompt shows its error screen, neither the hint nor a wait', async () => {
        touchEnds([approvedCredential, waitingCredential], 'failed');

        await bringToFront();
        expect(await heading('The sign-in with your YubiKey did not go through')).toBeInTheDocument();
        await act(async () => undefined);
        expect(screen.queryByRole('heading', { name: CANCELLED })).not.toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: WAITS })).not.toBeInTheDocument();
        expect(screen.queryByText(HINT)).not.toBeInTheDocument();
        expect(mockApi.getOwnKeys).not.toHaveBeenCalled();
        expect(mockApi.verifyWebAuthnLogin).not.toHaveBeenCalled();
      });

      it('another refusal of the browser does not read the keys of the account', async () => {
        touchEnds([approvedCredential, waitingCredential]);
        mockWebAuthn.get.mockRejectedValue(new HardwareKeyWebAuthnError('unsupported', 'no WebAuthn'));

        await bringToFront();
        expect(await heading('This browser cannot use your YubiKey')).toBeInTheDocument();
        expect(mockApi.getOwnKeys).not.toHaveBeenCalled();
      });

      it('a cancelled first registration does not read the keys and adds no hint', async () => {
        withoutHelper();
        mockApi.getStatus.mockResolvedValue(status({ ...noKey, approvalRequired: true }));
        mockWebAuthn.create.mockRejectedValue(promptEnded());
        renderGate();

        await click('Add this YubiKey');
        expect(await heading(CANCELLED)).toBeInTheDocument();
        await act(async () => undefined);
        expect(screen.queryByText(HINT)).not.toBeInTheDocument();
        expect(screen.queryByTestId('hardware-key-further-key')).not.toBeInTheDocument();
        expect(mockApi.getOwnKeys).not.toHaveBeenCalled();
      });

      it('"Try again" starts the touch again and clears the hint; the approved credential then signs in', async () => {
        touchEnds([approvedCredential, waitingCredential]);
        let touch: (assertion: unknown) => void = () => undefined;

        await bringToFront();
        expect(await screen.findByText(HINT)).toBeInTheDocument();

        mockWebAuthn.get.mockReturnValueOnce(new Promise((resolve) => (touch = resolve)));
        await click('Try again');
        expect(await heading('Touch your YubiKey')).toBeInTheDocument();
        expect(screen.queryByText(HINT)).not.toBeInTheDocument();
        expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(2);

        await act(async () =>
          touch({ credentialId: 'approved', clientDataJSON: 'cd', authenticatorData: 'ad', signature: 'sig' }),
        );
        expect(await tool()).toBeInTheDocument();
        expect(mockApi.verifyWebAuthnLogin).toHaveBeenCalledTimes(1);
        expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1);
        expect(mockSetToken).toHaveBeenCalledTimes(1);
      });

      it('a second cancelled touch after "Try again" shows the hint only when the keys still list a waiting credential', async () => {
        touchEnds([approvedCredential, waitingCredential]);
        mockApi.getOwnKeys
          .mockResolvedValueOnce([approvedCredential, waitingCredential])
          .mockResolvedValueOnce([approvedCredential, { ...waitingCredential, ...APPROVAL }]);

        await bringToFront();
        expect(await screen.findByText(HINT)).toBeInTheDocument();

        await click('Try again');
        await waitFor(() => expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(2));
        expect(await heading(CANCELLED)).toBeInTheDocument();
        await act(async () => undefined);
        expectPlainCancelledScreen();
        expect(mockWebAuthn.get).toHaveBeenCalledTimes(2);
      });

      it('an answer of the keys that a newer attempt replaced changes nothing on the mounted gate', async () => {
        let answer: (keys: unknown[]) => void = () => undefined;
        touchEnds([]);
        mockApi.getOwnKeys.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));

        await bringToFront();
        expect(await heading(CANCELLED)).toBeInTheDocument();
        await waitFor(() => expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1));

        // the newer attempt waits for its touch while the read of the older one is still open
        mockWebAuthn.get.mockReturnValueOnce(new Promise(() => undefined));
        await click('Try again');
        expect(await heading('Touch your YubiKey')).toBeInTheDocument();

        await act(async () => answer([approvedCredential, waitingCredential]));
        expect(screen.getByRole('heading', { name: 'Touch your YubiKey' })).toBeInTheDocument();
        expect(screen.queryByText(HINT)).not.toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: CANCELLED })).not.toBeInTheDocument();
        expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1);
      });

      it('a re-check by itself of another wait does not read the keys of the account', async () => {
        jest.useFakeTimers();
        withoutHelper();
        mockApi.getStatus.mockResolvedValue(status({ approvalRequired: true, paths: ['Piv'] }));
        mockApi.createWebAuthnLoginOptions.mockRejectedValue(approvalPending());
        renderGate();
        expect(await heading(WAITS)).toBeInTheDocument();

        await poll();
        await waitFor(() => expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(2));
        expect(mockApi.getOwnKeys).not.toHaveBeenCalled();
      });
    });

    it('WebAuthn login options refused as waiting for approval show the wait without a touch', async () => {
      withoutHelper();
      mockApi.getStatus.mockResolvedValue(status({ approvalRequired: true, paths: ['WebAuthn'] }));
      mockApi.createWebAuthnLoginOptions.mockRejectedValueOnce(approvalPending());
      renderGate();

      await bringToFront();
      expect(await heading(WAITS)).toBeInTheDocument();
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
    });

    it('a WebAuthn registration answered without a token reads the status and waits, without a sign-out', async () => {
      withoutHelper();
      mockApi.getStatus.mockResolvedValue({ ...noKey, approvalRequired: true });
      mockApi.registerWebAuthn.mockImplementationOnce(() => {
        // the key is stored: from now on the status names the wait
        mockApi.getStatus.mockResolvedValue(waitingNewCredential);
        return Promise.resolve({ key: NEW_CREDENTIAL });
      });
      renderGate();

      await click('Add this YubiKey');
      expect(await heading(WAITS)).toBeInTheDocument();
      expect(mockSetToken).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();
      expect(mockApi.createWebAuthnLoginOptions).not.toHaveBeenCalled();
    });

    // Mixed keys: the status lists only the paths with a key that counts, so while the switch is on the gate asks the API
    // on the path in use (its login challenge or login options) before it picks the screen.
    describe('another key of the account counts on the other path', () => {
      const webAuthnKey = { id: 8, status: 'Active', path: 'WebAuthn', fingerprint: 'SHA256:webauthn', ...APPROVAL };
      // the status names the account's first active key, the approved WebAuthn key
      const webAuthnApproved = status({
        approvalRequired: true,
        paths: ['WebAuthn'],
        fingerprint: webAuthnKey.fingerprint,
      });
      const webAuthnCounts = { ...webAuthnOnly, fingerprint: webAuthnKey.fingerprint };
      const pivApproved = status({ approvalRequired: true, paths: ['Piv'] });

      const waitingPivKey = (fingerprint: string) => ({
        id: 9,
        status: 'Active',
        path: 'Piv',
        fingerprint,
        approved: false,
      });

      it('helper: the YubiKey of the helper waits when the account lists it as a key that waits for the approval', async () => {
        jest.useFakeTimers();
        mockApi.getStatus.mockResolvedValue(webAuthnApproved);
        mockApi.createLoginChallenge.mockRejectedValue(approvalPending());
        mockApi.getOwnKeys.mockResolvedValue([webAuthnKey, waitingPivKey(FINGERPRINT)]);
        renderGate();

        expect(await heading(WAITS)).toBeInTheDocument();
        expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('heading', { name: 'This is not your registered YubiKey' })).not.toBeInTheDocument();
        expect(mockHelper.signWithHelper).not.toHaveBeenCalled();

        // approved meanwhile: the next look signs in by itself
        mockApi.createLoginChallenge.mockReset();
        mockApi.createLoginChallenge.mockResolvedValue({
          challenge: 'c1',
          message: 'sign me',
          namespace: LOGIN_NAMESPACE,
          expiry: '2026-12-06T12:00:00.000Z',
        });
        await poll();
        expect(await tool()).toBeInTheDocument();
        expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
      });

      it('helper: a YubiKey that is no key of the account gets the wrong-key screen, also while a key of its path waits', async () => {
        mockApi.getStatus.mockResolvedValue(webAuthnApproved);
        mockHelper.getHelperStatus.mockResolvedValue(helperWith(OTHER_FINGERPRINT));
        mockApi.createLoginChallenge.mockRejectedValue(approvalPending());
        mockApi.getOwnKeys.mockResolvedValue([webAuthnKey, waitingPivKey(FINGERPRINT)]);
        renderGate();

        expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
        expect(screen.getByTestId('hardware-key-further-key')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: WAITS })).not.toBeInTheDocument();
        expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1);
        expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
        expect(mockApi.verifyLogin).not.toHaveBeenCalled();
      });

      it('helper: a revoked or rejected key of the account gets the wrong-key screen without the page for a further key, also while a key of its path waits', async () => {
        for (const state of ['Revoked', 'Rejected']) {
          jest.clearAllMocks();
          mockApi.getStatus.mockResolvedValue(webAuthnApproved);
          mockHelper.getHelperStatus.mockResolvedValue(helperWith(OTHER_FINGERPRINT));
          mockApi.createLoginChallenge.mockRejectedValue(approvalPending());
          mockApi.getOwnKeys.mockResolvedValue([
            webAuthnKey,
            waitingPivKey(FINGERPRINT),
            { id: 10, status: state, path: 'Piv', fingerprint: OTHER_FINGERPRINT, approved: false },
          ]);
          const { unmount } = renderGate();

          expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
          expect(screen.queryByTestId('hardware-key-further-key')).not.toBeInTheDocument();
          expect(screen.queryByRole('heading', { name: WAITS })).not.toBeInTheDocument();
          expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1);
          expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
          expect(mockApi.verifyLogin).not.toHaveBeenCalled();
          unmount();
        }
      });

      it("helper: the account's own Pending YubiKey gets the wrong-key screen with the page for a further key, also while a key of its path waits", async () => {
        mockApi.getStatus.mockResolvedValue(webAuthnApproved);
        mockApi.createLoginChallenge.mockRejectedValue(approvalPending());
        mockApi.getOwnKeys.mockResolvedValue([
          webAuthnKey,
          waitingPivKey(OTHER_FINGERPRINT),
          { id: 10, status: 'Pending', path: 'Piv', fingerprint: FINGERPRINT, approved: false },
        ]);
        renderGate();

        // the page for a further key activates the own Pending key
        expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
        expect(screen.getByTestId('hardware-key-further-key')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: WAITS })).not.toBeInTheDocument();
        expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1);
        expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
        expect(mockApi.verifyLogin).not.toHaveBeenCalled();
      });

      it('helper: a YubiKey of the account approved between the refused challenge and the keys signs in', async () => {
        mockApi.getStatus.mockResolvedValue(webAuthnApproved);
        mockApi.createLoginChallenge.mockRejectedValueOnce(approvalPending());
        mockApi.getOwnKeys.mockResolvedValue([webAuthnKey, { ...waitingPivKey(FINGERPRINT), ...APPROVAL }]);
        renderGate();

        expect(await tool()).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'This is not your registered YubiKey' })).not.toBeInTheDocument();
        expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1);
        expect(mockApi.createLoginChallenge).toHaveBeenCalledTimes(2);
        expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);
        expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
      });

      it('helper: a helper that names no fingerprint waits when its path has keys that wait, without the keys of the account', async () => {
        mockApi.getStatus.mockResolvedValue(webAuthnApproved);
        mockHelper.getHelperStatus.mockResolvedValue(helperWith(FINGERPRINT, { fingerprint: undefined }));
        mockApi.createLoginChallenge.mockRejectedValue(approvalPending());
        renderGate();

        expect(await heading(WAITS)).toBeInTheDocument();
        expect(mockApi.getOwnKeys).not.toHaveBeenCalled();
        expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
      });

      it('helper: a path without any key of the account keeps the wrong-key screen with the page for a further key', async () => {
        mockApi.getStatus.mockResolvedValue(webAuthnApproved);
        mockApi.createLoginChallenge.mockRejectedValue(apiError(403, 'HardwareKeyNotRegistered'));
        // the account's keys: its WebAuthn key only
        mockApi.getOwnKeys.mockResolvedValue([webAuthnKey]);
        renderGate();

        expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
        expect(screen.getByTestId('hardware-key-further-key')).toBeInTheDocument();
        expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
      });

      it('helper: any other refusal of the challenge is a connection problem', async () => {
        mockApi.getStatus.mockResolvedValue(webAuthnApproved);
        mockApi.createLoginChallenge.mockRejectedValue(apiError(500));
        renderGate();

        expect(await heading('Connection problem')).toBeInTheDocument();
      });

      it('without the switch, the helper path asks nothing more and keeps the wrong-key screen', async () => {
        mockApi.getStatus.mockResolvedValue(webAuthnCounts);
        // the account's keys: its WebAuthn key only
        mockApi.getOwnKeys.mockResolvedValue([webAuthnKey]);
        renderGate();

        expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
        expect(screen.getByTestId('hardware-key-further-key')).toBeInTheDocument();
        expect(mockApi.createLoginChallenge).not.toHaveBeenCalled();
        expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1);
      });

      // No active key of the account on the helper path (HardwareKeyNotRegistered there, or the switch off): the keys of
      // the account decide the page for a further key as on the refusal of a sign-in. A revoked or rejected key of the
      // account would be refused there as registered; its own Pending key is activated there.
      it.each([
        ['Revoked', webAuthnCounts, false],
        ['Rejected', webAuthnCounts, false],
        ['Pending', webAuthnCounts, true],
        ['Revoked', webAuthnApproved, false],
        ['Pending', webAuthnApproved, true],
      ])(
        'helper: an own %s YubiKey of an account without an active key on the helper path (%#) gets the wrong-key screen with the page only when it is pending',
        async (state, accountStatus, link) => {
          mockApi.getStatus.mockResolvedValue(accountStatus);
          mockApi.createLoginChallenge.mockRejectedValue(apiError(403, 'HardwareKeyNotRegistered'));
          mockApi.getOwnKeys.mockResolvedValue([
            webAuthnKey,
            { id: 10, status: state, path: 'Piv', fingerprint: FINGERPRINT, approved: false },
            { id: 11, status: 'Revoked', path: 'Piv', fingerprint: OTHER_FINGERPRINT, ...APPROVAL },
          ]);
          renderGate();

          expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
          expect(screen.queryAllByTestId('hardware-key-further-key')).toHaveLength(link ? 1 : 0);
          expect(mockApi.getOwnKeys).toHaveBeenCalledTimes(1);
          expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
          expect(mockApi.enroll).not.toHaveBeenCalled();
        },
      );

      it('helper: a helper that names no fingerprint gets the page for a further key without the keys of the account', async () => {
        mockApi.getStatus.mockResolvedValue(webAuthnOnly);
        mockHelper.getHelperStatus.mockResolvedValue(helperWith(FINGERPRINT, { fingerprint: undefined }));
        renderGate();

        expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
        expect(screen.getByTestId('hardware-key-further-key')).toBeInTheDocument();
        expect(mockApi.getOwnKeys).not.toHaveBeenCalled();
      });

      it('browser: credentials that wait for the approval show the wait, never the registration', async () => {
        withoutHelper();
        mockApi.getStatus.mockResolvedValue(pivApproved);
        mockApi.createWebAuthnLoginOptions.mockRejectedValue(approvalPending());
        renderGate();

        expect(await heading(WAITS)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Add this YubiKey' })).not.toBeInTheDocument();
        expect(mockWebAuthn.get).not.toHaveBeenCalled();
      });

      it('browser: no credential of the account offers the registration; once stored without a token it only waits', async () => {
        jest.useFakeTimers();
        withoutHelper();
        mockApi.getStatus.mockResolvedValue(pivApproved);
        mockApi.createWebAuthnLoginOptions.mockRejectedValue(apiError(403, 'HardwareKeyNotRegistered'));
        mockApi.registerWebAuthn.mockImplementationOnce(() => {
          // the credential is stored and waits: from now on the login options say so
          mockApi.createWebAuthnLoginOptions.mockRejectedValue(approvalPending());
          return Promise.resolve({ key: NEW_CREDENTIAL });
        });
        renderGate();

        expect(await heading('Add your YubiKey')).toBeInTheDocument();
        await click('Add this YubiKey');
        expect(await heading(WAITS)).toBeInTheDocument();

        await poll(2);
        expect(screen.getByRole('heading', { name: WAITS })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Add this YubiKey' })).not.toBeInTheDocument();
        expect(mockApi.registerWebAuthn).toHaveBeenCalledTimes(1);
        expect(mockSetToken).not.toHaveBeenCalled();
      });

      // No key that counts at all (nextStep Register): the API refuses the login options with the state of the newest
      // key, not with HardwareKeyNotRegistered, so the gate does not ask them and offers the registration at once.
      // the status names that key and its state, as the API does (no active key: the key state of the newest one)
      const newestKey = (keyState: string, approvalRequired: boolean) => ({
        ...noKey,
        keyState,
        fingerprint: FINGERPRINT,
        approvalRequired,
      });

      it.each([
        ['HardwareKeyRevoked', 'Revoked'],
        ['HardwareKeyRejected', 'Rejected'],
        ['HardwareKeyPending', 'Pending'],
      ])(
        'browser: an account whose newest key is refused with %s and that has no key that counts registers',
        async (code, keyState) => {
          jest.useFakeTimers();
          withoutHelper();
          mockApi.getStatus.mockResolvedValue(newestKey(keyState, true));
          mockApi.createWebAuthnLoginOptions.mockRejectedValue(apiError(403, code));
          renderGate();

          expect(await heading('Add your YubiKey')).toBeInTheDocument();
          expect(screen.getByRole('button', { name: 'Add this YubiKey' })).toBeInTheDocument();
          expect(mockApi.createWebAuthnLoginOptions).not.toHaveBeenCalled();

          // the registration screen waits for the click: no re-check turns it into a connection problem
          await poll(2);
          expect(screen.getByRole('heading', { name: 'Add your YubiKey' })).toBeInTheDocument();
          expect(screen.queryByRole('heading', { name: 'Connection problem' })).not.toBeInTheDocument();
        },
      );

      it('browser: without the switch, an account without a key that counts registers as well', async () => {
        withoutHelper();
        mockApi.getStatus.mockResolvedValue(newestKey('Revoked', false));
        mockApi.createWebAuthnLoginOptions.mockRejectedValue(apiError(403, 'HardwareKeyRevoked'));
        renderGate();

        expect(await heading('Add your YubiKey')).toBeInTheDocument();
        expect(mockApi.createWebAuthnLoginOptions).not.toHaveBeenCalled();
      });

      it('browser: login options that go through lead to the touch', async () => {
        withoutHelper();
        mockApi.getStatus.mockResolvedValue(pivApproved);
        renderGate();

        expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
        expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1);
      });
    });

    it('a PIV login challenge refused as waiting for approval shows the wait without a signature', async () => {
      mockApi.getStatus.mockResolvedValue(approved);
      mockApi.createLoginChallenge.mockRejectedValueOnce(approvalPending());
      renderGate();

      expect(await heading(WAITS)).toBeInTheDocument();
      expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
    });

    it('keeps looking by itself after a browser registration of an outdated helper', async () => {
      jest.useFakeTimers();
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue({ ...noKey, approvalRequired: true });
      // the API's real answer while the approval is required: the stored key, without a token
      mockApi.registerWebAuthn.mockImplementationOnce(() => {
        mockApi.getStatus.mockResolvedValue(waitingNewCredential);
        return Promise.resolve({ key: NEW_CREDENTIAL });
      });
      renderGate();

      await click('Add this YubiKey');
      expect(await heading(WAITS)).toBeInTheDocument();
      // the wait names no outdated helper
      expect(screen.queryByTestId('hardware-key-helper-outdated')).not.toBeInTheDocument();
      const calls = mockApi.getStatus.mock.calls.length;

      mockApi.getStatus.mockResolvedValue(waitingNewCredential);
      await poll();
      expect(mockApi.getStatus.mock.calls.length).toBeGreaterThan(calls);
      expect(screen.getByRole('heading', { name: WAITS })).toBeInTheDocument();
    });

    it('after a browser registration of an outdated helper, the re-checks wait without the helper; "Check again" judges its YubiKey', async () => {
      jest.useFakeTimers();
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue({ ...noKey, approvalRequired: true });
      // only the browser credential is stored; the keys of the account do not list the helper's YubiKey
      mockApi.registerWebAuthn.mockImplementationOnce(() => {
        mockApi.getStatus.mockResolvedValue(waitingNewCredential);
        mockApi.getOwnKeys.mockResolvedValue([NEW_CREDENTIAL]);
        return Promise.resolve({ key: NEW_CREDENTIAL });
      });
      renderGate();

      await click('Add this YubiKey');
      expect(await heading(WAITS)).toBeInTheDocument();
      const probes = mockHelper.getHelperStatus.mock.calls.length;
      const reads = mockApi.getStatus.mock.calls.length;

      // the re-checks by themselves leave the helper out: the wait stays, nothing of the helper is asked
      await poll();
      await waitFor(() => expect(mockApi.getStatus).toHaveBeenCalledTimes(reads + 1));
      await poll();
      await waitFor(() => expect(mockApi.getStatus).toHaveBeenCalledTimes(reads + 2));
      expect(screen.getByRole('heading', { name: WAITS })).toBeInTheDocument();
      expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(probes);
      expect(mockApi.getOwnKeys).not.toHaveBeenCalled();

      // "Check again" asks the helper: its YubiKey is no key of the account
      await click('Check again');
      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(screen.getByTestId('hardware-key-further-key')).toBeInTheDocument();
      expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
      expect(mockApi.createLoginChallenge).not.toHaveBeenCalled();
    });

    it('"Check again" without the helper on the status Approval forgets the outdated helper: no hint after the approval', async () => {
      jest.useFakeTimers();
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue({ ...noKey, approvalRequired: true });
      mockApi.registerWebAuthn.mockImplementationOnce(() => {
        mockApi.getStatus.mockResolvedValue(waitingNewCredential);
        return Promise.resolve({ key: NEW_CREDENTIAL });
      });
      renderGate();

      await click('Add this YubiKey');
      expect(await heading(WAITS)).toBeInTheDocument();

      // the helper is quit; "Check again" asks for it, finds none, and the status still names the wait
      withoutHelper();
      const probes = mockHelper.getHelperStatus.mock.calls.length;
      await click('Check again');
      await waitFor(() => expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(probes + 1));
      expect(await heading(WAITS)).toBeInTheDocument();

      // the re-check by itself asks for the helper again: the outdated helper is forgotten
      await poll();
      await waitFor(() => expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(probes + 2));
      expect(screen.getByRole('heading', { name: WAITS })).toBeInTheDocument();

      // the admin approved the browser credential: the touch screen names no outdated helper
      mockApi.getStatus.mockResolvedValue(approvedNewCredential);
      await poll();
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      expect(screen.queryByTestId('hardware-key-helper-outdated')).not.toBeInTheDocument();
    });

    // The same "Check again" after the helper was quit, whose status read gets no answer: the probe's answer (no helper)
    // still counts, so the connection problem and the touch screen after the approval name no outdated helper.
    it('"Check again" without the helper whose status read gets no answer forgets the outdated helper: no hint after the approval', async () => {
      jest.useFakeTimers();
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue({ ...noKey, approvalRequired: true });
      mockApi.registerWebAuthn.mockImplementationOnce(() => {
        mockApi.getStatus.mockResolvedValue(waitingNewCredential);
        return Promise.resolve({ key: NEW_CREDENTIAL });
      });
      renderGate();

      await click('Add this YubiKey');
      expect(await heading(WAITS)).toBeInTheDocument();

      // the helper is quit; "Check again" asks for it, finds none, and the status read gets no answer
      withoutHelper();
      const probes = mockHelper.getHelperStatus.mock.calls.length;
      mockApi.getStatus.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await click('Check again');
      expect(await heading('Connection problem')).toBeInTheDocument();
      expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(probes + 1);
      expect(screen.queryByTestId('hardware-key-helper-outdated')).not.toBeInTheDocument();

      // the admin approved the browser credential: the next look by itself asks for the helper again, and the touch
      // screen names no outdated helper
      mockApi.getStatus.mockResolvedValue(approvedNewCredential);
      await poll();
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(probes + 2);
      expect(screen.queryByTestId('hardware-key-helper-outdated')).not.toBeInTheDocument();
    });

    // An outdated helper's step whose WebAuthn path gets no answer of the login options: the connection problem names the
    // outdated helper and waits for "Try again", as the other connection problems of that step; no look by itself runs
    // the helper path (login challenge, signature, verification, attestation, registration challenge) again.
    it('lost login options after the helper turned out outdated show the hint and wait for "Try again"', async () => {
      jest.useFakeTimers();
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue(outdatedHelperStatus(['Piv']));
      mockApi.verifyLogin.mockRejectedValue(apiError(403, 'HardwareKeyPending'));
      mockApi.createWebAuthnLoginOptions.mockRejectedValue(new TypeError('Failed to fetch'));
      renderGate();

      expect(await heading('Connection problem')).toBeInTheDocument();
      expect(screen.getByTestId('hardware-key-helper-outdated')).toBeInTheDocument();
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);
      expect(mockApi.createLoginChallenge).toHaveBeenCalledTimes(1);
      expect(mockApi.createEnrollmentChallenge).toHaveBeenCalledTimes(1);
      expect(mockHelper.getHelperAttestation).toHaveBeenCalledTimes(1);
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1);
      const probes = mockHelper.getHelperStatus.mock.calls.length;
      const reads = mockApi.getStatus.mock.calls.length;

      // no look by itself
      await poll(2);
      expect(screen.getByRole('heading', { name: 'Connection problem' })).toBeInTheDocument();
      expect(screen.getByTestId('hardware-key-helper-outdated')).toBeInTheDocument();
      expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(probes);
      expect(mockApi.getStatus).toHaveBeenCalledTimes(reads);
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);
      expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
      expect(mockApi.createEnrollmentChallenge).toHaveBeenCalledTimes(1);

      // "Try again" runs the step once more, on the person's click; the login options answer now: the wait
      mockApi.createWebAuthnLoginOptions.mockRejectedValue(approvalPending());
      await click('Try again');
      expect(await heading(WAITS)).toBeInTheDocument();
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(2);
    });

    // A re-check by itself of the wait an outdated helper's step reached that gets no answer keeps the wait, which looks
    // again by itself: a connection error of that step would wait for a click.
    it.each([
      ['no answer', () => new TypeError('Failed to fetch')],
      ['a server error', () => apiError(503, 'ServiceUnavailable')],
    ])(
      'a status read of the outdated helper wait with %s keeps the wait; it reaches the touch once approved',
      async (_name, error) => {
        jest.useFakeTimers();
        withOutdatedHelper();
        mockApi.getStatus.mockResolvedValue({ ...noKey, approvalRequired: true });
        mockApi.registerWebAuthn.mockImplementationOnce(() => {
          mockApi.getStatus.mockResolvedValue(waitingNewCredential);
          return Promise.resolve({ key: NEW_CREDENTIAL });
        });
        renderGate();

        await click('Add this YubiKey');
        expect(await heading(WAITS)).toBeInTheDocument();
        const probes = mockHelper.getHelperStatus.mock.calls.length;
        const reads = mockApi.getStatus.mock.calls.length;

        mockApi.getStatus.mockRejectedValueOnce(error());
        await poll();
        await waitFor(() => expect(mockApi.getStatus).toHaveBeenCalledTimes(reads + 1));
        expect(screen.getByRole('heading', { name: WAITS })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Connection problem' })).not.toBeInTheDocument();

        // the admin approved the browser credential: the next look by itself reaches the touch screen
        mockApi.getStatus.mockResolvedValue(approvedNewCredential);
        await poll();
        expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
        expect(mockApi.getStatus).toHaveBeenCalledTimes(reads + 2);
        expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(probes);
        expect(mockWebAuthn.get).not.toHaveBeenCalled();
      },
    );

    it('login options of the outdated helper wait with a server error keep the wait; it reaches the touch once approved', async () => {
      jest.useFakeTimers();
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue(outdatedHelperStatus(['Piv']));
      mockApi.verifyLogin.mockRejectedValue(apiError(403, 'HardwareKeyPending'));
      mockApi.createWebAuthnLoginOptions.mockRejectedValue(approvalPending());
      renderGate();

      expect(await heading(WAITS)).toBeInTheDocument();
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1);
      const probes = mockHelper.getHelperStatus.mock.calls.length;

      mockApi.createWebAuthnLoginOptions.mockRejectedValueOnce(apiError(500));
      await poll();
      await waitFor(() => expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(2));
      expect(screen.getByRole('heading', { name: WAITS })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Connection problem' })).not.toBeInTheDocument();

      // the admin approved the browser credential: the status names its path, and the next look reaches the touch
      mockApi.getStatus.mockResolvedValue(outdatedHelperStatus(['Piv', 'WebAuthn']));
      await poll();
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(probes);
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
    });

    // "Check again" on the wait of an outdated helper's step whose status read gets no answer shows the connection
    // problem. Its text says that the page tries again by itself: it does, without the helper, as the wait does, and
    // after the approval the next look reaches the touch screen.
    it.each([
      ['no answer', () => new TypeError('Failed to fetch')],
      ['a server error', () => apiError(503, 'ServiceUnavailable')],
    ])(
      '"Check again" on the outdated helper wait with %s: the connection problem looks again by itself and reaches the touch once approved',
      async (_name, error) => {
        jest.useFakeTimers();
        withOutdatedHelper();
        mockApi.getStatus.mockResolvedValue({ ...noKey, approvalRequired: true });
        mockApi.registerWebAuthn.mockImplementationOnce(() => {
          mockApi.getStatus.mockResolvedValue(waitingNewCredential);
          return Promise.resolve({ key: NEW_CREDENTIAL });
        });
        renderGate();

        await click('Add this YubiKey');
        expect(await heading(WAITS)).toBeInTheDocument();
        const probes = mockHelper.getHelperStatus.mock.calls.length;
        const reads = mockApi.getStatus.mock.calls.length;

        mockApi.getStatus.mockRejectedValueOnce(error());
        await click('Check again');
        expect(await heading('Connection problem')).toBeInTheDocument();
        expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(probes + 1);
        expect(mockApi.getStatus).toHaveBeenCalledTimes(reads + 1);

        // the page looks again by itself, without the helper: the status still names the wait
        await poll();
        await waitFor(() => expect(mockApi.getStatus).toHaveBeenCalledTimes(reads + 2));
        expect(await heading(WAITS)).toBeInTheDocument();
        expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(probes + 1);

        // the admin approved the browser credential: the next look by itself reaches the touch screen
        mockApi.getStatus.mockResolvedValue(approvedNewCredential);
        await poll();
        expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
        expect(mockApi.getStatus).toHaveBeenCalledTimes(reads + 3);
        expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(probes + 1);
        expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
        expect(mockApi.createEnrollmentChallenge).toHaveBeenCalledTimes(1);
        expect(mockWebAuthn.get).not.toHaveBeenCalled();
      },
    );

    // "Check again" on the outdated helper wait whose answer comes only after a newer attempt (here a new check of the
    // same gate for another proofFor) replaced it marks nothing: the newer attempt's connection problem of the outdated
    // helper's step waits for a click, as every other connection problem of that step, and does not look again by itself.
    it('a "Check again" of the outdated helper wait that a newer attempt replaced does not make its screen look again by itself', async () => {
      jest.useFakeTimers();
      withOutdatedHelper();
      const registration = { ...noKey, approvalRequired: true };
      mockApi.getStatus.mockResolvedValue(registration);
      mockApi.registerWebAuthn.mockImplementationOnce(() => {
        mockApi.getStatus.mockResolvedValue(waitingNewCredential);
        return Promise.resolve({ key: NEW_CREDENTIAL });
      });
      const gate = (proofFor?: string[]) => (
        <Harness initialToken={pendingToken()}>
          <HardwareKeyGate proofFor={proofFor}>
            <Tool />
          </HardwareKeyGate>
        </Harness>
      );
      const { rerender } = render(gate());

      await click('Add this YubiKey');
      expect(await heading(WAITS)).toBeInTheDocument();
      const reads = mockApi.getStatus.mock.calls.length;

      // "Check again" on the wait: its status read is still out
      let answerStale: (error: unknown) => void = () => undefined;
      mockApi.getStatus.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            answerStale = reject;
          }),
      );
      await click('Check again');
      await waitFor(() => expect(mockApi.getStatus).toHaveBeenCalledTimes(reads + 1));

      // a newer attempt: the gate checks again for another proofFor and reaches the browser registration of the
      // outdated helper's step, whose answer gets lost
      mockApi.getStatus.mockResolvedValue(registration);
      rerender(gate(['Compliance']));
      mockApi.registerWebAuthn.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await click('Add this YubiKey');
      expect(await heading('Connection problem')).toBeInTheDocument();
      const probes = mockHelper.getHelperStatus.mock.calls.length;
      const looks = mockApi.getStatus.mock.calls.length;

      // the replaced "Check again" gets its answer only now
      await act(async () => {
        answerStale(new TypeError('Failed to fetch'));
      });

      // the connection problem waits for the click: no look by itself
      await poll(2);
      expect(screen.getByRole('heading', { name: 'Connection problem' })).toBeInTheDocument();
      expect(mockApi.getStatus).toHaveBeenCalledTimes(looks);
      expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(probes);
      expect(mockApi.createWebAuthnRegistrationOptions).toHaveBeenCalledTimes(2);
    });

    // A request of a replaced attempt that fails late moves nothing: the gate's guard turns its failure into the answer of
    // a replaced attempt, so the newer attempt's screen stays instead of a connection problem.
    it('a request of a replaced attempt that gets no answer late leaves the newer attempt’s screen', async () => {
      withoutHelper();
      mockApi.getStatus.mockResolvedValue(noKey);
      let failLate: (error: unknown) => void = () => undefined;
      mockApi.createWebAuthnRegistrationOptions.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            failLate = reject;
          }),
      );
      const gate = (proofFor?: string[]) => (
        <Harness initialToken={pendingToken()}>
          <HardwareKeyGate proofFor={proofFor}>
            <Tool />
          </HardwareKeyGate>
        </Harness>
      );
      const { rerender } = render(gate());

      // the touch of the registration waits for its options
      await click('Add this YubiKey');
      await waitFor(() => expect(mockApi.createWebAuthnRegistrationOptions).toHaveBeenCalledTimes(1));

      // a newer attempt: the gate checks again for another proofFor and shows the registration again
      rerender(gate(['Compliance']));
      expect(await screen.findByRole('button', { name: 'Add this YubiKey' })).toBeInTheDocument();
      const reads = mockApi.getStatus.mock.calls.length;

      await act(async () => {
        failLate(new TypeError('Failed to fetch'));
      });
      expect(screen.getByRole('button', { name: 'Add this YubiKey' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Connection problem' })).not.toBeInTheDocument();
      expect(mockApi.getStatus).toHaveBeenCalledTimes(reads);
      expect(mockWebAuthn.create).not.toHaveBeenCalled();
    });

    // A re-check by itself of that wait whose login options are refused with the state of a key (the keys of the account
    // changed since the status) shows the connection problem, which looks again by itself without the helper, while the
    // connection problem gets no answer either, and reaches the touch once the admin approved the browser credential.
    it('a refusal on a re-check of the outdated helper wait shows the connection problem, which looks again by itself and reaches the touch once approved', async () => {
      jest.useFakeTimers();
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue(outdatedHelperStatus(['Piv']));
      mockApi.verifyLogin.mockRejectedValue(apiError(403, 'HardwareKeyPending'));
      mockApi.createWebAuthnLoginOptions.mockRejectedValue(approvalPending());
      renderGate();

      expect(await heading(WAITS)).toBeInTheDocument();
      const probes = mockHelper.getHelperStatus.mock.calls.length;

      mockApi.createWebAuthnLoginOptions.mockRejectedValueOnce(apiError(403, 'HardwareKeyPending'));
      await poll();
      expect(await heading('Connection problem')).toBeInTheDocument();
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(2);

      // a look of the connection problem without an answer keeps it, and it looks again
      const reads = mockApi.getStatus.mock.calls.length;
      mockApi.getStatus.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await poll();
      await waitFor(() => expect(mockApi.getStatus).toHaveBeenCalledTimes(reads + 1));
      expect(screen.getByRole('heading', { name: 'Connection problem' })).toBeInTheDocument();

      // the next look reads the wait again
      await poll();
      await waitFor(() => expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(3));
      expect(await heading(WAITS)).toBeInTheDocument();

      // the admin approved the browser credential: the status names its path, and the next look reaches the touch
      mockApi.getStatus.mockResolvedValue(outdatedHelperStatus(['Piv', 'WebAuthn']));
      await poll();
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      expect(screen.getByTestId('hardware-key-helper-outdated')).toBeInTheDocument();
      expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(probes);
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);
      expect(mockApi.createLoginChallenge).toHaveBeenCalledTimes(1);
      expect(mockWebAuthn.get).not.toHaveBeenCalled();
    });

    // an answer of the API is no lost answer: the re-check of that wait shows its screen as before
    it.each([
      ['a run-out sign-in', () => apiError(401), 'Please sign in again'],
      [
        'a refusal of WebAuthn',
        () => apiError(503, 'HardwareKeyWebAuthnUnavailable'),
        'This browser cannot use your YubiKey',
      ],
    ])('a status read of the outdated helper wait answered with %s shows its screen', async (_name, error, title) => {
      jest.useFakeTimers();
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue({ ...noKey, approvalRequired: true });
      mockApi.registerWebAuthn.mockImplementationOnce(() => {
        mockApi.getStatus.mockResolvedValue(waitingNewCredential);
        return Promise.resolve({ key: NEW_CREDENTIAL });
      });
      renderGate();

      await click('Add this YubiKey');
      expect(await heading(WAITS)).toBeInTheDocument();

      mockApi.getStatus.mockRejectedValueOnce(error());
      await poll();
      expect(await heading(title)).toBeInTheDocument();
    });

    // An approved PIV key of the account counts, the outdated helper holds the account's own Pending key, and a browser
    // credential of the account waits: the helper's sign-in answers HardwareKeyPending, the helper cannot register the
    // key, and the browser's login options answer that its credentials wait. The re-checks of that wait by themselves
    // sign nothing and ask for no login or registration challenge; they read the status and the login options, as the
    // browser's wait does.
    it('the wait an outdated helper step reached re-checks without signing or asking the helper path again', async () => {
      jest.useFakeTimers();
      withOutdatedHelper();
      mockApi.getStatus.mockResolvedValue(outdatedHelperStatus(['Piv']));
      mockApi.verifyLogin.mockRejectedValue(apiError(403, 'HardwareKeyPending'));
      mockApi.createWebAuthnLoginOptions.mockRejectedValue(approvalPending());
      renderGate();

      expect(await heading(WAITS)).toBeInTheDocument();
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);
      expect(mockApi.createLoginChallenge).toHaveBeenCalledTimes(1);
      expect(mockApi.createEnrollmentChallenge).toHaveBeenCalledTimes(1);
      expect(mockHelper.getHelperAttestation).toHaveBeenCalledTimes(1);
      expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1);
      const probes = mockHelper.getHelperStatus.mock.calls.length;

      const steps: string[] = [];
      const observer = new MutationObserver(() => {
        const section = document.querySelector('section[data-testid^="hardware-key-gate-"]');
        if (section) steps.push(section.getAttribute('data-testid') as string);
      });
      observer.observe(document.body, { subtree: true, childList: true, attributes: true });
      for (let look = 1; look <= 3; look++) {
        await poll();
        await waitFor(() => expect(mockApi.createWebAuthnLoginOptions).toHaveBeenCalledTimes(1 + look));
      }
      observer.disconnect();

      expect(screen.getByRole('heading', { name: WAITS })).toBeInTheDocument();
      expect(steps).not.toContain('hardware-key-gate-working');
      expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(probes);
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);
      expect(mockApi.createLoginChallenge).toHaveBeenCalledTimes(1);
      expect(mockApi.createEnrollmentChallenge).toHaveBeenCalledTimes(1);
      expect(mockHelper.getHelperAttestation).toHaveBeenCalledTimes(1);
      expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);

      // "Check again" runs the helper path once more, on the person's click
      await click('Check again');
      await waitFor(() => expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(2));
      expect(await heading(WAITS)).toBeInTheDocument();
    });

    it('with the API switch off, the sign-in runs as before', async () => {
      mockApi.getStatus.mockResolvedValue(status({ approvalRequired: false }));
      renderGate();

      expect(await tool()).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: WAITS })).not.toBeInTheDocument();
    });
  });
});
