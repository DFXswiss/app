import type { Route } from '@playwright/test';

// GET /v1/auth/invite/config: the switches of the invitation flow, which the app asks the DFX API for on every page
// load since #2072 (src/util/invite-switches.ts). The specs with a strict catch-all route (every request they do not
// answer is an error) answer it the way the DFX API does with both switches off: these specs show no invitation, and
// "off" is also what the app assumed while the request went unanswered. A spec about invitations answers it itself
// (installLoginRoutes in passkey-wallet.ts: both on, as the full-stack harness has them).
export const INVITE_SWITCHES_OFF = { invitation: false, pendingInvite: false };

/** Whether the request of this route is GET /v1/auth/invite/config. */
export function isInviteConfigRequest(route: Route): boolean {
  const request = route.request();
  return request.method() === 'GET' && new URL(request.url()).pathname === '/v1/auth/invite/config';
}

/** Answers GET /v1/auth/invite/config with both switches off. */
export function fulfillInviteSwitchesOff(route: Route): Promise<void> {
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(INVITE_SWITCHES_OFF) });
}
