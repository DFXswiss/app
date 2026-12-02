import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  createFixtureProvider,
  isScenario,
  type FixtureResponses,
  type PeriodInputs,
} from './fixture.ts';

const rawFixtureResponses = JSON.parse(
  await readFile(new URL('./fixture-responses.json', import.meta.url), 'utf8'),
) as FixtureResponses;
const rawPeriodInputs = JSON.parse(
  await readFile(new URL('./period-inputs.json', import.meta.url), 'utf8'),
) as PeriodInputs;

const request = { period: 30, granularity: 'day' } as const;

function cloneResponses(): FixtureResponses {
  return structuredClone(rawFixtureResponses);
}

function clonePeriodInputs(): PeriodInputs {
  return structuredClone(rawPeriodInputs);
}

function responseKey(
  responses: FixtureResponses,
  scenario: string,
  predicate: (path: string) => boolean,
): string {
  const prefix = `${scenario}:`;
  const key = Object.keys(responses).find((candidate) =>
    candidate.startsWith(prefix) ? predicate(candidate.slice(prefix.length)) : false,
  );
  assert.ok(key, `Expected a committed ${scenario} fixture entry`);
  return key;
}

function statisticKey(responses: FixtureResponses, scenario = 'empty'): string {
  return responseKey(
    responses,
    scenario,
    (path) => path.startsWith('/v1/statistic/partner?') && !path.includes('/timeline?'),
  );
}

function timelineKey(responses: FixtureResponses, scenario = 'empty'): string {
  return responseKey(responses, scenario, (path) => path.startsWith('/v1/statistic/partner/timeline?'));
}

function rateKey(responses: FixtureResponses, scenario = 'filled'): string {
  return responseKey(responses, scenario, (path) => path === '/__partner-preview/fx');
}

async function assertError(promise: Promise<unknown>, message: string, name = 'Error'): Promise<void> {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error && typeof error === 'object');
    assert.equal((error as Error).name, name);
    assert.equal((error as Error).message, message);
    return true;
  });
}

function rateCsv(CHF?: string, USD?: string): string {
  const rows = ['KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE'];
  if (CHF !== undefined) rows.push(`EXR.D.CHF.EUR.SP00.A,D,CHF,EUR,SP00,A,2026-12-01,${CHF}`);
  if (USD !== undefined) rows.push(`EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-12-01,${USD}`);
  return `${rows.join('\n')}\n`;
}

test('loads the committed filled, empty and suppressed fixture baselines', async () => {
  const filled = createFixtureProvider(rawFixtureResponses, rawPeriodInputs, 'filled');
  const day = await filled.load(request, new AbortController().signal);
  const week = await filled.load({ period: 30, granularity: 'week' }, new AbortController().signal);
  const month = await filled.load({ period: 30, granularity: 'month' }, new AbortController().signal);

  assert.equal(day.from, '2026-11-03T00:00:00.000Z');
  assert.equal(day.to, '2026-12-02T11:00:00.000Z');
  assert.equal(day.volume, 201337);
  assert.equal(day.transactions, 1642);
  assert.deepEqual(day.assets[0], { key: 'BTC (Bitcoin)', volume: 110029, transactions: 687 });
  assert.equal(day.buckets.length, 30);
  assert.deepEqual(day.buckets[0].volume, { buy: 5300, sell: 580, swap: 172, total: 6052 });
  assert.equal(week.buckets.length, 5);
  assert.equal(week.buckets[0].from, '2026-11-03T00:00:00.000Z');
  assert.equal(week.buckets.at(-1)?.to, '2026-12-02T11:00:00.000Z');
  assert.equal(month.buckets.length, 2);

  assert.deepEqual(await filled.getRate(new AbortController().signal), {
    date: '2026-12-01',
    CHF: 0.92,
    USD: 1.1,
    source: 'demo',
  });

  const empty = await createFixtureProvider(rawFixtureResponses, rawPeriodInputs, 'empty').load(
    request,
    new AbortController().signal,
  );
  assert.equal(empty.volume, 0);
  assert.equal(empty.transactions, 0);
  assert.deepEqual(empty.assets, []);
  assert.deepEqual(empty.buckets, []);

  const suppressed = await createFixtureProvider(rawFixtureResponses, rawPeriodInputs, 'suppressed').load(
    { period: 30, granularity: 'week' },
    new AbortController().signal,
  );
  assert.equal(suppressed.visibilityThreshold, 5);
  assert.deepEqual(suppressed.buckets[0], {
    from: '2026-11-03T00:00:00.000Z',
    to: '2026-11-08T23:59:59.999Z',
    suppressed: true,
    volume: null,
    transactions: null,
  });
  assert.equal(suppressed.buckets[1].suppressed, undefined);
  assert.ok(suppressed.buckets[1].volume);
  assert.ok(suppressed.buckets[1].transactions);
});

