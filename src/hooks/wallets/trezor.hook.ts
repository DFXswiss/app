import TrezorConnect from '@trezor/connect-web';
import { useMemo, useState } from 'react';
import KeyPath, { BitcoinAddressType } from '../../config/key-path';
import { useSettingsContext } from '../../contexts/settings.context';
import { WalletType } from '../../contexts/wallet.context';
import { AbortError } from '../../util/abort-error';
import { appOrigin } from '../../util/app-origin';

export type TrezorWallet = WalletType.TREZOR_BTC | WalletType.TREZOR_ETH;

// The error of a failed Trezor Connect 10 call: `message` is the text, `code` the Connect error code.
export interface TrezorError {
  message: string;
  code?: string;
}

// The Connect codes that end an action without an error: the user closed the Trezor Suite popup or Suite
// (`Method_Interrupted`, text "Popup closed"), refused the permission in Suite, cancelled in Suite or cancelled on the
// device. Texts differ between Suite desktop and Suite Web, so the code decides; the text checks cover answers
// without a code.
//
// A Suite Web popup that the browser blocks, or whose hidden bootstrap frame or handshake fails, answers the call that
// opened it with `Handshake_Error` (or the failure's own text without a cancel code), so it stays an error. Connect 10
// (popup/abstract.js `handleOpenFailure`, and `reset` when a new call finds the popup busy) may also answer an *older*
// call still pending with `Method_Interrupted` and the text "Popup closed", the same answer as a closed popup. The hook
// therefore keeps one call alive at a time (`latest`): a newer call ends the pending one at once as a cancel and
// ignores whatever it answers later. Then `Method_Interrupted` only reaches a call that is still the latest, which
// means the user closed the popup or Suite.
//
// The hook does not call `TrezorConnect.cancel` for the superseded call. On Suite desktop Connect 10 sends the cancel
// as a WebSocket message that waits 20 seconds for an answer Suite desktop never gives; when that time is up, Connect
// rejects every message still waiting on the socket and closes it, so the newer call would fail. On Suite Web the newer
// call takes over the popup by itself.
const CANCEL_CODES = ['Method_Interrupted', 'Method_PermissionsNotGranted', 'Method_Cancel', 'Failure_ActionCancelled'];

// Ends the pending call as a cancel; undefined while no call is pending.
let supersedePending: (() => void) | undefined;

// Runs a Trezor Connect call as the latest one. Connect 10 does not time out a call that Suite never answers, so a call
// that waits for an older one could wait forever: the newer call starts at once instead and supersedes the older.
function latest<T>(call: () => Promise<T>): Promise<T> {
  supersedePending?.();

  return new Promise<T>((resolve, reject) => {
    let current = true;
    const supersede = () => {
      current = false;
      supersedePending = undefined;
      reject(new AbortError('User cancelled'));
    };
    supersedePending = supersede;

    const settle = (done: () => void) => {
      if (!current) return;
      supersedePending = undefined;
      done();
    };

    call().then(
      (result) => settle(() => resolve(result)),
      (error) => settle(() => reject(error)),
    );
  });
}

export function isUserCancel({ message, code }: TrezorError): boolean {
  return (
    (code != null && CANCEL_CODES.includes(code)) ||
    message === 'Permissions not granted' ||
    message.toLowerCase().includes('cancel')
  );
}

export interface TrezorInterface {
  isSupported: () => Promise<boolean>;
  addressTypes: BitcoinAddressType[];
  defaultAddressType: BitcoinAddressType;
  connect: (wallet: TrezorWallet, addressType: BitcoinAddressType) => Promise<string>;
  fetchAddresses: (
    wallet: TrezorWallet,
    startIndex: number,
    count: number,
    accountIndex: number,
    addressType: BitcoinAddressType,
  ) => Promise<string[]>;
  signMessage: (
    msg: string,
    wallet: TrezorWallet,
    accountIndex: number,
    addressIndex: number,
    addressType: BitcoinAddressType,
  ) => Promise<string>;
}

