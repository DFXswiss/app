// Unit tests for usePartnerCustomers: the requests of the partner overview and the stable function identities.

import { renderHook } from '@testing-library/react';

const mockCall = jest.fn();

jest.mock('src/hooks/guarded-api.hook', () => ({
  useGuardedApi: () => ({ call: mockCall }),
}));

import { usePartnerCustomers } from 'src/hooks/partner-customer.hook';

describe('usePartnerCustomers', () => {
  beforeEach(() => {
    // react-scripts sets resetMocks:true, which wipes implementations before each test
    mockCall.mockReset();
  });

  it('getCustomers GETs partner/customers with the page and returns the answer', async () => {
    const page = { total: 0, customers: [] };
    mockCall.mockResolvedValue(page);

    const { result } = renderHook(() => usePartnerCustomers());
    await expect(result.current.getCustomers(20, 10)).resolves.toBe(page);

    expect(mockCall).toHaveBeenCalledTimes(1);
    expect(mockCall).toHaveBeenCalledWith({ url: 'partner/customers?skip=20&take=10', method: 'GET' });
  });

  it('getCustomer GETs partner/customer with the encoded address', async () => {
    const detail = { address: '0xabc/def?ghi', transactions: [], commissions: [] };
    mockCall.mockResolvedValue(detail);

    const { result } = renderHook(() => usePartnerCustomers());
    await expect(result.current.getCustomer('0xabc/def?ghi')).resolves.toBe(detail);

    expect(mockCall).toHaveBeenCalledWith({ url: 'partner/customer?address=0xabc%2Fdef%3Fghi', method: 'GET' });
  });

  it('getCommission GETs partner/commission', async () => {
    const summary = { totalChf: 1, completeChf: 1, openChf: 0, failedChf: 0, openCreditEur: 0, commissions: [] };
    mockCall.mockResolvedValue(summary);

    const { result } = renderHook(() => usePartnerCustomers());
    await expect(result.current.getCommission()).resolves.toBe(summary);

    expect(mockCall).toHaveBeenCalledWith({ url: 'partner/commission', method: 'GET' });
  });

  it('getCustomer GETs a page of the buys and commissions of the customer', async () => {
    mockCall.mockResolvedValue({});

    const { result } = renderHook(() => usePartnerCustomers());
    await result.current.getCustomer('0xabc', { transactionSkip: 100, commissionSkip: 30, take: 100 });

    expect(mockCall).toHaveBeenCalledWith({
      url: 'partner/customer?address=0xabc&transactionSkip=100&commissionSkip=30&take=100',
      method: 'GET',
    });
  });

  it('getCommission GETs a page of the commissions', async () => {
    mockCall.mockResolvedValue({});

    const { result } = renderHook(() => usePartnerCustomers());
    await result.current.getCommission({ skip: 100, take: 100 });

    expect(mockCall).toHaveBeenCalledWith({ url: 'partner/commission?skip=100&take=100', method: 'GET' });
  });

  it('keeps the same function identities across re-renders while the api call is stable', () => {
    const { result, rerender } = renderHook(() => usePartnerCustomers());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});
