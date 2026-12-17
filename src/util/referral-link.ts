import { Urls } from 'src/config/urls';
import { url } from 'src/util/utils';

// The links of the DFX referral and recommendation system on the passkey wallet's referral page (/wallet/referral).
// They are the links the account page (/account) builds with its own code, which stays untouched;
// recommendation-list.hook.test.ts pins that both give the same links.

// The referral link of a ref code: the copy button of "Referral link".
export function referralLink(code: string): string {
  return url({ base: Urls.referral, params: new URLSearchParams({ code }) });
}

// The link of an invitation: the sign-in of this app with the invitation's code.
export function invitationLink(code: string): string {
  return url({ path: 'login', params: new URLSearchParams({ 'recommendation-code': code }) });
}
