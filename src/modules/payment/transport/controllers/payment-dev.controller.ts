import { Body, Controller, HttpCode, HttpStatus, Inject, Post } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { paymentConfig, type PaymentConfig } from '@/core/config';
import { ApiResponse } from '@/common/responses/api-response';
import { PAYMENT_CONSTANTS } from '../../payment.constants';
import { PaymentOrderNotFoundError } from '../../domain/errors/payment-domain.errors';
import {
  PAYMENT_GATEWAY_PORT,
  type PaymentGatewayPort,
} from '../../domain/ports/payment-gateway.port';
import {
  PAYMENT_REPOSITORY_PORT,
  type PaymentRepositoryPort,
} from '../../domain/ports/payment-repository.port';
import { PaymentSettlementService } from '../../application/payment-settlement.service';
import { SimulatePaymentWebhookDto } from '../../dto/request/payment-request.dto';
import { FakePaymentGatewayAdapter } from '../../infrastructure/gateways/fake-payment-gateway.adapter';
import { signPayosData } from '../../infrastructure/gateways/payos-signature.util';

/**
 * Development & test-only webhook simulator controller.
 * Never mounted in `PaymentModule` when `NODE_ENV === 'production'`.
 *
 * Signs payloads with the configured `PAYOS_CHECKSUM_KEY` and routes them
 * through the exact production `PaymentSettlementService.handleWebhook()` path.
 */
@ApiExcludeController()
@Controller('payments/dev')
export class PaymentDevController {
  constructor(
    @Inject(PAYMENT_REPOSITORY_PORT)
    private readonly repository: PaymentRepositoryPort,
    @Inject(PAYMENT_GATEWAY_PORT)
    private readonly gateway: PaymentGatewayPort,
    private readonly settlementService: PaymentSettlementService,
    @Inject(paymentConfig.KEY)
    private readonly config: PaymentConfig,
  ) {}

  @Post('simulate-webhook')
  @HttpCode(HttpStatus.OK)
  async simulateWebhook(@Body() body: SimulatePaymentWebhookDto) {
    const scenario = body.scenario ?? 'paid';

    if (scenario === 'probe') {
      const probeData = {
        orderCode: PAYMENT_CONSTANTS.PAYOS_WEBHOOK_PROBE_ORDER_CODE,
        amount: 3000,
        description: 'VQRIO123',
        reference: `DEV_PROBE_${Date.now()}`,
        currency: 'VND',
      };
      const result = await this.settlementService.handleWebhook(this.gateway.provider, {
        headers: {},
        body: {
          code: '00',
          desc: 'success',
          success: true,
          data: probeData,
          signature: signPayosData(probeData, this.config.payos.checksumKey),
        },
      });
      return ApiResponse.ok(result);
    }

    const order = await this.repository.findOrderById(body.orderId);
    if (!order) {
      throw new PaymentOrderNotFoundError(body.orderId);
    }
    const attempt = await this.repository.findLatestAttemptForOrder(order.orderId);
    if (!attempt || attempt.providerOrderCode === null) {
      throw new PaymentOrderNotFoundError(body.orderId);
    }

    const paidAmount =
      scenario === 'amount_mismatch'
        ? Math.max(1, attempt.amountMinor - 1000)
        : attempt.amountMinor;

    if (this.gateway instanceof FakePaymentGatewayAdapter) {
      this.gateway.setSimulatedStatus(attempt.providerOrderCode, 'PAID', paidAmount);
    }

    const data = {
      orderCode: attempt.providerOrderCode,
      amount: paidAmount,
      description: `${PAYMENT_CONSTANTS.PAYOS_TRANSFER_MEMO_PREFIX} ${attempt.providerOrderCode}`,
      reference: `DEV_REF_${attempt.providerOrderCode}_${Date.now()}`,
      transactionDateTime: new Date().toISOString(),
      currency: attempt.currency,
      paymentLinkId: attempt.providerPaymentId ?? `fake_link_${attempt.providerOrderCode}`,
      code: '00',
      desc: 'success',
    };

    const result = await this.settlementService.handleWebhook(attempt.provider, {
      headers: {},
      body: {
        code: '00',
        desc: 'success',
        success: true,
        data,
        signature: signPayosData(data, this.config.payos.checksumKey),
      },
    });

    return ApiResponse.ok(result);
  }
}
