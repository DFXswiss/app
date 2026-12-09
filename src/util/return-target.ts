import { isSafeRedirectUri } from './utils';

const knownReturnSchemes = ['dfxtaro:', 'bitcoindfx:'];
const knownReturnCallbacks = [
  { protocol: 'deuro-wallet:', host: 'dfx', pathname: '/callback' },
  { protocol: 'frankencoin-wallet:', host: 'dfx', pathname: '/callback' },
];
const knownReturnPages = [
  { host: 'deep.edge.app', pathPrefix: '/redirect/payment/dfx/' },
  { host: 'app.coinsnap.io', pathPrefix: '/' },
];

// The return targets a `redirect-uri` link parameter may name. Every path prefix ends with a slash,
// so the prefix match stops at a segment boundary.
export function isKnownReturnTarget(uri: string): boolean {
  let parsedUri: URL;
  try {
    parsedUri = new URL(uri);
  } catch {
    return false;
  }

  const { protocol, username, password, host, pathname } = parsedUri;

  if (protocol === 'http:') return isSafeRedirectUri(uri);

  if (protocol === 'https:') {
    return (
      !username &&
      !password &&
      knownReturnPages.some((page) => host === page.host && pathname.startsWith(page.pathPrefix))
    );
  }

  if (knownReturnSchemes.includes(protocol)) return true;

  return knownReturnCallbacks.some(
    (callback) =>
      protocol === callback.protocol &&
      !username &&
      !password &&
      host.toLowerCase() === callback.host &&
      pathname === callback.pathname,
  );
}
