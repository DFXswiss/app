/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: the page asks the stand-in for a
 * company challenge four times. Answered directly, the test wallet signs it, also when the server itself sent the
 * guard's header (the guard removes it). Answered through a redirect, or through a round trip A -> B -> A that ends at
 * the address asked, both of which the guard follows itself and hands to the browser under the first address with no
 * redirect the browser could see, the wallet gives no signature: the guard sets its header after any redirect, and the
 * signer refuses every redirected challenge.
 */

import type { Page, Response } from '@playwright/test';
import { expect, runEnvironment, test } from '../fixtures/environment';
import {
  CHALLENGE_PATH,
  evmSigner,
  issuedChallengeOf,
  randomPrivateKey,
  signIssuedChallenge,
} from '../fixtures/evm-signer';
import { GUARD_FINAL_URL_HEADER } from '../fixtures/guard-final-url';

/** The answer the page received for `query` at the challenge path, with its challenge. */
async function askChallenge(page: Page, query: string): Promise<{ answer: Response; challenge: string }> {
  const answered = page.waitForResponse((response) => new URL(response.url()).pathname === CHALLENGE_PATH);
  await page.evaluate((url) => fetch(url).then((answer) => answer.text()), `${CHALLENGE_PATH}?${query}`);
  const answer = await answered;
  const { challenge } = (await answer.json()) as { challenge: string };
  return { answer, challenge };
}

test('a challenge answered through any redirect gets no signature', async ({ page }) => {
  const api = runEnvironment().apiUrl;
  const signer = evmSigner(randomPrivateKey());
  const asked = `${api.replace(/\/$/u, '')}${CHALLENGE_PATH}?address=${signer.address}`;
  const sign = (answered: { answer: Response; challenge: string }) =>
    signIssuedChallenge(signer, issuedChallengeOf(api, answered.answer, answered.challenge), {
      message: answered.challenge,
      address: signer.address,
    });
  await page.goto(`${api.replace(/\/$/u, '')}/v1/read`);

  // the positive control: answered directly, the challenge is signed
  const direct = await askChallenge(page, `address=${signer.address}`);
  expect(direct.answer.headers()[GUARD_FINAL_URL_HEADER]).toBeUndefined();
  expect(sign(direct)).toBe(signer.signMessage(direct.challenge));

  // answered directly with the guard's header planted by the server: the guard removes it, the challenge is signed
  const planted = await askChallenge(page, `address=${signer.address}&via=planted`);
  expect(planted.answer.headers()[GUARD_FINAL_URL_HEADER]).toBeUndefined();
  expect(sign(planted)).toBe(signer.signMessage(direct.challenge));

  // answered through a redirect: the browser sees a 200 under the first address, the guard names the final one ...
  const redirected = await askChallenge(page, `address=${signer.address}&via=redirect`);
  expect(redirected.answer.status()).toBe(200);
  expect(redirected.answer.url()).toBe(`${asked}&via=redirect`);
  expect(redirected.answer.request().redirectedFrom()).toBeNull();
  expect(redirected.answer.headers()[GUARD_FINAL_URL_HEADER]).toBe(asked);
  expect(redirected.challenge).toBe(direct.challenge);
  // ... and the same challenge text, for the same account, gets no signature
  expect(() => sign(redirected)).toThrow(
    `No signature: the challenge was answered through a redirect (final address ${asked})`,
  );

  // answered through A -> B -> A: the final address is exactly the one asked, and still no signature
  const roundTripUrl = `${asked}&via=round-trip`;
  const roundTrip = await askChallenge(page, `address=${signer.address}&via=round-trip`);
  expect(roundTrip.answer.status()).toBe(200);
  expect(roundTrip.answer.url()).toBe(roundTripUrl);
  expect(roundTrip.answer.request().redirectedFrom()).toBeNull();
  expect(roundTrip.answer.headers()[GUARD_FINAL_URL_HEADER]).toBe(roundTripUrl);
  expect(roundTrip.challenge).toBe(direct.challenge);
  expect(() => sign(roundTrip)).toThrow(
    `No signature: the challenge was answered through a redirect (final address ${roundTripUrl})`,
  );
});
