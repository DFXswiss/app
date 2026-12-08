const mockCall = jest.fn();

jest.mock('@dfx.swiss/react', () => ({ useApi: () => ({ call: mockCall }) }));

import { renderHook } from '@testing-library/react';
import { useFiatBalance } from '../hooks/fiat-balance.hook';

// The SDK client is replaced: this checks which route, method and body each order uses, not the DFX API itself.
describe('useFiatBalance', () => {
  beforeEach(() => {
    mockCall.mockReset();
    mockCall.mockResolvedValue({ id: 1 });
  });

  it('reads the deposit details of a currency', async () => {
    const { result } = renderHook(() => useFiatBalance());

    await expect(result.current.getDeposit('CHF')).resolves.toEqual({ id: 1 });
    expect(mockCall).toHaveBeenCalledWith({ url: 'fiat-balance/deposit?currency=CHF', method: 'GET' });
  });

  it('places buy, sell and payout orders', async () => {
    const { result } = renderHook(() => useFiatBalance());

    await result.current.buy({ currency: 'EUR', amount: 10, assetId: 2 });
    await result.current.sell({ assetId: 2, currency: 'EUR', amount: 0.5 });
    await result.current.payout({ currency: 'EUR', amount: 7.5, bankAccountId: 3 });

    expect(mockCall.mock.calls).toEqual([
      [{ url: 'fiat-balance/buy', method: 'POST', data: { currency: 'EUR', amount: 10, assetId: 2 } }],
      [{ url: 'fiat-balance/sell', method: 'PUT', data: { assetId: 2, currency: 'EUR', amount: 0.5 } }],
      [{ url: 'fiat-balance/payout', method: 'POST', data: { currency: 'EUR', amount: 7.5, bankAccountId: 3 } }],
    ]);
  });

  it('keeps the same functions while the client stays the same', () => {
    const { result, rerender } = renderHook(() => useFiatBalance());
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
  });
});
