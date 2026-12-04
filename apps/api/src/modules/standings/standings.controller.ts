import { Controller, Get, Param } from '@nestjs/common';

import { StandingsService } from './standings.service';
import { ReadCached } from '../../infrastructure/cache/read-cache.interceptor';

@Controller('standings')
export class StandingsController {
  constructor(private readonly standingsService: StandingsService) {}

  @Get(':competitionSlug')
  @ReadCached('sport', 60)
  findCurrent(@Param('competitionSlug') competitionSlug: string) {
    return this.standingsService.findCurrent(competitionSlug);
  }
}
