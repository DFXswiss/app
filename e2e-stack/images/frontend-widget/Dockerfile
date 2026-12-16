FROM node:24-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN cp src/index-widget.tsx src/index.tsx

ARG REACT_APP_API_URL=http://api:3000
# The app's public URL, as in a deployed widget: the frontend's origin, which the API accepts as a login
# redirect (SERVICES_URL in env/api.env; @IsUrl() rejects the TLD-less http://frontend-widget). The chunks
# still load from this image: CUSTOM_CHUNK_PATH below is absolute.
ARG REACT_APP_PUBLIC_URL=http://frontend.e2e.test
ARG REACT_APP_BUILD_ID=e2e-stack-widget
ENV REACT_APP_API_URL=${REACT_APP_API_URL}
ENV REACT_APP_PUBLIC_URL=${REACT_APP_PUBLIC_URL}
ENV REACT_APP_BUILD_ID=${REACT_APP_BUILD_ID}
# Feature switches: the switch set of the run (E2E_SWITCH_SET, as images/frontend/Dockerfile): `test` (the default),
# the tests' own set src/config/features/test.json, or `prd`, the file of Production of this checkout. Any other value
# stops the build; without a value this production build would use prd.json silently.
ARG E2E_SWITCH_SET=test
RUN case "$E2E_SWITCH_SET" in test|prd) ;; *) echo "E2E_SWITCH_SET must be test or prd (got '$E2E_SWITCH_SET')" >&2; exit 1 ;; esac
ENV REACT_APP_FEATURE_ENV=${E2E_SWITCH_SET}
ENV BUILD_PATH=./widget
ENV GENERATE_SOURCEMAP=false
ENV CUSTOM_CHUNK_PATH=http://frontend-widget/widget/
ENV CI=false

# Do not use scripts/build-widget.sh — it patches .env with public/production URLs.
RUN node scripts/generate-version.js && npx react-app-rewired build

# main.js/main.css are named after a content hash that changes whenever the widget bundle
# changes (shared translations, hooks, components, or the widget entry point itself). Render
# host.html's placeholders with the filenames this build actually produced instead of pinning
# them in the repo, so the host page can never reference a bundle that does not exist. Fail the
# build loudly if the expected file is missing, instead of silently shipping a host page whose
# script/link tag points nowhere.
RUN set -eu; \
    js_matches="$(find widget/static/js -maxdepth 1 -name 'main.*.js' ! -name '*.LICENSE.txt')"; \
    css_matches="$(find widget/static/css -maxdepth 1 -name 'main.*.css')"; \
    js_count="$(printf '%s\n' "$js_matches" | grep -c . || true)"; \
    css_count="$(printf '%s\n' "$css_matches" | grep -c . || true)"; \
    if [ "$js_count" -ne 1 ] || [ "$css_count" -ne 1 ]; then \
      echo "ERROR: expected exactly one main JS bundle and one main CSS bundle under widget/static; found JS: '$js_matches' CSS: '$css_matches'" >&2; \
      exit 1; \
    fi; \
    js_file="$(basename "$js_matches")"; \
    css_file="$(basename "$css_matches")"; \
    sed \
      -e "s|__WIDGET_JS_FILENAME__|$js_file|" \
      -e "s|__WIDGET_CSS_FILENAME__|$css_file|" \
      e2e-stack/images/frontend-widget/host.html > /app/host.html.rendered; \
    grep -qF "$js_file" /app/host.html.rendered; \
    grep -qF "$css_file" /app/host.html.rendered
# The name of the set this build used, for the setup project's check that images and tests agree (global.setup.ts).
RUN printf '%s\n' "$REACT_APP_FEATURE_ENV" > /app/e2e-switch-set.txt

FROM nginx:alpine
COPY --from=builder /app/widget /usr/share/nginx/html/widget
COPY e2e-stack/images/frontend-widget/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/host.html.rendered /usr/share/nginx/html/host.html
COPY --from=builder /app/e2e-switch-set.txt /usr/share/nginx/html/e2e-switch-set.txt
EXPOSE 80
