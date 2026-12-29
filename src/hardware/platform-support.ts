// Which hardware wallet this browser can reach, and over which transport. A browser reaches a device only through
// WebHID, WebUSB or Web Bluetooth; iOS (every browser there is WebKit), Safari and Firefox offer none of them, so
// the wallet explains that instead of showing a button that cannot work. The table and the reasons are in
// docs/hardware-wallets.md.

export type HardwareDevice = 'ledger' | 'trezor' | 'bitbox02';

export const HARDWARE_DEVICES: HardwareDevice[] = ['ledger', 'trezor', 'bitbox02'];

export type DeviceTransport = 'webhid' | 'webusb' | 'bluetooth';

export type UnsupportedReason = 'ios' | 'firefox' | 'safari' | 'android-device' | 'no-transport';

export type DeviceSupport =
  | { device: HardwareDevice; supported: true; transport: DeviceTransport }
  | { device: HardwareDevice; supported: false; reason: UnsupportedReason };

export interface BrowserPlatform {
  ios: boolean;
  android: boolean;
  firefox: boolean;
  safari: boolean;
  hid: boolean;
  usb: boolean;
  bluetooth: boolean;
}

// The parts of `navigator` the detection reads; a test passes its own.
export interface PlatformNavigator {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  hid?: unknown;
  usb?: unknown;
  bluetooth?: unknown;
}

// The page's Permissions-Policy as the browser reports it (`document.permissionsPolicy`, or Chrome's
// `document.featurePolicy`); a test passes its own.
export interface PagePolicy {
  allowsFeature: (feature: string) => boolean;
}

/** The Permissions-Policy of this page, where the browser reports it. */
export function documentPolicy(): PagePolicy | undefined {
  const page = document as unknown as { permissionsPolicy?: PagePolicy; featurePolicy?: PagePolicy };
  return page.permissionsPolicy ?? page.featurePolicy;
}

// Web Bluetooth counts only where the page may use it: the app's Permissions-Policy switches it off
// (`bluetooth=()` in public/_headers), and Chrome on Android still has `navigator.bluetooth` then, so a Bluetooth
// button would always fail.
export function readPlatform(nav: PlatformNavigator, policy?: PagePolicy): BrowserPlatform {
  const agent = nav.userAgent;
  // iPadOS reports itself as a Mac; only its touch points tell it apart.
  const ios = /iPhone|iPad|iPod/.test(agent) || (nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1);
  const android = /Android/.test(agent);
  const firefox = /Firefox\/|FxiOS\//.test(agent);
  const safari = /Safari\//.test(agent) && !/Chrome\/|Chromium\/|CriOS\/|Edg\/|OPR\/|Android/.test(agent);
  return {
    ios,
    android,
    firefox,
    safari,
    hid: nav.hid != null,
    usb: nav.usb != null,
    bluetooth: nav.bluetooth != null && (policy?.allowsFeature('bluetooth') ?? true),
  };
}

function supported(device: HardwareDevice, transport: DeviceTransport): DeviceSupport {
  return { device, supported: true, transport };
}

function unsupported(device: HardwareDevice, reason: UnsupportedReason): DeviceSupport {
  return { device, supported: false, reason };
}

// Android Chrome has no WebHID: a Ledger connects there over Bluetooth only (Nano X, Stax, Flex), and only where the
// page may use Bluetooth, a Trezor over WebUSB, and a BitBox02 not at all from a web page (only the BitBoxApp reaches
// it).
function androidSupport(device: HardwareDevice, platform: BrowserPlatform): DeviceSupport {
  if (device === 'ledger')
    return platform.bluetooth ? supported(device, 'bluetooth') : unsupported(device, 'android-device');
  if (device === 'trezor') return platform.usb ? supported(device, 'webusb') : unsupported(device, 'no-transport');
  return unsupported(device, 'android-device');
}

function desktopSupport(device: HardwareDevice, platform: BrowserPlatform): DeviceSupport {
  if (device === 'trezor') return platform.usb ? supported(device, 'webusb') : unsupported(device, 'no-transport');
  return platform.hid ? supported(device, 'webhid') : unsupported(device, 'no-transport');
}

export function deviceSupport(device: HardwareDevice, platform: BrowserPlatform): DeviceSupport {
  if (platform.ios) return unsupported(device, 'ios');
  if (platform.firefox) return unsupported(device, 'firefox');
  if (platform.safari) return unsupported(device, 'safari');
  return platform.android ? androidSupport(device, platform) : desktopSupport(device, platform);
}

// The English source of the explanation each reason shows (translated on screen).
export const UNSUPPORTED_TEXT: Record<UnsupportedReason, string> = {
  ios: 'iPhone and iPad browsers cannot connect to a hardware wallet. Open the wallet on a computer with Chrome, Edge or Brave.',
  firefox: 'Firefox cannot connect to a hardware wallet. Open the wallet in Chrome, Edge or Brave.',
  safari: 'Safari cannot connect to a hardware wallet. Open the wallet in Chrome, Edge or Brave.',
  'android-device':
    'This device cannot be connected from a browser on Android. Open the wallet on a computer with Chrome, Edge or Brave.',
  'no-transport':
    'This browser cannot connect to this device. Open the wallet in a current version of Chrome, Edge or Brave.',
};

export const DEVICE_NAMES: Record<HardwareDevice, string> = {
  ledger: 'Ledger',
  trezor: 'Trezor',
  bitbox02: 'BitBox02',
};

export const TRANSPORT_TEXT: Record<DeviceTransport, string> = {
  webhid: 'Connect with USB',
  webusb: 'Connect with USB',
  bluetooth: 'Connect with Bluetooth',
};

// The way alone, as the button of the glass design names it. Both are names, the same in every language.
export const TRANSPORT_NAME: Record<DeviceTransport, string> = {
  webhid: 'USB',
  webusb: 'USB',
  bluetooth: 'Bluetooth',
};
