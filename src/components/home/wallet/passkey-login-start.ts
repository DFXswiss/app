// The one-time hand-off of the Passkey tile of /login to the wallet (product owner order of 2026-12-17): that click is
// the choice of the passkey sign-in, so /wallet opens the passkey prompt at once instead of its login card and Log in.
// It travels in the history state of the navigation, never in the URL, so no link of another site, no bookmark and no
// typed /wallet can open a passkey prompt; ConnectPasskey reads it once and takes it out of the history entry at once,
// so a reload, Back or Forward never opens the prompt again.
export const PASSKEY_LOGIN_START = { passkeyLogin: true } as const;

// Whether a history state is the hand-off of the Passkey tile: only the exact flag counts, nothing else in the state.
export function asksPasskeyLogin(state: unknown): boolean {
  return state != null && typeof state === 'object' && (state as { passkeyLogin?: unknown }).passkeyLogin === true;
}
