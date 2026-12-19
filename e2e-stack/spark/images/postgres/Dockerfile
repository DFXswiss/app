# Postgres of the local Spark network: one database per operator and one for the SSP.
FROM postgres:16-alpine
COPY init.sql /docker-entrypoint-initdb.d/init.sql
