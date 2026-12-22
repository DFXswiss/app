/**
 * The version page of front-api in the browser (DFXswiss/front-api, GET /version with `Accept: text/html`).
 *
 * front-api answers /version itself (offered-routes.json of front-api). For a browser it answers a page with the
 * highlighted JSON: `commit` is the commit its image was built from (build argument GIT_COMMIT, which front-api's image
 * workflows, the image job of full-stack-e2e.yml and scripts/up.sh set), `null` when the image was built without one,
 * and `startedAt` is the start time of the process. That is how a person checks which front-api runs on an environment.
 *
 * Covered: the harness browser opens http://localhost:3000/version, the entry the app's bundle calls (the tests
 * container forwards it to the real front-api, no mock), and the page names exactly the commit of the image's label
 * org.opencontainers.image.revision (E2E_FRONT_API_COMMIT, read by scripts/up.sh) and a start time. An image without
 * that label reports null. An image from before DFXswiss/front-api#82 still names the fixed text `front-api`; the test
 * records that on itself and checks only the page for it (it never skips), so this spec can land before that pull
 * request.
 *
 * Owns no route: the page belongs to front-api, not to the app (src/App.tsx).
 *
 * What the test plants: nothing.
 */

import { expect, test } from './fixtures';

const FRONT_API_ORIGIN = 'http://localhost:3000';
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;

test.describe('front-api version page', () => {
  test('the browser sees the build commit and the start time of front-api', async ({ page }) => {
    const response = await page.goto(`${FRONT_API_ORIGIN}/version`);
    expect(response, 'GET /version must answer').not.toBeNull();
    expect(response?.status(), 'GET /version status').toBe(200);
    expect(response?.headers()['content-type'] ?? '', 'a browser gets the page, not the JSON').toContain('text/html');
    expect(response?.headers()['x-front-api'], 'front-api answers /version itself').toBe('local');

    const text = await page.locator('pre').innerText();
    const version = JSON.parse(text) as { commit: unknown; startedAt: unknown; upstreams: unknown };

    // An image from before DFXswiss/front-api#82 names the fixed text `front-api` instead of a commit. The case never
    // skips (scripts/switch-report.mjs counts a skipped case as no evidence): it records that answer on itself and ends
    // with what such an image proves, the page above.
    if (version.commit === 'front-api') {
      test.info().annotations.push({
        type: 'front-api version',
        description: 'image from before DFXswiss/front-api#82: commit is the fixed text front-api',
      });
      return;
    }

    const labelled = process.env.E2E_FRONT_API_COMMIT ?? '';
    const expected = COMMIT_PATTERN.test(labelled) ? labelled : null;
    expect(version.commit, 'commit must be the commit the front-api image was built from (its label)').toBe(expected);
    expect(typeof version.startedAt, 'startedAt must be a time').toBe('string');
    expect(Number.isNaN(Date.parse(String(version.startedAt))), 'startedAt must parse as a time').toBe(false);
    expect(typeof version.upstreams, 'upstreams stay in the page').toBe('object');
  });
});
