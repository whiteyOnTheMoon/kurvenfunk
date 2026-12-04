-- Phase 27.261: query statistics for slow-query monitoring.
-- The view only returns data where the server preloads the library
-- (compose.yml: shared_preload_libraries=pg_stat_statements). Creating the
-- extension is harmless elsewhere, e.g. in CI service containers.
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
