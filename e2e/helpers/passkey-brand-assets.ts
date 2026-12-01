import type { BrowserContext } from '@playwright/test';
import { readFileSync } from 'fs';
import * as path from 'path';

// Screenshots must not wait on dfx.swiss. Only these two brand URLs are fulfilled, from the
// committed bytes. Every other request keeps the route the spec already installed.
const LOGO_URL = 'https://dfx.swiss/images/app/logo-dark.svg';
const BERGE_URL = 'https://dfx.swiss/images/app/berge.jpg';

const LOGO_BODY = readFileSync(path.join(__dirname, '../../src/static/assets/logo-dark.svg'));
const BERGE_BODY = readFileSync(path.join(__dirname, '../fixtures/passkey/berge.jpg'));

function exactUrl(expected: string): (url: URL) => boolean {
  return (url) => url.href === expected;
}

export async function installPasskeyBrandAssets(context: BrowserContext): Promise<void> {
  await context.route(exactUrl(LOGO_URL), async (route) => {
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: LOGO_BODY });
  });
  await context.route(exactUrl(BERGE_URL), async (route) => {
    await route.fulfill({ status: 200, contentType: 'image/jpeg', body: BERGE_BODY });
  });
}
