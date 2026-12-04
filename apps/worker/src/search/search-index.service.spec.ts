import type { SearchIndexName } from '@kurvenfunk/types';
import type { MeiliClient } from './meili-client';
import { MeiliClient as RealMeiliClient } from './meili-client';
import type { SourceRows } from './search-documents';
import { articleDocument, threadDocument } from './search-documents';
import { SearchIndexService, WATERMARK_OVERLAP_MS } from './search-index.service';

jest.mock('@kurvenfunk/database', () => ({ createPrismaClient: jest.fn() }));

type Doc = { id: string };

/** In-memory Meilisearch with swap semantics. */
function fakeMeili() {
  const indexes = new Map<string, { settings: unknown; docs: Map<string, Doc> }>();
  const client = {
    indexes,
    keys: [] as unknown[],
    ensureKey: jest.fn((...args: unknown[]) => {
      client.keys.push(args);
      return Promise.resolve();
    }),
    indexExists: jest.fn((uid: string) => Promise.resolve(indexes.has(uid))),
    createIndex: jest.fn((uid: string) => {
      indexes.set(uid, { settings: null, docs: new Map() });
      return Promise.resolve();
    }),
    deleteIndex: jest.fn((uid: string) => {
      indexes.delete(uid);
      return Promise.resolve();
    }),
    updateSettings: jest.fn((uid: string, settings: unknown) => {
      indexes.get(uid)!.settings = settings;
      return Promise.resolve();
    }),
    upsertDocuments: jest.fn((uid: string, documents: Doc[]) => {
      if (!indexes.has(uid)) indexes.set(uid, { settings: null, docs: new Map() });
      for (const doc of documents) indexes.get(uid)!.docs.set(doc.id, doc);
      return Promise.resolve();
    }),
    deleteDocuments: jest.fn((uid: string, ids: string[]) => {
      for (const id of ids) indexes.get(uid)?.docs.delete(id);
      return Promise.resolve();
    }),
    swapIndexes: jest.fn((a: string, b: string) => {
      const first = indexes.get(a)!;
      indexes.set(a, indexes.get(b)!);
      indexes.set(b, first);
      return Promise.resolve();
    }),
  };
  return client;
}

function fakeSource(rows: Map<string, boolean>, changed: () => string[]): SourceRows {
  return {
    visible: jest.fn((ids: string[] | null, afterId: string | null, take: number) => {
      const all = [...rows.entries()]
        .filter(([, visible]) => visible)
        .map(([id]) => id)
        .sort()
        .filter((id) => (ids ? ids.includes(id) : true) && (afterId ? id > afterId : true))
        .slice(0, take);
      return Promise.resolve({ documents: all.map((id) => ({ id })), lastId: all.at(-1) ?? null });
    }),
    changedSince: jest.fn(() => Promise.resolve(changed())),
  };
}

