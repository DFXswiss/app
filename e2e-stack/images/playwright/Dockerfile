# hide-sme.c says why. Built on the Ubuntu release of the Playwright image (noble), which has no compiler.
FROM ubuntu:24.04 AS hide-sme
RUN apt-get update \
  && apt-get install -y --no-install-recommends gcc libc6-dev
COPY e2e-stack/images/playwright/hide-sme.c /hide-sme.c
RUN gcc -O2 -Wall -Werror -shared -fPIC -o /hide-sme.so /hide-sme.c

FROM mcr.microsoft.com/playwright:v1.56.0-noble

WORKDIR /work

# The API builds KYC-step URLs server-side via Config.url() as http://localhost:<port> under
# Environment.LOC, assuming frontend and API share one machine. Inside this multi-container
# harness that assumption is false, so browser calls to localhost would hit this container
# itself. The socat forwarder below (started by entrypoint.sh) makes localhost:3000 reach the
# front-api, which sends /v1/wallet/* to wallet-api and every other path it does not answer itself to the API.
# libnss3-tools (certutil): entrypoint.sh adds this run's certificate authority of tls-edge to the browser's
# certificate store, so the hosted names of the harness (stg-app.dfx.swiss and the others, compose.yml) are
# trusted HTTPS pages, as WebAuthn requires.
RUN apt-get update \
  && apt-get install -y --no-install-recommends socat libnss3-tools \
  && rm -rf /var/lib/apt/lists/*

COPY e2e-stack/images/playwright/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

# Build context is the repo root (see compose.tests.yml). Copy only what the harness needs.
COPY e2e-stack/package.json e2e-stack/package-lock.json ./
RUN npm ci

COPY e2e-stack/tsconfig.json e2e-stack/playwright.config.ts e2e-stack/playwright.environments.config.ts ./
# Where each spec file runs and what a run on a real environment may send (playwright.config.ts selects the `ci`
# spec files from it; specs/fixtures/test-environments.ts), and the dashboard topics of the shared tests, which the
# environment reporter reads (specs/fixtures/live-topics.ts).
COPY e2e-stack/test-environments.json e2e-stack/allowed-requests.json e2e-stack/live-topics.json ./
COPY e2e-stack/specs ./specs
# The link's script, which specs/wallet-link.unit.spec.ts starts (../images/wallet-link from specs, as in the checkout).
COPY e2e-stack/images/wallet-link/wallet-link.mjs ./images/wallet-link/wallet-link.mjs
# Frontend source for the route-coverage gate (App.tsx) and human debugging (guard.hook.ts).
COPY src/App.tsx src/hooks/guard.hook.ts ./app-source/
# The feature files, so a case follows the switch set of the run (test.json or prd.json) every app build of the harness
# uses (specs/fixtures/feature-switches.ts).
COPY src/config/features ./app-source/features/
# The pinned copy of the Waystone standard, which the unit test of the explorer check reads
# (specs/fixtures/waystone-standard.ts).
COPY src/__fixtures__/waystone-standard ./app-source/waystone-standard/
# The addresses of dev, stg and prd, which the unit tests of the run mode read (specs/fixtures/test-environments.ts).
COPY scripts/build.sh ./app-source/build.sh
# The default maximum response time, by which the run on a real environment marks a request as slow (SLOW_MS there).
COPY scripts/test-runs/entries.js ./app-source/entries.js
# The app's translation files: a failed test of a run on a real environment keeps a heading only when it is one of
# their fixed texts (specs/fixtures/failure-evidence.ts).
COPY src/translations/languages ./app-source/languages/

# Every process of the container, so each browser a spec starts has it.
COPY --from=hide-sme /hide-sme.so /usr/local/lib/hide-sme.so
ENV LD_PRELOAD=/usr/local/lib/hide-sme.so

ENTRYPOINT ["/entrypoint.sh"]
# No default args: a bare `docker compose run --rm tests` runs every project, the route-coverage
# gate included. The gate was excluded here while the suites were still being written and most
# routes were unclaimed; now that the claim set is complete, letting it run by default is the
# point of having it — a route added to the app without a test fails the run.
#
# Note for callers: any args you pass replace this line entirely (Docker CMD semantics), they do
# not merge with it.
