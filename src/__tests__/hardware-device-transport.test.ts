// The device SDKs are replaced at their import, the transport boundary: no device and no browser API is reached.
const mockHidCreate = jest.fn();
const mockBleCreate = jest.fn();
const mockTrezor = { init: jest.fn(), dispose: jest.fn() };
const mockBitBoxConnect = jest.fn();

jest.mock('@ledgerhq/hw-transport-webhid', () => ({ __esModule: true, default: { create: () => mockHidCreate() } }));
jest.mock('@ledgerhq/hw-transport-web-ble', () => ({ __esModule: true, default: { create: () => mockBleCreate() } }));
jest.mock('@trezor/connect-web', () => ({ __esModule: true, default: mockTrezor }));
// bitbox-api ships only an ES module with WebAssembly, which Jest does not resolve; the mock stands in for it.
jest.mock('bitbox-api', () => ({ bitbox02ConnectWebHID: (onClose: () => void) => mockBitBoxConnect(onClose) }), {
  virtual: true,
});

import {
  DEVICE_ERROR_TEXT,
  DeviceTransportError,
  closeDeviceTransport,
  deviceError,
  openDeviceTransport,
  type OpenDevice,
} from '../hardware/device-transport';

function pairing(code: string | undefined, paired: unknown) {
  return {
    unlockAndPair: jest.fn(async () => ({ getPairingCode: () => code, waitConfirm: jest.fn(async () => paired) })),
  };
}

async function failure(promise: Promise<unknown>): Promise<DeviceTransportError> {
  try {
    await promise;
  } catch (error) {
    return error as DeviceTransportError;
  }
  throw new Error('no failure');
}

describe('hardware device transport', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTrezor.init.mockResolvedValue(undefined);
  });

  it('opens a Ledger over WebHID and over Bluetooth', async () => {
    const hid = { close: jest.fn() };
    const ble = { close: jest.fn() };
    mockHidCreate.mockResolvedValue(hid);
    mockBleCreate.mockResolvedValue(ble);

    await expect(openDeviceTransport('ledger', 'webhid')).resolves.toEqual({
      device: 'ledger',
      transport: 'webhid',
      ledger: hid,
    });
    await expect(openDeviceTransport('ledger', 'bluetooth')).resolves.toEqual({
      device: 'ledger',
      transport: 'bluetooth',
      ledger: ble,
    });
  });

  it('starts Trezor Connect over WebUSB with the app manifest, also when it was started before', async () => {
    await expect(openDeviceTransport('trezor', 'webusb')).resolves.toEqual({
      device: 'trezor',
      transport: 'webusb',
      trezor: mockTrezor,
    });
    expect(mockTrezor.init).toHaveBeenCalledWith(
      expect.objectContaining({
        popup: true,
        transports: ['WebUsbTransport'],
        manifest: expect.objectContaining({ appName: 'DFX Wallet', appUrl: window.location.origin }),
      }),
    );

    mockTrezor.init.mockRejectedValueOnce(new Error('TrezorConnect has been already initialized'));
    await expect(openDeviceTransport('trezor', 'webusb')).resolves.toMatchObject({ device: 'trezor' });
  });

  it('reports a Trezor Connect that does not start', async () => {
    mockTrezor.init.mockRejectedValueOnce(new Error('Init_IframeBlocked'));

    const error = await failure(openDeviceTransport('trezor', 'webusb'));
    expect(error).toBeInstanceOf(DeviceTransportError);
    expect(error.code).toBe('unavailable');
  });

  it('pairs a BitBox02 and shows its pairing code', async () => {
    const paired = { free: jest.fn() };
    mockBitBoxConnect.mockResolvedValue(pairing('ABCD EFGH', paired));
    const onPairingCode = jest.fn();

    await expect(openDeviceTransport('bitbox02', 'webhid', { onPairingCode })).resolves.toEqual({
      device: 'bitbox02',
      transport: 'webhid',
      bitbox: paired,
    });
    expect(onPairingCode).toHaveBeenCalledWith('ABCD EFGH');
    // The close callback of the SDK is given and does nothing.
    expect(mockBitBoxConnect.mock.calls[0][0]()).toBeUndefined();
  });

  it('pairs a BitBox02 that shows no code (already paired), with or without a listener', async () => {
    mockBitBoxConnect.mockResolvedValue(pairing(undefined, { free: jest.fn() }));
    const onPairingCode = jest.fn();

    await openDeviceTransport('bitbox02', 'webhid', { onPairingCode });
    expect(onPairingCode).not.toHaveBeenCalled();

    mockBitBoxConnect.mockResolvedValue(pairing('CODE', { free: jest.fn() }));
    await expect(openDeviceTransport('bitbox02', 'webhid')).resolves.toMatchObject({ device: 'bitbox02' });
  });

  it.each([
    ['ledger', 'webusb'],
    ['trezor', 'webhid'],
    ['bitbox02', 'bluetooth'],
  ] as const)('refuses %s over %s', async (device, transport) => {
    const error = await failure(openDeviceTransport(device, transport));
    expect(error.code).toBe('unavailable');
    expect(error.message).toBe(`${device} does not connect over ${transport}`);
  });

  it.each([
    // Ledger: an Error with its own name; WebHID/WebUSB: a DOMException; bitbox-api: a plain { code, message }.
    [
      Object.assign(new Error('Access denied to use Ledger device'), { name: 'TransportOpenUserCancelled' }),
      'cancelled',
    ],
    [new DOMException('No device selected.', 'NotFoundError'), 'cancelled'],
    [{ code: 'bitbox-user-abort', message: 'User aborted' }, 'cancelled'],
    [{ code: 'could-not-open', message: 'Could not open device' }, 'busy'],
    [new DOMException('The device is already open.', 'InvalidStateError'), 'busy'],
    [{ code: 'pairing-rejected', message: 'Pairing rejected' }, 'pairing-rejected'],
    [new Error('Timeout'), 'failed'],
    ['bare text', 'failed'],
    [{}, 'failed'],
  ])('maps %p to %s', async (thrown, code) => {
    mockHidCreate.mockRejectedValueOnce(thrown);
    const error = await failure(openDeviceTransport('ledger', 'webhid'));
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

  it('closes each device and never throws', async () => {
    const ledger = { close: jest.fn().mockResolvedValue(undefined) };
    const bitbox = { free: jest.fn() };
    await closeDeviceTransport({ device: 'ledger', transport: 'webhid', ledger } as unknown as OpenDevice);
    await closeDeviceTransport({ device: 'bitbox02', transport: 'webhid', bitbox } as unknown as OpenDevice);
    await closeDeviceTransport({ device: 'trezor', transport: 'webusb', trezor: mockTrezor } as unknown as OpenDevice);
    expect(ledger.close).toHaveBeenCalled();
    expect(bitbox.free).toHaveBeenCalled();
    expect(mockTrezor.dispose).toHaveBeenCalled();

    const unplugged = { close: jest.fn().mockRejectedValue(new Error('gone')) };
    await expect(
      closeDeviceTransport({ device: 'ledger', transport: 'bluetooth', ledger: unplugged } as unknown as OpenDevice),
    ).resolves.toBeUndefined();
  });
});
