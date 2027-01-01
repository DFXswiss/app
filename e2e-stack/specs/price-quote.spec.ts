/**
 * The public price quote of a buy: 100 CHF to BTC on Bitcoin through PUT /v1/buy/quote, without an account.
 *
 * Covered: the API names the CHF currency and the BTC asset in its public lists (GET /v1/fiat, GET /v1/asset), and
 * the quote for 100 CHF is valid (HTTP 200, `isValid` true, no error) for exactly that amount, with a positive
 * estimated amount, a positive exchange rate and fees below the amount.
 *
 * How plausibility is judged, without an outside price source (the test stack prices from synthetic data, so no
 * market value is asserted):
 * - a wide fixed band: the exchange rate and the rate the quote implies (amount / estimatedAmount) are between
 *   1,000 and 10,000,000 CHF per BTC;
 * - consistency: fees never make a buyer get more than the exchange rate gives, so the implied rate is at least the
 *   exchange rate (0.5 % slack for the rounding of the estimated amount) and at most twice it (fees are below half
 *   of a 100 CHF buy).
 *
 * It may not be switched on for dev, stg or prd until the owner decides: PUT /v1/buy/quote is public, but it
 * is no pure read: it can start a background price refresh on the API that stores the price and, rarely, sends a
 * monitoring mail (docs/test-environments.md, "When a test may run on dev, stg or prd"). No list of
 * allowed-requests.json names it (stg: reads only; prd: besides them only the sign-in of the test customer; dev: only
 * the writes of its writing tests), so the request guard would stop the quote there.
 * Its code path in the run mode is proven against the local stand-in (test-environments.unit.spec.ts), whose test-only
 * list allows the quote.
 *
 * Owns no route: it calls the API only.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import { expect, runEnvironment, test } from './fixtures/environment';

interface Fiat {
  id: number;
  name: string;
  buyable?: boolean;
}

interface Asset {
  id: number;
  name: string;
  blockchain: string;
  buyable?: boolean;
}

interface Quote {
  amount: number;
  estimatedAmount: number;
  exchangeRate: number;
  fees?: { total?: number };
  isValid: boolean;
  error?: string;
}

const AMOUNT = 100;
const BAND = { min: 1_000, max: 10_000_000 };

test.describe('Price quote', () => {
  test('100 CHF to BTC: a valid quote at a plausible price', async ({ request }) => {
    const api = runEnvironment().apiUrl;

    const fiatResponse = await request.get(`${api}/v1/fiat`);
    expect(fiatResponse.status(), 'GET /v1/fiat').toBe(200);
    const chf = ((await fiatResponse.json()) as Fiat[]).find((fiat) => fiat.name === 'CHF');
    expect(chf, 'CHF in GET /v1/fiat').toBeDefined();

    const assetResponse = await request.get(`${api}/v1/asset`);
    expect(assetResponse.status(), 'GET /v1/asset').toBe(200);
    const btc = ((await assetResponse.json()) as Asset[]).find(
      (asset) => asset.name === 'BTC' && asset.blockchain === 'Bitcoin' && asset.buyable !== false,
    );
    expect(btc, 'a buyable BTC on Bitcoin in GET /v1/asset').toBeDefined();

    const quoteResponse = await request.put(`${api}/v1/buy/quote`, {
      data: { currency: { id: chf?.id }, asset: { id: btc?.id }, amount: AMOUNT },
    });
    expect(quoteResponse.status(), `PUT /v1/buy/quote: ${await quoteResponse.text()}`).toBe(200);
    const quote = (await quoteResponse.json()) as Quote;

    expect(quote.isValid, `the quote is valid (error ${quote.error ?? 'none'})`).toBe(true);
    expect(quote.error ?? null).toBeNull();
    expect(quote.amount).toBe(AMOUNT);
    expect(quote.estimatedAmount).toBeGreaterThan(0);
    expect(quote.exchangeRate).toBeGreaterThan(0);
    const fees = quote.fees?.total ?? 0;
    expect(fees, 'fees.total').toBeGreaterThanOrEqual(0);
    expect(fees, 'fees.total below the amount').toBeLessThan(AMOUNT);

    const implied = AMOUNT / quote.estimatedAmount;
    for (const [name, rate] of [
      ['exchange rate', quote.exchangeRate],
      ['implied rate', implied],
    ] as const) {
      expect(rate, `${name} at least ${BAND.min} CHF per BTC`).toBeGreaterThanOrEqual(BAND.min);
      expect(rate, `${name} at most ${BAND.max} CHF per BTC`).toBeLessThanOrEqual(BAND.max);
    }
    expect(implied, 'fees never give more BTC than the exchange rate').toBeGreaterThanOrEqual(
      quote.exchangeRate * 0.995,
    );
    expect(implied, 'fees below half of the amount').toBeLessThanOrEqual(quote.exchangeRate * 2);
  });
});
