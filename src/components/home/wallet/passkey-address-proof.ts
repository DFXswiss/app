import type { KeyRing } from '@dfx.swiss/wallet';

// First lines of the texts a key of the wallet signs for wallet-api alone: the one below, and the one of the Spark
// identity, which the Spark session of @dfx.swiss/wallet signs itself.
const ADDRESS_PROOF_TITLE = 'DFX wallet: prove address';
const SPARK_IDENTITY_TITLE = 'DFX wallet: prove Spark identity';

/**
 * The text the key of `address` signs for wallet-api's confirmation of the address (passkey-login-proof.ts). The wallet
 * builds it itself; `accountId` is the wallet-api account of the open session.
 */
export function addressProofText(accountId: string, address: string, challenge: string): string {
  return [
    ADDRESS_PROOF_TITLE,
    'purpose: dfx-proof',
    `account: ${accountId}`,
    `address: ${address}`,
    `challenge: ${challenge}`,
  ].join('\n');
}

/** Whether a text carries one of the two titles: no text from outside the wallet may be signed then. */
export function isWalletProofText(text: string): boolean {
  return text.includes(ADDRESS_PROOF_TITLE) || text.includes(SPARK_IDENTITY_TITLE);
}

/**
 * Signs `text`, the wallet's own addressProofText, with the key of `address` from the ring, which never leaves the
 * package: for the Bitcoin login address BIP-137 P2WPKH in base64. It throws for an address that is not the ring's.
 */
export type AddressProofSigner = (keys: KeyRing, address: string, text: string) => string | Promise<string>;

/**
 * The signer of @dfx.swiss/wallet. The pinned version exports none for this text, so there is none yet, and the wallet
 * asks wallet-api for no confirmation. A version with one is wired in here.
 */
export function addressProofSigner(): AddressProofSigner | undefined {
  return undefined;
}
