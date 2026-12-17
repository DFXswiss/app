import { Urls } from 'src/config/urls';
import { url } from 'src/util/utils';

// The links of the DFX referral and recommendation system, built in one place for the account page and the passkey
// wallet's referral page (/wallet/referral), so a correction of either link reaches both.

// The referral link of a ref code: the copy button of "Referral link".
export function referralLink(code: string): string {
  return url({ base: Urls.referral, params: new URLSearchParams({ code }) });
}

// The link of an invitation: the sign-in of this app with the invitation's code.
export function invitationLink(code: string): string {
  return url({ path: 'login', params: new URLSearchParams({ 'recommendation-code': code }) });
}
