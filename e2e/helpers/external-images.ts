import fs from 'fs';
import path from 'path';
import type { Page } from '@playwright/test';

// The CI gate reaches no host outside localhost (playwright.config.ts). Screens that show pictures from
// another host (the home and login tiles load theirs from dfx.swiss) get this fixed local picture
// instead, so the screenshot does not depend on what that host serves today.
const PLACEHOLDER = fs.readFileSync(path.join(__dirname, '../../public/images/wallet.jpg'));

export async function answerExternalImages(page: Page): Promise<void> {
  await page.route(
    (url) => url.hostname !== 'localhost' && url.hostname !== '127.0.0.1' && /\.(?:jpe?g|png|webp|gif)$/i.test(url.pathname),
    (route) => route.fulfill({ status: 200, contentType: 'image/jpeg', body: PLACEHOLDER }),
  );
}
