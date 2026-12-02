# Partner Dashboard visual harness

This localhost-only harness renders the named `PartnerDashboard` component with synthetic data. It is a visual
comparison aid only: it does not exercise a product route, authentication, an API, a database, or any website
function.

The immutable reference directory must contain the 18 supplied PNG files, their matching geometry JSON files and
`fixture-responses.json`. The fixture adapter maps the CHF partner statistic and timeline, the EUR referral fields,
and the EUR reference-rate feed into `PartnerDashboardProps`. Nothing under `.visual-reference/` is committed or
served except the synthetic fixture response file on the loopback preview server.

Run the exact comparator from the repository root:

```sh
PARTNER_DASHBOARD_VISUAL_REFERENCE_DIR=.visual-reference \
  npx playwright test --config=e2e/partner-dashboard-visual/playwright.config.ts
```

The config pins Chromium, DPR 1, reduced motion and `Europe/Zurich`; each case pins the clock to 2 December 2026.
Screenshots use zero differing pixels, zero color threshold and no masks. Geometry JSON is compared independently,
including viewport dimensions, text, element boxes and horizontal overflow. Traces, videos and incidental failure
screenshots are disabled.

To produce candidate images without changing or accepting the immutable references, opt in and choose a separate
directory:

```sh
PARTNER_DASHBOARD_VISUAL_REFERENCE_DIR=.visual-reference \
PARTNER_DASHBOARD_VISUAL_REGENERATE=1 \
PARTNER_DASHBOARD_VISUAL_OUTPUT_DIR=/tmp/partner-dashboard-candidates \
  npx playwright test --config=e2e/partner-dashboard-visual/playwright.config.ts
```

Candidate generation still runs the exact comparison and therefore cannot turn a changed render into an accepted
baseline. Playwright's `--update-snapshots` flag is rejected to protect the supplied reference directory.
