import {
  WALLET_EVM_NETWORK_IDS,
  WALLET_NETWORK_IDS,
  type WalletNetworkAvailability,
  type WalletNetworkId,
} from '@dfx.swiss/core';
import { useSyncExternalStore } from 'react';
import { FEATURE_ENVIRONMENT, FeatureFlags } from '../../../config/feature-flags';
import { bitcoinBlockchain, type PasskeyBitcoinNetwork } from './passkey-bitcoin';
import { FEATURE_DISABLED, portfolioErrorCode } from './passkey-portfolio';

// GET and POST /v1/wallet/settings store expertMode and networkMode on the account. Expert mode lets the visitor
// choose a preferred mode. Without it, Mainnet is preferred. The networks returned by /v1/wallet/config decide
// which mode actually opens (offeredMode). A sole available network opens directly even with Expert mode off.

declare global {
  interface Window {
    __dfxWalletExpertModeOff?: boolean;
  }
}

// Whether the switch `walletExpertMode` is on. `window.__dfxWalletExpertModeOff` switches it off at runtime, never on:
// it is read only in a development build and in a build of the test switch set (test.json), which no deploy builds, so
// the visual gate and the full-stack harness show the wallet as a build with the switch off has it, beside the cases of
// Expert mode (e2e/passkey-expert-mode.spec.ts).
export function expertModeOn(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  environment: string = FEATURE_ENVIRONMENT,
): boolean {
  if (!FeatureFlags.walletExpertMode) return false;
  const overridable = nodeEnv !== 'production' || environment === 'test';
  return !(overridable && window.__dfxWalletExpertModeOff === true);
}

export type NetworkMode = 'mainnet' | 'testnet';

export const NETWORK_MODES: readonly NetworkMode[] = ['mainnet', 'testnet'];

// Whether the session's Bitcoin chain is a test chain of a hosted build while Expert mode is on: its coins, payments and
// transactions never show under Mainnet. With the pinned @dfx.swiss/wallet every hosted build is on Bitcoin mainnet
// (walletApiBitcoinNetwork), so this guards a hosted test chain that no build has today. A build that never deploys
// (local development and Jest `loc`, the test builds `test`) may run a regtest chain, which it names so.
export function hostedTestChain(network: string, environment: string = FEATURE_ENVIRONMENT): boolean {
  return expertModeOn() && network !== 'mainnet' && environment !== 'loc' && environment !== 'test';
}

// The networks the wallet offers, each a choice of its own on Receive; Send shows the one network that sends in the mode.
export type WalletNetwork = 'bitcoin' | 'spark' | 'lightning' | 'mutinynet' | 'waystone';

// The networks each mode can hold, in the order the choice shows them; which of them the wallet offers decides wallet-api
// alone (networksOf). A network wallet-api offers that a host cannot serve shows as unavailable, never as another
// network. No Regtest choice: a regtest chain is Bitcoin Onchain of a session that runs on it, by its own entry.
export const MODE_NETWORKS: Readonly<Record<NetworkMode, readonly WalletNetwork[]>> = {
  mainnet: ['bitcoin', 'spark', 'lightning'],
  testnet: ['mutinynet', 'waystone'],
};

// The name of each network on its choice and on its deposit view (translated by the caller). The Bitcoin network on
// Mainnet is named by the chain the session really runs on (networkLabel in passkey-network-receive.tsx).
export const NETWORK_LABELS: Readonly<Record<WalletNetwork, string>> = {
  bitcoin: 'Bitcoin Onchain',
  spark: 'Spark',
  lightning: 'Lightning',
  mutinynet: 'Bitcoin Testnet (Mutinynet)',
  waystone: 'Waystone',
};

export const MODE_LABELS: Readonly<Record<NetworkMode, string>> = { mainnet: 'Mainnet', testnet: 'Testnet' };

