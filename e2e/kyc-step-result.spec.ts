import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';
import { test, expect, imagesLoaded, Page, Route } from './visual/fixtures';

const RECOMMENDATION_IN_REVIEW =
  'This step is not finished yet. Your recommendation request must be confirmed by the existing DFX customer.';

const LANGUAGE_EN = { id: 1, name: 'English', symbol: 'EN', foreignName: 'English', enable: true };
const LANGUAGES = [
  LANGUAGE_EN,
  { id: 2, name: 'German', symbol: 'DE', foreignName: 'Deutsch', enable: true },
  { id: 3, name: 'French', symbol: 'FR', foreignName: 'Français', enable: true },
  { id: 4, name: 'Italian', symbol: 'IT', foreignName: 'Italiano', enable: true },
];

// A KycStepDto of DFXswiss/backend (kyc-info.dto.ts). The API maps the review states of a step, among them
// InternalReview after a recommendation request was sent, to InReview (kyc-step.mapper.ts).
function kycStep(name: string, status: string, isCurrent = false) {
  return { name, status, sequenceNumber: 0, isCurrent, isRequired: true };
}

// The KycLevelDto of GET /v2/kyc for a customer whose recommendation request waits for the existing customer: no step
// is in progress, so the API names no current step.
function kycLevel(recommendationIsCurrent = false) {
  return {
    kycLevel: 20,
    tradingLimit: { limit: 0, period: 'Year' },
    kycClients: [],
    language: LANGUAGE_EN,
    kycSteps: [
      kycStep('ContactData', 'Completed'),
      kycStep('PersonalData', 'Completed'),
      kycStep('NationalityData', 'Completed'),
      kycStep('Recommendation', 'InReview', recommendationIsCurrent),
    ],
    processStatus: 'PendingReview',
    contactDataComplete: true,
    personalDataComplete: true,
  };
}

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

// Answers the API of a visitor who opens a KYC link with a code and the step Recommendation, as DFXswiss/backend
// answers it: the started step (GET /v2/kyc/Recommendation, a KycSessionDto whose current step is that step), then the
// KYC overview the screen loads once the step left the URL (GET /v2/kyc, a KycLevelDto). A request without an answer
// here is recorded and fails the test.
async function installSyntheticApi(page: Page): Promise<string[]> {
  const unexpected: string[] = [];

  await page.route(/\/v[12]\//, async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (method === 'GET') {
      if (path === '/v1/language') return fulfillJson(route, LANGUAGES);
      if (['/v1/country', '/v1/asset', '/v1/fiat'].includes(path)) return fulfillJson(route, []);
      if (path === '/v1/setting/infoBanner') return fulfillJson(route, null);
      if (path === '/v2/kyc') return fulfillJson(route, kycLevel());
      if (path === '/v2/kyc/Recommendation') {
        return fulfillJson(route, {
          ...kycLevel(true),
          currentStep: {
            name: 'Recommendation',
            status: 'InReview',
            sequenceNumber: 0,
            session: { url: `${url.origin}/v2/kyc/data/recommendation/1`, type: 'API' },
          },
        });
      }
    }

    unexpected.push(`${method} ${path}`);
    return fulfillJson(route, { statusCode: 501, message: `No fixture for ${method} ${path}` }, 501);
  });

  return unexpected;
}

test('KYC recommendation step in review says that the existing DFX customer must confirm it', async ({ page }) => {
  const unexpected = await installSyntheticApi(page);

  await page.goto('/kyc?lang=en&code=handbook&step=Recommendation');

  await expect(page.locator('body')).toContainText(RECOMMENDATION_IN_REVIEW, { timeout: 20000 });
  await expect(page.locator('body')).not.toContainText('This step has already been finished.');
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();

  await imagesLoaded(page);
  await expect(page).toHaveScreenshot('kyc-step-result-recommendation-in-review.png', {
    fullPage: true,
    animations: 'disabled',
  });
  expect(unexpected).toEqual([]);
});
