import { test, expect, imagesLoaded, Page } from './visual/fixtures';

const RECOMMENDATION_IN_REVIEW =
  'This step is not finished yet. Your recommendation request must be confirmed by the existing DFX customer.';

// Answers the API of a visitor who opens a KYC link with a code and the step Recommendation: the step is started
// (GET <kyc>/Recommendation) and answered as the current step in status InReview.
async function routeSyntheticApi(page: Page): Promise<void> {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' || url.port !== '9') {
      // fallback, not continue: the gate fixture answers pictures of other hosts from their copies.
      await route.fallback();
      return;
    }

    const { pathname } = url;
    const method = route.request().method();
    const fulfill = (body: unknown) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(body),
      });

    if (method === 'GET' && pathname.endsWith('/kyc/Recommendation')) {
      const recommendation = { name: 'Recommendation', status: 'InReview', sequenceNumber: 0 };
      await fulfill({
        kycLevel: 10,
        tradingLimit: { limit: 0, period: 'Year' },
        language: { id: 1, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
        kycClients: [],
        kycSteps: [{ ...recommendation, isCurrent: true }],
        currentStep: {
          ...recommendation,
          session: { url: 'https://127.0.0.1:9/v2/kyc/data/recommendation/1', type: 'API' },
        },
      });
      return;
    }

    if (method === 'GET' && pathname.endsWith('/v1/language')) {
      await fulfill([
        { id: 1, name: 'EN', symbol: 'EN', foreignName: 'EN', enable: true },
        { id: 2, name: 'DE', symbol: 'DE', foreignName: 'DE', enable: true },
        { id: 3, name: 'FR', symbol: 'FR', foreignName: 'FR', enable: true },
        { id: 4, name: 'IT', symbol: 'IT', foreignName: 'IT', enable: true },
      ]);
      return;
    }

    if (method === 'GET' && pathname.endsWith('/v1/setting/infoBanner')) {
      await fulfill(null);
      return;
    }

    if (method === 'GET') {
      await fulfill([]);
      return;
    }

    await fulfill({});
  });
}

test('KYC recommendation step in review says that the existing DFX customer must confirm it', async ({ page }) => {
  await routeSyntheticApi(page);

  await page.goto('/kyc?lang=en&code=handbook&step=Recommendation');

  await expect(page.locator('body')).toContainText(RECOMMENDATION_IN_REVIEW, { timeout: 20000 });
  await expect(page.locator('body')).not.toContainText('This step has already been finished.');
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();

  await imagesLoaded(page);
  await expect(page).toHaveScreenshot('kyc-step-result-recommendation-in-review.png', {
    fullPage: true,
    animations: 'disabled',
  });
});
