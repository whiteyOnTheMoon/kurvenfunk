-- Phase 27.259/260: synthetic production-like volume for query-plan checks.
-- Only for disposable databases. Every row is marked with the "perf-" prefix.
-- Hot spots are deliberate: one article, one thread and one user carry far
-- more rows than average, like a derby day.
\set ON_ERROR_STOP on
SET synchronous_commit = off;

INSERT INTO "Competition" (id, name, slug, type, "updatedAt")
VALUES ('00000000-0000-4000-8000-0000000000c1', 'Perf Liga', 'perf-liga', 'LEAGUE', now());

INSERT INTO "Club" (id, name, slug, "color1Hex", "color1Rgba", "updatedAt")
SELECT ('00000000-0000-4000-8000-0000000001' || lpad(g::text, 2, '0'))::uuid,
       'Perf Club ' || g, 'perf-club-' || g, '#112233', 'rgba(17, 34, 51, 1)', now()
FROM generate_series(1, 12) g;

INSERT INTO "User" (id, "keycloakSubject", nickname, "onboardingCompleted", "fanPreference", "favoriteClubId", "updatedAt")
SELECT gen_random_uuid(), 'perf-subject-' || g, 'perfuser' || g, true,
       CASE WHEN g % 3 = 0 THEN 'NEUTRAL'::"FanPreference" ELSE 'CLUB'::"FanPreference" END,
       CASE WHEN g % 3 = 0 THEN NULL
            ELSE ('00000000-0000-4000-8000-0000000001' || lpad((g % 12 + 1)::text, 2, '0'))::uuid END,
       now()
FROM generate_series(1, 5000) g;

-- Lookups by position through one array per entity keep the seed linear.
CREATE TEMP TABLE perf_users AS
SELECT id, row_number() OVER (ORDER BY "keycloakSubject") AS n FROM "User"
WHERE "keycloakSubject" LIKE 'perf-subject-%';
CREATE TEMP TABLE perf_user_ids AS SELECT array_agg(id ORDER BY n) AS ids FROM perf_users;

-- 30 000 published articles over ~2 years, newest first matters.
INSERT INTO "Article" (id, title, slug, content, status, "publishedAt", "competitionId", "isTopNews", "updatedAt", "createdAt")
SELECT gen_random_uuid(), 'Perf Artikel ' || g, 'perf-artikel-' || g, '{"type":"doc","content":[]}'::jsonb,
       CASE WHEN g % 50 = 0 THEN 'DRAFT'::"ArticleStatus" ELSE 'PUBLISHED'::"ArticleStatus" END,
       CASE WHEN g % 50 = 0 THEN NULL ELSE now() - (g || ' minutes')::interval * 35 END,
       CASE WHEN g % 4 = 0 THEN NULL ELSE '00000000-0000-4000-8000-0000000000c1'::uuid END,
       g % 97 = 0, now(), now() - (g || ' minutes')::interval * 35
FROM generate_series(1, 30000) g;

CREATE TEMP TABLE perf_articles AS
SELECT id, row_number() OVER (ORDER BY "createdAt" DESC) AS n FROM "Article" WHERE slug LIKE 'perf-artikel-%';
CREATE TEMP TABLE perf_article_ids AS SELECT array_agg(id ORDER BY n) AS ids FROM perf_articles;

INSERT INTO "ArticleClub" ("articleId", "clubId")
SELECT a.id, ('00000000-0000-4000-8000-0000000001' || lpad((a.n % 12 + 1)::text, 2, '0'))::uuid
FROM perf_articles a
UNION ALL
SELECT a.id, ('00000000-0000-4000-8000-0000000001' || lpad(((a.n + 5) % 12 + 1)::text, 2, '0'))::uuid
FROM perf_articles a WHERE a.n % 3 = 0;

