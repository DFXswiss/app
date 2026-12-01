const mockCall = jest.fn();
jest.mock('src/hooks/guarded-api.hook', () => ({
  useGuardedApi: () => ({ call: mockCall }),
}));

import { renderHook } from '@testing-library/react';
import { useNewsletter } from 'src/hooks/newsletter.hook';

describe('useNewsletter', () => {
  beforeEach(() => {
    mockCall.mockReset();
    mockCall.mockResolvedValue('response');
  });

  it('lists the newsletters', async () => {
    const { result } = renderHook(() => useNewsletter());

    await expect(result.current.getNewsletters()).resolves.toBe('response');
    expect(mockCall).toHaveBeenCalledWith({ url: 'newsletter', method: 'GET' });
  });

  it.each([
    ['getNewsletter', 'newsletter/news-1'],
    ['getPreflight', 'newsletter/news-1/preflight'],
    ['getAnalytics', 'newsletter/news-1/analytics'],
  ] as const)('%s reads %s', async (method: 'getNewsletter' | 'getPreflight' | 'getAnalytics', url: string) => {
    const { result } = renderHook(() => useNewsletter());

    await expect(result.current[method]('news-1')).resolves.toBe('response');
    expect(mockCall).toHaveBeenCalledWith({ url, method: 'GET' });
  });

  it('encodes the key into one path segment', async () => {
    const { result } = renderHook(() => useNewsletter());

    await result.current.getAnalytics('a/b?c');

    expect(mockCall).toHaveBeenCalledWith({ url: 'newsletter/a%2Fb%3Fc/analytics', method: 'GET' });
  });

  it('keeps the same functions between renders', () => {
    const { result, rerender } = renderHook(() => useNewsletter());
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
  });
});
