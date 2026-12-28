// Probe of Chromium's virtual authenticator as the harness configures it (installPrfAuthenticator of
// specs/fixtures/passkey-wallet.ts): does a later ceremony succeed after one the browser refused because the user was
// not verified (`WebAuthn.setUserVerified(false)`, a person who closes the passkey prompt)? Does moving the passkey to a
// fresh authenticator (`WebAuthn.getCredentials` / `WebAuthn.addCredential`) keep the passkey and its PRF output? And
// does the next case, in a new browser context with an authenticator of its own, run its ceremonies? Its findings are
// recorded in docs/test-architecture.md (reality declaration of passkey-transaction-confirmation.spec.ts).
//
// Run it in the image of the harness's tests with its Playwright (e2e-stack/images/playwright, package-lock.json):
//   docker run --rm -v "$PWD/e2e-stack:/w" -w /w mcr.microsoft.com/playwright:v1.56.0-noble \
//     node scripts/probe-virtual-authenticator.mjs
// It prints one JSON line per step and exits 1 when a step does not end as the harness relies on.
import { createServer } from 'node:http';
import { chromium } from '@playwright/test';

const OPTIONS = {
  protocol: 'ctap2',
  ctap2Version: 'ctap2_1',
  transport: 'internal',
  hasResidentKey: true,
  hasUserVerification: true,
  isUserVerified: true,
  hasPrf: true,
  automaticPresenceSimulation: true,
};

const server = createServer((_request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end('<!doctype html><title>probe</title>');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://localhost:${server.address().port}`;

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(origin);
const cdp = await page.context().newCDPSession(page);
await cdp.send('WebAuthn.enable');
let { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: OPTIONS });

const results = [];
let failed = false;
function step(name, outcome, expected) {
  const ok = outcome === expected;
  if (!ok) failed = true;
  const line = { step: name, outcome, expected, ok };
  results.push(line);
  console.log(JSON.stringify(line));
}

// A ceremony as the wallet runs it: user verification required, the PRF extension evaluated with a fixed salt. It
// answers `ok:<PRF output>` or the name of the error the browser rejects with.
const ceremony = () =>
  page.evaluate(async () => {
    const salt = new Uint8Array(32).fill(7);
    try {
      const credential = await navigator.credentials.get({
        publicKey: {
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          rpId: 'localhost',
          userVerification: 'required',
          timeout: 10000,
          extensions: { prf: { eval: { first: salt } } },
        },
      });
      const prf = credential.getClientExtensionResults().prf?.results?.first;
      return `ok:${prf ? btoa(String.fromCharCode(...new Uint8Array(prf))) : 'none'}`;
    } catch (error) {
      return error.name;
    }
  });

const created = await page.evaluate(async () => {
  try {
    await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { id: 'localhost', name: 'probe' },
        user: { id: new Uint8Array(16).fill(1), name: 'probe', displayName: 'probe' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        extensions: { prf: {} },
      },
    });
    return 'created';
  } catch (error) {
    return error.name;
  }
});
step('register', created, 'created');

const first = await ceremony();
step('ceremony', first.startsWith('ok:') ? 'ok' : first, 'ok');
const prfBefore = first.slice(3);

// Switching user verification off and on again without a refused ceremony in between.
await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true });
const toggled = await ceremony();
step('ceremony after a toggle without a refusal', toggled.startsWith('ok:') ? 'ok' : toggled, 'ok');

// The answer without the user-verified flag (`isBadUV`, a failure on the relying party's side): the browser hands the
// assertion over, and the next ceremony after switching it off again succeeds (the failed step before a confirmed one).
const override = (bad) =>
  cdp.send('WebAuthn.setResponseOverrideBits', {
    authenticatorId,
    isBogusSignature: false,
    isBadUV: bad,
    isBadUP: false,
  });
await override(true);
const badUv = await ceremony();
step('ceremony answered without the user-verified flag', badUv.startsWith('ok:') ? 'ok' : badUv, 'ok');
await override(false);
const afterBadUv = await ceremony();
step('ceremony after the flag override', afterBadUv.startsWith('ok:') ? 'ok' : afterBadUv, 'ok');

// A person who does not confirm: the browser refuses the ceremony.
await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
step('ceremony without user verification', await ceremony(), 'NotAllowedError');

// The same authenticator afterwards: verification on again, then a reload. The reviewer saw every later ceremony
// refused; a harness that relies on it again records that here.
await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true });
const after = await ceremony();
step('same authenticator after the refusal', after.startsWith('ok:') ? 'ok' : after, 'NotAllowedError');
await page.reload();
const reloaded = await ceremony();
step(
  'same authenticator after the refusal and a reload',
  reloaded.startsWith('ok:') ? 'ok' : reloaded,
  'NotAllowedError',
);

// Moving the passkey to a fresh authenticator with the same options lets a ceremony succeed again, but the moved passkey
// answers another PRF output (the PRF secret does not travel with `getCredentials`): a PRF wallet that signs in again
// would derive another seed. So the spec does not move passkeys.
const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
({ authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: OPTIONS }));
for (const credential of credentials) await cdp.send('WebAuthn.addCredential', { authenticatorId, credential });
const moved = await ceremony();
step('fresh authenticator with the same passkey', moved.startsWith('ok:') ? 'ok' : moved, 'ok');
step('PRF output of the moved passkey', moved.slice(3) === prfBefore ? 'same' : 'different', 'different');

// What the spec relies on instead: a refused ceremony is the last ceremony of its case, and the next case runs in a new
// browser context with an authenticator of its own (installPrfAuthenticator), whose ceremonies succeed.
const next = await browser.newPage();
await next.goto(origin);
const nextCdp = await next.context().newCDPSession(next);
await nextCdp.send('WebAuthn.enable');
await nextCdp.send('WebAuthn.addVirtualAuthenticator', { options: OPTIONS });
const nextCreated = await next.evaluate(async () => {
  try {
    await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { id: 'localhost', name: 'probe' },
        user: { id: new Uint8Array(16).fill(2), name: 'next', displayName: 'next' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      },
    });
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rpId: 'localhost',
        userVerification: 'required',
        timeout: 10000,
      },
    });
    return assertion ? 'ok' : 'none';
  } catch (error) {
    return error.name;
  }
});
step('the next case: a new context with its own authenticator', nextCreated, 'ok');

console.log(JSON.stringify({ chromium: browser.version(), steps: results.length, failed }));
await browser.close();
server.close();
process.exit(failed ? 1 : 0);
