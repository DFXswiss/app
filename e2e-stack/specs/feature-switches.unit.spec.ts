/**
 * Unit test of the switch set of a run (fixtures/feature-switches.ts) and of the record of a
 * followed switch (fixtures/follow-switch.ts). It needs no stack, no browser and no page, so it
 * runs in the project `coverage-gate` with the light checks (playwright.config.ts) as well as in a full run.
 */

import * as http from 'http';
import type { AddressInfo } from 'net';
import { test, expect, type Page } from '@playwright/test';
import { emailLoginOn, expectEmailRoutesRefused } from './fixtures/email-login';
import { featureSwitch, runEnvironment } from './fixtures/environment';
import { runSwitchSet, switchSet, testSwitch, testSwitches } from './fixtures/feature-switches';
import {
  followInviteSwitches,
  followSwitch,
  followWalletApiFeature,
  followWebWalletProof,
  followWebWalletType,
  switchEntryPointsOff,
} from './fixtures/follow-switch';
import { historyRowUrl, paymentPageUrl, type HistoryForm } from './fixtures/history-form';
import { newEntryOn } from './fixtures/new-entry';
import { checkSwitchSetOfTheBuilds } from './fixtures/switch-set-of-builds';
import { walletApiAsk, walletApiFeatures } from './fixtures/wallet-api';

const SET = process.env.E2E_SWITCH_SET;

const API_URL = process.env.E2E_API_URL;