-- 300 000 comments: 20 000 on the newest article, the rest spread.
INSERT INTO "Comment" (id, "articleId", "authorId", body, status, "createdAt", "updatedAt")
SELECT gen_random_uuid(),
       a.ids[CASE WHEN g <= 20000 THEN 1 ELSE (g % 29999) + 2 END],
       u.ids[(g % 5000) + 1],
       'Perf Kommentar ' || g,
       CASE WHEN g % 40 = 0 THEN 'DELETED'::"CommentStatus" ELSE 'VISIBLE'::"CommentStatus" END,
       now() - (g || ' seconds')::interval, now()
FROM generate_series(1, 300000) g, perf_article_ids a, perf_user_ids u;

-- Reactions on the hot article's comments (popular sort).
INSERT INTO "Reaction" (id, "userId", type, "commentId", "updatedAt")
SELECT gen_random_uuid(), u.id, 'LIKE', c.id, now()
FROM (SELECT id, row_number() OVER () AS n FROM "Comment"
      WHERE "articleId" = (SELECT id FROM perf_articles WHERE n = 1) LIMIT 20000) c
JOIN perf_users u ON u.n <= (c.n % 10) + 1;

INSERT INTO "ForumCategory" (id, name, slug, "updatedAt")
VALUES ('00000000-0000-4000-8000-0000000000f1', 'Perf Vereine', 'perf-vereine', now());

INSERT INTO "Forum" (id, "categoryId", name, slug, "clubId", "updatedAt")
SELECT ('00000000-0000-4000-8000-0000000002' || lpad(g::text, 2, '0'))::uuid,
       '00000000-0000-4000-8000-0000000000f1', 'Perf Forum ' || g, 'perf-forum-' || g,
       ('00000000-0000-4000-8000-0000000001' || lpad(g::text, 2, '0'))::uuid, now()
FROM generate_series(1, 12) g;

-- 12 000 threads, 1 000 per forum.
INSERT INTO "Thread" (id, "forumId", "authorId", title, slug, "lastPostAt", "createdAt", "updatedAt")
SELECT gen_random_uuid(),
       ('00000000-0000-4000-8000-0000000002' || lpad((g % 12 + 1)::text, 2, '0'))::uuid,
       u.ids[(g % 5000) + 1],
       'Perf Thema ' || g, 'perf-thema-' || g,
       now() - (g || ' minutes')::interval, now() - (g || ' minutes')::interval, now()
FROM generate_series(1, 12000) g, perf_user_ids u;

CREATE TEMP TABLE perf_threads AS
SELECT id, row_number() OVER (ORDER BY "createdAt" DESC) AS n FROM "Thread" WHERE slug LIKE 'perf-thema-%';

-- 300 000 posts: 20 000 in the newest thread, 23-24 in every other one.
INSERT INTO "Post" (id, "threadId", "authorId", "sequenceNumber", content, "createdAt", "updatedAt")
SELECT gen_random_uuid(), t.id, u.ids[(s.seq % 5000) + 1],
       s.seq, 'Perf Beitrag ' || s.seq, now() - ((t.n * 100000 - s.seq) || ' seconds')::interval, now()
FROM perf_threads t
CROSS JOIN perf_user_ids u
CROSS JOIN LATERAL generate_series(1, CASE WHEN t.n = 1 THEN 20000 ELSE 23 + (t.n % 2)::int END) AS s(seq);

UPDATE "Thread" t SET "postCount" = p.cnt, "lastPostSequenceNumber" = p.cnt
FROM (SELECT "threadId", count(*)::int AS cnt FROM "Post" GROUP BY 1) p
WHERE p."threadId" = t.id;

-- 200 000 notifications: 20 000 for the first user.
INSERT INTO "Notification" (id, "userId", type, title, body, "readAt", "createdAt", "updatedAt")
SELECT gen_random_uuid(),
       u.ids[CASE WHEN g <= 20000 THEN 1 ELSE (g % 4999) + 2 END],
       'THREAD_REPLY', 'Perf Benachrichtigung', 'Neue Antwort',
       CASE WHEN g % 3 = 0 THEN NULL ELSE now() END,
       now() - (g || ' seconds')::interval, now()
FROM generate_series(1, 200000) g, perf_user_ids u;

ANALYZE;
