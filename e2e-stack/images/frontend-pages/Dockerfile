# The frontend-pages service (compose.yml): the app as Cloudflare Pages serves it in production, with the builds of a
# deploy that a test switches (server.mjs). The update cases of the installable app (specs/pwa-update.spec.ts) run
# here; the frontend service (nginx) serves none of public/_headers, public/_routes.json and functions/.
#
# The builds use the same settings as images/frontend/Dockerfile (API URL, public URL, the test switch set test.json):
# see there. build-all.sh makes the four builds one after the other.
FROM node:24-bookworm-slim AS source
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
ENV REACT_APP_API_URL=http://localhost:3000
ENV REACT_APP_PUBLIC_URL=http://frontend.e2e.test
ENV REACT_APP_FEATURE_ENV=test
ENV CI=false

FROM source AS builder
RUN sh e2e-stack/images/frontend-pages/build-all.sh

FROM node:24-bookworm-slim
# workerd (the runtime of wrangler pages dev) refuses to start without the system's certificate authorities.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# The wrangler of the deploy workflows (npm install -g wrangler@4 in dev.yml, stg.yml, prd.yml), pinned so the
# runtime of these cases does not change under them.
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
