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

// The DFX API route that issues the read-only history grant of the signed-in DFX account (`POST /v1/historyGrant`,
// answered `{ id, token, created }`; the owner's order of 2026-12-08 in wallet-api's docs/architecture-rule.md). The
// token is `dfxh_` and 43 base64url characters; `DELETE /v1/historyGrant/:id` with the same DFX session revokes it.
export const HISTORY_GRANT_PATH = 'historyGrant';
export const HISTORY_CREDENTIAL_PATTERN = /^dfxh_[A-Za-z0-9_-]{43}$/;
// Shown when the DFX API answers without a history credential; nothing reaches wallet-api then.
export const HISTORY_GRANT_INVALID = 'DFX did not issue the read-only access to your history.';

// A history grant the DFX API issued: the credential for wallet-api and the revocation of this one grant, for a grant
// that wallet-api did not store (the DFX API keeps at most 10 active grants per account).
export interface HistoryGrant {
  credential: string;
  revoke: () => Promise<void>;
}

export interface PasskeyDfxAccount {
  // Signs in to the DFX API with the passkey Bitcoin login address unless that session is already open.
  connect: (keys: KeyRing) => Promise<void>;
  // The history grant at the DFX login: right after connect, with that same DFX session (no second login), asks the
  // DFX API for the read-only history grant of that DFX account. The request carries the DFX session only, no body:
  // no seed, key, password or wallet-api session leaves the device with it.
  grantHistory: () => Promise<HistoryGrant>;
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

  async function grantHistory(): Promise<HistoryGrant> {
    const answer = await call<{ id?: unknown; token?: unknown } | undefined>({
      url: HISTORY_GRANT_PATH,
      method: 'POST',
    });
    const id = answer?.id;
    const token = answer?.token;
    if (
      typeof token !== 'string' ||
      !HISTORY_CREDENTIAL_PATTERN.test(token) ||
      typeof id !== 'number' ||
      !Number.isSafeInteger(id) ||
      id <= 0
    ) {
      throw new Error(HISTORY_GRANT_INVALID);
    }
    return {
      credential: token,
      revoke: () => call<void>({ url: `${HISTORY_GRANT_PATH}/${id}`, method: 'DELETE' }),
    };
  }

  async function disconnect(): Promise<void> {
    if (activeWallet !== WalletType.PASSKEY) return;
    await logout();
  }

  return { connect, grantHistory, disconnect };
}
