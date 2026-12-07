import { Injectable } from '@nestjs/common';

import { ApiResponse } from '@/common/responses/api-response';

import type { ApiResponseEnvelope } from '@/common/responses/api-response';
import type {
  DailyChallengeAnswerResponseDto,
  DailyChallengeHistoryResponseDto,
} from '../../dto/response/daily-challenge-history-response.dto';
import type { DailyChallengeResponseDto } from '../../dto/response/daily-challenge-response.dto';

@Injectable()
export class DailyChallengePresenter {
  private static readonly ok = <T>(payload: T): ApiResponseEnvelope<T> => ApiResponse.ok(payload);

  readonly getToday = DailyChallengePresenter.ok<DailyChallengeResponseDto>;
  readonly getHistory = (payload: DailyChallengeHistoryResponseDto) =>
    ApiResponse.page(payload.items, payload.pagination);
  readonly submitAnswer = DailyChallengePresenter.ok<DailyChallengeAnswerResponseDto>;
}
