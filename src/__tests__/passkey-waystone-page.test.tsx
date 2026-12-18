// The page of the Waystone regtest experiment (/wallet/waystone) with the adapter replaced by controllable answers: this
// covers the page's own states. The adapter (util/waystone-experiment.ts) is tested in waystone-experiment.test.ts.
const mockNavigate = jest.fn();
const mockUseWalletApi = jest.fn();
const mockUseWalletFeature = jest.fn();
const mockRun = jest.fn();
const mockAvailable = jest.fn();
const mockApiAvailable = jest.fn();

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('@dfx.swiss/react', () => ({ useWalletApi: (token?: string) => mockUseWalletApi(token) }));
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-wallet-features'),
  useWalletFeature: (name: string) => mockUseWalletFeature(name),
}));
jest.mock('../util/waystone-experiment', () => ({
  WAYSTONE_FEATURE: 'waystoneRegtest',
  waystoneExperimentAvailable: () => mockAvailable(),
  waystoneApiAvailable: (api: unknown) => mockApiAvailable(api),
  runWaystoneExperiment: (api: unknown) => mockRun(api),
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import PasskeyWaystonePage, {
  WAYSTONE_ERROR_TEXT,
  WAYSTONE_LIMITS,
  WAYSTONE_TITLE,
} from '../components/home/wallet/passkey-waystone-page';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import type { WaystoneErrorCode, WaystoneOutcome, WaystoneRegtestReport } from '../util/waystone-experiment';

const PRF_SESSION: OpenPasskey = { token: 'prf-token', credentialId: 'cred-1', bitcoinNetwork: 'regtest' };
// A password account: its wallet is a PasswordWallet, it has no PRF key ring. The experiment needs no key at all.
const PASSWORD_SESSION = {
  token: 'password-token',
  bitcoinNetwork: 'regtest',
  password: {},
} as unknown as OpenPasskey;

function apiOf(token: string | undefined) {
  return { token, waystoneRegtestPrepare: jest.fn(), waystoneRegtestVerify: jest.fn() };
}

function report(patch: Partial<WaystoneRegtestReport> = {}): WaystoneRegtestReport {
  return {
    network: 'regtest',
    address: 'bcrt1zp2mraddress',
    merkleRoot: 'ab'.repeat(32),
    scriptPubKey: '5220' + 'ab'.repeat(32),
    leafCount: 2,
    spentLeafIndex: 0,
    controlBlock: 'c1',
    sigHash: 'ff'.repeat(32),
    witness: ['sig', 'script', 'control'],
    device: { valid: true },
    walletApi: { valid: true },
    tamperedSignature: { device: { valid: false, error: 'bad' }, walletApi: { valid: false, error: 'bad' } },
    broadcast: false,
    unsupported: [
      { part: 'waystoneLeafType', reason: 'not specified' },
      { part: 'secp521r1Schnorr', reason: 'not specified' },
      { part: 'shrincs', reason: 'not specified' },
      { part: 'hybridKeys', reason: 'not specified' },
      { part: 'consensus', reason: 'no network' },
    ],
    ...patch,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const runButton = () => screen.getByRole('button', { name: 'Run the experiment' });

beforeEach(() => {
  jest.clearAllMocks();
  mockUseWalletApi.mockImplementation(apiOf);
  mockUseWalletFeature.mockReturnValue(true);
  mockAvailable.mockReturnValue(true);
  mockApiAvailable.mockReturnValue(true);
  act(() => setOpenPasskey(PRF_SESSION));
});

afterEach(() => {
  act(() => setOpenPasskey(undefined));
});

describe('PasskeyWaystonePage', () => {
  it('states the limits before the run, with its title and the way back to the wallet', () => {
    render(<PasskeyWaystonePage />);

    expect(screen.getByRole('heading', { level: 1, name: WAYSTONE_TITLE })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Limits of this experiment' })).toBeInTheDocument();
    for (const limit of WAYSTONE_LIMITS) expect(screen.getByText(limit)).toBeInTheDocument();
    expect(mockUseWalletFeature).toHaveBeenCalledWith('waystoneRegtest');
    expect(runButton()).toBeEnabled();
    expect(mockRun).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(mockNavigate).toHaveBeenCalledWith('/wallet');
  });

  it('sends a visitor without an open wallet to open it first and runs nothing', () => {
    act(() => setOpenPasskey(undefined));
    render(<PasskeyWaystonePage />);

    expect(screen.getByText('Open your wallet first to run the experiment.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Run the experiment' })).not.toBeInTheDocument();
    expect(mockUseWalletApi).toHaveBeenCalledWith(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Open wallet' }));
    expect(mockNavigate).toHaveBeenCalledWith('/wallet');
    expect(mockRun).not.toHaveBeenCalled();
  });

  it.each([
    ['this app version lacks the experiment', () => mockAvailable.mockReturnValue(false)],
    ["the wallet-api client lacks the experiment's calls", () => mockApiAvailable.mockReturnValue(false)],
  ])('shows only that it is not available when %s, and sends nothing', (_case, arrange) => {
    arrange();
    render(<PasskeyWaystonePage />);

    expect(screen.getByRole('status')).toHaveTextContent(WAYSTONE_ERROR_TEXT['unavailable-in-app']);
    expect(screen.queryByText(WAYSTONE_LIMITS[0])).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Run the experiment' })).not.toBeInTheDocument();
    expect(mockRun).not.toHaveBeenCalled();
  });

  it('shows only that the experiment is switched off while wallet-api reads it off, and sends nothing', () => {
    mockUseWalletFeature.mockReturnValue(false);
    render(<PasskeyWaystonePage />);

    expect(screen.getByRole('status')).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-feature-disabled']);
    expect(screen.queryByText(WAYSTONE_LIMITS[0])).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Run the experiment' })).not.toBeInTheDocument();
    const api = mockUseWalletApi.mock.results[0].value as ReturnType<typeof apiOf>;
    expect(api.waystoneRegtestPrepare).not.toHaveBeenCalled();
    expect(api.waystoneRegtestVerify).not.toHaveBeenCalled();
    expect(mockRun).not.toHaveBeenCalled();
  });

  it('runs with the wallet-api calls of a passkey (PRF) session and shows the report', async () => {
    const answer = deferred<WaystoneOutcome>();
    mockRun.mockReturnValue(answer.promise);
    render(<PasskeyWaystonePage />);

    fireEvent.click(runButton());
    expect(runButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('The experiment is running.');
    expect(mockUseWalletApi).toHaveBeenLastCalledWith('prf-token');
    expect(mockRun).toHaveBeenCalledWith(expect.objectContaining({ token: 'prf-token' }));

    await act(async () => answer.resolve({ kind: 'report', report: report() }));

    const result = screen.getByRole('region', { name: 'Result of the run' });
    expect(within(result).getByText('bcrt1zp2mraddress')).toBeInTheDocument();
    expect(within(result).getByText('ab'.repeat(32))).toBeInTheDocument();
    expect(within(result).getByText('This device verified the signature.')).toHaveClass('text-dfxGreen-300');
    expect(within(result).getByText('The DFX server verified the signature.')).toHaveClass('text-dfxGreen-300');
    expect(
      within(result).getByText('A tampered signature was rejected by this device and by the DFX server.'),
    ).toHaveClass('text-dfxGreen-300');
    expect(within(result).getByText('Nothing was broadcast.')).toBeInTheDocument();
    for (const part of [
      'The Waystone leaf type',
      'Schnorr signatures on secp521r1',
      'SHRINCS signatures',
      'Hybrid keys',
      'Support by the consensus of a Bitcoin network',
    ]) {
      expect(within(result).getByText(part)).toBeInTheDocument();
    }
    expect(screen.queryByText('The experiment is running.')).not.toBeInTheDocument();
    expect(runButton()).toBeEnabled();
  });

  it('runs alike for a password session, which needs no key', async () => {
    act(() => setOpenPasskey(PASSWORD_SESSION));
    mockRun.mockResolvedValue({ kind: 'report', report: report() });
    render(<PasskeyWaystonePage />);

    await act(async () => fireEvent.click(runButton()));

    expect(mockUseWalletApi).toHaveBeenLastCalledWith('password-token');
    expect(mockRun).toHaveBeenCalledWith(expect.objectContaining({ token: 'password-token' }));
    expect(screen.getByRole('region', { name: 'Result of the run' })).toBeInTheDocument();
  });

  it.each([
    [
      'the device accepted the tampered signature',
      { device: { valid: true }, walletApi: { valid: false } },
      ['This device accepted a tampered signature.', 'The DFX server rejected a tampered signature.'],
    ],
    [
      'the DFX server accepted the tampered signature',
      { device: { valid: false }, walletApi: { valid: true } },
      ['This device rejected a tampered signature.', 'The DFX server accepted a tampered signature.'],
    ],
  ])('shows each side of the tamper check when %s', async (_case, tamperedSignature, lines) => {
    mockRun.mockResolvedValue({
      kind: 'report',
      report: report({
        device: { valid: false, error: 'mismatch' },
        walletApi: { valid: false, error: 'mismatch' },
        tamperedSignature,
        unsupported: [{ part: 'futurePart', reason: 'new' }],
      }),
    });
    render(<PasskeyWaystonePage />);

    await act(async () => fireEvent.click(runButton()));

    expect(screen.getByText('This device could not verify the signature.')).toHaveClass('text-dfxRedBlue-400');
    expect(screen.getByText('The DFX server could not verify the signature.')).toHaveClass('text-dfxRedBlue-400');
    expect(screen.getByText(lines[0])).toBeInTheDocument();
    expect(screen.getByText(lines[1])).toBeInTheDocument();
    // A part the page does not know yet is shown by the package's name.
    expect(screen.getByText('futurePart')).toBeInTheDocument();
  });

  it.each(Object.keys(WAYSTONE_ERROR_TEXT) as WaystoneErrorCode[])(
    'shows its own sentence for the error %s',
    async (code) => {
      mockRun.mockResolvedValue({ kind: 'error', code });
      render(<PasskeyWaystonePage />);

      await act(async () => fireEvent.click(runButton()));

      expect(screen.getByRole('alert')).toHaveTextContent(WAYSTONE_ERROR_TEXT[code]);
      expect(screen.queryByRole('region', { name: 'Result of the run' })).not.toBeInTheDocument();
    },
  );

  it('gives every error code a sentence of its own', () => {
    const sentences = Object.values(WAYSTONE_ERROR_TEXT);
    expect(new Set(sentences).size).toBe(sentences.length);
  });

  it('drops a run that ends after another session opened, and starts that session at the button', async () => {
    const answer = deferred<WaystoneOutcome>();
    mockRun.mockReturnValue(answer.promise);
    render(<PasskeyWaystonePage />);
    fireEvent.click(runButton());

    act(() => setOpenPasskey(PASSWORD_SESSION));
    expect(screen.queryByText('The experiment is running.')).not.toBeInTheDocument();
    expect(runButton()).toBeEnabled();

    await act(async () => answer.resolve({ kind: 'report', report: report() }));
    expect(screen.queryByRole('region', { name: 'Result of the run' })).not.toBeInTheDocument();
  });

  it('shows nothing of a run that ends after the page was left', async () => {
    const answer = deferred<WaystoneOutcome>();
    mockRun.mockReturnValue(answer.promise);
    const { unmount } = render(<PasskeyWaystonePage />);
    fireEvent.click(runButton());
    unmount();

    await act(async () => answer.resolve({ kind: 'error', code: 'failed' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
