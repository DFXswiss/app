import { useMemo } from 'react';
import { NewsletterAnalytics, NewsletterInfo, NewsletterListEntry, NewsletterPreflight } from 'src/dto/newsletter.dto';
import { useGuardedApi } from './guarded-api.hook';

// Admin newsletter endpoints. The SDK (@dfx.swiss/react) has no newsletter client, so the calls go through the
// guarded staff call like the other dashboard hooks.
export function useNewsletter() {
  const { call } = useGuardedApi();

  function path(key: string, suffix = ''): string {
    return `newsletter/${encodeURIComponent(key)}${suffix}`;
  }

  async function getNewsletters(): Promise<NewsletterListEntry[]> {
    return call<NewsletterListEntry[]>({ url: 'newsletter', method: 'GET' });
  }

  async function getNewsletter(key: string): Promise<NewsletterInfo> {
    return call<NewsletterInfo>({ url: path(key), method: 'GET' });
  }

  async function getPreflight(key: string): Promise<NewsletterPreflight> {
    return call<NewsletterPreflight>({ url: path(key, '/preflight'), method: 'GET' });
  }

  async function getAnalytics(key: string): Promise<NewsletterAnalytics> {
    return call<NewsletterAnalytics>({ url: path(key, '/analytics'), method: 'GET' });
  }

  return useMemo(() => ({ getNewsletters, getNewsletter, getPreflight, getAnalytics }), [call]);
}
