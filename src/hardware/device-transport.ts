import type { HardwareSignerOptions } from '@dfx.swiss/wallet/hardware';
import type { DeviceSigner } from './hardware-signer';
import type { DeviceTransport, HardwareDevice } from './platform-support';

// The device connection of the hardware wallets, and nothing else: it picks the signer of @dfx.swiss/wallet/hardware
// for a device and its transport (Ledger over WebHID or Web Bluetooth, Trezor through Trezor Connect and Trezor Suite,
// BitBox02 over WebHID with pairing), lets it open the device and closes it again. The signers load their device SDK
// themselves when a customer connects a device, and each signer module loads only when its device is chosen, so a
// switched-off feature loads none of them. This module reads no wallet data and calls no service; wallet data comes
// only from wallet-api.
//
// Trezor Connect is the one named exception of the wallet client rule (CONTRIBUTING.md, "Wallet client rule"), and only
// here: Trezor Connect 10 runs every call in Trezor Suite (the desktop app, or Suite Web in a popup), which talks to
// the device, and makes its own backend calls for the device flow. Wallet data still comes only from wallet-api, and the signer hands Connect every
// previous transaction of a payment (`refTxs`), so Connect needs no blockchain backend to sign.

export type DeviceErrorCode =
  | 'cancelled'
  | 'declined'
  | 'busy'
  | 'earlier-request'
  | 'pairing-rejected'
  | 'firmware'
  | 'message'
  | 'unavailable'
  | 'mismatch'
  | 'failed';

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
  /** BIP-84 network of the open wallet. */
  bitcoinNetwork: HardwareSignerOptions['bitcoinNetwork'];
  /** The wallet environment, for the regtest gate of the signers (`loc` and `dev` only). */
  env?: NonNullable<HardwareSignerOptions['gate']>['env'];
  /** BitBox02 pairing: the code the device shows, to be compared on screen. */
  onPairingCode?: (code: string) => void;
  /**
   * BitBox02: the device was unplugged or ended the connection, not for a signer the page closed itself. A pending call of
   * the signer ends with the device error by itself.
   */
  onClose?: () => void;
  /** Gives the connect up: its signer is closed at once, asks the browser for no device and never reaches the page. */
  signal?: AbortSignal;
}

// The English source of the message each code shows (translated on screen).
export const DEVICE_ERROR_TEXT: Record<DeviceErrorCode, string> = {
  cancelled: 'No device was selected. Connect your device and try again.',
  declined: 'You declined on the BitBox02. Nothing was signed or stored.',
  busy: 'Another app is using the device. Close Ledger Live, BitBoxApp or Trezor Suite and try again.',
  'earlier-request':
    'The BitBox02 still shows an earlier request. End it on the device or unplug it, then connect again.',
  'pairing-rejected': 'The pairing was not confirmed on the device. Try again and confirm the code.',
  // The one code of a firmware below the lowest one; the sentence is the one docs/own-key-wallets.md (PLT-2) gives.
  firmware: 'Update the firmware of your BitBox02 in the BitBoxApp.',
  message: 'This request could not be checked. Nothing was signed.',
  unavailable: 'The device connection could not be started. Reload the page and try again.',
  mismatch: 'The device shows another address. Do not use this address.',
  failed: 'The device did not answer. Unlock it, open the Bitcoin app and try again.',
};

/** The manifest Trezor Connect requires. */
export function trezorManifest(origin: string): { appName: string; appUrl: string; email: string } {
  return { appName: 'DFX Web Wallet', email: 'support@dfx.swiss', appUrl: origin };
}

// The settings of Trezor Connect 10, as for the Trezor login (src/hooks/wallets/trezor.hook.ts): `auto` uses Suite
// desktop when it runs and falls back to Suite Web by itself. It rejects only when the browser refuses the local
// network access to Suite desktop; then the signer starts again with Suite Web.
const TREZOR_SETTINGS = { debug: false, coreMode: 'auto' };
const TREZOR_SUITE_WEB = { debug: false, coreMode: 'suite-web' };

function localNetworkRefused(error: unknown): boolean {
  const cause = (error as { cause?: unknown } | null | undefined)?.cause;
  return (cause as { code?: unknown } | null | undefined)?.code === 'Browser_LocalNetworkPermissionMissing';
}

function errorText(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    // An Error of an SDK names itself (`name`) or carries a `code` (@bitboxswiss/bitbox-api), a plain object the code.
    const { name, code, message } = error as { name?: unknown; code?: unknown; message?: unknown };
    return [name, code, message].filter((part) => part !== undefined).join(' ');
  }
  return String(error);
}

