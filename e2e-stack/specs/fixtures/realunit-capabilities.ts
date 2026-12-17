import type { Page } from '@playwright/test';

/**
 * Answers every GET /v2/user of `page` as an API with its service switch realUnitStaffRoleAccess off answers the RealUnit
 * role: the real answer of the e2e API with the RealUnit staff capabilities withheld. It changes the capabilities the
 * app renders from, nothing else: the e2e API keeps its switch on, so its routes still admit the RealUnit role, and
 * what a route of an API with the switch off answers is covered by the API's own tests.
 */
export async function withholdRealUnitStaffCapabilities(page: Page): Promise<void> {
  await page.route(/\/v2\/user(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = (await response.json()) as { capabilities?: Record<string, unknown> };
    body.capabilities = {
      ...body.capabilities,
      realUnitStaffDashboard: { available: false },
      realUnitQuotes: { available: false },
      canConfirmRealUnitPayment: false,
      canGrantRealUnitManualPrize: false,
    };
    await route.fulfill({ response, json: body });
  });
}
