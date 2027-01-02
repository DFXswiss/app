/**
 * Stand-in for the staff dashboard, a page of another repository: the requests it sends to the API when a staff member
 * registers a YubiKey there and signs in with it. The YubiKey is the stand-in of hardware-key-webauthn.ts; the API
 * (api-approval) checks the real attestation and assertions, whose client data name the origin of the dashboard.
 */
import { APPROVAL_API_URL } from './hardware-key-approval';
import { FakeYubiKey, fidoTestAttestation } from './hardware-key-webauthn';

/** The origin of the dashboard as the API of the harness knows it (backend src/config/environments/loc.ts). */
export const DASHBOARD_ORIGIN = 'http://localhost:3002';

async function post<T>(path: string, jwt: string, body?: unknown): Promise<T> {
  const response = await fetch(`${APPROVAL_API_URL}/v1/auth/hardwareKey/webAuthn/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json', Origin: DASHBOARD_ORIGIN },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`${path} of the dashboard failed: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
}

export interface DashboardRegistration {
  key: { id: number; comparisonCode: string };
  accessToken?: string; // only for a key that counts at once
}

/** Registers the YubiKey from the dashboard, as the staff member of the session. */
export async function registerOnDashboard(jwt: string, yubiKey: FakeYubiKey): Promise<DashboardRegistration> {
  const { challenge, rp } = await post<{ challenge: string; rp: { id: string } }>('registration/options', jwt);
  const request = { challenge, rpId: rp.id, origin: DASHBOARD_ORIGIN, credentialIds: [] };
  return post('registration', jwt, { challenge, ...yubiKey.create(request, fidoTestAttestation()) });
}

/** Signs in on the dashboard with the YubiKey: the token of the proven session. The API refuses a key without approval. */
export async function signInOnDashboard(jwt: string, yubiKey: FakeYubiKey): Promise<string> {
  const { challenge, rpId } = await post<{ challenge: string; rpId: string }>('challenge', jwt);
  const request = { challenge, rpId, origin: DASHBOARD_ORIGIN, credentialIds: [] };
  const answer = await post<{ accessToken: string }>('verify', jwt, { challenge, ...yubiKey.get(request) });
  return answer.accessToken;
}
