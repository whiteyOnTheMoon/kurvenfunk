import { Controller, Get, Param, Query } from '@nestjs/common';

import { MatchesService } from './matches.service';
import { ReadCached } from '../../infrastructure/cache/read-cache.interceptor';

@Controller('matches')
export class MatchesController {
  constructor(private readonly matchesService: MatchesService) {}

  @Get()
  @ReadCached('sport', 60)
  findSchedule(@Query('competition') competition?: string) {
    return this.matchesService.findSchedule(competition);
  }

  @Get(':id')
  @ReadCached('sport', 60)
  findById(@Param('id') id: string) {
    return this.matchesService.findById(id);
  }
}