// The registry network of each network of the wallet (`networks` of GET /v1/wallet/config, read by
// `walletNetworkAvailability` of @dfx.swiss/core).
// Bitcoin Onchain is the chain the session runs on: Bitcoin, or BitcoinRegtest (BitcoinTestnet4) where the session's
// chain is that one; it is never another chain's entry.
export function networkIdOf(network: WalletNetwork, bitcoinNetwork: PasskeyBitcoinNetwork): WalletNetworkId {
  if (network === 'bitcoin') return bitcoinBlockchain(bitcoinNetwork);
  if (network === 'spark') return 'Spark';
  if (network === 'lightning') return 'Lightning';
  if (network === 'mutinynet') return 'BitcoinMutinynet';
  return 'Waystone';
}

// The networks the wallet offers in a mode, in the order of their choice: exactly those of the mode wallet-api offers
// (its policy). No policy yet (the config was not read) and no policy entry grant nothing. Every page reads the
// networks of a mode here (the choice, a link's network, the Testnet home, the readers), so a network wallet-api does not
// offer has no choice, row, view, history or request.
export function networksOf(
  mode: NetworkMode,
  policy: WalletNetworkAvailability | undefined,
  bitcoinNetwork: PasskeyBitcoinNetwork,
): readonly WalletNetwork[] {
  if (!policy) return [];
  return MODE_NETWORKS[mode].filter((network) => policy[networkIdOf(network, bitcoinNetwork)]);
}

// The network a page opens with where its networks are exactly one: its usual view shows at once, without a choice.
// Undefined where there are several (the choice then starts as its page says) or none.
export function soleNetwork(networks: readonly WalletNetwork[]): WalletNetwork | undefined {
  return networks.length === 1 ? networks[0] : undefined;
}

// A network named by a link (`?network=`) or a page's state, only when it is one of the offered networks of the shown
// mode; undefined otherwise. Receive never opens another network in its place; Send shows the mode's sending network
// for an offered link and the unavailable note for one that is not offered (linkedNetwork).
export function networkInMode(value: unknown, networks: readonly WalletNetwork[]): WalletNetwork | undefined {
  return networks.find((network) => network === value);
}

// A network the wallet knows, named by a link or a page's state, whatever the mode or the policy.
export function knownNetwork(value: unknown): WalletNetwork | undefined {
  return (Object.keys(NETWORK_LABELS) as WalletNetwork[]).find((network) => network === value);
}

// The mode the wallet shows: the account's mode where it offers a network; where only the other mode offers any, that
// one, so the one network wallet-api offers shows also for an account without Expert mode or with the other mode
// stored; where no mode offers any, the account's mode (its pages say that no network is available). While the
// account's mode is read, the only mode that offers a network: no answer of the account changes it, so the wallet waits
// for none. Undefined while the account decides, where both modes offer one or none does.
export function offeredMode(
  chosen: NetworkMode | undefined,
  offers: (mode: NetworkMode) => boolean,
): NetworkMode | undefined {
  if (chosen === undefined) {
    const offered = NETWORK_MODES.filter(offers);
    return offered.length === 1 ? offered[0] : undefined;
  }
  if (offers(chosen)) return chosen;
  return NETWORK_MODES.find((mode) => mode !== chosen && offers(mode)) ?? chosen;
}

// The desk and transaction links must resolve a stored preference against the same available networks.
// The EVM address is a choice of its own on Mainnet's Receive page (passkey-evm-receive.tsx) and no network of the list.
export function offersMode(
  mode: NetworkMode,
  policy: WalletNetworkAvailability | undefined,
  bitcoinNetwork: PasskeyBitcoinNetwork,
  ethereumOffered: boolean,
): boolean {
  return (mode === 'mainnet' && ethereumOffered) || networksOf(mode, policy, bitcoinNetwork).length > 0;
}

