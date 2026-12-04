import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createFixtureProvider, createSignInFixture, isScenario, isSignInState, type FixtureData } from './fixture.ts';

const fixtures = JSON.parse(
  await readFile(new URL('./fixture-responses.json', import.meta.url), 'utf8'),
) as FixtureData;

test('recognises only the four supported visual scenarios', () => {
  assert.equal(isScenario('filled'), true);
  assert.equal(isScenario('empty'), true);
  assert.equal(isScenario('empty-chart'), true);
  assert.equal(isScenario('error'), true);
  assert.equal(isScenario('unknown'), false);
  assert.equal(isScenario(null), false);
});

test('recognises only the seven supported sign-in states', () => {
  for (const state of [
    'signed-out',
    'signing-in',
    'no-wallet',
    'not-registered',
    'signature-rejected',
    'sign-in-failed',
    'session-expired',
  ]) {
    assert.equal(isSignInState(state), true);
  }
  assert.equal(isSignInState('unknown'), false);
  assert.equal(isSignInState(null), false);
});

test('provides deterministic synthetic payments and a fixed clock', async () => {
  const provider = createFixtureProvider(fixtures, 'filled');
  const result = await provider.loadPayments(30, new AbortController().signal);
  const { payments } = result;

  assert.equal(provider.now().toISOString(), '2026-12-02T11:00:00.000Z');
  assert.equal(result.from.toISOString(), '2026-11-03T00:00:00.000Z');
  assert.equal(result.to.toISOString(), '2026-12-02T11:00:00.000Z');
  assert.equal(payments.length, 6);
  assert.deepEqual(
    payments.map(({ id, type, state }) => ({ id, type, state })),
    [
      { id: 1006, type: 'Buy', state: 'Completed' },
      { id: 1005, type: 'Sell', state: 'Completed' },
      { id: 1004, type: 'Buy', state: 'Completed' },
      { id: 1003, type: 'Sell', state: 'Completed' },
      { id: 1002, type: 'Swap', state: 'Completed' },
      { id: 1001, type: 'Buy', state: 'Failed' },
    ],
  );
  payments.splice(0);
  assert.equal((await provider.loadPayments(30, new AbortController().signal)).payments.length, 6);
});

test('computes exact fixture ranges for every supported period', async () => {
  const provider = createFixtureProvider(fixtures, 'filled');
  const signal = new AbortController().signal;
  const expected = [
    [30, '2026-11-03T00:00:00.000Z', '2026-12-02T11:00:00.000Z'],
    [90, '2026-09-04T00:00:00.000Z', '2026-12-02T11:00:00.000Z'],
    [365, '2025-12-03T00:00:00.000Z', '2026-12-02T11:00:00.000Z'],
  ] as const;

  for (const [period, from, to] of expected) {
    const range = await provider.loadPayments(period, signal);
    assert.equal(range.from.toISOString(), from);
    assert.equal(range.to.toISOString(), to);
  }
});

test('provides empty and error scenarios', async () => {
  const signal = new AbortController().signal;
  assert.deepEqual((await createFixtureProvider(fixtures, 'empty').loadPayments(365, signal)).payments, []);
  assert.deepEqual(
    (await createFixtureProvider(fixtures, 'empty-chart').loadPayments(30, signal)).payments.map(({ type }) => type),
    ['Swap'],
  );
  await assert.rejects(
    createFixtureProvider(fixtures, 'error').loadPayments(30, signal),
    /Local preview payment error/,
  );
});

test('aborts before returning a scenario', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(createFixtureProvider(fixtures, 'filled').loadPayments(30, controller.signal), {
    name: 'AbortError',
  });
});

test('provides sign-in SDK and wallet answers without browser routing', async () => {
  const signedOut = createSignInFixture(fixtures, 'signed-out');
  assert.equal(signedOut.wallet.isInstalled(), true);
  assert.equal(await signedOut.wallet.requestAccount(), '0xFixtureCompany');
  assert.equal(await signedOut.getCompanyChallenge(), 'fixture challenge');
  assert.equal(await signedOut.wallet.sign(), '0xFixtureSignature');
  assert.match((await signedOut.signInCompany()).accessToken, /^fixture\./u);
  assert.equal((await signedOut.getPayments()).length, 6);

  assert.equal(createSignInFixture(fixtures, 'no-wallet').wallet.isInstalled(), false);
  const signingIn = createSignInFixture(fixtures, 'signing-in');
  assert.equal(await signingIn.wallet.requestAccount(), '0xFixtureCompany');
  assert.equal(await signingIn.getCompanyChallenge(), 'fixture challenge');
  let signatureSettled = false;
  void signingIn.wallet.sign().then(() => {
    signatureSettled = true;
  });
  await Promise.resolve();
  assert.equal(signatureSettled, false);
  await assert.rejects(createSignInFixture(fixtures, 'not-registered').getCompanyChallenge(), { statusCode: 400 });
  await assert.rejects(createSignInFixture(fixtures, 'signature-rejected').wallet.sign(), { code: 4001 });
  await assert.rejects(createSignInFixture(fixtures, 'sign-in-failed').signInCompany(), /Fixture sign-in failure/u);
  await assert.rejects(createSignInFixture(fixtures, 'session-expired').getPayments(), { statusCode: 401 });
});
