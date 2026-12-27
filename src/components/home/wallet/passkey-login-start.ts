import { FEATURE_ENVIRONMENT, FeatureFlags } from '../../../config/feature-flags';

// The automatic start of the passkey sign-in on /wallet (owner decision of 2026-12-26): whoever opens /wallet - a typed
// address, a link, a bookmark, the installed app or a tile - and would see the login card gets the passkey prompt at
// once, without a click on Log in. ConnectPasskey starts it (loginStart there); this file holds the two facts it reads
// besides its own state: the hand-off of the Passkey tile of /login, and how an earlier start of the same opening ended.
//
// The hand-off of the Passkey tile (product owner order of 2026-12-17; switch `walletPasskeyTilePrompt`), when no page
// holds a fresh sign-in target (with a fresh target of LOGIN_RETURN_PATHS the tile signs in on /login itself,
// loginReturn of ConnectPasskey; an expired target hands off as without one): that click is the choice of the passkey
// sign-in, so the prompt opens also where a plain opening of /wallet leaves the login card alone, after a lock or a
// sign-out of this tab and on a page that came with an invitation. It travels in the history state of the navigation,
// never in the URL. ConnectPasskey reads it once when it mounts on /wallet and takes it out of the history entry in the
// effect of its first render, before any prompt can start, so a later return to that entry is a plain opening. Read only
// while the switch is on, on both sides (passkeyTilePromptOn).
export const PASSKEY_LOGIN_START = { passkeyLogin: true } as const;

// Whether a history state is the hand-off of the Passkey tile: its flag `passkeyLogin` is exactly true. Other keys of
// the state are ignored.
export function asksPasskeyLogin(state: unknown): boolean {
  return state != null && typeof state === 'object' && (state as { passkeyLogin?: unknown }).passkeyLogin === true;
}

// How the automatic start of one opening of /wallet ended: its prompt opened (`prompted`: the screen rests on the
// choice), or the request was over without one (`quiet`: the screen rests on the login card).
export type LoginStartEnd = 'prompted' | 'quiet';

// One opening of /wallet is one history entry. The screen can mount again on the same entry - Cancel starts the wallet
// over, a DFX sign-in or logout shows the app's spinner in between, Back or Forward returns to it - and none of these
// opens a second prompt: the screen starts where the first start left it. Kept in memory only, so a reload is a new
// opening.
const startEnds = new Map<string, LoginStartEnd>();

export function loginStartEnd(entry: string | undefined): LoginStartEnd | undefined {
  return entry === undefined ? undefined : startEnds.get(entry);
}

export function rememberLoginStart(entry: string | undefined, end: LoginStartEnd): void {
  if (entry !== undefined) startEnds.set(entry, end);
}

// A wallet opened in this tab: no earlier opening rests on the choice any more. Once that wallet is locked or signed
// out, a return to one of them shows the login card, with no prompt by itself.
export function quietLoginStarts(): void {
  startEnds.forEach((_end, entry) => startEnds.set(entry, 'quiet'));
}

declare global {
  interface Window {
    __dfxWalletPasskeyTilePromptOff?: boolean;
  }
}

// Whether the switch `walletPasskeyTilePrompt` is on. Off, the tile opens /wallet without the hand-off, as every other
// link does: a plain opening. `window.__dfxWalletPasskeyTilePromptOff` switches it off at runtime, never on: it is read
// only in a development build and in a build of the test switch set (test.json), which no deploy builds, so a
// full-stack case can run the app as a build with the switch off has it.
export function passkeyTilePromptOn(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  environment: string = FEATURE_ENVIRONMENT,
): boolean {
  if (!FeatureFlags.walletPasskeyTilePrompt) return false;
  const overridable = nodeEnv !== 'production' || environment === 'test';
  return !(overridable && window.__dfxWalletPasskeyTilePromptOff === true);
}
