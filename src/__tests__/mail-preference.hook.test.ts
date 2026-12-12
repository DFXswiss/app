let mockCall = jest.fn();
jest.mock('@dfx.swiss/react', () => ({
  useApi: () => ({ call: mockCall }),
}));

import { renderHook } from '@testing-library/react';
import { useMailPreference } from 'src/hooks/mail-preference.hook';

describe('useMailPreference', () => {
  beforeEach(() => {
    mockCall = jest.fn();
  });

  it('reads the preference of the account', async () => {
    mockCall.mockResolvedValue({ optionalMails: true });
    const { result } = renderHook(() => useMailPreference());

    await expect(result.current.getMailPreference()).resolves.toEqual({ optionalMails: true });
    expect(mockCall).toHaveBeenCalledWith({ url: 'mailPreference', method: 'GET' });
  });

  it.each([true, false])('stores optionalMails = %p', async (optionalMails: boolean) => {
    mockCall.mockResolvedValue({ optionalMails });
    const { result } = renderHook(() => useMailPreference());

    await expect(result.current.setMailPreference(optionalMails)).resolves.toEqual({ optionalMails });
    expect(mockCall).toHaveBeenCalledWith({ url: 'mailPreference', method: 'PUT', data: { optionalMails } });
  });

  it('keeps the same functions between renders while the API client stays the same', () => {
    const { result, rerender } = renderHook(() => useMailPreference());
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
  });

  it('uses a new API client after it changed', async () => {
    const firstCall = mockCall;
    const { result, rerender } = renderHook(() => useMailPreference());
    const first = result.current;

    const secondCall = jest.fn().mockResolvedValue({ optionalMails: false });
    mockCall = secondCall;
    rerender();

    expect(result.current).not.toBe(first);
    await expect(result.current.getMailPreference()).resolves.toEqual({ optionalMails: false });
    await result.current.setMailPreference(true);
    expect(secondCall).toHaveBeenCalledWith({ url: 'mailPreference', method: 'GET' });
    expect(secondCall).toHaveBeenCalledWith({ url: 'mailPreference', method: 'PUT', data: { optionalMails: true } });
    expect(firstCall).not.toHaveBeenCalled();
  });
});
