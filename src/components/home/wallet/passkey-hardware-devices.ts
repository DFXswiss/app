import { useEffect, useMemo, useRef, useState } from 'react';
import { DeviceTransportError, closeDeviceTransport, openDeviceTransport } from '../../../hardware/device-transport';
import type { DeviceSigner } from '../../../hardware/hardware-signer';
import type { DeviceSupport, HardwareDevice } from '../../../hardware/platform-support';
import type { PasskeyBitcoinNetwork } from './passkey-bitcoin';
import { walletEnvForHost } from './passkey-host';

// The devices the hardware wallet page has open, for this tab and this session only: each one is closed when the page is
// left, from the moment it opened, also while no wallet of the list holds it yet.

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
  /**
   * Opens a device; a connect that still runs is given up for it. undefined, at once, when this one is given up: the
   * page or the session was left, or another connect began. What still opens then is closed.
   */
  open(
    entry: DeviceSupport & { supported: true },
    network: PasskeyBitcoinNetwork,
  ): Promise<ConnectedDevice | undefined>;
  /** Gives up the connect that runs. */
  giveUpConnect(): void;
  /** Keeps an open device for a wallet; one that was closed meanwhile is not kept. */
  hold(walletId: string, device: ConnectedDevice): Promise<void>;
  /**
   * One request to a device, so that closing it meanwhile counts as a request given up. A closed device is asked
   * nothing, and what it answers after it was closed is dropped.
   */
  ask<T>(device: ConnectedDevice, request: (signer: DeviceSigner) => Promise<T>): Promise<T>;
  close(device: ConnectedDevice): Promise<void>;
  /** Closes every device held for a wallet that is not among `walletIds`. */
  closeOthers(walletIds: readonly string[]): void;
  /** Taken when an action starts: whether the page still shows what it was started in. */
  life(): () => boolean;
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
  // Every device that is open, held for a wallet or not.
  const opened = useRef(new Set<ConnectedDevice>());
  const pending = useRef<AbortController | undefined>(undefined);
  const asking = useRef(new Set<DeviceSigner>());
  // Counts the scopes this page has left.
  const generation = useRef(0);

  const actions = useMemo(() => {
    const publish = () => setHeld(new Map(current.current));

    function forget(entry: ConnectedDevice): void {
      opened.current.delete(entry);
      for (const [id, other] of current.current) if (other === entry) current.current.delete(id);
      publish();
    }

    async function close(entry: ConnectedDevice): Promise<void> {
      if (!opened.current.has(entry)) return;
      forget(entry);
      if (asking.current.delete(entry.signer) && entry.device === 'bitbox02') requestGivenUp = true;
      await closeDeviceTransport(entry.signer);
    }

    function closeOthers(walletIds: readonly string[]): void {
      for (const [id, entry] of [...current.current]) if (!walletIds.includes(id)) void close(entry);
    }

    function giveUpConnect(): void {
      if (!pending.current) return;
      pending.current.abort();
      pending.current = undefined;
      setConnecting(undefined);
    }

    function leave(): void {
      generation.current += 1;
      giveUpConnect();
      for (const entry of [...opened.current]) void close(entry);
    }

    function life(): () => boolean {
      const started = generation.current;
      return () => generation.current === started;
    }

    async function connect(
      { device, transport }: DeviceSupport & { supported: true },
      network: PasskeyBitcoinNetwork,
      signal: AbortSignal,
    ): Promise<ConnectedDevice | undefined> {
      // A device this tab still has open is closed first, so it can be opened again.
      for (const other of [...opened.current]) if (other.device === device) await close(other);
      if (signal.aborted) return undefined;
      const hint = setTimeout(() => {
        if (requestGivenUp && device === 'bitbox02') setConnecting({ device, earlierRequest: true });
      }, EARLIER_REQUEST_AFTER_MS);
      signal.addEventListener('abort', () => clearTimeout(hint));
      let connected: ConnectedDevice | undefined;
      try {
        // The signer opens the device and reads its public account (xpub, master fingerprint, path).
        const signer = await openDeviceTransport(device, transport, {
          bitcoinNetwork: network,
          env: walletEnvForHost(window.location.hostname),
          onPairingCode: (pairingCode) => {
            // The device has answered: no earlier request holds it, and its code stays until it is confirmed.
            clearTimeout(hint);
            if (!signal.aborted) setConnecting({ device, pairingCode, earlierRequest: false });
          },
          onClose: () => {
            if (connected) forget(connected);
          },
          signal,
        });
        connected = { device, signer };
      } finally {
        clearTimeout(hint);
      }
      if (device === 'bitbox02') requestGivenUp = false;
      if (signal.aborted) {
        await closeDeviceTransport(connected.signer);
        return undefined;
      }
      opened.current.add(connected);
      return connected;
    }

    async function open(
      entry: DeviceSupport & { supported: true },
      network: PasskeyBitcoinNetwork,
    ): Promise<ConnectedDevice | undefined> {
      giveUpConnect();
      const attempt = new AbortController();
      pending.current = attempt;
      setConnecting({ device: entry.device, earlierRequest: false });
      const givenUp = new Promise<undefined>((resolve) => {
        attempt.signal.addEventListener('abort', () => resolve(undefined));
      });
      try {
        return await Promise.race([givenUp, connect(entry, network, attempt.signal)]);
      } finally {
        if (pending.current === attempt) {
          pending.current = undefined;
          setConnecting(undefined);
        }
      }
    }

    // The same account on another device (one seed on two devices): only the device connected last stays open. It is
    // stored before the earlier one is closed, so leaving the page during that close still closes it.
    async function hold(walletId: string, device: ConnectedDevice): Promise<void> {
      if (!opened.current.has(device)) return;
      const previous = current.current.get(walletId);
      current.current.set(walletId, device);
      publish();
      if (previous) await close(previous);
    }

    async function ask<T>(device: ConnectedDevice, request: (signer: DeviceSigner) => Promise<T>): Promise<T> {
      const goOn = () => {
        if (!opened.current.has(device)) throw new DeviceTransportError('failed', `The ${device.device} was closed`);
      };
      goOn();
      asking.current.add(device.signer);
      try {
        const answer = await request(device.signer);
        goOn();
        return answer;
      } finally {
        asking.current.delete(device.signer);
      }
    }

    return {
      open,
      giveUpConnect,
      hold,
      ask,
      close,
      closeOthers,
      leave,
      life,
      of: (walletId: string) => current.current.get(walletId),
    };
  }, []);

  // No device stays open in this tab: leaving the page, the open wallet or the internet closes every connected device and
  // gives up the connect that runs.
  useEffect(() => actions.leave, [scope]);

  return useMemo(() => ({ ...actions, connecting }), [actions, connecting, held]);
}
