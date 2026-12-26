import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { onRequest } from '../../functions/[[path]].js';
import routes from '../../public/_routes.json';

// public/.well-known/security.txt is deployed as a static file and read by nothing in the app bundle. It is a
// byte-identical copy of the file dfx.swiss serves (DFXswiss/landing-page, .well-known/security.txt), which is the
// source; the API serves the same bytes (DFXswiss/backend). These cases pin the fields and the SHA-256 of this copy:
// a change here fails until the pin is updated, and the same pin in the API's spec keeps the copies equal. A change
// of the source must be copied here by hand.

const SECURITY_TXT = fs.readFileSync(path.join(__dirname, '../../public/.well-known/security.txt'), 'utf8');
const SECURITY_TXT_SHA256 = '95edd6be9f7e62666d47358b9f877363229e8150bc7c3a47326612b38168e0ae';
const SECURITY_TXT_URL = 'https://app.dfx.swiss/.well-known/security.txt';

// Every line of an RFC 9116 file is a field, a comment or empty.
function fields(text: string): Map<string, string[]> {
  const result = new Map<string, string[]>();

  for (const line of text.split('\n')) {
    if (line === '' || line.startsWith('#')) continue;

    const match = /^([A-Za-z-]+): (.+)$/.exec(line);
    if (!match) throw new Error(`Neither field, comment nor empty: ${line}`);

    const name = match[1].toLowerCase();
    result.set(name, [...(result.get(name) ?? []), match[2]]);
  }

  return result;
}

function contextFor(response: Response): any {
  return { request: new Request(SECURITY_TXT_URL), env: { ASSETS: { fetch: async () => response } } };
}

describe('public/.well-known/security.txt', () => {
  it('is a valid RFC 9116 file with the contacts, policies, expiry and canonical URLs of dfx.swiss', () => {
    const securityTxt = fields(SECURITY_TXT);

    expect(SECURITY_TXT.endsWith('\n')).toBe(true);
    expect(securityTxt.get('contact')).toEqual([
      'https://bugbounty.compass-security.com/service-details.html?id=14',
      'https://app.dfx.swiss/support',
    ]);
    expect(securityTxt.get('policy')).toEqual(['https://github.com/DFXswiss/.github/blob/main/SECURITY.md']);
    expect(securityTxt.get('expires')).toEqual(['2027-11-30T00:00:00.000Z']);
    expect(securityTxt.get('preferred-languages')).toEqual(['en, de']);
    expect(securityTxt.get('canonical')).toEqual([
      'https://dfx.swiss/.well-known/security.txt',
      'https://api.dfx.swiss/.well-known/security.txt',
      'https://app.dfx.swiss/.well-known/security.txt',
    ]);
    expect([...securityTxt.keys()].sort()).toEqual(['canonical', 'contact', 'expires', 'policy', 'preferred-languages']);
  });

  it('is byte-identical to the file of dfx.swiss and the API', () => {
    expect(crypto.createHash('sha256').update(SECURITY_TXT, 'utf8').digest('hex')).toBe(SECURITY_TXT_SHA256);
  });

  it('rejects a line that is neither field, comment nor empty', () => {
    expect(() => fields('Contact: https://dfx.swiss\nfree text\n')).toThrow('Neither field, comment nor empty: free text');
  });

  // Without this entry a missing file would be answered with the app shell (index.html, 200).
  it('is content-checked by the missing asset function', () => {
    expect(routes.include).toContain('/.well-known/security.txt');
  });

  it('passes the file through as plain text', async () => {
    const result = await onRequest(
      contextFor(new Response(SECURITY_TXT, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } })),
    );

    expect(result.status).toBe(200);
    expect(result.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    await expect(result.text()).resolves.toBe(SECURITY_TXT);
  });

  it('answers 404 instead of the app shell when the file is missing', async () => {
    const result = await onRequest(
      contextFor(new Response('<!doctype html><html></html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })),
    );

    expect(result.status).toBe(404);
  });
});
