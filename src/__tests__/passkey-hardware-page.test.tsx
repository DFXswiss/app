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
jest.mock('@dfx.swiss/react', () => ({ useWalletApi: () => mockWalletApi }));
// The wallet environment of the host, for the regtest gate of the signers.
jest.mock('../components/home/wallet/passkey-host', () => ({ walletEnvForHost: () => 'loc' }));
jest.mock('../hardware/device-transport', () => ({
  ...jest.requireActual('../hardware/device-transport'),
  openDeviceTransport: (...args: unknown[]) => mockOpenDevice(...args),
  closeDeviceTransport: (...args: unknown[]) => mockCloseDevice(...args),
}));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import PasskeyHardwarePage from '../components/home/wallet/passkey-hardware-page';
import type { HardwareWalletEntry } from '../components/home/wallet/passkey-hardware-api';
import { setOpenPasskey, updateOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { takeSettingsAsk } from '../components/home/wallet/passkey-settings-return';
import { DeviceTransportError } from '../hardware/device-transport';
import type { DeviceSigner } from '../hardware/hardware-signer';
import type { PlatformNavigator } from '../hardware/platform-support';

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

let opened = signer();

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

  beforeEach(() => {
    jest.clearAllMocks();
    getWallets = jest.fn().mockResolvedValue({ items: [] });
    createXpubWallet = jest.fn().mockResolvedValue(wallet());
    mockWalletApi = { getWallets, createXpubWallet };
    opened = signer();
    mockOpenDevice.mockImplementation(async () => opened);
    mockCloseDevice.mockResolvedValue(undefined);
    setOpenPasskey(undefined);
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

  it('says so while the installed wallet-api client has no wallet management, and calls nothing', () => {
    mockWalletApi = { getConfig: jest.fn() };
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);

    expect(screen.getByRole('status')).toHaveTextContent(
      'Hardware wallets are not available in this version of the wallet yet.',
    );
    const guide = choose('Ledger');
    expect(steps(guide)).toEqual(LEDGER_STEPS);
    expect(within(guide).queryByRole('button', { name: 'Connect with USB' })).not.toBeInTheDocument();
    expect(mockOpenDevice).not.toHaveBeenCalled();
  });

  it('lists the device accounts wallet-api answers for the open network, with their state', async () => {
    getWallets.mockResolvedValue({
      items: [wallet(), wallet({ id: 'w2', descriptor: null, syncState: 'syncing', addresses: [] })],
    });
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);

    const accounts = await screen.findByRole('region', { name: 'Your hardware wallet accounts' });
    // wallet-api filters the list: only the xpub wallets of the open network are asked for, and shown as answered.
    expect(getWallets).toHaveBeenCalledWith({ kind: 'xpub', blockchain: 'Bitcoin' });
    expect(within(accounts).getAllByRole('listitem')).toHaveLength(2);
    expect(within(accounts).getByText('Bitcoin account f23a9c01')).toBeInTheDocument();
    expect(within(accounts).getByText('Up to date')).toBeInTheDocument();
    expect(within(accounts).getByText('Bitcoin account')).toBeInTheDocument();
    expect(within(accounts).getByText('Still loading this account')).toBeInTheDocument();

    // Receive shows the first receive address of wallet-api; without the device it cannot be checked here.
    const [first, second] = within(accounts).getAllByRole('button', { name: 'Receive' });
    fireEvent.click(first);
    expect(first).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('hardware-receive-address')).toHaveTextContent(ADDRESS);
    expect(screen.getByText('Connect the device of this account to check the address on it.')).toBeInTheDocument();
    fireEvent.click(second);
    expect(screen.getByText('This account has no address yet. Try again in a moment.')).toBeInTheDocument();
    fireEvent.click(second);
    expect(second).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('hardware-receive-address')).not.toBeInTheDocument();

    // The guide of a device shows only the accounts that device is connected for: none yet.
    choose('Ledger');
    expect(screen.queryByRole('region', { name: 'Your hardware wallet accounts' })).not.toBeInTheDocument();
    back();
    expect(screen.getByRole('region', { name: 'Your hardware wallet accounts' })).toBeInTheDocument();
  });

  it('shows no account section while wallet-api holds no device account', async () => {
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);

    await waitFor(() => expect(getWallets).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'Your hardware wallet accounts' })).not.toBeInTheDocument();
  });

  it('says when the accounts cannot be loaded, in the selection and in the guide', async () => {
    getWallets.mockRejectedValue(new Error('500'));
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);

    const text = 'Your hardware wallet accounts could not be loaded. Try again later.';
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    choose('Ledger');
    expect(screen.getByRole('alert')).toHaveTextContent(text);
  });

  it('drops an answer for a session that is no longer open', async () => {
    const answer = deferred<{ items: HardwareWalletEntry[] }>();
    const failed = deferred<{ items: HardwareWalletEntry[] }>();
    getWallets.mockReturnValueOnce(answer.promise).mockReturnValueOnce(failed.promise).mockResolvedValue({ items: [] });
    const first = session();
    setOpenPasskey(first);
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(1));

    const second = session('mainnet', 'other');
    act(() => setOpenPasskey(second));
    await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(2));
    act(() => setOpenPasskey(session('mainnet', 'third')));
    await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(3));

    await act(async () => {
      answer.resolve({ items: [wallet()] });
      failed.reject(new Error('late'));
    });
    expect(screen.queryByRole('region', { name: 'Your hardware wallet accounts' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('connects a device, registers its account key with wallet-api and checks the address on the device', async () => {
    const device = opened;
    getWallets.mockResolvedValueOnce({ items: [] }).mockResolvedValue({ items: [wallet()] });
    const open = session();
    setOpenPasskey(open);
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
    // The guide ends with the connected account and the check of its address on the device.
    expect(within(ledger).getByRole('status')).toHaveTextContent(
      'Your Ledger is connected. Check the address on the device before you use it.',
    );
    expect(screen.getByRole('region', { name: 'Your hardware wallet accounts' })).toBeInTheDocument();
    expect(screen.getByTestId('hardware-receive-address')).toHaveTextContent(ADDRESS);
    expect(mockCloseDevice).not.toHaveBeenCalled();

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
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Check the address on the device' })));
    expect(screen.getByRole('alert')).toHaveTextContent('The device shows another address. Do not use this address.');

    // The account derives another address than wallet-api answered.
    device.showAddress.mockResolvedValueOnce('bc1qsomethingelse');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Check the address on the device' })));
    expect(screen.getByRole('alert')).toHaveTextContent('The device shows another address. Do not use this address.');

    device.showAddress.mockRejectedValueOnce(new DeviceTransportError('cancelled', 'x'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Check the address on the device' })));
    expect(screen.getByRole('alert')).toHaveTextContent('No device was selected. Connect your device and try again.');

    // Back to the selection: the account stays listed there, its device still connected for the check.
    back();
    expect(screen.getByRole('group', { name: 'Devices' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check the address on the device' })).toBeEnabled();
    // Another device's guide shows no account of the Ledger and no connected note.
    const trezor = choose('Trezor');
    expect(within(trezor).queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Your hardware wallet accounts' })).not.toBeInTheDocument();
  });

  describe('in the glass design', () => {
    const renderGlass = (platform = CHROME) =>
      render(
        <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
          <PasskeyHardwarePage platform={platform} />
        </GlassDesignContext.Provider>,
      );
    const row = () => screen.getByRole('button', { name: /^Bitcoin account/ });
    const panel = () => document.getElementById(row().getAttribute('aria-controls') as string) as HTMLElement;

    it('returns to the settings from the selection, and without the glass design only to the wallet', async () => {
      setOpenPasskey(session());
      const glass = renderGlass();
      await waitFor(() => expect(getWallets).toHaveBeenCalled());
      expect(screen.getByRole('main')).toContainElement(screen.getByRole('region', { name: 'Hardware wallets' }));
      back();
      expect(mockNavigate.mock.calls).toEqual([['/wallet']]);
      expect(takeSettingsAsk()).toBe(true);
      expect(takeSettingsAsk()).toBe(false);
      glass.unmount();

      render(<PasskeyHardwarePage platform={CHROME} />);
      await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(2));
      expect(screen.queryByRole('main')).not.toBeInTheDocument();
      back();
      expect(takeSettingsAsk()).toBe(false);
    });

    it('asks for no settings while no wallet is open', () => {
      renderGlass();
      back();
      expect(mockNavigate.mock.calls).toEqual([['/wallet']]);
      expect(takeSettingsAsk()).toBe(false);
    });

    it('stays at the selection when the accounts of a connect arrive after Back', async () => {
      const late = deferred<{ items: ReturnType<typeof wallet>[] }>();
      getWallets.mockResolvedValueOnce({ items: [] }).mockReturnValue(late.promise);
      setOpenPasskey(session());
      renderGlass();
      await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(1));
      const connect = within(choose('Ledger')).getByRole('button', { name: 'Connect Ledger with USB' });
      await act(async () => fireEvent.click(connect));
      back();
      await act(async () => late.resolve({ items: [wallet()] }));
      expect(screen.getByRole('group', { name: 'Devices' })).toBeInTheDocument();
      expect(row()).toHaveAttribute('aria-expanded', 'false');
      expect(panel()).not.toBeVisible();
    });

    it('names a connect button by its way alone and unfolds the address of the connected account in its row', async () => {
      const device = opened;
      getWallets.mockResolvedValueOnce({ items: [] }).mockResolvedValue({ items: [wallet()] });
      setOpenPasskey(session());
      renderGlass();
      await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(1));
      const connect = within(choose('Ledger')).getByRole('button', { name: 'Connect Ledger with USB' });
      expect(connect).toHaveTextContent(/^USB$/);
      await act(async () => fireEvent.click(connect));

      // The guide stays: the address is no page of its own.
      expect(guideOf('Ledger')).toBeInTheDocument();
      expect(row()).toHaveAttribute('aria-expanded', 'true');
      const shown = within(panel()).getByTestId('hardware-receive-address');
      expect(shown).toBeVisible();
      // In full, in groups of four.
      expect(within(panel()).getByRole('group', { name: ADDRESS })).toBe(shown);
      expect(shown.textContent?.split(' ').join('')).toBe(ADDRESS);
      expect(shown.textContent?.split(' ')[0]).toBe(ADDRESS.slice(0, 4));
      const writeText = jest.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
      const copyAddress = within(panel()).getByRole('button', { name: 'Copy address' });
      await act(async () => fireEvent.click(copyAddress));
      expect(panel()).toHaveTextContent('Address copied');
      const checking = deferred<string>();
      device.showAddress.mockReturnValueOnce(checking.promise);
      const check = within(panel()).getByRole('button', { name: 'Check the address on the device' });
      fireEvent.click(check);
      // While the device checks the address, it cannot be copied and nothing says that it was.
      expect(copyAddress).toBeDisabled();
      expect(panel()).not.toHaveTextContent('Address copied');
      expect(panel()).toHaveTextContent('Compare the address on the device with the one shown here.');
      expect(check).toBeDisabled();
      expect(row()).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
      await act(async () => checking.resolve(ADDRESS));
      expect(panel()).toHaveTextContent('The device shows the same address.');
      expect(copyAddress).toBeEnabled();

      // Another address on the device keeps its warning, and the address of the page cannot be copied.
      device.showAddress.mockResolvedValueOnce('bc1qsomethingelse');
      await act(async () => fireEvent.click(check));
      expect(within(panel()).getByRole('alert')).toHaveTextContent(
        'The device shows another address. Do not use this address.',
      );
      expect(copyAddress).toBeDisabled();
      // A check that then matches gives it back.
      device.showAddress.mockResolvedValueOnce(ADDRESS);
      await act(async () => fireEvent.click(check));
      expect(copyAddress).toBeEnabled();
      device.showAddress.mockResolvedValueOnce('bc1qsomethingelse');
      await act(async () => fireEvent.click(check));

      // Closed and opened again, and after a check that was cancelled, the warning stands and the address stays locked.
      fireEvent.click(row());
      expect(panel()).not.toBeVisible();
      fireEvent.click(row());
      expect(panel()).toBeVisible();
      const warning = 'The device shows another address. Do not use this address.';
      expect(within(panel()).getByRole('alert')).toHaveTextContent(warning);
      expect(copyAddress).toBeDisabled();
      device.showAddress.mockRejectedValueOnce(new DeviceTransportError('cancelled', 'x'));
      await act(async () => fireEvent.click(check));
      const alerts = within(panel()).getAllByRole('alert');
      expect(alerts.map((note) => note.textContent)).toEqual([
        warning,
        'No device was selected. Connect your device and try again.',
      ]);
      expect(copyAddress).toBeDisabled();
      // Only a match takes the warning away. The answer of a match is not kept over a closed row.
      device.showAddress.mockResolvedValueOnce(ADDRESS);
      await act(async () => fireEvent.click(check));
      expect(within(panel()).queryByRole('alert')).not.toBeInTheDocument();
      fireEvent.click(row());
      fireEvent.click(row());
      expect(panel()).not.toHaveTextContent('The device shows the same address.');
      expect(copyAddress).toBeEnabled();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('shows the address without its check while the device is not connected, and says when there is none', async () => {
      getWallets.mockResolvedValue({ items: [wallet()] });
      setOpenPasskey(session());
      const first = renderGlass();
      await waitFor(() => expect(row()).toBeInTheDocument());
      fireEvent.click(row());
      expect(within(panel()).getByTestId('hardware-receive-address')).toBeVisible();
      expect(within(panel()).queryByRole('button', { name: /Check/ })).not.toBeInTheDocument();
      expect(panel()).toHaveTextContent('Connect the device of this account to check the address on it.');

      // The address is copied in full and without the gaps of its groups; the row says so until it is closed.
      const writeText = jest.fn(() => Promise.resolve());
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
      await act(async () => fireEvent.click(within(panel()).getByRole('button', { name: 'Copy address' })));
      expect(writeText.mock.calls).toEqual([[ADDRESS]]);
      expect(within(panel()).getByRole('status')).toHaveTextContent('Address copied');
      fireEvent.click(row());
      fireEvent.click(row());
      expect(within(panel()).queryByRole('status')).not.toBeInTheDocument();
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      expect(row()).toHaveTextContent('Up to date');
      first.unmount();

      getWallets.mockResolvedValue({ items: [wallet({ addresses: [], syncState: 'syncing' })] });
      renderGlass();
      await waitFor(() => expect(row()).toBeInTheDocument());
      expect(row()).toHaveTextContent('Still loading this account');
      fireEvent.click(row());
      expect(panel()).toHaveTextContent('This account has no address yet. Try again in a moment.');
    });
  });

  it('keeps the connected note of a device when another device did not connect, and hides it while it connects again', async () => {
    getWallets.mockResolvedValue({ items: [wallet()] });
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await screen.findByRole('region', { name: 'Your hardware wallet accounts' });
    const connected = 'Your Ledger is connected. Check the address on the device before you use it.';
    expect(within(await connectDevice('Ledger')).getByRole('status')).toHaveTextContent(connected);
    back();

    mockOpenDevice.mockRejectedValueOnce(new DeviceTransportError('busy', 'in use'));
    expect(within(await connectDevice('Trezor')).getByRole('alert')).toBeInTheDocument();
    back();

    const ledger = choose('Ledger');
    expect(within(ledger).getByRole('status')).toHaveTextContent(connected);
    expect(screen.getByRole('button', { name: 'Check the address on the device' })).toBeEnabled();

    // While the Ledger itself connects again, its guide shows the connect status instead of the note.
    const again = deferred<typeof opened>();
    mockOpenDevice.mockReturnValueOnce(again.promise);
    fireEvent.click(within(ledger).getByRole('button', { name: 'Connect with USB' }));
    expect(within(ledger).getByRole('status')).toHaveTextContent(CONNECTING);
    await act(async () => again.resolve(signer()));
    expect(within(ledger).getByRole('status')).toHaveTextContent(connected);
  });

  // wallet-api decides whether an account key is registered already: the page sends it and shows the refusal of a key it
  // holds in another form (the passkey wallet, an imported seed, an xpub wallet with another descriptor).
  it('sends an account wallet-api holds in another form and shows its refusal, on a test network', async () => {
    getWallets.mockResolvedValue({ items: [wallet({ blockchains: ['BitcoinTestnet4'] })] });
    createXpubWallet.mockRejectedValue({ statusCode: 409, code: 'DescriptorRegisteredInAccount' });
    setOpenPasskey(session('testnet4'));
    render(<PasskeyHardwarePage platform={CHROME} />);
    await screen.findByRole('region', { name: 'Your hardware wallet accounts' });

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
    // The error belongs to the guide of the Trezor: another device's guide does not show it.
    back();
    expect(within(choose('Ledger')).queryByRole('alert')).not.toBeInTheDocument();
    back();
    expect(within(choose('Trezor')).getByRole('alert')).toHaveTextContent('This account is already in your wallet.');
  });

  // A device registered before (another visit, a reload): wallet-api answers its existing xpub wallet (200,
  // wallet-api#117), the page keeps the device for that wallet and checks the address on it.
  it('connects a device registered before to the existing wallet wallet-api answers and checks the address', async () => {
    const device = opened;
    getWallets.mockResolvedValue({ items: [wallet()] });
    createXpubWallet.mockResolvedValue(wallet());
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await screen.findByRole('region', { name: 'Your hardware wallet accounts' });
    // Before a connect the account shows its address and asks for its device.
    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    expect(screen.getByText('Connect the device of this account to check the address on it.')).toBeInTheDocument();

    await connectDevice('Ledger');

    expect(createXpubWallet).toHaveBeenCalledTimes(1);
    expect(mockCloseDevice).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // Still one account: the answered wallet is the one listed, not a second one.
    expect(screen.getAllByRole('button', { name: 'Receive' })).toHaveLength(1);
    expect(screen.getByTestId('hardware-receive-address')).toHaveTextContent(ADDRESS);

    device.showAddress.mockResolvedValueOnce(ADDRESS);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Check the address on the device' })));
    expect(device.showAddress).toHaveBeenCalledWith(0, 0);
    expect(screen.getByText('The device shows the same address.')).toBeInTheDocument();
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
    const bitbox = startConnect('BitBox02');
    // Before the device shows its code the guide keeps its connect steps.
    expect(steps(bitbox)).toEqual(BITBOX_STEPS);
    expect(within(bitbox).getByRole('status')).toHaveTextContent(CONNECTING);

    act(() => pairingCode?.('ABCD EFGH'));
    expect(steps(bitbox)).toEqual(BITBOX_PAIRING_STEPS);
    expect(within(bitbox).getByRole('status')).toHaveTextContent(
      'Check that your device shows this pairing code, then confirm it there: ABCD EFGH',
    );
    await act(async () => pairing.resolve(opened));
    expect(steps(bitbox)).toEqual(BITBOX_STEPS);
  });

  it('closes the device and asks wallet-api nothing when the signer holds no account', async () => {
    opened = signer(null);
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(1));

    const ledger = await connectDevice('Ledger');

    expect(mockCloseDevice).toHaveBeenCalledWith(opened);
    expect(within(ledger).getByRole('alert')).toHaveTextContent('The account could not be added. Try again.');
    expect(getWallets).toHaveBeenCalledTimes(1);
    expect(createXpubWallet).not.toHaveBeenCalled();
  });

  it('says why a device did not open, and closes nothing', async () => {
    mockOpenDevice.mockRejectedValueOnce(new DeviceTransportError('busy', 'in use'));
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());

    const ledger = await connectDevice('Ledger');

    expect(within(ledger).getByRole('alert')).toHaveTextContent(
      'Another app is using the device. Close Ledger Live, BitBoxApp or Trezor Suite and try again.',
    );
    expect(mockCloseDevice).not.toHaveBeenCalled();
    // The guide stays open with its steps, so the visitor can try again.
    expect(steps(ledger)).toEqual(LEDGER_STEPS);
    expect(within(ledger).getByRole('button', { name: 'Connect with USB' })).toBeEnabled();
  });

  // No seed and no private key leaves the device: a signer that answers anything but a public account key is
  // refused before wallet-api is asked anything, and the device is closed.
  it.each([
    ['a private extended key', `[f23a9c01/84'/0'/0']${XPRV}`],
    ['a seed phrase', 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'],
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
    expect(document.body.textContent).not.toContain(answer);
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

  // No device stays held by this tab after the page or the open wallet is left.
  it('closes the connected device when the page is left', async () => {
    const device = opened;
    setOpenPasskey(session());
    const { unmount } = render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());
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
    await connectDevice('Ledger');

    act(() => setOpenPasskey(session('mainnet', 'other')));

    expect(mockCloseDevice.mock.calls).toEqual([[device]]);
    expect(screen.queryByRole('button', { name: 'Check the address on the device' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Connect your Ledger' })).not.toBeInTheDocument();
    expect(devices()).toBeInTheDocument();
    // The new session's selection does not take the focus from the page: the visitor did not change the step.
    expect(screen.getByRole('heading', { name: 'Choose your hardware wallet' })).not.toHaveFocus();
  });

  it('closes a held device before it connects it again, and keeps one device per account', async () => {
    const first = signer();
    const again = signer();
    const trezor = signer();
    mockOpenDevice
      .mockImplementationOnce(async () => first)
      .mockImplementationOnce(async () => again)
      .mockImplementationOnce(async () => trezor);
    getWallets.mockResolvedValue({ items: [wallet()] });
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());

    const ledger = await connectDevice('Ledger');
    expect(mockCloseDevice).not.toHaveBeenCalled();
    // The same Ledger again: the tab closes it first, so the device can be opened.
    await act(async () => fireEvent.click(within(ledger).getByRole('button', { name: 'Connect with USB' })));
    expect(mockCloseDevice.mock.calls).toEqual([[first]]);
    expect(mockCloseDevice.mock.invocationCallOrder[0]).toBeLessThan(mockOpenDevice.mock.invocationCallOrder[1]);

    // A Trezor with the same seed answers the same account: the Ledger stays untouched until the account is known,
    // then only the device connected last stays open for it.
    back();
    await connectDevice('Trezor');
    expect(mockCloseDevice.mock.calls).toEqual([[first], [again]]);

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Check the address on the device' })));
    expect(trezor.showAddress).toHaveBeenCalledWith(0, 0);
    expect(again.showAddress).not.toHaveBeenCalled();
    // The account now belongs to the Trezor: the Ledger's guide no longer shows it.
    back();
    choose('Ledger');
    expect(screen.queryByRole('region', { name: 'Your hardware wallet accounts' })).not.toBeInTheDocument();
  });

  it('closes the device of a connect that ends after the page was left', async () => {
    const device = opened;
    const connecting = deferred<typeof opened>();
    mockOpenDevice.mockReturnValueOnce(connecting.promise);
    setOpenPasskey(session());
    const { unmount } = render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());
    startConnect('Ledger');

    unmount();
    expect(mockCloseDevice).not.toHaveBeenCalled();
    await act(async () => connecting.resolve(device));

    await waitFor(() => expect(mockCloseDevice.mock.calls).toEqual([[device]]));
    // Nothing is written to wallet-api for a page that was left.
    expect(getWallets).toHaveBeenCalledTimes(1);
    expect(createXpubWallet).not.toHaveBeenCalled();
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

    act(() => setOpenPasskey(session('mainnet', 'other')));
    await act(async () => registering.resolve(wallet()));

    expect(mockCloseDevice.mock.calls).toEqual([[device]]);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Check the address on the device' })).not.toBeInTheDocument();
  });

  it('closes the device and reads nothing more when the page is left while the connect registers', async () => {
    const device = opened;
    const registering = deferred<HardwareWalletEntry>();
    createXpubWallet.mockReturnValueOnce(registering.promise);
    setOpenPasskey(session());
    const { unmount } = render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(1));
    await connectDevice('Ledger');
    expect(createXpubWallet).toHaveBeenCalledTimes(1);

    unmount();
    await act(async () => registering.resolve(wallet()));

    expect(getWallets).toHaveBeenCalledTimes(1);
    expect(mockCloseDevice.mock.calls).toEqual([[device]]);
  });

  it('keeps the connected device and the guide when the same session only changes its receive index', async () => {
    getWallets.mockResolvedValue({ items: [wallet()] });
    const open = session();
    setOpenPasskey(open);
    render(<PasskeyHardwarePage platform={CHROME} />);
    await screen.findByRole('region', { name: 'Your hardware wallet accounts' });
    await connectDevice('Ledger');
    const reads = getWallets.mock.calls.length;

    act(() => updateOpenPasskey(open, { receiveIndex: 1 }));

    expect(mockCloseDevice).not.toHaveBeenCalled();
    expect(getWallets).toHaveBeenCalledTimes(reads);
    expect(guideOf('Ledger')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check the address on the device' })).toBeEnabled();
  });

  it('completes a connect while the same session only changes its receive index', async () => {
    const device = opened;
    const connecting = deferred<typeof opened>();
    mockOpenDevice.mockReturnValueOnce(connecting.promise);
    const open = session();
    setOpenPasskey(open);
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());
    startConnect('Ledger');

    act(() => updateOpenPasskey(open, { addressLimitReached: true }));
    // The list read after the registration, for the same session, shows the new account.
    getWallets.mockResolvedValue({ items: [wallet()] });
    await act(async () => connecting.resolve(device));

    expect(createXpubWallet).toHaveBeenCalledTimes(1);
    expect(mockCloseDevice).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Check the address on the device' })).toBeEnabled();
  });

  it('frees the page and registers nothing when the wallet changes during a connect', async () => {
    const device = opened;
    let pairingCode: ((code: string) => void) | undefined;
    const connecting = deferred<typeof opened>();
    mockOpenDevice.mockImplementationOnce((_device, _transport, options: { onPairingCode: (code: string) => void }) => {
      pairingCode = options.onPairingCode;
      return connecting.promise;
    });
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(1));
    startConnect('BitBox02');

    act(() => setOpenPasskey(session('mainnet', 'other')));
    await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(2));
    // The new session starts at the selection; a pairing code of the connect the wallet left is not shown in it.
    expect(devices()).toBeInTheDocument();
    act(() => pairingCode?.('ABCD EFGH'));
    expect(screen.queryByText(/ABCD EFGH/)).not.toBeInTheDocument();
    const bitbox = choose('BitBox02');
    expect(steps(bitbox)).toEqual(BITBOX_STEPS);
    await act(async () => connecting.resolve(device));

    expect(mockCloseDevice.mock.calls).toEqual([[device]]);
    expect(getWallets).toHaveBeenCalledTimes(2);
    expect(createXpubWallet).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(within(bitbox).getByRole('button', { name: 'Connect with USB' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
  });

  it('shows no error of a connect that failed after the wallet changed', async () => {
    const connecting = deferred<typeof opened>();
    mockOpenDevice.mockReturnValueOnce(connecting.promise);
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());
    startConnect('Ledger');

    act(() => setOpenPasskey(session('mainnet', 'other')));
    const ledger = choose('Ledger');
    await act(async () => connecting.reject(new DeviceTransportError('cancelled', 'x')));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(within(ledger).getByRole('button', { name: 'Connect with USB' })).toBeEnabled();
  });

  it('says when wallet-api refuses the account', async () => {
    createXpubWallet.mockRejectedValue(new Error('409'));
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());

    const ledger = await connectDevice('Ledger');

    expect(within(ledger).getByRole('alert')).toHaveTextContent('The account could not be added. Try again.');
    expect(mockCloseDevice).toHaveBeenCalledWith(opened);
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
      await act(async () => current.resolve(opened));
      expect(within(trezor).queryByText(CONNECTING)).not.toBeInTheDocument();
      // The Ledger of the session before shows nothing either.
      back();
      expect(within(choose('Ledger')).queryByRole('alert')).not.toBeInTheDocument();
    },
  );

  it('registers the account again on another test network than the one it is registered on', async () => {
    // The account is registered on regtest only, so wallet-api answers no device account for testnet4.
    getWallets.mockResolvedValue({ items: [] });
    setOpenPasskey(session('testnet4'));
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalledWith({ kind: 'xpub', blockchain: 'BitcoinTestnet4' }));

    await connectDevice('Ledger');

    expect(createXpubWallet).toHaveBeenCalledWith({
      blockchain: 'BitcoinTestnet4',
      extendedKey: ORIGIN_KEY,
      scriptType: 'wpkh',
    });
  });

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

  it('starts a new session without the error, the chosen account or the address check of the one before', async () => {
    getWallets.mockResolvedValue({ items: [wallet()] });
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await screen.findByRole('region', { name: 'Your hardware wallet accounts' });
    await connectDevice('Ledger');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Check the address on the device' })));
    expect(screen.getByText('The device shows the same address.')).toBeInTheDocument();
    mockOpenDevice.mockRejectedValueOnce(new DeviceTransportError('busy', 'in use'));
    back();
    const trezor = await connectDevice('Trezor');
    expect(within(trezor).getByRole('alert')).toBeInTheDocument();

    getWallets.mockRejectedValueOnce(new Error('500'));
    await act(async () => setOpenPasskey(session('mainnet', 'other')));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Your hardware wallet accounts could not be loaded. Try again later.',
    );
    expect(within(choose('Trezor')).queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    back();

    await act(async () => setOpenPasskey(session('mainnet', 'third')));
    // The load error of the session before is gone, and no account is chosen.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await screen.findByRole('region', { name: 'Your hardware wallet accounts' });
    expect(screen.getByRole('button', { name: 'Receive' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('The device shows the same address.')).not.toBeInTheDocument();
  });

  it.each([
    ['an address', (check: ReturnType<typeof deferred<string>>) => check.resolve(ADDRESS)],
    ['an error', (check: ReturnType<typeof deferred<string>>) => check.reject(new DeviceTransportError('failed', 'x'))],
  ])('shows nothing of an address check that answers %s after the session changed', async (_name, settle) => {
    const device = opened;
    getWallets.mockResolvedValue({ items: [wallet()] });
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await screen.findByRole('region', { name: 'Your hardware wallet accounts' });
    await connectDevice('Ledger');
    const checking = deferred<string>();
    device.showAddress.mockReturnValueOnce(checking.promise);
    fireEvent.click(screen.getByRole('button', { name: 'Check the address on the device' }));
    expect(screen.getByText('Compare the address on the device with the one shown here.')).toBeInTheDocument();

    await act(async () => setOpenPasskey(session('mainnet', 'other')));
    expect(mockCloseDevice.mock.calls).toEqual([[device]]);
    await act(async () => settle(checking));

    await screen.findByRole('region', { name: 'Your hardware wallet accounts' });
    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    expect(screen.queryByText('The device shows the same address.')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText('Compare the address on the device with the one shown here.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
  });
});
