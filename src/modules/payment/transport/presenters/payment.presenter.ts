import { Injectable } from '@nestjs/common';
import { ApiResponse, type ApiResponseEnvelope } from '@/common/responses/api-response';
import type {
  PaymentAttemptRow,
  PaymentOrderRow,
  PaymentProductRow,
  PaymentRefundRow,
} from '../../domain/types/payment.types';
import type { PaginatedOrdersResult } from '../../application/payment-checkout.service';
import type {
  PaymentAttemptCheckoutResponseDto,
  PaymentOrderDetailResponseDto,
  PaymentOrderSummaryResponseDto,
  PaymentProductResponseDto,
} from '../../dto/response/payment-response.dto';

@Injectable()
export class PaymentPresenter {
  products(rows: PaymentProductRow[]): ApiResponseEnvelope<PaymentProductResponseDto[]> {
    return ApiResponse.ok(
      rows.map((row) => ({
        productId: row.productId,
        sku: row.sku,
        productType: row.productType,
        name: row.name,
        description: row.description,
        currency: row.currency,
        amountMinor: row.amountMinor,
        grantConfig: row.grantConfig,
        isActive: row.isActive,
        sortOrder: row.sortOrder,
      })),
    );
  }

  product(row: PaymentProductRow): ApiResponseEnvelope<PaymentProductResponseDto> {
    return ApiResponse.ok({
      productId: row.productId,
      sku: row.sku,
      productType: row.productType,
      name: row.name,
      description: row.description,
      currency: row.currency,
      amountMinor: row.amountMinor,
      grantConfig: row.grantConfig,
      isActive: row.isActive,
      sortOrder: row.sortOrder,
    });
  }

  refund(row: PaymentRefundRow, created = false): ApiResponseEnvelope<PaymentRefundRow> {
    return created ? ApiResponse.created(row) : ApiResponse.ok(row);
  }

  orderSummary(row: PaymentOrderRow): ApiResponseEnvelope<PaymentOrderSummaryResponseDto> {
    return ApiResponse.ok(this.toOrderSummaryDto(row));
  }

  orderDetail(
    order: PaymentOrderRow,
    attempt: PaymentAttemptRow | null,
    created = false,
  ): ApiResponseEnvelope<PaymentOrderDetailResponseDto> {
    const dto: PaymentOrderDetailResponseDto = {
      ...this.toOrderSummaryDto(order),
      checkout: attempt ? this.toAttemptDto(attempt) : null,
    };
    return created ? ApiResponse.created(dto) : ApiResponse.ok(dto);
  }

  orderPage(page: PaginatedOrdersResult): ApiResponseEnvelope<PaymentOrderSummaryResponseDto[]> {
    return ApiResponse.page(
      page.items.map((row) => this.toOrderSummaryDto(row)),
      {
        kind: 'cursor',
        limit: page.limit,
        hasNextPage: page.hasNextPage,
        nextCursor: page.nextCursor,
      },
    );
  }

  private toOrderSummaryDto(row: PaymentOrderRow): PaymentOrderSummaryResponseDto {
    return {
      orderId: row.orderId,
      userId: row.userId,
      productId: row.productId,
      productSku: row.productSnapshot.sku,
      productName: row.productSnapshot.name,
      orderType: row.orderType,
      status: row.status,
      currency: row.currency,
      amountMinor: row.amountMinor,
      refundedAmountMinor: row.refundedAmountMinor,
      grantConfig: row.productSnapshot.grantConfig,
      fulfillmentRef: row.fulfillmentRef,
      failureReason: row.failureReason,
      paidAt: row.paidAt,
      fulfilledAt: row.fulfilledAt,
      cancelledAt: row.cancelledAt,
      expiredAt: row.expiredAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private toAttemptDto(attempt: PaymentAttemptRow): PaymentAttemptCheckoutResponseDto {
    return {
      attemptId: attempt.attemptId,
      provider: attempt.provider,
      providerOrderCode: attempt.providerOrderCode,
      checkoutMode: attempt.checkoutMode,
      checkoutUrl: attempt.checkoutUrl,
      qrPayment: attempt.qrPayload,
      status: attempt.status,
      expiresAt: attempt.expiresAt,
    };
  }
}
