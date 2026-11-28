import { DfxHttpClient, WalletApi } from '@dfx.swiss/core';
import {
  BitcoinSend,
  CredentialCache,
  PasskeyCeremonies,
  RP_IDS,
  WalletApiAuth,
  walletApiBitcoinNetwork,
  type KeyRing,
} from '@dfx.swiss/wallet';
import { Api } from '../../../config/api';
import type { PasskeyBitcoinNetwork } from './passkey-bitcoin';
import { credentialBytes } from './passkey-bytes';
import { browserStorage, credentialCacheStorageKey, dropLegacyCredentialEntries } from './passkey-cache-legacy';
import { walletEnvForHost } from './passkey-host';
import type { OpenPasskey } from './passkey-session';

// What WalletApiAuth.login() and register() hand back (WalletApiAuthResult). Taking the session fields
// from the SDK type makes a shape change in the package a compile error here instead of a silent
// undefined at runtime.
type WalletApiAuthResult =
  | Awaited<ReturnType<WalletApiAuth['login']>>
  | Awaited<ReturnType<WalletApiAuth['register']>>;
type WalletApiLogin = Pick<WalletApiAuthResult, 'token' | 'keys'>;

// wallet-api answers register/finish and authenticate/finish with only the session token and the account
// id; it does not name the passkey that opened the session. A result that does carry a non-empty
// credentialId keeps it, any other result opens the session without one. Revoke and the recovery-word
// export then pass no id and the SDK pins the only allowed (revoke) or only active (export) credential.
function credentialIdOf(result: WalletApiAuthResult): string | undefined {
  const id: unknown = 'credentialId' in result ? result.credentialId : undefined;
  return typeof id === 'string' && id ? id : undefined;
}

function credentialBytesOf(session: OpenPasskey): Uint8Array | undefined {
  return session.credentialId ? credentialBytes(session.credentialId) : undefined;
}

const CREDENTIAL_CACHE_PREFIX = 'dfx.wallet.credentials.v1';

type DiagnosticPayload = Parameters<WalletApi['diagnostics']>[0];
export type BitcoinSendParams = Parameters<BitcoinSend['send']>[0];
export type BitcoinSendConfirm = NonNullable<Parameters<BitcoinSend['send']>[1]>;
// What BitcoinSend hands to confirm(): the wallet-api prepare response plus the verified summary.
export type PreparedBitcoinSend = Parameters<BitcoinSendConfirm>[0];

// wallet-api sits behind front-api at <api>/v1/wallet/*. The client carries no DFX customer token:
// WalletApi keeps the wallet session token itself and sends nothing on the public routes.
export function createWalletApi(): WalletApi {
  const http = new DfxHttpClient({ apiUrl: `${Api.url.replace(/\/$/, '')}/${Api.version}` });
  return new WalletApi(http);
}

export function createWalletClient() {
  const env = walletEnvForHost(window.location.hostname);
  const api = createWalletApi();
  const rpId = RP_IDS[env];
  // Entries the earlier backend-passkey app left under the same key break registration; they go first.
  dropLegacyCredentialEntries(browserStorage(), credentialCacheStorageKey(CREDENTIAL_CACHE_PREFIX, rpId));
  const cache = new CredentialCache(undefined, CREDENTIAL_CACHE_PREFIX, rpId);
  const ceremonies = new PasskeyCeremonies(env);
  const auth = new WalletApiAuth({ api, ceremonies, env, cache });
  const bitcoinNetwork: PasskeyBitcoinNetwork = walletApiBitcoinNetwork(env);

  function open(result: WalletApiAuthResult): OpenPasskey {
    const credentialId = credentialIdOf(result);
    const session: WalletApiLogin = result;
    return { token: session.token, credentialId, keys: session.keys, bitcoinNetwork };
  }

  return {
    bitcoinNetwork,
    login: async (): Promise<OpenPasskey> => open(await auth.login()),
    // The welcome step hands over the wallet name the customer chose. WalletApiAuth.register() is still called
    // without arguments: @dfx.swiss/wallet 0.2.0-beta.0 names the passkey "DFX Wallet <yyyy-mm-dd hh:mm>"
    // itself and this app has no confirmed way to set the WebAuthn user name and display name. Once the
    // package accepts the name on register, it is passed on here (DFXswiss/intern#578).
    register: async (_walletName: string): Promise<OpenPasskey> => open(await auth.register()),
    // Registers the addresses of the families GET /v1/wallet/config enables; nothing else is derived.
    syncAddresses: (session: OpenPasskey, keys: KeyRing) => auth.syncAddresses(session.token, keys),
    revoke: (session: OpenPasskey) => auth.revoke(session.token, credentialBytesOf(session)),
    credentials: (session: OpenPasskey) => auth.credentials(session.token),
    exportMnemonic: (session: OpenPasskey) => auth.exportMnemonic(credentialBytesOf(session)),
    diagnostics: (session: OpenPasskey, payload: DiagnosticPayload) => api.diagnostics(payload, session.token),
    // Prepare, verify, confirm, sign and submit run inside the SDK; the seed never leaves this ring.
    bitcoinSend: (session: OpenPasskey, keys: KeyRing) => new BitcoinSend({ api, keys, token: session.token }),
  };
}

export type WalletClient = ReturnType<typeof createWalletClient>;
