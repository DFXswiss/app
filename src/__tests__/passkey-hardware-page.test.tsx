// The hardware wallet page with wallet-api answered by a client stub and the device replaced at its transport
// (openDeviceTransport answers the connected signer of @dfx.swiss/wallet/hardware). This covers the page's own states;
// the real test of the function runs in the full-stack harness (docs/hardware-wallets.md names what it still needs).
const mockNavigate = jest.fn();
const mockOpenDevice = jest.fn();
const mockCloseDevice = jest.fn();
let mockWalletApi: Record<string, unknown> = {};

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, params?: Record<string, string>) =>
      text.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => params?.[name] ?? ''),
  }),
}));
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
// A case that looks at the session a request carries names the client of each token.
let mockApiOf: ((token: string) => Record<string, unknown>) | undefined;
jest.mock('@dfx.swiss/react', () => ({
  useWalletApi: (token: string) => (mockApiOf ? mockApiOf(token) : mockWalletApi),
}));
const mockQr = jest.fn();
jest.mock('react-qr-code', () => ({
  __esModule: true,
  default: ({ value }: { value: string }) => {
    mockQr(value);
    return <svg data-testid="qr" />;
  },
}));
// wallet-api's config, as passkey-wallet-features.ts hands it on, and the live version its events raise.
let mockManagement: 'loading' | 'on' | 'off' = 'on';
let mockDeviceAccounts = true;
let mockLive = 0;
// The live version the safety poll of the live updates raised, not an event.
let mockSafetyNet: number | undefined;
const mockLiveUpdates = jest.fn();
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({
  useWalletFeature: (name: string) => name === 'hardwareWallets' && mockDeviceAccounts,
  useWalletFeatureState: () => mockManagement,
}));
jest.mock('../components/home/wallet/passkey-live', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-live'),
  useLiveVersion: () => mockLive,
  usePasskeyLiveUpdates: (token: string | undefined) => mockLiveUpdates(token),
  liveVersionPolled: () => mockLive === mockSafetyNet,
}));
// The send view has its own tests (passkey-hardware-send.test.tsx); here only what the page hands it.
let mockSendProps: Record<string, unknown> = {};
jest.mock('../components/home/wallet/passkey-hardware-send', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => {
    mockSendProps = props;
    return <div data-testid="send-view" />;
  },
}));
jest.mock('../hardware/device-transport', () => ({
  ...jest.requireActual('../hardware/device-transport'),
  openDeviceTransport: (...args: unknown[]) => mockOpenDevice(...args),
  closeDeviceTransport: (...args: unknown[]) => mockCloseDevice(...args),
}));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import PasskeyHardwarePage, { DEVICE_WAITING, REMOVE_PENDING } from '../components/home/wallet/passkey-hardware-page';
import {
  HARDWARE_NOT_AVAILABLE,
  HARDWARE_OFFLINE,
  RECEIVE_ADDRESS_CAP,
  RECEIVE_ADDRESS_MOVED,
  RECEIVE_SCANNING,
  SEND_NOT_AVAILABLE,
  SEND_WITHDRAWN,
  type HardwareWalletEntry,
} from '../components/home/wallet/passkey-hardware-api';
import {
  EARLIER_REQUEST_AFTER_MS,
  resetRequestGivenUp,
  type ConnectedDevice,
} from '../components/home/wallet/passkey-hardware-devices';
import { LOST_LIVE_EVENT } from '../components/home/wallet/passkey-live';
import { sendGlassCode } from '../components/home/wallet/passkey-send-views';
import { setOpenPasskey, updateOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { takeSettingsAsk } from '../components/home/wallet/passkey-settings-return';
import { DEVICE_ERROR_TEXT, DeviceTransportError } from '../hardware/device-transport';
import type { DeviceSigner } from '../hardware/hardware-signer';
import type { PlatformNavigator } from '../hardware/platform-support';

// Send needs IndexedDB, which jsdom does not have. `fake-indexeddb` runs its steps with setImmediate; as microtasks they
// are done when `act` ends.
const setImmediate = (step: () => void) => void Promise.resolve().then(step);
Object.assign(globalThis, { indexedDB: new IDBFactory(), IDBKeyRange, setImmediate });

const CHROME: PlatformNavigator = {
  userAgent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  hid: {},
  usb: {},
};
const SAFARI: PlatformNavigator = {
  userAgent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
};
const ANDROID_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const XPUB =
  'xpub6CatWdiZiodmUeTDp8LT5or8nmbKNcuyvz7WyksVFkKB4RHwCD3XyuvPEbvqAQY3rAPshWcMLoP2fMFMKHPJ4ZeZXYVUhLv1VMrjPC7PW6V';
const ADDRESS = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
// The private master key of the BIP-32 test vector 1 (public test data, no funds).
const XPRV =
  'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi';

const CONNECTING = 'Unlock your device, open the Bitcoin app and confirm on the device.';
const LEDGER_STEPS = [
  'Connect your Ledger with your computer',
  'Unlock your Ledger with its PIN',
  'Open the Bitcoin app on your Ledger',
  'Click on "Connect with USB" and choose your Ledger in the browser window',
  'Confirm on your Ledger when it asks you to',
];
const TREZOR_STEPS = [
  'Connect your Trezor with your computer',
  'Click on "Connect with USB"',
  'Follow the steps in Trezor Suite (desktop app, or Suite Web in a Chromium browser such as Chrome)',
  'Confirm on your Trezor when it asks you to',
];
const BITBOX_STEPS = [
  'Connect your BitBox02 with your computer',
  'Click on "Connect with USB" and choose your BitBox02 in the browser window',
  'Enter your password on your BitBox',
  'Confirm the pairing code',
];
const BITBOX_PAIRING_STEPS = [
  'Check that the pairing code below matches the one displayed on your BitBox',
  'Confirm the pairing code on your BitBox',
];

function session(network: OpenPasskey['bitcoinNetwork'] = 'mainnet', token = 'token'): OpenPasskey {
  return { token, bitcoinNetwork: network };
}

function wallet(patch: Partial<HardwareWalletEntry> = {}): HardwareWalletEntry {
  return {
    id: 'w1',
    kind: 'xpub',
    blockchains: ['Bitcoin'],
    watchOnly: true,
    spendableScriptTypes: [],
    syncState: 'synced',
    descriptor: `wpkh([f23a9c01/84h/0h/0h]${XPUB}/<0;1>/*)`,
    addresses: [
      { blockchain: 'Bitcoin', address: 'bc1qchange', chain: 1, index: 0, syncing: false },
      { blockchain: 'Bitcoin', address: ADDRESS, chain: 0, index: 0, syncing: false },
    ],
    ...patch,
  };
}

// An account whose key is confirmed, as wallet-api answers it: its BitBox02 can send.
function sending(patch: Partial<HardwareWalletEntry> = {}): HardwareWalletEntry {
  return wallet({ watchOnly: false, device: { bound: true }, spendableScriptTypes: ['wpkh'], ...patch });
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

// The account key with its origin as the package's `originKey()` writes it.
const ORIGIN_KEY = `[f23a9c01/84'/0'/0']${XPUB}`;

// A connected signer of @dfx.swiss/wallet/hardware as openDeviceTransport answers it: `account()` is the public
// account the device answered on connect, `showAddress` what the device showed after the package compared it.
interface FakeSigner {
  connect: jest.Mock;
  account: jest.Mock;
  showAddress: jest.Mock;
  signPsbt: jest.Mock;
  signKeyProof?: jest.Mock;
  disconnect: jest.Mock;
}

function signer(answer: string | null = ORIGIN_KEY): FakeSigner & DeviceSigner {
  const fake: FakeSigner = {
    connect: jest.fn(),
    account: jest.fn(() => (answer === null ? undefined : { originKey: () => answer })),
    showAddress: jest.fn().mockResolvedValue(ADDRESS),
    signPsbt: jest.fn(),
    disconnect: jest.fn(),
  };
  return fake as unknown as FakeSigner & DeviceSigner;
}

// A BitBox02 signer also signs wallet-api's proof request.
function bitbox(answer: string | null = ORIGIN_KEY): FakeSigner & DeviceSigner {
  return Object.assign(signer(answer), { signKeyProof: jest.fn().mockResolvedValue('signature') });
}

let opened = signer();

const BALANCE = { confirmed: 150_000, unconfirmed: 50_000, total: 200_000 };
const ACCOUNT_NAME = 'Bitcoin account f23a9c01';

function accounts(): HTMLElement {
  return screen.getByRole('region', { name: 'Your hardware wallet accounts' });
}

async function openAccount(): Promise<void> {
  await screen.findByRole('region', { name: 'Your hardware wallet accounts' });
  await act(async () => fireEvent.click(within(accounts()).getAllByRole('button')[0]));
}

async function click(name: string): Promise<void> {
  await act(async () => fireEvent.click(screen.getByRole('button', { name })));
}

// The page with a live update of wallet-api: a new element, so the changed live version reaches it.
const live = () => <PasskeyHardwarePage platform={CHROME} policy={undefined} />;

async function liveUpdate(view: ReturnType<typeof render>): Promise<void> {
  mockLive += 1;
  await act(async () => view.rerender(live()));
}

function goOffline(offline: boolean): void {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: !offline });
  act(() => {
    window.dispatchEvent(new Event(offline ? 'offline' : 'online'));
  });
}

// The two steps of the page: the device selection, then the guide of the chosen device.
function devices(): HTMLElement {
  return screen.getByRole('group', { name: 'Devices' });
}

function deviceChoice(name: string): HTMLElement {
  return within(devices()).getByRole('button', { name: new RegExp(`^${name}`) });
}

function choose(name: string): HTMLElement {
  fireEvent.click(deviceChoice(name));
  return guideOf(name);
}

function guideOf(name: string): HTMLElement {
  return screen.getByRole('region', { name: `Connect your ${name}` });
}

function steps(guide: HTMLElement): (string | null)[] {
  return within(within(guide).getByRole('list', { name: 'Steps' }))
    .getAllByRole('listitem')
    .map((step) => step.textContent);
}

function back(): void {
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
}

// Chooses the device and connects it; the connect has ended when this returns.
async function connectDevice(name: string): Promise<HTMLElement> {
  const guide = choose(name);
  await act(async () => fireEvent.click(within(guide).getByRole('button', { name: 'Connect with USB' })));
  return guide;
}

// Chooses the device and starts its connect, which goes on.
function startConnect(name: string): HTMLElement {
  const guide = choose(name);
  fireEvent.click(within(guide).getByRole('button', { name: 'Connect with USB' }));
  return guide;
}

