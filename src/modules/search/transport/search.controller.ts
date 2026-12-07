import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { SEARCH_THROTTLE_VALUES } from '@/core/config';

import { Public } from '@/common/decorators/public.decorator';
import { ApiOkResource } from '@/common/swagger/api-ok';

import { SearchApplicationService } from '../application/search.application.service';
import { SearchQueryDto, SearchResponseDto } from '../dto';
import { SearchPresenter } from './search.presenter';

@ApiTags('search')
@Controller('search')
export class SearchController {
  constructor(
    private readonly searchApplicationService: SearchApplicationService,
    private readonly presenter: SearchPresenter,
  ) {}

  @Get()
  @Public()
  @Throttle({ default: SEARCH_THROTTLE_VALUES.search })
  @ApiOkResource(SearchResponseDto, {
    description:
      'Aggregated full-text search results across users, quizzes, comments, categories, and tags',
  })
  async getSearchResults(@Query() query: SearchQueryDto) {
    const result = await this.searchApplicationService.search(query.q, query.limit);
    return this.presenter.search(result);
  }
}
