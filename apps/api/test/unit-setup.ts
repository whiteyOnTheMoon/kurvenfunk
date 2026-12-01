// Each unit test mocks its own Prisma client. Drop the process-wide shared
// API client between tests so a service built in one test never reuses the
// mock of a previous one (see src/infrastructure/database/api-database.ts).
beforeEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('kurvenfunk.api-database')];
});
