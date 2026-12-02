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

## Handbook baselines

The handbook spec uses the dashboard component, official assets and synthetic fixtures. It writes 64 full-page and two
viewport-sized Playwright baselines to `e2e/screenshots/baseline/` at 1440 and 390 CSS pixels. Both widths show the German,
light, CHF default;
dark mode; English, French and Italian; EUR and USD; all nine period and group combinations; both chart metrics; and
both expanded data tables. Seven data and exchange-rate states are recorded at each width in both themes.

The empty dashboard has all-zero metrics and no rows. The empty chart keeps the metric cards and the rest of the
dashboard visible. Privacy suppression shows the visibility threshold. The rate pending and rate error cases show
the CHF fallback. The local `presentation` query keeps the dashboard or exchange-rate request pending until the
page closes, or produces the rate error or fully empty dashboard. The rate and data error images show the retry
controls. Full-page screenshots include the chart, breakdown and referral where those sections appear.

These are handbook baselines for the local frontend preview. The published product depends on the Partner Wallets
app route and statistics API.

The handbook spec captures full-page states and two viewport-sized frontend screenshots for the design comparison. The
comparison page pairs them with date-matched screenshots of the original design, which are kept as historical reference
images. Both sides use the same synthetic figures, German, CHF and the light theme.

The immutable originals are `e2e/screenshots/partner-dashboard-design-desktop.png` and
`e2e/screenshots/partner-dashboard-design-mobile.png`. They are approved DFX Design Pod originals captured on
2026-12-02 at the fixed fixture time, with de-CH, CHF and the light theme, at 1440 × 1000 and 390 × 844 CSS pixel
viewports. Their exact historical bytes were first committed in `b9781b7b215c374137cdbef226cb4b5e09639a45` and are
not generated or updated by Playwright.

Run only the handbook baselines without changing them:

```sh
PARTNER_DASHBOARD_HANDBOOK=1 \
  npx playwright test e2e/partner-dashboard-handbook.spec.ts \
  --config=e2e/partner-dashboard-visual/playwright.config.ts --project=chromium
```

Regenerate only this spec on macOS, then use the verification command above to check the generated baselines:

```sh
PARTNER_DASHBOARD_HANDBOOK=1 \
  npx playwright test e2e/partner-dashboard-handbook.spec.ts \
  --config=e2e/partner-dashboard-visual/playwright.config.ts --project=chromium \
  --update-snapshots
```

`PARTNER_DASHBOARD_HANDBOOK=1` selects only the handbook spec. Without that mode this config runs the immutable
external-reference comparator, rejects every `--update-snapshots` form and keeps its zero-tolerance decoded-RGBA comparison.