// One mapping for the signers and the SDKs below them: a signer answers a `WalletError` with its `code`
// (`hardware-cancelled`, `hardware-address-mismatch`, `hardware-sdk-unavailable`, …) and keeps the SDK's error as
// `cause`, which names a closed chooser, a device in use or a refused pairing in the SDK's own words. Only the BitBox02
// signer tells a refusal typed on the device (`hardware-cancelled`) from a closed chooser (`hardware-not-selected`).
export function deviceError(error: unknown): DeviceTransportError {
  if (error instanceof DeviceTransportError) return error;
  const code = (error as { code?: unknown } | null | undefined)?.code;
  const cause = (error as { cause?: unknown } | null | undefined)?.cause;
  const text = `${errorText(error)} ${cause === undefined ? '' : errorText(cause)}`;
  if (code === 'hardware-address-mismatch' || code === 'hardware-account-mismatch') {
    return new DeviceTransportError('mismatch', text);
  }
  // The BitBox02 signer refuses a firmware below its lowest one (9.29.0) before it reads anything.
  if (code === 'hardware-firmware-outdated') return new DeviceTransportError('firmware', text);
  if (code === 'hardware-invalid-message') return new DeviceTransportError('message', text);
  if (code === 'hardware-sdk-unavailable') return new DeviceTransportError('unavailable', text);
  if (/pairing-rejected/i.test(text)) return new DeviceTransportError('pairing-rejected', text);
  if (code === 'hardware-cancelled' && (error as { device?: unknown }).device === 'bitbox02') {
    return new DeviceTransportError('declined', text);
  }
  // The firmware takes no new request while it holds another one: it answers a wrong state or refuses the frame.
  if (/bitbox-invalid-state|HWW response opcode/i.test(text)) return new DeviceTransportError('earlier-request', text);
  // `hardware-not-selected`: the chooser of the BitBox02 was closed.
  if (
    code === 'hardware-cancelled' ||
    code === 'hardware-not-selected' ||
    /cancel|user-abort|NotFoundError|No device selected/i.test(text)
  ) {
    return new DeviceTransportError('cancelled', text);
  }
  if (/could-not-open|already open|InvalidStateError|TransportRaceCondition|in use/i.test(text)) {
    return new DeviceTransportError('busy', text);
  }
  return new DeviceTransportError('failed', text);
}

/** The signer of a device over its transport; each signer module loads only here. */
async function createSigner(
  device: HardwareDevice,
  transport: DeviceTransport,
  options: OpenDeviceOptions,
  trezorSettings: Record<string, unknown>,
): Promise<DeviceSigner | undefined> {
  const base: HardwareSignerOptions = {
    bitcoinNetwork: options.bitcoinNetwork,
    gate: options.env ? { env: options.env } : undefined,
  };
  if (device === 'ledger' && transport === 'webhid') {
    return new (await import('@dfx.swiss/wallet/hardware/ledger')).LedgerSigner(base);
  }
  if (device === 'ledger' && transport === 'bluetooth') {
    return new (await import('@dfx.swiss/wallet/hardware/ledger-ble')).LedgerBleSigner(base);
  }
  if (device === 'trezor' && transport === 'webusb') {
    return new (await import('@dfx.swiss/wallet/hardware/trezor')).TrezorSigner({
      ...base,
      manifest: trezorManifest(window.location.origin),
      settings: trezorSettings,
    });
  }
  if (device === 'bitbox02' && transport === 'webhid') {
    return new (await import('@dfx.swiss/wallet/hardware/bitbox02')).BitBox02Signer({
      ...base,
      onPairingCode: options.onPairingCode,
      onClose: options.onClose,
    });
  }
  return undefined;
}

/** Opens the device through its signer, which reads the public account; the signer stays connected. */
export async function openDeviceTransport(
  device: HardwareDevice,
  transport: DeviceTransport,
  options: OpenDeviceOptions,
): Promise<DeviceSigner> {
  try {
    return await openSigner(device, transport, options, TREZOR_SETTINGS);
  } catch (error) {
    if (device !== 'trezor' || options.signal?.aborted || !localNetworkRefused(error)) throw deviceError(error);
  }
  try {
    return await openSigner(device, transport, options, TREZOR_SUITE_WEB);
  } catch (error) {
    throw deviceError(error);
  }
}

async function openSigner(
  device: HardwareDevice,
  transport: DeviceTransport,
  options: OpenDeviceOptions,
  trezorSettings: Record<string, unknown>,
): Promise<DeviceSigner> {
  const signer = await connectSigner(device, options.signal, () =>
    createSigner(device, transport, options, trezorSettings),
  );
  if (!signer) throw new DeviceTransportError('unavailable', `${device} does not connect over ${transport}`);
  return signer;
}

/**
 * Connects the signer `create` builds and hands it over connected. One that fails, or is given up by `signal`, is closed.
 * The connect of a device account and the one of a key of a 2-of-3 wallet (multisig-transport.ts) are both this one.
 */
export async function connectSigner<T extends ConnectedSigner>(
  device: HardwareDevice,
  signal: AbortSignal | undefined,
  create: () => Promise<T | undefined>,
): Promise<T | undefined> {
  let signer: T | undefined;
  // A BitBox02 signer ends its running connect with this; one of another device may still open and is closed below.
  const stop = () => {
    if (signer) void closeDeviceTransport(signer);
  };
  const goOn = () => {
    if (signal?.aborted) throw new DeviceTransportError('cancelled', `The connect of the ${device} was given up`);
  };
  signal?.addEventListener('abort', stop);
  try {
    signer = await create();
    goOn();
    if (signer) await signer.connect();
    goOn();
    return signer;
  } catch (error) {
    if (signer) await closeDeviceTransport(signer);
    throw error;
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}

interface ConnectedSigner {
  connect: () => Promise<unknown>;
  disconnect: () => Promise<unknown>;
}

// Closing never throws: a device that was unplugged is closed already.
export async function closeDeviceTransport(signer: Pick<ConnectedSigner, 'disconnect'>): Promise<void> {
  try {
    await signer.disconnect();
  } catch {
    // nothing left to close
  }
}
