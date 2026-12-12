import { Blockchain, useAuthContext, useSessionContext } from '@dfx.swiss/react';
import { LoginAutoSigner, LoginMessageMismatchError, type KeyRing } from '@dfx.swiss/wallet';
import { useRef } from 'react';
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

export interface PasskeyDfxAccount {
  // Signs in to the DFX API with the passkey Bitcoin login address unless that session is already open; while an
  // invitation is due, also over that session, which was opened without it.
  connect: (keys: KeyRing) => Promise<void>;
  // Ends the DFX session only when it belongs to the passkey wallet.
  disconnect: () => Promise<void>;
  // The open DFX session is this wallet's own: signed in through the passkey wallet with the DFX login address of
  // these keys. The wallet's buy and sell pages show their form only then.
  isOwnSession: (keys: KeyRing) => boolean;
  // The page came through an invitation link that the passkey wallet's own sign-in has not carried yet: the wallet
  // signs in at once, also over an open DFX session of another account (a mail sign-in, a launch), so the DFX
  // account it opens is recorded as that invitation on the server and not only in this browser.
  invitationPending: boolean;
}

export function dfxLoginAddress(keys: KeyRing): string {
  return keys.bitcoinAddress(0, DFX_LOGIN_INDEX).address;
}

// Buy, sell and KYC stay on the DFX API, so the passkey wallet needs a DFX customer session next to its
// wallet-api session. The two tokens are separate: this one is the SDK customer session.
// `invitation`: the page came through an invitation link, as the caller outside the wallet folder read it.
export function usePasskeyDfxAccount(invitation = false): PasskeyDfxAccount {
  const { login, activeWallet } = useWalletContext();
  const { session } = useAuthContext();
  const { isLoggedIn, logout } = useSessionContext();
  // set once a sign-in of this wallet carried the invitation; the caller's delivery mark is read again only later
  const invitationCarried = useRef(false);
  const invitationDue = (): boolean => invitation && !invitationCarried.current;

  function isOwnSession(keys: KeyRing): boolean {
    return isLoggedIn && activeWallet === WalletType.PASSKEY && session?.address === dfxLoginAddress(keys);
  }

  async function connect(keys: KeyRing): Promise<void> {
    const address = dfxLoginAddress(keys);
    const due = invitationDue();
    if (!due && isOwnSession(keys)) return;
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
    if (due) invitationCarried.current = true;
  }

  async function disconnect(): Promise<void> {
    if (activeWallet !== WalletType.PASSKEY) return;
    await logout();
  }

  return { connect, disconnect, isOwnSession, invitationPending: invitationDue() };
}