// The networks of wallet-api's registry that carry its one test asset of Bitcoin (test:BTC), derived from the registry's
// network table (WALLET_NETWORK_IDS of @dfx.swiss/core) and never listed here: every network that is neither a network
// of Mainnet on a mainnet session (MODE_NETWORKS) nor an EVM network. A test network the registry gets later is one of
// them by itself. Where the asset list is off, the app has no registry answer to read this from, so the table decides.
export function testAssetNetworks(): WalletNetworkId[] {
  const mainnet = MODE_NETWORKS.mainnet.map((network) => networkIdOf(network, 'mainnet'));
  const evm: readonly WalletNetworkId[] = WALLET_EVM_NETWORK_IDS;
  return WALLET_NETWORK_IDS.filter((id) => !mainnet.includes(id) && !evm.includes(id));
}

// Whether the session's Bitcoin chain shares its asset with another network wallet-api offers: the account of the
// session's chain is then only a part of that asset, and no amount of it stands for the asset (a balance is listed by
// asset, never by blockchain). A mainnet session has its asset with Lightning alone (sparkOn); a network wallet-api
// does not offer holds nothing it answers.
export function sharesTestAsset(
  policy: WalletNetworkAvailability | undefined,
  bitcoinNetwork: PasskeyBitcoinNetwork,
): boolean {
  if (!policy || bitcoinNetwork === 'mainnet') return false;
  const own = bitcoinBlockchain(bitcoinNetwork);
  return testAssetNetworks().some((id) => id !== own && policy[id]);
}

// The state of a network page while no network of its mode is offered.
export const NO_NETWORK = 'No network is available for this wallet right now.';

export interface ModeSettings {
  expertMode: boolean;
  networkMode: NetworkMode;
}

export const DEFAULT_MODE: ModeSettings = { expertMode: false, networkMode: 'mainnet' };

// The preference from a settings answer. Without Expert mode the account prefers Mainnet (wallet-api sets it so as
// well); an answer without the fields or with another value counts as the default (savedModeSettings tells an older
// wallet-api apart).
export function modeSettingsOf(answer: unknown): ModeSettings {
  if (typeof answer !== 'object' || answer === null) return DEFAULT_MODE;
  const { expertMode, networkMode } = answer as Record<string, unknown>;
  if (expertMode !== true) return DEFAULT_MODE;
  return { expertMode: true, networkMode: networkMode === 'testnet' ? 'testnet' : 'mainnet' };
}

// The answer of a save, only when it names the fields: a wallet-api that does not know them has not stored the choice,
// and the choice must then not look saved.
export function savedModeSettings(answer: unknown): ModeSettings | undefined {
  if (typeof answer !== 'object' || answer === null) return undefined;
  if (typeof (answer as { expertMode?: unknown }).expertMode !== 'boolean') return undefined;
  return modeSettingsOf(answer);
}

// The mode of one wallet session (its token): read from wallet-api while `loading`; `ready` with the account's
// settings; `unavailable` where wallet-api has its feature walletSettings off (403 WalletFeatureDisabled) or no settings
// route (404), so Expert mode cannot be stored and stays off; `failed` when the read failed for another reason (the
// account preference then defaults to Mainnet and the settings offer Try again).
export type ModeState =
  | { token: string; status: 'loading' }
  | { token: string; status: 'ready'; settings: ModeSettings; saving?: 'expertMode' | 'networkMode'; error?: string }
  | { token: string; status: 'unavailable' }
  | { token: string; status: 'failed' };

export const MODE_SAVE_FAILED = 'Your choice could not be saved. Please try again.';
export const MODE_UNAVAILABLE = 'Expert mode cannot be saved for this wallet yet, so it stays off.';
export const MODE_READ_FAILED = 'Your network setting could not be loaded.';
export const MODE_LOADING = 'Loading your network setting …';

let state: ModeState | undefined;
// Raised by every change of the mode a session shows (another session, a save, a read that names another mode): a reply
// that started under an older value finds it changed and is dropped (modeEpoch). The first answer of a session changes no
// shown mode: until it the wallet waits, or shows the only mode that offers a network (offeredMode), which it leaves.
let epoch = 0;
// Counts the saves; only the answer of the newest one counts.
let saves = 0;
const listeners = new Set<() => void>();

