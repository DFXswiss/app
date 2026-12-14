import type { RouteClaim } from './types';

/** The order page of the EUR and CHF balances (switch fiatBalances, on in test.json). */
const claims: RouteClaim[] = [{ path: '/wallet/fiat-balance', spec: 'fiat-balance.spec.ts' }];

export default claims;
