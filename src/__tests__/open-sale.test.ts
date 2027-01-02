import { forgetOpenSale, noteOpenSale, openSaleKey, readOpenSale } from '../util/open-sale';

const LINK = { assetIn: 'BTC', assetOut: 'CHF', amountIn: '0.001' };
const ORDER = {
  id: 2,
  uid: 'uid-2',
  routeId: 7,
  amount: 0.001,
  estimatedAmount: 80,
  asset: { id: 1, name: 'BTC', blockchain: 'Bitcoin' },
  currency: { id: 3, name: 'CHF' },
  depositAddress: 'bcrt1qdeposit',
  beneficiary: { iban: 'CH9300762011623852957' },
  timestamp: '2027-01-02T10:00:00.000Z',
} as never;

beforeEach(() => sessionStorage.clear());

describe('the note of a payment that is or may be out', () => {
  it('keeps the payment of a link, without its deposit address, its IBAN or a time', () => {
    const key = openSaleKey(7, LINK);
    noteOpenSale(key, { order: ORDER, wallet: 'bcrt1qlogin', prepareId: 'p-1', txid: 'tx-1' });
    expect(readOpenSale(key)).toEqual({
      order: {
        id: 2,
        uid: 'uid-2',
        routeId: 7,
        amount: 0.001,
        estimatedAmount: 80,
        asset: { name: 'BTC', blockchain: 'Bitcoin' },
        currency: { name: 'CHF' },
      },
      wallet: 'bcrt1qlogin',
      prepareId: 'p-1',
      txid: 'tx-1',
    });
    const stored = JSON.stringify({ ...sessionStorage });
    for (const secret of ['bcrt1qdeposit', 'CH93', '2027-01-02']) expect(stored).not.toContain(secret);
    expect(localStorage).toHaveLength(0);
  });

  it('holds up neither another sale nor the same link of another account, and ends by itself', () => {
    const key = openSaleKey(7, LINK);
    const other = openSaleKey(7, { ...LINK, amountIn: '0.002' });
    noteOpenSale(key, { order: ORDER });
    expect(readOpenSale(other)).toBeUndefined();
    expect(readOpenSale(openSaleKey(8, LINK))).toBeUndefined();

    noteOpenSale(other, { order: ORDER, sent: true });
    forgetOpenSale(key);
    expect(readOpenSale(key)).toBeUndefined();
    expect(readOpenSale(other)?.sent).toBe(true);
    forgetOpenSale(other);
    forgetOpenSale(other);
    expect(sessionStorage).toHaveLength(0);
  });

  it.each(['null', '"text"', '{"KEY":null}', '{"KEY":{"order":{"id":1}}}', '{'])('takes %s for no note', (stored) => {
    const key = openSaleKey(7, LINK);
    sessionStorage.setItem('dfx.srv.openSales', stored.replace('"KEY"', JSON.stringify(key)));
    expect(readOpenSale(key)).toBeUndefined();
  });
});
