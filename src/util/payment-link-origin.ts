import { Api } from 'src/config/api';

export const InvalidPaymentLink = 'Invalid payment link';

const WEB_PROTOCOLS = ['http:', 'https:'];

function apiOrigin(): string | undefined {
  try {
    const api = new URL(Api.url);
    return WEB_PROTOCOLS.includes(api.protocol) ? api.origin : undefined;
  } catch {
    return undefined;
  }
}

// Whoever sends a ?lightning= link chooses the address it decodes to, and the page shows what that
// address answers as a DFX payment. It therefore loads a pay request, and calls its callback, only on
// the origin of the API this build talks to. Other DFX environments (dev, staging) are refused as well:
// a link created there would otherwise show as a DFX payment on this build.
export function isDfxPaymentUrl(value: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }

  // blob: and similar schemes carry the origin of an inner URL, so the scheme is checked first
  if (!WEB_PROTOCOLS.includes(parsed.protocol)) return false;
  if (parsed.username || parsed.password) return false;

  const origin = apiOrigin();
  return origin !== undefined && parsed.origin === origin;
}