function publish(next: ModeState | undefined): void {
  const before = state;
  state = next;
  const first = before?.status === 'loading' && before.token === next?.token;
  if (!first && (before && shownModeOf(before)) !== (next && shownModeOf(next))) epoch += 1;
  listeners.forEach((listener) => listener());
}

function shownModeOf(current: ModeState): string {
  return `${current.token}:${modeOfState(current) ?? 'unknown'}`;
}

function modeOfState(current: ModeState): NetworkMode | undefined {
  if (current.status === 'loading') return undefined;
  if (current.status !== 'ready') return 'mainnet';
  return current.settings.expertMode ? current.settings.networkMode : 'mainnet';
}

export function getModeState(): ModeState | undefined {
  return state;
}

export function subscribeModeState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useModeState(): ModeState | undefined {
  return useSyncExternalStore(subscribeModeState, getModeState, getModeState);
}

// The mode state of the session `token`, nothing of another session.
export function modeStateOf(current: ModeState | undefined, token: string): ModeState | undefined {
  return current?.token === token ? current : undefined;
}

// The value that changes with every change of the shown mode; a reply compares it with the value of its start.
export function modeEpoch(): number {
  return epoch;
}

// The session preference before offeredMode applies the wallet-api policy. Undefined while loading,
// otherwise Mainnet by default when Expert mode is off or the preference cannot be read or stored.
export function shownMode(current: ModeState | undefined, token: string | undefined): NetworkMode | undefined {
  if (!expertModeOn()) return 'mainnet';
  if (token === undefined || current?.token !== token) return undefined;
  return modeOfState(current);
}

// Whether the settings offer Expert mode to the session: only while wallet-api offers a network of Testnet
// (`testnetOffered`, from `networks` of its config answer), which is all Expert mode chooses. A wallet-api that offers
// none, whatever the reason (its switch is off, an older version, no config answer yet), gets settings without Expert
// mode, as a build with the switch off has them, and no note about it. An account that already stored Expert mode keeps
// the entry, so it can turn it off; Testnet is no choice of it then (ExpertSettings of passkey-settings-sheet.tsx).
export function expertModeOffered(current: ModeState | undefined, testnetOffered: boolean): boolean {
  if (!expertModeOn()) return false;
  return testnetOffered || (current?.status === 'ready' && current.settings.expertMode);
}

// How long a wallet waits for its mode. A read that stays without an answer counts as failed after it, so it shows
// Mainnet, as after a refused read, and never holds back the wallet of an account that uses no Testnet. An answer that
// still comes later counts, as that of Try again does.
export const MODE_READ_TIMEOUT_MS = 5_000;
let readTimer: ReturnType<typeof setTimeout> | undefined;

// A new session starts to read its mode: what another session showed is gone at once.
export function modeLoading(token: string): void {
  clearTimeout(readTimer);
  publish({ token, status: 'loading' });
  readTimer = setTimeout(() => {
    if (state?.status === 'loading') publish({ token, status: 'failed' });
  }, MODE_READ_TIMEOUT_MS);
}

// A page of the session reads its mode again (the desk on every opening): the mode shown for this session stays until
// the answer, so going between the wallet's pages shows no loading; another session starts loading.
export function modeReading(token: string): void {
  if (state?.token !== token) modeLoading(token);
}

// A page that needs the mode (a transaction page opened by its link) reads it where no page of the session has; the
// read of a session that already has its mode, or reads it, is not repeated.
export function ensureModeRead(token: string, read: () => Promise<unknown>): void {
  if (state?.token === token) return;
  modeLoading(token);
  read().then(
    (answer) => modeLoaded(token, answer),
    (error: unknown) => modeReadFailed(token, error),
  );
}

