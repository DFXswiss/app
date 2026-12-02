import type {
  BreakdownRow,
  Bucket,
  DashboardRequest,
  Granularity,
  PartnerSnapshot,
  ReferenceRate,
  TradeValues,
} from '../../src/partner-wallets/types';

type Scenario = 'filled' | 'empty' | 'suppressed' | 'error';

interface FixtureResponse {
  http: number;
  text: string;
}

export type FixtureResponses = Record<string, FixtureResponse>;

interface SourceValues {
  buy: number;
  sell: number;
  swap: number;
}

interface SourceBreakdownRow {
  name: string;
  blockchain?: string;
  volume: number;
  transactions: number;
}

interface StatisticPayload {
  period: { from: string };
  meta?: { suppressionThreshold?: number };
  totals: {
    volume: { total: number | null };
    transactions: { total: number | null };
    averageTransactionVolume: number | null;
    activeUsers: number | null;
    newUsers: number | null;
  };
  breakdown: {
    assets: SourceBreakdownRow[];
    fiatCurrencies: SourceBreakdownRow[];
    blockchains: SourceBreakdownRow[];
    paymentMethods: SourceBreakdownRow[];
  };
  referral: {
    volume: number | null;
    creditEarned: number | null;
    creditPaid: number | null;
    creditOpen: number | null;
  };
}

interface TimelineBucket {
  date: string;
  suppressed?: boolean;
  volume: SourceValues | null;
  transactions: SourceValues | null;
}

interface TimelinePayload {
  buckets: TimelineBucket[];
}

interface PeriodInput {
  stats: StatisticPayload;
  timeline: TimelinePayload;
}

export type PeriodInputs = Record<string, PeriodInput>;

const FIXTURE_TO = '2026-12-02T11:00:00.000Z';

function fixtureEntry(
  responses: FixtureResponses,
  scenario: Scenario,
  predicate: (path: string) => boolean,
): [string, FixtureResponse] {
  const prefix = `${scenario}:`;
  const entry = Object.entries(responses).find(([key]) => key.startsWith(prefix) && predicate(key.slice(prefix.length)));

  if (!entry) throw new Error(`Missing ${scenario} fixture response`);
  return [entry[0].slice(prefix.length), entry[1]];
}

function jsonResponse<T>(path: string, response: FixtureResponse): T {
  if (response.http >= 400) {
    let message = `Fixture request failed with HTTP ${response.http}`;
    try {
      const body = JSON.parse(response.text) as { message?: string };
      if (body.message) message = body.message;
    } catch {
      // The HTTP status remains the useful error when a fixture is not JSON.
    }
    throw new Error(message);
  }

  try {
    return JSON.parse(response.text) as T;
  } catch (error) {
    throw new Error(`Invalid JSON fixture for ${path}`, { cause: error });
  }
}

function total(values: SourceValues): number {
  return values.buy + values.sell + values.swap;
}

function tradeValues(values: SourceValues | null): TradeValues | null {
  return values ? { ...values, total: total(values) } : null;
}

function inclusiveBucketRange(
  anchor: string,
  granularity: Granularity,
  reportFrom: string,
  reportTo: string,
): Pick<Bucket, 'from' | 'to'> {
  const start = new Date(anchor);
  const end = new Date(anchor);

  if (granularity === 'month') end.setUTCMonth(end.getUTCMonth() + 1);
  else end.setUTCDate(end.getUTCDate() + (granularity === 'week' ? 7 : 1));

  const clampedStart = Math.max(start.getTime(), Date.parse(reportFrom));
  const clampedEnd = Math.min(end.getTime() - 1, Date.parse(reportTo));
  return {
    from: new Date(clampedStart).toISOString(),
    to: new Date(clampedEnd).toISOString(),
  };
}

function buckets(
  rows: TimelineBucket[],
  granularity: Granularity,
  reportFrom: string,
  reportTo: string,
): Bucket[] {
  return rows.map((row) => ({
    ...inclusiveBucketRange(row.date, granularity, reportFrom, reportTo),
    suppressed: row.suppressed,
    volume: tradeValues(row.volume),
    transactions: tradeValues(row.transactions),
  }));
}

function breakdown(rows: SourceBreakdownRow[], asset = false): BreakdownRow[] {
  const totals = new Map<string, BreakdownRow>();

  for (const row of rows) {
    const key = asset && row.blockchain ? `${row.name} (${row.blockchain})` : row.name;
    const current = totals.get(key);
    totals.set(key, {
      key,
      volume: (current?.volume ?? 0) + row.volume,
      transactions: (current?.transactions ?? 0) + row.transactions,
    });
  }

  return [...totals.values()].sort((left, right) => (right.volume ?? 0) - (left.volume ?? 0));
}

