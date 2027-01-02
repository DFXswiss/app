import { useEffect, useMemo, useRef, useState } from 'react';
import type { MultisigWallet } from '@dfx.swiss/wallet';
import type { PasskeyBitcoinNetwork } from './passkey-bitcoin';
import { walletEnvForHost } from './passkey-host';
import {
  closeMultisigTransport,
  type MultisigDeviceKey,
  type MultisigDeviceSigner,
  openMultisigTransport,
} from '../../../hardware/multisig-transport';
import { coded, multisigErrorText } from './passkey-hardware-multisig-api';

// The one BitBox02 the own-key views of /wallet/ultra hold at a time (the library opens the first device the browser
// lists), and the runs of the visitor on it.

// A BitBox02 keeps a request on its screen after this tab gave it up, and takes no new connection until it is ended
// there: its library asks again every second and names no reason. A connect that has no answer after this time says so.
export const EARLIER_REQUEST_AFTER_MS = 5_000;

// This tab gave up a request a BitBox02 had on its screen, and no BitBox02 has connected since. Kept beyond the page:
// after a lock the visitor comes back to a new one.
let requestGivenUp = false;

/** Forgets a request given up: a BitBox02 has connected since. */
export function resetRequestGivenUp(): void {
  requestGivenUp = false;
}

/** The visitor left the step, or the session, a request belongs to. What it still answers is dropped, and nothing is shown. */
export class GivenUpError extends Error {}

/** A connect on its way: the pairing code to compare, or the hint that the device may still show an earlier request. */
export interface ConnectingBitBox {
  pairingCode?: string;
  earlierRequest?: boolean;
}

export interface MultisigDevice {
  connecting: ConnectingBitBox | undefined;
  /** The device has a request on its screen. */
  asked: boolean;
  /** A BitBox02 is connected. */
  connected: boolean;
  /** The BitBox02 that is connected already, else the one the visitor chooses now. */
  connect(network: PasskeyBitcoinNetwork): Promise<MultisigDeviceSigner>;
  /** One request to the connected device; a {@link GivenUpError} once it was closed here, a device error once unplugged. */
  ask<T>(request: (signer: MultisigDeviceSigner) => Promise<T>): Promise<T>;
  /** The key of `wallet` the connected device holds; a device that is none of the three is closed and refused. */
  member(wallet: MultisigWallet): Promise<MultisigDeviceKey>;
  close(): Promise<void>;
}

