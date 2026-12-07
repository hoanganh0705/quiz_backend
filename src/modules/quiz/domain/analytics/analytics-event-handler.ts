import { Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { QuizAnalyticsService } from './quiz-analytics.service';

@Injectable()
export class AnalyticsEventHandler {
  constructor(
    private readonly quizAnalyticsService: QuizAnalyticsService,
    @InjectPinoLogger(AnalyticsEventHandler.name)
    private readonly logger: PinoLogger,
  ) {}

  async onReviewSubmitted(quizId: string): Promise<void> {
    try {
      await this.quizAnalyticsService.refreshReviewMetrics(quizId);
      this.logger.debug({
        event: 'analytics_review_submitted',
        quizId,
      });
    } catch (error) {
      this.logger.error({
        event: 'analytics_review_submitted_failed',
        quizId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async onReviewDeleted(quizId: string): Promise<void> {
    try {
      await this.quizAnalyticsService.refreshReviewMetrics(quizId);
      this.logger.debug({
        event: 'analytics_review_deleted',
        quizId,
      });
    } catch (error) {
      this.logger.error({
        event: 'analytics_review_deleted_failed',
        quizId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
