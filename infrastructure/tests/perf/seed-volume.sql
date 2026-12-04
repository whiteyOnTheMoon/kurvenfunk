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

-- Phase 30: varied club colours (white, yellow, light blue … the hard cases
-- for contrast) and a Bundesliga schedule/table, so the accessibility and
-- SEO checks see club theming, match pages and SportsEvent data.
UPDATE "Club" c SET "color1Hex" = v.hex, "color1Rgba" = v.rgba
FROM (VALUES
  (1, '#FFFFFF', 'rgba(255, 255, 255, 1)'), (2, '#FFD700', 'rgba(255, 215, 0, 1)'),
  (3, '#00A3E0', 'rgba(0, 163, 224, 1)'),   (4, '#E30613', 'rgba(227, 6, 19, 1)'),
  (5, '#007A3D', 'rgba(0, 122, 61, 1)'),    (6, '#6A0DAD', 'rgba(106, 13, 173, 1)'),
  (7, '#000000', 'rgba(0, 0, 0, 1)'),       (8, '#FF6600', 'rgba(255, 102, 0, 1)'),
  (9, '#8B0000', 'rgba(139, 0, 0, 1)'),     (10, '#C0C0C0', 'rgba(192, 192, 192, 1)'),
  (11, '#003399', 'rgba(0, 51, 153, 1)'),   (12, '#FFEE00', 'rgba(255, 238, 0, 1)')
) AS v(n, hex, rgba)
WHERE c.slug = 'perf-club-' || v.n;

INSERT INTO "Competition" (id, name, "shortName", slug, type, "updatedAt")
VALUES ('00000000-0000-4000-8000-0000000000b1', 'Perf Bundesliga', 'BL', 'austrian-bundesliga', 'LEAGUE', now());
INSERT INTO "Season" (id, "competitionId", name, slug, "startDate", "endDate", status, active, "updatedAt")
VALUES ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000b1', '2026/27', '2026-27',
        (now() - interval '120 days')::date, (now() + interval '180 days')::date, 'ACTIVE', true, now());
INSERT INTO "Stage" (id, "seasonId", name, slug, type, sequence, "updatedAt")
VALUES ('00000000-0000-4000-8000-0000000000b3', '00000000-0000-4000-8000-0000000000b2', 'Grunddurchgang',
        'grunddurchgang', 'REGULAR', 1, now());

-- 22 matchdays of 6 games; the first 12 are played.
INSERT INTO "Match" (id, "homeClubId", "awayClubId", "competitionId", "seasonId", "stageId", kickoff, matchday, status, "homeScore", "awayScore", "updatedAt")
SELECT gen_random_uuid(),
       ('00000000-0000-4000-8000-0000000001' || lpad(((d + i) % 12 + 1)::text, 2, '0'))::uuid,
       ('00000000-0000-4000-8000-0000000001' || lpad(((d + 11 - i) % 12 + 1)::text, 2, '0'))::uuid,
       '00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b2',
       '00000000-0000-4000-8000-0000000000b3',
       now() + ((d - 12) * 7 || ' days')::interval + (i || ' hours')::interval, d,
       CASE WHEN d <= 12 THEN 'FINISHED'::"MatchStatus" ELSE 'SCHEDULED'::"MatchStatus" END,
       CASE WHEN d <= 12 THEN (d + i) % 4 END, CASE WHEN d <= 12 THEN (d * i) % 3 END, now()
FROM generate_series(1, 22) d, generate_series(0, 5) i;

INSERT INTO "Standing" (id, "competitionId", "seasonId", "stageId", "clubId", position, played, won, drawn, lost, "goalsFor", "goalsAgainst", "goalDifference", points, "updatedAt")
SELECT gen_random_uuid(), '00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b2',
       '00000000-0000-4000-8000-0000000000b3',
       ('00000000-0000-4000-8000-0000000001' || lpad(g::text, 2, '0'))::uuid,
       g, 12, 12 - g, g % 3, g - g % 3, 30 - g, 10 + g, 20 - 2 * g, 3 * (12 - g) + g % 3, now()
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
