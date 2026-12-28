// The page for a further YubiKey (/hardware-key/add): a replacement after a lost one, or a second key. It works with the
// pending session of the first factor and with a proven one; the helper comes first, WebAuthn is the fallback. Every
// refusal of the API has its own screen. Faked: the local helper, the browser's WebAuthn and the API; the auth context
// is a small real React state, so a new token re-renders the page as the SDK's context does.

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createContext, useState } from 'react';

interface FakeAuth {
  token?: string;
  setToken: (token?: string) => void;
  isLoggedIn: boolean;
}

const mockAuthContext = createContext<FakeAuth | undefined>(undefined);
const mockLogout = jest.fn(() => Promise.resolve());
const mockNavigate = jest.fn();
const mockSetToken = jest.fn();
const mockLayoutOptions = jest.fn();
let mockIsInitialized = true;

jest.mock('@dfx.swiss/react', () => ({
  useAuthContext: () => {
    const auth = jest.requireActual('react').useContext(mockAuthContext) as FakeAuth;
    return {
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
  StyledLoadingSpinner: ({ size }: { size: string }) => <div data-testid={`spinner-${size}`} />,
  StyledButton: ({ label, onClick, color }: { label: string; onClick: () => void; color?: string }) => (
    <button type="button" onClick={onClick} data-color={color ?? 'primary'}>
      {label}
    </button>
  ),
}));

jest.mock('src/contexts/wallet.context', () => ({ useWalletContext: () => ({ isInitialized: mockIsInitialized }) }));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: (o: unknown) => mockLayoutOptions(o) }));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));
jest.mock('src/components/hardware-key/hardware-key-illustration', () => ({
  HardwareKeyIllustration: ({ plugged }: { plugged?: boolean }) => (
    <div data-testid="illustration" data-plugged={String(plugged === true)} />
  ),
}));

const mockApi = {
  getStatus: jest.fn(),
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
  // a new object in every render, as the real hook may give: the page must not start over for it
  useHardwareKeyAuth: () => ({ ...mockApi }),
}));

const mockHelper = { getHelperStatus: jest.fn(), signWithHelper: jest.fn(), getHelperAttestation: jest.fn() };
jest.mock('src/util/hardware-key-helper', () => ({
  ...jest.requireActual('src/util/hardware-key-helper'),
  getHelperStatus: (timeout?: number) => mockHelper.getHelperStatus(timeout),
  signWithHelper: (message: string, namespace: string) => mockHelper.signWithHelper(message, namespace),
  getHelperAttestation: () => mockHelper.getHelperAttestation(),
}));

const mockWebAuthn = { supported: true, create: jest.fn() };
jest.mock('src/util/hardware-key-webauthn', () => ({
  ...jest.requireActual('src/util/hardware-key-webauthn'),
  isWebAuthnSupported: () => mockWebAuthn.supported,
  createHardwareKeyCredential: (options: unknown) => mockWebAuthn.create(options),
}));

import { addErrorState } from 'src/hooks/hardware-key-add.hook';
import { HARDWARE_KEY_POLL_MS } from 'src/hooks/hardware-key-gate.hook';
import HardwareKeyAddScreen from 'src/screens/hardware-key-add.screen';
import { HardwareKeyHelperError, HELPER_PROBE_TIMEOUT_MS } from 'src/util/hardware-key-helper';
import { HardwareKeyWebAuthnError } from 'src/util/hardware-key-webauthn';

function jwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.signature`;
}

const inSeconds = (seconds: number) => Math.floor(Date.now() / 1000) + seconds;
// the first factor of a staff account (the API's switch on): no proof yet
const pendingToken = () => jwt({ role: 'Account', hardwareKeyUser: 7, exp: inSeconds(600) });
const provenToken = () => jwt({ role: 'Compliance', hardwareKey: 1, exp: inSeconds(12 * 3600) });
const NEW_PROVEN = provenToken();

const apiError = (statusCode: number, code?: string, message?: string) =>
  Object.assign(new Error('api'), { statusCode, code, message });
const helperError = (kind: 'unreachable' | 'refused' | 'denied' | 'invalid') => new HardwareKeyHelperError(kind, kind);

// replaces the token of the mounted page, as the SDK's context does when the session changes
let replaceToken: (token?: string) => void = () => undefined;

function Harness({ initialToken, isLoggedIn }: { initialToken?: string; isLoggedIn: boolean }) {
  const [token, setToken] = useState(initialToken);
  replaceToken = setToken;
  return (
    <mockAuthContext.Provider value={{ token, setToken, isLoggedIn }}>
      <HardwareKeyAddScreen />
    </mockAuthContext.Provider>
  );
}

function renderPage(initialToken: string | undefined = pendingToken(), isLoggedIn = true) {
  return render(<Harness initialToken={initialToken} isLoggedIn={isLoggedIn} />);
}

const heading = (name: string) => screen.findByRole('heading', { name });
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const buttons = () => screen.queryAllByRole('button').map((b) => b.textContent);

function withoutHelper(): void {
  mockHelper.getHelperStatus.mockRejectedValue(helperError('unreachable'));
}

const LOGIN_NAMESPACE = 'login@api.dfx.swiss';
const ENROLLMENT_NAMESPACE = 'enrollment@api.dfx.swiss';
// a helper of the current contract: its status lists the namespaces it signs in and its contract version
const CURRENT_HELPER = {
  version: '1.0.0',
  keyPresent: true,
  fingerprint: 'SHA256:new',
  namespaces: [LOGIN_NAMESPACE, ENROLLMENT_NAMESPACE],
  contractVersion: 1,
};
// a helper from before that contract: it lists neither and refuses every namespace but the login one (400
// namespace_refused)
const OUTDATED_HELPER = { version: '1.0.0', keyPresent: true, fingerprint: 'SHA256:new' };
const namespaceRefused = () => new HardwareKeyHelperError('denied', 'status 400', 'namespace_refused');

// The status as the API answers it to an account that adds a further key: it has a key that counts already (nextStep
// Login on the path Piv), the API's approval switch is off unless a case says otherwise
const accountStatus = (fields: Record<string, unknown> = {}) => ({
  required: true,
  keyState: 'Active',
  fingerprint: 'SHA256:old',
  proven: false,
  approvalRequired: false,
  paths: ['Piv'],
  nextStep: 'Login',
  ...fields,
});
// The stored key of a WebAuthn registration, as the API's HardwareKeyDto answers it: no admin approved a new key (the
// API leaves approvedAt and approvedBy out while they are null)
const NEW_CREDENTIAL = {
  id: 4,
  status: 'Active',
  path: 'WebAuthn',
  fingerprint: 'SHA256:new-credential',
  publicKey: 'webauthn-es256 MFkw',
  created: '2026-12-12T11:00:00.000Z',
  approved: false,
};

// a promise the test settles by hand, to see the screen while the answer is outstanding
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  jest.useRealTimers();
  jest.clearAllMocks();
  mockIsInitialized = true;
  mockWebAuthn.supported = true;
  mockApi.createEnrollmentChallenge.mockResolvedValue({
    challenge: 'e1',
    message: 'enroll me',
    namespace: 'enrollment@api.dfx.swiss',
    expiry: '2026-12-12T12:00:00.000Z',
  });
  mockApi.enroll.mockResolvedValue({
    id: 3,
    fingerprint: 'SHA256:new',
    publicKey: 'ssh-ed25519 AAAA',
    status: 'Active',
    path: 'Piv',
    created: '2026-12-12T11:00:00.000Z',
    approved: false,
  });
  // the API's approval switch off: the status after a helper registration names no approval
  mockApi.getStatus.mockResolvedValue(accountStatus());
  mockApi.createWebAuthnRegistrationOptions.mockResolvedValue({ challenge: 'wr1', rp: { id: 'app.dfx.swiss' } });
  mockApi.registerWebAuthn.mockResolvedValue({
    key: NEW_CREDENTIAL,
    accessToken: NEW_PROVEN,
  });
  mockHelper.getHelperStatus.mockResolvedValue(CURRENT_HELPER);
  mockHelper.signWithHelper.mockResolvedValue('-----BEGIN SSH SIGNATURE-----');
  mockHelper.getHelperAttestation.mockResolvedValue({
    publicKey: 'ssh-ed25519 AAAA',
    attestation: 'ATTESTATION PEM',
    attestationIntermediate: 'F9 PEM',
  });
  mockWebAuthn.create.mockResolvedValue({ credentialId: 'cred', clientDataJSON: 'cd', attestationObject: 'ao' });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('HardwareKeyAddScreen', () => {
  it('names the page in the header', async () => {
    renderPage();
    expect(await heading('Add a further YubiKey')).toBeInTheDocument();
    expect(mockLayoutOptions).toHaveBeenCalledWith({ title: 'Add a further YubiKey' });
  });

  describe('the session', () => {
    it('waits for the wallet before it decides anything', () => {
      mockIsInitialized = false;
      renderPage();
      expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(mockHelper.getHelperStatus).not.toHaveBeenCalled();
    });

    it.each([
      ['no session', '', false],
      ['a token without a sign-in', pendingToken(), false],
      ['a sign-in without a token', '', true],
    ])('sends %s to the login and back here', (_, token, isLoggedIn) => {
      renderPage(token, isLoggedIn);
      expect(mockNavigate).toHaveBeenCalledWith('/login', { setRedirect: true });
      expect(mockHelper.getHelperStatus).not.toHaveBeenCalled();
    });

    it.each([
      ['a customer token', jwt({ role: 'User', exp: inSeconds(600) })],
      ['an unreadable token', 'not-a-jwt'],
    ])('tells %s that the page is for staff accounts, without a request', async (_, token) => {
      renderPage(token);
      expect(await heading('This page is for staff accounts')).toBeInTheDocument();
      expect(screen.getByText('Only a staff account adds a YubiKey. Your account holds no staff role.')).toBeVisible();
      expect(buttons()).toEqual([]);
      expect(mockHelper.getHelperStatus).not.toHaveBeenCalled();
      expect(mockApi.createEnrollmentChallenge).not.toHaveBeenCalled();
    });

    it('asks a staff session whose sign-in ran out to sign in again, and logs it out', async () => {
      renderPage(jwt({ role: 'Account', hardwareKeyUser: 7, exp: inSeconds(-60) }));
      expect(await heading('Please sign in again')).toBeInTheDocument();
      expect(mockHelper.getHelperStatus).not.toHaveBeenCalled();

      await click('Sign in again');
      expect(mockNavigate).toHaveBeenCalledWith('/login', { setRedirect: true });
      await waitFor(() => expect(mockLogout).toHaveBeenCalledTimes(1));
    });

    it('works for a staff token without expiry', async () => {
      renderPage(jwt({ role: 'Support' }));
      expect(await heading('Add a further YubiKey')).toBeInTheDocument();
    });
  });

  describe('with the DFX YubiKey app (helper first)', () => {
    it('adds the YubiKey of the helper on the click, for the pending session of the first factor', async () => {
      renderPage();

      expect(await heading('Add a further YubiKey')).toBeInTheDocument();
      expect(mockHelper.getHelperStatus).toHaveBeenCalledWith(HELPER_PROBE_TIMEOUT_MS);
      expect(
        screen.getByText(
          'Add another YubiKey to your account, for example a replacement for a lost one. Plug in the new YubiKey and press the button. The DFX YubiKey app adds it, without a touch.',
        ),
      ).toBeVisible();
      expect(screen.getByTestId('illustration')).toHaveAttribute('data-plugged', 'true');
      // the page load adds nothing; only the click does
      expect(mockApi.enroll).not.toHaveBeenCalled();
      expect(buttons()).toEqual(['Add this YubiKey', 'To the staff sign-in']);

      await click('Add this YubiKey');

      expect(await heading('Your YubiKey is added')).toBeInTheDocument();
      expect(mockHelper.signWithHelper).toHaveBeenCalledWith('enroll me', 'enrollment@api.dfx.swiss');
      expect(mockApi.enroll).toHaveBeenCalledWith({
        challenge: 'e1',
        signature: '-----BEGIN SSH SIGNATURE-----',
        publicKey: 'ssh-ed25519 AAAA',
        attestation: 'ATTESTATION PEM',
        attestationIntermediate: 'F9 PEM',
      });
      expect(
        screen.getByText(
          'The new YubiKey is a key of your account now and counts at once. Sign in with it on the staff sign-in.',
        ),
      ).toBeVisible();
      expect(
        screen.getByText(
          'If you lost your old YubiKey, ask a DFX administrator to revoke it. Adding a new one does not revoke the old one.',
        ),
      ).toBeVisible();
      // the helper registration brings no token: the staff sign-in proves the session with the new key
      expect(mockSetToken).not.toHaveBeenCalled();
      expect(mockApi.createWebAuthnRegistrationOptions).not.toHaveBeenCalled();

      await click('Continue');
      expect(mockNavigate).toHaveBeenCalledWith('/hardware-key');
    });

    it('adds the YubiKey for a proven session as well', async () => {
      // the API's status of a proven session: nothing left to do
      mockApi.getStatus.mockResolvedValue(accountStatus({ proven: true, nextStep: 'Done' }));
      renderPage(provenToken());
      await click('Add this YubiKey');
      expect(await heading('Your YubiKey is added')).toBeInTheDocument();
      expect(mockApi.enroll).toHaveBeenCalledTimes(1);
    });

    it('shows the registration while it runs', async () => {
      const enroll = deferred<unknown>();
      mockApi.enroll.mockReturnValue(enroll.promise);
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('Adding your YubiKey')).toBeInTheDocument();
      expect(screen.getByTestId('hardware-key-add-working')).toHaveAttribute('aria-busy', 'true');
      expect(screen.getByTestId('spinner-md')).toBeInTheDocument();
      expect(buttons()).toEqual([]);

      await act(async () => enroll.resolve({ id: 3 }));
      expect(await heading('Your YubiKey is added')).toBeInTheDocument();
    });

    it('leads to the staff sign-in without adding a key', async () => {
      renderPage();
      await click('To the staff sign-in');
      expect(mockNavigate).toHaveBeenCalledWith('/hardware-key');
      expect(mockApi.enroll).not.toHaveBeenCalled();
    });

    it.each([
      [
        'answers without a YubiKey',
        () => mockHelper.getHelperStatus.mockResolvedValue({ version: '1', keyPresent: false }),
      ],
      ['answers its status with an error', () => mockHelper.getHelperStatus.mockRejectedValue(helperError('refused'))],
    ])('asks to plug in the new YubiKey when the helper %s and continues by itself', async (_, noKey) => {
      jest.useFakeTimers();
      noKey();
      renderPage();

      expect(await heading('Plug in the new YubiKey')).toBeInTheDocument();
      expect(buttons()).toEqual(['To the staff sign-in']);

      mockHelper.getHelperStatus.mockResolvedValue({ version: '1', keyPresent: true });
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS['key-missing'] as number);
      });
      expect(await heading('Add a further YubiKey')).toBeInTheDocument();
      expect(mockApi.enroll).not.toHaveBeenCalled();
    });

    it('stops looking for the YubiKey once the page is gone', async () => {
      jest.useFakeTimers();
      mockHelper.getHelperStatus.mockResolvedValue({ version: '1', keyPresent: false });
      const { unmount } = renderPage();
      expect(await heading('Plug in the new YubiKey')).toBeInTheDocument();
      const probes = mockHelper.getHelperStatus.mock.calls.length;

      unmount();
      await act(async () => {
        jest.advanceTimersByTime(3 * (HARDWARE_KEY_POLL_MS['key-missing'] as number));
      });
      expect(mockHelper.getHelperStatus.mock.calls.length).toBe(probes);
    });

    it('ignores the late answer of a helper check that a newer one replaced', async () => {
      jest.useFakeTimers();
      mockWebAuthn.supported = false;
      withoutHelper();
      renderPage();
      expect(await heading('This browser cannot use your YubiKey')).toBeInTheDocument();

      // the re-check by itself is still out when the person presses "Check again"
      const late = deferred<unknown>();
      mockHelper.getHelperStatus.mockReturnValueOnce(late.promise);
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS.unsupported as number);
      });
      await click('Check again');
      expect(await heading('This browser cannot use your YubiKey')).toBeInTheDocument();

      // the replaced check answers late with a helper: it moves nothing
      await act(async () => late.resolve({ version: '1', keyPresent: true }));
      expect(screen.getByRole('heading', { name: 'This browser cannot use your YubiKey' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add this YubiKey' })).not.toBeInTheDocument();
    });

    it('names a YubiKey that is registered already and leads to the sign-in or tries again', async () => {
      mockApi.enroll.mockRejectedValueOnce(apiError(409, 'HardwareKeyAlreadyRegistered'));
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('This YubiKey is already registered')).toBeInTheDocument();
      expect(
        screen.getByText(
          'This YubiKey is already a key of your account or of another account, or a DFX administrator revoked or rejected it. If it is your registered YubiKey, sign in with it on the staff sign-in. Otherwise plug in another YubiKey.',
        ),
      ).toBeVisible();
      expect(buttons()).toEqual(['To the staff sign-in', 'Try again']);

      await click('Try again');
      expect(await heading('Add a further YubiKey')).toBeInTheDocument();
      expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(2);
    });

    it('names a helper that refuses to sign', async () => {
      mockHelper.signWithHelper.mockRejectedValueOnce(helperError('denied'));
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('The DFX YubiKey app refused the request')).toBeInTheDocument();
      expect(mockApi.enroll).not.toHaveBeenCalled();
      await click('Try again');
      expect(await heading('Add a further YubiKey')).toBeInTheDocument();
    });

    it.each([
      [
        'a helper that stops answering',
        () => mockHelper.getHelperAttestation.mockRejectedValueOnce(helperError('unreachable')),
      ],
      [
        'an unreadable answer of the helper',
        () => mockHelper.getHelperAttestation.mockRejectedValueOnce(helperError('invalid')),
      ],
      ['an error without a code', () => mockApi.enroll.mockRejectedValueOnce(new TypeError('Failed to fetch'))],
      ['a server error', () => mockApi.enroll.mockRejectedValueOnce(apiError(503, 'ServiceUnavailable'))],
      [
        'a challenge that ran out',
        () => mockApi.enroll.mockRejectedValueOnce(apiError(401, 'HardwareKeyChallengeInvalid')),
      ],
    ])('shows %s as a connection problem and starts over on request', async (_, fail) => {
      fail();
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('Connection problem')).toBeInTheDocument();
      expect(
        screen.getByText('The answer of DFX did not arrive. Please check your internet connection and try again.'),
      ).toBeVisible();
      await click('Try again');
      expect(await heading('Add a further YubiKey')).toBeInTheDocument();
    });

    it('shows a helper that answers its first status unreadably as a connection problem', async () => {
      mockHelper.getHelperStatus.mockRejectedValueOnce(helperError('invalid'));
      renderPage();
      expect(await heading('Connection problem')).toBeInTheDocument();
    });

    it('shows a refusal of the API plainly, with its reason, instead of failing silently', async () => {
      mockApi.enroll.mockRejectedValueOnce(
        apiError(400, 'HardwareKeyMismatch', 'public key, signing key and attested key differ'),
      );
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('The YubiKey could not be added')).toBeInTheDocument();
      expect(
        screen.getByText('DFX did not add this YubiKey. Try again. If it happens again, please contact DFX IT.'),
      ).toBeVisible();
      expect(screen.getByText('public key, signing key and attested key differ')).toBeVisible();
    });

    it.each([
      ['HardwareKeyAttestationInvalid', 400, 'This is not a genuine YubiKey'],
      ['HardwareKeyUserInactive', 403, 'The staff area is not available for your account'],
      ['HardwareKeyNotRequired', 403, 'This page is for staff accounts'],
    ])('explains %s of the registration', async (code, statusCode, title) => {
      mockApi.enroll.mockRejectedValueOnce(apiError(statusCode, code));
      renderPage();

      await click('Add this YubiKey');
      expect(await heading(title)).toBeInTheDocument();
    });

    it.each([
      ['an expired session (401 without a code)', () => apiError(401)],
      ['a session of another role', () => apiError(403, 'HardwareKeySessionMismatch')],
    ])('asks to sign in again after %s', async (_, error) => {
      mockApi.createEnrollmentChallenge.mockRejectedValueOnce(error());
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('Please sign in again')).toBeInTheDocument();
    });

    it('ignores the answer of a registration that ends after the page went away', async () => {
      const enroll = deferred<unknown>();
      mockApi.enroll.mockReturnValue(enroll.promise);
      const { unmount } = renderPage();
      await click('Add this YubiKey');
      await waitFor(() => expect(mockApi.enroll).toHaveBeenCalled());

      unmount();
      await act(async () => enroll.reject(apiError(500)));
      expect(mockNavigate).not.toHaveBeenCalled();
    });
  });

  describe('without the helper (WebAuthn fallback)', () => {
    beforeEach(() => withoutHelper());

    it('adds the touched YubiKey and signs the session in with it', async () => {
      renderPage();

      expect(await heading('Add a further YubiKey')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Add another YubiKey to your account, for example a replacement for a lost one. Plug in the new YubiKey, press the button and touch the YubiKey when it blinks.',
        ),
      ).toBeVisible();
      await click('Add this YubiKey');

      expect(await heading('Your YubiKey is added')).toBeInTheDocument();
      expect(mockWebAuthn.create).toHaveBeenCalledWith({ challenge: 'wr1', rp: { id: 'app.dfx.swiss' } });
      expect(mockApi.registerWebAuthn).toHaveBeenCalledWith({
        challenge: 'wr1',
        credentialId: 'cred',
        clientDataJSON: 'cd',
        attestationObject: 'ao',
      });
      // the registration signs in: the proven token replaces the pending one, and the page stays on its result
      expect(mockSetToken).toHaveBeenCalledWith(NEW_PROVEN);
      expect(
        screen.getByText('The new YubiKey is a key of your account now and counts at once. You are signed in with it.'),
      ).toBeVisible();
      expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
      expect(mockApi.enroll).not.toHaveBeenCalled();
      expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(1);

      await click('Continue');
      expect(mockNavigate).toHaveBeenCalledWith('/hardware-key');
    });

    it('shows the touch prompt while the browser waits for the YubiKey', async () => {
      mockWebAuthn.create.mockReturnValue(new Promise(() => undefined));
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('Touch your YubiKey')).toBeInTheDocument();
      expect(screen.getByTestId('hardware-key-add-touch')).toHaveAttribute('aria-busy', 'true');
    });

    it('shows the check of the answer after the touch', async () => {
      mockApi.registerWebAuthn.mockReturnValue(new Promise(() => undefined));
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('Adding your YubiKey')).toBeInTheDocument();
    });

    it('explains a cancelled prompt and touches again on "Try again", which adds the YubiKey', async () => {
      mockWebAuthn.create.mockRejectedValueOnce(new HardwareKeyWebAuthnError('cancelled', 'NotAllowedError'));
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('The confirmation was cancelled')).toBeInTheDocument();
      expect(buttons()).toEqual(['Try again', 'To the staff sign-in']);
      expect(mockApi.registerWebAuthn).not.toHaveBeenCalled();

      await click('Try again');
      expect(await heading('Your YubiKey is added')).toBeInTheDocument();
      expect(mockWebAuthn.create).toHaveBeenCalledTimes(2);
      // "Try again" is the touch itself, no new helper check
      expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(1);
    });

    it('names a YubiKey the browser holds a credential of already', async () => {
      mockWebAuthn.create.mockRejectedValueOnce(new HardwareKeyWebAuthnError('registered', 'InvalidStateError'));
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('This YubiKey is already registered')).toBeInTheDocument();
      await click('To the staff sign-in');
      expect(mockNavigate).toHaveBeenCalledWith('/hardware-key');
    });

    it('names a touch the browser could not complete as a key that was not added', async () => {
      mockWebAuthn.create.mockRejectedValueOnce(new HardwareKeyWebAuthnError('failed', 'UnknownError'));
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('The YubiKey could not be added')).toBeInTheDocument();
      expect(mockApi.registerWebAuthn).not.toHaveBeenCalled();
    });

    it.each([
      [
        'the API has no WebAuthn',
        () =>
          mockApi.createWebAuthnRegistrationOptions.mockRejectedValueOnce(
            apiError(503, 'HardwareKeyWebAuthnUnavailable'),
          ),
      ],
      [
        'the browser refuses WebAuthn',
        () =>
          mockWebAuthn.create.mockRejectedValueOnce(new HardwareKeyWebAuthnError('unsupported', 'NotSupportedError')),
      ],
    ])('keeps the unsupported screen when %s, until the helper answers', async (_, refuse) => {
      jest.useFakeTimers();
      refuse();
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('This browser cannot use your YubiKey')).toBeInTheDocument();

      // neither the re-check by itself nor "Check again" offers the touch again
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS.unsupported as number);
      });
      expect(screen.getByRole('heading', { name: 'This browser cannot use your YubiKey' })).toBeInTheDocument();
      await click('Check again');
      expect(await heading('This browser cannot use your YubiKey')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add this YubiKey' })).not.toBeInTheDocument();

      // the helper is started: it takes over
      mockHelper.getHelperStatus.mockResolvedValue(CURRENT_HELPER);
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS.unsupported as number);
      });
      expect(await heading('Add a further YubiKey')).toBeInTheDocument();
      await click('Add this YubiKey');
      expect(await heading('Your YubiKey is added')).toBeInTheDocument();
      expect(mockApi.enroll).toHaveBeenCalledTimes(1);
    });

    it('explains a browser without WebAuthn at once', async () => {
      mockWebAuthn.supported = false;
      renderPage();

      expect(await heading('This browser cannot use your YubiKey')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Neither the DFX YubiKey app nor this browser can add your YubiKey. Start the DFX YubiKey app, or use a current version of Chrome, Edge, Firefox or Safari. This page checks again by itself.',
        ),
      ).toBeVisible();
      expect(buttons()).toEqual(['Check again']);
    });

    it.each([
      ['HardwareKeyClientDataInvalid', 'origin mismatch'],
      ['HardwareKeyRevoked', undefined],
    ])('shows the refusal %s of the registration plainly', async (code, message) => {
      mockApi.registerWebAuthn.mockRejectedValueOnce(
        apiError(code === 'HardwareKeyRevoked' ? 403 : 401, code, message),
      );
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('The YubiKey could not be added')).toBeInTheDocument();
      expect(mockSetToken).not.toHaveBeenCalled();
    });

    it('announces every new state: the heading takes the focus', async () => {
      renderPage();
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Add a further YubiKey' })).toHaveFocus());
    });
  });

  // A helper that answers but cannot sign the registration challenge (its status does not list the challenge's
  // namespace, or it refuses it with 400 namespace_refused): the click does not end on the refusal screen; the page
  // offers the touch in the browser, with the hint to set the helper up again. It never signs in another namespace and
  // never tries twice; every other refusal keeps its screen.
  describe('with an outdated DFX YubiKey app', () => {
    const HINT =
      'Your DFX YubiKey app is outdated and cannot register your YubiKey, so this step uses your browser. Set up the DFX YubiKey app again on this computer with setup-yubikey-ssh.sh --person.';
    const hint = () => screen.queryByTestId('hardware-key-helper-outdated');
    const START_BROWSER =
      'Add another YubiKey to your account, for example a replacement for a lost one. Plug in the new YubiKey, press the button and touch the YubiKey when it blinks.';

    it('does not ask a helper that lists no namespaces and adds the YubiKey with one touch', async () => {
      mockHelper.getHelperStatus.mockResolvedValue(OUTDATED_HELPER);
      renderPage();

      expect(await heading('Add a further YubiKey')).toBeInTheDocument();
      expect(hint()).not.toBeInTheDocument();
      await click('Add this YubiKey');

      expect(await screen.findByText(START_BROWSER)).toBeVisible();
      expect(hint()).toHaveTextContent(HINT);
      expect(
        screen.queryByRole('heading', { name: 'The DFX YubiKey app refused the request' }),
      ).not.toBeInTheDocument();
      // the API's registration challenge came, but the helper was not asked: its status does not list the namespace
      expect(mockApi.createEnrollmentChallenge).toHaveBeenCalledTimes(1);
      expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
      expect(mockApi.enroll).not.toHaveBeenCalled();
      expect(mockWebAuthn.create).not.toHaveBeenCalled();

      await click('Add this YubiKey');
      expect(await heading('Your YubiKey is added')).toBeInTheDocument();
      expect(mockApi.registerWebAuthn).toHaveBeenCalledWith(expect.objectContaining({ challenge: 'wr1' }));
      expect(mockSetToken).toHaveBeenCalledWith(NEW_PROVEN);
      expect(hint()).not.toBeInTheDocument();
    });

    it('takes the browser when the helper refuses the namespace it listed, signing once in that namespace only', async () => {
      mockHelper.signWithHelper.mockRejectedValue(namespaceRefused());
      renderPage();

      await click('Add this YubiKey');
      expect(await screen.findByText(START_BROWSER)).toBeVisible();
      expect(hint()).toBeInTheDocument();
      expect(mockHelper.signWithHelper.mock.calls).toEqual([['enroll me', ENROLLMENT_NAMESPACE]]);
      expect(mockApi.enroll).not.toHaveBeenCalled();
    });

    it('takes the browser when the helper lists other namespaces only', async () => {
      mockHelper.getHelperStatus.mockResolvedValue({ ...CURRENT_HELPER, namespaces: [LOGIN_NAMESPACE] });
      renderPage();

      await click('Add this YubiKey');
      expect(await screen.findByText(START_BROWSER)).toBeVisible();
      expect(mockHelper.signWithHelper).not.toHaveBeenCalled();
    });

    it('keeps the refusal screen for any other refusal of the helper', async () => {
      mockHelper.signWithHelper.mockRejectedValue(new HardwareKeyHelperError('denied', 'status 403', 'origin_refused'));
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('The DFX YubiKey app refused the request')).toBeInTheDocument();
      expect(hint()).not.toBeInTheDocument();
      expect(mockWebAuthn.create).not.toHaveBeenCalled();
    });

    it('hides the hint while the touch runs and keeps it on a cancelled touch and on an error of the touch', async () => {
      mockHelper.getHelperStatus.mockResolvedValue(OUTDATED_HELPER);
      const touch = deferred<unknown>();
      mockWebAuthn.create.mockReturnValueOnce(touch.promise);
      renderPage();

      await click('Add this YubiKey');
      await screen.findByText(START_BROWSER);
      await click('Add this YubiKey');
      expect(await heading('Touch your YubiKey')).toBeInTheDocument();
      expect(hint()).not.toBeInTheDocument();

      await act(async () => touch.reject(new HardwareKeyWebAuthnError('cancelled', 'cancelled')));
      expect(await heading('The confirmation was cancelled')).toBeInTheDocument();
      expect(hint()).toBeInTheDocument();

      mockApi.registerWebAuthn.mockRejectedValueOnce(apiError(503));
      await click('Try again');
      expect(await heading('Connection problem')).toBeInTheDocument();
      expect(hint()).toBeInTheDocument();
    });

    it('shows no hint under "Please sign in again"', async () => {
      mockHelper.getHelperStatus.mockResolvedValue(OUTDATED_HELPER);
      mockApi.registerWebAuthn.mockRejectedValueOnce(apiError(401));
      renderPage();

      await click('Add this YubiKey');
      await screen.findByText(START_BROWSER);
      await click('Add this YubiKey');
      expect(await heading('Please sign in again')).toBeInTheDocument();
      expect(hint()).not.toBeInTheDocument();
    });

    it('in a browser without WebAuthn: names both ways out, no hint, and does not check again by itself', async () => {
      jest.useFakeTimers();
      mockHelper.getHelperStatus.mockResolvedValue(OUTDATED_HELPER);
      mockWebAuthn.supported = false;
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('This browser cannot use your YubiKey')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Neither this browser nor the DFX YubiKey app on this computer can register your YubiKey. Set up the DFX YubiKey app again on this computer with setup-yubikey-ssh.sh --person, or use a current version of Chrome, Edge, Firefox or Safari. Then press "Check again".',
        ),
      ).toBeVisible();
      expect(hint()).not.toBeInTheDocument();
      const probes = mockHelper.getHelperStatus.mock.calls.length;
      await act(async () => {
        jest.advanceTimersByTime(3 * (HARDWARE_KEY_POLL_MS.unsupported as number));
      });
      expect(mockHelper.getHelperStatus.mock.calls.length).toBe(probes);
      expect(mockApi.createEnrollmentChallenge).toHaveBeenCalledTimes(1);

      // "Check again" asks the helper again: set up again, it adds the YubiKey itself
      mockHelper.getHelperStatus.mockResolvedValue(CURRENT_HELPER);
      await click('Check again');
      expect(await heading('Add a further YubiKey')).toBeInTheDocument();
      await click('Add this YubiKey');
      expect(await heading('Your YubiKey is added')).toBeInTheDocument();
      expect(mockApi.enroll).toHaveBeenCalledTimes(1);
      expect(mockHelper.signWithHelper).toHaveBeenCalledWith('enroll me', ENROLLMENT_NAMESPACE);
    });
  });

  // The API's approval switch: the app has none of its own and follows the status (approvalRequired) and the WebAuthn
  // registration answered with the stored key and without a token.
  describe('approval of the new YubiKey by an admin', () => {
    const WAITS =
      'The new YubiKey is a key of your account now. It waits for approval by an admin and counts only after a DFX administrator approved it.';

    it('with the helper: says that the new YubiKey waits for the approval while the API requires it', async () => {
      // the account's older key counts (approved by an admin), so the status stays Login while the new key waits
      mockApi.getStatus.mockResolvedValue(accountStatus({ approvalRequired: true }));
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('Your YubiKey is added')).toBeInTheDocument();
      expect(screen.getByText(WAITS)).toBeVisible();
      expect(
        screen.queryByText(
          'The new YubiKey is a key of your account now and counts at once. Sign in with it on the staff sign-in.',
        ),
      ).not.toBeInTheDocument();
      expect(mockApi.getStatus).toHaveBeenCalledTimes(1);

      await click('Continue');
      expect(mockNavigate).toHaveBeenCalledWith('/hardware-key');
    });

    it('with the helper: a status without an answer says neither that the key counts at once nor that it waits', async () => {
      mockApi.getStatus.mockRejectedValue(apiError(500));
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('Your YubiKey is added')).toBeInTheDocument();
      expect(
        screen.getByText('The new YubiKey is a key of your account now. Sign in with it on the staff sign-in.'),
      ).toBeVisible();
      expect(
        screen.queryByText(
          'The new YubiKey is a key of your account now and counts at once. Sign in with it on the staff sign-in.',
        ),
      ).not.toBeInTheDocument();
      expect(screen.queryByText(WAITS)).not.toBeInTheDocument();

      await click('Continue');
      expect(mockNavigate).toHaveBeenCalledWith('/hardware-key');
    });

    it('ignores the status answer of a registration that a newer attempt replaced', async () => {
      const answer = deferred<unknown>();
      mockApi.getStatus.mockReturnValueOnce(answer.promise);
      const token = pendingToken();
      const { rerender } = renderPage(token);
      await click('Add this YubiKey');
      await waitFor(() => expect(mockApi.getStatus).toHaveBeenCalledTimes(1));
      expect(await heading('Adding your YubiKey')).toBeInTheDocument();

      // the wallet starts over while the status read is out (new app params: wallet.context sets isInitialized to
      // false and back to true), so the page asks the helper again: a newer attempt
      mockIsInitialized = false;
      rerender(<Harness initialToken={token} isLoggedIn />);
      mockIsInitialized = true;
      rerender(<Harness initialToken={token} isLoggedIn />);
      expect(await heading('Add a further YubiKey')).toBeInTheDocument();
      expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(2);

      // the replaced status read answers late: it moves nothing
      await act(async () => answer.resolve(accountStatus()));
      expect(screen.getByRole('heading', { name: 'Add a further YubiKey' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Your YubiKey is added' })).not.toBeInTheDocument();
      expect(buttons()).toEqual(['Add this YubiKey', 'To the staff sign-in']);
      expect(mockApi.enroll).toHaveBeenCalledTimes(1);
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it.each([
      [
        'the sign-in runs out',
        () => jwt({ role: 'Account', hardwareKeyUser: 7, exp: inSeconds(-60) }),
        'Please sign in again',
      ],
      ['the staff role goes', () => jwt({ role: 'User', exp: inSeconds(600) }), 'This page is for staff accounts'],
    ])('ignores the status answer of a registration when %s while it is out', async (_, nextToken, expectedHeading) => {
      const answer = deferred<unknown>();
      mockApi.getStatus.mockReturnValueOnce(answer.promise);
      renderPage();
      await click('Add this YubiKey');
      await waitFor(() => expect(mockApi.getStatus).toHaveBeenCalledTimes(1));
      expect(await heading('Adding your YubiKey')).toBeInTheDocument();

      // the session changes while the status read is out
      act(() => replaceToken(nextToken()));
      expect(await heading(expectedHeading)).toBeInTheDocument();

      // the status read of the ended attempt answers late: it moves nothing
      await act(async () => answer.resolve(accountStatus()));
      expect(screen.getByRole('heading', { name: expectedHeading })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Your YubiKey is added' })).not.toBeInTheDocument();
      expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(1);
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    // the sign-in runs out by time alone, while the status read is out: no new token and no other render tells the page,
    // its timer does, and the late answer moves nothing
    it('asks to sign in again when the sign-in runs out while the status read of a registration is out, and ignores its answer', async () => {
      jest.useFakeTimers();
      const answer = deferred<unknown>();
      mockApi.getStatus.mockReturnValueOnce(answer.promise);
      renderPage(jwt({ role: 'Account', hardwareKeyUser: 7, exp: inSeconds(60) }));
      await click('Add this YubiKey');
      await waitFor(() => expect(mockApi.getStatus).toHaveBeenCalledTimes(1));
      expect(await heading('Adding your YubiKey')).toBeInTheDocument();

      await act(async () => {
        jest.advanceTimersByTime(61_000);
      });
      expect(await heading('Please sign in again')).toBeInTheDocument();

      // the status read of the ended attempt answers late: it moves nothing
      await act(async () => answer.resolve(accountStatus()));
      expect(screen.getByRole('heading', { name: 'Please sign in again' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Your YubiKey is added' })).not.toBeInTheDocument();
      expect(mockHelper.getHelperStatus).toHaveBeenCalledTimes(1);
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('without the helper: a registration answered without a token is added and waits, without a sign-in', async () => {
      withoutHelper();
      mockApi.registerWebAuthn.mockResolvedValueOnce({ key: NEW_CREDENTIAL });
      renderPage();

      await click('Add this YubiKey');
      expect(await heading('Your YubiKey is added')).toBeInTheDocument();
      expect(screen.getByText(WAITS)).toBeVisible();
      expect(mockSetToken).not.toHaveBeenCalled();
    });

    it('without the helper: keeps the hint of an outdated helper off the result', async () => {
      mockHelper.getHelperStatus.mockResolvedValue(OUTDATED_HELPER);
      mockApi.registerWebAuthn.mockResolvedValueOnce({ key: NEW_CREDENTIAL });
      renderPage();

      await click('Add this YubiKey');
      expect(await screen.findByTestId('hardware-key-helper-outdated')).toBeInTheDocument();
      await click('Add this YubiKey');
      expect(await heading('Your YubiKey is added')).toBeInTheDocument();
      expect(screen.getByText(WAITS)).toBeVisible();
      expect(screen.queryByTestId('hardware-key-helper-outdated')).not.toBeInTheDocument();
    });
  });
});

describe('addErrorState', () => {
  it('reads a missing error as a connection problem', () => {
    expect(addErrorState(undefined)).toEqual({ step: 'error', errorKind: 'network' });
  });
});
