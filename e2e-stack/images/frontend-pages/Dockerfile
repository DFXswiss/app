# The frontend-pages service (compose.yml): the app as Cloudflare Pages serves it in production, with the builds of a
# deploy that a test switches (server.mjs). The update cases of the installable app (specs/pwa-update.spec.ts) run
# here; the frontend service (nginx) serves none of public/_headers, public/_routes.json and functions/.
#
# The builds use the same settings as images/frontend/Dockerfile (API URL, public URL, the switch set of the run):
# see there. build-all.sh makes the four builds one after the other.
FROM node:24-bookworm-slim AS source
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
ENV REACT_APP_API_URL=http://localhost:3000
ENV REACT_APP_PUBLIC_URL=http://frontend.e2e.test
# Feature switches: the switch set of the run (E2E_SWITCH_SET, scripts/up.sh and full-stack-e2e.yml), as for every
# other app build of the harness: `test` (the default, src/config/features/test.json) or `prd` (prd.json of this
# checkout). Any other value stops the build.
ARG E2E_SWITCH_SET=test
RUN case "$E2E_SWITCH_SET" in test|prd) ;; *) echo "E2E_SWITCH_SET must be test or prd (got '$E2E_SWITCH_SET')" >&2; exit 1 ;; esac
ENV REACT_APP_FEATURE_ENV=${E2E_SWITCH_SET}
ENV CI=false

FROM source AS builder
RUN sh e2e-stack/images/frontend-pages/build-all.sh

FROM node:24-bookworm-slim
# workerd (the runtime of wrangler pages dev) refuses to start without the system's certificate authorities.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# The wrangler of the production deploy (prd.yml and scripts/deploy-prd-by-hand.sh pin this version; dev.yml and
# stg.yml install wrangler@4), pinned so the runtime of these cases does not change under them.
ARG WRANGLER_VERSION=4.173.1
RUN npm install -g "wrangler@${WRANGLER_VERSION}" && npm cache clean --force
# The sandbox network has no internet, and wrangler makes no call outside it: it neither reports usage, nor looks for
# a newer version, nor fetches the Request.cf object from workers.cloudflare.com (a placeholder object instead).
ENV WRANGLER_SEND_METRICS=false
ENV CLOUDFLARE_CF_FETCH_ENABLED=false
ENV NO_UPDATE_NOTIFIER=1
ENV CI=true
COPY functions /srv/functions
COPY --from=builder /builds /builds
COPY e2e-stack/images/frontend-pages/server.mjs /srv/server.mjs
EXPOSE 80 8099
CMD ["node", "/srv/server.mjs"]
