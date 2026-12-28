import type { RouteClaim } from './types';

/** The order page of the EUR and CHF balances (no app switch; the DFX API's switch FiatBalance decides). */
const claims: RouteClaim[] = [{ path: '/wallet/fiat-balance', spec: 'fiat-balance.spec.ts' }];

export default claims;
