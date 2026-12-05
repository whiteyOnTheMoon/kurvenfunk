-- Phase 32.303: read-only test-data audit for any environment.
-- Prints one line "check|count" per check; every count must be 0 before the
-- beta (STAGING/PROD). Only aggregates leave the database, no personal data.
-- Markers: identities that never come from Keycloak (subjects that are not
-- a UUID), the slug prefixes of seeds, perf volume and fixtures, and
-- everything imported by a fake provider.
\set ON_ERROR_STOP on
SET default_transaction_read_only = on;
WITH marker AS (
  SELECT '^(seed|perf|demo|mock|test|e2e|qa|fixture|sample|fake|synthetic|lasttest)-' AS pattern
)
SELECT 'users_without_keycloak_identity|' || count(*) FROM "User"
  WHERE "keycloakSubject" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND "keycloakSubject" NOT LIKE 'deleted:%'
UNION ALL
SELECT 'users_with_test_nickname|' || count(*) FROM "User"
  WHERE nickname ~* '^(kf-p1[79]|seed|perf|demo|mock|test|e2e|qa|fixture|synthetic)[-_]'
UNION ALL
SELECT 'articles_with_test_slug|' || count(*) FROM "Article" t, marker WHERE t.slug ~* marker.pattern
UNION ALL
SELECT 'clubs_with_test_slug|' || count(*) FROM "Club" t, marker WHERE t.slug ~* marker.pattern
UNION ALL
SELECT 'competitions_with_test_slug|' || count(*) FROM "Competition" t, marker WHERE t.slug ~* marker.pattern
UNION ALL
SELECT 'forum_categories_with_test_slug|' || count(*) FROM "ForumCategory" t, marker WHERE t.slug ~* marker.pattern
UNION ALL
SELECT 'forums_with_test_slug|' || count(*) FROM "Forum" t, marker WHERE t.slug ~* marker.pattern
UNION ALL
SELECT 'threads_with_test_slug|' || count(*) FROM "Thread" t, marker WHERE t.slug ~* marker.pattern
UNION ALL
SELECT 'fake_providers|' || count(*) FROM "Provider" WHERE key ~* '(fake|mock|demo|test)'
UNION ALL
SELECT 'fake_import_jobs|' || count(*) FROM "ImportJob" j JOIN "Provider" p ON p.id = j."providerId"
  WHERE p.key ~* '(fake|mock|demo|test)'
UNION ALL
SELECT 'fake_import_records|' || count(*) FROM "ImportRecord" r JOIN "Provider" p ON p.id = r."providerId"
  WHERE p.key ~* '(fake|mock|demo|test)'
UNION ALL
SELECT 'articles_from_fake_provider|' || count(*) FROM "Article" a
  JOIN "ImportRecord" r ON r.id = a."importRecordId" JOIN "Provider" p ON p.id = r."providerId"
  WHERE p.key ~* '(fake|mock|demo|test)'
UNION ALL
SELECT 'entity_matches_from_fake_provider|' || count(*) FROM "EntityMatch" e JOIN "Provider" p ON p.id = e."providerId"
  WHERE p.key ~* '(fake|mock|demo|test)';
