import { DfxHttpClient, WalletApi } from '@dfx.swiss/core';
import {
  BitcoinSend,
  CredentialCache,
  IMPORT_SEND_SCAN,
  ImportedWallets,
  PasskeyCeremonies,
  RP_IDS,
  WalletApiAuth,
  walletApiBitcoinNetwork,
  type KeyRing,
  type OpenedImportedWallet,
} from '@dfx.swiss/wallet';
import { Api } from '../../../config/api';
import { bitcoinBlockchain, type PasskeyBitcoinNetwork } from './passkey-bitcoin';
import { credentialBytes } from './passkey-bytes';
import { browserStorage, credentialCacheStorageKey, dropLegacyCredentialEntries } from './passkey-cache-legacy';
import { PASSKEY_SEED_MISMATCH, walletEnvForHost } from './passkey-host';
import type { OpenPasskey } from './passkey-session';

// What WalletApiAuth.login() and register() hand back (WalletApiAuthResult). Taking the session fields
// from the SDK type makes a shape change in the package a compile error here instead of a silent
// undefined at runtime.
type WalletApiAuthResult = Awaited<ReturnType<WalletApiAuth['login']>> | Awaited<ReturnType<WalletApiAuth['register']>>;
type WalletApiLogin = Pick<WalletApiAuthResult, 'token' | 'keys' | 'state' | 'accountId' | 'slotKey'>;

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
// What a BitcoinSubmitError keeps after a failed submit: its code and the payment to submit() again.
export interface BitcoinSubmitFailure {
  code: 'submit-unknown' | 'submit-refused';
  prepared: PreparedBitcoinSend;
  signed: Parameters<BitcoinSend['submit']>[1];
  /** wallet-api's refusal, when it sent one: show `userMessage`; submit again only when `retryable`. */
  refusal?: { userMessage: string; retryable: boolean };
}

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

  // Only an `unlocked` result opens the wallet: the SDK hands back keys also for a seed mismatch (the account holds
  // addresses of another seed) and for the other states, and those keys are wiped here, never kept.
  function open(result: WalletApiAuthResult): OpenPasskey {
    const credentialId = credentialIdOf(result);
    const session: WalletApiLogin = result;
    if (typeof session.token !== 'string' || !session.token) {
      session.keys?.wipe();
      throw new Error('wallet-api returned no session token');
    }
    if (session.state !== 'unlocked') {
      session.keys?.wipe();
      if (session.state === 'seed-mismatch') throw new Error(PASSKEY_SEED_MISMATCH);
      return { token: session.token, credentialId, bitcoinNetwork };
    }
    // Imported seeds (M-03 part B): opened with the slot key of this passkey's second PRF output, in memory only.
    const imports = new ImportedWallets(
      { api, blockchain: bitcoinBlockchain(bitcoinNetwork), bitcoinNetwork, env },
      { token: session.token, walletAccountId: session.accountId, slotKey: session.slotKey },
    );
    return {
      token: session.token,
      credentialId,
      keys: session.keys,
      bitcoinNetwork,
      imports,
      slotCredentialId: session.slotKey?.credentialId,
    };
  }

  return {
    bitcoinNetwork,
    login: async (): Promise<OpenPasskey> => open(await auth.login()),
    // The welcome step hands over the wallet name the customer chose; the SDK sets it as the WebAuthn user
    // name and display name of the new passkey. An invalid name throws a WalletError before the ceremony.
    register: async (walletName: string): Promise<OpenPasskey> => open(await auth.register({ walletName })),
    // Registers the addresses of the families GET /v1/wallet/config enables; nothing else is derived.
    syncAddresses: (session: OpenPasskey, keys: KeyRing) => auth.syncAddresses(session.token, keys),
    revoke: (session: OpenPasskey) => auth.revoke(session.token, credentialBytesOf(session)),
    credentials: (session: OpenPasskey) => auth.credentials(session.token),
    exportMnemonic: (session: OpenPasskey) => auth.exportMnemonic(credentialBytesOf(session)),
    diagnostics: (session: OpenPasskey, payload: DiagnosticPayload) => api.diagnostics(payload, session.token),
    // Prepare, verify, confirm, sign and submit run inside the SDK; the seed never leaves this ring.
    bitcoinSend: (session: OpenPasskey, keys: KeyRing) => new BitcoinSend({ api, keys, token: session.token }),
    // The same send for an opened import: its own ring, its own BIP-84 addresses (the caller passes them), and the
    // wider key search an existing wallet may need.
    importSend: (session: OpenPasskey, opened: OpenedImportedWallet) =>
      new BitcoinSend({ api, keys: opened.keys, token: session.token, scan: IMPORT_SEND_SCAN }),
  };
}

export type WalletClient = ReturnType<typeof createWalletClient>;
