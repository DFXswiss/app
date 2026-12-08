import type Transport from '@ledgerhq/hw-transport';
import type TrezorConnectWeb from '@trezor/connect-web';
import type { PairedBitBox } from 'bitbox-api';
import type { DeviceTransport, HardwareDevice } from './platform-support';

type TrezorConnect = typeof TrezorConnectWeb;

// The device transport of the hardware wallets, and nothing else: it opens the browser's connection to a Ledger
// (WebHID or Web Bluetooth), a Trezor (Trezor Connect over WebUSB) or a BitBox02 (WebHID, with pairing) and closes
// it again. It reads no wallet data and calls no service; signing and the account key come from the signers of
// @dfx.swiss/wallet/hardware (hardware-signer.ts), wallet data only from wallet-api. The device SDKs load only when
// a customer connects a device, so a switched-off feature loads none of them.
//
// Trezor Connect is the exception to "calls no service": it runs its code in a popup of connect.trezor.io, which
// then talks to the device. docs/hardware-wallets.md names this as an open owner decision.

export type OpenDevice =
  | { device: 'ledger'; transport: 'webhid' | 'bluetooth'; ledger: Transport }
  | { device: 'trezor'; transport: 'webusb'; trezor: TrezorConnect }
  | { device: 'bitbox02'; transport: 'webhid'; bitbox: PairedBitBox };

export type DeviceErrorCode = 'cancelled' | 'busy' | 'pairing-rejected' | 'unavailable' | 'failed';

export class DeviceTransportError extends Error {
  constructor(
    readonly code: DeviceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DeviceTransportError';
  }
}

export interface OpenDeviceOptions {
  // BitBox02 pairing: the code the device shows, to be compared on screen.
  onPairingCode?: (code: string) => void;
}

// The English source of the message each code shows (translated on screen).
export const DEVICE_ERROR_TEXT: Record<DeviceErrorCode, string> = {
  cancelled: 'No device was selected. Connect your device and try again.',
  busy: 'Another app is using the device. Close Ledger Live, BitBoxApp or Trezor Suite and try again.',
  'pairing-rejected': 'The pairing was not confirmed on the device. Try again and confirm the code.',
  unavailable: 'The device connection could not be started. Reload the page and try again.',
  failed: 'The device did not answer. Unlock it, open the Bitcoin app and try again.',
};

function errorText(error: unknown): string {
  if (error instanceof Error) return `${error.name} ${error.message}`;
  if (typeof error === 'object' && error !== null) {
    const { code, message } = error as { code?: unknown; message?: unknown };
    return `${String(code ?? '')} ${String(message ?? '')}`;
  }
  return String(error);
}

// One mapping for the three SDKs: they report a closed chooser, a device in use and a refused pairing in their own
// words (Ledger TransportOpenUserCancelled, BitBox bitbox-user-abort and could-not-open, ...).
export function deviceError(error: unknown): DeviceTransportError {
  if (error instanceof DeviceTransportError) return error;
  const text = errorText(error);
  if (/pairing-rejected/i.test(text)) return new DeviceTransportError('pairing-rejected', text);
  if (/cancel|user-abort|NotFoundError|No device selected/i.test(text))
    return new DeviceTransportError('cancelled', text);
  if (/could-not-open|already open|InvalidStateError|TransportRaceCondition|in use/i.test(text))
    return new DeviceTransportError('busy', text);
  return new DeviceTransportError('failed', text);
}

async function openLedger(transport: 'webhid' | 'bluetooth'): Promise<OpenDevice> {
  const ledger =
    transport === 'webhid'
      ? await (await import('@ledgerhq/hw-transport-webhid')).default.create()
      : await (await import('@ledgerhq/hw-transport-web-ble')).default.create();
  return { device: 'ledger', transport, ledger };
}

async function openTrezor(): Promise<OpenDevice> {
  const trezor = (await import('@trezor/connect-web')).default;
  try {
    await trezor.init({
      popup: true,
      debug: false,
      lazyLoad: false,
      manifest: { appName: 'DFX Wallet', email: 'support@dfx.swiss', appUrl: window.location.origin },
      transports: ['WebUsbTransport'],
    });
  } catch (error) {
    // A second init in the same page is refused; the first one stays usable.
    if (!/already initialized/i.test(errorText(error))) throw new DeviceTransportError('unavailable', errorText(error));
  }
  return { device: 'trezor', transport: 'webusb', trezor };
}

async function openBitBox(options: OpenDeviceOptions): Promise<OpenDevice> {
  const { bitbox02ConnectWebHID } = await import('bitbox-api');
  const unpaired = await bitbox02ConnectWebHID(() => undefined);
  const pairing = await unpaired.unlockAndPair();
  const code = pairing.getPairingCode();
  if (code) options.onPairingCode?.(code);
  const bitbox = await pairing.waitConfirm();
  return { device: 'bitbox02', transport: 'webhid', bitbox };
}

export async function openDeviceTransport(
  device: HardwareDevice,
  transport: DeviceTransport,
  options: OpenDeviceOptions = {},
): Promise<OpenDevice> {
  try {
    if (device === 'ledger' && transport !== 'webusb') return await openLedger(transport);
    if (device === 'trezor' && transport === 'webusb') return await openTrezor();
    if (device === 'bitbox02' && transport === 'webhid') return await openBitBox(options);
  } catch (error) {
    throw deviceError(error);
  }
  throw new DeviceTransportError('unavailable', `${device} does not connect over ${transport}`);
}

// Closing never throws: a device that was unplugged is closed already.
export async function closeDeviceTransport(open: OpenDevice): Promise<void> {
  try {
    if (open.device === 'ledger') await open.ledger.close();
    else if (open.device === 'bitbox02') open.bitbox.free();
    else open.trezor.dispose();
  } catch {
    // nothing left to close
  }
}
