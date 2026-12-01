const mockCall = jest.fn();
jest.mock('@dfx.swiss/react', () => ({
  useApi: () => ({ call: mockCall }),
}));

import { renderHook } from '@testing-library/react';
import { useMailPreference } from 'src/hooks/mail-preference.hook';

describe('useMailPreference', () => {
  beforeEach(() => {
    mockCall.mockReset();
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

  it('keeps the same functions between renders', () => {
    const { result, rerender } = renderHook(() => useMailPreference());
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
  });
});
