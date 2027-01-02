// The signers of @dfx.swiss/wallet/hardware are replaced at their import, the device boundary: no device SDK, no
// device and no browser API is reached. Their own tests (DFXswiss/packages) cover what they ask the device.
const mockLedger = jest.fn();
const mockLedgerBle = jest.fn();
const mockTrezor = jest.fn();
const mockBitBox = jest.fn();
const mockSigner = { connect: jest.fn(), disconnect: jest.fn() };

// Jest 27 does not read the package's `exports`; the subpaths are virtual here.
jest.mock('@dfx.swiss/wallet/hardware/ledger', () => ({ LedgerSigner: mockLedger }), { virtual: true });
jest.mock('@dfx.swiss/wallet/hardware/ledger-ble', () => ({ LedgerBleSigner: mockLedgerBle }), { virtual: true });
jest.mock('@dfx.swiss/wallet/hardware/trezor', () => ({ TrezorSigner: mockTrezor }), { virtual: true });
jest.mock('@dfx.swiss/wallet/hardware/bitbox02', () => ({ BitBox02Signer: mockBitBox }), { virtual: true });

import {
  DEVICE_ERROR_TEXT,
  DeviceTransportError,
  closeDeviceTransport,
  deviceError,
  openDeviceTransport,
  trezorManifest,
} from '../hardware/device-transport';
import type { DeviceSigner } from '../hardware/hardware-signer';

const MAINNET = { bitcoinNetwork: 'mainnet' as const };

async function failure(promise: Promise<unknown>): Promise<DeviceTransportError> {
  try {
    await promise;
  } catch (error) {
    return error as DeviceTransportError;
  }
  throw new Error('no failure');
}

// A signer error as the package throws it: a WalletError with its code and the SDK's error as cause.
function walletError(code: string, cause?: unknown): Error {
  return Object.assign(new Error('device'), { name: 'HardwareWalletError', code, cause });
}

