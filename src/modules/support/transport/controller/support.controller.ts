import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiExtraModels, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { Public } from '@/common/decorators/public.decorator';
import { ApiCreatedResource, ApiOkResource } from '@/common/swagger/api-ok';

import { SupportService } from '../../application/support.service';
import {
  ContactFormDto,
  ContactFormResponseDto,
  FaqCategoryDto,
  SupportArticleDto,
  SupportInfoDto,
} from '../../dto/support.dto';
import { SupportPresenter } from '../presenter/support.presenter';

@ApiTags('Support')
@ApiExtraModels(FaqCategoryDto, SupportArticleDto, ContactFormResponseDto, SupportInfoDto)
@Controller('support')
export class SupportController {
  constructor(
    private readonly supportService: SupportService,
    private readonly presenter: SupportPresenter,
  ) {}

  @Get('info')
  @Public()
  @ApiOperation({ summary: 'Get support direct contact metadata and service hours' })
  @ApiOkResource(SupportInfoDto, {
    description: 'Support contact metadata returned successfully',
  })
  getInfo() {
    return this.presenter.getInfo(this.supportService.getInfo());
  }

  @Get('faqs')
  @Public()
  @ApiOperation({ summary: 'Get list of frequently asked questions grouped by category' })
  @ApiOkResource(FaqCategoryDto, {
    description: 'Frequently asked questions categories returned successfully',
  })
  getFaqs() {
    return this.presenter.getFaqs(this.supportService.getFaqs());
  }

  @Get('articles')
  @Public()
  @ApiOperation({ summary: 'Get list of support knowledge base articles' })
  @ApiOkResource(SupportArticleDto, {
    description: 'Support articles returned successfully',
  })
  getArticles() {
    return this.presenter.getArticles(this.supportService.getArticles());
  }

  @Post('contact')
  @Public()
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Submit a support contact form inquiry' })
  @ApiCreatedResource(ContactFormResponseDto, {
    description: 'Support ticket successfully submitted',
  })
  async submitContact(@Body() dto: ContactFormDto) {
    const response = await this.supportService.submitContact(dto);
    return this.presenter.submitContact(response);
  }
}