test('reports the committed JSON HTTP error message', async () => {
  const provider = createFixtureProvider(rawFixtureResponses, rawPeriodInputs, 'error');
  await assertError(provider.load(request, new AbortController().signal), 'Local preview error state');
});

test('requires statistic, timeline and rate fixture entries', async () => {
  const missingStatistic = cloneResponses();
  delete missingStatistic[statisticKey(missingStatistic)];
  await assertError(
    createFixtureProvider(missingStatistic, rawPeriodInputs, 'empty').load(
      request,
      new AbortController().signal,
    ),
    'Missing empty fixture response',
  );

  const missingTimeline = cloneResponses();
  delete missingTimeline[timelineKey(missingTimeline)];
  await assertError(
    createFixtureProvider(missingTimeline, rawPeriodInputs, 'empty').load(request, new AbortController().signal),
    'Missing empty fixture response',
  );

  const missingRate = cloneResponses();
  delete missingRate[rateKey(missingRate)];
  await assertError(
    createFixtureProvider(missingRate, rawPeriodInputs, 'filled').getRate(new AbortController().signal),
    'Missing filled fixture response',
  );
});

test('reports HTTP error messages and status fallbacks explicitly', async () => {
  const bodyMessage = cloneResponses();
  bodyMessage[statisticKey(bodyMessage)] = { http: 422, text: '{"message":"Synthetic refusal"}' };
  await assertError(
    createFixtureProvider(bodyMessage, rawPeriodInputs, 'empty').load(request, new AbortController().signal),
    'Synthetic refusal',
  );

  const jsonFallback = cloneResponses();
  jsonFallback[statisticKey(jsonFallback)] = { http: 418, text: '{"statusCode":418}' };
  await assertError(
    createFixtureProvider(jsonFallback, rawPeriodInputs, 'empty').load(request, new AbortController().signal),
    'Fixture request failed with HTTP 418',
  );

  const plainFallback = cloneResponses();
  plainFallback[statisticKey(plainFallback)] = { http: 503, text: 'Service unavailable' };
  await assertError(
    createFixtureProvider(plainFallback, rawPeriodInputs, 'empty').load(request, new AbortController().signal),
    'Fixture request failed with HTTP 503',
  );
});

test('rejects malformed success JSON with the fixture path', async () => {
  const responses = cloneResponses();
  const key = statisticKey(responses);
  responses[key] = { http: 200, text: '{not-json' };
  await assertError(
    createFixtureProvider(responses, rawPeriodInputs, 'empty').load(request, new AbortController().signal),
    `Invalid JSON fixture for ${key.slice('empty:'.length)}`,
  );
});

test('requires the requested synthetic period input', async () => {
  const periodInputs = clonePeriodInputs();
  delete periodInputs['30/day'];
  await assertError(
    createFixtureProvider(rawFixtureResponses, periodInputs, 'filled').load(request, new AbortController().signal),
    'Missing synthetic period input: 30/day',
  );
});

