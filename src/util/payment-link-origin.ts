import { Api } from 'src/config/api';

export const InvalidPaymentLink = 'Invalid payment link';

function apiOrigin(): string | undefined {
  try {
    const origin = new URL(Api.url).origin;
    // a URL without a host (data:, mailto:) has the origin "null", which every such URL shares
    return origin === 'null' ? undefined : origin;
  } catch {
    return undefined;
  }
}

// Whoever sends a ?lightning= link chooses the address it decodes to, and the page shows what that
// address answers as a DFX payment. It therefore loads a pay request, and calls its callback, only on
// the API origin this build talks to or on an HTTPS host of dfx.swiss.
export function isDfxPaymentUrl(value: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }

  if (parsed.username || parsed.password) return false;
  if (parsed.origin === apiOrigin()) return true;

  const host = parsed.hostname;
  return parsed.protocol === 'https:' && (host === 'dfx.swiss' || host.endsWith('.dfx.swiss'));
}
