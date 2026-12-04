import type { ClientPayment } from '@dfx.swiss/react';
import type { PartnerDashboardControllerProps } from '../../src/partner-wallets/partner-dashboard-controller';
import type { LoadedPartnerPayments, Period } from '../../src/partner-wallets/types';

const DAY_MS = 86_400_000;

export type Scenario = 'filled' | 'empty' | 'empty-chart' | 'error';
export type SignInState =
  | 'signed-out'
  | 'signing-in'
  | 'no-wallet'
  | 'not-registered'
  | 'signature-rejected'
  | 'sign-in-failed'
  | 'session-expired';

export interface FixtureData {
  now: string;
  filled: ClientPayment[];
  empty: ClientPayment[];
  error: { message: string };
}

export interface FixtureProvider {
  now: () => Date;
  loadPayments: (period: Period, signal: AbortSignal) => Promise<LoadedPartnerPayments>;
}

export interface SignInFixture {
  wallet: PartnerDashboardControllerProps['wallet'];
  getCompanyChallenge: PartnerDashboardControllerProps['getCompanyChallenge'];
  getPayments: PartnerDashboardControllerProps['getPayments'];
  signInCompany: PartnerDashboardControllerProps['signInCompany'];
}

export function isScenario(value: string | null): value is Scenario {
  return value === 'filled' || value === 'empty' || value === 'empty-chart' || value === 'error';
}

export function isSignInState(value: string | null): value is SignInState {
  return (
    value === 'signed-out' ||
    value === 'signing-in' ||
    value === 'no-wallet' ||
    value === 'not-registered' ||
    value === 'signature-rejected' ||
    value === 'sign-in-failed' ||
    value === 'session-expired'
  );
}

function abort(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
}

export function createFixtureProvider(data: FixtureData, scenario: Scenario): FixtureProvider {
  return {
    now: () => new Date(data.now),
    async loadPayments(period: Period, signal: AbortSignal): Promise<LoadedPartnerPayments> {
      abort(signal);
      if (scenario === 'error') throw new Error(data.error.message);
      const payments =
        scenario === 'empty-chart'
          ? structuredClone(data.filled.filter(({ type }) => type === 'Swap'))
          : structuredClone(data[scenario]);
      const to = new Date(data.now);
      const from = new Date(
        Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate()) - (period - 1) * DAY_MS,
      );
      return { payments, from, to };
    },
  };
}

function fixtureToken(): string {
  const payload = btoa(JSON.stringify({ role: 'ClientCompany' }))
    .replace(/\+/gu, '-')
    .replace(/\//gu, '_');
  return `fixture.${payload.replace(/=+$/gu, '')}.signature`;
}

function pending<T>(): Promise<T> {
  return new Promise(() => undefined);
}

export function createSignInFixture(data: FixtureData, state: SignInState): SignInFixture {
  const payments = createFixtureProvider(data, 'filled');
  return {
    wallet: {
      isInstalled: () => state !== 'no-wallet',
      requestAccount: () => Promise.resolve('0xFixtureCompany'),
      sign: () =>
        state === 'signing-in'
          ? pending<string>()
          : state === 'signature-rejected'
            ? Promise.reject({ code: 4001, message: 'User rejected the request.' })
            : Promise.resolve('0xFixtureSignature'),
    },
    getCompanyChallenge: () =>
      state === 'not-registered'
        ? Promise.reject({ statusCode: 400, message: 'Wallet not found/invalid' })
        : Promise.resolve('fixture challenge'),
    signInCompany: () =>
      state === 'sign-in-failed'
        ? Promise.reject(new Error('Fixture sign-in failure'))
        : Promise.resolve({ accessToken: fixtureToken() }),
    getPayments: async () => {
      if (state === 'session-expired') {
        throw Object.assign(new Error('Fixture session expired'), { statusCode: 401 });
      }
      return (await payments.loadPayments(30, new AbortController().signal)).payments;
    },
  };
}
