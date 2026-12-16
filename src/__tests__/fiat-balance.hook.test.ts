const mockCall = jest.fn();

jest.mock('@dfx.swiss/react', () => ({ useApi: () => ({ call: mockCall }) }));

import { renderHook } from '@testing-library/react';
import { webcrypto } from 'crypto';
import { IDEMPOTENCY_KEY_HEADER, newIdempotencyKey, useFiatBalance } from '../hooks/fiat-balance.hook';

// jsdom has no Web Crypto; the browser's random source is Node's here.
Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });

// The SDK client is replaced: this checks which route, method and body each order uses, not the DFX API itself.
describe('useFiatBalance', () => {
  beforeEach(() => {
    mockCall.mockReset();
    mockCall.mockResolvedValue({ id: 1 });
  });

  it('reads the deposit details of a currency', async () => {
    const { result } = renderHook(() => useFiatBalance());

    await expect(result.current.getDeposit('CHF')).resolves.toEqual({ id: 1 });
    expect(mockCall).toHaveBeenCalledWith({ url: 'fiatBalance/deposit?currency=CHF', method: 'GET' });
  });

  it('places buy and payout orders with their Idempotency-Key and a sale without one', async () => {
    const { result } = renderHook(() => useFiatBalance());

    await result.current.buy({ currency: 'EUR', amount: 10, assetId: 2 }, 'buy-key-0123456789ab');
    await result.current.sell({ assetId: 2, currency: 'EUR', amount: 0.5 });
    await result.current.payout({ currency: 'EUR', amount: 7.5, bankAccountId: 3 }, 'payout-key-0123456789');

    expect(mockCall.mock.calls).toEqual([
      [
        {
          url: 'fiatBalance/buy',
          method: 'POST',
          data: { currency: 'EUR', amount: 10, assetId: 2 },
          headers: { 'Idempotency-Key': 'buy-key-0123456789ab' },
        },
      ],
      [{ url: 'fiatBalance/sell', method: 'PUT', data: { assetId: 2, currency: 'EUR', amount: 0.5 } }],
      [
        {
          url: 'fiatBalance/payout',
          method: 'POST',
          data: { currency: 'EUR', amount: 7.5, bankAccountId: 3 },
          headers: { 'Idempotency-Key': 'payout-key-0123456789' },
        },
      ],
    ]);
    expect(IDEMPOTENCY_KEY_HEADER).toBe('Idempotency-Key');
  });

  it('makes a new key in the format the API accepts for every order', () => {
    const keys = Array.from({ length: 50 }, () => newIdempotencyKey());

    for (const key of keys) expect(key).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('keeps the same functions while the client stays the same', () => {
    const { result, rerender } = renderHook(() => useFiatBalance());
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
  });
});
