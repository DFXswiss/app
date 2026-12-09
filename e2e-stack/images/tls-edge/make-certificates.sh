#!/bin/sh
# Makes, once per volume, a certificate authority of this run and one certificate for the four hosted names it
# signs. The tests container trusts /tls/ca.pem (images/playwright/entrypoint.sh); nothing else does. The private
# keys stay in the volume e2e-tls, which `down -v` removes.
set -eu

dir=/tls
[ -s "$dir/server.pem" ] && [ -s "$dir/server.key" ] && [ -s "$dir/ca.pem" ] && exit 0

work="$(mktemp -d)"
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 2 \
  -subj "/CN=DFX e2e-stack test CA $(date -u +%Y%m%dT%H%M%SZ)" \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
  -addext "keyUsage=critical,keyCertSign,cRLSign" \
  -keyout "$work/ca.key" -out "$work/ca.pem" 2>/dev/null
openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
  -subj "/CN=stg-app.dfx.swiss" -keyout "$work/server.key" -out "$work/server.csr" 2>/dev/null
cat > "$work/server.ext" <<'EXT'
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=serverAuth
subjectAltName=DNS:stg-app.dfx.swiss,DNS:dev-app.dfx.swiss,DNS:stg.api.dfx.swiss,DNS:dev.api.dfx.swiss
EXT
openssl x509 -req -in "$work/server.csr" -CA "$work/ca.pem" -CAkey "$work/ca.key" -CAcreateserial -days 2 \
  -extfile "$work/server.ext" -out "$work/server.pem" 2>/dev/null

install -m 0644 "$work/ca.pem" "$dir/ca.pem"
install -m 0644 "$work/server.pem" "$dir/server.pem"
install -m 0600 "$work/server.key" "$dir/server.key"
rm -rf "$work"
