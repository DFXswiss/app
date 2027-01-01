# HTTPS for the hosted names of the harness (compose.yml, tls-edge): stg-app.dfx.swiss and dev-app.dfx.swiss (the
# app built for STG and DEV), stg.api.dfx.swiss and dev.api.dfx.swiss (their front-api). The certificate authority
# and the certificate are made at the first start of the container, per run, never in the image or the repository.
# Port 8081 is the DFX API of DEV for wallet-api, under its hosted name in the payment links (nginx.conf).
FROM nginx:alpine
RUN apk add --no-cache openssl
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY make-certificates.sh /docker-entrypoint.d/05-make-certificates.sh
RUN chmod +x /docker-entrypoint.d/05-make-certificates.sh
EXPOSE 443 8080 8081
