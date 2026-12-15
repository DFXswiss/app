// TEMPORARY, removed together with the version bump of @dfx.swiss/core and @dfx.swiss/wallet to the beta release of
// DFXswiss/packages#356. The installed release has no e-mail account yet; this declares the exports of that pull request
// (packages/wallet/src/email-wallet/email-password-wallet.ts) that the app uses, as they are there, so the app
// type-checks against the installed release. The release brings these types itself; this file then goes.
import type { WalletApi } from '@dfx.swiss/core';
import type { KeyRing, PasswordWallet, PasswordWalletDeps } from '@dfx.swiss/wallet';

declare module '@dfx.swiss/wallet' {
  /** The address as wallet-api keys it (NFC, trimmed, lower case); throws `invalid-email` for an invalid one. */
  export function normalizeEmail(email: unknown): string;

  export interface EmailWalletSignIn {
    token: string;
    accountId: string;
    wallet: PasswordWallet;
    keys: KeyRing;
  }

  export type EmailPasswordWalletDeps = PasswordWalletDeps & { api: WalletApi };

  export class EmailPasswordWallet {
    constructor(deps: EmailPasswordWalletDeps);
    register(input: { email: string; password: string; walletName?: string }): Promise<EmailWalletSignIn>;
    login(input: { email: string; password: string }): Promise<EmailWalletSignIn>;
    changePassword(input: {
      wallet: PasswordWallet;
      email: string;
      currentPassword: string;
      newPassword: string;
    }): Promise<void>;
  }
}
