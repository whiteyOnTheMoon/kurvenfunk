import {
  SEARCH_QUERY_MAX_LENGTH,
  SEARCH_RESULTS_PER_GROUP_MAX,
  type SearchResponse,
} from '@kurvenfunk/types';
import { Controller, Get, Header, Query } from '@nestjs/common';
import { z } from 'zod';

import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { IpLimited } from '../bans/ip-limited.decorator';
import { SearchService } from './search.service';

export const searchQuerySchema = z
  .object({
    q: z.string().trim().min(2).max(SEARCH_QUERY_MAX_LENGTH),
    limit: z.coerce.number().int().min(1).max(SEARCH_RESULTS_PER_GROUP_MAX).default(5),
    // Public favourite-club hint from the client; only affects ordering.
    club: z.uuid().optional(),
  })
  .strict();

type SearchQueryInput = z.infer<typeof searchQuerySchema>;

/** Public: the index only contains publicly visible content. */
@Controller('search')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get()
  @IpLimited('search')
  @Header('Cache-Control', 'public, max-age=30')
  find(
    @Query(new ZodValidationPipe(searchQuerySchema)) query: SearchQueryInput,
  ): Promise<SearchResponse> {
    return this.search.search({ q: query.q, limit: query.limit, favoriteClubId: query.club });
  }
}
