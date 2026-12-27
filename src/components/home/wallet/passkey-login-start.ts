import { FEATURE_ENVIRONMENT, FeatureFlags } from '../../../config/feature-flags';

// The one-time hand-off of the Passkey tile of /login to the wallet (product owner order of 2026-12-17; switch
// `walletPasskeyTilePrompt`), when no page holds a fresh sign-in target (with a fresh target of LOGIN_RETURN_PATHS the
// tile signs in on /login itself, loginReturn of ConnectPasskey; an expired target hands off as without one): that
// click is the choice of the passkey sign-in, so /wallet opens the passkey prompt itself instead of waiting for Log in
// on its login card. It travels in the history state of the navigation, never in the URL, so no link of another site,
// no bookmark and no typed /wallet can open a passkey prompt. ConnectPasskey reads it once when it mounts on /wallet
// and takes it out of the history entry in the effect of its first render, before any prompt can start. A reload, Back
// or Forward after that finds no request. One that comes earlier, while the wallet screen is still loading (its code,
// the session), keeps the request in the history entry, and so does a Back before that and a later Forward: the prompt
// then opens once on the next load of the screen, since none had opened before. That is intended (the request has not
// been used); a prompt refused for want of the click's user activation (the check of @dfx.swiss/wallet,
// 'user-activation-missing', or the browser's NotAllowedError, which is also an ordinary dismissal) ends on the login
// card with its own Log in (ConnectPasskey), never in a loop. Read only while the switch is on, on both sides
// (passkeyTilePromptOn).
export const PASSKEY_LOGIN_START = { passkeyLogin: true } as const;

// Whether a history state is the hand-off of the Passkey tile: its flag `passkeyLogin` is exactly true. Other keys of
// the state are ignored.
export function asksPasskeyLogin(state: unknown): boolean {
  return state != null && typeof state === 'object' && (state as { passkeyLogin?: unknown }).passkeyLogin === true;
}

declare global {
  interface Window {
    __dfxWalletPasskeyTilePromptOff?: boolean;
  }
}

// Whether the switch `walletPasskeyTilePrompt` is on. Off, the tile opens /wallet without the hand-off, as before: the
// login card with its Log in. `window.__dfxWalletPasskeyTilePromptOff` switches it off at runtime, never on: it is read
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
