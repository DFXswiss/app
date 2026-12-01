// Responses of the admin newsletter endpoints (GET /v1/newsletter…). Rates are factors between 0 and 1, or null
// when the denominator is 0.

export type NewsletterStatus = 'NotStarted' | 'Running' | 'Stopped' | 'Completed';

export interface NewsletterListEntry {
  key: string;
  status: NewsletterStatus;
}

export interface NewsletterRecipientCounts {
  total: number;
  pending: number;
  sending: number;
  sent: number;
  failed: number;
  skipped: number;
}

export interface NewsletterInfo {
  key: string;
  status: NewsletterStatus;
  mailsPerMinute?: number;
  remainingLimit?: number;
  recipients: NewsletterRecipientCounts;
}

export interface NewsletterPreflight {
  addresses: number;
  hardBounced: number;
  unsubscribed: number;
  invalidAddress: number;
  // addresses whose account unsubscribed from all optional e-mails; excluded from the send
  optedOut: number;
  recipients: number;
  // a legally required notice goes out regardless of unsubscribes and opt-outs
  requiredNotice: boolean;
  consentStored: boolean;
  withoutConsent: number | null;
}

export interface NewsletterOpensOverTimeEntry {
  hour: number;
  uniqueOpens: number;
}

export interface NewsletterLinkAnalytics {
  url: string;
  label: string;
  total: number;
  unique: number;
  clickToOpenRate: number | null;
}

export interface NewsletterAnalytics {
  key: string;
  firstSentAt: string | null;
  lastSentAt: string | null;
  aggregatedAt: string | null;
  delivery: {
    measured: boolean;
    sent: number;
    delivered: number;
    deliveryRate: number | null;
    softBounces: number;
    hardBounces: number;
    bounceRate: number | null;
    pending: number;
  };
  opens: {
    unique: number;
    total: number;
    openRate: number | null;
    uniqueByClient: { human: number; appleProxy: number; googleProxy: number; otherProxy: number };
    overTime: NewsletterOpensOverTimeEntry[];
  };
  clicks: {
    unique: number;
    total: number;
    clickToOpenRate: number | null;
    links: NewsletterLinkAnalytics[];
  };
  unsubscribes: { count: number; rate: number | null };
  // recipients that clicked "Unsubscribe from all emails" in this newsletter, counted apart from unsubscribes
  optionalMailOptOuts: { count: number; rate: number | null };
  spamReports: { measured: boolean; count: number | null };
}
