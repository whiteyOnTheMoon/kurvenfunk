import { Global, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';

import { disconnectApiDatabase } from './api-database';

/**
 * Single owner of the shared API database pool. onApplicationShutdown runs
 * after every provider's onModuleDestroy, so no service loses its
 * connection while the application is still shutting down.
 */
@Injectable()
export class ApiDatabaseLifecycle implements OnApplicationShutdown {
  async onApplicationShutdown(): Promise<void> {
    await disconnectApiDatabase();
  }
}

@Global()
@Module({ providers: [ApiDatabaseLifecycle] })
export class ApiDatabaseModule {}
