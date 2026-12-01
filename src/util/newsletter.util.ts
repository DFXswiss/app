import { NewsletterOpensOverTimeEntry, NewsletterStatus } from 'src/dto/newsletter.dto';

// English text of a status, also its translation key in screens/newsletter
export const NEWSLETTER_STATUS_LABELS: Record<NewsletterStatus, string> = {
  NotStarted: 'Not started',
  Running: 'Running',
  Stopped: 'Stopped',
  Completed: 'Completed',
};

// Hours after the send that the opens-over-time list shows one by one; every later hour is summed into one row.
export const OPENS_HOURS_SHOWN = 12;

export const NO_VALUE = '–';

// A rate of the API is a factor 0..1, or null when there is nothing to divide by.
export function formatRate(rate: number | null): string {
  return rate === null ? NO_VALUE : `${(rate * 100).toFixed(1)}%`;
}

export interface OpensOverTimeBuckets {
  hours: NewsletterOpensOverTimeEntry[];
  // sum of the hours from OPENS_HOURS_SHOWN on; undefined when no open came that late
  later?: number;
}

export function bucketOpensOverTime(overTime: NewsletterOpensOverTimeEntry[]): OpensOverTimeBuckets {
  const lastHour = overTime.reduce((max, entry) => Math.max(max, entry.hour), -1);
  const opensIn = (matches: (hour: number) => boolean) =>
    overTime.filter((entry) => matches(entry.hour)).reduce((sum, entry) => sum + entry.uniqueOpens, 0);

  const hours = Array.from({ length: Math.min(lastHour + 1, OPENS_HOURS_SHOWN) }, (_, hour) => ({
    hour,
    uniqueOpens: opensIn((h) => h === hour),
  }));
  const later = lastHour >= OPENS_HOURS_SHOWN ? opensIn((h) => h >= OPENS_HOURS_SHOWN) : undefined;

  return { hours, later };
}