// The settings answer of the session's read.
// An answer without the field expertMode comes from a wallet-api that cannot store the mode (before
// DFXswiss/wallet-api#232): Expert mode is then `unavailable`, as after a save that answers without it.
export function modeLoaded(token: string, answer: unknown): void {
  if (state?.token !== token) return;
  const settings = savedModeSettings(answer);
  publish(settings ? { token, status: 'ready', settings } : { token, status: 'unavailable' });
}

// Where wallet-api cannot store the mode: its feature walletSettings is off (403 WalletFeatureDisabled), or it has no
// settings route at all (404, an older wallet-api).
function cannotStore(error: unknown): boolean {
  return (
    portfolioErrorCode(error) === FEATURE_DISABLED || (error as { statusCode?: unknown } | null)?.statusCode === 404
  );
}

// A wallet-api before DFXswiss/wallet-api#232 knows only the currency: it refuses a save without one with 400
// CurrencyInvalid, so it cannot store the mode either.
const CURRENCY_INVALID = 'CurrencyInvalid';

// The read was refused: where wallet-api cannot store the mode it is `unavailable`, every other failure `failed`.
export function modeReadFailed(token: string, error: unknown): void {
  if (state?.token !== token) return;
  publish({ token, status: cannotStore(error) ? 'unavailable' : 'failed' });
}

// The refusals of POST /v1/wallet/settings (DFXswiss/wallet-api#232) by their code, beside `cannotStore`:
// NetworkModeRequiresExpertMode means that Expert mode is off on wallet-api (another device turned it off), so the wallet
// shows Expert mode off and Mainnet as stored and says why; 429 WalletSettingsRateLimited asks to wait; ExpertModeInvalid,
// NetworkModeInvalid, SettingsEmpty and every other failure keep the mode as it was with "could not be saved".
export const MODE_OFF_ELSEWHERE = 'Expert mode was turned off on another device. Your wallet is on Mainnet.';
export const MODE_RATE_LIMITED = 'Too many changes. Please try again in a minute.';
const REQUIRES_EXPERT_MODE = 'NetworkModeRequiresExpertMode';
const RATE_LIMITED = 'WalletSettingsRateLimited';

function refusedSave(token: string, settings: ModeSettings, error: unknown): ModeState {
  const code = portfolioErrorCode(error);
  if (cannotStore(error) || code === CURRENCY_INVALID) return { token, status: 'unavailable' };
  if (code === REQUIRES_EXPERT_MODE)
    return { token, status: 'ready', settings: DEFAULT_MODE, error: MODE_OFF_ELSEWHERE };
  return { token, status: 'ready', settings, error: code === RATE_LIMITED ? MODE_RATE_LIMITED : MODE_SAVE_FAILED };
}

// Saves one field and shows the account's mode once wallet-api stored it; until then the choice is not shown as made and
// the controls wait. A refusal says why (refusedSave); 403 WalletFeatureDisabled, 404 or an answer without the fields
// turn Expert mode into `unavailable`. An answer for another session, or of an older save, changes nothing.
export async function saveMode(
  token: string,
  patch: { expertMode: boolean } | { networkMode: NetworkMode },
  save: (patch: { expertMode: boolean } | { networkMode: NetworkMode }) => Promise<unknown>,
): Promise<void> {
  const current = state;
  if (current?.token !== token || current.status !== 'ready' || current.saving) return;
  const field = 'expertMode' in patch ? 'expertMode' : 'networkMode';
  const id = ++saves;
  publish({ token, status: 'ready', settings: current.settings, saving: field });
  let answer: unknown;
  try {
    answer = await save(patch);
  } catch (error) {
    if (state?.token !== token || id !== saves) return;
    return publish(refusedSave(token, current.settings, error));
  }
  if (state?.token !== token || id !== saves) return;
  const saved = savedModeSettings(answer);
  publish(saved ? { token, status: 'ready', settings: saved } : { token, status: 'unavailable' });
}

// Tests start from nothing.
export function resetModeState(): void {
  clearTimeout(readTimer);
  state = undefined;
  saves = 0;
  epoch += 1;
  listeners.forEach((listener) => listener());
}
