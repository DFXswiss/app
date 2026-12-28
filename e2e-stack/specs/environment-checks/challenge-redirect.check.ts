/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: the page asks the stand-in for a
 * company challenge twice. Answered directly, the test wallet signs it. Answered through a redirect, which the guard
 * follows itself and hands to the browser under the first address, the wallet gives no signature: the guard names the
 * final address in its header, and the signer refuses a challenge from any address but the one asked.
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

test('a challenge answered through a redirect gets no signature', async ({ page }) => {
  const api = runEnvironment().apiUrl;
  const signer = evmSigner(randomPrivateKey());
  const asked = `${api.replace(/\/$/u, '')}${CHALLENGE_PATH}?address=${signer.address}`;
  await page.goto(`${api.replace(/\/$/u, '')}/v1/read`);

  // the positive control: answered directly, the challenge is signed
  const direct = await askChallenge(page, `address=${signer.address}`);
  expect(direct.answer.headers()[GUARD_FINAL_URL_HEADER]).toBeUndefined();
  const issued = issuedChallengeOf(api, direct.answer, direct.challenge);
  const signature = signIssuedChallenge(signer, issued, { message: direct.challenge, address: signer.address });
  expect(signature).toBe(signer.signMessage(direct.challenge));

  // answered through a redirect: the browser sees a 200 under the first address, the guard names the final one ...
  const redirected = await askChallenge(page, `address=${signer.address}&via=redirect`);
  expect(redirected.answer.status()).toBe(200);
  expect(redirected.answer.url()).toBe(`${asked}&via=redirect`);
  expect(redirected.answer.headers()[GUARD_FINAL_URL_HEADER]).toBe(asked);
  expect(redirected.challenge).toBe(direct.challenge);
  // ... and the same challenge text, for the same account, gets no signature
  const viaRedirect = issuedChallengeOf(api, redirected.answer, redirected.challenge);
  expect(() =>
    signIssuedChallenge(signer, viaRedirect, { message: redirected.challenge, address: signer.address }),
  ).toThrow(`No signature: the challenge was answered through a redirect to ${asked}`);
});
