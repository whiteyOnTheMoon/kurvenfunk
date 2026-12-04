/**
 * Minimal Meilisearch REST client (v1.x). Writes are asynchronous tasks in
 * Meilisearch; every write here waits for its task so callers know the
 * index state. The master key is server-side only and never logged.
 */
export class MeiliError extends Error {
  constructor(code: string) {
    super(code);
  }
}

interface Task {
  taskUid: number;
}

const TIMEOUT_MS = 10_000;
const TASK_TIMEOUT_MS = 120_000;

export class MeiliClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.baseUrl.replace(/\/$/u, '') + path, {
        method,
        headers: {
          Authorization: 'Bearer ' + this.apiKey,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new MeiliError('MEILI_UNAVAILABLE');
    }
    if (response.status === 404) throw new MeiliError('MEILI_NOT_FOUND');
    if (!response.ok) throw new MeiliError('MEILI_HTTP_' + response.status);
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  private async waitFor(task: Task): Promise<void> {
    const deadline = Date.now() + TASK_TIMEOUT_MS;
    for (let delay = 50; Date.now() < deadline; delay = Math.min(delay * 2, 1_000)) {
      const state = await this.request<{ status: string; error?: { code?: string } }>(
        'GET',
        '/tasks/' + task.taskUid,
      );
      if (state.status === 'succeeded') return;
      if (state.status === 'failed' || state.status === 'canceled') {
        throw new MeiliError('MEILI_TASK_' + (state.error?.code ?? state.status).toUpperCase());
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    throw new MeiliError('MEILI_TASK_TIMEOUT');
  }

  async indexExists(uid: string): Promise<boolean> {
    try {
      await this.request('GET', '/indexes/' + encodeURIComponent(uid));
      return true;
    } catch (error) {
      if (error instanceof MeiliError && error.message === 'MEILI_NOT_FOUND') return false;
      throw error;
    }
  }

  async createIndex(uid: string): Promise<void> {
    await this.waitFor(await this.request<Task>('POST', '/indexes', { uid, primaryKey: 'id' }));
  }

  async deleteIndex(uid: string): Promise<void> {
    try {
      await this.waitFor(await this.request<Task>('DELETE', '/indexes/' + encodeURIComponent(uid)));
    } catch (error) {
      if (!(error instanceof MeiliError && error.message === 'MEILI_NOT_FOUND')) throw error;
    }
  }

  async updateSettings(uid: string, settings: Record<string, unknown>): Promise<void> {
    await this.waitFor(
      await this.request<Task>(
        'PATCH',
        '/indexes/' + encodeURIComponent(uid) + '/settings',
        settings,
      ),
    );
  }

  async upsertDocuments(uid: string, documents: readonly object[]): Promise<void> {
    if (documents.length === 0) return;
    await this.waitFor(
      await this.request<Task>(
        'POST',
        '/indexes/' + encodeURIComponent(uid) + '/documents?primaryKey=id',
        documents,
      ),
    );
  }

  async deleteDocuments(uid: string, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.waitFor(
      await this.request<Task>(
        'POST',
        '/indexes/' + encodeURIComponent(uid) + '/documents/delete-batch',
        ids,
      ),
    );
  }

  /** Atomically exchanges the content of two indexes. */
  async swapIndexes(first: string, second: string): Promise<void> {
    await this.waitFor(
      await this.request<Task>('POST', '/swap-indexes', [{ indexes: [first, second] }]),
    );
  }

  /**
   * Ensures a key with exactly `actions` on `indexes` under a fixed uid.
   * Actions cannot be changed on an existing key, so a drifted key is
   * deleted and recreated (same uid, therefore the same derived value).
   */
  async ensureKey(uid: string, name: string, actions: string[], indexes: string[]): Promise<void> {
    const path = '/keys/' + encodeURIComponent(uid);
    try {
      const key = await this.request<{ actions: string[]; indexes: string[]; expiresAt: unknown }>(
        'GET',
        path,
      );
      const same = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();
      if (same(key.actions, actions) && same(key.indexes, indexes) && key.expiresAt === null) {
        return;
      }
      await this.request('DELETE', path);
    } catch (error) {
      if (!(error instanceof MeiliError && error.message === 'MEILI_NOT_FOUND')) throw error;
    }
    await this.request('POST', '/keys', { uid, name, actions, indexes, expiresAt: null });
  }
}
