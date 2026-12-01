import { useApi } from '@dfx.swiss/react';
import { useMemo } from 'react';

// Whether DFX may send the account optional emails (newsletters, marketing, announcements, community invitations).
// Emails DFX must send (transactions and payouts, KYC and compliance, login and security, legally required notices)
// do not depend on it. The SDK (@dfx.swiss/react) has no client for this endpoint yet.
export interface MailPreference {
  optionalMails: boolean;
}

export function useMailPreference() {
  const { call } = useApi();

  async function getMailPreference(): Promise<MailPreference> {
    return call<MailPreference>({ url: 'mailPreference', method: 'GET' });
  }

  async function setMailPreference(optionalMails: boolean): Promise<MailPreference> {
    return call<MailPreference>({ url: 'mailPreference', method: 'PUT', data: { optionalMails } });
  }

  // stable between renders while the API client stays the same, so callers can use the functions in effects
  return useMemo(() => ({ getMailPreference, setMailPreference }), [call]);
}