test('suppresses incomplete and non-finite synthetic bucket inputs', async () => {
  const incompleteResponses = cloneResponses();
  const incompleteKey = timelineKey(incompleteResponses, 'suppressed');
  const incompleteTimeline = JSON.parse(incompleteResponses[incompleteKey].text);
  incompleteTimeline.buckets = incompleteTimeline.buckets.filter(
    (bucket: { date: string }) => bucket.date !== '2026-11-10T00:00:00.000Z',
  );
  incompleteResponses[incompleteKey].text = JSON.stringify(incompleteTimeline);
  const incomplete = await createFixtureProvider(incompleteResponses, rawPeriodInputs, 'suppressed').load(
    { period: 30, granularity: 'week' },
    new AbortController().signal,
  );
  assert.equal(incomplete.buckets[1].suppressed, true);
  assert.equal(incomplete.buckets[1].volume, null);
  assert.equal(incomplete.buckets[1].transactions, null);

  const nonFiniteResponses = cloneResponses();
  const nonFiniteKey = timelineKey(nonFiniteResponses, 'suppressed');
  const nonFiniteTimeline = JSON.parse(nonFiniteResponses[nonFiniteKey].text);
  const affected = nonFiniteTimeline.buckets.find(
    (bucket: { date: string }) => bucket.date === '2026-11-10T00:00:00.000Z',
  );
  assert.ok(affected);
  affected.volume.buy = 'not-finite';
  nonFiniteResponses[nonFiniteKey].text = JSON.stringify(nonFiniteTimeline);
  const nonFinite = await createFixtureProvider(nonFiniteResponses, rawPeriodInputs, 'suppressed').load(
    { period: 30, granularity: 'week' },
    new AbortController().signal,
  );
  assert.equal(nonFinite.buckets[1].suppressed, true);
  assert.equal(nonFinite.buckets[1].volume, null);
  assert.equal(nonFinite.buckets[1].transactions, null);
});

test('rejects a synthetic anchor genuinely beyond the report range', async () => {
  const periodInputs = clonePeriodInputs();
  periodInputs['30/week'].timeline.buckets[0].date = '2026-12-03T00:00:00.000Z';
  await assertError(
    createFixtureProvider(rawFixtureResponses, periodInputs, 'suppressed').load(
      { period: 30, granularity: 'week' },
      new AbortController().signal,
    ),
    'Synthetic week anchor falls outside the report range',
  );
});

test('rejects missing and non-finite CHF and USD rate rows', async (context) => {
  for (const [label, CHF, USD] of [
    ['missing CHF', undefined, '1.10'],
    ['missing USD', '0.92', undefined],
    ['non-finite CHF', 'not-a-number', '1.10'],
    ['non-finite USD', '0.92', 'Infinity'],
  ] as const) {
    await context.test(label, async () => {
      const responses = cloneResponses();
      responses[rateKey(responses)].text = rateCsv(CHF, USD);
      await assertError(
        createFixtureProvider(responses, rawPeriodInputs, 'filled').getRate(new AbortController().signal),
        'Rate fixture lacks CHF or USD',
      );
    });
  }
});

test('rejects a non-success rate response', async () => {
  const responses = cloneResponses();
  responses[rateKey(responses)] = { http: 502, text: 'Bad gateway' };
  await assertError(
    createFixtureProvider(responses, rawPeriodInputs, 'filled').getRate(new AbortController().signal),
    'Rate fixture failed with HTTP 502',
  );
});

test('rejects pre-aborted statistic and rate requests before reading fixtures', async () => {
  const provider = createFixtureProvider({}, {}, 'filled');
  const controller = new AbortController();
  controller.abort();

  await assertError(provider.load(request, controller.signal), 'The operation was aborted', 'AbortError');
  await assertError(provider.getRate(controller.signal), 'The operation was aborted', 'AbortError');
});

test('recognizes only the four fixture scenarios', () => {
  for (const scenario of ['filled', 'empty', 'suppressed', 'error']) assert.equal(isScenario(scenario), true);
  for (const value of [null, '', 'pending', 'Filled']) assert.equal(isScenario(value), false);
});