export function useTrezor(): TrezorInterface {
  const storageKey = 'TrezorInitialized';
  const { get, put } = useSettingsContext();

  const [isInitialized, setIsInitialized] = useState<boolean | undefined>(get(storageKey));

  // Connect 10 runs every call in Trezor Suite: Suite desktop over a local WebSocket when it runs, otherwise the
  // Suite Web popup. `auto` fails only when the browser refuses the local network access to Suite desktop; Suite Web
  // still works then, so the hook falls back to it.
  async function init(): Promise<boolean> {
    const manifest = {
      appName: 'DFX Services',
      email: 'support@dfx.swiss',
      appUrl: window.location.origin,
      appIcon: `${appOrigin()}/icons/icon-192.png`,
    };

    return TrezorConnect.init({ manifest, debug: false, coreMode: 'auto' })
      .catch(() => TrezorConnect.init({ manifest, debug: false, coreMode: 'suite-web' }))
      .then(() => initialized(true))
      .catch(() => initialized(false));
  }

  function initialized(supported: boolean): boolean {
    put(storageKey, supported);
    setIsInitialized(supported);

    return supported;
  }

  async function isSupported(): Promise<boolean> {
    if (isInitialized != null) return isInitialized;

    return init();
  }

  async function connect(wallet: TrezorWallet, addressType: BitcoinAddressType): Promise<string> {
    const result = await latest(() =>
      wallet === WalletType.TREZOR_BTC
        ? TrezorConnect.getAddress({
            path: KeyPath.BTC(0, addressType).address(0),
            showOnTrezor: false,
          })
        : TrezorConnect.ethereumGetAddress({ path: KeyPath.ETH(0).address(0), showOnTrezor: false }),
    );

    if (result.success) {
      return result.payload.address;
    }

    handleError('Trezor not connected', result.error);
  }

  async function fetchAddresses(
    wallet: TrezorWallet,
    startIndex: number,
    count: number,
    accountIndex: number,
    addressType: BitcoinAddressType,
  ): Promise<string[]> {
    const addressBundle: { path: string; showOnTrezor: boolean }[] = [];

    for (let i = startIndex; i < startIndex + count; i++) {
      addressBundle.push({
        path:
          wallet === WalletType.TREZOR_BTC
            ? KeyPath.BTC(accountIndex, addressType).address(i)
            : KeyPath.ETH(accountIndex).address(i),
        showOnTrezor: false,
      });
    }

    const result = await latest(() =>
      wallet === WalletType.TREZOR_BTC
        ? TrezorConnect.getAddress({ bundle: addressBundle })
        : TrezorConnect.ethereumGetAddress({ bundle: addressBundle }),
    );

    if (result.success) {
      return result.payload.map((p) => p.address);
    }

    handleError('Trezor not connected', result.error);
  }

  async function signMessage(
    msg: string,
    wallet: TrezorWallet,
    accountIndex: number,
    addressIndex: number,
    addressType: BitcoinAddressType,
  ): Promise<string> {
    const result = await latest(() =>
      wallet === WalletType.TREZOR_BTC
        ? TrezorConnect.signMessage({
            path: KeyPath.BTC(accountIndex, addressType).address(addressIndex),
            message: msg,
            coin: 'btc',
          })
        : TrezorConnect.ethereumSignMessage({
            path: KeyPath.ETH(accountIndex).address(addressIndex),
            message: msg,
          }),
    );

    if (result.success) {
      return result.payload.signature;
    }

    handleError('Cannot sign message', result.error);
  }

  function handleError(message: string, error: TrezorError): never {
    if (isUserCancel(error)) {
      throw new AbortError('User cancelled');
    }

    throw new Error(`${message}: ${error.message}`);
  }

  return useMemo(
    () => ({
      isSupported,
      connect,
      addressTypes: [BitcoinAddressType.NATIVE_SEGWIT, BitcoinAddressType.SEGWIT, BitcoinAddressType.LEGACY],
      defaultAddressType: BitcoinAddressType.NATIVE_SEGWIT,
      signMessage,
      fetchAddresses,
    }),
    [],
  );
}
