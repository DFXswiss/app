import { normalizeRoute } from './deleted-address';
import { storageGetJson, storageRemove, storageSetJson } from './safe-storage';

// The pages a sign-in returns to also across a full page load (a reload of /login, the passkey wallet, the return of
// an external wallet): a page that needs a signed-in DFX account and sends a signed-out visitor to /login. Only these
// constant paths are ever returned, never a value read from storage or the address bar, so the stored target cannot
// point to another site, carry a query or a fragment, or name any other page of the app.
export const LOGIN_RETURN_PATHS: readonly string[] = ['/partner/onboarding-fee'];

// The sections a sign-in returns to on the page that sent the visitor to it: the page and the value of its anchor
// parameter `a` (src/hooks/anchor.hook.ts). The mails of the DFX API that ask for a verification call link to
// /settings?a=call. Only these constant targets are ever returned, never a value read from the address bar, so no other
// value of `a` and no other parameter (code=, user=, session=, ...) reaches the stored path or the callback of a sign-in
// mail.
export const LOGIN_RETURN_ANCHORS: readonly string[] = ['/settings?a=call'];

// The page a sign-in returns to from `pathname` with `search`: the allowlisted section when the address names exactly
// its page and anchor (case and a trailing slash of the page aside), else the bare pathname as before. An address with
// more than one `a` names no section: the stored target would keep the first value, while the query merge of the
// navigation keeps the last one, so the return would open another anchor.
export function anchoredReturnPath(pathname: string, search: string): string {
  const anchors = new URLSearchParams(search).getAll('a');
  const anchor = anchors.length === 1 ? anchors[0] : null;
  const wanted = `${normalizeRoute(pathname)}?a=${anchor}`;
  return LOGIN_RETURN_ANCHORS.find((allowed) => anchor != null && allowed === wanted) ?? pathname;
}

// Whether a sign-in target is one of LOGIN_RETURN_ANCHORS (exactly as anchoredReturnPath stores it).
export function isLoginReturnAnchor(path: unknown): boolean {
  return typeof path === 'string' && LOGIN_RETURN_ANCHORS.includes(path);
}

// sessionStorage: the target belongs to this tab only. A mail link opened in another tab carries the target in its own
// callback path (loginCallbackPath), and a launch with login credentials clears the store anyway. It keeps a page of
// LOGIN_RETURN_PATHS or a section of LOGIN_RETURN_ANCHORS, each only as the list's own constant, for 30 minutes; the
// section is used once (a sign-in that opens it sets the target to none, which removes it here as well).
export const LOGIN_RETURN_KEY = 'dfx.login.return';

// A target older than this is stale: the visitor left the sign-in long ago, and a later sign-in starts as a plain one.
export const LOGIN_RETURN_TTL_MS = 30 * 60 * 1000;

interface StoredLoginReturn {
  path?: unknown;
  at?: unknown;
}

// The allowlisted page a path names (case and a trailing slash aside), or undefined. A query, a fragment, another
// origin (`//host`, `https://…`) or a backslash never matches.
export function loginReturnPath(path: unknown): string | undefined {
  if (typeof path !== 'string') return undefined;
  const route = normalizeRoute(path);
  return LOGIN_RETURN_PATHS.find((allowed) => allowed === route);
}

// A target the store may keep across a page load: an allowlisted page (loginReturnPath), or exactly one of
// LOGIN_RETURN_ANCHORS, returned as the list's constant. Another value of the anchor, another parameter (code=, user=,
// session=, ...), another spelling of the page, a fragment or another origin never matches.
function storableLoginReturn(path: unknown): string | undefined {
  return loginReturnPath(path) ?? LOGIN_RETURN_ANCHORS.find((allowed) => allowed === path);
}

export function forgetLoginReturn(): void {
  storageRemove('sessionStorage', LOGIN_RETURN_KEY);
}

// Keeps the target of the next sign-in when it is an allowlisted page or section; any other target (another page's own
// redirect, none at all) replaces it, so an older target never outlives a newer one.
export function rememberLoginReturn(path: string | undefined, now = Date.now()): string | undefined {
  const target = storableLoginReturn(path);
  if (!target) {
    forgetLoginReturn();
    return undefined;
  }
  storageSetJson<StoredLoginReturn>('sessionStorage', LOGIN_RETURN_KEY, { path: target, at: now });
  return target;
}

// A redirect path as a sign-in may still use it: a page of LOGIN_RETURN_PATHS only while this tab keeps it fresh (the
// in-memory path of a page load outlives the 30 minutes of the stored target), every other path unchanged.
export function freshRedirectPath(path: string | undefined, now = Date.now()): string | undefined {
  const target = loginReturnPath(path);
  if (target === undefined) return path;
  return target === pendingLoginReturn(now) ? target : undefined;
}

// The page of LOGIN_RETURN_PATHS a sign-in of this tab returns to, while it is fresh; a stale or invalid entry is
// removed. A fresh section of LOGIN_RETURN_ANCHORS is no such page: it is not handed out here and stays stored.
export function pendingLoginReturn(now = Date.now()): string | undefined {
  return loginReturnPath(pendingLoginReturnTarget(now));
}

// The target a page load of this tab restores (a page of LOGIN_RETURN_PATHS or a section of LOGIN_RETURN_ANCHORS), while
// it is fresh; a stale or invalid entry is removed.
export function pendingLoginReturnTarget(now = Date.now()): string | undefined {
  const stored = storageGetJson<StoredLoginReturn | null>('sessionStorage', LOGIN_RETURN_KEY);
  if (stored === undefined) return undefined;
  const entry: StoredLoginReturn = stored != null && typeof stored === 'object' ? stored : {};
  const target = storableLoginReturn(entry.path);
  const at = entry.at;
  if (!target || typeof at !== 'number' || !Number.isFinite(at) || at > now || now - at > LOGIN_RETURN_TTL_MS) {
    forgetLoginReturn();
    return undefined;
  }
  return target;
}
