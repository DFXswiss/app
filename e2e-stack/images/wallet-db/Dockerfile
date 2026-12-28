# Postgres of wallet-api with its database roles created at first start (bind mounts are not used in this
# harness, so the init script is part of the image).
FROM postgres:16
COPY 10-roles.sql /docker-entrypoint-initdb.d/10-roles.sql
