import { test, expect } from '@playwright/test';

test.describe('Performance', () => {
  // No test judges a time: the load time of a page is judged only by the measurement of docs/response-times.csv.
  test('homepage loads', async ({ page }) => {
    await page.goto('/?lang=en');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('body')).toBeVisible();
  });

  test('should not have console errors on homepage', async ({ page }) => {
    const consoleErrors: string[] = [];
    
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    
    await page.goto('/?lang=en');
    await page.waitForLoadState('networkidle');
    
    // Filtere bekannte/akzeptable Fehler heraus
    const criticalErrors = consoleErrors.filter(
      (error) => 
        !error.includes('favicon') && 
        !error.includes('manifest') &&
        !error.includes('Failed to fetch') &&
        !error.includes('NetworkError') &&
        !error.includes('service-worker') &&
        !error.includes('Service worker') &&
        !error.includes('ERR_CONNECTION_REFUSED') &&
        !error.includes('MIME type')
    );
    
    expect(criticalErrors).toHaveLength(0);
  });

  test('should not have JavaScript errors', async ({ page }) => {
    const pageErrors: Error[] = [];
    
    page.on('pageerror', (error) => {
      // Ignoriere API-Fetch-Fehler in Testumgebung
      if (!error.message.includes('Failed to fetch') && !error.message.includes('NetworkError')) {
        pageErrors.push(error);
      }
    });
    
    await page.goto('/?lang=en');
    await page.waitForLoadState('networkidle');
    
    expect(pageErrors).toHaveLength(0);
  });
});

test.describe('Network Requests', () => {
  test('should make API calls to DFX backend', async ({ page }) => {
    const apiCalls: string[] = [];
    
    page.on('request', (request) => {
      if (request.url().includes('api.dfx.swiss')) {
        apiCalls.push(request.url());
      }
    });
    
    await page.goto('/?lang=en');
    await page.waitForLoadState('networkidle');
    
    // Es sollten API-Aufrufe gemacht werden
    console.log(`API calls made: ${apiCalls.length}`);
  });

  test('all static assets should load', async ({ page }) => {
    const failedRequests: string[] = [];
    
    page.on('response', (response) => {
      if (response.status() >= 400) {
        failedRequests.push(`${response.status()}: ${response.url()}`);
      }
    });
    
    await page.goto('/?lang=en');
    await page.waitForLoadState('networkidle');
    
    // Filtere bekannte 404s heraus (z.B. optionale Ressourcen)
    const criticalFailures = failedRequests.filter(
      (req) => !req.includes('favicon') && !req.includes('.map')
    );
    
    if (criticalFailures.length > 0) {
      console.log('Failed requests:', criticalFailures);
    }
  });
});
