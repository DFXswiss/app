import { useSyncExternalStore } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { FEATURE_DISABLED, portfolioErrorCode } from './passkey-portfolio';

// Expert mode of the passkey wallet (switch walletExpertMode, owner order of 2026-12-20): an account in Expert mode
// chooses Mainnet or Testnet in the settings, and the wallet then shows the networks of that mode and nothing of the
// other one. Both values belong to the wallet account and live on wallet-api (GET and POST /v1/wallet/settings, fields
// expertMode and networkMode, DFXswiss/wallet-api#232), never on the device: a reload or another device reads them
// again. Without Expert mode the wallet is on Mainnet. The switch off: always Mainnet, nothing is read for it.

export type NetworkMode = 'mainnet' | 'testnet';

export const NETWORK_MODES: readonly NetworkMode[] = ['mainnet', 'testnet'];

// The networks the wallet offers, each a choice of its own on Receive and Send.
export type WalletNetwork = 'bitcoin' | 'spark' | 'lightning' | 'mutinynet' | 'waystone';

// The networks of each mode, in the order the choice shows them. The same on DEV, STG and PRD: what a host cannot offer
// shows as unavailable, never as another network. No Regtest: it is a chain of local development and isolated tests.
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

export function networksOf(mode: NetworkMode): readonly WalletNetwork[] {
  return MODE_NETWORKS[mode];
}

// A network named by a link (`?network=`) or a page's state, only when it belongs to the shown mode: a network of the
// other mode is never opened, and the choice then starts without a preselection.
export function networkInMode(value: unknown, mode: NetworkMode): WalletNetwork | undefined {
  return MODE_NETWORKS[mode].find((network) => network === value);
}

export interface ModeSettings {
  expertMode: boolean;
  networkMode: NetworkMode;
}

export const DEFAULT_MODE: ModeSettings = { expertMode: false, networkMode: 'mainnet' };

// The account's mode from a settings answer. Without Expert mode the mode is always Mainnet (wallet-api sets it so as
// well); an answer without the fields (an older wallet-api) or with another value counts as the default.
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
// wallet then shows Mainnet, as without Expert mode, and the settings offer Try again).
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
// Raised by every change of the mode a session shows (another session, a read, a save): a reply that started under an
// older value finds it changed and is dropped (modeEpoch).
let epoch = 0;
// Counts the saves; only the answer of the newest one counts.
let saves = 0;
const listeners = new Set<() => void>();

function publish(next: ModeState | undefined): void {
  const before = state && shownModeOf(state);
  state = next;
  if (before !== (next && shownModeOf(next))) epoch += 1;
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

// The value that changes with every change of the shown mode; a reply compares it with the value of its start.
export function modeEpoch(): number {
  return epoch;
}

// The mode the wallet of `token` shows: undefined while it is read (the wallet shows its loading state and neither
// mode's data), Mainnet without Expert mode, without the switch and when the mode cannot be read or stored.
export function shownMode(current: ModeState | undefined, token: string | undefined): NetworkMode | undefined {
  if (!FeatureFlags.walletExpertMode) return 'mainnet';
  if (token === undefined || current?.token !== token) return undefined;
  return modeOfState(current);
}

// A new session starts to read its mode: what another session showed is gone at once.
export function modeLoading(token: string): void {
  publish({ token, status: 'loading' });
}

// The settings answer of the session's read.
export function modeLoaded(token: string, answer: unknown): void {
  if (state?.token !== token) return;
  publish({ token, status: 'ready', settings: modeSettingsOf(answer) });
}

// Where wallet-api cannot store the mode: its feature walletSettings is off (403 WalletFeatureDisabled), or it has no
// settings route at all (404, an older wallet-api).
function cannotStore(error: unknown): boolean {
  return (
    portfolioErrorCode(error) === FEATURE_DISABLED || (error as { statusCode?: unknown } | null)?.statusCode === 404
  );
}

// The read was refused: where wallet-api cannot store the mode it is `unavailable`, every other failure `failed`.
export function modeReadFailed(token: string, error: unknown): void {
  if (state?.token !== token) return;
  publish({ token, status: cannotStore(error) ? 'unavailable' : 'failed' });
}

// The session ended (lock, sign-out): nothing of its mode stays.
export function modeEnded(token: string | undefined): void {
  if (state === undefined || (token !== undefined && state.token !== token)) return;
  publish(undefined);
}

// Saves one field and shows the account's mode once wallet-api stored it; until then the choice is not shown as made and
// the controls wait. A refusal keeps the mode as it was and says so; 403 WalletFeatureDisabled (or an answer without the
// fields) turns Expert mode into `unavailable`. An answer for another session, or of an older save, changes nothing.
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
    if (cannotStore(error)) return publish({ token, status: 'unavailable' });
    return publish({ token, status: 'ready', settings: current.settings, error: MODE_SAVE_FAILED });
  }
  if (state?.token !== token || id !== saves) return;
  const saved = savedModeSettings(answer);
  publish(saved ? { token, status: 'ready', settings: saved } : { token, status: 'unavailable' });
}

// Tests start from nothing.
export function resetModeState(): void {
  state = undefined;
  saves = 0;
  epoch += 1;
  listeners.forEach((listener) => listener());
}
