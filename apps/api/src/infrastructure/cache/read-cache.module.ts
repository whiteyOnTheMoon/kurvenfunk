import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ReadCacheInterceptor } from './read-cache.interceptor';
import { ReadCacheService } from './read-cache.service';

@Global()
@Module({
  providers: [
    {
      provide: ReadCacheService,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => new ReadCacheService(config),
    },
    ReadCacheInterceptor,
  ],
  exports: [ReadCacheService, ReadCacheInterceptor],
})
export class ReadCacheModule {}
