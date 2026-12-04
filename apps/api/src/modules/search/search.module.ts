import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { SearchController } from './search.controller';
import { SearchService } from './search.service';

@Module({
  controllers: [SearchController],
  providers: [
    {
      provide: SearchService,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => new SearchService(config),
    },
  ],
})
export class SearchModule {}
