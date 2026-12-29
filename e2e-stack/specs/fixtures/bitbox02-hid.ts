/**
 * `navigator.hid` with one BitBox02, whose reports go through the relay (fixtures/bitbox02-relay.ts) to a firmware
 * simulator. Everything above it is the product: `bitbox-api`, the signers of @dfx.swiss/wallet/hardware and the pages.
 * It behaves as a browser does where `bitbox-api` depends on it: an unplugged device is not listed, opening a device
 * that is open rejects with `InvalidStateError`, pulling the cable closes the device and fires `disconnect` on
 * `navigator.hid`, closing the device itself fires nothing, and a device that is plugged in again is a new object, so
 * what still listens to the earlier one hears nothing of it.
 */
import type { Page } from '@playwright/test';
import { BitBox02Relay } from './bitbox02-relay';

/** The address the page's `navigator.hid` calls; page.routeWebSocket answers it, so no socket leaves the browser. */
export const RELAY_URL = 'ws://127.0.0.1:15423/bitbox02';

/** Runs in the page before its scripts. */
function installHid(url: string): void {
  type Reply = { type: 'plugged'; plugged: boolean } | { type: 'opened' } | { type: 'refused' };
  interface Plugged {
    device: EventTarget;
    opened: boolean;
    opening?: { resolve: () => void; reject: (error: Error) => void };
  }

  const cable = new WebSocket(url);
  cable.binaryType = 'arraybuffer';

  const hid = new EventTarget();
  let current: Plugged | undefined;
  let known: () => void;
  const stateKnown = new Promise<void>((resolve) => {
    known = resolve;
  });

  const newDevice = (): Plugged => {
    const device = new EventTarget();
    const plugged: Plugged = { device, opened: false };
    Object.defineProperties(device, {
      vendorId: { value: 0x03eb },
      productId: { value: 0x2403 },
      productName: { value: 'BitBox02' },
      collections: { value: [] },
      opened: { get: () => plugged.opened },
      open: {
        value: () =>
          new Promise<void>((resolve, reject) => {
            if (plugged !== current) {
              reject(new DOMException('Failed to open the device.', 'NotAllowedError'));
              return;
            }
            if (plugged.opened || plugged.opening) {
              reject(new DOMException('The device is already open.', 'InvalidStateError'));
              return;
            }
            plugged.opening = { resolve, reject };
            cable.send(JSON.stringify({ type: 'open' }));
          }),
      },
      close: {
        value: async () => {
          if (!plugged.opened) return;
          plugged.opened = false;
          cable.send(JSON.stringify({ type: 'close' }));
        },
      },
      sendReport: {
        value: async (_reportId: number, data: BufferSource) => {
          if (!plugged.opened) throw new DOMException('The device must be opened first.', 'InvalidStateError');
          // A copy: the caller's buffer may be reused.
          cable.send(
            ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice() : data,
          );
        },
      },
    });
    return plugged;
  };

  const announce = (type: string, { device }: Plugged) => hid.dispatchEvent(Object.assign(new Event(type), { device }));

  const plug = (plugged: boolean) => {
    known();
    if (plugged === (current !== undefined)) return;
    if (plugged) {
      current = newDevice();
      announce('connect', current);
      return;
    }
    const gone = current as Plugged;
    current = undefined;
    gone.opened = false;
    gone.opening?.reject(new DOMException('Failed to open the device.', 'NotAllowedError'));
    gone.opening = undefined;
    announce('disconnect', gone);
  };

  cable.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
    if (typeof data !== 'string') {
      if (current?.opened) {
        const { device } = current;
        device.dispatchEvent(
          Object.assign(new Event('inputreport'), { device, reportId: 0, data: new DataView(data) }),
        );
      }
      return;
    }
    const reply = JSON.parse(data) as Reply;
    if (reply.type === 'plugged') {
      plug(reply.plugged);
      return;
    }
    const waiting = current?.opening;
    if (!current || !waiting) return;
    current.opening = undefined;
    if (reply.type === 'opened') {
      current.opened = true;
      waiting.resolve();
    } else {
      waiting.reject(new DOMException('Failed to open the device.', 'NotAllowedError'));
    }
  };

  const devices = async () => {
    await stateKnown;
    return current ? [current.device] : [];
  };
  Object.assign(hid, { getDevices: devices, requestDevice: devices });
  Object.defineProperty(navigator, 'hid', { value: hid, configurable: true });
}

/** Gives every document this page opens from now on a `navigator.hid` on a new relay with nothing plugged in. */
export async function installBitBox02Hid(page: Page): Promise<BitBox02Relay> {
  const relay = new BitBox02Relay();
  page.once('close', () => relay.close());
  await page.routeWebSocket(RELAY_URL, (socket) => relay.serve(socket));
  await page.addInitScript(installHid, RELAY_URL);
  return relay;
}
