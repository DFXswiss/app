/**
 * Unit test of the switch set of a run (fixtures/feature-switches.ts) and of the record of a
 * followed switch (fixtures/follow-switch.ts). It needs no stack, no browser and no page, so it
 * runs in the project `coverage-gate` with the light checks (playwright.config.ts) as well as in a full run.
 */

import * as http from 'http';
import type { AddressInfo } from 'net';
import { test, expect, type Page } from '@playwright/test';
import { featureSwitch, runEnvironment } from './fixtures/environment';
import { runSwitchSet, switchSet, testSwitch, testSwitches } from './fixtures/feature-switches';
import {
  followInviteSwitches,
  followSwitch,
  followWalletApiFeature,
  switchEntryPointsOff,
} from './fixtures/follow-switch';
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
    for (const [name, isOn] of Object.entries(switchSet(set))) expect(featureSwitch(name), name).toBe(isOn);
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

test('the features of wallet-api are read from its config, and an answer without them is an error', async () => {
  // The address of wallet-api is read when the fixture loads, so the requests are sent to the local server here.
  const realFetch = globalThis.fetch;
  const ask = async <T>(answers: Record<string, [number, string]>, run: () => Promise<T>): Promise<T> => {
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
  };
  const config = (status: number, body: string) =>
    ask({ 'GET /v1/wallet/config': [status, body] }, () => walletApiFeatures());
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
  expect(await ask({ [`GET ${route}`]: [403, refused] }, () => walletApiAsk('GET', route))).toEqual({
    status: 403,
    code: 'WalletFeatureDisabled',
  });
  // An answer that is no JSON, or JSON without a code, names no code.
  for (const body of ['<html>Bad Gateway</html>', '', '{}', '{"code":7}']) {
    expect(await ask({ [`POST ${route}`]: [502, body] }, () => walletApiAsk('POST', route))).toEqual({
      status: 502,
      code: undefined,
    });
  }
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
