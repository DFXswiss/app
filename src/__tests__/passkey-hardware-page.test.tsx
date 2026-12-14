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
import PasskeyHardwarePage from '../components/home/wallet/passkey-hardware-page';
import type { HardwareWalletEntry } from '../components/home/wallet/passkey-hardware-api';
import { setOpenPasskey, updateOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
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

const XPUB =
  'xpub6CatWdiZiodmUeTDp8LT5or8nmbKNcuyvz7WyksVFkKB4RHwCD3XyuvPEbvqAQY3rAPshWcMLoP2fMFMKHPJ4ZeZXYVUhLv1VMrjPC7PW6V';
const ADDRESS = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
// The private master key of the BIP-32 test vector 1 (public test data, no funds).
const XPRV =
  'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi';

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

  it('asks to open the wallet first while no passkey is open', () => {
    render(<PasskeyHardwarePage platform={CHROME} />);

    expect(screen.getByText('Open your wallet first to add a hardware wallet.')).toBeInTheDocument();
    // The devices this browser reaches are named, but nothing connects before the wallet is open.
    const devices = screen.getByRole('list', { name: 'Devices' });
    expect(
      within(devices)
        .getAllByRole('heading')
        .map((heading) => heading.textContent),
    ).toEqual(['Ledger', 'Trezor', 'BitBox02']);
    expect(within(devices).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open wallet' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(mockNavigate.mock.calls).toEqual([['/wallet'], ['/wallet']]);
    expect(getWallets).not.toHaveBeenCalled();
  });

  it('explains every device on a browser that cannot reach one', async () => {
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={SAFARI} />);

    const devices = screen.getByRole('list', { name: 'Devices' });
    expect(
      within(devices).getAllByText(
        'Safari cannot connect to a hardware wallet. Open the wallet in Chrome, Edge or Brave.',
      ),
    ).toHaveLength(3);
    expect(within(devices).queryByRole('button')).not.toBeInTheDocument();
    await waitFor(() => expect(getWallets).toHaveBeenCalled());
  });

  it('reads the browser itself when no platform is given', async () => {
    setOpenPasskey(session());
    render(<PasskeyHardwarePage />);

    // jsdom has neither WebHID nor WebUSB.
    expect(
      screen.getAllByText(
        'This browser cannot connect to this device. Open the wallet in a current version of Chrome, Edge or Brave.',
      ),
    ).toHaveLength(3);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());
  });

  it('says so while the installed wallet-api client has no wallet management, and calls nothing', () => {
    mockWalletApi = { getConfig: jest.fn() };
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);

    expect(screen.getByRole('status')).toHaveTextContent(
      'Hardware wallets are not available in this version of the wallet yet.',
    );
    expect(screen.queryByRole('button', { name: 'Connect with USB' })).not.toBeInTheDocument();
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
  });

  it('shows no account section while wallet-api holds no device account', async () => {
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);

    await waitFor(() => expect(getWallets).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'Your hardware wallet accounts' })).not.toBeInTheDocument();
  });

  it('says when the accounts cannot be loaded', async () => {
    getWallets.mockRejectedValue(new Error('500'));
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your hardware wallet accounts could not be loaded. Try again later.',
    );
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

    const ledger = screen.getByRole('heading', { name: 'Ledger' }).closest('li') as HTMLElement;
    const connecting = deferred<typeof opened>();
    mockOpenDevice.mockReturnValueOnce(connecting.promise);
    fireEvent.click(within(ledger).getByRole('button', { name: 'Connect with USB' }));
    expect(within(ledger).getByRole('status')).toHaveTextContent(
      'Unlock your device, open the Bitcoin app and confirm on the device.',
    );
    expect(within(ledger).getByRole('button', { name: 'Connect with USB' })).toBeDisabled();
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
  });

  // wallet-api decides whether an account key is registered already: the page sends it and shows the refusal of a key it
  // holds in another form (the passkey wallet, an imported seed, an xpub wallet with another descriptor).
  it('sends an account wallet-api holds in another form and shows its refusal, on a test network', async () => {
    getWallets.mockResolvedValue({ items: [wallet({ blockchains: ['BitcoinTestnet4'] })] });
    createXpubWallet.mockRejectedValue({ statusCode: 409, code: 'DescriptorRegisteredInAccount' });
    setOpenPasskey(session('testnet4'));
    render(<PasskeyHardwarePage platform={CHROME} />);
    await screen.findByRole('region', { name: 'Your hardware wallet accounts' });

    const trezor = screen.getByRole('heading', { name: 'Trezor' }).closest('li') as HTMLElement;
    await act(async () => fireEvent.click(within(trezor).getByRole('button', { name: 'Connect with USB' })));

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

    await act(async () => fireEvent.click(screen.getAllByRole('button', { name: 'Connect with USB' })[0]));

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

  it('shows the BitBox02 pairing code while the device waits for its confirmation', async () => {
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());

    const pairing = deferred<typeof opened>();
    mockOpenDevice.mockImplementationOnce((_device, _transport, options: { onPairingCode: (code: string) => void }) => {
      options.onPairingCode('ABCD EFGH');
      return pairing.promise;
    });
    const bitbox = screen.getByRole('heading', { name: 'BitBox02' }).closest('li') as HTMLElement;
    fireEvent.click(within(bitbox).getByRole('button', { name: 'Connect with USB' }));
    expect(within(bitbox).getByRole('status')).toHaveTextContent(
      'Check that your device shows this pairing code, then confirm it there: ABCD EFGH',
    );
    await act(async () => pairing.resolve(opened));
  });

  it('closes the device and asks wallet-api nothing when the signer holds no account', async () => {
    opened = signer(null);
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(1));

    const ledger = screen.getByRole('heading', { name: 'Ledger' }).closest('li') as HTMLElement;
    await act(async () => fireEvent.click(within(ledger).getByRole('button', { name: 'Connect with USB' })));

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

    const ledger = screen.getByRole('heading', { name: 'Ledger' }).closest('li') as HTMLElement;
    await act(async () => fireEvent.click(within(ledger).getByRole('button', { name: 'Connect with USB' })));

    expect(within(ledger).getByRole('alert')).toHaveTextContent(
      'Another app is using the device. Close Ledger Live, BitBoxApp or Trezor Suite and try again.',
    );
    expect(mockCloseDevice).not.toHaveBeenCalled();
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

    const ledger = screen.getByRole('heading', { name: 'Ledger' }).closest('li') as HTMLElement;
    await act(async () => fireEvent.click(within(ledger).getByRole('button', { name: 'Connect with USB' })));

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

    const ledger = screen.getByRole('heading', { name: 'Ledger' }).closest('li') as HTMLElement;
    await act(async () => fireEvent.click(within(ledger).getByRole('button', { name: 'Connect with USB' })));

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
  async function connectLedger(): Promise<void> {
    const ledger = screen.getByRole('heading', { name: 'Ledger' }).closest('li') as HTMLElement;
    await act(async () => fireEvent.click(within(ledger).getByRole('button', { name: 'Connect with USB' })));
  }

  it('closes the connected device when the page is left', async () => {
    const device = opened;
    setOpenPasskey(session());
    const { unmount } = render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());
    await connectLedger();
    expect(mockCloseDevice).not.toHaveBeenCalled();

    unmount();

    expect(mockCloseDevice.mock.calls).toEqual([[device]]);
  });

  it('closes the connected device when the open wallet changes', async () => {
    const device = opened;
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());
    await connectLedger();

    act(() => setOpenPasskey(session('mainnet', 'other')));

    expect(mockCloseDevice.mock.calls).toEqual([[device]]);
    expect(screen.queryByRole('button', { name: 'Check the address on the device' })).not.toBeInTheDocument();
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

    await connectLedger();
    expect(mockCloseDevice).not.toHaveBeenCalled();
    // The same Ledger again: the tab closes it first, so the device can be opened.
    await connectLedger();
    expect(mockCloseDevice.mock.calls).toEqual([[first]]);
    expect(mockCloseDevice.mock.invocationCallOrder[0]).toBeLessThan(mockOpenDevice.mock.invocationCallOrder[1]);

    // A Trezor with the same seed answers the same account: the Ledger stays untouched until the account is known,
    // then only the device connected last stays open for it.
    const trezorItem = screen.getByRole('heading', { name: 'Trezor' }).closest('li') as HTMLElement;
    await act(async () => fireEvent.click(within(trezorItem).getByRole('button', { name: 'Connect with USB' })));
    expect(mockCloseDevice.mock.calls).toEqual([[first], [again]]);

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Check the address on the device' })));
    expect(trezor.showAddress).toHaveBeenCalledWith(0, 0);
    expect(again.showAddress).not.toHaveBeenCalled();
  });

  it('closes the device of a connect that ends after the page was left', async () => {
    const device = opened;
    const connecting = deferred<typeof opened>();
    mockOpenDevice.mockReturnValueOnce(connecting.promise);
    setOpenPasskey(session());
    const { unmount } = render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalled());
    const ledger = screen.getByRole('heading', { name: 'Ledger' }).closest('li') as HTMLElement;
    fireEvent.click(within(ledger).getByRole('button', { name: 'Connect with USB' }));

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
    await connectLedger();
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
    await connectLedger();
    expect(createXpubWallet).toHaveBeenCalledTimes(1);

    unmount();
    await act(async () => registering.resolve(wallet()));

    expect(getWallets).toHaveBeenCalledTimes(1);
    expect(mockCloseDevice.mock.calls).toEqual([[device]]);
  });

  it('keeps the connected device when the same session only changes its receive index', async () => {
    getWallets.mockResolvedValue({ items: [wallet()] });
    const open = session();
    setOpenPasskey(open);
    render(<PasskeyHardwarePage platform={CHROME} />);
    await screen.findByRole('region', { name: 'Your hardware wallet accounts' });
    await connectLedger();
    const reads = getWallets.mock.calls.length;

    act(() => updateOpenPasskey(open, { receiveIndex: 1 }));

    expect(mockCloseDevice).not.toHaveBeenCalled();
    expect(getWallets).toHaveBeenCalledTimes(reads);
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
    const ledger = screen.getByRole('heading', { name: 'Ledger' }).closest('li') as HTMLElement;
    fireEvent.click(within(ledger).getByRole('button', { name: 'Connect with USB' }));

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
    const bitbox = screen.getByRole('heading', { name: 'BitBox02' }).closest('li') as HTMLElement;
    fireEvent.click(within(bitbox).getByRole('button', { name: 'Connect with USB' }));

    act(() => setOpenPasskey(session('mainnet', 'other')));
    await waitFor(() => expect(getWallets).toHaveBeenCalledTimes(2));
    // A pairing code of the connect the wallet left is not shown in the new session.
    act(() => pairingCode?.('ABCD EFGH'));
    expect(screen.queryByText(/ABCD EFGH/)).not.toBeInTheDocument();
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
    const ledger = screen.getByRole('heading', { name: 'Ledger' }).closest('li') as HTMLElement;
    fireEvent.click(within(ledger).getByRole('button', { name: 'Connect with USB' }));

    act(() => setOpenPasskey(session('mainnet', 'other')));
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

    const ledger = screen.getByRole('heading', { name: 'Ledger' }).closest('li') as HTMLElement;
    await act(async () => fireEvent.click(within(ledger).getByRole('button', { name: 'Connect with USB' })));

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
      const ledger = screen.getByRole('heading', { name: 'Ledger' }).closest('li') as HTMLElement;
      fireEvent.click(within(ledger).getByRole('button', { name: 'Connect with USB' }));

      await act(async () => setOpenPasskey(session('mainnet', 'other')));
      // The new session starts clean, and a connect started there shows its own status.
      const trezor = screen.getByRole('heading', { name: 'Trezor' }).closest('li') as HTMLElement;
      fireEvent.click(within(trezor).getByRole('button', { name: 'Connect with USB' }));
      expect(within(trezor).getByRole('status')).toBeInTheDocument();

      await act(async () => settle(old, oldDevice));

      expect(within(trezor).getByRole('status')).toHaveTextContent(
        'Unlock your device, open the Bitcoin app and confirm on the device.',
      );
      expect(within(trezor).getByRole('button', { name: 'Connect with USB' })).toBeDisabled();
      expect(within(ledger).queryByRole('alert')).not.toBeInTheDocument();
      await act(async () => current.resolve(opened));
      expect(within(trezor).queryByRole('status')).not.toBeInTheDocument();
    },
  );

  it('registers the account again on another test network than the one it is registered on', async () => {
    // The account is registered on regtest only, so wallet-api answers no device account for testnet4.
    getWallets.mockResolvedValue({ items: [] });
    setOpenPasskey(session('testnet4'));
    render(<PasskeyHardwarePage platform={CHROME} />);
    await waitFor(() => expect(getWallets).toHaveBeenCalledWith({ kind: 'xpub', blockchain: 'BitcoinTestnet4' }));

    await connectLedger();

    expect(createXpubWallet).toHaveBeenCalledWith({
      blockchain: 'BitcoinTestnet4',
      extendedKey: ORIGIN_KEY,
      scriptType: 'wpkh',
    });
  });

  it('offers no Ledger on Android while the page may not use Bluetooth', () => {
    const android: PlatformNavigator = {
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      usb: {},
      bluetooth: {},
    };
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={android} policy={{ allowsFeature: (feature) => feature !== 'bluetooth' }} />);

    expect(screen.queryByRole('button', { name: 'Connect with Bluetooth' })).not.toBeInTheDocument();
    const ledger = screen.getByRole('heading', { name: 'Ledger' }).closest('li') as HTMLElement;
    expect(ledger).toHaveTextContent(
      'This device cannot be connected from a browser on Android. Open the wallet on a computer with Chrome, Edge or Brave.',
    );
    const trezor = screen.getByRole('heading', { name: 'Trezor' }).closest('li') as HTMLElement;
    expect(within(trezor).getByRole('button', { name: 'Connect with USB' })).toBeInTheDocument();
  });

  it('starts a new session without the error, the chosen account or the address check of the one before', async () => {
    getWallets.mockResolvedValue({ items: [wallet()] });
    setOpenPasskey(session());
    render(<PasskeyHardwarePage platform={CHROME} />);
    await screen.findByRole('region', { name: 'Your hardware wallet accounts' });
    await connectLedger();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Check the address on the device' })));
    expect(screen.getByText('The device shows the same address.')).toBeInTheDocument();
    mockOpenDevice.mockRejectedValueOnce(new DeviceTransportError('busy', 'in use'));
    const trezor = screen.getByRole('heading', { name: 'Trezor' }).closest('li') as HTMLElement;
    await act(async () => fireEvent.click(within(trezor).getByRole('button', { name: 'Connect with USB' })));
    expect(within(trezor).getByRole('alert')).toBeInTheDocument();

    getWallets.mockRejectedValueOnce(new Error('500'));
    await act(async () => setOpenPasskey(session('mainnet', 'other')));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Your hardware wallet accounts could not be loaded. Try again later.',
    );
    expect(within(trezor).queryByRole('alert')).not.toBeInTheDocument();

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
    await connectLedger();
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
