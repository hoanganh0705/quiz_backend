import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import {
  ApiExtraModels,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '@/common/decorators/public.decorator';
import { SupportService } from '../../application/support.service';
import {
  ContactFormDto,
  ContactFormResponseDto,
  FaqCategoryDto,
  SupportArticleDto,
  SupportInfoDto,
} from '../../dto/support.dto';

@ApiTags('Support')
@ApiExtraModels(FaqCategoryDto, SupportArticleDto, ContactFormResponseDto, SupportInfoDto)
@Controller('support')
export class SupportController {
  constructor(private readonly supportService: SupportService) {}

  @Get('info')
  @Public()
  @ApiOperation({ summary: 'Get support direct contact metadata and service hours' })
  @ApiOkResponse({
    description: 'Support contact metadata returned successfully',
    type: SupportInfoDto,
  })
  getInfo(): SupportInfoDto {
    return this.supportService.getInfo();
  }

  @Get('faqs')
  @Public()
  @ApiOperation({ summary: 'Get list of frequently asked questions grouped by category' })
  @ApiOkResponse({
    description: 'Frequently asked questions categories returned successfully',
    type: [FaqCategoryDto],
  })
  getFaqs(): FaqCategoryDto[] {
    return this.supportService.getFaqs();
  }

  @Get('articles')
  @Public()
  @ApiOperation({ summary: 'Get list of support knowledge base articles' })
  @ApiOkResponse({
    description: 'Support articles returned successfully',
    type: [SupportArticleDto],
  })
  getArticles(): SupportArticleDto[] {
    return this.supportService.getArticles();
  }

  @Post('contact')
  @Public()
  @ApiOperation({ summary: 'Submit a support contact form inquiry' })
  @ApiOkResponse({
    description: 'Support ticket successfully submitted',
    type: ContactFormResponseDto,
  })
  submitContact(@Body() dto: ContactFormDto): ContactFormResponseDto {
    return this.supportService.submitContact(dto);
  }
}
