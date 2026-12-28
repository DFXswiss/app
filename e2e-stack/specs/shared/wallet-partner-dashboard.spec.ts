/**
 * The WalletPartner dashboard (/partner-dashboard) against the API of the environment the run tests: a company wallet
 * signs in and sees its dashboard where the API grants it, a wallet that is no company wallet is refused, and the
 * payment summary refuses a caller without a session.
 *
 * Covered:
 * - The company wallet of the run (its private key in E2E_COMPANY_WALLET_KEY): the page asks the browser's wallet for
 *   its account, GET /v1/auth/challenge answers the challenge (AuthService.getCompanyChallenge of DFXswiss/backend finds
 *   the `wallet` row whose `address` is the key's EIP-55 address), the wallet signs it (personal_sign) and
 *   POST /v1/auth/signIn answers a session with `capabilities.canViewPaymentSummary` (companySignIn,
 *   payment-summary-access.ts). The test reads the position from that answer and records it as an annotation `switch`
 *   (the product switch `partnerPaymentSummary` of the API and its process PartnerPaymentSummary decide it). With the
 *   signal true the page shows the dashboard (`wallet-partner-dashboard-root`) and GET /v2/kyc/client/payments/summary
 *   answers 200; with the signal not true the page answers with the screen of an unknown path ("Oh, sorry, something
 *   went wrong") in the layout of an unknown path and sends no summary request. Without the variable the test is
 *   skipped and says what it needs: a run never reports a dashboard it did not check as passed.
 * - A wallet whose address is no company wallet (the address of a fresh random key, which no `wallet` row of any
 *   environment holds): GET /v1/auth/challenge answers 400 and stores nothing, the page shows "This address is not
 *   linked to a WalletPartner account." and sends no summary request.
 * - GET /v2/kyc/client/payments/summary without a session answers 401 (AuthGuard of KycClientSummaryController). The
 *   route exists while the API's product switch `partnerPaymentSummary` is on; where it answers 404 the switch is off,
 *   and the test is skipped with that reason and an annotation `switch` instead of failing.
 * - The test wallet signs nothing but the challenge the API issued: a personal_sign request for another message, or
 *   for another account, gets no signature and is refused in the page (fixtures/evm-signer.ts, signIssuedChallenge);
 *   a second request while one is open is refused at once and never receives the signature made for the first. It
 *   needs no company wallet and sends no request to the API. That a challenge answered through any redirect gets no
 *   signature, also a round trip and one the request guard follows itself, proves environment-run.spec.ts in a guarded
 *   run (environment-checks/challenge-redirect.check.ts); evm-signer.unit.spec.ts proves it for the browser's own
 *   record of a redirect, whatever header the answer carries.
 *
 * Not covered here, and why:
 * - A company wallet without the signal next to one with it: on one API every company wallet gets the same answer
 *   (both company roles pass the route's role guard; only the product switch and the process PARTNER_PAYMENT_SUMMARY
 *   decide), so the screen without the signal is checked where the whole environment has no signal, by the same test.
 *   partner-dashboard.spec.ts proves it in the test stack with a wallet row of its own.
 *
 * The company wallet: one row of table `wallet` with `address` = the EIP-55 address of the key (the app hands the
 * address checksummed to the API, and the lookup compares it exactly) and `isKycClient` false (role ClientCompany, the
 * least that passes the summary route; true gives KycClientCompany and also passes). No seed creates it: the admin
 * route POST /v1/admin/wallet does, by a person with the role Admin. The key reaches the run in E2E_COMPANY_WALLET_KEY
 * (64 hex digits, with or without 0x); the test reads nothing else of the environment.
 *
 * The browser's wallet: the request guard offers no init script and no exposed function, so the test installs an
 * EIP-1193 provider into the loaded page with page.evaluate before it presses "Sign in with wallet". The app looks up
 * `window.ethereum` when the button is pressed (useMetaMask, injected-provider.ts), so a provider added after the load
 * is the one it asks. The provider answers the account requests with the wallet's address; a personal_sign request it
 * keeps open until the test, which holds the key in Node (fixtures/evm-signer.ts), answers it; every other request it
 * refuses. Before anything is signed the test compares the request with the challenge the API issued: the answer is a
 * 200 that came directly, without any redirect (neither one the browser recorded nor one the guard's header names,
 * also not a round trip back to the address asked), from the API of the run (runEnvironment().apiUrl) at
 * GET /v1/auth/challenge for the key's address, and the page asks that account to sign exactly that challenge. On any
 * difference the request is refused without a signature and the test fails. In the case of a wallet that is no
 * company wallet the provider signs nothing at all: it refuses every personal_sign. The case of the issued challenge
 * signs with a fresh key on purpose, as the positive control of its refusals.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json. The company sign-in is a write on the list of dev (allowed-requests.json;
 * docs/test-environments.md, "The company sign-in on dev").
 *
 * Owns no route: /partner-dashboard is claimed by partner-dashboard.spec.ts (registry/partner.ts).
 *
 * What the test stores: one row of table `ip_log` per company sign-in (IpCountryGuard on POST /v1/auth/signIn calls
 * IpLogService.create of DFXswiss/backend), none while the case is skipped. The task owner ordered on 2026-12-27 that
 * the check on dev that a company wallet sees the dashboard be written as a spec the live check runs, and the sign-in
 * is part of that check. Nothing else: no test data, and the session token stays in the browser of this test alone.
 */

