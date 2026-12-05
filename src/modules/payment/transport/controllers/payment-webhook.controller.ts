import { Controller, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '@/common/decorators/public.decorator';
import { SkipResponseEnvelope } from '@/common/decorators/skip-response-envelope.decorator';
import { PaymentSettlementService } from '../../application/payment-settlement.service';

const WEBHOOK_THROTTLE = { default: { limit: 600, ttl: 60_000 } } as const;

/**
 * Provider-to-backend webhook ingestion endpoint.
 *
 * - `@Public()`: authenticated via cryptographic provider signature, never JWT.
 * - `@SkipResponseEnvelope()`: returns provider-expected `{ success: true }`.
 * - Reads `req.body` & `req.rawBody` directly from `@Req()` so NestJS's global
 *   `ValidationPipe({ forbidNonWhitelisted: true })` never rejects additive
 *   provider fields.
 */
@ApiExcludeController()
@Controller('payments/webhooks')
export class PaymentWebhookController {
  constructor(private readonly settlementService: PaymentSettlementService) {}

  @Post(':provider')
  @Public()
  @SkipResponseEnvelope()
  @Throttle(WEBHOOK_THROTTLE)
  @HttpCode(HttpStatus.OK)
  async receiveWebhook(
    @Param('provider') provider: string,
    @Req() req: Request & { rawBody?: Buffer },
  ): Promise<{ success: boolean; outcome: string }> {
    const rawPayload: unknown = req.body;
    const body =
      rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
        ? (rawPayload as Record<string, unknown>)
        : {};

    const result = await this.settlementService.handleWebhook(provider, {
      headers: req.headers,
      body,
      rawBody: req.rawBody,
    });

    return { success: true, outcome: result.outcome };
  }
}
