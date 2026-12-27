/**
 * Unit test of the path check of the full-stack harness (fixtures/url-path.ts), with which expectOpenOn of
 * fixtures/reload-pages.ts waits for the page of a load or reload. It needs no stack, no browser and no page, so it runs
 * in the project `coverage-gate` with the light checks (playwright.config.ts) as well as in a full run.
 *
 * Covered: every wallet page path of reload-pages.ts and a transaction page path match their own URL, with and without a
 * query; a wrong path (a parent, a child, a prefix, a suffix, another page, a path inside another path) and a URL with a
 * fragment do not match; and a path with metacharacters of a regular expression matches only itself, which the earlier
 * check (a regular expression built from the path with only `/` escaped, CodeQL alert 25) did not hold.
 */

import { test, expect } from '@playwright/test';
import { isOnPath } from './fixtures/url-path';

const ORIGIN = 'http://frontend.e2e.test';

/** The paths of PAGES in fixtures/reload-pages.ts, and a transaction page as transactionPage returns it. */
const WALLET_PATHS = [
  '/wallet',
  '/wallet/receive',
  '/wallet/receive/address',
  '/wallet/send',
  '/wallet/send/address',
  '/wallet/buy',
  '/wallet/sell',
  '/wallet/tx/4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b',
];

const on = (href: string, path: string): boolean => isOnPath(new URL(href, ORIGIN), path);

test.describe('path check of expectOpenOn', () => {
  test('a wallet page matches its own URL, with or without a query', () => {
    for (const path of WALLET_PATHS) {
      expect(on(path, path), path).toBe(true);
      expect(on(`${path}?`, path), `${path}?`).toBe(true);
      expect(on(`${path}?lang=de`, path), `${path}?lang=de`).toBe(true);
      expect(on(`${path}?redirect=%2Fwallet%2Fsend&x=1`, path), `${path} with a query naming another path`).toBe(true);
    }
  });

  test('a wrong path does not match', () => {
    const wrong: [href: string, path: string][] = [
      ['/wallet/receive', '/wallet'],
      ['/wallet', '/wallet/receive'],
      ['/wallet/', '/wallet'],
      ['/wallets', '/wallet'],
      ['/wallet/sendx', '/wallet/send'],
      ['/wallet/send/address', '/wallet/send'],
      ['/x/wallet/send', '/wallet/send'],
      ['/login', '/wallet'],
      ['/login?redirect=/wallet', '/wallet'],
      ['/wallet/buy', '/wallet/sell'],
    ];
    for (const [href, path] of wrong) expect(on(href, path), `${href} on ${path}`).toBe(false);
  });

  test('a URL with a fragment does not match', () => {
    expect(on('/wallet#top', '/wallet')).toBe(false);
    expect(on('/wallet/send?lang=de#address', '/wallet/send')).toBe(false);
  });

  test('metacharacters of a regular expression in the path match only themselves', () => {
    const cases: [path: string, other: string][] = [
      ['/wallet/tx/a.b', '/wallet/tx/aXb'],
      ['/wallet/tx/a+b', '/wallet/tx/aab'],
      ['/wallet/tx/a*b', '/wallet/tx/b'],
      ['/wallet/tx/(ab)', '/wallet/tx/ab'],
      ['/wallet/tx/[ab]', '/wallet/tx/a'],
      ['/wallet/tx/a|b', '/wallet/tx/b'],
      ['/wallet/tx/a$', '/wallet/tx/a'],
      ['/wallet/tx/^a', '/wallet/tx/a'],
      ['/wallet/tx/a{2}', '/wallet/tx/aa'],
      ['/wallet/tx/a?', '/wallet/tx/'],
    ];
    for (const [path, other] of cases) {
      const own = new URL(path, ORIGIN).pathname;
      expect(isOnPath(new URL(path, ORIGIN), own), `${path} on itself`).toBe(true);
      expect(isOnPath(new URL(`${path}?q=1`, ORIGIN), own), `${path}?q=1 on itself`).toBe(true);
      expect(isOnPath(new URL(other, ORIGIN), own), `${other} on ${path}`).toBe(false);
    }
  });

  test('the earlier regular expression matched a wrong path that the check refuses', () => {
    // The pattern expectOpenOn built before for the path /wallet/tx/a.b: only `/` escaped, so `.` matched any character.
    const earlier = /\/wallet\/tx\/a.b(\?|$)/;
    expect(earlier.test(`${ORIGIN}/wallet/tx/aXb`)).toBe(true);
    expect(on('/wallet/tx/aXb', '/wallet/tx/a.b')).toBe(false);
  });
});
