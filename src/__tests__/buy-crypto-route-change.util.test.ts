import type { BuyCryptoRouteChangeRefusal, BuyRouteInfo, TransactionInfo } from 'src/hooks/compliance.hook';
import {
  formatBuyRouteOption,
  getCurrentBuyRoute,
  getRouteChangeErrorMessage,
  getRouteChangeRefusalText,
  getRouteChangeTargets,
  isRouteChangeAllowed,
} from 'src/util/buy-crypto-route-change.util';

const pendingBuyCrypto: TransactionInfo = {
  id: 1,
  uid: 'T-ROUTE-1',
  type: 'BuyCrypto',
  sourceType: 'BankTx',
  buyCryptoId: 11,
  buyCryptoBuyId: 21,
  buyCryptoRouteChangeAllowed: true,
  buyCryptoRouteChangeResetsMail: false,
  buyCryptoRouteChangeBuyIds: [23, 22],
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

describe('isRouteChangeAllowed', () => {
  it('follows the API when it allows the change', () => {
    expect(isRouteChangeAllowed(pendingBuyCrypto)).toBe(true);
  });

  it.each<[string, Partial<TransactionInfo>]>([
    ['the API refuses it', { buyCryptoRouteChangeAllowed: false, buyCryptoRouteChangeRefusal: 'Stopped' }],
    ['the API sends no decision (no buy route)', { buyCryptoRouteChangeAllowed: undefined }],
    ['the transaction has no BuyCrypto', { buyCryptoId: undefined }],
  ])('does not allow it when %s', (_label, overrides) => {
    expect(isRouteChangeAllowed({ ...pendingBuyCrypto, ...overrides })).toBe(false);
  });
});

describe('getRouteChangeTargets', () => {
  it('lists exactly the routes the API offers, labelled from the dossier in its order', () => {
    const current = route({ id: 21 });
    const second = route({ id: 22 });
    const third = route({ id: 23 });
    const inactive = route({ id: 24, active: false });

    expect(getRouteChangeTargets(pendingBuyCrypto, [current, second, third, inactive])).toEqual([second, third]);
  });

  it('lists no route when the API offers none', () => {
    expect(getRouteChangeTargets({ ...pendingBuyCrypto, buyCryptoRouteChangeBuyIds: undefined }, [route()])).toEqual(
      [],
    );
  });

  it('lists no route when the dossier carries no buy routes', () => {
    expect(getRouteChangeTargets(pendingBuyCrypto, undefined)).toEqual([]);
  });
});

describe('getCurrentBuyRoute', () => {
  it('finds the current route in the dossier', () => {
    const current = route({ id: 21 });
    expect(getCurrentBuyRoute(pendingBuyCrypto, [route({ id: 22 }), current])).toBe(current);
  });

  it('finds nothing without buy routes or without a current route', () => {
    expect(getCurrentBuyRoute(pendingBuyCrypto, undefined)).toBeUndefined();
    expect(getCurrentBuyRoute({ ...pendingBuyCrypto, buyCryptoBuyId: undefined }, [route()])).toBeUndefined();
  });
});

describe('getRouteChangeRefusalText', () => {
  it.each<[BuyCryptoRouteChangeRefusal, string]>([
    ['PayoutStarted', 'Die Route kann nicht mehr geändert werden: die Auszahlung läuft oder ist abgeschlossen.'],
    ['Stopped', 'Die Route kann nicht mehr geändert werden: die Transaktion ist gestoppt, zuerst fortsetzen.'],
    ['Batched', 'Die Route kann nicht mehr geändert werden: die Transaktion ist einem Auszahlungs-Batch zugeordnet.'],
    [
      'RefundStarted',
      'Die Route kann nicht mehr geändert werden: die Rückerstattung ist ausgelöst oder abgeschlossen.',
    ],
  ])('names the API reason %s', (refusal, text) => {
    expect(getRouteChangeRefusalText(refusal)).toBe(text);
  });

  it.each<[string, BuyCryptoRouteChangeRefusal | undefined]>([
    ['no reason', undefined],
    ['a reason this screen does not know', 'SomethingNew' as BuyCryptoRouteChangeRefusal],
  ])('says it without a reason for %s', (_label, refusal) => {
    expect(getRouteChangeRefusalText(refusal)).toBe('Die Route kann nicht mehr geändert werden.');
  });
});

describe('formatBuyRouteOption', () => {
  it('shows id, bank usage, asset and blockchain', () => {
    expect(formatBuyRouteOption(route())).toBe('#21 · AAAA-BBBB-CCCC · BTC (Bitcoin)');
  });
});

describe('getRouteChangeErrorMessage', () => {
  it('reads the message of an Error', () => {
    expect(getRouteChangeErrorMessage(new Error('Cannot update route: route is not active'))).toBe(
      'Cannot update route: route is not active',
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
