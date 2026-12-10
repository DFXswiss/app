// The hardware-key gate in front of the staff screens: one test per state of the guided flow, with a faked local
// helper and a faked API. The auth context is a small real React state, so a new token re-renders the gate as the
// SDK's context does.

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createContext, PropsWithChildren, useState } from 'react';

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
  createLoginChallenge: jest.fn(),
  verifyLogin: jest.fn(),
  createEnrollmentChallenge: jest.fn(),
  enroll: jest.fn(),
};
jest.mock('src/hooks/hardware-key.hook', () => ({
  ...jest.requireActual('src/hooks/hardware-key.hook'),
  useHardwareKeyAuth: () => mockApi,
}));

const mockHelper = { getHelperStatus: jest.fn(), signWithHelper: jest.fn(), getHelperAttestation: jest.fn() };
jest.mock('src/util/hardware-key-helper', () => ({
  ...jest.requireActual('src/util/hardware-key-helper'),
  getHelperStatus: () => mockHelper.getHelperStatus(),
  signWithHelper: (message: string, namespace: string) => mockHelper.signWithHelper(message, namespace),
  getHelperAttestation: () => mockHelper.getHelperAttestation(),
}));

import { HardwareKeyGate } from 'src/components/hardware-key/hardware-key-gate';
import { forgetHardwareKeyStatus, HARDWARE_KEY_POLL_MS } from 'src/hooks/hardware-key-gate.hook';
import { HardwareKeyHelperError } from 'src/util/hardware-key-helper';

function jwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.signature`;
}

const inSeconds = (seconds: number) => Math.floor(Date.now() / 1000) + seconds;
const pendingToken = () => jwt({ role: 'Account', hardwareKeyUser: 7, exp: inSeconds(600) });
const provenToken = (seconds = 12 * 3600) => jwt({ role: 'Compliance', hardwareKey: 1, exp: inSeconds(seconds) });

const FINGERPRINT = 'SHA256:registered';
const OTHER_FINGERPRINT = 'SHA256:other';

const apiError = (statusCode: number, code?: string) => Object.assign(new Error('api'), { statusCode, code });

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

const confirmButton = () => screen.findByRole('button', { name: 'Confirm with YubiKey' });
const heading = (name: string) => screen.findByRole('heading', { name });

async function confirm(): Promise<void> {
  fireEvent.click(await confirmButton());
}

beforeEach(() => {
  jest.useRealTimers();
  forgetHardwareKeyStatus();
  jest.clearAllMocks();
  mockIsInitialized = true;
  mockApi.getStatus.mockResolvedValue({ required: true, keyState: 'Active', fingerprint: FINGERPRINT, proven: false });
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
  mockApi.enroll.mockResolvedValue({ id: 3, fingerprint: FINGERPRINT, status: 'Pending' });
  mockHelper.getHelperStatus.mockResolvedValue({
    version: '1.0.0',
    keyPresent: true,
    publicKey: 'ssh-ed25519 AAAA',
    fingerprint: FINGERPRINT,
  });
  mockHelper.signWithHelper.mockResolvedValue('-----BEGIN SSH SIGNATURE-----');
  mockHelper.getHelperAttestation.mockResolvedValue({
    publicKey: 'ssh-ed25519 AAAA',
    attestation: 'ATTESTATION PEM',
    attestationIntermediate: 'F9 PEM',
  });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('HardwareKeyGate', () => {
  describe('sessions without a proof requirement', () => {
    it('shows the screen without a session', async () => {
      renderGate(undefined, false);
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
      expect(mockApi.getStatus).not.toHaveBeenCalled();
    });

    it('shows the screen for a customer token without asking the API', async () => {
      renderGate(jwt({ role: 'User', exp: inSeconds(600) }));
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
      expect(mockApi.getStatus).not.toHaveBeenCalled();
    });

    it('shows the screen for an unreadable token', async () => {
      renderGate('not-a-jwt');
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    });

    it('shows the screen for a proven staff token and asks only in the background whether its key waits', async () => {
      renderGate(provenToken());
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
      await waitFor(() => expect(mockApi.getStatus).toHaveBeenCalledTimes(1));
      expect(screen.queryByTestId('hardware-key-pending-notice')).not.toBeInTheDocument();
    });

    it('shows the screen when the API needs no proof, and does not ask again for the same token', async () => {
      mockApi.getStatus.mockResolvedValue({ required: false, keyState: 'None', proven: false });
      const token = jwt({ role: 'Admin', exp: inSeconds(3600) });
      const { unmount } = renderGate(token);
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
      unmount();

      renderGate(token);
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
      expect(mockApi.getStatus).toHaveBeenCalledTimes(1);
    });

    it('shows the screen when the API has no hardware-key routes (404)', async () => {
      mockApi.getStatus.mockRejectedValue(apiError(404));
      renderGate(jwt({ role: 'Support' }));
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    });

    it('shows the screen when the session context does not count the token as signed in', async () => {
      renderGate(jwt({ role: 'Support', exp: inSeconds(600) }), false);
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    });

    it('waits with a spinner while the wallet is not initialised', async () => {
      mockIsInitialized = false;
      renderGate();
      expect(await screen.findByRole('status', { name: 'Loading' })).toBeInTheDocument();
      expect(screen.queryByText('staff tool 0')).not.toBeInTheDocument();
    });
  });

  describe('login with a registered key', () => {
    it('confirms, signs the challenge and opens the screen with the proven token', async () => {
      renderGate();

      await heading('Confirm with your YubiKey');
      // the focus moves in an effect after the heading rendered
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Confirm with your YubiKey' })).toHaveFocus());
      expect(
        screen.getByText('For the staff area, your sign-in needs your YubiKey. Plug it in and confirm.'),
      ).toBeVisible();
      expect(screen.getByTestId('hardware-key-illustration')).toHaveAttribute('aria-hidden', 'true');
      expect(mockLayoutOptions).toHaveBeenCalledWith({ title: 'Staff sign-in', backButton: false });
      expect(screen.queryByText('staff tool 0')).not.toBeInTheDocument();

      await confirm();

      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
      expect(mockHelper.signWithHelper).toHaveBeenCalledWith('sign me', 'login@api.dfx.swiss');
      expect(mockApi.verifyLogin).toHaveBeenCalledWith('c1', '-----BEGIN SSH SIGNATURE-----');
      expect(mockSetToken).toHaveBeenCalledWith(expect.stringContaining('.'));
    });

    it('shows a busy screen while it works', async () => {
      let release: () => void = () => undefined;
      mockHelper.getHelperStatus.mockReturnValue(
        new Promise((resolve) => {
          release = () => resolve({ version: '1', keyPresent: true, fingerprint: FINGERPRINT });
        }),
      );
      renderGate();
      await confirm();

      const busy = await screen.findByTestId('hardware-key-gate-working');
      expect(busy).toHaveAttribute('aria-busy', 'true');
      expect(screen.getByText('This takes a few seconds. You do not need to do anything.')).toBeVisible();

      await act(async () => release());
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    });

    it('asks once more silently when the challenge ran out', async () => {
      mockApi.verifyLogin
        .mockRejectedValueOnce(apiError(401, 'HardwareKeyChallengeInvalid'))
        .mockImplementation(() => Promise.resolve({ accessToken: provenToken() }));
      renderGate();
      await confirm();

      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
      expect(mockApi.createLoginChallenge).toHaveBeenCalledTimes(2);
    });

    it('shows the connection screen when the challenge runs out twice', async () => {
      mockApi.verifyLogin.mockRejectedValue(apiError(401, 'HardwareKeyChallengeInvalid'));
      renderGate();
      await confirm();

      expect(await heading('Connection problem')).toBeInTheDocument();
      expect(mockApi.createLoginChallenge).toHaveBeenCalledTimes(2);
    });
  });

  describe('local helper', () => {
    it('explains a missing helper, re-checks by itself and continues', async () => {
      jest.useFakeTimers();
      mockHelper.getHelperStatus.mockRejectedValueOnce(new HardwareKeyHelperError('unreachable', 'down'));
      renderGate();
      await confirm();

      expect(await heading('The DFX YubiKey app is not running')).toBeInTheDocument();
      expect(
        screen.getByText('If your browser asks whether this page may access apps on this device, allow it.'),
      ).toBeVisible();

      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS['helper-missing'] as number);
      });
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    });

    it('re-checks a missing helper when the person asks for it', async () => {
      mockHelper.getHelperStatus.mockRejectedValueOnce(new HardwareKeyHelperError('unreachable', 'down'));
      renderGate();
      await confirm();

      fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    });

    it('treats a helper that refuses its status as a missing YubiKey', async () => {
      mockHelper.getHelperStatus.mockRejectedValueOnce(new HardwareKeyHelperError('refused', 'no key'));
      renderGate();
      await confirm();

      expect(await heading('Plug in your YubiKey')).toBeInTheDocument();
    });

    it('explains a helper that refuses to sign and does not ask it again by itself', async () => {
      jest.useFakeTimers();
      mockHelper.signWithHelper.mockRejectedValueOnce(new HardwareKeyHelperError('denied', 'origin'));
      renderGate();
      await confirm();

      expect(await heading('The DFX YubiKey app refused the request')).toBeInTheDocument();
      await act(async () => {
        jest.advanceTimersByTime(3 * (HARDWARE_KEY_POLL_MS.error as number));
      });
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    });

    it('shows the connection screen for an unreadable helper answer', async () => {
      mockHelper.getHelperStatus.mockRejectedValueOnce(new HardwareKeyHelperError('invalid', 'garbage'));
      renderGate();
      await confirm();

      expect(await heading('Connection problem')).toBeInTheDocument();
    });
  });

  describe('YubiKey not plugged in', () => {
    it('asks to plug it in and continues by itself once it is there', async () => {
      jest.useFakeTimers();
      mockHelper.getHelperStatus.mockResolvedValueOnce({ version: '1', keyPresent: false });
      renderGate();
      await confirm();

      expect(await heading('Plug in your YubiKey')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /./ })).not.toBeInTheDocument();

      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS['key-missing'] as number);
      });
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    });
  });

  describe('self-registration', () => {
    it('registers the plugged-in key and waits for the approval', async () => {
      mockApi.getStatus
        .mockResolvedValueOnce({ required: true, keyState: 'None', proven: false })
        .mockResolvedValueOnce({ required: true, keyState: 'None', proven: false });
      renderGate();
      await confirm();

      expect(await heading('Register this YubiKey')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Register this YubiKey' }));

      expect(await heading('Waiting for approval')).toBeInTheDocument();
      expect(screen.getByText(FINGERPRINT)).toBeVisible();
      expect(mockHelper.signWithHelper).toHaveBeenCalledWith('enroll me', 'enrollment@api.dfx.swiss');
      expect(mockApi.enroll).toHaveBeenCalledWith({
        challenge: 'e1',
        signature: '-----BEGIN SSH SIGNATURE-----',
        publicKey: 'ssh-ed25519 AAAA',
        attestation: 'ATTESTATION PEM',
        attestationIntermediate: 'F9 PEM',
      });
    });

    it('shows a busy screen while registering', async () => {
      mockApi.getStatus
        .mockResolvedValueOnce({ required: true, keyState: 'None', proven: false })
        .mockResolvedValueOnce({ required: true, keyState: 'None', proven: false });
      mockHelper.getHelperAttestation.mockReturnValue(new Promise(() => undefined));
      renderGate();
      await confirm();
      fireEvent.click(await screen.findByRole('button', { name: 'Register this YubiKey' }));

      expect(await screen.findByTestId('hardware-key-gate-registering')).toHaveAttribute('aria-busy', 'true');
    });

    it('explains a registration the API refuses and goes back to the registration on retry', async () => {
      mockApi.getStatus
        .mockResolvedValueOnce({ required: true, keyState: 'None', proven: false })
        .mockResolvedValueOnce({ required: true, keyState: 'None', proven: false });
      mockApi.enroll.mockRejectedValueOnce(apiError(400, 'HardwareKeyAttestationInvalid'));
      renderGate();
      await confirm();
      fireEvent.click(await screen.findByRole('button', { name: 'Register this YubiKey' }));

      expect(await heading('The YubiKey could not be registered')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await heading('Register this YubiKey')).toBeInTheDocument();
    });

    it('ends a registration whose session ran out on the sign-in screen', async () => {
      mockApi.getStatus
        .mockResolvedValueOnce({ required: true, keyState: 'None', proven: false })
        .mockResolvedValueOnce({ required: true, keyState: 'None', proven: false });
      mockApi.createEnrollmentChallenge.mockRejectedValueOnce(apiError(401));
      renderGate();
      await confirm();
      fireEvent.click(await screen.findByRole('button', { name: 'Register this YubiKey' }));

      expect(await heading('Please sign in again')).toBeInTheDocument();
    });
  });

  describe('waiting for approval', () => {
    it('re-checks by itself and signs in once the key is approved', async () => {
      jest.useFakeTimers();
      mockApi.getStatus
        .mockResolvedValueOnce({ required: true, keyState: 'Pending', fingerprint: FINGERPRINT, proven: false })
        .mockResolvedValueOnce({ required: true, keyState: 'Pending', fingerprint: FINGERPRINT, proven: false })
        .mockResolvedValue({ required: true, keyState: 'Active', fingerprint: FINGERPRINT, proven: false });
      renderGate();
      await confirm();

      expect(await heading('Waiting for approval')).toBeInTheDocument();
      expect(screen.getByText('Code of your YubiKey')).toBeVisible();
      expect(screen.queryByText('The YubiKey plugged in is not the one waiting for approval.')).not.toBeInTheDocument();

      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS.pending as number);
      });
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    });

    it('offers to register the plugged-in key when it is not the pending one', async () => {
      mockApi.getStatus
        .mockResolvedValueOnce({ required: true, keyState: 'Pending', fingerprint: FINGERPRINT, proven: false })
        .mockResolvedValueOnce({ required: true, keyState: 'Pending', fingerprint: FINGERPRINT, proven: false });
      mockHelper.getHelperStatus.mockResolvedValue({ version: '1', keyPresent: true, fingerprint: OTHER_FINGERPRINT });
      mockApi.enroll.mockResolvedValueOnce({ id: 4, fingerprint: OTHER_FINGERPRINT, status: 'Pending' });
      renderGate();
      await confirm();

      expect(await screen.findByText('The YubiKey plugged in is not the one waiting for approval.')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Register the plugged-in YubiKey instead' }));

      expect(await screen.findByText(OTHER_FINGERPRINT)).toBeVisible();
      expect(mockApi.enroll).toHaveBeenCalledTimes(1);
    });
  });

  // Stage 1 of the API (level Registered): a key that waits for the approval proves the session. The person works with
  // it at once and still sees that the approval is open.
  describe('stage 1: a registered key signs in before its approval', () => {
    const stageOne = (keyState: string, proven = false) => ({
      level: 'Registered',
      required: true,
      keyState,
      fingerprint: FINGERPRINT,
      proven,
    });
    const notice = () => screen.findByTestId('hardware-key-pending-notice');

    it('signs in with the pending key and shows that it waits for the approval', async () => {
      mockApi.getStatus.mockResolvedValue(stageOne('Pending'));
      renderGate();
      await confirm();

      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
      expect(await notice()).toHaveTextContent('Your YubiKey is waiting for approval');
      expect(screen.getByText(FINGERPRINT)).toBeVisible();
      expect(screen.queryByRole('heading', { name: 'Waiting for approval' })).not.toBeInTheDocument();
      expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
    });

    it('registers a key of an account without one and signs in with it at once', async () => {
      mockApi.getStatus
        .mockResolvedValueOnce(stageOne('None'))
        .mockResolvedValueOnce(stageOne('None'))
        .mockResolvedValue(stageOne('Pending'));
      renderGate();
      await confirm();

      expect(await heading('Register this YubiKey')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Your account has no YubiKey yet. Register the YubiKey that is plugged in. You can work with it at once; an administrator then confirms that it is yours.',
        ),
      ).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Register this YubiKey' }));

      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
      expect(await notice()).toBeInTheDocument();
      expect(mockApi.enroll).toHaveBeenCalledTimes(1);
      expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
    });

    it('shows no notice once the key is approved', async () => {
      mockApi.getStatus.mockResolvedValue(stageOne('Active'));
      renderGate();
      await confirm();

      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
      expect(screen.queryByTestId('hardware-key-pending-notice')).not.toBeInTheDocument();
    });

    it('shows the notice at once on the next screen of the same token and asks once whether it still waits', async () => {
      mockApi.getStatus.mockResolvedValue(stageOne('Pending'));
      const { unmount } = renderGate();
      await confirm();
      expect(await notice()).toBeInTheDocument();
      const token = mockSetToken.mock.calls[0][0] as string;
      // the sign-in itself learnt the key's state: this screen does not ask again
      const calls = mockApi.getStatus.mock.calls.length;
      await act(async () => undefined);
      expect(mockApi.getStatus).toHaveBeenCalledTimes(calls);
      unmount();

      mockApi.getStatus.mockResolvedValue(stageOne('Pending', true));
      renderGate(token);
      expect(screen.getByTestId('hardware-key-pending-notice')).toBeInTheDocument();
      await waitFor(() => expect(mockApi.getStatus).toHaveBeenCalledTimes(calls + 1));
      expect(await notice()).toBeInTheDocument();
    });

    it('asks again on the next screen when the router keeps the gate, and drops the notice once approved', async () => {
      mockApi.getStatus.mockResolvedValue(stageOne('Pending'));
      const view = renderGate();
      await confirm();
      expect(await notice()).toBeInTheDocument();
      const calls = mockApi.getStatus.mock.calls.length;

      // an in-app navigation to the next staff screen: the same gate renders again with the screen of the new path
      mockApi.getStatus.mockResolvedValue(stageOne('Active', true));
      try {
        window.history.pushState({}, '', '/compliance/next-screen');
        view.rerender(
          <Harness>
            <HardwareKeyGate>
              <Tool key="next-screen" />
            </HardwareKeyGate>
          </Harness>,
        );

        await waitFor(() => expect(screen.queryByTestId('hardware-key-pending-notice')).not.toBeInTheDocument());
        expect(mockApi.getStatus).toHaveBeenCalledTimes(calls + 1);
        expect(screen.getByText('staff tool 0')).toBeInTheDocument();
      } finally {
        window.history.pushState({}, '', '/');
      }
    });

    it('removes the notice on the next screen once an admin approved the key, and then stops asking', async () => {
      mockApi.getStatus.mockResolvedValue(stageOne('Pending'));
      const first = renderGate();
      await confirm();
      expect(await notice()).toBeInTheDocument();
      const token = mockSetToken.mock.calls[0][0] as string;
      first.unmount();

      // approved in the meantime
      mockApi.getStatus.mockResolvedValue(stageOne('Active', true));
      const second = renderGate(token);
      await waitFor(() => expect(screen.queryByTestId('hardware-key-pending-notice')).not.toBeInTheDocument());
      expect(screen.getByText('staff tool 0')).toBeInTheDocument();
      const calls = mockApi.getStatus.mock.calls.length;
      second.unmount();

      renderGate(token);
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
      await act(async () => undefined);
      expect(mockApi.getStatus).toHaveBeenCalledTimes(calls);
      expect(screen.queryByTestId('hardware-key-pending-notice')).not.toBeInTheDocument();
    });

    it('asks the API for a proven token it does not know, for example after a reload', async () => {
      mockApi.getStatus.mockResolvedValue(stageOne('Pending', true));
      renderGate(provenToken());
      expect(await notice()).toBeInTheDocument();
    });

    it('shows no notice when that question fails, or when the gate went away first', async () => {
      mockApi.getStatus.mockRejectedValueOnce(apiError(500));
      renderGate(provenToken());
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
      await waitFor(() => expect(mockApi.getStatus).toHaveBeenCalledTimes(1));
      expect(screen.queryByTestId('hardware-key-pending-notice')).not.toBeInTheDocument();
      cleanup();

      let release: () => void = () => undefined;
      mockApi.getStatus.mockReturnValueOnce(
        new Promise((resolve) => (release = () => resolve(stageOne('Pending', true)))),
      );
      const { unmount } = renderGate(provenToken());
      await waitFor(() => expect(mockApi.getStatus).toHaveBeenCalledTimes(2));
      unmount();
      await act(async () => release());
      expect(screen.queryByTestId('hardware-key-pending-notice')).not.toBeInTheDocument();
    });

    it('opens a session the API counts as proven with a pending key, with the notice', async () => {
      mockApi.getStatus.mockResolvedValue(stageOne('Pending', true));
      renderGate(jwt({ role: 'Admin', exp: inSeconds(3600) }));
      expect(await notice()).toBeInTheDocument();
      expect(screen.getByText('staff tool 0')).toBeInTheDocument();
    });
  });

  // While the API does not require the proof (level Off), a screen that forces it still needs an approved key.
  describe('level off', () => {
    it('lets a pending key wait for the approval on a screen that needs the proof', async () => {
      mockApi.getStatus.mockResolvedValue({
        level: 'Off',
        required: false,
        keyState: 'Pending',
        fingerprint: FINGERPRINT,
        proven: false,
      });
      renderGate(jwt({ role: 'Admin', exp: inSeconds(3600) }), true, ['Admin']);
      await confirm();

      expect(await heading('Waiting for approval')).toBeInTheDocument();
      expect(mockApi.createLoginChallenge).not.toHaveBeenCalled();
    });

    it('keeps the stage 2 text for the registration', async () => {
      mockApi.getStatus.mockResolvedValue({ level: 'Approved', required: true, keyState: 'None', proven: false });
      renderGate();
      await confirm();

      expect(
        await screen.findByText(
          'Your account has no YubiKey yet. Register the YubiKey that is plugged in. An administrator then confirms that it is yours.',
        ),
      ).toBeVisible();
    });
  });

  describe('rejected and revoked keys', () => {
    it.each([
      ['Rejected', 'Your YubiKey was not approved'],
      ['Revoked', 'Your YubiKey was blocked'],
    ])('explains a %s key and offers to register another one', async (keyState, title) => {
      mockApi.getStatus
        .mockResolvedValueOnce({ required: true, keyState, fingerprint: FINGERPRINT, proven: false })
        .mockResolvedValueOnce({ required: true, keyState, fingerprint: FINGERPRINT, proven: false });
      renderGate();
      await confirm();

      expect(await heading(title)).toBeInTheDocument();
      expect(screen.getByText(/Please contact a DFX administrator/)).toBeVisible();
      expect(screen.getByText(FINGERPRINT)).toBeVisible();

      fireEvent.click(screen.getByRole('button', { name: 'Register another YubiKey' }));
      expect(await heading('Waiting for approval')).toBeInTheDocument();
    });
  });

  describe('another key plugged in', () => {
    it('names the registered key and continues once it is plugged in', async () => {
      jest.useFakeTimers();
      mockHelper.getHelperStatus
        .mockResolvedValueOnce({ version: '1', keyPresent: true, fingerprint: OTHER_FINGERPRINT })
        .mockResolvedValue({ version: '1', keyPresent: true, fingerprint: FINGERPRINT });
      renderGate();
      await confirm();

      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(screen.getByText('Code of your registered YubiKey')).toBeVisible();
      expect(screen.getByText(FINGERPRINT)).toBeVisible();

      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS['wrong-key'] as number);
      });
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    });

    it('shows the screen when the API does not know the key that signed', async () => {
      mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyNotRegistered'));
      mockApi.getStatus.mockResolvedValue({ required: true, keyState: 'Active', proven: false });
      renderGate();
      await confirm();

      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      expect(screen.queryByText('Code of your registered YubiKey')).not.toBeInTheDocument();
    });

    it('signs again only on request when the helper names no fingerprint', async () => {
      jest.useFakeTimers();
      mockHelper.getHelperStatus.mockResolvedValue({ version: '1', keyPresent: true });
      mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, 'HardwareKeyNotRegistered'));
      renderGate();
      await confirm();
      expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();

      await act(async () => {
        jest.advanceTimersByTime(3 * (HARDWARE_KEY_POLL_MS['wrong-key'] as number));
      });
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(2);
    });
  });

  describe('a signature the API refuses', () => {
    it('explains it, does not sign again by itself and signs in on request', async () => {
      jest.useFakeTimers();
      mockApi.verifyLogin.mockRejectedValueOnce(apiError(401, 'HardwareKeySignatureInvalid'));
      renderGate();
      await confirm();

      expect(await heading('The sign-in with your YubiKey did not go through')).toBeInTheDocument();
      await act(async () => {
        jest.advanceTimersByTime(3 * (HARDWARE_KEY_POLL_MS.error as number));
      });
      expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    });
  });

  describe('machine-readable refusals of the verification', () => {
    it.each([
      ['HardwareKeyPending', 'Waiting for approval'],
      ['HardwareKeyRejected', 'Your YubiKey was not approved'],
      ['HardwareKeyRevoked', 'Your YubiKey was blocked'],
    ])('%s of the challenge leads to "%s"', async (code, title) => {
      mockApi.createLoginChallenge.mockRejectedValueOnce(apiError(403, code));
      renderGate();
      await confirm();

      expect(await heading(title)).toBeInTheDocument();
    });

    it.each(['HardwareKeyPending', 'HardwareKeyRejected', 'HardwareKeyRevoked'])(
      '%s of the verification after an active status means an older key signed',
      async (code) => {
        mockApi.verifyLogin.mockRejectedValueOnce(apiError(403, code));
        renderGate();
        await confirm();

        expect(await heading('This is not your registered YubiKey')).toBeInTheDocument();
      },
    );

    it('offers the registration when the challenge finds no key of the account', async () => {
      mockApi.createLoginChallenge.mockRejectedValueOnce(apiError(403, 'HardwareKeyNotRegistered'));
      renderGate();
      await confirm();

      expect(await heading('Register this YubiKey')).toBeInTheDocument();
    });

    it('explains an account that may not use the staff area', async () => {
      mockApi.createLoginChallenge.mockRejectedValueOnce(apiError(403, 'HardwareKeyUserInactive'));
      renderGate();
      await confirm();

      expect(await heading('The staff area is not available for your account')).toBeInTheDocument();
      expect(screen.getByText(/Please contact a DFX administrator/)).toBeVisible();
    });

    it('opens the screen when the API says the session needs no proof', async () => {
      mockApi.createLoginChallenge.mockRejectedValueOnce(apiError(403, 'HardwareKeyNotRequired'));
      renderGate();
      await confirm();

      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    });
  });

  describe('refusals of the registration', () => {
    beforeEach(() => {
      mockApi.getStatus
        .mockResolvedValueOnce({ required: true, keyState: 'None', proven: false })
        .mockResolvedValueOnce({ required: true, keyState: 'None', proven: false });
    });

    it('explains a key that is registered already and offers the registration again', async () => {
      mockApi.enroll.mockRejectedValueOnce(apiError(409, 'HardwareKeyAlreadyRegistered'));
      renderGate();
      await confirm();
      fireEvent.click(await screen.findByRole('button', { name: 'Register this YubiKey' }));

      expect(await heading('This YubiKey is already registered')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await heading('Register this YubiKey')).toBeInTheDocument();
    });

    it('signs in with the key that became active in the meantime', async () => {
      mockApi.enroll.mockRejectedValueOnce(apiError(409, 'HardwareKeyAlreadyActive'));
      renderGate();
      await confirm();
      fireEvent.click(await screen.findByRole('button', { name: 'Register this YubiKey' }));

      expect(await heading('Connection problem')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    });
  });

  describe('screens that need the proof before the API requires it', () => {
    const adminToken = () => jwt({ role: 'Admin', exp: inSeconds(3600) });

    beforeEach(() => {
      mockApi.getStatus.mockResolvedValue({
        required: false,
        keyState: 'Active',
        fingerprint: FINGERPRINT,
        proven: false,
      });
    });

    it('asks a role of the list for the proof and opens the screen after it', async () => {
      renderGate(adminToken(), true, ['Admin']);

      await confirm();
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    });

    it('asks again although another screen opened without the proof for the same token', async () => {
      const token = adminToken();
      const { unmount } = renderGate(token);
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
      unmount();

      renderGate(token, true, ['Admin']);
      expect(await confirmButton()).toBeInTheDocument();
    });

    it('opens the screen for a role outside the list', async () => {
      renderGate(jwt({ role: 'Compliance', exp: inSeconds(3600) }), true, ['Admin']);
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    });

    it('opens the screen of a session that carries the proof already', async () => {
      mockApi.getStatus.mockResolvedValue({ required: false, keyState: 'Active', proven: true });
      renderGate(adminToken(), true, ['Admin']);
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    });
  });

  describe('expired session', () => {
    it('sends the person to the sign-in and back to this page', async () => {
      mockApi.createLoginChallenge.mockRejectedValueOnce(apiError(401));
      renderGate();
      await confirm();

      expect(await heading('Please sign in again')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));

      await waitFor(() => expect(mockLogout).toHaveBeenCalled());
      expect(mockNavigate).toHaveBeenCalledWith('/login', { setRedirect: true });
    });

    it('asks for a new sign-in when the session was opened for another role', async () => {
      mockApi.createLoginChallenge.mockRejectedValueOnce(apiError(403, 'HardwareKeySessionMismatch'));
      renderGate();
      await confirm();

      expect(await heading('Please sign in again')).toBeInTheDocument();
    });

    it('shows the sign-in screen for a staff token that already ran out', async () => {
      renderGate(jwt({ role: 'Account', hardwareKeyUser: 7, exp: inSeconds(-5) }));
      expect(await heading('Please sign in again')).toBeInTheDocument();
    });

    it('shows the sign-in screen when the pending token runs out while waiting', async () => {
      jest.useFakeTimers();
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
      mockApi.getStatus.mockRejectedValueOnce(apiError(0)).mockResolvedValue({
        required: true,
        keyState: 'Active',
        fingerprint: FINGERPRINT,
        proven: false,
      });
      renderGate();

      expect(await heading('Connection problem')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
    });

    it('tries again by itself', async () => {
      jest.useFakeTimers();
      mockApi.createLoginChallenge.mockRejectedValueOnce(apiError(500));
      renderGate();
      await confirm();

      expect(await heading('Connection problem')).toBeInTheDocument();
      await act(async () => {
        jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS.error as number);
      });
      expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    });

    it('shows the connection screen for an error without a status', async () => {
      mockApi.createLoginChallenge.mockRejectedValueOnce(undefined);
      renderGate();
      await confirm();

      expect(await heading('Connection problem')).toBeInTheDocument();
    });
  });

  describe('renewal of the proof', () => {
    it('returns before the proof runs out and keeps the screen as it was', async () => {
      jest.useFakeTimers();
      renderGate(provenToken(11 * 60));

      const tool = await screen.findByText('staff tool 0');
      fireEvent.click(tool);
      expect(screen.getByText('staff tool 1')).toBeInTheDocument();

      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Your YubiKey confirmation runs out soon. Confirm again to keep working. Your page stays as it is.',
        ),
      ).toBeVisible();
      expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'none' });
      // only the background question whether the key of the proven token waits for the approval
      expect(mockApi.getStatus).toHaveBeenCalledTimes(1);
      mockLayoutOptions.mockClear();

      await confirm();

      await waitFor(() => expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' }));
      expect(screen.getByText('staff tool 1')).toBeVisible();
      expect(mockSetToken).toHaveBeenCalledTimes(1);
      expect(mockLayoutOptions).not.toHaveBeenCalled();
    });
  });

  it('waits for a proof that runs out further away than one timer can wait', async () => {
    jest.useFakeTimers();
    const sixtyDays = 60 * 24 * 3600;
    renderGate(provenToken(sixtyDays));
    expect(await screen.findByText('staff tool 0')).toBeInTheDocument();

    // a plain setTimeout with this delay would fire at once
    await act(async () => {
      jest.advanceTimersByTime(2 ** 31);
    });
    expect(screen.queryByRole('heading', { name: 'Confirm with your YubiKey' })).not.toBeInTheDocument();

    await act(async () => {
      jest.advanceTimersByTime(sixtyDays * 1000 - 2 ** 31 - 9 * 60 * 1000);
    });
    expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
  });

  it('keeps the renewal screen when the token changes while it is shown', async () => {
    jest.useFakeTimers();
    renderGate(provenToken(11 * 60));
    await screen.findByText('staff tool 0');
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('other-tab-token'));

    expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();
    expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'none' });
  });

  it('opens the screen of the session that ended in another tab while the renewal is shown', async () => {
    jest.useFakeTimers();
    renderGate(provenToken(11 * 60));
    await screen.findByText('staff tool 0');
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    expect(await heading('Confirm with your YubiKey')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('other-tab-logout'));

    await waitFor(() => expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' }));
  });

  it('lets a slow signature of a re-check finish instead of starting the next re-check', async () => {
    jest.useFakeTimers();
    mockHelper.getHelperStatus
      .mockResolvedValueOnce({ version: '1', keyPresent: false })
      .mockResolvedValueOnce({ version: '1', keyPresent: false })
      .mockResolvedValue({ version: '1', keyPresent: true, fingerprint: FINGERPRINT });
    mockHelper.signWithHelper.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve('-----BEGIN SSH SIGNATURE-----'), 2500)),
    );
    renderGate();
    await confirm();
    expect(await heading('Plug in your YubiKey')).toBeInTheDocument();

    // first re-check: still no key, so the gate plans the next one
    await act(async () => {
      jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS['key-missing'] as number);
    });
    expect(screen.getByRole('heading', { name: 'Plug in your YubiKey' })).toBeInTheDocument();

    // second re-check: the key is there, the signature takes longer than the re-check interval
    await act(async () => {
      jest.advanceTimersByTime(HARDWARE_KEY_POLL_MS['key-missing'] as number);
    });
    expect(await screen.findByTestId('hardware-key-gate-working')).toBeInTheDocument();
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }

    expect(await screen.findByText('staff tool 0')).toBeInTheDocument();
    expect(mockHelper.signWithHelper).toHaveBeenCalledTimes(1);
    expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
  });

  it('finishes a running renewal when the token changes in another tab', async () => {
    jest.useFakeTimers();
    let release: () => void = () => undefined;
    mockHelper.signWithHelper.mockReturnValueOnce(
      new Promise((resolve) => (release = () => resolve('-----BEGIN SSH SIGNATURE-----'))),
    );
    renderGate(provenToken(11 * 60));
    await screen.findByText('staff tool 0');
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    await confirm();
    await waitFor(() => expect(mockHelper.signWithHelper).toHaveBeenCalled());

    fireEvent.click(screen.getByTestId('other-tab-token'));
    await act(async () => release());

    await waitFor(() => expect(screen.getByTestId('hardware-key-gate-content')).toHaveStyle({ display: 'contents' }));
    expect(mockApi.verifyLogin).toHaveBeenCalledTimes(1);
  });

  it('opens a screen that needs no API answer in the first render, without a spinner', () => {
    renderGate(provenToken());
    expect(screen.getByText('staff tool 0')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('keeps a refused registration on its screen instead of retrying by itself', async () => {
    jest.useFakeTimers();
    mockApi.getStatus
      .mockResolvedValueOnce({ required: true, keyState: 'None', proven: false })
      .mockResolvedValueOnce({ required: true, keyState: 'None', proven: false });
    mockApi.enroll.mockRejectedValueOnce(apiError(400, 'HardwareKeyAttestationInvalid'));
    renderGate();
    await confirm();
    fireEvent.click(await screen.findByRole('button', { name: 'Register this YubiKey' }));
    expect(await heading('The YubiKey could not be registered')).toBeInTheDocument();

    await act(async () => {
      jest.advanceTimersByTime(3 * (HARDWARE_KEY_POLL_MS.error as number));
    });

    expect(screen.getByRole('heading', { name: 'The YubiKey could not be registered' })).toBeInTheDocument();
    expect(mockApi.enroll).toHaveBeenCalledTimes(1);
  });

  describe('answers of an attempt that ended', () => {
    it('drops an answer that arrives after the gate went away', async () => {
      let release: () => void = () => undefined;
      mockHelper.getHelperStatus.mockReturnValueOnce(
        new Promise((resolve) => {
          release = () => resolve({ version: '1', keyPresent: true, fingerprint: FINGERPRINT });
        }),
      );
      const { unmount } = renderGate();
      await confirm();
      await screen.findByTestId('hardware-key-gate-working');

      unmount();
      await act(async () => release());

      expect(mockApi.getStatus).toHaveBeenCalledTimes(1); // only the initial check
      expect(mockApi.createLoginChallenge).not.toHaveBeenCalled();
    });

    it('drops an error that arrives after the gate went away', async () => {
      let fail: () => void = () => undefined;
      mockHelper.getHelperStatus.mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          fail = () => reject(new HardwareKeyHelperError('unreachable', 'down'));
        }),
      );
      const { unmount } = renderGate();
      await confirm();
      await screen.findByTestId('hardware-key-gate-working');

      unmount();
      await act(async () => fail());

      expect(screen.queryByText('The DFX YubiKey app is not running')).not.toBeInTheDocument();
    });
  });
});
