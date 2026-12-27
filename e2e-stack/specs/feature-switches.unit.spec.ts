/**
 * Unit test of the switch set of a run (fixtures/feature-switches.ts) and of the record of a
 * followed switch (fixtures/follow-switch.ts). It needs no stack, no browser and no page, so it
 * runs in the project `coverage-gate` with the light checks (playwright.config.ts) as well as in a full run.
 */

import { test, expect } from '@playwright/test';
import { runSwitchSet, switchSet, testSwitch, testSwitches } from './fixtures/feature-switches';
import { followSwitch, followWalletApiFeature } from './fixtures/follow-switch';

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