function requestedPeriodInput(periodInputs: PeriodInputs, request: DashboardRequest): PeriodInput {
  const values = request as unknown as Record<string, unknown>;
  const periodValue = values.days ?? values.periodDays ?? values.period;
  const nestedDays =
    typeof periodValue === 'object' && periodValue !== null
      ? (periodValue as Record<string, unknown>).days
      : periodValue;
  let days = Number(nestedDays);

  if (!Number.isFinite(days) && typeof values.from === 'string' && typeof values.to === 'string') {
    const span = (Date.parse(values.to) - Date.parse(values.from)) / 86_400_000;
    days = [30, 90, 365].reduce((closest, candidate) =>
      Math.abs(candidate - span) < Math.abs(closest - span) ? candidate : closest,
    );
  }

  const granularity = String(values.granularity ?? values.group ?? '').toLowerCase();
  const key = `${days}/${granularity}`;
  const input = periodInputs[key];
  if (!input) throw new Error(`Missing synthetic period input: ${key}`);
  return input;
}

function snapshot(
  responses: FixtureResponses,
  periodInputs: PeriodInputs,
  scenario: Scenario,
  request: DashboardRequest,
): PartnerSnapshot {
  let statistic: StatisticPayload;
  let timeline: TimelinePayload;

  if (scenario === 'filled') {
    const input = requestedPeriodInput(periodInputs, request);
    statistic = input.stats;
    timeline = input.timeline;
  } else {
    const [statisticPath, statisticResponse] = fixtureEntry(
      responses,
      scenario,
      (path) => path.startsWith('/v1/statistic/partner?') && !path.includes('/timeline?'),
    );
    const [timelinePath, timelineResponse] = fixtureEntry(responses, scenario, (path) =>
      path.startsWith('/v1/statistic/partner/timeline?'),
    );
    statistic = jsonResponse<StatisticPayload>(statisticPath, statisticResponse);
    timeline = jsonResponse<TimelinePayload>(timelinePath, timelineResponse);
  }

  return {
    from: statistic.period.from,
    to: FIXTURE_TO,
    visibilityThreshold: statistic.meta?.suppressionThreshold,
    volume: statistic.totals.volume.total,
    transactions: statistic.totals.transactions.total,
    activeUsers: statistic.totals.activeUsers,
    averageVolume: statistic.totals.averageTransactionVolume,
    newUsers: statistic.totals.newUsers,
    assets: breakdown(statistic.breakdown.assets, true),
    fiat: breakdown(statistic.breakdown.fiatCurrencies),
    blockchains: breakdown(statistic.breakdown.blockchains),
    paymentMethods: breakdown(statistic.breakdown.paymentMethods),
    referral: {
      volume: statistic.referral.volume,
      earned: statistic.referral.creditEarned,
      paid: statistic.referral.creditPaid,
      open: statistic.referral.creditOpen,
    },
    buckets: buckets(timeline.buckets, request.granularity, statistic.period.from, FIXTURE_TO),
  };
}

function referenceRate(responses: FixtureResponses, scenario: Scenario): ReferenceRate {
  const [, response] = fixtureEntry(responses, scenario, (path) => path === '/__partner-preview/fx');
  if (response.http >= 400) throw new Error(`Rate fixture failed with HTTP ${response.http}`);

  const rows = response.text.trim().split('\n').slice(1);
  const rates = new Map(rows.map((row) => {
    const columns = row.split(',');
    return [columns[2], Number(columns[7])] as const;
  }));
  const CHF = rates.get('CHF');
  const USD = rates.get('USD');
  if (!Number.isFinite(CHF) || !Number.isFinite(USD)) throw new Error('Rate fixture lacks CHF or USD');

  return { date: '2026-12-01', CHF: CHF as number, USD: USD as number, source: 'demo' };
}

function abort(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('The operation was aborted', 'AbortError');
}

export function createFixtureProvider(responses: FixtureResponses, periodInputs: PeriodInputs, scenario: Scenario) {
  return {
    async load(request: DashboardRequest, signal: AbortSignal): Promise<PartnerSnapshot> {
      abort(signal);
      const result = snapshot(responses, periodInputs, scenario, request);
      abort(signal);
      return result;
    },
    async getRate(signal: AbortSignal): Promise<ReferenceRate> {
      abort(signal);
      const result = referenceRate(responses, scenario);
      abort(signal);
      return result;
    },
  };
}

export function isScenario(value: string | null): value is Scenario {
  return value === 'filled' || value === 'empty' || value === 'suppressed' || value === 'error';
}
