# Partner Dashboard visual harness

This localhost-only harness renders `PartnerDashboard` and the real partner sign-in screen controller inside the
app's real `Layout` and `Navigation`, with committed synthetic fixtures. It does not exercise a product route, real
authentication, an API, a database or any website function.

The repository's two general Playwright configs deliberately ignore `partner-dashboard-handbook.spec.ts`; this
directory's dedicated config is its only collector. The orchestrator can prove collection without starting either web
server or running a test:

```sh
./node_modules/.bin/playwright test --config=playwright.config.ts --list
./node_modules/.bin/playwright test --config=playwright.local.config.ts --list
./node_modules/.bin/playwright test --config=e2e/partner-dashboard-visual/playwright.config.ts --list
```

The first two listings must not contain the handbook spec. The dedicated listing contains its 58 screenshot cases.

Preview all four data states and the nine period/group combinations from a clean checkout:

```sh
node e2e/partner-dashboard-visual/serve.mjs
```

Open `http://127.0.0.1:4173/?view=dashboard&scenario=filled&language=de`. Dashboard scenarios are `filled`, `empty`,
`empty-chart` and `error`; `presentation=loading` keeps the payment request pending and `presentation=no-data` returns
no payments. The sign-in view is available at `?view=sign-in&state=signed-out&language=de`. Its states are
`signed-out`, `signing-in`, `no-wallet`, `not-registered`, `signature-rejected`, `sign-in-failed` and
`session-expired`. It renders the real screen controller; the committed fixture provider supplies the wallet and SDK
answers without Playwright request routing. The handbook spec clicks the sign-in button after it is visible; the
preview does not trigger sign-in automatically. The preview server accepts only loopback GET and HEAD requests.
`fixture-responses.json` is the test-only synthetic payment input committed with the harness.

The preview builds `src/index.css` with the repository's installed PostCSS, Tailwind and Autoprefixer packages and
`tailwind.config.js`, then loads that Tailwind layer before the component bundle's stylesheet. The bundle also carries
the repository's local `@fontsource-variable/inter` files. This matches the app's global CSS and font setup without a
network font request; startup fails if the Tailwind layer is not produced. An esbuild plugin replaces only `src/App`,
`src/hooks/navigation.hook`, `src/hooks/app-params.hook`, `src/components/service-notice-banner` and
`src/contexts/app-handling.context` with preview stand-ins, so the real layout and navigation can render without the
whole app or SDK-backed session contexts. The preview defines `process.env` as an empty object, so every environment
variable reads as unset and the build ID falls back to `DEV`.

Its request handler and path guards have dependency-free source tests:

```sh
node --test e2e/partner-dashboard-visual/preview-server.node-test.mjs
```

Run the fixture adapter's committed-baseline and negative-path tests with source coverage:

```sh
node --test --experimental-test-coverage \
  --test-coverage-include='e2e/partner-dashboard-visual/fixture.ts' \
  e2e/partner-dashboard-visual/fixture.node-test.ts
```

Because those tests inject the already-built output directory, the orchestrator should smoke the startup wiring
separately by starting `node e2e/partner-dashboard-visual/serve.mjs` and requesting `/`, `/entry.js`,
`/fixture-responses.json` and `/logo.svg` with GET and HEAD from `127.0.0.1`; a non-loopback client or non-loopback
`Host` must receive 403.

## Handbook baselines

The handbook spec uses the dashboard component, the real sign-in screen controller, the real app layout and navigation,
official assets and synthetic fixtures. It writes 56 full-page and two viewport-sized Playwright baselines to
`e2e/screenshots/baseline/` at 1440 and 390 CSS pixels. Both widths show the German CHF default; English, French and
Italian; EUR and USD; all nine period and group combinations; both chart metrics; both expanded data tables; loading,
an empty dashboard, an empty chart with figures, and a data error with retry. Seven more cases show the signed-out
screen, the flow waiting for the browser wallet to approve the signature, no wallet, an unregistered address, a
rejected signature, a failed sign-in and an expired session.

The empty dashboard has all-zero metrics and no rows. The empty-chart fixture contains a completed swap, so the
transaction figures and breakdown remain visible while the volume chart is empty. The local `presentation` query keeps
the payment request pending until the page closes or returns a fully empty dashboard. Full-page screenshots include
the chart and payment breakdown where those sections appear.

These are handbook baselines for the local frontend preview. The published product uses the Partner Wallets app route,
loads `GET /v2/kyc/client/payments` and aggregates those payment records in the browser.

The handbook spec also captures two viewport-sized frontend screenshots. The comparison page pairs them with
date-matched screenshots of the original design, which are kept as historical reference images. The frontend figures
come from the committed payment fixture and differ from the historical design figures; both sides remain German and
CHF.

The immutable originals are `e2e/screenshots/partner-dashboard-design-desktop.png` and
`e2e/screenshots/partner-dashboard-design-mobile.png`. They are approved DFX Design Pod originals captured on
2026-12-02 at the fixed fixture time, with de-CH, CHF and the light theme, at 1440 × 1000 and 390 × 844 CSS pixel
viewports. Their exact historical bytes were first committed in `b9781b7b215c374137cdbef226cb4b5e09639a45` and are
not generated or updated by Playwright.

Run the baselines without changing them:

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
