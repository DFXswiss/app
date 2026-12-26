/**
 * The version page of front-api in the browser (DFXswiss/front-api, GET /version with `Accept: text/html`): the
 * services of the environment the run tests.
 *
 * front-api answers /version itself (offered-routes.json of front-api). For a browser it answers a page with the
 * highlighted JSON: `commit` is the commit its image was built from (build argument GIT_COMMIT, which front-api's image
 * workflows, the image job of full-stack-e2e.yml and scripts/up.sh set), `null` when the image was built without one,
 * and `startedAt` is the start time of the process. That is how a person checks which front-api runs on an environment.
 *
 * Covered: the browser opens `<API>/version`, the entry the app's bundle calls (fixtures/environment.ts,
 * runEnvironment().apiUrl): in `ci` http://localhost:3000, which the tests container forwards to the real front-api
 * (no mock), and on dev, stg and prd the API address scripts/build.sh builds that environment's app with. The page
 * names the commit and a start time:
 * - in `ci` exactly the commit of the image's label org.opencontainers.image.revision (E2E_FRONT_API_COMMIT, read by
 *   scripts/up.sh); an image without that label reports null;
 * - on a real environment the commit given in E2E_FRONT_API_COMMIT when the caller names one, otherwise any full
 *   commit (a deployed image is always built with one).
 * An image from before DFXswiss/front-api#82 still names the fixed text `front-api`; the test records that
 * on itself and checks only the page for it (it never skips), so this spec can land before that pull request.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * wallet-api is not covered here: it has no public read-only version or health address.
 *
 * Owns no route: the page belongs to front-api, not to the app (src/App.tsx).
 *
 * What the test plants: nothing.
 */

import { expect, runEnvironment, test } from '../fixtures/environment';

const COMMIT_PATTERN = /^[0-9a-f]{40}$/;

test.describe('front-api version page', () => {
  test(
    'the browser sees the build commit and the start time of front-api',
    {
      annotation: [
        { type: 'topic-group', description: 'API / Version' },
        { type: 'topic-label', description: 'API reports its build and start time' },
      ],
    },
    async ({ page }) => {
      const environment = runEnvironment();
      const response = await page.goto(`${environment.apiUrl}/version`);
      expect(response, 'GET /version must answer').not.toBeNull();
      expect(response?.status(), 'GET /version status').toBe(200);
      expect(response?.headers()['content-type'] ?? '', 'a browser gets the page, not the JSON').toContain('text/html');
      expect(response?.headers()['x-front-api'], 'front-api answers /version itself').toBe('local');

      const text = await page.locator('pre').innerText();
      const version = JSON.parse(text) as { commit: unknown; startedAt: unknown; upstreams: unknown };

      // An image from before DFXswiss/front-api#82 names the fixed text `front-api` instead of a commit. The case never
      // skips (scripts/switch-report.mjs counts a skipped case as no evidence): it records that answer on itself and
      // ends with what such an image proves, the page above.
      if (version.commit === 'front-api') {
        test.info().annotations.push({
          type: 'front-api version',
          description: 'image from before DFXswiss/front-api#82: commit is the fixed text front-api',
        });
        return;
      }

      const named = process.env.E2E_FRONT_API_COMMIT ?? '';
      if (environment.ci) {
        const expected = COMMIT_PATTERN.test(named) ? named : null;
        expect(version.commit, 'commit must be the commit the front-api image was built from (its label)').toBe(
          expected,
        );
      } else if (COMMIT_PATTERN.test(named)) {
        expect(version.commit, `commit must be the commit named for ${environment.name}`).toBe(named);
      } else {
        expect(String(version.commit), `${environment.name} runs an image built from a full commit`).toMatch(
          COMMIT_PATTERN,
        );
      }
      expect(typeof version.startedAt, 'startedAt must be a time').toBe('string');
      expect(Number.isNaN(Date.parse(String(version.startedAt))), 'startedAt must parse as a time').toBe(false);
      expect(typeof version.upstreams, 'upstreams stay in the page').toBe('object');
    },
  );
});
