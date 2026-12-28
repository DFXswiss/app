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
import { followSwitch, followWalletApiFeature, switchEntryPointsOff } from './fixtures/follow-switch';
import { checkSwitchSetOfTheBuilds } from './fixtures/switch-set-of-builds';

const SET = process.env.E2E_SWITCH_SET;

/** What the running case recorded so far. */
const recorded = () => test.info().annotations.filter(({ type }) => type === 'switch');

test.afterEach(() => {
  if (SET === undefined) delete process.env.E2E_SWITCH_SET;
  else process.env.E2E_SWITCH_SET = SET;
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
