// TEMPORARY, removed together with the version bump of @dfx.swiss/core and @dfx.swiss/wallet to the beta release of
// DFXswiss/packages#356. Until that release exists, this declares the device side of the e-mail and password account
// (switch walletEmailLogin) as wallet-client.ts calls it, so the app type-checks against the installed release. The
// release brings these types itself; this file then goes, and any difference in names or shapes shows as a type error
// in wallet-client.ts, the only file that calls them.
import type { BitcoinNetwork, KeyRing, PasswordWallet, WalletEnv } from '@dfx.swiss/wallet';
import type { WalletApi } from '@dfx.swiss/core';

declare module '@dfx.swiss/wallet' {
  /** What a sign-in or a registration of an e-mail account hands back: an open session with its unlocked wallet. */
  export interface EmailAccountSession {
    token: string;
    accountId: string;
    /** The account's password wallet, unlocked with the password: its data key and password key in memory only. */
    wallet: PasswordWallet;
    keys: KeyRing;
  }

  export class EmailPasswordAccount {
    constructor(deps: { api: WalletApi; bitcoinNetwork: BitcoinNetwork; env?: WalletEnv });
    /** POST wallet/email/register, then the password wallet's seed set-up (409 EmailTaken). */
    register(input: { email: string; password: string; walletName?: string }): Promise<EmailAccountSession>;
    /** POST wallet/email/prelogin and /login, GET wallet/seed, unwrap (401 EmailLoginFailed, 429 EmailLoginRateLimited). */
    login(input: { email: string; password: string }): Promise<EmailAccountSession>;
    /** POST wallet/email/password on the wallet's session: the current password is the step-up. */
    changePassword(input: {
      wallet: PasswordWallet;
      email: string;
      currentPassword: string;
      newPassword: string;
    }): Promise<void>;
  }
}
