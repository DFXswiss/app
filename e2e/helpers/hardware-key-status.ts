import type { Route } from '@playwright/test';

/**
 * The hardware-key gate of a staff screen asks the API once in the background whether the key of a proven session
 * still waits for the approval (src/hooks/hardware-key-gate.hook.ts). A spec whose synthetic API refuses every request
 * it does not expect answers that question here, before its own routes: an approved key at stage 2, so the screen
 * shows no notice and stays as it was. SYNTHETIC like the rest of such a spec's API.
 */
export async function answerHardwareKeyStatus(route: Route): Promise<boolean> {
  const request = route.request();
  if (request.method() !== 'GET' || new URL(request.url()).pathname !== '/v1/auth/hardwareKey/status') return false;

  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ level: 'Approved', required: true, keyState: 'Active', proven: true }),
  });
  return true;
}
