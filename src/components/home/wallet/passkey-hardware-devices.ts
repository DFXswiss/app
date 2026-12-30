import { useEffect, useMemo, useRef, useState } from 'react';
import { closeDeviceTransport, openDeviceTransport } from '../../../hardware/device-transport';
import type { DeviceSigner } from '../../../hardware/hardware-signer';
import type { DeviceSupport, HardwareDevice } from '../../../hardware/platform-support';
import type { PasskeyBitcoinNetwork } from './passkey-bitcoin';
import { walletEnvForHost } from './passkey-host';

// The devices the hardware wallet page holds open, one per wallet of the list, for this tab and this session only.

export interface ConnectedDevice {
  device: HardwareDevice;
  signer: DeviceSigner;
}

/** A connect on its way: the pairing code to compare, or the hint that the device may still show an earlier request. */
export interface ConnectingDevice {
  device: HardwareDevice;
  pairingCode?: string;
  earlierRequest: boolean;
}

export interface HardwareDevices {
  connecting: ConnectingDevice | undefined;
  /** The device this tab holds for a wallet. */
  of(walletId: string): ConnectedDevice | undefined;
  /** Opens a device; undefined when the page or the session was left meanwhile, and the device is closed again. */
  open(
    entry: DeviceSupport & { supported: true },
    network: PasskeyBitcoinNetwork,
  ): Promise<ConnectedDevice | undefined>;
  hold(walletId: string, device: ConnectedDevice): Promise<void>;
  /** One request to a device, so that closing it meanwhile counts as a request given up. */
  ask<T>(device: ConnectedDevice, request: (signer: DeviceSigner) => Promise<T>): Promise<T>;
  close(device: ConnectedDevice): Promise<void>;
}

// A BitBox02 keeps a request on its screen after this tab gave it up, and takes no new connection until it is ended
// there: its library asks again every second and names no reason. A connect that has no answer after this time says so.
export const EARLIER_REQUEST_AFTER_MS = 5_000;

// This tab gave up a request a BitBox02 had on its screen, and no BitBox02 has connected since. Kept beyond the page:
// after a lock the visitor comes back to a new one.
let requestGivenUp = false;

/** Forgets a request given up (tests). */
export function resetRequestGivenUp(): void {
  requestGivenUp = false;
}

/** `scope` names what the devices belong to (session and connection); when it changes, every device is closed. */
export function useHardwareDevices(scope: string | undefined): HardwareDevices {
  const [connecting, setConnecting] = useState<ConnectingDevice>();
  const [held, setHeld] = useState<ReadonlyMap<string, ConnectedDevice>>(new Map());
  // The same map for the callbacks, which run between two renders.
  const current = useRef(new Map<string, ConnectedDevice>());
  const asking = useRef(new Set<DeviceSigner>());
  // Counts the scopes this page has left.
  const generation = useRef(0);

  const actions = useMemo(() => {
    const publish = () => setHeld(new Map(current.current));

    function forget(signer: DeviceSigner | undefined): void {
      for (const [id, entry] of current.current) if (entry.signer === signer) current.current.delete(id);
      publish();
    }

    async function close({ device, signer }: ConnectedDevice): Promise<void> {
      forget(signer);
      if (asking.current.delete(signer) && device === 'bitbox02') requestGivenUp = true;
      await closeDeviceTransport(signer);
    }

    function leave(): void {
      generation.current += 1;
      for (const entry of [...current.current.values()]) void close(entry);
      setConnecting(undefined);
    }

    async function open(
      entry: DeviceSupport & { supported: true },
      network: PasskeyBitcoinNetwork,
    ): Promise<ConnectedDevice | undefined> {
      const { device, transport } = entry;
      const started = generation.current;
      const left = () => generation.current !== started;
      setConnecting({ device, earlierRequest: false });
      // A device this tab still holds is closed first, so it can be opened again.
      for (const other of [...current.current.values()]) if (other.device === device) await close(other);
      if (left()) return undefined;
      const hint = setTimeout(() => {
        if (requestGivenUp && device === 'bitbox02' && !left()) setConnecting({ device, earlierRequest: true });
      }, EARLIER_REQUEST_AFTER_MS);
      let signer: DeviceSigner | undefined;
      try {
        // The signer opens the device and reads its public account (xpub, master fingerprint, path).
        signer = await openDeviceTransport(device, transport, {
          bitcoinNetwork: network,
          env: walletEnvForHost(window.location.hostname),
          onPairingCode: (pairingCode) => {
            if (!left()) setConnecting({ device, pairingCode, earlierRequest: false });
          },
          onClose: () => forget(signer),
        });
      } catch (error) {
        if (left()) return undefined;
        throw error;
      } finally {
        clearTimeout(hint);
        if (!left()) setConnecting(undefined);
      }
      if (device === 'bitbox02') requestGivenUp = false;
      if (left()) {
        await closeDeviceTransport(signer);
        return undefined;
      }
      return { device, signer };
    }

    // The same account on another device (one seed on two devices): only the device connected last stays open. It is
    // stored before the earlier one is closed, so leaving the page during that close still closes it.
    async function hold(walletId: string, device: ConnectedDevice): Promise<void> {
      const previous = current.current.get(walletId);
      current.current.set(walletId, device);
      publish();
      if (previous) await close(previous);
    }

    async function ask<T>(device: ConnectedDevice, request: (signer: DeviceSigner) => Promise<T>): Promise<T> {
      asking.current.add(device.signer);
      try {
        return await request(device.signer);
      } finally {
        asking.current.delete(device.signer);
      }
    }

    return { open, hold, ask, close, leave, of: (walletId: string) => current.current.get(walletId) };
  }, []);

  // No device stays held by this tab: leaving the page, the open wallet or the internet closes every connected device.
  useEffect(() => actions.leave, [scope]);

  return useMemo(() => ({ ...actions, connecting }), [actions, connecting, held]);
}
