// The page of the Waystone regtest experiment (/wallet/waystone) with the adapter replaced by controllable answers: this
// covers the page's own states. The adapter (util/waystone-experiment.ts) is tested in waystone-experiment.test.ts.
const mockNavigate = jest.fn();
const mockUseWalletApi = jest.fn();
const mockUseWalletFeature = jest.fn();
const mockRun = jest.fn();
const mockAvailable = jest.fn();
const mockApiAvailable = jest.fn();
const mockDemoAvailable = jest.fn();
const mockDemoAssumptions = jest.fn();
const mockRunDemo = jest.fn();
const mockDemoKeyTypes = jest.fn();
const mockLoadedConfig = jest.fn();
const mockLiveAvailable = jest.fn();
// wallet-api's config this tab loaded, which the demo checks itself.
const CONFIG_ON = { families: {}, features: { waystoneRegtest: true } };

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, params?: Record<string, string>) =>
      text.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => params?.[name] ?? ''),
  }),
}));
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('@dfx.swiss/react', () => ({ useWalletApi: (token?: string) => mockUseWalletApi(token) }));
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-wallet-features'),
  useWalletFeature: (name: string) => mockUseWalletFeature(name),
  loadedWalletConfig: () => mockLoadedConfig(),
}));
jest.mock('../util/waystone-experiment', () => ({
  WAYSTONE_FEATURE: 'waystoneRegtest',
  waystoneExperimentAvailable: () => mockAvailable(),
  waystoneApiAvailable: (api: unknown) => mockApiAvailable(api),
  runWaystoneExperiment: (api: unknown) => mockRun(api),
  waystoneDemoKeyTypes: () => mockDemoKeyTypes(),
  waystoneDemoAvailable: () => mockDemoAvailable(),
  waystoneDemoAssumptions: () => mockDemoAssumptions(),
  runWaystoneDemo: (keyType: string, config: unknown) => mockRunDemo(keyType, config),
  waystoneLiveAvailable: () => mockLiveAvailable(),
}));
// The live regtest wallet section has its own test (passkey-waystone-live.test.tsx); here only where the page puts it.
jest.mock('../components/home/wallet/passkey-waystone-live', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-waystone-live'),
  __esModule: true,
  default: ({ open, walletApi }: { open?: { token: string }; walletApi: { token?: string } }) => (
    <div data-testid="live-section">{`${open?.token ?? 'none'} ${walletApi.token ?? 'none'}`}</div>
  ),
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import PasskeyWaystonePage, {
  WAYSTONE_DEMO_ERROR_TEXT,
  WAYSTONE_DEMO_TITLE,
  WAYSTONE_DEMO_WARNING,
  WAYSTONE_ERROR_TEXT,
  WAYSTONE_LIMITS,
  WAYSTONE_TITLE,
} from '../components/home/wallet/passkey-waystone-page';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import type {
  WaystoneDemoErrorCode,
  WaystoneDemoKeyType,
  WaystoneDemoReport,
  WaystoneErrorCode,
  WaystoneOutcome,
  WaystoneRegtestReport,
} from '../util/waystone-experiment';

const ASSUMPTIONS = ['Assumed leaf version 0xc2 for the demo leaf.', 'Assumed signature encoding: raw r||s.'];

function demoReport(keyType: WaystoneDemoKeyType, patch: Partial<WaystoneDemoReport> = {}): WaystoneDemoReport {
  const hybrid = keyType === 'secp256k1+secp521r1';
  return {
    label: 'experimental-offline-demo',
    interoperable: false,
    consensus: false,
    broadcast: false,
    network: 'regtest',
    keyType,
    flag: 1,
    leafVersion: 0xc2,
    publicKeyBytes: hybrid ? 100 : 67,
    signatureBytes: hybrid ? 196 : 132,
    address: `bcrt1zdemo${hybrid ? 'hybrid' : 'p521'}`,
    merkleRoot: 'cd'.repeat(32),
    sigHash: 'ee'.repeat(32),
    witness: ['sig', 'script', 'control'],
    check: { valid: true },
    negatives: [
      { name: 'flipped signature bit', valid: false, error: 'invalid' },
      { name: 'other message', valid: false, error: 'invalid' },
    ],
    assumptions: ASSUMPTIONS,
    ...patch,
  };
}

const demoSection = () => screen.getByRole('region', { name: WAYSTONE_DEMO_TITLE });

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
  mockDemoAvailable.mockReturnValue(true);
  mockDemoAssumptions.mockReturnValue(ASSUMPTIONS);
  mockDemoKeyTypes.mockReturnValue(['secp521r1', 'secp256k1+secp521r1']);
  mockLoadedConfig.mockReturnValue(CONFIG_ON);
  // The live wallet is set by its own cases below.
  mockLiveAvailable.mockReturnValue(false);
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
  ])('shows only that it is not available when %s and the demo is missing, and runs nothing', (_case, arrange) => {
    arrange();
    mockDemoAvailable.mockReturnValue(false);
    render(<PasskeyWaystonePage />);

    expect(screen.getByRole('status')).toHaveTextContent(WAYSTONE_ERROR_TEXT['unavailable-in-app']);
    expect(screen.queryByText(WAYSTONE_LIMITS[0])).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Run the experiment' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: WAYSTONE_DEMO_TITLE })).not.toBeInTheDocument();
    expect(mockRun).not.toHaveBeenCalled();
    expect(mockRunDemo).not.toHaveBeenCalled();
  });

  it('offers the demo alone where this app version lacks the experiment', () => {
    mockAvailable.mockReturnValue(false);
    mockRunDemo.mockReturnValue({ kind: 'report', report: demoReport('secp521r1') });
    render(<PasskeyWaystonePage />);

    expect(screen.getAllByRole('status')[0]).toHaveTextContent(WAYSTONE_ERROR_TEXT['unavailable-in-app']);
    expect(screen.queryByRole('button', { name: 'Run the experiment' })).not.toBeInTheDocument();
    fireEvent.click(within(demoSection()).getByRole('button', { name: 'Run the offline demo' }));
    expect(mockRunDemo).toHaveBeenCalledWith('secp521r1', CONFIG_ON);
    expect(mockRun).not.toHaveBeenCalled();
  });

  it('shows only that the experiment is switched off while wallet-api reads it off, and runs nothing', () => {
    mockUseWalletFeature.mockReturnValue(false);
    render(<PasskeyWaystonePage />);

    expect(screen.getByRole('status')).toHaveTextContent(WAYSTONE_ERROR_TEXT['waystone-feature-disabled']);
    expect(screen.queryByText(WAYSTONE_LIMITS[0])).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Run the experiment' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: WAYSTONE_DEMO_TITLE })).not.toBeInTheDocument();
    expect(mockRunDemo).not.toHaveBeenCalled();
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

describe('PasskeyWaystonePage: live regtest wallet', () => {
  it('puts the live section below the others with the open session and its client where this version has it', () => {
    mockLiveAvailable.mockReturnValue(true);
    render(<PasskeyWaystonePage />);

    expect(screen.getByTestId('live-section')).toHaveTextContent('prf-token prf-token');
    expect(demoSection().compareDocumentPosition(screen.getByTestId('live-section'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it('offers the page with the live section alone where this version has neither experiment nor demo', () => {
    mockLiveAvailable.mockReturnValue(true);
    mockAvailable.mockReturnValue(false);
    mockDemoAvailable.mockReturnValue(false);
    render(<PasskeyWaystonePage />);

    expect(screen.getByTestId('live-section')).toBeInTheDocument();
    expect(screen.getByText(WAYSTONE_LIMITS[0])).toBeInTheDocument();
  });

  it('shows no live section where this version lacks it, or while the switch is off', () => {
    const { unmount } = render(<PasskeyWaystonePage />);
    expect(screen.queryByTestId('live-section')).not.toBeInTheDocument();
    unmount();

    mockLiveAvailable.mockReturnValue(true);
    mockUseWalletFeature.mockReturnValue(false);
    render(<PasskeyWaystonePage />);
    expect(screen.queryByTestId('live-section')).not.toBeInTheDocument();
  });
});

describe('PasskeyWaystonePage: experimental offline demo', () => {
  const runDemo = () => fireEvent.click(within(demoSection()).getByRole('button', { name: 'Run the offline demo' }));

  it('sets the demo apart with its warning, the key types and the assumptions before any run', () => {
    render(<PasskeyWaystonePage />);

    const section = demoSection();
    expect(within(section).getByRole('heading', { level: 2, name: WAYSTONE_DEMO_TITLE })).toBeInTheDocument();
    expect(within(section).getByRole('note')).toHaveTextContent(WAYSTONE_DEMO_WARNING);
    const keyTypes = within(section).getByRole('group', { name: 'Key type' });
    expect(within(keyTypes).getByRole('radio', { name: 'secp521r1 only' })).toBeChecked();
    expect(within(keyTypes).getByRole('radio', { name: 'Hybrid: secp256k1 and secp521r1' })).not.toBeChecked();
    // The package's assumptions, English technical facts, in a block that says so.
    const assumptions = within(section).getByRole('region', {
      name: 'Assumptions of the demo (technical, in English)',
    });
    expect(within(assumptions).getByRole('list')).toHaveAttribute('lang', 'en');
    for (const assumption of ASSUMPTIONS) expect(within(assumptions).getByText(assumption)).toBeInTheDocument();
    expect(mockRunDemo).not.toHaveBeenCalled();
  });

  it.each([
    ['secp521r1', 'secp521r1 only', '67 bytes', '132 bytes'],
    ['secp256k1+secp521r1', 'Hybrid: secp256k1 and secp521r1', '100 bytes', '196 bytes'],
  ] as const)('runs the demo with the key type %s and shows its result', (keyType, label, publicKey, signature) => {
    mockRunDemo.mockImplementation((type: WaystoneDemoKeyType) => ({ kind: 'report', report: demoReport(type) }));
    render(<PasskeyWaystonePage />);

    fireEvent.click(within(demoSection()).getByRole('radio', { name: label }));
    runDemo();

    expect(mockRunDemo).toHaveBeenCalledWith(keyType, CONFIG_ON);
    expect(mockRun).not.toHaveBeenCalled();
    const result = within(demoSection()).getByRole('region', { name: 'Result of the demo' });
    expect(within(result).getAllByText(label)).toHaveLength(1);
    expect(within(result).getByText(demoReport(keyType).address)).toBeInTheDocument();
    expect(within(result).getByText(publicKey)).toBeInTheDocument();
    expect(within(result).getByText(signature)).toBeInTheDocument();
    expect(within(result).getByText('The demo verified its own signature.')).toHaveClass('text-dfxGreen-300');
    expect(within(result).getByText('Refused: flipped signature bit')).toHaveClass('text-dfxGreen-300');
    expect(within(result).getByText('Refused: other message')).toHaveClass('text-dfxGreen-300');
    expect(within(result).getByText('Nothing was broadcast.')).toBeInTheDocument();
  });

  it("offers the package's key types in its order, and one the page does not know yet by the package's name", () => {
    mockDemoKeyTypes.mockReturnValue(['secp256k1+secp521r1', 'secp521r1', 'mldsa44']);
    mockRunDemo.mockImplementation((type: string) => ({
      kind: 'report',
      report: { ...demoReport('secp521r1'), keyType: type },
    }));
    render(<PasskeyWaystonePage />);

    const radios = within(demoSection()).getAllByRole('radio');
    expect(radios.map((radio) => (radio as HTMLInputElement).value)).toEqual([
      'secp256k1+secp521r1',
      'secp521r1',
      'mldsa44',
    ]);
    expect(radios[0]).toBeChecked();
    fireEvent.click(within(demoSection()).getByRole('radio', { name: 'mldsa44' }));
    runDemo();

    expect(mockRunDemo).toHaveBeenCalledWith('mldsa44', CONFIG_ON);
    const result = within(demoSection()).getByRole('region', { name: 'Result of the demo' });
    expect(within(result).getByText('mldsa44')).toBeInTheDocument();
  });

  it('marks a failed own check and an accepted negative in red, and shows the assumptions of the run', () => {
    mockDemoAssumptions.mockReturnValue([]);
    mockRunDemo.mockReturnValue({
      kind: 'report',
      report: demoReport('secp521r1', {
        check: { valid: false, error: 'bad' },
        negatives: [{ name: 'other message', valid: true }],
        assumptions: ['Assumption of this run.'],
      }),
    });
    render(<PasskeyWaystonePage />);
    expect(
      within(demoSection()).queryByRole('region', { name: 'Assumptions of the demo (technical, in English)' }),
    ).not.toBeInTheDocument();

    runDemo();

    expect(screen.getByText('The demo could not verify its own signature.')).toHaveClass('text-dfxRedBlue-400');
    expect(screen.getByText('Accepted, which is wrong: other message')).toHaveClass('text-dfxRedBlue-400');
    expect(screen.getByText('Assumption of this run.')).toBeInTheDocument();
  });

  it.each(Object.keys(WAYSTONE_DEMO_ERROR_TEXT) as WaystoneDemoErrorCode[])(
    'shows its own sentence for the demo error %s',
    (code) => {
      mockRunDemo.mockReturnValue({ kind: 'error', code });
      render(<PasskeyWaystonePage />);

      runDemo();

      expect(within(demoSection()).getByRole('alert')).toHaveTextContent(WAYSTONE_DEMO_ERROR_TEXT[code]);
      expect(within(demoSection()).queryByRole('region', { name: 'Result of the demo' })).not.toBeInTheDocument();
    },
  );

  it('gives every demo error a sentence of its own', () => {
    const sentences = Object.values(WAYSTONE_DEMO_ERROR_TEXT);
    expect(new Set(sentences).size).toBe(sentences.length);
  });

  it('says the demo is switched off like the experiment when the package refuses it for the config', () => {
    expect(WAYSTONE_DEMO_ERROR_TEXT['waystone-feature-disabled']).toBe(
      WAYSTONE_ERROR_TEXT['waystone-feature-disabled'],
    );
  });

  it.each([
    ['off', { features: { waystoneRegtest: false } }],
    ['absent', { features: {} }],
    ['in a config without features', { families: {} }],
    ['in a config that is not loaded', undefined],
  ])('hands the demo the loaded config and shows the switched-off state when the switch is %s', (_case, config) => {
    mockLoadedConfig.mockReturnValue(config);
    // The package checks the switch in the config itself and refuses before it makes a key.
    mockRunDemo.mockImplementation((_keyType: string, given: { features?: { waystoneRegtest?: unknown } }) =>
      given?.features?.waystoneRegtest === true
        ? { kind: 'report', report: demoReport('secp521r1') }
        : { kind: 'error', code: 'waystone-feature-disabled' },
    );
    render(<PasskeyWaystonePage />);

    runDemo();

    expect(mockRunDemo).toHaveBeenCalledWith('secp521r1', config);
    expect(within(demoSection()).getByRole('alert')).toHaveTextContent(
      WAYSTONE_DEMO_ERROR_TEXT['waystone-feature-disabled'],
    );
    expect(within(demoSection()).queryByRole('region', { name: 'Result of the demo' })).not.toBeInTheDocument();
  });

  it('says that the demo is not available where this app version lacks it, with its warning, and runs nothing', () => {
    mockDemoAvailable.mockReturnValue(false);
    render(<PasskeyWaystonePage />);

    const section = demoSection();
    expect(within(section).getByRole('note')).toHaveTextContent(WAYSTONE_DEMO_WARNING);
    expect(within(section).getByRole('status')).toHaveTextContent(WAYSTONE_DEMO_ERROR_TEXT['unavailable-in-app']);
    expect(within(section).queryByRole('button', { name: 'Run the offline demo' })).not.toBeInTheDocument();
    expect(runButton()).toBeEnabled();
    expect(mockRunDemo).not.toHaveBeenCalled();
  });

  it('runs the demo also before the wallet is open, since it needs neither key nor request', () => {
    act(() => setOpenPasskey(undefined));
    mockRunDemo.mockReturnValue({ kind: 'report', report: demoReport('secp521r1') });
    render(<PasskeyWaystonePage />);

    runDemo();

    expect(within(demoSection()).getByRole('region', { name: 'Result of the demo' })).toBeInTheDocument();
    expect(mockRun).not.toHaveBeenCalled();
  });
});