describe('hardware device transport', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSigner.connect.mockResolvedValue({});
    mockSigner.disconnect.mockResolvedValue(undefined);
    [mockLedger, mockLedgerBle, mockTrezor, mockBitBox].forEach((signer) =>
      signer.mockImplementation(() => mockSigner),
    );
  });

  it('connects a Ledger over WebHID and over Bluetooth through its signer', async () => {
    await expect(openDeviceTransport('ledger', 'webhid', MAINNET)).resolves.toBe(mockSigner);
    expect(mockLedger).toHaveBeenCalledWith({ bitcoinNetwork: 'mainnet', gate: undefined });

    await expect(openDeviceTransport('ledger', 'bluetooth', { bitcoinNetwork: 'testnet4' })).resolves.toBe(mockSigner);
    expect(mockLedgerBle).toHaveBeenCalledWith({ bitcoinNetwork: 'testnet4', gate: undefined });
    expect(mockSigner.connect).toHaveBeenCalledTimes(2);
  });

  it('hands the wallet environment to the regtest gate of the signer', async () => {
    await openDeviceTransport('ledger', 'webhid', { bitcoinNetwork: 'regtest', env: 'loc' });
    expect(mockLedger).toHaveBeenCalledWith({ bitcoinNetwork: 'regtest', gate: { env: 'loc' } });
  });

  it('starts Trezor Connect 10 in Trezor Suite (auto) with the app manifest', async () => {
    await expect(openDeviceTransport('trezor', 'webusb', MAINNET)).resolves.toBe(mockSigner);
    expect(mockTrezor).toHaveBeenCalledTimes(1);
    expect(mockTrezor).toHaveBeenCalledWith({
      bitcoinNetwork: 'mainnet',
      gate: undefined,
      manifest: { appName: 'DFX Web Wallet', email: 'support@dfx.swiss', appUrl: window.location.origin },
      settings: { debug: false, coreMode: 'auto' },
    });
    expect(trezorManifest('https://app.example')).toEqual(expect.objectContaining({ appUrl: 'https://app.example' }));
  });

  // Connect 10 rejects `auto` only when the browser refuses the local network access to Suite desktop.
  const localNetworkRefused = () =>
    walletError('hardware-device-error', { code: 'Browser_LocalNetworkPermissionMissing', message: 'refused' });

  it('starts Trezor again with Suite Web when the browser refuses the local network access', async () => {
    mockSigner.connect.mockRejectedValueOnce(localNetworkRefused());
    await expect(openDeviceTransport('trezor', 'webusb', MAINNET)).resolves.toBe(mockSigner);
    expect(mockTrezor).toHaveBeenCalledTimes(2);
    expect(mockTrezor.mock.calls.map(([options]) => options.settings)).toEqual([
      { debug: false, coreMode: 'auto' },
      { debug: false, coreMode: 'suite-web' },
    ]);
    expect(mockSigner.disconnect).toHaveBeenCalledTimes(1);
  });

  it('reports a failed Suite Web start after the refused local network access', async () => {
    mockSigner.connect
      .mockRejectedValueOnce(localNetworkRefused())
      .mockRejectedValueOnce(walletError('hardware-cancelled'));
    const error = await failure(openDeviceTransport('trezor', 'webusb', MAINNET));
    expect(error.code).toBe('cancelled');
    expect(mockTrezor).toHaveBeenCalledTimes(2);
    expect(mockSigner.disconnect).toHaveBeenCalledTimes(2);
  });

  it('starts no Suite Web for another Trezor failure or another device', async () => {
    mockSigner.connect.mockRejectedValueOnce(walletError('hardware-device-error', new Error('Timeout')));
    expect((await failure(openDeviceTransport('trezor', 'webusb', MAINNET))).code).toBe('failed');
    expect(mockTrezor).toHaveBeenCalledTimes(1);

    mockSigner.connect.mockRejectedValueOnce(localNetworkRefused());
    expect((await failure(openDeviceTransport('ledger', 'webhid', MAINNET))).code).toBe('failed');
    expect(mockLedger).toHaveBeenCalledTimes(1);
  });

  it.each([null, undefined, 'bare text', walletError('hardware-device-error')])(
    'starts no Suite Web for a Trezor failure that names no cause (%p)',
    async (thrown) => {
      mockSigner.connect.mockRejectedValueOnce(thrown);
      expect((await failure(openDeviceTransport('trezor', 'webusb', MAINNET))).code).toBe('failed');
      expect(mockTrezor).toHaveBeenCalledTimes(1);
    },
  );

  it('pairs a BitBox02, hands its pairing code to the screen and tells the page when the device goes', async () => {
    const onPairingCode = jest.fn();
    const onClose = jest.fn();
    await expect(openDeviceTransport('bitbox02', 'webhid', { ...MAINNET, onPairingCode, onClose })).resolves.toBe(
      mockSigner,
    );
    expect(mockBitBox).toHaveBeenCalledWith({ bitcoinNetwork: 'mainnet', gate: undefined, onPairingCode, onClose });
  });

  it.each([
    ['ledger', 'webusb'],
    ['trezor', 'webhid'],
    ['bitbox02', 'bluetooth'],
  ] as const)('refuses %s over %s and loads no signer', async (device, transport) => {
    const error = await failure(openDeviceTransport(device, transport, MAINNET));
    expect(error.code).toBe('unavailable');
    expect(error.message).toBe(`${device} does not connect over ${transport}`);
    expect(mockSigner.connect).not.toHaveBeenCalled();
  });

  it('closes the signer when the device does not connect', async () => {
    mockSigner.connect.mockRejectedValueOnce(walletError('hardware-cancelled'));
    const error = await failure(openDeviceTransport('ledger', 'webhid', MAINNET));
    expect(error.code).toBe('cancelled');
    expect(mockSigner.disconnect).toHaveBeenCalledTimes(1);
  });

  describe('a connect that is given up', () => {
    it('asks the browser for no device when it was given up while its signer loaded', async () => {
      const attempt = new AbortController();
      const opening = failure(openDeviceTransport('bitbox02', 'webhid', { ...MAINNET, signal: attempt.signal }));
      attempt.abort();
      expect((await opening).code).toBe('cancelled');
      expect(mockSigner.connect).not.toHaveBeenCalled();
      expect(mockSigner.disconnect).toHaveBeenCalledTimes(1);
    });

    it('closes its signer at once, and again when the device opens all the same', async () => {
      let open!: () => void;
      mockSigner.connect.mockReturnValueOnce(new Promise<void>((resolve) => (open = resolve)));
      const attempt = new AbortController();
      const opening = failure(openDeviceTransport('ledger', 'webhid', { ...MAINNET, signal: attempt.signal }));
      await new Promise((resolve) => setTimeout(resolve));
      expect(mockSigner.connect).toHaveBeenCalledTimes(1);
      attempt.abort();
      expect(mockSigner.disconnect).toHaveBeenCalledTimes(1);
      open();
      expect((await opening).code).toBe('cancelled');
      expect(mockSigner.disconnect).toHaveBeenCalledTimes(2);
    });

    it('starts no Suite Web after it', async () => {
      const attempt = new AbortController();
      mockSigner.connect.mockImplementationOnce(async () => {
        attempt.abort();
        throw localNetworkRefused();
      });
      await failure(openDeviceTransport('trezor', 'webusb', { ...MAINNET, signal: attempt.signal }));
      expect(mockTrezor).toHaveBeenCalledTimes(1);
    });

    it('leaves a device that is open already to the page', async () => {
      const attempt = new AbortController();
      await openDeviceTransport('bitbox02', 'webhid', { ...MAINNET, signal: attempt.signal });
      attempt.abort();
      expect(mockSigner.disconnect).not.toHaveBeenCalled();
    });
  });

  it('reports a signer that cannot be built (for example the regtest gate)', async () => {
    mockLedger.mockImplementationOnce(() => {
      throw walletError('network-not-allowed');
    });
    const error = await failure(openDeviceTransport('ledger', 'webhid', { bitcoinNetwork: 'regtest' }));
    expect(error.code).toBe('failed');
    expect(mockSigner.disconnect).not.toHaveBeenCalled();
  });

  it.each([
    // The signer's own codes, and the SDK errors it keeps as cause: Ledger an Error with its own name, WebHID/WebUSB
    // a DOMException, @bitboxswiss/bitbox-api an Error with a code.
    [walletError('hardware-cancelled'), 'cancelled'],
    [walletError('hardware-not-selected'), 'cancelled'],
    [walletError('hardware-firmware-outdated', { code: 'version', message: 'Unsupported version' }), 'firmware'],
    [walletError('hardware-cancelled', { code: 'pairing-rejected', message: 'Pairing rejected' }), 'pairing-rejected'],
    [walletError('hardware-address-mismatch'), 'mismatch'],
    [walletError('hardware-account-mismatch'), 'mismatch'],
    [walletError('hardware-sdk-unavailable'), 'unavailable'],
    [walletError('hardware-firmware-outdated'), 'firmware'],
    [walletError('hardware-invalid-message'), 'message'],
    [walletError('hardware-not-selected'), 'cancelled'],
    // Only the BitBox02 tells a refusal typed on the device from a closed chooser.
    [Object.assign(walletError('hardware-cancelled'), { device: 'bitbox02' }), 'declined'],
    [Object.assign(walletError('hardware-cancelled'), { device: 'ledger' }), 'cancelled'],
    // A BitBox02 that still holds an earlier request on its screen.
    [
      walletError('hardware-device-error', { code: 'bitbox-invalid-state', message: 'invalid state' }),
      'earlier-request',
    ],
    [walletError('hardware-device-error', new Error('HWW response opcode 2')), 'earlier-request'],
    [
      walletError(
        'hardware-device-error',
        Object.assign(new Error('Access denied to use Ledger device'), { name: 'TransportOpenUserCancelled' }),
      ),
      'cancelled',
    ],
    [walletError('hardware-device-error', new DOMException('No device selected.', 'NotFoundError')), 'cancelled'],
    [walletError('hardware-device-error', { code: 'could-not-open', message: 'Could not open device' }), 'busy'],
    [
      walletError(
        'hardware-device-error',
        Object.assign(new Error('Could not open device'), { code: 'could-not-open' }),
      ),
      'busy',
    ],
    [
      walletError('hardware-device-error', new DOMException('The device is already open.', 'InvalidStateError')),
      'busy',
    ],
    [
      walletError('hardware-device-error', { code: 'pairing-rejected', message: 'Pairing rejected' }),
      'pairing-rejected',
    ],
    [walletError('hardware-device-error', new Error('Timeout')), 'failed'],
    [walletError('hardware-invalid-answer'), 'failed'],
    ['bare text', 'failed'],
    [{}, 'failed'],
    [null, 'failed'],
  ])('maps %p to %s', async (thrown, code) => {
    mockSigner.connect.mockRejectedValueOnce(thrown);
    const error = await failure(openDeviceTransport('ledger', 'webhid', MAINNET));
    expect(error.code).toBe(code);
    expect(DEVICE_ERROR_TEXT[error.code]).toEqual(expect.any(String));
  });

  it('maps plain objects and keeps its own errors', () => {
    expect(deviceError({ code: 'pairing-rejected' }).code).toBe('pairing-rejected');
    expect(deviceError({ message: 'user-abort' }).code).toBe('cancelled');
    const own = new DeviceTransportError('busy', 'x');
    expect(deviceError(own)).toBe(own);
    expect(own.name).toBe('DeviceTransportError');
  });

  it('closes a signer and never throws', async () => {
    await closeDeviceTransport(mockSigner as unknown as DeviceSigner);
    expect(mockSigner.disconnect).toHaveBeenCalledTimes(1);

    const unplugged = { disconnect: jest.fn().mockRejectedValue(new Error('gone')) };
    await expect(closeDeviceTransport(unplugged as unknown as DeviceSigner)).resolves.toBeUndefined();
  });
});