/** `scope` names what the device belongs to (session and connection); when it changes, the device is closed. */
export function useMultisigDevice(scope: string | undefined): MultisigDevice {
  const [connecting, setConnecting] = useState<ConnectingBitBox>();
  const [connected, setConnected] = useState(false);
  const [asked, setAsked] = useState(false);

  const actions = useMemo(() => {
    let held: MultisigDeviceSigner | undefined;
    let asking = false;
    // The device went away by itself, and nobody has closed it here or connected another one since.
    let lost = false;
    // Every close, and every new connect, takes the turn from the connect and the request before it.
    let turn = 0;
    // The connect on its way: its turn ends it at the transport too, so no device chooser opens for a view that was left.
    let opening: AbortController | undefined;
    // The connect and the request somebody waits for. A device can leave both without an answer for good, so the wait ends
    // with the turn and not with the device: an action of the visitor is never busy for one that was given up.
    const waiting = new Set<(error: GivenUpError) => void>();

    function nextTurn(): number {
      turn += 1;
      opening?.abort();
      opening = undefined;
      waiting.forEach((giveUp) => giveUp(new GivenUpError()));
      waiting.clear();
      return turn;
    }

    function inTurn<T>(work: Promise<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        waiting.add(reject);
        work.then(resolve, reject).finally(() => waiting.delete(reject));
      });
    }

    function drop(): void {
      held = undefined;
      asking = false;
      setConnected(false);
      setAsked(false);
    }

    async function close(): Promise<void> {
      nextTurn();
      const before = held;
      if (asking) requestGivenUp = true;
      lost = false;
      drop();
      setConnecting(undefined);
      if (before) await closeMultisigTransport(before);
    }

    // Goes on after its turn too, so a device that answers late is closed again.
    async function open(network: PasskeyBitcoinNetwork): Promise<MultisigDeviceSigner> {
      const own = nextTurn();
      const left = () => turn !== own;
      const { signal } = (opening = new AbortController());
      setConnecting({});
      const hint = setTimeout(() => {
        if (requestGivenUp && !left()) setConnecting({ earlierRequest: true });
      }, EARLIER_REQUEST_AFTER_MS);
      let opened: MultisigDeviceSigner | undefined;
      try {
        opened = await openMultisigTransport({
          bitcoinNetwork: network,
          env: walletEnvForHost(window.location.hostname),
          onPairingCode: (pairingCode) => {
            // The device has answered: no earlier request holds it, and its code stays until it is confirmed.
            clearTimeout(hint);
            if (!left()) setConnecting({ pairingCode });
          },
          // Unplugged: the request on it has failed by itself, the next step of the same action fails with it (`ask`), and
          // the next action connects again.
          onClose: () => {
            if (!held || held !== opened) return;
            lost = true;
            drop();
          },
          signal,
        });
      } catch (error) {
        throw left() ? new GivenUpError() : error;
      } finally {
        clearTimeout(hint);
        if (!left()) setConnecting(undefined);
      }
      resetRequestGivenUp();
      if (left()) {
        await closeMultisigTransport(opened);
        throw new GivenUpError();
      }
      held = opened;
      lost = false;
      setConnected(true);
      return opened;
    }

    async function connect(network: PasskeyBitcoinNetwork): Promise<MultisigDeviceSigner> {
      return held ?? inTurn(open(network));
    }

    async function ask<T>(request: (signer: MultisigDeviceSigner) => Promise<T>): Promise<T> {
      if (!held) throw lost ? coded('hardware-device-error') : new GivenUpError();
      const own = turn;
      asking = true;
      setAsked(true);
      try {
        return await inTurn(request(held));
      } catch (error) {
        throw turn === own ? error : new GivenUpError();
      } finally {
        if (turn === own) {
          asking = false;
          setAsked(false);
        }
      }
    }

    async function member(wallet: MultisigWallet): Promise<MultisigDeviceKey> {
      const key = await ask((signer) => signer.multisigKey(wallet));
      if (key) return key;
      await close();
      throw coded('multisig-signer-unknown');
    }

    return { connect, ask, member, close };
  }, []);

  useEffect(() => () => void actions.close(), [scope]);

  return { ...actions, connecting, connected, asked };
}

/**
 * Ties the device to a view that uses it: when the view goes, by the visitor, a lock, another session or a fresh answer
 * of wallet-api that takes it away, its device is closed and a connect on its way ends.
 */
export function useViewDevice({ close }: MultisigDevice): void {
  useEffect(() => () => void close(), []);
}

export interface MultisigRun {
  busy: boolean;
  /** Why the last run failed, as a sentence of the catalog. */
  alert: string | undefined;
  /** Runs one action of the visitor. `check` throws once the view was left, so nothing of it goes on or is shown. */
  run(action: (check: () => void) => Promise<void>): Promise<void>;
  /** Ends the run on its way and forgets why the last one failed: what comes next starts without either. */
  end(): void;
}

/**
 * One action of the visitor at a time, for a view of these pages; leaving the view ends it. `text` names the sentence of a
 * failure: a view whose first key has signed already takes the one of the second signer.
 */
export function useMultisigRun(network: PasskeyBitcoinNetwork, text = multisigErrorText): MultisigRun {
  const [busy, setBusy] = useState(false);
  const [alert, setAlert] = useState<string>();
  const turn = useRef(0);
  useEffect(
    () => () => {
      turn.current += 1;
    },
    [],
  );

  async function run(action: (check: () => void) => Promise<void>): Promise<void> {
    const own = ++turn.current;
    setBusy(true);
    setAlert(undefined);
    try {
      await action(() => {
        if (turn.current !== own) throw new GivenUpError();
      });
    } catch (error) {
      if (turn.current === own && !(error instanceof GivenUpError)) setAlert(text(error, network));
    } finally {
      if (turn.current === own) setBusy(false);
    }
  }

  function end(): void {
    turn.current += 1;
    setBusy(false);
    setAlert(undefined);
  }

  return { busy, alert, run, end };
}
