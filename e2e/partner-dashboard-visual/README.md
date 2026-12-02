# Partner Dashboard visual harness

This localhost-only visual aid renders `PartnerDashboard` with committed synthetic fixtures. It does not exercise a
product route, authentication, an API, a database or any website function.

Preview all four data states and the nine period/group combinations from a clean checkout:

```sh
node e2e/partner-dashboard-visual/serve.mjs
```

Open `http://127.0.0.1:4173/?scenario=filled&language=de`. The preview server accepts only loopback GET and HEAD
requests. `fixture-responses.json` and `period-inputs.json` are test-only synthetic inputs committed with the harness.

Run the exact comparator against an external immutable reference directory:

```sh
PARTNER_DASHBOARD_VISUAL_REFERENCE_DIR=.visual-reference \
  npx playwright test --config=e2e/partner-dashboard-visual/playwright.config.ts
```

Generate diagnostic candidate PNG and geometry files in a distinct output directory without updating references. The
same output directory also receives `sections/*-breakdown.png` and `sections/*-referral.png` element captures:

```sh
PARTNER_DASHBOARD_VISUAL_REFERENCE_DIR=.visual-reference \
PARTNER_DASHBOARD_VISUAL_REGENERATE=1 \
PARTNER_DASHBOARD_VISUAL_OUTPUT_DIR=/tmp/partner-dashboard-candidates \
  npx playwright test --config=e2e/partner-dashboard-visual/playwright.config.ts
```

The preview matches the app shell with a fixed 48 px chrome and a native inner scroll viewport. The 18 cases use
viewport-sized full-page screenshots, verbatim geometry text, decoded RGBA equality, zero Playwright pixel/color
tolerance and no masks. If the immutable reference directory contains `sections/`, each of the 17 non-error scenes also
compares `<scene>-breakdown.png` and `<scene>-referral.png` there with decoded RGBA equality. Candidate files are written
before comparison failures; `--update-snapshots` is rejected.
