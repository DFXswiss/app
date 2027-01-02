/**
 * api-approval (compose.yml): the one API process without the override LOC_HARDWARE_KEY_ADMIN_APPROVAL=off, so it runs
 * the API switch hardwareKeyAdminApproval as backend src/config/environments/loc.ts sets it, on the same database as the
 * api service, which turns the switch off with that override (env/api.env). The approval cases of hardware-key.spec.ts
 * send the API requests of their page there. It has the WebAuthn origin http://localhost:3001 of api-webauthn, so the
 * helper path and the WebAuthn path both run there.
 */
import type { Page, Route } from '@playwright/test';

/** api-approval: the API process without the override LOC_HARDWARE_KEY_ADMIN_APPROVAL=off. */
export const APPROVAL_API_URL = process.env.E2E_APPROVAL_API_URL ?? 'http://api-approval:3000';
/** The API base the app bundle calls (images/frontend/Dockerfile, REACT_APP_API_URL). */
const PAGE_API_ORIGIN = 'http://localhost:3000';

/**
 * Sends the API requests of this page to api-approval instead of front-api. Both
 * processes share the database. /v1/wallet stays on front-api (wallet-api).
 */
export async function useApprovalApi(page: Page): Promise<void> {
  await page.route(`${PAGE_API_ORIGIN}/**`, async (route: Route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/v1/wallet')) return route.continue();
    return route.continue({ url: approvalApiUrl(url.toString()) });
  });
}

/** The address of a request of the page at api-approval (for route.fetch). */
export function approvalApiUrl(pageUrl: string): string {
  const url = new URL(pageUrl);
  return `${APPROVAL_API_URL}${url.pathname}${url.search}`;
}

export interface ApprovalStatus {
  required: boolean;
  approvalRequired?: boolean;
  proven: boolean;
  paths: string[];
  nextStep: string;
  keySelfApproval?: unknown; // an API without the approval by the owner does not name it
}

/** GET auth/hardwareKey/status of the session at api-approval. */
export async function approvalStatus(jwt: string): Promise<ApprovalStatus> {
  const response = await fetch(`${APPROVAL_API_URL}/v1/auth/hardwareKey/status`, {
    headers: { Authorization: `Bearer ${jwt}` },
  });
  if (!response.ok) throw new Error(`status at api-approval failed: ${response.status} ${await response.text()}`);
  return (await response.json()) as ApprovalStatus;
}

/**
 * PUT hardwareKey/:id/approve at api-approval, with the proven session of an admin: the
 * approval another admin gives while the staff member waits (the admin page itself has its own cases). Returns the
 * status code and the refusal code, if any.
 */
export async function approveAtApi(adminJwt: string, id: number): Promise<{ status: number; code?: string }> {
  return decideAtApi(adminJwt, id, 'approve');
}

/** PUT hardwareKey/:id/revoke there likewise: the revocation another admin gives while the staff member waits. */
export async function revokeAtApi(adminJwt: string, id: number): Promise<{ status: number; code?: string }> {
  return decideAtApi(adminJwt, id, 'revoke');
}

async function decideAtApi(
  adminJwt: string,
  id: number,
  action: 'approve' | 'revoke',
): Promise<{ status: number; code?: string }> {
  const response = await fetch(`${APPROVAL_API_URL}/v1/hardwareKey/${id}/${action}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${adminJwt}` },
  });
  const body = (await response.json().catch(() => ({}))) as { code?: string };
  return { status: response.status, code: body.code };
}