/** Runs `run` with the address of a local HTTP server that gives each path its status and body, and 404 to any other. */
async function withServer(
  answers: Readonly<Record<string, readonly [number, string]>>,
  run: (base: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer((request, response) => {
    const [status, body] = answers[`${request.method} ${request.url}`] ?? [404, 'not found'];
    response.writeHead(status).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

/**
 * Runs `run` while every request of Node's fetch goes to a local server with these answers: the address of wallet-api is
 * read when the fixture loads, so it cannot be set here.
 */
async function withWalletApi<T>(
  answers: Readonly<Record<string, readonly [number, string]>>,
  run: () => Promise<T>,
): Promise<T> {
  const realFetch = globalThis.fetch;
  let result: T | undefined;
  await withServer(answers, async (base) => {
    globalThis.fetch = (input, init) => realFetch(`${base}${new URL(String(input)).pathname}`, init);
    try {
      result = await run();
    } finally {
      globalThis.fetch = realFetch;
    }
  });
  return result as T;
}

/** What the running case recorded so far. */
const recorded = () => test.info().annotations.filter(({ type }) => type === 'switch');

test.afterEach(() => {
  if (SET === undefined) delete process.env.E2E_SWITCH_SET;
  else process.env.E2E_SWITCH_SET = SET;
  if (API_URL === undefined) delete process.env.E2E_API_URL;
  else process.env.E2E_API_URL = API_URL;
});

test('the cases read the switch set of the run, test without one', () => {
  for (const unset of [undefined, '']) {
    if (unset === undefined) delete process.env.E2E_SWITCH_SET;
    else process.env.E2E_SWITCH_SET = unset;
    expect(runSwitchSet()).toBe('test');
    expect(testSwitches()).toEqual(switchSet('test'));
  }
  process.env.E2E_SWITCH_SET = 'prd';
  expect(runSwitchSet()).toBe('prd');
  expect(testSwitches()).toEqual(switchSet('prd'));
  for (const [name, isOn] of Object.entries(switchSet('prd'))) expect(testSwitch(name), name).toBe(isOn);
});

test('an unknown set or switch is an error', () => {
  expect(() => testSwitch('noSuchSwitch')).toThrow('holds no switch noSuchSwitch');
  process.env.E2E_SWITCH_SET = 'dev';
  expect(() => testSwitches()).toThrow("E2E_SWITCH_SET must be test or prd (got 'dev')");
});

test('the shared cases of the test stack read the switch set of the run', () => {
  expect(runEnvironment().ci).toBe(true);
  for (const set of ['test', 'prd']) {
    process.env.E2E_SWITCH_SET = set;
    expect(runEnvironment().switchSet).toBe(set);
    const before = recorded().length;
    for (const [name, isOn] of Object.entries(switchSet(set))) expect(featureSwitch(name), name).toBe(isOn);
    // Each call is recorded on the case, with the position of the set of the run.
    expect(
      recorded()
        .slice(before)
        .map(({ description }) => description),
    ).toEqual(Object.entries(switchSet(set)).map(([name, isOn]) => `${name}=${isOn ? 'on' : 'off'}`));
  }
  expect(() => featureSwitch('noSuchSwitch')).toThrow('The switch set prd holds no switch noSuchSwitch');
});

test('the entry points are switched off at runtime only in a build that reads the switch-off', async () => {
  let scripts = 0;
  const page = { addInitScript: async () => void scripts++ } as unknown as Page;
  const runtime = () => test.info().annotations.filter(({ type }) => type === 'runtime-switch-off');
  process.env.E2E_SWITCH_SET = 'prd';
  expect(await switchEntryPointsOff(page)).toBe(switchSet('prd').walletEntryPoints);
  expect(scripts).toBe(0);
  expect(runtime()).toEqual([]);
  process.env.E2E_SWITCH_SET = 'test';
  expect(await switchEntryPointsOff(page)).toBe(false);
  expect(scripts).toBe(1);
  expect(runtime().map(({ description }) => description)).toEqual(['walletEntryPoints=off']);
  expect(recorded()).toHaveLength(2);
});

test('a case that follows a switch records its position', () => {
  const [name, isOn] = Object.entries(testSwitches())[0];
  expect(followSwitch(name)).toBe(isOn);
  expect(followWalletApiFeature({ dfxHistory: true, chainReceipts: false }, 'dfxHistory')).toBe(true);
  expect(followWalletApiFeature({ dfxHistory: true, chainReceipts: false }, 'chainReceipts')).toBe(false);
  expect(recorded().map(({ description }) => description)).toEqual([
    `${name}=${isOn ? 'on' : 'off'}`,
    'wallet-api:dfxHistory=on',
    'wallet-api:chainReceipts=off',
  ]);
  expect(() => followWalletApiFeature({}, 'dfxHistory')).toThrow('wallet-api names no feature dfxHistory');
  expect(recorded()).toHaveLength(3);
});

test('a feature an older wallet-api does not name is off only where the case says so', () => {
  const older = { absentIsOff: true };
  expect(followWalletApiFeature({}, 'sparkRefresh', older)).toBe(false);
  expect(followWalletApiFeature({ sparkRefresh: true }, 'sparkRefresh', older)).toBe(true);
  expect(recorded().map(({ description }) => description)).toEqual([
    'wallet-api:sparkRefresh=off',
    'wallet-api:sparkRefresh=on',
  ]);
  expect(() => followWalletApiFeature({ sparkRefresh: 'yes' }, 'sparkRefresh', older)).toThrow('names no feature');
});

test('the invitation switches are read from the DFX API, and an answer without them is an error', async () => {
  const ask = (status: number, body: string) =>
    withServer({ 'GET /v1/auth/invite/config': [status, body] }, async (base) => {
      process.env.E2E_API_URL = `${base}/`;
      answer = await followInviteSwitches();
    });
  let answer: Awaited<ReturnType<typeof followInviteSwitches>> | undefined;
  await ask(200, '{"invitation":true,"pendingInvite":true}');
  expect(answer).toEqual({ invitation: true, pending: true, pendingInvite: true });
  await ask(200, '{"invitation":true,"pendingInvite":false}');
  expect(answer).toEqual({ invitation: true, pending: false, pendingInvite: false });
  await ask(200, '{"invitation":false,"pendingInvite":true}');
  expect(answer).toEqual({ invitation: false, pending: false, pendingInvite: true });
  expect(recorded().map(({ description }) => description)).toEqual([
    'api:invitation=on',
    'api:pendingInvite=on',
    'api:invitation=on',
    'api:pendingInvite=off',
    'api:invitation=off',
    'api:pendingInvite=on',
  ]);
  await expect(ask(503, '{}')).rejects.toThrow('GET /v1/auth/invite/config of the DFX API: HTTP 503');
  await expect(ask(200, '{"pendingInvite":true}')).rejects.toThrow('names no switch invitation');
  await expect(ask(200, '{"invitation":true,"pendingInvite":"on"}')).rejects.toThrow('names no switch pendingInvite');
  await expect(ask(200, '<!doctype html>')).rejects.toThrow(SyntaxError);
});

test('the wallet type of the passkey sign-in is read from the DFX API, and an answer without it is none', async () => {
  const ask = (status: number, body: string) =>
    withServer({ 'GET /v1/auth/signMessage?address=bc1qtest': [status, body] }, async (base) => {
      process.env.E2E_API_URL = `${base}/`;
      answer = await followWebWalletType('bc1qtest');
    });
  let answer: Awaited<ReturnType<typeof followWebWalletType>>;
  await ask(200, '{"message":"m","walletTypes":["MetaMask","WebWallet"]}');
  expect(answer).toBe('WebWallet');
  for (const body of ['{"message":"m","walletTypes":["MetaMask"]}', '{"message":"m"}']) {
    await ask(200, body);
    expect(answer).toBeUndefined();
  }
  expect(recorded().map(({ description }) => description)).toEqual([
    'api:webWalletType=on',
    'api:webWalletType=off',
    'api:webWalletType=off',
  ]);
  await expect(ask(503, '{}')).rejects.toThrow('GET /v1/auth/signMessage of the DFX API: HTTP 503');
});

test('whether the DFX API takes the confirmation of wallet-api is read from it, and only a literal true counts', async () => {
  const ask = (status: number, body: string) =>
    withServer({ 'GET /v1/auth/signMessage?address=bc1qtest': [status, body] }, async (base) => {
      process.env.E2E_API_URL = `${base}/`;
      answer = await followWebWalletProof('bc1qtest');
    });
  let answer: boolean | undefined;
  await ask(200, '{"message":"m","webWalletProof":true}');
  expect(answer).toBe(true);
  for (const body of ['{"message":"m","webWalletProof":false}', '{"webWalletProof":"true"}', '{"message":"m"}']) {
    await ask(200, body);
    expect(answer).toBe(false);
  }
  expect(recorded().map(({ description }) => description)).toEqual([
    'api:webWalletProof=on',
    'api:webWalletProof=off',
    'api:webWalletProof=off',
    'api:webWalletProof=off',
  ]);
  await expect(ask(503, '{}')).rejects.toThrow('GET /v1/auth/signMessage of the DFX API: HTTP 503');
});

test('the features of wallet-api are read from its config, and an answer without them is an error', async () => {
  const config = (status: number, body: string) =>
    withWalletApi({ 'GET /v1/wallet/config': [status, body] }, () => walletApiFeatures());
  expect(await config(200, '{"features":{"dfxHistory":true,"ultra":false}}')).toEqual({
    dfxHistory: true,
    ultra: false,
  });
  const noFeatures = 'GET /v1/wallet/config of wallet-api loc: HTTP 200, no features';
  await expect(config(200, '{}')).rejects.toThrow(noFeatures);
  await expect(config(200, '{"features":null}')).rejects.toThrow(noFeatures);
  await expect(config(200, '<!doctype html>')).rejects.toThrow(noFeatures);
  await expect(config(503, '{"features":{"dfxHistory":true}}')).rejects.toThrow('HTTP 503, no features');

  const route = '/v1/wallet/ultra';
  const refused = '{"code":"WalletFeatureDisabled"}';
  expect(await withWalletApi({ [`GET ${route}`]: [403, refused] }, () => walletApiAsk('GET', route))).toEqual({
    status: 403,
    code: 'WalletFeatureDisabled',
  });
  // An answer that is no JSON, or JSON without a code, names no code.
  for (const body of ['<html>Bad Gateway</html>', '', '{}', '{"code":7}']) {
    expect(await withWalletApi({ [`POST ${route}`]: [502, body] }, () => walletApiAsk('POST', route))).toEqual({
      status: 502,
      code: undefined,
    });
  }
});

test('the e-mail account needs the switch of both sides, and only 403 WalletFeatureDisabled is the off answer', async () => {
  const page = {} as Page;
  const prelogin = 'POST /v1/wallet/email/prelogin';
  const refused = [403, '{"code":"WalletFeatureDisabled"}'] as const;
  const proven: unknown[] = [];
  const follow = (app: boolean, walletApi: boolean) =>
    withWalletApi(
      {
        'GET /v1/wallet/config': [200, `{"features":{"emailPasswordLogin":${walletApi}}}`],
        [prelogin]: walletApi ? [500, '{}'] : refused,
      },
      () => emailLoginOn(page, 'locdev', app, async (shown, env) => void proven.push([shown, env])),
    );
  expect(await follow(true, true)).toBe(true);
  expect(proven).toEqual([]);
  // Either side off: the screen is proven and the case ends; wallet-api is asked for its refusal only where it is off.
  expect(await follow(false, true)).toBe(false);
  expect(await follow(true, false)).toBe(false);
  expect(await follow(false, false)).toBe(false);
  expect(proven).toEqual([
    [page, 'locdev'],
    [page, 'locdev'],
    [page, 'locdev'],
  ]);
  const ask = (answer: readonly [number, string]) =>
    withWalletApi({ [prelogin]: answer }, () => expectEmailRoutesRefused('locdev'));
  await ask(refused);
  await expect(ask([503, '{"code":"EmailLoginNotConfigured"}'])).rejects.toThrow(
    'wallet-api of the locdev pair has the e-mail login switched on but no secrets of it',
  );
  await expect(ask([201, '{"kdf":{}}'])).rejects.toThrow('the off answer of the e-mail routes');
  await expect(ask([503, '{"code":"WalletFeatureDisabled"}'])).rejects.toThrow('the off answer of the e-mail routes');
});

test('/wallet/new is proven to be no route only while its switch is off, and then no passkey may exist', async () => {
  const page = {} as Page;
  let proofs = 0;
  const follow = (on: boolean, created: string[]) =>
    newEntryOn(page, { createdCredentialIds: () => created }, on, async () => void proofs++);
  expect(await follow(true, ['a passkey'])).toBe(true);
  expect(proofs).toBe(0);
  expect(await follow(false, [])).toBe(false);
  expect(proofs).toBe(1);
  await expect(follow(false, ['a passkey'])).rejects.toThrow('passkeys created on /wallet/new while it is no route');
});

test('a history row and a payment page open under the address of the switches of the run', () => {
  const txid = 'ab'.repeat(32);
  const opaqueId = `/wallet/tx/h-${'x_-'.repeat(7)}y`;
  const entryId = `/wallet/tx/c-BitcoinRegtest-${txid}`;
  const plain = `/wallet/tx/${txid}`;
  const opened = (url: RegExp) => [opaqueId, entryId, plain].filter((path) => url.test(`${path}?lang=en`));
  const form = (merged: boolean, apiOpaque: boolean, opaque: boolean) =>
    ({ merged, apiOpaque, opaque }) as unknown as HistoryForm;
  // The merged history follows wallet-api alone, the Bitcoin history and a payment page both switches.
  expect(opened(historyRowUrl(form(true, true, true), txid))).toEqual([opaqueId]);
  expect(opened(historyRowUrl(form(true, true, false), txid))).toEqual([opaqueId]);
  expect(opened(historyRowUrl(form(true, false, false), txid))).toEqual([entryId]);
  expect(opened(historyRowUrl(form(false, true, true), txid))).toEqual([opaqueId]);
  expect(opened(historyRowUrl(form(false, true, false), txid))).toEqual([plain]);
  for (const merged of [true, false]) {
    expect(opened(paymentPageUrl(form(merged, true, true), txid))).toEqual([opaqueId]);
    expect(opened(paymentPageUrl(form(merged, true, false), txid))).toEqual([plain]);
  }
  expect(historyRowUrl(form(true, false, false), txid).test(`/wallet/tx/c-BitcoinRegtest-${'cd'.repeat(32)}`)).toBe(
    false,
  );
});

test('a run stops at an app image built with another switch set, and at one that names none', async () => {
  // One server plays every image: the first part of the path chooses what its /e2e-switch-set.txt answers.
  const answers: Record<string, [number, string]> = {
    '/test/e2e-switch-set.txt': [200, 'test\n'],
    '/prd/e2e-switch-set.txt': [200, 'prd\n'],
    '/old/e2e-switch-set.txt': [200, '<!doctype html><html></html>'],
  };
  const server = http.createServer((request, response) => {
    const [status, body] = answers[request.url ?? ''] ?? [404, 'not found'];
    response.writeHead(status).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const good = { frontend: `${base}/test` };
    await checkSwitchSetOfTheBuilds({ ...good, 'frontend-stg': `${base}/test` }, 'test');
    await expect(checkSwitchSetOfTheBuilds({ ...good, 'frontend-stg': `${base}/prd` }, 'test')).rejects.toThrow(
      "frontend-stg was built with the switch set 'prd', the run follows 'test' (E2E_SWITCH_SET)",
    );
    await expect(checkSwitchSetOfTheBuilds({ ...good, 'frontend-dev': `${base}/old` }, 'test')).rejects.toThrow(
      'frontend-dev serves no /e2e-switch-set.txt: its image is older than E2E_SWITCH_SET',
    );
    await expect(checkSwitchSetOfTheBuilds({ ...good, 'frontend-pages': `${base}/gone` }, 'test')).rejects.toThrow(
      "frontend-pages was built with the switch set 'HTTP 404'",
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
