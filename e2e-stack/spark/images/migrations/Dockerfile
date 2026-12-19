# The schema migrations of the Spark operators, from the same commit of breez/spark as images/operator
# (as migrations.dockerfile of breez/spark-sdk).
FROM debian:bookworm-20250721-slim AS source

RUN apt-get update -qq && \
    apt-get install -qq -y --no-install-recommends ca-certificates git

ARG SPARK_URL=https://github.com/breez/spark.git
ARG SPARK_COMMIT=b54845c68118197124c53eff5d0fa2db4338e3b5

WORKDIR /source
RUN git init -q && git remote add origin "$SPARK_URL" && \
    git fetch -q --depth 1 origin "$SPARK_COMMIT" && git checkout -q FETCH_HEAD


FROM arigaio/atlas:0.36.0

COPY --from=source /source/spark/so/ent/migrate/migrations/ /migrations/
