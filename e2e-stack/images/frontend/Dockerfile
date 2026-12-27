FROM node:24-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .

# Default is intentionally a loopback address, not "http://api:3000": CRA bakes this value
# into the JS bundle at build time, so it must be an address the *browser* can reach, not
# just the container running nginx. "http://api:3000" only resolves from inside the sandbox
# network; a host browser (manual exploration) cannot resolve "api" at all.
# "http://localhost:3000" works from both places instead: inside the `tests` container it
# hits the socat forwarder (images/playwright/entrypoint.sh) relaying to front-api; on the
# host it hits the published proxy port that forwards to the same front-api. front-api sends
# /v1/wallet/* to wallet-api and every other path it does not answer itself to the real API. See
# e2e-stack/README.md ("Manual exploration") for the full explanation.
# Keep it a plain-http local address for the `frontend` service: on localhost the passkey wallet takes
# its environment from this URL (walletEnvForHost in src/components/home/wallet/passkey-host.ts), and an
# https STG, DEV or production API URL here would move the wallet off `loc`, away from the harness's
# wallet-api (relying party `localhost` on http://localhost:3001). The services frontend-stg and
# frontend-dev (compose.yml) set the hosted API URL on purpose, with REACT_APP_PUBLIC_URL as scripts/build.sh
# sets them for stg and dev; their feature switches are the switch set below, like every build here.
ARG REACT_APP_API_URL=http://localhost:3000
# Browser origin. Needs a top-level domain: @IsUrl() rejects http://frontend/...
ARG REACT_APP_PUBLIC_URL=http://frontend.e2e.test
ARG REACT_APP_BUILD_ID=e2e-stack
ENV REACT_APP_API_URL=${REACT_APP_API_URL}
ENV REACT_APP_PUBLIC_URL=${REACT_APP_PUBLIC_URL}
ENV REACT_APP_BUILD_ID=${REACT_APP_BUILD_ID}
# Feature switches: the switch set of the run (E2E_SWITCH_SET, scripts/up.sh and full-stack-e2e.yml) for every build
# of the harness, the STG and DEV builds included: `test` (the default) is the tests' own set
# src/config/features/test.json, every switch on; `prd` is the file of Production src/config/features/prd.json of this
# checkout. Any other value stops the build; without a value this production build would use prd.json silently.
ARG E2E_SWITCH_SET=test
RUN case "$E2E_SWITCH_SET" in test|prd) ;; *) echo "E2E_SWITCH_SET must be test or prd (got '$E2E_SWITCH_SET')" >&2; exit 1 ;; esac
ENV REACT_APP_FEATURE_ENV=${E2E_SWITCH_SET}
ENV CI=false

# Do not use `npm run build` — scripts/build.sh patches .env with a public API URL.
RUN node scripts/generate-version.js && npx react-app-rewired build
# The name of the set this build used, for the setup project's check that images and tests agree (global.setup.ts).
RUN printf '%s\n' "$REACT_APP_FEATURE_ENV" > build/e2e-switch-set.txt

FROM nginx:alpine
COPY --from=builder /app/build /usr/share/nginx/html
COPY e2e-stack/images/frontend/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
