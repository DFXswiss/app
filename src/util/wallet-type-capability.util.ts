import { AuthWalletType } from '@dfx.swiss/react/dist/definitions/auth';

// The DFX API names the wallet types its sign-in accepts in `walletTypes` of `GET auth/signMessage`, the answer the app
// reads before every sign-in with an address (DFXswiss/backend, AuthService.getSignInfo), and refuses any other
// `walletType` with 400. The SDK's type does not declare the field yet, and an older API leaves it out: a missing or
// malformed value means "not accepted" (fail closed), and the sign-in then goes without a wallet type.
export function webWalletType(signInfo: object | undefined): AuthWalletType | undefined {
  const accepted = (signInfo as { walletTypes?: unknown } | undefined)?.walletTypes;
  return Array.isArray(accepted) && accepted.includes(AuthWalletType.WEB_WALLET)
    ? AuthWalletType.WEB_WALLET
    : undefined;
}

// Whether the DFX API takes wallet-api's statement about the address with the sign-in of the web wallet (`walletProof` of
// `POST auth`): `webWalletProof` of the same answer. Only a literal true counts; an API without the field does not take it.
export function takesWalletProof(signInfo: object | undefined): boolean {
  return (signInfo as { webWalletProof?: unknown } | undefined)?.webWalletProof === true;
}
