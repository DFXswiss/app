/**
 * The key pair login of a new customer, end to end against the environment's own services: a fresh Ed25519 key pair
 * signs the challenge the page shows, the login opens a new DFX account, and the page goes on as after every login.
 *
 * What it stores on every run is that customer and its public key (owner decision of 2026-12-27 for dev;
 * docs/test-environments.md, "The key pair login on dev"). The private key is made in the test, never entered anywhere
 * and gone with it. The signature reaches the page without a step that names it (`enterUnlogged`), because the log of
 * the run shows the text of every `fill`.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json. Without the switch agentWalletLogin, or while the DFX API does not offer the login,
 * the environment has no such login: the test is skipped before it creates anything, so it never passes unchecked.
 *
 * Its line is `ci` false: in the test stack auth.spec.ts does the same login and also checks the stored rows, the second
 * login and the refusals. Owns no route: it runs in no project of the test stack.
 *
 * What the test plants: nothing. No database, no test data; the customer is created through the page.
 */

import { expect, featureSwitch, test } from '../fixtures/environment';
import { normPath } from '../fixtures/routes';
import type { Locator, Response } from '@playwright/test';
import { generateKeyPairSync, sign } from 'crypto';

/** Types a text into a field as a person does, without a step whose title holds the text. */
async function enterUnlogged(field: Locator, text: string): Promise<void> {
  await field.focus();
  await field.evaluate((node, value) => node.ownerDocument.execCommand('insertText', false, value), text);
}

test.describe('Key pair login: a new customer', () => {
  test(
    'a fresh key pair signs the challenge and opens a new account',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Login' },
        { type: 'topic-label', description: 'Key pair login opens a new account' },
      ],
    },
    async ({ page }) => {
      test.skip(!featureSwitch('agentWalletLogin'), 'agentWalletLogin is off in this environment: no key pair login');

      const readsConfig = (response: Response): boolean =>
        response.request().method() === 'GET' && new URL(response.url()).pathname === '/v1/auth/invite/config';
      // The app reads the same address once at start, so the page is opened after that answer, from the tile. An answer
      // with an error is red, never taken for a login the API does not offer.
      const start = page.waitForResponse(readsConfig);
      await page.goto('/login?lang=en&feature=Agent');
      await start;
      const answer = page.waitForResponse(readsConfig);
      await page.locator('[data-dfx-tile="login-with-agent"]').click();
      const response = await answer;
      await expect.poll(() => normPath(new URL(page.url()).pathname)).toBe('/login/key-pair');
      expect(response.status(), 'GET /v1/auth/invite/config of the DFX API').toBe(200);
      const { keyPairLogin } = (await response.json()) as { keyPairLogin?: unknown };
      test.skip(keyPairLogin !== true, 'the DFX API of this environment does not offer the key pair login');

      const { publicKey, privateKey } = generateKeyPairSync('ed25519');
      await page.getByRole('textbox', { name: 'Public key' }).fill(publicKey.export({ format: 'jwk' }).x ?? '');
      const challenge = page.getByRole('textbox', { name: 'Challenge' });
      await expect(challenge).toHaveValue(/\nchallenge: /);

      const signature = sign(null, Buffer.from(await challenge.inputValue(), 'utf8'), privateKey);
      await enterUnlogged(page.getByRole('textbox', { name: 'Signature' }), signature.toString('base64url'));

      const login = page.waitForResponse(
        (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/v1/auth/keyPair',
      );
      await page.getByRole('button', { name: 'Login', exact: true }).click();
      expect((await login).status(), 'POST /v1/auth/keyPair of the DFX API').toBe(201);

      // An account without an address goes on to the wallet choice, as after the mail login.
      await expect(page).toHaveURL(/\/connect(\?|$)/, { timeout: 30_000 });
    },
  );
});