import type { Page, Response } from '@playwright/test';
import { expect, runEnvironment, test } from '../fixtures/environment';
import {
  CHALLENGE_PATH,
  evmSigner,
  type IssuedChallenge,
  issuedChallengeOf,
  messageBytes,
  randomPrivateKey,
  type SignRequest,
  signIssuedChallenge,
} from '../fixtures/evm-signer';

const SUMMARY_PATH = '/v2/kyc/client/payments/summary';
const SIGN_IN_PATH = '/v1/auth/signIn';
const UNKNOWN_PATH_HEADING = 'Oh, sorry, something went wrong';

function isApiCall(response: Response, method: string, pathname: string): boolean {
  return response.request().method() === method && new URL(response.url()).pathname === pathname;
}

function recordSummaryRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === SUMMARY_PATH) requests.push(request.url());
  });
  return requests;
}

/** The statuses of the summary answers the page receives, in order. */
function recordSummaryStatuses(page: Page): number[] {
  const statuses: number[] = [];
  page.on('response', (response) => {
    if (new URL(response.url()).pathname === SUMMARY_PATH) statuses.push(response.status());
  });
  return statuses;
}

/** What the layout puts around a screen: the wallet design, the page heading, the width and the padding. */
function layoutOf(page: Page) {
  return page.locator('#app-root').evaluate((root) => {
    const content = root.querySelector('.dfx-layout-content');
    return {
      wallet: root.getAttribute('data-dfx-wallet'),
      shell: root.classList.contains('dfx-wallet-shell'),
      heading: root.querySelector('.dfx-wallet-page-heading')?.textContent ?? null,
      width: content?.getAttribute('data-dfx-width') ?? null,
      padding: content?.getAttribute('data-dfx-padding') ?? null,
    };
  });
}

/** The one personal_sign request the test wallet holds open, with the id its reply is bound to. */
interface PendingSignature {
  id: number;
  message: string;
  address: string;
  /** Ends exactly this request: its answer or refusal never reaches another one. */
  answer: (id: number, signature: string) => boolean;
  refuse: (id: number, reason: string) => boolean;
}

interface TestWallet {
  pending?: PendingSignature;
  next: number;
}

/**
 * An EIP-1193 wallet in the loaded page that offers `address` as its account. With `signs`, a personal_sign request
 * waits in `window.e2eWallet.pending`, under an id of its own, until signWaitingMessage answers or refuses exactly that
 * id; a second personal_sign while one is open is refused at once, so no request can take the reply of another.
 * Without `signs` it is refused like every other request.
 */
