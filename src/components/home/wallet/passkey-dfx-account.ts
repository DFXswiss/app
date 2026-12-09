import { Blockchain, useApi, useAuthContext, useSessionContext } from '@dfx.swiss/react';
import { LoginAutoSigner, LoginMessageMismatchError, type KeyRing } from '@dfx.swiss/wallet';
import { WalletType, useWalletContext } from '../../../contexts/wallet.context';
import { walletEnvForHost } from './passkey-host';

// The DFX login address of the passkey wallet: BIP-84 receive chain 0, index 0 on the ring's network
// (bcrt1q… on DEV/STG). It is the only address LoginAutoSigner signs a DFX login text for. Buy pays out
// to this address; sell sends from the wallet's own addresses.
export const DFX_LOGIN_INDEX = 0;

// Shown when the SDK refuses to sign: the text from the DFX API is not the login text of this wallet's
// login address, so nothing was signed.
export const DFX_LOGIN_MISMATCH = 'The DFX login request does not match this wallet. Nothing was signed.';

// Shown when a sell would be paid from the open passkey wallet while the DFX session is not the
// one signed in with this wallet's DFX login address (useTxHelper refuses to sign then).
export const DFX_SESSION_MISMATCH = 'The DFX session does not belong to this wallet. Nothing was signed.';

// The DFX API route that issues the read-only history credential of the signed-in DFX account (wallet-api README,
// "DFX history"; the owner's order of 2026-12-08 in wallet-api's docs/architecture-rule.md). The credential is
// `dfxh_` and 43 base64url characters; the user can revoke it at DFX.
export const HISTORY_GRANT_PATH = 'history-grant';
export const HISTORY_CREDENTIAL_PATTERN = /^dfxh_[A-Za-z0-9_-]{43}$/;
// Shown when the DFX API answers without a history credential; nothing reaches wallet-api then.
export const HISTORY_GRANT_INVALID = 'DFX did not issue the read-only access to your history.';

export interface PasskeyDfxAccount {
  // Signs in to the DFX API with the passkey Bitcoin login address unless that session is already open.
  connect: (keys: KeyRing) => Promise<void>;
  // The history grant at the DFX login: signs in like connect, then asks the DFX API for the read-only history
  // credential of that DFX account and returns it. The request carries the DFX session only, no body: no seed, key,
  // password or wallet-api session leaves the device with it.
  grantHistory: (keys: KeyRing) => Promise<string>;
  // Ends the DFX session only when it belongs to the passkey wallet.
  disconnect: () => Promise<void>;
}

export function dfxLoginAddress(keys: KeyRing): string {
  return keys.bitcoinAddress(0, DFX_LOGIN_INDEX).address;
}

// Buy, sell and KYC stay on the DFX API, so the passkey wallet needs a DFX customer session next to its
// wallet-api session. The two tokens are separate: this one is the SDK customer session.
export function usePasskeyDfxAccount(): PasskeyDfxAccount {
  const { login, activeWallet } = useWalletContext();
  const { session } = useAuthContext();
  const { isLoggedIn, logout } = useSessionContext();
  const { call } = useApi();

  async function connect(keys: KeyRing): Promise<void> {
    const address = dfxLoginAddress(keys);
    if (isLoggedIn && activeWallet === WalletType.PASSKEY && session?.address === address) return;
    // The SDK signs only the DFX login text of this address, as BIP-137 P2WPKH, on this device; the key
    // stays in the ring. The env is the one the ring was opened with (same host mapping as wallet-client).
    const signer = new LoginAutoSigner(keys, walletEnvForHost(window.location.hostname));
    await login(WalletType.PASSKEY, address, Blockchain.BITCOIN, async (_address, message) => {
      try {
        return await signer.sign('bitcoin', address, message);
      } catch (error) {
        if (error instanceof LoginMessageMismatchError) throw new Error(DFX_LOGIN_MISMATCH);
        throw error;
      }
    });
  }

  async function grantHistory(keys: KeyRing): Promise<string> {
    await connect(keys);
    const answer = await call<{ credential?: unknown } | undefined>({ url: HISTORY_GRANT_PATH, method: 'POST' });
    const credential = answer?.credential;
    if (typeof credential !== 'string' || !HISTORY_CREDENTIAL_PATTERN.test(credential)) {
      throw new Error(HISTORY_GRANT_INVALID);
    }
    return credential;
  }

  async function disconnect(): Promise<void> {
    if (activeWallet !== WalletType.PASSKEY) return;
    await logout();
  }

  return { connect, grantHistory, disconnect };
}
