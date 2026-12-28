import { normalizeRoute } from './deleted-address';
import { personalIbanOnlyParams } from './personal-iban';
import { storageGet } from './safe-storage';
import { isKnownReturnTarget } from './return-target';

interface LoginRedirectSource {
  isWidget: boolean;
  widgetPersonalIban?: string;
}

// The passkey sign-in to the DFX account, a page of its own beside /login/mail and /login/wallet (home.screen.tsx).
export const LOGIN_PASSKEY_PATH = '/login/passkey';

const LOGIN_PAGES: readonly string[] = [
  '/login',
  '/login/mail',
  '/login/wallet',
  LOGIN_PASSKEY_PATH,
  '/login/key-pair',
];

// Where a login of the login pages goes when no screen asked to be returned to.
export const LOGIN_DEFAULT_TARGET = '/buy';

// Where a login goes when no screen asked to be returned to. Only the login pages have a default.
export function loginTarget(redirectPath: string | undefined, pathname: string): string | undefined {
  if (redirectPath) return redirectPath;
  return LOGIN_PAGES.includes(normalizeRoute(pathname)) ? LOGIN_DEFAULT_TARGET : undefined;
}

// The page a login that leaves the page returns to. A login target wins. Without one the API returns to
// `/account` on its own, but then nothing carries the partner `redirect-uri`, which the return's boot clears;
// so a callback that has to carry `redirect-uri` goes to that same `/account` page.
export function loginCallbackPath(target: string | undefined, params: URLSearchParams): string | undefined {
  if (target) return target;
  return params.has('redirect-uri') ? '/account' : undefined;
}

// Callback params for a login that leaves the page: `personal-iban` and, standalone only, the stored partner
// `redirect-uri`, because the return is a new page load whose boot clears the stored target. A value that fails
// `isKnownReturnTarget` is not forwarded. Embedded as a Web Component the selector is the widget attribute and the
// page query belongs to the embedding page, so the query is ignored.
export function loginRedirectParams(
  { isWidget, widgetPersonalIban }: LoginRedirectSource,
  search: string,
): URLSearchParams {
  if (!isWidget) {
    const params = personalIbanOnlyParams(search);
    const redirectUri = storageGet('sessionStorage', 'dfx.srv.redirectUri');
    if (redirectUri && isKnownReturnTarget(redirectUri)) params.set('redirect-uri', redirectUri);
    return params;
  }

  const params = new URLSearchParams();
  if (widgetPersonalIban != null) params.set('personal-iban', widgetPersonalIban);
  return params;
}
