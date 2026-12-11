// The login screen's part of M-03 part A: where the emergency words link appears and when it is highlighted. The
// link and its sheet are tested in passkey-emergency-words.test.tsx; here they are a stub that shows the flag.
const mockLogin = jest.fn();
const mockRegister = jest.fn();
const mockCheckPasskeyPlatform = jest.fn();

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));

jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));

jest.mock('../contexts/app-handling.context', () => ({ useAppHandlingContext: () => ({ isEmbedded: false }) }));

jest.mock('react-router-dom', () => ({ ...jest.requireActual('react-router-dom'), useParams: () => ({}) }));

jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev-app.dfx.swiss', stg: 'stg-app.dfx.swiss', loc: 'localhost' },
  checkPasskeyPlatform: (...args: unknown[]) => mockCheckPasskeyPlatform(...args),
  openInSystemBrowser: jest.fn(),
}));

jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ login: () => mockLogin(), register: (name: string) => mockRegister(name) }),
}));

jest.mock('../components/home/wallet/passkey-desk', () => ({
  __esModule: true,
  default: () => <div data-testid="desk" />,
}));

jest.mock('../components/home/wallet/passkey-tx-detail', () => ({
  __esModule: true,
  default: () => <div data-testid="tx-detail" />,
}));

jest.mock('../components/home/wallet/passkey-emergency-words', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-emergency-words'),
  __esModule: true,
  default: ({ highlighted }: { highlighted: boolean }) => (
    <div data-testid="emergency-words">{highlighted ? 'highlighted' : 'calm'}</div>
  ),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  StyledVerticalStack: ({ children }: { children?: unknown }) => <div>{children as never}</div>,
  StyledButton: ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
  StyledButtonWidth: { FULL: 'FULL' },
  StyledButtonColor: { GRAY: 'GRAY', RED: 'RED' },
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { MemoryRouter } from 'react-router-dom';
import ConnectPasskey from '../components/home/wallet/connect-passkey';
import { setOpenPasskey } from '../components/home/wallet/passkey-session';
import { FeatureFlags } from '../config/feature-flags';

const GENERIC = 'Something went wrong. Your bitcoin is safe. Please try again.';
const UNREACHABLE = 'The wallet service cannot be reached right now.';

async function renderReady(): Promise<void> {
  mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
  // ConnectPasskey reads the route it is shown on (useLocation); the login form is the one on /login.
  render(
    <MemoryRouter initialEntries={['/login']}>
      <ConnectPasskey
        rootRef={createRef<HTMLDivElement>()}
        wallet={'Passkey' as never}
        isConnect={false}
        onLogin={jest.fn()}
        onCancel={jest.fn()}
        onSwitch={jest.fn()}
      />
    </MemoryRouter>,
  );
  await act(async () => undefined);
}

async function click(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

function networkError(statusCode: number) {
  return Object.assign(new Error(`Network error: ${statusCode}`), { statusCode });
}

// The emergency cases run with the switch walletEmergencyWords on, independent of loc.json; two cases turn it off.
const walletEmergencyWordsDefault = FeatureFlags.walletEmergencyWords;
afterAll(() => {
  FeatureFlags.walletEmergencyWords = walletEmergencyWordsDefault;
});

describe('ConnectPasskey emergency words', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setOpenPasskey(undefined);
    FeatureFlags.walletEmergencyWords = true;
  });

  it('offers the calm link under the login button, without a wallet-api call', async () => {
    await renderReady();

    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.getByTestId('emergency-words')).toHaveTextContent('calm');
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('highlights the link when the login gets no answer from wallet-api', async () => {
    mockLogin.mockRejectedValueOnce(networkError(0));
    await renderReady();
    await click('Log in');

    expect(screen.getByRole('alert')).toHaveTextContent(UNREACHABLE);
    expect(screen.getByTestId('emergency-words')).toHaveTextContent('highlighted');
  });

  it('highlights the link when the gateway cannot reach wallet-api on the existing-wallet login', async () => {
    mockLogin.mockRejectedValueOnce(Object.assign(new Error('closed'), { name: 'NotAllowedError' }));
    await renderReady();
    await click('Log in');
    // A dismissed prompt leads to the choice; the existing-account login there fails with 503.
    mockLogin.mockRejectedValueOnce(networkError(503));
    await click('Log in with existing wallet');

    expect(screen.getByTestId('emergency-words')).toHaveTextContent('highlighted');
  });

  it('keeps the link calm after a login failure with an answer, and after a retry that answers', async () => {
    mockLogin.mockRejectedValueOnce(networkError(0));
    await renderReady();
    await click('Log in');
    expect(screen.getByTestId('emergency-words')).toHaveTextContent('highlighted');

    mockLogin.mockRejectedValueOnce(networkError(400));
    await click('Try again');
    expect(screen.getByRole('alert')).toHaveTextContent(GENERIC);
    expect(screen.getByTestId('emergency-words')).toHaveTextContent('calm');
  });

  it('drops the highlight when a retry fails for another reason, such as a passkey without PRF', async () => {
    mockLogin.mockRejectedValueOnce(networkError(0));
    await renderReady();
    await click('Log in');
    expect(screen.getByTestId('emergency-words')).toHaveTextContent('highlighted');

    mockLogin.mockRejectedValueOnce(Object.assign(new Error('no prf'), { code: 'prf-unavailable' }));
    await click('Try again');
    expect(screen.getByRole('alert')).toHaveTextContent('This passkey cannot hold a wallet on this device.');
    expect(screen.getByTestId('emergency-words')).toHaveTextContent('calm');
  });

  it('does not offer the words after a failed registration, which has no wallet yet', async () => {
    mockLogin.mockRejectedValueOnce(Object.assign(new Error('closed'), { name: 'NotAllowedError' }));
    await renderReady();
    await click('Log in');
    await click('Create a new wallet');
    mockRegister.mockRejectedValueOnce(networkError(0));
    await click('Create wallet');

    expect(screen.getByRole('alert')).toHaveTextContent(UNREACHABLE);
    expect(screen.queryByTestId('emergency-words')).not.toBeInTheDocument();
  });

  it('offers no emergency link on the login card while the switch walletEmergencyWords is off', async () => {
    FeatureFlags.walletEmergencyWords = false;
    await renderReady();

    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.queryByTestId('emergency-words')).not.toBeInTheDocument();
  });

  it('offers no emergency link on the error card while the switch walletEmergencyWords is off', async () => {
    FeatureFlags.walletEmergencyWords = false;
    mockLogin.mockRejectedValueOnce(networkError(0));
    await renderReady();
    await click('Log in');

    expect(screen.getByRole('alert')).toHaveTextContent(UNREACHABLE);
    expect(screen.queryByTestId('emergency-words')).not.toBeInTheDocument();
  });
});
