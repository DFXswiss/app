import type { BrowserContext } from '@playwright/test';
import { readFileSync } from 'fs';
import * as path from 'path';

// Screenshots must not wait on dfx.swiss for the two brand URLs the app still loads outside the wallet.
// The navigation logo and home screen mountain image are fulfilled from committed bytes; every other request keeps
// the route the spec already installed.
const LOGO_URL = 'https://dfx.swiss/images/app/logo-dark.svg';
const MOUNTAIN_URL = 'https://dfx.swiss/images/app/berge.jpg';

const LOGO_BODY = readFileSync(path.join(__dirname, '../../src/static/assets/logo-dark.svg'));
const MOUNTAIN_BODY = readFileSync(path.join(__dirname, '../../public/images/berge.jpg'));

function exactUrl(expected: string): (url: URL) => boolean {
  return (url) => url.href === expected;
}

export async function installPasskeyBrandAssets(context: BrowserContext): Promise<void> {
  await context.route(exactUrl(LOGO_URL), async (route) => {
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: LOGO_BODY });
  });
  await context.route(exactUrl(MOUNTAIN_URL), async (route) => {
    await route.fulfill({ status: 200, contentType: 'image/jpeg', body: MOUNTAIN_BODY });
  });
}
