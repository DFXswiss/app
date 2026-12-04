import type { BuyRouteInfo, TransactionInfo } from 'src/hooks/compliance.hook';
import {
  BUY_CRYPTO_ROUTE_LOCKED_STATUSES,
  BUY_CRYPTO_STOPPED_STATUS,
  canChangeBuyCryptoRoute,
  formatBuyRouteOption,
  getRouteChangeErrorMessage,
  getRouteChangeTargets,
  ROUTE_CHANGE_MAIL_RESET_AML_CHECKS,
  routeChangeResetsMailSendDate,
} from 'src/util/buy-crypto-route-change.util';

const pendingBuyCrypto: TransactionInfo = {
  id: 1,
  uid: 'T-ROUTE-1',
  type: 'BuyCrypto',
  sourceType: 'BankTx',
  buyCryptoId: 11,
  buyCryptoIsComplete: false,
  buyCryptoHasBatch: false,
  buyCryptoHasChargeback: false,
  buyCryptoStatus: 'Created',
  isCompleted: false,
  created: '2026-01-01T00:00:00.000Z',
};

function route(overrides: Partial<BuyRouteInfo> = {}): BuyRouteInfo {
  return {
    id: 21,
    bankUsage: 'AAAA-BBBB-CCCC',
    assetName: 'BTC',
    blockchain: 'Bitcoin',
    volume: 0,
    active: true,
    created: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('canChangeBuyCryptoRoute', () => {
  it('allows a BuyCrypto whose payout has not started', () => {
    expect(canChangeBuyCryptoRoute(pendingBuyCrypto)).toBe(true);
  });

  it('refuses a stopped BuyCrypto, which the change would resume', () => {
    expect(BUY_CRYPTO_STOPPED_STATUS).toBe('Stopped');
    expect(canChangeBuyCryptoRoute({ ...pendingBuyCrypto, buyCryptoStatus: 'Stopped' })).toBe(false);
  });

  it.each(['Created', 'MissingLiquidity', 'PriceInvalid', 'WaitingForLowerFee'])(
    'allows the status %s outside a payout batch',
    (status) => {
      expect(canChangeBuyCryptoRoute({ ...pendingBuyCrypto, buyCryptoStatus: status })).toBe(true);
    },
  );

  it.each(['PendingLiquidity', 'PriceSlippage', 'Created'])(
    'refuses a BuyCrypto in a payout batch with the status %s',
    (status) => {
      expect(canChangeBuyCryptoRoute({ ...pendingBuyCrypto, buyCryptoStatus: status, buyCryptoHasBatch: true })).toBe(
        false,
      );
    },
  );

  it('locks exactly the statuses the API refuses', () => {
    expect(BUY_CRYPTO_ROUTE_LOCKED_STATUSES).toEqual(['Batched', 'ReadyForPayout', 'PayingOut', 'Complete']);
  });

  it.each(BUY_CRYPTO_ROUTE_LOCKED_STATUSES)('refuses the status %s', (status) => {
    expect(canChangeBuyCryptoRoute({ ...pendingBuyCrypto, buyCryptoStatus: status })).toBe(false);
  });

  it.each<[string, Partial<TransactionInfo>]>([
    ['another transaction type', { type: 'BuyFiat' }],
    ['a missing BuyCrypto id', { buyCryptoId: undefined }],
    ['a completed transaction', { isCompleted: true }],
    ['a completed BuyCrypto', { buyCryptoIsComplete: true }],
    ['an unknown completion state', { buyCryptoIsComplete: undefined }],
    ['an unknown batch link', { buyCryptoHasBatch: undefined }],
    ['a released refund', { buyCryptoHasChargeback: true }],
    ['an unknown refund state', { buyCryptoHasChargeback: undefined }],
    ['a missing status', { buyCryptoStatus: undefined }],
  ])('refuses %s', (_label, overrides) => {
    expect(canChangeBuyCryptoRoute({ ...pendingBuyCrypto, ...overrides })).toBe(false);
  });
});

describe('getRouteChangeTargets', () => {
  it('keeps only active routes, in their order', () => {
    const active = route({ id: 1 });
    const inactive = route({ id: 2, active: false });
    const secondActive = route({ id: 3 });

    expect(getRouteChangeTargets([active, inactive, secondActive])).toEqual([active, secondActive]);
  });

  it('returns no routes when the customer data has none', () => {
    expect(getRouteChangeTargets(undefined)).toEqual([]);
  });
});

describe('routeChangeResetsMailSendDate', () => {
  it('names exactly the AML check results the API treats as editable', () => {
    expect(ROUTE_CHANGE_MAIL_RESET_AML_CHECKS).toEqual(['Pending', 'GSheet', 'Fail']);
  });

  it.each(['Pending', 'GSheet', 'Fail'])('says the mail send date is reset for the AML check %s', (amlCheck) => {
    expect(routeChangeResetsMailSendDate({ ...pendingBuyCrypto, amlCheck })).toBe(true);
  });

  it.each<[string, string | undefined]>([
    ['Pass', 'Pass'],
    ['Unnecessary', 'Unnecessary'],
    ['no AML check', undefined],
  ])('does not say so for %s', (_label, amlCheck) => {
    expect(routeChangeResetsMailSendDate({ ...pendingBuyCrypto, amlCheck })).toBe(false);
  });
});

describe('formatBuyRouteOption', () => {
  it('shows id, bank usage, asset and blockchain', () => {
    expect(formatBuyRouteOption(route())).toBe('#21 · AAAA-BBBB-CCCC · BTC (Bitcoin)');
  });
});

describe('getRouteChangeErrorMessage', () => {
  it('reads the message of an Error', () => {
    expect(getRouteChangeErrorMessage(new Error('Cannot update route: UserData mismatch'))).toBe(
      'Cannot update route: UserData mismatch',
    );
  });

  it.each<[string, unknown]>([
    ['undefined', undefined],
    ['an Error without a message', new Error('')],
    ['a value that is not an Error', { message: 'not an Error' }],
  ])('falls back to a generic text for %s', (_label, error) => {
    expect(getRouteChangeErrorMessage(error)).toBe('Route change failed');
  });
});