async function installWallet(page: Page, address: string, signs: boolean): Promise<void> {
  await page.evaluate(
    ({ account, withSignature }) => {
      const wallet: TestWallet = { next: 1 };
      const refused = (method: string, why: string, code: number) =>
        Promise.reject(Object.assign(new Error(`${method} ${why}`), { code }));
      const provider = {
        isMetaMask: true,
        request: ({ method, params }: { method: string; params?: unknown[] }): Promise<unknown> => {
          if (method === 'eth_accounts') return Promise.resolve([]);
          if (method === 'eth_requestAccounts') return Promise.resolve([account]);
          if (method === 'eth_chainId') return Promise.resolve('0x1');
          if (method === 'personal_sign' && withSignature) {
            if (wallet.pending) return refused(method, 'refused: another signature request is open', -32002);
            const id = wallet.next;
            wallet.next += 1;
            return new Promise((resolve, reject) => {
              const ends = (asked: number) => {
                if (wallet.pending?.id !== asked) return false;
                wallet.pending = undefined;
                return true;
              };
              wallet.pending = {
                id,
                message: String(params?.[0] ?? ''),
                address: String(params?.[1] ?? ''),
                answer: (asked, signature) => {
                  if (!ends(asked)) return false;
                  resolve(signature);
                  return true;
                },
                refuse: (asked, reason) => {
                  if (!ends(asked)) return false;
                  reject(Object.assign(new Error(reason), { code: 4001 }));
                  return true;
                },
              };
            });
          }
          return refused(method, 'is not offered by the test wallet', 4200);
        },
        on: () => provider,
        removeListener: () => provider,
      };
      const target = window as unknown as { ethereum?: unknown; e2eWallet?: TestWallet };
      target.e2eWallet = wallet;
      target.ethereum = provider;
    },
    { account: address, withSignature: signs },
  );
}

/**
 * Waits for the page's open personal_sign request and hands it to `sign` in the test process, which checks it before it
 * signs. A signature goes back only to the request it was made for (its id); when `sign` throws, exactly that request
 * is refused without a signature and the error fails the test. Either way the wallet is free for the next request.
 */
async function signWaitingMessage(page: Page, sign: (request: SignRequest) => string): Promise<SignRequest> {
  await page.waitForFunction(() => (window as unknown as { e2eWallet?: TestWallet }).e2eWallet?.pending !== undefined);
  const { id, message, address } = await page.evaluate(() => {
    const pending = (window as unknown as { e2eWallet?: TestWallet }).e2eWallet?.pending;
    return { id: pending?.id ?? 0, message: pending?.message ?? '', address: pending?.address ?? '' };
  });
  const request = { message, address };
  let signature: string;
  try {
    signature = sign(request);
  } catch (error) {
    await page.evaluate(
      ({ asked, reason }) =>
        (window as unknown as { e2eWallet?: TestWallet }).e2eWallet?.pending?.refuse(asked, reason),
      { asked: id, reason: String(error instanceof Error ? error.message : error) },
    );
    throw error;
  }
  const delivered = await page.evaluate(
    ({ asked, value }) =>
      (window as unknown as { e2eWallet?: TestWallet }).e2eWallet?.pending?.answer(asked, value) ?? false,
    { asked: id, value: signature },
  );
  expect(delivered, `the signature reached request ${id}, the one it was made for`).toBe(true);
  return request;
}

/** Asks the page's test wallet to sign `message` for `account`, as the app does, and returns what the page receives. */
function requestSignature(
  page: Page,
  message: string,
  account: string,
): Promise<{ signature?: string; refused?: string }> {
  return page.evaluate(
    ({ text, address }) =>
      (
        window as unknown as { ethereum: { request(args: { method: string; params: unknown[] }): Promise<unknown> } }
      ).ethereum
        .request({ method: 'personal_sign', params: [text, address] })
        .then(
          (signature) => ({ signature: String(signature) }),
          (error: unknown) => ({ refused: String(error instanceof Error ? error.message : error) }),
        ),
    { text: message, address: account },
  );
}

