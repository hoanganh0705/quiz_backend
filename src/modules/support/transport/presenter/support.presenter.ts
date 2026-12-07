import { Injectable } from '@nestjs/common';

import { ApiResponse } from '@/common/responses/api-response';

import type { ApiResponseEnvelope } from '@/common/responses/api-response';
import type {
  ContactFormResponseDto,
  FaqCategoryDto,
  SupportArticleDto,
  SupportInfoDto,
} from '../../dto/support.dto';

@Injectable()
export class SupportPresenter {
  getInfo(info: SupportInfoDto): ApiResponseEnvelope<SupportInfoDto> {
    return ApiResponse.ok(info);
  }

  getFaqs(faqs: FaqCategoryDto[]): ApiResponseEnvelope<FaqCategoryDto[]> {
    return ApiResponse.ok(faqs);
  }

  getArticles(articles: SupportArticleDto[]): ApiResponseEnvelope<SupportArticleDto[]> {
    return ApiResponse.ok(articles);
  }

  submitContact(response: ContactFormResponseDto): ApiResponseEnvelope<ContactFormResponseDto> {
    return ApiResponse.created(response);
  }
}
