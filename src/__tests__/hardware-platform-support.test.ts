import {
  DEVICE_NAMES,
  HARDWARE_DEVICES,
  TRANSPORT_TEXT,
  UNSUPPORTED_TEXT,
  deviceSupport,
  documentPolicy,
  readPlatform,
  type BrowserPlatform,
  type HardwareDevice,
  type PlatformNavigator,
} from '../hardware/platform-support';

const AGENTS = {
  chromeMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edgeWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  chromeAndroid:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  safariMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  firefoxIos:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15',
  chromeIos:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  ipadDesktop:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
};

const ALL = { hid: {}, usb: {}, bluetooth: {} };

function support(nav: PlatformNavigator): Record<HardwareDevice, string> {
  const platform = readPlatform(nav);
  return Object.fromEntries(
    HARDWARE_DEVICES.map((device) => {
      const result = deviceSupport(device, platform);
      return [device, result.supported ? result.transport : `no:${result.reason}`];
    }),
  ) as Record<HardwareDevice, string>;
}

describe('hardware wallet platform support', () => {
  it('reads the platform from the browser', () => {
    expect(
      readPlatform({ userAgent: AGENTS.chromeMac, platform: 'MacIntel', maxTouchPoints: 0, ...ALL }),
    ).toEqual<BrowserPlatform>({
      ios: false,
      android: false,
      firefox: false,
      safari: false,
      hid: true,
      usb: true,
      bluetooth: true,
    });
    // A Mac without touch points is no iPad.
    expect(readPlatform({ userAgent: AGENTS.safariMac, platform: 'MacIntel' }).ios).toBe(false);
    expect(readPlatform({ userAgent: AGENTS.safariMac })).toEqual<BrowserPlatform>({
      ios: false,
      android: false,
      firefox: false,
      safari: true,
      hid: false,
      usb: false,
      bluetooth: false,
    });
  });

  it('offers USB on desktop Chrome and Edge: Ledger and BitBox02 over WebHID, Trezor over WebUSB', () => {
    expect(support({ userAgent: AGENTS.chromeMac, ...ALL })).toEqual({
      ledger: 'webhid',
      trezor: 'webusb',
      bitbox02: 'webhid',
    });
    expect(support({ userAgent: AGENTS.edgeWindows, ...ALL })).toEqual({
      ledger: 'webhid',
      trezor: 'webusb',
      bitbox02: 'webhid',
    });
  });

  it('explains a desktop browser without the device APIs', () => {
    expect(support({ userAgent: AGENTS.chromeMac })).toEqual({
      ledger: 'no:no-transport',
      trezor: 'no:no-transport',
      bitbox02: 'no:no-transport',
    });
  });

  it('offers Ledger over Bluetooth and Trezor over WebUSB on Android Chrome, never a BitBox02', () => {
    expect(support({ userAgent: AGENTS.chromeAndroid, usb: {}, bluetooth: {} })).toEqual({
      ledger: 'bluetooth',
      trezor: 'webusb',
      bitbox02: 'no:android-device',
    });
    // Without Web Bluetooth nothing reaches a Ledger from an Android browser.
    expect(support({ userAgent: AGENTS.chromeAndroid })).toEqual({
      ledger: 'no:android-device',
      trezor: 'no:no-transport',
      bitbox02: 'no:android-device',
    });
  });

  // The app's Permissions-Policy switches Bluetooth off (public/_headers); Android Chrome still has
  // navigator.bluetooth then, and every Bluetooth connect would fail.
  it('offers no Bluetooth where the page policy does not allow it', () => {
    const blocked = { allowsFeature: (feature: string) => feature !== 'bluetooth' };
    const platform = readPlatform({ userAgent: AGENTS.chromeAndroid, usb: {}, bluetooth: {} }, blocked);
    expect(platform.bluetooth).toBe(false);
    expect(deviceSupport('ledger', platform)).toEqual({ device: 'ledger', supported: false, reason: 'android-device' });
    expect(deviceSupport('trezor', platform)).toEqual({ device: 'trezor', supported: true, transport: 'webusb' });
    const allowed = { allowsFeature: () => true };
    expect(readPlatform({ userAgent: AGENTS.chromeAndroid, bluetooth: {} }, allowed).bluetooth).toBe(true);
  });

  it('reads the policy the browser reports for the page', () => {
    const page = document as unknown as Record<string, unknown>;
    const permissionsPolicy = { allowsFeature: () => true };
    const featurePolicy = { allowsFeature: () => false };
    try {
      // jsdom reports none.
      expect(documentPolicy()).toBeUndefined();
      page.featurePolicy = featurePolicy;
      expect(documentPolicy()).toBe(featurePolicy);
      page.permissionsPolicy = permissionsPolicy;
      expect(documentPolicy()).toBe(permissionsPolicy);
    } finally {
      delete page.featurePolicy;
      delete page.permissionsPolicy;
    }
  });

  it.each([
    ['Safari', AGENTS.safariMac, 'safari', {}],
    ['Firefox', AGENTS.firefoxLinux, 'firefox', {}],
    ['iOS Chrome', AGENTS.chromeIos, 'ios', {}],
    ['iOS Firefox', AGENTS.firefoxIos, 'ios', {}],
    ['an iPad in desktop mode', AGENTS.ipadDesktop, 'ios', { platform: 'MacIntel', maxTouchPoints: 5 }],
  ])('explains %s instead of offering a device', (_name, userAgent, reason, extra) => {
    // The device APIs are given on purpose: the browser decides, not what a page polyfills.
    expect(support({ userAgent, ...ALL, ...extra })).toEqual({
      ledger: `no:${reason}`,
      trezor: `no:${reason}`,
      bitbox02: `no:${reason}`,
    });
  });

  it('names every device, transport and reason', () => {
    expect(HARDWARE_DEVICES.map((device) => DEVICE_NAMES[device])).toEqual(['Ledger', 'Trezor', 'BitBox02']);
    expect(Object.keys(TRANSPORT_TEXT).sort()).toEqual(['bluetooth', 'webhid', 'webusb']);
    expect(Object.keys(UNSUPPORTED_TEXT).sort()).toEqual([
      'android-device',
      'firefox',
      'ios',
      'no-transport',
      'safari',
    ]);
  });
});
