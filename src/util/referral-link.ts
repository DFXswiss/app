import { Urls } from 'src/config/urls';
import { url } from 'src/util/utils';

// The links of the DFX referral and recommendation system on the passkey wallet's referral page (/wallet/referral).
// The account page (/account) builds the same two links today with its own code, which does not use this file:
// src/screens/account.screen.tsx as `url({ base: Urls.referral, params: new URLSearchParams({ code }) })` for "Referral
// link", src/components/account/recommendations-section.tsx as `url({ path: 'login', params: new URLSearchParams({
// 'recommendation-code': recommendation.code }) })` for the "Link" of an invitation. Nothing ties the two together: a
// change on /account does not change these links. recommendation-list.hook.test.ts pins the links of this file to fixed
// URLs.

// The referral link of a ref code: the copy button of "Referral link".
export function referralLink(code: string): string {
  return url({ base: Urls.referral, params: new URLSearchParams({ code }) });
}

// The link of an invitation: the sign-in of this app with the invitation's code.
export function invitationLink(code: string): string {
  return url({ path: 'login', params: new URLSearchParams({ 'recommendation-code': code }) });
}