describe('PasskeyHardwarePage', () => {
  let getWallets: jest.Mock;
  let createXpubWallet: jest.Mock;
  let getBitcoinAccount: jest.Mock;
  let getWalletDeviceChallenge: jest.Mock;
  let bindWalletDevice: jest.Mock;
  let deleteWallet: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    getWallets = jest.fn().mockResolvedValue({ items: [] });
    createXpubWallet = jest.fn().mockResolvedValue(wallet());
    getBitcoinAccount = jest.fn().mockResolvedValue({ balance: BALANCE, history: [], historyComplete: true });
    getWalletDeviceChallenge = jest.fn().mockResolvedValue({ challengeId: 'c1', message: 'proof request' });
    bindWalletDevice = jest.fn().mockResolvedValue(sending());
    deleteWallet = jest.fn().mockResolvedValue(undefined);
    mockWalletApi = {
      getWallets,
      createXpubWallet,
      getBitcoinAccount,
      getWalletDeviceChallenge,
      bindWalletDevice,
      deleteWallet,
    };
    mockApiOf = undefined;
    mockManagement = 'on';
    mockDeviceAccounts = true;
    mockLive = 0;
    mockSafetyNet = undefined;
    mockSendProps = {};
    resetRequestGivenUp();
    opened = signer();
    mockOpenDevice.mockImplementation(async () => opened);
    mockCloseDevice.mockResolvedValue(undefined);
    setOpenPasskey(undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  });

  afterAll(() => {
    setOpenPasskey(undefined);
  });

  it('starts with the device selection in the wallet selection design, with the logo of each device', async () => {
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);

    expect(screen.getByRole('region', { name: 'Choose your hardware wallet' })).toBeInTheDocument();
    const group = devices();
    expect(group).toHaveClass('dfx-wallet-auth-choices');
    const choices = within(group).getAllByRole('button');
    expect(choices.map((choice) => choice.textContent)).toEqual(['Ledger›', 'Trezor›', 'BitBox02›']);
    expect(choices.map((choice) => choice.getAttribute('data-hardware-device'))).toEqual([
      'ledger',
      'trezor',
      'bitbox02',
    ]);
    expect(choices.map((choice) => choice.querySelector('img')?.getAttribute('src'))).toEqual([
      '/images/wallets/ledger.svg',
      '/images/wallets/trezor.svg',
      '/images/wallets/bitbox.svg',
    ]);
    // Nothing connects from the selection, and no guide shows before a device is chosen.
    expect(screen.queryByRole('button', { name: 'Connect with USB' })).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Steps' })).not.toBeInTheDocument();
    expect(mockOpenDevice).not.toHaveBeenCalled();
    await waitFor(() => expect(getWallets).toHaveBeenCalled());
  });

  it.each([
    ['Ledger', LEDGER_STEPS, '/images/wallets/ledger.svg'],
    ['Trezor', TREZOR_STEPS, '/images/wallets/trezor.svg'],
    ['BitBox02', BITBOX_STEPS, '/images/wallets/bitbox.svg'],
  ])('guides through connecting a %s after it is chosen', async (name, expected, logo) => {
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());

    const guide = choose(name);
    expect(steps(guide)).toEqual(expected);
    expect(guide.querySelector('img')).toHaveAttribute('src', logo);
    expect(within(guide).getByRole('button', { name: 'Connect with USB' })).toBeEnabled();
    // The selection gives way to the guide, and its heading takes the focus.
    expect(screen.queryByRole('group', { name: 'Devices' })).not.toBeInTheDocument();
    expect(within(guide).getByRole('heading', { name: `Connect your ${name}` })).toHaveFocus();
  });

  it('returns from the guide to the selection with Back, and leaves the page with Back from the selection', async () => {
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());

    choose('Trezor');
    back();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'Connect your Trezor' })).not.toBeInTheDocument();
    // The keyboard is back on the device the visitor left.
    expect(deviceChoice('Trezor')).toHaveFocus();
    expect(steps(choose('BitBox02'))).toEqual(BITBOX_STEPS);
    back();
    expect(deviceChoice('BitBox02')).toHaveFocus();

    back();
    expect(mockNavigate.mock.calls).toEqual([['/wallet']]);
  });

  it('asks to open the wallet first while no passkey is open, and guides without a connect button', () => {
    render(<PasskeyHardwarePage platform={CHROME} />);

    expect(screen.getByText('Open your wallet first to add a hardware wallet.')).toBeInTheDocument();
    // The devices this browser reaches are offered, but nothing connects before the wallet is open.
    expect(within(devices()).getAllByRole('button')).toHaveLength(3);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    const guide = choose('Ledger');
    expect(steps(guide)).toEqual(LEDGER_STEPS);
    expect(within(guide).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('Open your wallet first to add a hardware wallet.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open wallet' }));
    back();
    back();
    expect(mockNavigate.mock.calls).toEqual([['/wallet'], ['/wallet']]);
    expect(getWallets).not.toHaveBeenCalled();
  });

  it('names a device this browser cannot reach in the selection and explains it in the guide', async () => {
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={SAFARI} />);

    expect(within(devices()).getAllByText('Not available in this browser')).toHaveLength(3);
    for (const name of ['Ledger', 'Trezor', 'BitBox02']) {
      const guide = choose(name);
      expect(guide).toHaveTextContent(
        'Safari cannot connect to a hardware wallet. Open the wallet in Chrome, Edge or Brave.',
      );
      expect(within(guide).queryByRole('list', { name: 'Steps' })).not.toBeInTheDocument();
      expect(within(guide).queryByRole('button')).not.toBeInTheDocument();
      back();
    }
    await waitFor(() => expect(getWallets).toHaveBeenCalled());
  });

  it('reads the browser itself when no platform is given', async () => {
    setOpenPasskey(session());
    render(<PasskeyHardwarePage />);

    // jsdom has neither WebHID nor WebUSB.
    expect(within(devices()).getAllByText('Not available in this browser')).toHaveLength(3);
    expect(choose('Trezor')).toHaveTextContent(
      'This browser cannot connect to this device. Open the wallet in a current version of Chrome, Edge or Brave.',
    );
    await waitFor(() => expect(getWallets).toHaveBeenCalled());
  });

  it('offers no device and asks wallet-api for nothing until its config names the wallet management', () => {
    setOpenPasskey(session());
    mockManagement = 'loading';
    const { rerender } = render(<PasskeyHardwarePage platform={CHROME} />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    mockManagement = 'off';
    rerender(<PasskeyHardwarePage platform={SAFARI} />);
    expect(screen.getByRole('status')).toHaveTextContent(HARDWARE_NOT_AVAILABLE);
    expect(screen.queryByRole('group', { name: 'Devices' })).not.toBeInTheDocument();
    expect(getWallets).not.toHaveBeenCalled();
    back();
    expect(mockNavigate.mock.calls).toEqual([['/wallet']]);
  });

  it('follows the live updates of the open session', async () => {
    setOpenPasskey(session());
    const { rerender } = render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(1));
    expect(mockLiveUpdates).toHaveBeenLastCalledWith('token');
    mockLive = 1;
    await act(async () => rerender(<PasskeyHardwarePage platform={CHROME} policy={undefined} />));
    expect(getWallets).toHaveBeenCalledTimes(2);
  });

  it('shows nothing of the accounts offline, and loads them again once the internet is back', async () => {
    getWallets.mockResolvedValue({ items: [wallet()] });
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await connectDevice('Ledger');
    expect(screen.getByTestId('hardware-balance')).toBeInTheDocument();
    const reads = getWallets.mock.calls.length;

    goOffline(true);
    expect(screen.getByRole('status')).toHaveTextContent(HARDWARE_OFFLINE);
    expect(screen.queryByTestId('hardware-balance')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('f23a9c01');
    // No device stays held without the internet.
    expect(mockCloseDevice.mock.calls).toEqual([[opened]]);

    await act(async () => goOffline(false));
    expect(getWallets).toHaveBeenCalledTimes(reads + 1);
  });

  it('lists the device accounts wallet-api answers for the open network, with their state', async () => {
    getWallets.mockResolvedValue({
      items: [wallet(), wallet({ id: 'w2', descriptor: null, syncState: 'syncing', addresses: [] })],
    });
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);

    await screen.findByRole('region', { name: 'Your hardware wallet accounts' });
    // wallet-api filters the list: only the xpub wallets of the open network are asked for, and shown as answered.
    expect(getWallets).toHaveBeenCalledWith({ kind: 'xpub', blockchain: 'Bitcoin' });
    expect(
      within(accounts())
        .getAllByRole('button')
        .map((item) => [item.textContent, item.getAttribute('data-hardware-account')]),
    ).toEqual([
      [`${ACCOUNT_NAME}Up to date`, 'w1'],
      ['Bitcoin accountStill loading this account', 'w2'],
    ]);
    // Only an opened account asks for its balance.
    expect(getBitcoinAccount).not.toHaveBeenCalled();
  });

  it('opens an account with its balance, and returns to the list', async () => {
    getWallets.mockResolvedValue({ items: [wallet()] });
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await openAccount();
    expect(screen.getByRole('heading', { name: ACCOUNT_NAME })).toBeInTheDocument();
    expect(getBitcoinAccount).toHaveBeenCalledWith('Bitcoin', { importId: 'w1' });
    expect(screen.getByTestId('hardware-balance')).toHaveTextContent('0.002');
    // Watch-only: it receives and is removed, and says nothing of a device it does not have.
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm with your BitBox02' })).not.toBeInTheDocument();
    back();
    expect(accounts()).toBeInTheDocument();
  });

  it('says when the accounts could not be loaded, keeps the ones it had and loads them again on an event', async () => {
    getWallets.mockRejectedValueOnce(new Error('500'));
    setOpenPasskey(session());
    const view = render(live());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your hardware wallet accounts could not be loaded. Try again later.',
    );
    getWallets.mockResolvedValueOnce({ items: [wallet()] });
    await liveUpdate(view);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(accounts()).toBeInTheDocument();
    getWallets.mockRejectedValueOnce(new Error('500'));
    await liveUpdate(view);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(accounts()).toBeInTheDocument();
  });

  // The event that started the read is not announced again: its delivery is repeated until it arrives.
  it('repeats a failed read of the accounts and of an account by itself, with a growing pause, until one succeeds', async () => {
    const pass = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
    getWallets.mockResolvedValue({ items: [wallet()] });
    setOpenPasskey(session());
    const view = render(live());
    await openAccount();
    jest.useFakeTimers();
    getWallets.mockRejectedValue(new Error('500'));
    getBitcoinAccount.mockRejectedValue(new Error('500'));
    getWallets.mockClear();
    getBitcoinAccount.mockClear();
    await liveUpdate(view);
    expect(screen.getByTestId('hardware-balance')).toHaveTextContent('0.002');
    for (const [pause, reads] of [
      [1_000, 2],
      [2_000, 3],
      [4_000, 4],
      [8_000, 5],
      [16_000, 6],
      [30_000, 7],
      [30_000, 8],
    ]) {
      await pass(pause - 1);
      expect(getBitcoinAccount).toHaveBeenCalledTimes(reads - 1);
      await pass(1);
      expect(getBitcoinAccount).toHaveBeenCalledTimes(reads);
      expect(getWallets).toHaveBeenCalledTimes(reads);
    }
    getWallets.mockResolvedValue({ items: [wallet()] });
    getBitcoinAccount.mockResolvedValue(totalOf(300_000));
    await pass(30_000);
    expect(screen.getByTestId('hardware-balance')).toHaveTextContent('0.003');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await pass(300_000);
    expect(getBitcoinAccount).toHaveBeenCalledTimes(9);
    expect(getWallets).toHaveBeenCalledTimes(9);
  });

  it.each<[string, unknown, (view: ReturnType<typeof render>) => void]>([
    ['the session has ended', Object.assign(new Error('401'), { statusCode: 401 }), () => undefined],
    ['the internet is lost', new Error('500'), () => goOffline(true)],
    ['the page is left', new Error('500'), (view) => view.unmount()],
  ])('repeats no failed read when %s', async (_name, error, happen) => {
    jest.useFakeTimers();
    getWallets.mockRejectedValue(error);
    setOpenPasskey(session());
    const view = render(live());
    await act(async () => undefined);
    happen(view);
    await act(async () => void jest.advanceTimersByTime(300_000));
    expect(getWallets).toHaveBeenCalledTimes(1);
  });

  it('shows no answer of an earlier session and none that a later one overtook', async () => {
    const answer = deferred<{ items: HardwareWalletEntry[] }>();
    const failed = deferred<{ items: HardwareWalletEntry[] }>();
    const slow = deferred<{ items: HardwareWalletEntry[] }>();
    const slowFailure = deferred<{ items: HardwareWalletEntry[] }>();
    getWallets
      .mockReturnValueOnce(answer.promise)
      .mockReturnValueOnce(failed.promise)
      .mockReturnValueOnce(slow.promise)
      .mockReturnValueOnce(slowFailure.promise)
      .mockResolvedValue({ items: [] });
    setOpenPasskey(session());
    const view = render(live());
    await act(async () => setOpenPasskey(session('mainnet', 'other')));
    await act(async () => setOpenPasskey(session('mainnet', 'third')));
    await liveUpdate(view);
    await liveUpdate(view);
    expect(getWallets).toHaveBeenCalledTimes(5);
    await act(async () => {
      answer.resolve({ items: [wallet()] });
      failed.reject(new Error('late'));
      slow.resolve({ items: [wallet()] });
      slowFailure.reject(new Error('slow'));
    });
    expect(screen.queryByRole('region', { name: 'Your hardware wallet accounts' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps the balance beside the reason of a failed read, and says when an account has too many addresses', async () => {
    getWallets.mockResolvedValue({ items: [wallet()] });
    setOpenPasskey(session());
    const view = render(live());
    getBitcoinAccount.mockRejectedValueOnce(Object.assign(new Error('x'), { statusCode: 0 }));
    await openAccount();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByTestId('hardware-balance')).not.toBeInTheDocument();
    await liveUpdate(view);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    getBitcoinAccount.mockRejectedValueOnce(new Error('x'));
    await liveUpdate(view);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByTestId('hardware-balance')).toBeInTheDocument();

    getBitcoinAccount.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'TooManyAddresses' }));
    await liveUpdate(view);
    expect(screen.getByText(RECEIVE_ADDRESS_CAP)).toBeInTheDocument();
    expect(screen.queryByTestId('hardware-balance')).not.toBeInTheDocument();
  });

  const totalOf = (total: number) => ({ balance: { ...BALANCE, total }, history: [], historyComplete: true });
  it.each<[string, (late: ReturnType<typeof deferred>) => void]>([
    ['answers', (late) => late.resolve(totalOf(900_000))],
    ['fails', (late) => late.reject(new Error('x'))],
  ])('keeps the balance of the later request when the earlier one %s after it', async (_name, answer) => {
    getWallets.mockResolvedValue({ items: [wallet()] });
    setOpenPasskey(session());
    const view = render(live());
    await openAccount();
    const earlier = deferred<unknown>();
    const later = deferred<unknown>();
    getBitcoinAccount.mockReturnValueOnce(earlier.promise).mockReturnValueOnce(later.promise);
    await liveUpdate(view);
    await liveUpdate(view);
    await act(async () => later.resolve(totalOf(300_000)));
    expect(screen.getByTestId('hardware-balance')).toHaveTextContent('0.003');
    await act(async () => answer(earlier));
    expect(screen.getByTestId('hardware-balance')).toHaveTextContent('0.003');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // The page says while a read runs that the visitor waits for.
  describe('a read the visitor waits for', () => {
    const LOAD_FAILED = 'Your hardware wallet accounts could not be loaded. Try again later.';
    const SCANNED = () => wallet({ receive: null, receiveMissing: 'scanning' });
    type Answer = ReturnType<typeof deferred<{ items: HardwareWalletEntry[] }>>;

    // wallet-api has no call that compares a Bitcoin account with the node anew, so no view offers a reload.
    function expectNoReload(): void {
      expect(screen.queryByRole('button', { name: /reload/i })).not.toBeInTheDocument();
    }

    function expectReading(): void {
      expect(screen.getByTestId('hardware-reading')).toHaveAttribute('role', 'status');
      expect(screen.getByTestId('hardware-reading')).toHaveTextContent('Loading…');
      expectNoReload();
    }

    function expectRead(): void {
      expect(screen.queryByTestId('hardware-reading')).not.toBeInTheDocument();
      expectNoReload();
    }

    // Opens Receive with the answer of the list held back: every opening reads the address.
    async function hold(): Promise<Answer> {
      const answer: Answer = deferred();
      getWallets.mockReturnValueOnce(answer.promise);
      await click('Receive');
      expectReading();
      return answer;
    }

    it.each<[string, () => HardwareWalletEntry]>([
      ['an account', () => wallet()],
      ['an account that is scanned', SCANNED],
    ])('is the one that opening Receive of %s starts, until its answer or its failure', async (_name, item) => {
      getWallets.mockResolvedValue({ items: [item()] });
      setOpenPasskey(session());
      render(live());
      await screen.findByRole('region', { name: 'Your hardware wallet accounts' });
      expectRead();
      await openAccount();
      expectRead();

      const failing = await hold();
      await act(async () => failing.reject(new Error('500')));
      expectRead();
      expect(screen.getByRole('alert')).toHaveTextContent(LOAD_FAILED);

      // The sentence of the failure before goes with the next read, which the overview shows as well.
      back();
      const answering = await hold();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      back();
      expectReading();
      await act(async () => answering.resolve({ items: [item()] }));
      expectRead();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    // The end of an action of this page reads the balance again.
    it('is the one after a payment: shown on the overview until the balance is in, or its failure', async () => {
      getWallets.mockResolvedValue({ items: [sending()] });
      setOpenPasskey(session());
      render(live());
      await openAccount();
      const afterPayment = async (answer: ReturnType<typeof deferred<unknown>>) => {
        getBitcoinAccount.mockReturnValueOnce(answer.promise);
        await click('Send');
        await act(async () => {
          (mockSendProps.onSubmitted as () => void)();
          (mockSendProps.onDone as () => void)();
        });
        expectReading();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByTestId('hardware-balance')).toBeInTheDocument();
      };
      const failing = deferred<unknown>();
      await afterPayment(failing);
      await act(async () => failing.reject(new Error('x')));
      expectRead();
      expect(screen.getByRole('alert')).toBeInTheDocument();

      // The sentence of the failure before goes with the next read.
      const answering = deferred<unknown>();
      await afterPayment(answering);
      await act(async () => answering.resolve(totalOf(300_000)));
      expectRead();
      expect(screen.getByTestId('hardware-balance')).toHaveTextContent('0.003');
    });

    it('says one sentence on the overview when the list and the balance both fail', async () => {
      getWallets.mockResolvedValue({ items: [wallet()] });
      setOpenPasskey(session());
      const view = render(live());
      await openAccount();
      getWallets.mockRejectedValueOnce(new Error('500'));
      getBitcoinAccount.mockRejectedValueOnce(new Error('x'));
      await liveUpdate(view);
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.queryByText(LOAD_FAILED)).not.toBeInTheDocument();
    });

    it('is the first one of the accounts and of an account, which its balance says', async () => {
      const first: Answer = deferred();
      getWallets.mockReturnValueOnce(first.promise);
      setOpenPasskey(session());
      render(live());
      expectReading();
      await act(async () => first.resolve({ items: [wallet()] }));
      expectRead();

      const balance = deferred<unknown>();
      getBitcoinAccount.mockReturnValueOnce(balance.promise);
      await openAccount();
      expect(screen.getAllByText('Loading…')).toHaveLength(1);
      await act(async () => balance.resolve(totalOf(300_000)));
      expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
      expectRead();
    });

    it('is none that a live update starts', async () => {
      getWallets.mockResolvedValue({ items: [SCANNED()] });
      setOpenPasskey(session());
      const view = render(live());
      await openAccount();
      await click('Receive');
      getWallets.mockReturnValueOnce(new Promise(() => undefined));
      await liveUpdate(view);
      expectRead();
    });
  });

  // The hard rule on events (CONTRIBUTING.md, point 6): a change only the safety poll finds is a lost event.
  describe('what the safety poll of the live updates finds', () => {
    const ACCOUNT = { balance: BALANCE, history: [], historyComplete: true };
    const later = (confirmations: number, tipHeight: number) => ({
      ...ACCOUNT,
      history: [{ txid: 'aa', confirmed: true, confirmations, netAmount: 1000, direction: 'incoming' }],
      tipHeight,
    });
    let logged: jest.SpyInstance;
    beforeEach(() => {
      logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      getWallets.mockResolvedValue({ items: [wallet()] });
      setOpenPasskey(session());
    });
    afterEach(() => logged.mockRestore());

    async function safetyNet(view: ReturnType<typeof render>): Promise<void> {
      mockSafetyNet = mockLive + 1;
      await liveUpdate(view);
    }

    it('is shown, and a change of the account is logged once, without its data', async () => {
      const view = render(live());
      await openAccount();
      await safetyNet(view);
      expect(logged).not.toHaveBeenCalled();

      getBitcoinAccount.mockResolvedValue({ ...ACCOUNT, balance: { ...BALANCE, total: 300_000 } });
      await safetyNet(view);
      expect(screen.getByTestId('hardware-balance')).toHaveTextContent('0.003');
      expect(logged.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
      await safetyNet(view);
      expect(logged).toHaveBeenCalledTimes(1);
    });

    it('is shown on Receive, and a change of the address is logged once', async () => {
      const view = render(live());
      await openAccount();
      await click('Receive');
      // The second address of the account of BIP-84's test vectors (public test data, no funds).
      const next = 'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g';
      getWallets.mockResolvedValue({
        items: [
          wallet({
            receive: { index: 1, address: next },
            addresses: [{ blockchain: 'Bitcoin', address: ADDRESS, chain: 0, index: 0, syncing: false, used: true }],
          }),
        ],
      });
      await safetyNet(view);
      expect(mockQr).toHaveBeenLastCalledWith(expect.stringContaining(next));
      expect(logged.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
    });

    it('is no defect where only the chain went on', async () => {
      getBitcoinAccount.mockResolvedValue(later(1, 100));
      const view = render(live());
      await openAccount();
      getBitcoinAccount.mockResolvedValue(later(2, 101));
      await safetyNet(view);
      expect(getBitcoinAccount).toHaveBeenCalledTimes(2);
      expect(logged).not.toHaveBeenCalled();
    });

    it('is not what an event, or an action of this page after it, finds', async () => {
      const view = render(live());
      await openAccount();
      getBitcoinAccount.mockResolvedValue({ ...ACCOUNT, balance: { ...BALANCE, total: 300_000 } });
      await liveUpdate(view);
      await safetyNet(view);
      // Receive reads the list again, in the live version the safety net raised last.
      getWallets.mockResolvedValue({ items: [wallet({ syncState: 'syncing' })] });
      await click('Receive');
      expect(getWallets).toHaveBeenCalledTimes(4);
      expect(logged).not.toHaveBeenCalled();
    });

    it('is not what an event announced whose read failed', async () => {
      const view = render(live());
      await openAccount();
      getBitcoinAccount.mockRejectedValueOnce(new Error('500'));
      await liveUpdate(view);
      getBitcoinAccount.mockResolvedValue({ ...ACCOUNT, balance: { ...BALANCE, total: 300_000 } });
      await safetyNet(view);
      expect(screen.getByTestId('hardware-balance')).toHaveTextContent('0.003');
      expect(logged).not.toHaveBeenCalled();
      // That answer is the one the next comparison starts from.
      getBitcoinAccount.mockResolvedValue({ ...ACCOUNT, balance: { ...BALANCE, total: 400_000 } });
      await safetyNet(view);
      expect(logged.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
    });
  });

  // Events may start the next read before the last one is answered: every answer still counts.
  it('shows every answer of a stream that never rests', async () => {
    getWallets.mockResolvedValue({ items: [wallet()] });
    setOpenPasskey(session());
    const view = render(live());
    await openAccount();
    const balances = [deferred<unknown>(), deferred<unknown>(), deferred<unknown>()];
    const lists = balances.map(() => deferred<{ items: HardwareWalletEntry[] }>());
    balances.forEach(({ promise }) => getBitcoinAccount.mockReturnValueOnce(promise));
    lists.forEach(({ promise }) => getWallets.mockReturnValueOnce(promise));
    await liveUpdate(view);
    await liveUpdate(view);
    await act(async () => {
      balances[0].resolve(totalOf(300_000));
      lists[0].resolve({ items: [sending()] });
    });
    expect(screen.getByTestId('hardware-balance')).toHaveTextContent('0.003');
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
    await liveUpdate(view);
    await act(async () => {
      balances[1].resolve(totalOf(400_000));
      lists[1].resolve({ items: [wallet()] });
    });
    expect(screen.getByTestId('hardware-balance')).toHaveTextContent('0.004');
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
  });

  it('shows no balance of a session that was left meanwhile, or of another account', async () => {
    const late = deferred<unknown>();
    getWallets.mockResolvedValue({ items: [wallet(), wallet({ id: 'w2' })] });
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await openAccount();
    back();
    getBitcoinAccount.mockReturnValueOnce(late.promise);
    await act(async () => fireEvent.click(within(accounts()).getAllByRole('button')[1]));
    expect(screen.queryByTestId('hardware-balance')).not.toBeInTheDocument();
    await act(async () => setOpenPasskey(session('mainnet', 'other')));
    await act(async () => late.resolve({ balance: BALANCE, history: [], historyComplete: true }));
    expect(screen.queryByTestId('hardware-balance')).not.toBeInTheDocument();
  });

  it('connects a device, registers its account key with wallet-api and checks the address on the device', async () => {
    const device = opened;
    getWallets.mockResolvedValueOnce({ items: [] }).mockResolvedValue({ items: [wallet()] });
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(1));

    const connecting = deferred<typeof opened>();
    mockOpenDevice.mockReturnValueOnce(connecting.promise);
    const ledger = startConnect('Ledger');
    expect(within(ledger).getByRole('status')).toHaveTextContent(CONNECTING);
    expect(within(ledger).getByRole('button', { name: 'Connect with USB' })).toBeDisabled();
    // The guide cannot be left while the device connects.
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    await act(async () => connecting.resolve(opened));

    expect(mockOpenDevice).toHaveBeenCalledWith(
      'ledger',
      'webhid',
      expect.objectContaining({ bitcoinNetwork: 'mainnet', env: 'loc' }),
    );
    expect(createXpubWallet).toHaveBeenCalledWith({
      blockchain: 'Bitcoin',
      extendedKey: ORIGIN_KEY,
      scriptType: 'wpkh',
    });
    // The registration is sent without a read of the list before it; the list is read again after it.
    expect(getWallets).toHaveBeenCalledTimes(2);
    expect(getWallets.mock.invocationCallOrder[1]).toBeGreaterThan(createXpubWallet.mock.invocationCallOrder[0]);
    // The connect ends in the account, which names its device; a Ledger proves no key.
    expect(screen.getByRole('heading', { name: ACCOUNT_NAME })).toBeInTheDocument();
    expect(
      screen.getByText('Your Ledger is connected. Check the address on the device before you use it.'),
    ).toBeInTheDocument();
    expect(getWalletDeviceChallenge).not.toHaveBeenCalled();
    expect(mockCloseDevice).not.toHaveBeenCalled();

    await click('Receive');
    expect(screen.getByTestId('passkey-receive-address')).toHaveTextContent(ADDRESS.slice(-4));
    const checking = deferred<string>();
    device.showAddress.mockReturnValueOnce(checking.promise);
    fireEvent.click(screen.getByRole('button', { name: 'Check the address on the device' }));
    expect(screen.getByText('Compare the address on the device with the one shown here.')).toBeInTheDocument();
    await act(async () => checking.resolve(ADDRESS));
    expect(device.showAddress).toHaveBeenCalledWith(0, 0);
    expect(screen.getByText('The device shows the same address.')).toBeInTheDocument();

    // The package compares what the device showed with the address the account derives and refuses another one.
    device.showAddress.mockRejectedValueOnce(
      Object.assign(new Error('another address'), { code: 'hardware-address-mismatch' }),
    );
    await click('Check the address on the device');
    expect(screen.getByRole('alert')).toHaveTextContent('The device shows another address. Do not use this address.');

    // The account derives another address than wallet-api answered.
    device.showAddress.mockResolvedValueOnce('bc1qsomethingelse');
    await click('Check the address on the device');
    expect(screen.getByRole('alert')).toHaveTextContent('The device shows another address. Do not use this address.');

    device.showAddress.mockRejectedValueOnce(Object.assign(new Error('closed'), { code: 'hardware-cancelled' }));
    await click('Check the address on the device');
    // A check that failed leaves the warning of the answer before standing.
    expect(screen.getAllByRole('alert').map((note) => note.textContent)).toEqual([
      'The device shows another address. Do not use this address.',
      'No device was selected. Connect your device and try again.',
    ]);
    back();
    expect(screen.getByRole('heading', { name: ACCOUNT_NAME })).toBeInTheDocument();
  });

  // wallet-api decides whether an account key is registered already: the page sends it and shows the refusal of a key it
  // holds in another form (the passkey wallet, an imported seed, an xpub wallet with another descriptor).
  it('sends an account wallet-api holds in another form and shows its refusal, on a test network', async () => {
    createXpubWallet.mockRejectedValue({ statusCode: 409, code: 'DescriptorRegisteredInAccount' });
    setOpenPasskey(session('testnet4'));
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(1));

    const trezor = await connectDevice('Trezor');

    expect(mockOpenDevice).toHaveBeenCalledWith(
      'trezor',
      'webusb',
      expect.objectContaining({ bitcoinNetwork: 'testnet4' }),
    );
    expect(createXpubWallet).toHaveBeenCalledWith({
      blockchain: 'BitcoinTestnet4',
      extendedKey: ORIGIN_KEY,
      scriptType: 'wpkh',
    });
    expect(within(trezor).getByRole('alert')).toHaveTextContent('This account is already in your wallet.');
    expect(mockCloseDevice).toHaveBeenCalledWith(opened);
    expect(getWallets).toHaveBeenCalledTimes(1);
    expect(getWallets).toHaveBeenCalledWith({ kind: 'xpub', blockchain: 'BitcoinTestnet4' });
    // The error belongs to that attempt: it is gone with the guide.
    back();
    expect(within(choose('Ledger')).queryByRole('alert')).not.toBeInTheDocument();
  });

  // A device registered before (another visit, a reload): wallet-api answers its existing xpub wallet (200,
  // wallet-api#117), the page keeps the device for that wallet and checks the address on it.
  it('connects a device registered before to the existing wallet wallet-api answers', async () => {
    getWallets.mockResolvedValue({ items: [wallet(), wallet({ id: 'w2' })] });
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await openAccount();
    // Before a connect the account shows its address and asks for its device.
    await click('Receive');
    expect(screen.getByText('Connect the device of this account to check the address on it.')).toBeInTheDocument();
    back();
    back();

    getWallets.mockReturnValue(new Promise(() => undefined));
    await connectDevice('Ledger');

    expect(createXpubWallet).toHaveBeenCalledTimes(1);
    expect(mockCloseDevice).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: ACCOUNT_NAME })).toBeInTheDocument();
    back();
    // Still the two accounts: the answered wallet is the one listed, not a further one.
    expect(within(accounts()).getAllByRole('button')).toHaveLength(2);
  });

  it('adds an account before the first list is in, and does not lose it to that list', async () => {
    const first = deferred<{ items: HardwareWalletEntry[] }>();
    getWallets.mockReturnValueOnce(first.promise).mockReturnValue(new Promise(() => undefined));
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await connectDevice('Ledger');
    await act(async () => first.resolve({ items: [] }));
    expect(screen.getByRole('heading', { name: ACCOUNT_NAME })).toBeInTheDocument();
  });

  it('shows the BitBox02 pairing code and its steps while the device waits for its confirmation', async () => {
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());

    const pairing = deferred<typeof opened>();
    let pairingCode: ((code: string) => void) | undefined;
    mockOpenDevice.mockImplementationOnce((_device, _transport, options: { onPairingCode: (code: string) => void }) => {
      pairingCode = options.onPairingCode;
      return pairing.promise;
    });
    const guide = startConnect('BitBox02');
    // Before the device shows its code the guide keeps its connect steps.
    expect(steps(guide)).toEqual(BITBOX_STEPS);
    expect(within(guide).getByRole('status')).toHaveTextContent(CONNECTING);

    act(() => pairingCode?.('ABCD EFGH'));
    expect(steps(guide)).toEqual(BITBOX_PAIRING_STEPS);
    expect(within(guide).getByRole('status')).toHaveTextContent(
      'Check that your device shows this pairing code, then confirm it there: ABCD EFGH',
    );
    getWallets.mockResolvedValue({ items: [wallet()] });
    await act(async () => pairing.resolve(opened));
    expect(screen.getByRole('heading', { name: ACCOUNT_NAME })).toBeInTheDocument();
  });

  it('says why a device did not open, and closes nothing', async () => {
    mockOpenDevice.mockRejectedValueOnce(new DeviceTransportError('busy', 'in use'));
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());

    const ledger = await connectDevice('Ledger');

    expect(within(ledger).getByRole('alert')).toHaveTextContent(DEVICE_ERROR_TEXT.busy);
    expect(mockCloseDevice).not.toHaveBeenCalled();
    // The guide stays open with its steps, so the visitor can try again.
    expect(steps(ledger)).toEqual(LEDGER_STEPS);
    expect(within(ledger).getByRole('button', { name: 'Connect with USB' })).toBeEnabled();
  });

  // No seed and no private key leaves the device: a signer that answers anything but a public account key is
  // refused before wallet-api is asked anything, and the device is closed.
  it.each([
    ['no account', null],
    ['a private extended key', `[f23a9c01/84'/0'/0']${XPRV}`],
    ['a seed phrase', 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'],
    ['an unhardened path', `[f23a9c01/84/0/0]${XPUB}`],
  ])('sends nothing to wallet-api when the device answers %s', async (_name, answer) => {
    opened = signer(answer);
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(1));

    const ledger = await connectDevice('Ledger');

    expect(within(ledger).getByRole('alert')).toHaveTextContent('The account could not be added. Try again.');
    expect(getWallets).toHaveBeenCalledTimes(1);
    expect(createXpubWallet).not.toHaveBeenCalled();
    expect(mockCloseDevice).toHaveBeenCalledWith(opened);
    // What the device answered is not shown either.
    if (answer) expect(document.body.textContent).not.toContain(answer);
  });

  it('hands wallet-api only the public account key and keeps nothing of the device in the browser', async () => {
    const device = opened;
    localStorage.clear();
    sessionStorage.clear();
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());

    await connectDevice('Ledger');

    expect(createXpubWallet).toHaveBeenCalledTimes(1);
    const [request] = createXpubWallet.mock.calls[0];
    expect(Object.keys(request).sort()).toEqual(['blockchain', 'extendedKey', 'scriptType']);
    expect(request.extendedKey).toMatch(/^\[f23a9c01\/84'\/0'\/0'\]xpub/);
    expect(JSON.stringify(createXpubWallet.mock.calls)).not.toMatch(/[xyztuv]prv/);
    // Adding an account signs nothing.
    expect(device.signPsbt).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  describe('the proof of a BitBox02', () => {
    const unbound = () => wallet({ device: { bound: false } });
    const bound = () => sending();

    beforeEach(() => {
      opened = bitbox();
      createXpubWallet.mockResolvedValue(unbound());
      getWallets.mockResolvedValueOnce({ items: [] }).mockResolvedValue({ items: [unbound()] });
      setOpenPasskey(session());
    });

    it('confirms a new account on the device, which then can send', async () => {
      const signing = deferred<string>();
      opened.signKeyProof?.mockReturnValueOnce(signing.promise);
      render(<PasskeyHardwarePage platform={CHROME} />);
      await waitFor(() => expect(getWallets).toHaveBeenCalled());
      await connectDevice('BitBox02');

      expect(getWalletDeviceChallenge).toHaveBeenCalledWith('w1');
      expect(opened.signKeyProof).toHaveBeenCalledWith('proof request');
      expect(screen.getByText(DEVICE_WAITING)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
      getWallets.mockResolvedValue({ items: [bound()] });
      await act(async () => signing.resolve('signature'));

      expect(bindWalletDevice).toHaveBeenCalledWith('w1', { challengeId: 'c1', signature: 'signature' });
      expect(screen.queryByText(DEVICE_WAITING)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
      expect(screen.queryByRole('button', { name: 'Confirm with your BitBox02' })).not.toBeInTheDocument();
    });

    // The published simulator confirms every screen, so this refusal is a stand-in (docs/own-key-wallets.md, proof 6).
    it('leaves the account watch-only when the visitor declines on the device, and offers the proof again', async () => {
      opened.signKeyProof?.mockRejectedValueOnce(
        Object.assign(new Error('declined'), { code: 'hardware-cancelled', device: 'bitbox02' }),
      );
      render(<PasskeyHardwarePage platform={CHROME} />);
      await waitFor(() => expect(getWallets).toHaveBeenCalled());
      await connectDevice('BitBox02');

      expect(screen.getByRole('alert')).toHaveTextContent(
        'You declined on the BitBox02. Nothing was signed or stored.',
      );
      expect(bindWalletDevice).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();

      getWallets.mockResolvedValue({ items: [bound()] });
      await click('Confirm with your BitBox02');
      expect(getWalletDeviceChallenge).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    });

    it('gives the proof up with Back, disconnects the BitBox02 and drops what it still answers', async () => {
      const signing = deferred<string>();
      opened.signKeyProof?.mockReturnValueOnce(signing.promise);
      mockCloseDevice.mockImplementationOnce(async () => signing.reject(new DeviceTransportError('failed', 'x')));
      render(<PasskeyHardwarePage platform={CHROME} />);
      await waitFor(() => expect(getWallets).toHaveBeenCalled());
      await connectDevice('BitBox02');
      expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
      await act(async () => back());

      expect(mockCloseDevice.mock.calls).toEqual([[opened]]);
      expect(bindWalletDevice).not.toHaveBeenCalled();
      await openAccount();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByText(DEVICE_WAITING)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Receive' })).toBeEnabled();
    });

    it("shows wallet-api's refusal of a proof", async () => {
      bindWalletDevice.mockRejectedValueOnce(Object.assign(new Error('x'), { statusCode: 400, code: 'ProofInvalid' }));
      render(<PasskeyHardwarePage platform={CHROME} />);
      await waitFor(() => expect(getWallets).toHaveBeenCalled());
      await connectDevice('BitBox02');
      expect(screen.getByRole('alert')).toHaveTextContent(
        'This confirmation could not be checked or is no longer valid. Please confirm again.',
      );
      expect(screen.getByRole('button', { name: 'Confirm with your BitBox02' })).toBeEnabled();
    });

    it('asks for no proof while wallet-api does not offer device accounts, or names no state of the key', async () => {
      mockDeviceAccounts = false;
      const { unmount } = render(<PasskeyHardwarePage platform={CHROME} />);
      await waitFor(() => expect(getWallets).toHaveBeenCalled());
      await connectDevice('BitBox02');
      expect(getWalletDeviceChallenge).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Confirm with your BitBox02' })).not.toBeInTheDocument();
      unmount();

      mockDeviceAccounts = true;
      createXpubWallet.mockResolvedValue(wallet());
      getWallets.mockResolvedValue({ items: [wallet()] });
      render(<PasskeyHardwarePage platform={CHROME} />);
      await connectDevice('BitBox02');
      expect(getWalletDeviceChallenge).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Confirm with your BitBox02' })).not.toBeInTheDocument();
    });

    it('says that the device did not answer when a connected BitBox02 signs no proof', async () => {
      opened = signer();
      render(<PasskeyHardwarePage platform={CHROME} />);
      await waitFor(() => expect(getWallets).toHaveBeenCalled());
      await connectDevice('BitBox02');
      expect(screen.getByRole('alert')).toHaveTextContent(DEVICE_ERROR_TEXT.failed);
    });

    it.each(['challenge', 'signature', 'answer'])(
      'goes no further when the wallet is locked before the %s is in',
      async (step) => {
        const challenge = deferred<unknown>();
        const signature = deferred<string>();
        const answer = deferred<HardwareWalletEntry>();
        if (step === 'challenge') getWalletDeviceChallenge.mockReturnValueOnce(challenge.promise);
        if (step === 'signature') opened.signKeyProof?.mockReturnValueOnce(signature.promise);
        if (step === 'answer') bindWalletDevice.mockReturnValueOnce(answer.promise);
        render(<PasskeyHardwarePage platform={CHROME} />);
        await waitFor(() => expect(getWallets).toHaveBeenCalled());
        await connectDevice('BitBox02');
        await act(async () => setOpenPasskey(undefined));
        await act(async () => {
          challenge.resolve({ challengeId: 'c', message: 'm' });
          signature.resolve('s');
          answer.resolve(bound());
        });
        expect(opened.signKeyProof).toHaveBeenCalledTimes(step === 'challenge' ? 0 : 1);
        expect(bindWalletDevice).toHaveBeenCalledTimes(step === 'answer' ? 1 : 0);
        expect(screen.getByText('Open your wallet first to add a hardware wallet.')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      },
    );

    // Every way to leave the page, at every step of a registration: the BitBox02 is closed at once, and no later step
    // asks it, or wallet-api, for anything.
    type Page = ReturnType<typeof render>;
    const ways: [string, (view: Page) => void][] = [
      ['the page is left', (view) => view.unmount()],
      ['the wallet is locked', () => setOpenPasskey(undefined)],
      ['another session opens', () => setOpenPasskey(session('mainnet', 'other'))],
      ['the internet is gone', () => goOffline(true)],
      [
        'wallet-api offers the page no more',
        (view) => {
          mockManagement = 'off';
          view.rerender(<PasskeyHardwarePage platform={CHROME} policy={undefined} />);
        },
      ],
    ];
    // The step the page is left in, then how often wallet-api was asked for the registration and for the proof request
    // when that step answers after all. It is never asked for the bind.
    const registrationSteps: [string, number, number][] = [
      ['connect', 0, 0],
      ['registration', 1, 0],
      ['proof request', 1, 1],
      ['proof', 1, 1],
    ];
    it.each(
      ways.flatMap(([way, leave]) =>
        registrationSteps.map(([step, registered, challenged]) => ({ way, leave, step, registered, challenged })),
      ),
    )(
      'closes the BitBox02 and asks nothing more when $way during the $step',
      async ({ leave, step, registered, challenged }) => {
        const [connecting, registering, challenge, signature] = [
          deferred<typeof opened>(),
          deferred<HardwareWalletEntry>(),
          deferred<unknown>(),
          deferred<string>(),
        ];
        if (step === 'connect') mockOpenDevice.mockReturnValueOnce(connecting.promise);
        if (step === 'registration') createXpubWallet.mockReturnValueOnce(registering.promise);
        if (step === 'proof request') getWalletDeviceChallenge.mockReturnValueOnce(challenge.promise);
        if (step === 'proof') opened.signKeyProof?.mockReturnValueOnce(signature.promise);
        const view = render(<PasskeyHardwarePage platform={CHROME} />);
        await waitFor(() => expect(getWallets).toHaveBeenCalled());
        await connectDevice('BitBox02');
        await act(async () => leave(view));
        if (step === 'connect') expect(mockOpenDevice.mock.calls[0][2].signal.aborted).toBe(true);
        else expect(mockCloseDevice.mock.calls).toEqual([[opened]]);
        await act(async () => {
          connecting.resolve(opened);
          registering.resolve(unbound());
          challenge.resolve({ challengeId: 'c', message: 'm' });
          signature.resolve('s');
        });
        expect(mockCloseDevice.mock.calls).toEqual([[opened]]);
        expect(createXpubWallet).toHaveBeenCalledTimes(registered);
        expect(getWalletDeviceChallenge).toHaveBeenCalledTimes(challenged);
        expect(opened.signKeyProof).toHaveBeenCalledTimes(step === 'proof' ? 1 : 0);
        expect(bindWalletDevice).not.toHaveBeenCalled();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      },
    );

    it('lets the page be used again after a connect the lost internet ended, with the account it registered', async () => {
      mockOpenDevice.mockReturnValueOnce(new Promise(() => undefined));
      render(<PasskeyHardwarePage platform={CHROME} />);
      await waitFor(() => expect(getWallets).toHaveBeenCalled());
      await connectDevice('BitBox02');
      await act(async () => goOffline(true));
      await act(async () => goOffline(false));
      expect(within(guideOf('BitBox02')).getByRole('button', { name: 'Connect with USB' })).toBeEnabled();
      const registering = deferred<HardwareWalletEntry>();
      createXpubWallet.mockReturnValueOnce(registering.promise);
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Connect with USB' })));
      await act(async () => goOffline(true));
      await act(async () => registering.resolve(unbound()));
      await act(async () => goOffline(false));
      expect(getWalletDeviceChallenge).not.toHaveBeenCalled();
      back();
      expect(accounts()).toBeInTheDocument();
    });

    it.each(['proof request', 'proof'])(
      'binds nothing when wallet-api stops offering device accounts during the %s',
      async (step) => {
        const challenge = deferred<unknown>();
        const signature = deferred<string>();
        if (step === 'proof request') getWalletDeviceChallenge.mockReturnValueOnce(challenge.promise);
        else opened.signKeyProof?.mockReturnValueOnce(signature.promise);
        const view = render(<PasskeyHardwarePage platform={CHROME} />);
        await waitFor(() => expect(getWallets).toHaveBeenCalled());
        await connectDevice('BitBox02');
        mockDeviceAccounts = false;
        view.rerender(<PasskeyHardwarePage platform={CHROME} policy={undefined} />);
        await act(async () => {
          challenge.resolve({ challengeId: 'c', message: 'm' });
          signature.resolve('s');
        });
        expect(opened.signKeyProof).toHaveBeenCalledTimes(step === 'proof' ? 1 : 0);
        expect(bindWalletDevice).not.toHaveBeenCalled();
      },
    );

    it('drops a proof the BitBox02 still signs after Back', async () => {
      const signing = deferred<string>();
      opened.signKeyProof?.mockReturnValueOnce(signing.promise);
      render(<PasskeyHardwarePage platform={CHROME} />);
      await waitFor(() => expect(getWallets).toHaveBeenCalled());
      await connectDevice('BitBox02');
      await act(async () => back());
      await act(async () => signing.resolve('late'));
      expect(bindWalletDevice).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('gives the proof up when the list names the account no more', async () => {
      opened.signKeyProof?.mockReturnValueOnce(new Promise(() => undefined));
      const view = render(<PasskeyHardwarePage platform={CHROME} />);
      await waitFor(() => expect(getWallets).toHaveBeenCalled());
      await connectDevice('BitBox02');
      expect(mockCloseDevice).not.toHaveBeenCalled();
      getWallets.mockResolvedValue({ items: [] });
      mockLive = 1;
      await act(async () => view.rerender(<PasskeyHardwarePage platform={CHROME} policy={undefined} />));
      expect(mockCloseDevice.mock.calls).toEqual([[opened]]);
    });

    // No request is on the device yet, so none can be given up: the late answer of wallet-api must ask for none.
    it.each(['a new account', 'an account of the list'])(
      'asks the BitBox02 for no proof when %s is removed before the challenge is in',
      async (which) => {
        const challenge = deferred<unknown>();
        if (which === 'an account of the list') {
          // The first proof is declined; its account offers the proof again.
          opened.signKeyProof?.mockRejectedValueOnce(
            Object.assign(new Error('declined'), { code: 'hardware-cancelled', device: 'bitbox02' }),
          );
        } else getWalletDeviceChallenge.mockReturnValueOnce(challenge.promise);
        const view = render(live());
        await waitFor(() => expect(getWallets).toHaveBeenCalled());
        await connectDevice('BitBox02');
        if (which === 'an account of the list') {
          getWalletDeviceChallenge.mockReturnValueOnce(challenge.promise);
          await click('Confirm with your BitBox02');
        }
        opened.signKeyProof?.mockClear();
        getWallets.mockResolvedValue({ items: [] });
        await liveUpdate(view);
        expect(screen.getByRole('heading', { name: 'Choose your hardware wallet' })).toBeInTheDocument();
        await act(async () => challenge.resolve({ challengeId: 'c', message: 'm' }));
        expect(opened.signKeyProof).not.toHaveBeenCalled();
        expect(bindWalletDevice).not.toHaveBeenCalled();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      },
    );

    it('asks for no proof of a key that another session confirmed before the challenge is in', async () => {
      const challenge = deferred<unknown>();
      getWalletDeviceChallenge.mockReturnValueOnce(challenge.promise);
      const view = render(live());
      await waitFor(() => expect(getWallets).toHaveBeenCalled());
      await connectDevice('BitBox02');
      getWallets.mockResolvedValue({ items: [bound()] });
      await liveUpdate(view);
      await act(async () => challenge.resolve({ challengeId: 'c', message: 'm' }));
      expect(opened.signKeyProof).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    });

    it('binds nothing when the list without the account comes together with the signature', async () => {
      const signature = deferred<string>();
      opened.signKeyProof?.mockReturnValueOnce(signature.promise);
      const view = render(live());
      await waitFor(() => expect(getWallets).toHaveBeenCalled());
      await connectDevice('BitBox02');
      const removed = deferred<{ items: HardwareWalletEntry[] }>();
      getWallets.mockReturnValueOnce(removed.promise);
      await liveUpdate(view);
      await act(async () => {
        removed.resolve({ items: [] });
        signature.resolve('s');
      });
      expect(bindWalletDevice).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('says that the BitBox02 may still show the request of a wallet that was locked', async () => {
      opened.signKeyProof?.mockReturnValueOnce(new Promise(() => undefined));
      render(<PasskeyHardwarePage platform={CHROME} />);
      await waitFor(() => expect(getWallets).toHaveBeenCalled());
      await connectDevice('BitBox02');
      await act(async () => setOpenPasskey(undefined));
      await act(async () => setOpenPasskey(session('mainnet', 'other')));
      jest.useFakeTimers();
      mockOpenDevice.mockReturnValueOnce(new Promise(() => undefined));
      const guide = choose('BitBox02');
      await act(async () => fireEvent.click(within(guide).getByRole('button', { name: 'Connect with USB' })));
      expect(within(guide).getByRole('status')).toHaveTextContent(CONNECTING);
      act(() => {
        jest.advanceTimersByTime(EARLIER_REQUEST_AFTER_MS);
      });
      expect(within(guide).getByRole('status')).toHaveTextContent(DEVICE_ERROR_TEXT['earlier-request']);
    });
  });

  describe('a confirmed account', () => {
    const bound = sending;

    beforeEach(() => {
      opened = bitbox();
      getWallets.mockResolvedValue({ items: [bound()] });
      setOpenPasskey(session());
    });

    it('connects its BitBox02 for the check of an address, and keeps it for the next one', async () => {
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      await click('Receive');
      await click('Check on BitBox02');
      expect(mockOpenDevice).toHaveBeenCalledWith('bitbox02', 'webhid', expect.anything());
      expect(createXpubWallet).not.toHaveBeenCalled();
      expect(screen.getByText('The device shows the same address.')).toBeInTheDocument();
      await click('Check on BitBox02');
      expect(mockOpenDevice).toHaveBeenCalledTimes(1);
      expect(opened.showAddress).toHaveBeenCalledTimes(2);
    });

    // An address the device is still checking, or showed differently in its last answer, cannot be copied.
    it('hands no address on that the device checks or showed differently, until a check matches', async () => {
      const warning = 'The device shows another address. Do not use this address.';
      const copy = () => screen.getByRole('button', { name: 'Copy' });
      const alerts = () => screen.queryAllByRole('alert').map((note) => note.textContent);
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      await click('Receive');
      expect(copy()).toBeEnabled();
      const showing = deferred<string>();
      opened.showAddress.mockReturnValueOnce(showing.promise);
      await click('Check on BitBox02');
      expect(copy()).toBeDisabled();
      await act(async () => showing.resolve('bc1qsomethingelse'));
      expect(alerts()).toEqual([warning]);
      expect(copy()).toBeDisabled();

      // Left and opened again, and after a check that was cancelled, the warning stands and the address stays locked.
      back();
      await click('Receive');
      expect(alerts()).toEqual([warning]);
      expect(copy()).toBeDisabled();
      opened.showAddress.mockRejectedValueOnce(new DeviceTransportError('cancelled', 'x'));
      await click('Check on BitBox02');
      expect(alerts()).toEqual([warning, 'No device was selected. Connect your device and try again.']);
      expect(copy()).toBeDisabled();

      // Only a match takes the warning away.
      await click('Check on BitBox02');
      expect(alerts()).toEqual([]);
      expect(screen.getByText('The device shows the same address.')).toBeInTheDocument();
      expect(copy()).toBeEnabled();
    });

    it('gives the check of an address up with Back and disconnects the BitBox02', async () => {
      const showing = deferred<string>();
      opened.showAddress.mockReturnValueOnce(showing.promise);
      mockCloseDevice.mockImplementationOnce(async () => showing.reject(new DeviceTransportError('failed', 'x')));
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      await click('Receive');
      await click('Check on BitBox02');
      await act(async () => back());
      expect(mockCloseDevice.mock.calls).toEqual([[opened]]);
      expect(screen.getByRole('heading', { name: ACCOUNT_NAME })).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    });

    // The same seed on a Ledger: it shows addresses, but only the BitBox02 signs the payments of this account.
    it('connects the BitBox02 for a payment while a Ledger is connected for the same account', async () => {
      const ledger = signer();
      mockOpenDevice.mockImplementationOnce(async () => ledger);
      createXpubWallet.mockResolvedValue(bound());
      render(<PasskeyHardwarePage platform={CHROME} />);
      await connectDevice('Ledger');
      await click('Send');
      let device: ConnectedDevice | undefined;
      await act(async () => {
        device = await (mockSendProps.accountDevice as () => Promise<ConnectedDevice>)();
      });
      expect(device?.signer).toBe(opened);
      expect(mockCloseDevice.mock.calls).toEqual([[ledger]]);
    });

    it('refuses another BitBox02 and closes it', async () => {
      opened = bitbox(`[00c0ffee/84'/0'/0']${XPUB}`);
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      await click('Receive');
      await click('Check on BitBox02');
      expect(screen.getByRole('alert')).toHaveTextContent('This BitBox02 does not belong to this account.');
      expect(opened.showAddress).not.toHaveBeenCalled();
      expect(mockCloseDevice.mock.calls).toEqual([[opened]]);
    });

    it('shows nothing of a check whose wallet was locked while the BitBox02 connected', async () => {
      const connecting = deferred<typeof opened>();
      mockOpenDevice.mockReturnValueOnce(connecting.promise);
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      await click('Receive');
      await click('Check on BitBox02');
      await act(async () => setOpenPasskey(undefined));
      await act(async () => connecting.resolve(opened));
      expect(opened.showAddress).not.toHaveBeenCalled();
      expect(mockCloseDevice.mock.calls).toEqual([[opened]]);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('asks a BitBox02 for no address when the account is removed while it connects', async () => {
      const connecting = deferred<typeof opened>();
      mockOpenDevice.mockReturnValueOnce(connecting.promise);
      const view = render(live());
      await openAccount();
      await click('Receive');
      await click('Check on BitBox02');
      getWallets.mockResolvedValue({ items: [] });
      await liveUpdate(view);
      await act(async () => connecting.resolve(opened));
      expect(opened.showAddress).not.toHaveBeenCalled();
      expect(mockCloseDevice.mock.calls).toEqual([[opened]]);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('closes the idle BitBox02 of an account that another session removed', async () => {
      const view = render(live());
      await openAccount();
      await click('Receive');
      await click('Check on BitBox02');
      await liveUpdate(view);
      expect(mockCloseDevice).not.toHaveBeenCalled();
      getWallets.mockResolvedValue({ items: [] });
      await liveUpdate(view);
      expect(mockCloseDevice.mock.calls).toEqual([[opened]]);
      expect(screen.getByRole('heading', { name: 'Choose your hardware wallet' })).toBeInTheDocument();
    });

    it('asks a BitBox02 for no address when the page is left while an earlier device still closes', async () => {
      const ledger = signer();
      mockOpenDevice.mockImplementationOnce(async () => ledger);
      createXpubWallet.mockResolvedValue(bound());
      const { unmount } = render(<PasskeyHardwarePage platform={CHROME} />);
      await connectDevice('Ledger');
      await click('Send');
      const closing = deferred<void>();
      mockCloseDevice.mockReturnValueOnce(closing.promise);
      let device: Promise<ConnectedDevice | undefined> | undefined;
      await act(async () => {
        device = (mockSendProps.accountDevice as () => Promise<ConnectedDevice | undefined>)();
      });
      unmount();
      closing.resolve();
      await expect(device).resolves.toBeUndefined();
      expect(mockCloseDevice.mock.calls).toEqual([[ledger], [opened]]);
    });

    it('frees the page when the internet goes while the BitBox02 connects for a check', async () => {
      mockOpenDevice.mockReturnValueOnce(new Promise(() => undefined));
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      await click('Receive');
      await click('Check on BitBox02');
      await act(async () => goOffline(true));
      await act(async () => goOffline(false));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      await click('Check on BitBox02');
      expect(screen.getByText('The device shows the same address.')).toBeInTheDocument();
    });

    it('asks for nothing of the account of one session with the token of the next', async () => {
      const asked: [string, string][] = [];
      const answer = getBitcoinAccount.getMockImplementation() as () => Promise<unknown>;
      mockApiOf = (token) => ({
        ...mockWalletApi,
        getBitcoinAccount: (_blockchain: string, { importId }: { importId: string }) => {
          asked.push([token, importId]);
          return answer();
        },
      });
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      getWallets.mockResolvedValue({ items: [bound({ id: 'w9' })] });
      await act(async () => setOpenPasskey(session('mainnet', 'other')));
      await openAccount();
      expect(asked).toEqual([
        ['token', 'w1'],
        ['other', 'w9'],
      ]);
    });

    it('names why this browser reaches no BitBox02, and offers neither the check nor the send', async () => {
      render(<PasskeyHardwarePage platform={SAFARI} />);
      await openAccount();
      const reason = 'Safari cannot connect to a hardware wallet. Open the wallet in Chrome, Edge or Brave.';
      expect(screen.getByText(reason)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
      await click('Receive');
      expect(screen.getByText(reason)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Check on BitBox02' })).not.toBeInTheDocument();
    });

    it('hands the send its balance, its BitBox02 and the wallet as wallet-api lists it now', async () => {
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      await click('Send');
      expect(screen.getByTestId('send-view')).toBeInTheDocument();
      expect(mockSendProps.availableSats).toBe('200000');
      let device: ConnectedDevice | undefined;
      await act(async () => {
        device = await (mockSendProps.accountDevice as () => Promise<ConnectedDevice>)();
      });
      expect(device).toEqual({ device: 'bitbox02', signer: opened });
      // The next payment takes the BitBox02 that is connected already.
      await expect((mockSendProps.accountDevice as () => Promise<ConnectedDevice>)()).resolves.toBe(device);
      expect(mockOpenDevice).toHaveBeenCalledTimes(1);
      expect(mockSendProps.offered).toBe(true);
      const loadWallet = mockSendProps.loadWallet as () => Promise<HardwareWalletEntry>;
      const fresh = bound({ syncState: 'syncing' });
      getWallets.mockResolvedValueOnce({ items: [fresh] });
      await act(async () => expect(await loadWallet()).toBe(fresh));

      const reads = getBitcoinAccount.mock.calls.length;
      await act(async () => (mockSendProps.onSubmitted as () => void)());
      expect(getBitcoinAccount).toHaveBeenCalledTimes(reads + 1);
      await act(async () => (mockSendProps.onDone as () => void)());
      expect(screen.getByRole('heading', { name: ACCOUNT_NAME })).toBeInTheDocument();
    });

    // What the newest list, or wallet-api's config, no longer says ends the send that was offered on an older answer.
    const NOT_CONFIRMED = 'This wallet is not confirmed for this account. Confirm it with its key to send.';
    const withdrawals: [string, string, () => void][] = [
      [
        'wallet-api names its key for another account',
        NOT_CONFIRMED,
        () => getWallets.mockResolvedValue({ items: [bound({ device: { bound: false } })] }),
      ],
      [
        'the list names it as no device account',
        NOT_CONFIRMED,
        () => getWallets.mockResolvedValue({ items: [bound({ device: undefined })] }),
      ],
      [
        'the list names no script type it can spend',
        SEND_NOT_AVAILABLE,
        () => getWallets.mockResolvedValue({ items: [bound({ spendableScriptTypes: [] })] }),
      ],
      ['wallet-api offers no device accounts any more', SEND_NOT_AVAILABLE, () => (mockDeviceAccounts = false)],
    ];
    const page = () => <PasskeyHardwarePage platform={CHROME} policy={undefined} />;
    async function newer(view: ReturnType<typeof render>): Promise<void> {
      mockLive += 1;
      await act(async () => view.rerender(page()));
    }

    it.each(withdrawals)('offers no Send on the overview once %s', async (_name, _text, withdraw) => {
      const view = render(page());
      await openAccount();
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
      withdraw();
      await newer(view);
      expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
    });

    it.each(withdrawals)('gives the open send view up once %s, and says why', async (_name, text, withdraw) => {
      const view = render(page());
      await openAccount();
      await click('Send');
      withdraw();
      await newer(view);
      expect(screen.queryByTestId('send-view')).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: ACCOUNT_NAME })).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(text);
      expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
      await click('Receive');
      back();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it.each(withdrawals)('drops that sentence once Send is offered again after %s', async (_name, text, withdraw) => {
      const view = render(page());
      await openAccount();
      await click('Send');
      withdraw();
      await newer(view);
      expect(screen.getByRole('alert')).toHaveTextContent(text);
      getWallets.mockResolvedValue({ items: [bound()] });
      mockDeviceAccounts = true;
      await newer(view);
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('keeps the sentence of another failure when the account can send again', async () => {
      getWallets.mockResolvedValue({ items: [bound({ spendableScriptTypes: [] })] });
      deleteWallet.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'WalletPaymentPending' }));
      const view = render(page());
      await openAccount();
      await click('Remove wallet');
      await click('Remove');
      expect(screen.getByRole('alert')).toHaveTextContent(REMOVE_PENDING);
      getWallets.mockResolvedValue({ items: [bound()] });
      await newer(view);
      expect(screen.getByRole('alert')).toHaveTextContent(REMOVE_PENDING);
    });

    // A payment that is held is being sent or shows its outcome: the view stays, and hears that nothing more may start.
    it.each(withdrawals)('keeps a held payment on the screen once %s, until it lets go', async (_n, text, withdraw) => {
      const view = render(page());
      await openAccount();
      await click('Send');
      act(() => (mockSendProps.onHeld as (held: boolean) => void)(true));
      withdraw();
      await newer(view);
      expect(screen.getByTestId('send-view')).toBeInTheDocument();
      expect(mockSendProps.offered).toBe(false);
      act(() => (mockSendProps.onHeld as (held: boolean) => void)(false));
      expect(screen.queryByTestId('send-view')).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(text);
    });

    it('tells a held payment when wallet-api stops offering the page', async () => {
      const view = render(page());
      await openAccount();
      await click('Send');
      act(() => (mockSendProps.onHeld as (held: boolean) => void)(true));
      mockManagement = 'off';
      await newer(view);
      expect(mockSendProps.offered).toBe(false);
      act(() => {
        (mockSendProps.onEnded as (sentence: string) => void)(SEND_WITHDRAWN);
        (mockSendProps.onHeld as (held: boolean) => void)(false);
      });
      expect(screen.getByText(HARDWARE_NOT_AVAILABLE)).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(SEND_WITHDRAWN);
    });

    it('shows what became of the payment instead of the reason, until the next step', async () => {
      const view = render(page());
      await openAccount();
      await click('Send');
      act(() => (mockSendProps.onHeld as (held: boolean) => void)(true));
      withdrawals[0][2]();
      await newer(view);
      act(() => {
        (mockSendProps.onEnded as (sentence: string) => void)(SEND_WITHDRAWN);
        (mockSendProps.onHeld as (held: boolean) => void)(false);
      });
      expect(screen.getByRole('alert')).toHaveTextContent(SEND_WITHDRAWN);
      back();
      await openAccount();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    // The read before a payment is the newest answer as well: the payment goes no further, and the page follows it.
    it.each<[string, () => HardwareWalletEntry[], string]>([
      ['its key for another account', () => [bound({ device: { bound: false } })], 'ProofRequired'],
      ['no script type it can spend', () => [bound({ spendableScriptTypes: [] })], 'ProofRequired'],
      ['the account no more', () => [], 'WalletNotFound'],
    ])('refuses a payment whose fresh wallet list names %s, and closes Send', async (_name, items, code) => {
      render(page());
      await openAccount();
      await click('Send');
      getWallets.mockResolvedValueOnce({ items: items() });
      let refusal: unknown;
      await act(async () => {
        refusal = await (mockSendProps.loadWallet as () => Promise<unknown>)().catch((error: unknown) => error);
      });
      expect(refusal).toMatchObject({ code });
      expect(screen.queryByTestId('send-view')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
    });

    it('sends without a balance while none is in, and shows the connect of the BitBox02 with its reason', async () => {
      getBitcoinAccount.mockReturnValue(new Promise(() => undefined));
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      await click('Send');
      expect(mockSendProps.availableSats).toBeUndefined();
      const connecting = deferred<typeof opened>();
      mockOpenDevice.mockReturnValueOnce(connecting.promise);
      let outcome!: Promise<unknown>;
      await act(async () => {
        outcome = (mockSendProps.accountDevice as () => Promise<unknown>)().catch((error: unknown) => error);
      });
      expect(screen.getByRole('status')).toHaveTextContent(CONNECTING);
      await act(async () => connecting.reject(new DeviceTransportError('busy', 'x')));
      expect(((await outcome) as Error).message).toBe(DEVICE_ERROR_TEXT.busy);
    });

    // The view of the send is gone with the session; its sentence stays until a wallet is open again.
    it.each([
      ['the wallet was locked', () => setOpenPasskey(undefined)],
      ['the internet is gone', () => goOffline(true)],
    ])('says why a payment ended when %s', async (_name, happen) => {
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      await click('Send');
      const onEnded = mockSendProps.onEnded as (sentence: string) => void;
      await act(async () => happen());
      act(() => onEnded('This payment can no longer be signed.'));
      expect(screen.getByRole('alert')).toHaveTextContent('This payment can no longer be signed.');
      expect(screen.queryByTestId('send-view')).not.toBeInTheDocument();
      await act(async () => {
        goOffline(false);
        setOpenPasskey(session('mainnet', 'other'));
      });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      // It spoke of that payment only: gone with the way back, it does not return when the wallet closes again.
      await act(async () => setOpenPasskey(undefined));
      expect(screen.getByText('Open your wallet first to add a hardware wallet.')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('drops the sentence of a payment that ends as another session opens', async () => {
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      await click('Send');
      const onEnded = mockSendProps.onEnded as (sentence: string) => void;
      await act(async () => setOpenPasskey(session('mainnet', 'other')));
      act(() => onEnded('This payment can no longer be signed.'));
      await openAccount();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      await act(async () => setOpenPasskey(undefined));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('drops the sentence of an ended payment when the next one starts', async () => {
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      await click('Send');
      const onEnded = mockSendProps.onEnded as (sentence: string | undefined) => void;
      act(() => onEnded('This payment can no longer be signed.'));
      act(() => onEnded(undefined));
      await act(async () => setOpenPasskey(undefined));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  describe('the receive address', () => {
    // The account of the test vectors of BIP-84 (public test data, no funds); the wallet package derives for real.
    const SECOND = 'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g';
    const at = (index: number, address: string) =>
      wallet({
        receive: { index, address },
        addresses: [
          { blockchain: 'Bitcoin', address: ADDRESS, chain: 0, index: 0, syncing: false, used: index > 0 },
          { blockchain: 'Bitcoin', address: SECOND, chain: 0, index: 1, syncing: false, used: false },
        ],
      });

    it('moves on when wallet-api reports the previous address as used, and the device checks the new one', async () => {
      const device = opened;
      createXpubWallet.mockResolvedValue(at(0, ADDRESS));
      getWallets.mockResolvedValue({ items: [at(0, ADDRESS)] });
      setOpenPasskey(session());
      const view = render(live());
      await connectDevice('Ledger');
      await click('Receive');
      getWallets.mockResolvedValue({ items: [at(1, SECOND)] });
      await liveUpdate(view);
      expect(screen.getByText(RECEIVE_ADDRESS_MOVED)).toBeInTheDocument();
      device.showAddress.mockResolvedValueOnce(SECOND);
      await click('Check the address on the device');
      expect(device.showAddress).toHaveBeenCalledWith(0, 1);
      expect(screen.getByText('The device shows the same address.')).toBeInTheDocument();
    });

    // Without live updates nothing tells the page of the payment: every opening of Receive asks for the address (RCV-4).
    it('shows and copies the new address when Receive is opened again after a payment', async () => {
      const copied = jest.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copied } });
      getWallets.mockResolvedValue({ items: [at(0, ADDRESS)] });
      setOpenPasskey(session());
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      await click('Receive');
      const balances = getBitcoinAccount.mock.calls.length;
      expect(mockQr).toHaveBeenLastCalledWith(expect.stringContaining(ADDRESS));
      back();
      getWallets.mockResolvedValue({ items: [at(1, SECOND)] });
      await click('Receive');
      expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', SECOND);
      expect(mockQr).toHaveBeenLastCalledWith(expect.stringContaining(SECOND));
      await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Copy/ })));
      expect(copied).toHaveBeenLastCalledWith(SECOND);
      // Only the list names the address; the balance is not asked for.
      expect(getBitcoinAccount).toHaveBeenCalledTimes(balances);
    });

    // No timer stands in for an event (the hard rule on events, CONTRIBUTING.md): the view says that the account is still
    // scanned, and reads again when wallet-api reports a change.
    it('asks for the address of an account that is scanned with an event of wallet-api only, never by itself', async () => {
      getWallets.mockResolvedValue({ items: [wallet({ receive: null, receiveMissing: 'scanning' })] });
      setOpenPasskey(session());
      const view = render(live());
      await openAccount();
      jest.useFakeTimers();
      await click('Receive');
      const reads = getWallets.mock.calls.length;
      expect(screen.getByText(RECEIVE_SCANNING)).toBeInTheDocument();
      const waits = () =>
        act(async () => {
          jest.advanceTimersByTime(10 * 60_000);
        });
      await waits();
      expect(getWallets).toHaveBeenCalledTimes(reads);

      // The answer still names no address: that read starts no other one.
      await liveUpdate(view);
      await waits();
      expect(getWallets).toHaveBeenCalledTimes(reads + 1);
      expect(screen.getByText(RECEIVE_SCANNING)).toBeInTheDocument();

      getWallets.mockResolvedValue({ items: [at(0, ADDRESS)] });
      await liveUpdate(view);
      expect(getWallets).toHaveBeenCalledTimes(reads + 2);
      expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', ADDRESS);
      expect(screen.queryByText(RECEIVE_SCANNING)).not.toBeInTheDocument();
    });
  });

  describe('the removal of an account', () => {
    beforeEach(() => {
      getWallets.mockResolvedValue({ items: [wallet()] });
      setOpenPasskey(session());
    });

    it('asks first, then removes it and closes its device', async () => {
      render(<PasskeyHardwarePage platform={CHROME} />);
      await connectDevice('Ledger');
      await click('Remove wallet');
      expect(screen.getByText(`Remove ${ACCOUNT_NAME} from this account?`)).toBeInTheDocument();
      expect(screen.getByText('Its coins stay on the blockchain. Only this view is removed.')).toBeInTheDocument();
      await click('Cancel');
      expect(deleteWallet).not.toHaveBeenCalled();

      await click('Remove wallet');
      const removing = deferred<void>();
      deleteWallet.mockReturnValueOnce(removing.promise);
      getWallets.mockResolvedValue({ items: [] });
      await click('Remove');
      expect(screen.getByRole('button', { name: 'Removing…' })).toBeDisabled();
      await act(async () => removing.resolve());
      expect(deleteWallet).toHaveBeenCalledWith('w1');
      expect(mockCloseDevice.mock.calls).toEqual([[opened]]);
      expect(devices()).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Your hardware wallet accounts' })).not.toBeInTheDocument();
    });

    it('takes an account another device removed already for removed', async () => {
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      deleteWallet.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'WalletNotFound' }));
      getWallets.mockResolvedValue({ items: [] });
      await click('Remove wallet');
      await click('Remove');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(devices()).toBeInTheDocument();
    });

    it('keeps an account with a payment that is not final, and says so', async () => {
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      deleteWallet.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'WalletPaymentPending' }));
      await click('Remove wallet');
      await click('Remove');
      expect(screen.getByRole('alert')).toHaveTextContent(REMOVE_PENDING);
      expect(screen.getByRole('button', { name: 'Remove' })).toBeEnabled();
    });

    it("shows any other refusal in the wallet's words", async () => {
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      deleteWallet.mockRejectedValueOnce(new Error('x'));
      await click('Remove wallet');
      await click('Remove');
      expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong. Your bitcoin is safe.');
    });

    it.each([
      ['is done', (removing: ReturnType<typeof deferred<void>>) => removing.resolve()],
      ['is refused', (removing: ReturnType<typeof deferred<void>>) => removing.reject(new Error('x'))],
    ])('leaves the next session as it is when the removal of the one before %s', async (_name, settle) => {
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      const removing = deferred<void>();
      deleteWallet.mockReturnValueOnce(removing.promise);
      await click('Remove wallet');
      await click('Remove');
      await act(async () => setOpenPasskey(session('mainnet', 'other')));
      await openAccount();
      await act(async () => settle(removing));
      expect(screen.getByRole('heading', { name: ACCOUNT_NAME })).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('shows nothing of a refusal that comes after the wallet was locked', async () => {
      render(<PasskeyHardwarePage platform={CHROME} />);
      await openAccount();
      const removing = deferred<void>();
      deleteWallet.mockReturnValueOnce(removing.promise);
      await click('Remove wallet');
      await click('Remove');
      await act(async () => setOpenPasskey(undefined));
      await act(async () => removing.reject(Object.assign(new Error('x'), { code: 'WalletPaymentPending' })));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  describe('in the glass design', () => {
    const inGlass = (platform = CHROME) => (
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyHardwarePage platform={platform} />
      </GlassDesignContext.Provider>
    );
    const frame = () => screen.getByRole('main');
    const canSend = () => sending();

    it('returns to the settings from the selection, and without the glass design only to the wallet', async () => {
      setOpenPasskey(session());
      const glass = render(inGlass());
      await waitFor(() => expect(getWallets).toHaveBeenCalled());
      expect(frame()).toHaveClass('passkey-step-main');
      back();
      expect(mockNavigate.mock.calls).toEqual([['/wallet']]);
      expect(takeSettingsAsk()).toBe(true);
      expect(takeSettingsAsk()).toBe(false);
      glass.unmount();

      render(<PasskeyHardwarePage platform={CHROME} />);
      await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(2));
      expect(frame()).not.toHaveClass('passkey-step-main');
      back();
      expect(takeSettingsAsk()).toBe(false);
    });

    it('returns to the settings also where wallet-api offers no hardware wallets', () => {
      mockManagement = 'off';
      setOpenPasskey(session());
      render(inGlass());
      expect(screen.getByRole('status')).toHaveTextContent(HARDWARE_NOT_AVAILABLE);
      back();
      expect(takeSettingsAsk()).toBe(true);
    });

    it('asks for no settings while no wallet is open', () => {
      render(inGlass());
      back();
      expect(mockNavigate.mock.calls).toEqual([['/wallet']]);
      expect(takeSettingsAsk()).toBe(false);
    });

    it('names a connect button by its way alone, and the device in its label and its way in the steps', async () => {
      getWallets.mockResolvedValueOnce({ items: [] }).mockResolvedValue({ items: [wallet()] });
      setOpenPasskey(session());
      render(inGlass());
      await waitFor(() => expect(getWallets).toHaveBeenCalled());
      const guide = choose('Ledger');
      expect(steps(guide)).toContain('Click on "USB" and choose your Ledger in the browser window');
      const connect = within(guide).getByRole('button', { name: 'Connect Ledger with USB' });
      expect(connect).toHaveTextContent(/^USB$/);
      await act(async () => fireEvent.click(connect));
      expect(screen.getByRole('heading', { name: ACCOUNT_NAME })).toBeInTheDocument();
    });

    it('stays at the selection when the list after a connect arrives after Back', async () => {
      const late = deferred<{ items: HardwareWalletEntry[] }>();
      getWallets.mockResolvedValueOnce({ items: [] }).mockReturnValue(late.promise);
      setOpenPasskey(session());
      render(inGlass());
      await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(1));
      const connect = within(choose('Ledger')).getByRole('button', { name: 'Connect Ledger with USB' });
      await act(async () => fireEvent.click(connect));
      back();
      await act(async () => late.resolve({ items: [wallet()] }));
      expect(devices()).toBeInTheDocument();
      expect(accounts()).toBeInTheDocument();
    });

    it('has the frame of the settings pages for the account, its address and its removal', async () => {
      getWallets.mockResolvedValue({ items: [wallet()] });
      setOpenPasskey(session());
      render(inGlass());
      // The accounts are the rows of one card, as on the wallet's other pages.
      await screen.findByRole('region', { name: 'Your hardware wallet accounts' });
      expect(within(accounts()).getByRole('list')).toHaveClass('passkey-row-card');
      expect(within(accounts()).getByRole('button')).toHaveClass('passkey-row');
      await openAccount();
      expect(frame()).toHaveClass('passkey-step-main');
      await click('Receive');
      expect(frame()).toHaveClass('passkey-step-main');
      back();
      await click('Remove wallet');
      expect(frame()).toHaveClass('passkey-step-main');
    });

    it('loads the code of the send only for an account that can send', async () => {
      const load = jest.spyOn(sendGlassCode, 'load');
      getWallets.mockResolvedValue({ items: [wallet(), sending({ id: 'w2' })] });
      setOpenPasskey(session());
      render(inGlass());
      await openAccount();
      expect(load).not.toHaveBeenCalled();
      back();
      await act(async () => fireEvent.click(within(accounts()).getAllByRole('button')[1]));
      expect(load).toHaveBeenCalledTimes(1);
      load.mockRestore();
    });

    it('gives a screen of the send that fits the viewport the frame for it, and any other one the column', async () => {
      getWallets.mockResolvedValue({ items: [canSend()] });
      setOpenPasskey(session());
      render(inGlass());
      await openAccount();
      await click('Send');
      expect(frame()).not.toHaveClass('passkey-fit-main');
      const onFit = mockSendProps.onFit as (fit: boolean) => void;
      act(() => onFit(true));
      expect(frame()).toHaveClass('passkey-fit-main');
      expect(frame()).not.toHaveClass('max-w-[560px]');
      act(() => onFit(false));
      expect(frame()).toHaveClass('max-w-[560px]');
    });
  });

  // No device stays held by this tab after the page or the open wallet is left.
  it('closes the connected device when the page is left', async () => {
    const device = opened;
    setOpenPasskey(session());
    const { unmount } = render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());
    getWallets.mockResolvedValue({ items: [wallet()] });
    await connectDevice('Ledger');
    expect(mockCloseDevice).not.toHaveBeenCalled();

    unmount();

    expect(mockCloseDevice.mock.calls).toEqual([[device]]);
  });

  it('closes the connected device when the open wallet changes, and starts again at the selection', async () => {
    const device = opened;
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());
    getWallets.mockResolvedValue({ items: [wallet()] });
    await connectDevice('Ledger');
    getWallets.mockResolvedValue({ items: [] });

    await act(async () => setOpenPasskey(session('mainnet', 'other')));

    expect(mockCloseDevice.mock.calls).toEqual([[device]]);
    expect(screen.queryByRole('heading', { name: ACCOUNT_NAME })).not.toBeInTheDocument();
    expect(devices()).toBeInTheDocument();
    // The new session's selection does not take the focus from the page: the visitor did not change the step.
    expect(screen.getByRole('heading', { name: 'Choose your hardware wallet' })).not.toHaveFocus();
  });

  it('closes the device of a connect whose wallet was locked while registering, and frees the page', async () => {
    const device = opened;
    const registering = deferred<HardwareWalletEntry>();
    createXpubWallet.mockReturnValueOnce(registering.promise);
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());
    await connectDevice('Ledger');
    expect(createXpubWallet).toHaveBeenCalledTimes(1);

    await act(async () => setOpenPasskey(session('mainnet', 'other')));
    await act(async () => registering.resolve(wallet()));

    expect(mockCloseDevice.mock.calls).toEqual([[device]]);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
    expect(devices()).toBeInTheDocument();
  });

  it('shows no refusal of a registration of the session before', async () => {
    const registering = deferred<HardwareWalletEntry>();
    createXpubWallet.mockReturnValueOnce(registering.promise);
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await connectDevice('Ledger');
    await act(async () => setOpenPasskey(session('mainnet', 'other')));
    choose('Ledger');
    await act(async () => registering.reject(new Error('409')));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps the connected device and the account when the same session only changes its receive index', async () => {
    getWallets.mockResolvedValue({ items: [wallet()] });
    const open = session();
    setOpenPasskey(open);
    render(<PasskeyHardwarePage platform={CHROME} />);
    await connectDevice('Ledger');
    const reads = getWallets.mock.calls.length;

    act(() => {
      updateOpenPasskey(open, { receiveIndex: 1 });
    });

    expect(mockCloseDevice).not.toHaveBeenCalled();
    expect(getWallets).toHaveBeenCalledTimes(reads);
    expect(screen.getByRole('heading', { name: ACCOUNT_NAME })).toBeInTheDocument();
  });

  it('frees the page and registers nothing when the wallet changes during a connect', async () => {
    const device = opened;
    const connecting = deferred<typeof opened>();
    mockOpenDevice.mockReturnValueOnce(connecting.promise);
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(1));
    startConnect('BitBox02');

    await act(async () => setOpenPasskey(session('mainnet', 'other')));
    expect(getWallets).toHaveBeenCalledTimes(2);
    expect(devices()).toBeInTheDocument();
    const guide = choose('BitBox02');
    expect(within(guide).queryByRole('status')).not.toBeInTheDocument();
    await act(async () => connecting.resolve(device));

    expect(mockCloseDevice.mock.calls).toEqual([[device]]);
    expect(getWallets).toHaveBeenCalledTimes(2);
    expect(createXpubWallet).not.toHaveBeenCalled();
    expect(within(guide).getByRole('button', { name: 'Connect with USB' })).toBeEnabled();
  });

  it.each([
    [
      'opens its device',
      (old: ReturnType<typeof deferred<typeof opened>>, device: typeof opened) => old.resolve(device),
    ],
    ['fails', (old: ReturnType<typeof deferred<typeof opened>>) => old.reject(new DeviceTransportError('busy', 'x'))],
  ])(
    'keeps the status of a connect in the new session when a connect of the session before %s',
    async (_name, settle) => {
      const oldDevice = signer();
      const old = deferred<typeof opened>();
      const current = deferred<typeof opened>();
      mockOpenDevice.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
      setOpenPasskey(session());
      render(<PasskeyHardwarePage platform={CHROME} />);
      await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(1));
      startConnect('Ledger');

      await act(async () => setOpenPasskey(session('mainnet', 'other')));
      // The new session starts clean, and a connect started there shows its own status.
      const trezor = startConnect('Trezor');
      expect(within(trezor).getByRole('status')).toBeInTheDocument();

      await act(async () => settle(old, oldDevice));

      expect(within(trezor).getByRole('status')).toHaveTextContent(CONNECTING);
      expect(within(trezor).getByRole('button', { name: 'Connect with USB' })).toBeDisabled();
      expect(within(trezor).queryByRole('alert')).not.toBeInTheDocument();
      getWallets.mockResolvedValue({ items: [wallet()] });
      await act(async () => current.resolve(opened));
      expect(screen.getByRole('heading', { name: ACCOUNT_NAME })).toBeInTheDocument();
    },
  );

  it('offers no Ledger on Android while the page may not use Bluetooth', async () => {
    const android: PlatformNavigator = { userAgent: ANDROID_AGENT, usb: {}, bluetooth: {} };
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={android} policy={{ allowsFeature: (feature) => feature !== 'bluetooth' }} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());

    expect(deviceChoice('Ledger')).toHaveTextContent('Not available in this browser');
    expect(deviceChoice('Trezor')).not.toHaveTextContent('Not available in this browser');
    expect(deviceChoice('BitBox02')).toHaveTextContent('Not available in this browser');
    const ledger = choose('Ledger');
    expect(within(ledger).queryByRole('button', { name: 'Connect with Bluetooth' })).not.toBeInTheDocument();
    expect(ledger).toHaveTextContent(
      'This device cannot be connected from a browser on Android. Open the wallet on a computer with Chrome, Edge or Brave.',
    );
    back();
    const trezor = choose('Trezor');
    expect(within(trezor).getByRole('button', { name: 'Connect with USB' })).toBeInTheDocument();
    expect(steps(trezor)).toEqual(TREZOR_STEPS);
  });

  it('guides a Ledger over Bluetooth on Android where the page may use it', async () => {
    const android: PlatformNavigator = { userAgent: ANDROID_AGENT, usb: {}, bluetooth: {} };
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={android} policy={{ allowsFeature: () => true }} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());

    const ledger = choose('Ledger');
    expect(steps(ledger)).toEqual([
      'Switch on Bluetooth and your Ledger',
      'Unlock your Ledger with its PIN',
      'Open the Bitcoin app on your Ledger',
      'Click on "Connect with Bluetooth" and choose your Ledger in the browser window',
      'Confirm on your Ledger when it asks you to',
    ]);
    await act(async () => fireEvent.click(within(ledger).getByRole('button', { name: 'Connect with Bluetooth' })));
    expect(mockOpenDevice).toHaveBeenCalledWith('ledger', 'bluetooth', expect.anything());
  });
});