test.describe('WalletPartner dashboard', () => {
  test(
    'shows the dashboard to a company wallet exactly when the API grants it',
    {
      annotation: [
        { type: 'topic-group', description: 'WalletPartner / Dashboard' },
        { type: 'topic-label', description: 'Dashboard opens for a company wallet' },
      ],
    },
    async ({ page }) => {
      const key = process.env.E2E_COMPANY_WALLET_KEY?.trim() ?? '';
      test.skip(
        key === '',
        `No company wallet for ${runEnvironment().name}: E2E_COMPANY_WALLET_KEY is not set. The test needs the private ` +
          'key of a wallet with a row in table wallet whose address is its EIP-55 address (docs/test-environments.md, ' +
          '"The company sign-in on dev").',
      );
      const signer = evmSigner(key);
      const summaryRequests = recordSummaryRequests(page);
      const summaryStatuses = recordSummaryStatuses(page);
      await page.goto('/partner-dashboard?lang=en');
      const signIn = page.getByRole('button', { name: 'Sign in with wallet' });
      await expect(signIn).toBeVisible({ timeout: 15000 });
      await installWallet(page, signer.address, true);

      const challenge = page.waitForResponse((response) => isApiCall(response, 'GET', CHALLENGE_PATH));
      const signedIn = page.waitForResponse((response) => isApiCall(response, 'POST', SIGN_IN_PATH));
      await signIn.click();
      const challengeResponse = await challenge;
      expect(new URL(challengeResponse.url()).searchParams.get('address')).toBe(signer.address);
      expect(challengeResponse.status(), 'the company challenge of the company wallet').toBe(200);
      const { challenge: issued } = (await challengeResponse.json()) as { challenge?: unknown };
      expect(typeof issued).toBe('string');

      // the key signs only after the request matched the challenge the API of the run issued for this wallet, answered
      // directly (no redirect at all, whether the browser or the guard followed it, also no round trip) from the
      // address the page asked
      const challengeIssued = issuedChallengeOf(runEnvironment().apiUrl, challengeResponse, String(issued));
      const request = await signWaitingMessage(page, (asked) => signIssuedChallenge(signer, challengeIssued, asked));
      expect(new TextDecoder().decode(messageBytes(request.message)), 'the wallet signed the challenge').toBe(issued);

      const signInResponse = await signedIn;
      expect(signInResponse.status(), 'the company sign-in').toBe(201);
      const body = (await signInResponse.json()) as {
        accessToken?: unknown;
        capabilities?: { canViewPaymentSummary?: unknown };
      };
      expect(typeof body.accessToken).toBe('string');

      // the position comes from the API's answer, never from the environment the run tests
      const granted = body.capabilities?.canViewPaymentSummary === true;
      test.info().annotations.push({
        type: 'switch',
        description: `dfx-api:partnerPaymentSummary (canViewPaymentSummary)=${granted ? 'on' : 'off'}`,
      });

      if (granted) {
        await expect(page.getByTestId('wallet-partner-dashboard-root')).toBeVisible();
        await expect
          .poll(() => summaryStatuses.length, 'the dashboard requests the payment summary')
          .toBeGreaterThan(0);
        expect(
          summaryStatuses.every((status) => status === 200),
          `summary answers ${summaryStatuses.join(', ')}`,
        ).toBe(true);
        await expect(page.getByRole('heading', { name: UNKNOWN_PATH_HEADING })).toHaveCount(0);
        await expect(page.getByRole('alert')).toHaveCount(0);
        return;
      }

      await expect(page.getByRole('heading', { name: UNKNOWN_PATH_HEADING })).toBeVisible();
      // the app takes `lang` out of the address bar once it has read it; the path stays
      await expect(page).toHaveURL(/\/partner-dashboard$/u);
      await expect(page.getByTestId('wallet-partner-dashboard-root')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Sign in with wallet' })).toHaveCount(0);
      const layout = await layoutOf(page);
      // the same screen in the same layout as a path the app does not know
      await page.goto('/partner-dashboard-unknown?lang=en');
      await expect(page.getByRole('heading', { name: UNKNOWN_PATH_HEADING })).toBeVisible();
      expect(layout).toEqual(await layoutOf(page));
      expect(summaryRequests).toEqual([]);
    },
  );

  test(
    'refuses a wallet that is no company wallet and requests no payment summary',
    {
      annotation: [
        { type: 'topic-group', description: 'WalletPartner / Dashboard' },
        { type: 'topic-label', description: 'Dashboard refuses a wallet without an account' },
      ],
    },
    async ({ page }) => {
      const address = evmSigner(randomPrivateKey()).address;
      const summaryRequests = recordSummaryRequests(page);
      await page.goto('/partner-dashboard?lang=en');
      const signIn = page.getByRole('button', { name: 'Sign in with wallet' });
      await expect(signIn).toBeVisible({ timeout: 15000 });
      await installWallet(page, address, false);

      const challenge = page.waitForResponse((response) => isApiCall(response, 'GET', CHALLENGE_PATH));
      await signIn.click();
      const challengeResponse = await challenge;
      expect(new URL(challengeResponse.url()).searchParams.get('address')?.toLowerCase()).toBe(address.toLowerCase());
      expect(challengeResponse.status(), 'the challenge refuses an address that is no company wallet').toBe(400);

      await expect(page.getByRole('alert')).toHaveText('This address is not linked to a WalletPartner account.');
      await expect(signIn).toBeEnabled();
      await expect(page.getByTestId('wallet-partner-dashboard-root')).toHaveCount(0);
      expect(summaryRequests).toEqual([]);
    },
  );

  test(
    'the test wallet signs nothing but the challenge the API issued',
    {
      annotation: [
        { type: 'topic-group', description: 'WalletPartner / Dashboard' },
        { type: 'topic-label', description: 'Test wallet signs only the issued challenge' },
      ],
    },
    async ({ page }) => {
      // a fresh key in place of the company key: the check runs before any signature, whoever holds the key
      const signer = evmSigner(randomPrivateKey());
      const other = evmSigner(randomPrivateKey()).address;
      const challengeUrl = `${runEnvironment().apiUrl.replace(/\/$/u, '')}${CHALLENGE_PATH}?address=${signer.address}`;
      const issued: IssuedChallenge = {
        apiUrl: runEnvironment().apiUrl,
        challengeUrl,
        redirected: false,
        finalUrl: challengeUrl,
        status: 200,
        challenge: 'the challenge the API issued',
      };
      const sign = (asked: SignRequest) => signIssuedChallenge(signer, issued, asked);
      await page.goto('/partner-dashboard?lang=en');
      await expect(page.getByRole('button', { name: 'Sign in with wallet' })).toBeVisible({ timeout: 15000 });
      await installWallet(page, signer.address, true);

      // another message for the right account: refused in the page, no signature
      const otherMessage = requestSignature(page, 'a message the page chose', signer.address);
      await expect(signWaitingMessage(page, sign)).rejects.toThrow(
        'No signature: the page asks to sign another message',
      );
      const refusedMessage = await otherMessage;
      expect(refusedMessage.signature).toBeUndefined();
      expect(refusedMessage.refused).toContain('No signature');

      // the issued challenge for another account: refused in the page, no signature
      const otherAccount = requestSignature(page, issued.challenge, other);
      await expect(signWaitingMessage(page, sign)).rejects.toThrow(
        `No signature: the page asks for the account ${other}`,
      );
      const refusedAccount = await otherAccount;
      expect(refusedAccount.signature).toBeUndefined();
      expect(refusedAccount.refused).toContain('No signature');

      // the issued challenge for the signer's account: the one request that gets its signature. A second request while
      // it is open is refused at once and never receives the signature made for the first.
      const matching = requestSignature(page, issued.challenge, signer.address);
      await page.waitForFunction(
        () => (window as unknown as { e2eWallet?: TestWallet }).e2eWallet?.pending !== undefined,
      );
      const overlapping = await requestSignature(page, 'a message the page chose', signer.address);
      expect(overlapping.signature).toBeUndefined();
      expect(overlapping.refused).toContain('another signature request is open');
      // a reply under another id ends nothing: the open request stays open for its own signature
      const misdirected = await page.evaluate(() => {
        const pending = (window as unknown as { e2eWallet?: TestWallet }).e2eWallet?.pending;
        return pending
          ? pending.answer(pending.id + 1, '0x00') || pending.refuse(pending.id + 1, 'not this one')
          : true;
      });
      expect(misdirected, 'a reply bound to another id').toBe(false);
      const signed = await signWaitingMessage(page, sign);
      expect(signed.message).toBe(issued.challenge);
      expect((await matching).signature).toBe(signer.signMessage(issued.challenge));
    },
  );

  test(
    'answers the payment summary only with a session',
    {
      annotation: [
        { type: 'topic-group', description: 'WalletPartner / Dashboard' },
        { type: 'topic-label', description: 'Payment summary requires a sign-in' },
      ],
    },
    async ({ request }) => {
      const response = await request.get(`${runEnvironment().apiUrl}${SUMMARY_PATH}`);
      // the route exists only while the API's product switch is on: a 404 is the switched-off position, no failure
      const off = response.status() === 404;
      test
        .info()
        .annotations.push({ type: 'switch', description: `dfx-api:partnerPaymentSummary=${off ? 'off' : 'on'}` });
      test.skip(
        off,
        `The payment summary route answers 404 on ${runEnvironment().name}: the API's product switch ` +
          'partnerPaymentSummary is off, so there is no route whose sign-in requirement this test could check.',
      );
      expect(response.status(), 'the payment summary without a session').toBe(401);
    },
  );
});
