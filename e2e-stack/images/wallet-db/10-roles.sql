-- The database of wallet-api in the harness. As in the deployed environments (wallet-api docs/sync-service.md,
-- "Database roles"), the infrastructure creates the two group roles before the migrations run and one login in
-- each: wallet-api answers requests as `wallet_api_e2e`, the sync service works as `wallet_sync_e2e`, and the
-- migrations run as the schema owner `wallet` (MIGRATION_DATABASE_URL). Throwaway credentials of this harness.
CREATE ROLE wallet_api NOLOGIN;
CREATE ROLE wallet_sync NOLOGIN;
CREATE ROLE wallet_api_e2e LOGIN PASSWORD 'wallet_api_e2e' IN ROLE wallet_api;
CREATE ROLE wallet_sync_e2e LOGIN PASSWORD 'wallet_sync_e2e' IN ROLE wallet_sync;