describe('Phase 24 – search indexing (230–232, 235, 236)', () => {
  const now = new Date('2026-12-03T12:00:00.000Z');
  let meili: ReturnType<typeof fakeMeili>;
  let articles: Map<string, boolean>;
  let changedArticles: string[];
  let watermark: Date | null;
  let service: SearchIndexService;
  let sources: Record<SearchIndexName, SourceRows>;
  let changedArticlesSince: jest.Mock;

  beforeEach(() => {
    meili = fakeMeili();
    articles = new Map([
      ['a1', true],
      ['a2', true],
      ['a3', false],
    ]);
    changedArticles = [];
    watermark = null;
    changedArticlesSince = jest.fn(() => Promise.resolve(changedArticles));
    sources = {
      articles: { ...fakeSource(articles, () => []), changedSince: changedArticlesSince },
      clubs: fakeSource(new Map([['c1', true]]), () => []),
      threads: fakeSource(new Map([['t1', true]]), () => []),
    };
    service = SearchIndexService.forTesting(meili as unknown as MeiliClient, sources, {
      get: () => Promise.resolve(watermark),
      set: (value) => {
        watermark = value;
        return Promise.resolve();
      },
    });
  });

  it('236: rebuilds every index from PostgreSQL with settings and swaps it in', async () => {
    await expect(service.reindex(undefined, now)).resolves.toBe(4);
    expect([...meili.indexes.keys()].sort()).toEqual(['articles', 'clubs', 'threads']);
    expect([...meili.indexes.get('articles')!.docs.keys()]).toEqual(['a1', 'a2']);
    expect(meili.indexes.get('articles')!.settings).toMatchObject({
      searchableAttributes: ['title', 'lead', 'clubNames', 'competitionName'],
    });
    expect(watermark).toEqual(now);
    expect(meili.ensureKey).toHaveBeenCalledWith(
      '5f1e3c3a-6b7d-4c56-9a2b-24a0c0de5ea5',
      'kurvenfunk-public-search',
      ['search'],
      ['articles', 'clubs', 'threads'],
    );
  });

  it('236: a rebuild replaces stale documents without an empty index in between', async () => {
    await service.reindex(undefined, now);
    meili.indexes.get('articles')!.docs.set('stale', { id: 'stale' });
    await service.reindex(['articles'], now);
    expect([...meili.indexes.get('articles')!.docs.keys()]).toEqual(['a1', 'a2']);
    expect(meili.swapIndexes).toHaveBeenCalledWith('articles', 'articles_rebuild');
    expect(meili.indexes.has('articles_rebuild')).toBe(false);
  });

  it('235: first sync without watermark performs a full rebuild', async () => {
    await service.sync(now);
    expect(meili.indexes.get('clubs')!.docs.has('c1')).toBe(true);
    expect(watermark).toEqual(now);
  });

  it('235: upserts changed visible rows and removes rows that are no longer public', async () => {
    await service.reindex(undefined, new Date(now.getTime() - 60_000));
    articles.set('a2', false); // unpublished / deleted
    articles.set('a3', true); // published now
    changedArticles = ['a2', 'a3'];
    await expect(service.sync(now)).resolves.toEqual({ upserted: 1, deleted: 1 });
    expect([...meili.indexes.get('articles')!.docs.keys()].sort()).toEqual(['a1', 'a3']);
    expect(changedArticlesSince).toHaveBeenCalledWith(
      new Date(now.getTime() - 60_000 - WATERMARK_OVERLAP_MS),
    );
  });

  it('235: recreates a lost index with settings instead of auto-creating it empty', async () => {
    await service.reindex(undefined, now);
    meili.indexes.delete('threads');
    await service.sync(now);
    expect(meili.indexes.get('threads')!.settings).not.toBeNull();
    expect(meili.indexes.get('threads')!.docs.has('t1')).toBe(true);
  });
});

describe('Phase 24 – search documents contain only public fields', () => {
  it('maps articles without body, author or internal fields', () => {
    const document = articleDocument({
      id: 'a',
      slug: 'derby sieg',
      title: 'Derbysieg',
      lead: 'Lead',
      publishedAt: new Date('2026-12-01T10:00:00Z'),
      competition: { name: 'Bundesliga' },
      clubs: [{ club: { id: 'c', name: 'SK Rapid' } }],
    });
    expect(document).toEqual({
      id: 'a',
      slug: 'derby sieg',
      title: 'Derbysieg',
      lead: 'Lead',
      clubIds: ['c'],
      clubNames: ['SK Rapid'],
      competitionName: 'Bundesliga',
      publishedAt: 1796119200,
      url: '/artikel/derby%20sieg',
    });
  });

  it('links club threads to the thread page and general threads to their category', () => {
    const base = { id: 't', slug: 'x', title: 'T', lastPostAt: null };
    expect(
      threadDocument({
        ...base,
        forum: { name: 'F', club: { id: 'c', name: 'C', slug: 'rapid' }, category: { slug: 'k' } },
      }).url,
    ).toBe('/forum/verein/rapid/thema/x');
    expect(
      threadDocument({ ...base, forum: { name: 'F', club: null, category: { slug: 'k' } } }).url,
    ).toBe('/forum/kategorie/k');
  });
});

describe('Phase 24 – Meilisearch client', () => {
  it('sends the key as bearer, waits for the task and maps errors to codes', async () => {
    const fetchImpl = jest
      .fn<Promise<Response>, [string, RequestInit]>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ taskUid: 7 }), { status: 202 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'succeeded' })))
      .mockResolvedValueOnce(new Response('{}', { status: 404 }))
      .mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const client = new RealMeiliClient('http://meili:7700/', 'k', fetchImpl);
    await client.upsertDocuments('articles', [{ id: '1' }]);
    expect(fetchImpl.mock.calls[0][0]).toBe(
      'http://meili:7700/indexes/articles/documents?primaryKey=id',
    );
    expect(fetchImpl.mock.calls[0][1].headers).toMatchObject({ Authorization: 'Bearer k' });
    expect(fetchImpl.mock.calls[1][0]).toBe('http://meili:7700/tasks/7');
    await expect(client.indexExists('clubs')).resolves.toBe(false);
    await expect(client.indexExists('clubs')).rejects.toThrow('MEILI_UNAVAILABLE');
  });
});
