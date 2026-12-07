import { Inject, Injectable, Optional } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { paymentConfig } from '@/core/config';

import { decodeBase64JsonCursor, encodeBase64JsonCursor } from '@/common/utils/cursor.util';

import {
  PaymentCheckoutInProgressError,
  PaymentInvalidIdempotencyKeyError,
  PaymentOrderNotCancellableError,
  PaymentOrderNotFoundError,
  PaymentProductInactiveError,
  PaymentProductNotFoundError,
  PaymentsDisabledError,
} from '../domain/errors/payment-domain.errors';
import { PAYMENT_GATEWAY_PORT } from '../domain/ports/payment-gateway.port';
import { PAYMENT_REPOSITORY_PORT } from '../domain/ports/payment-repository.port';
import { PaymentMetricsService } from '../domain/services/payment-metrics.service';
import { assertAttemptTransition } from '../domain/state-machine/attempt-state-machine';
import { assertOrderTransition } from '../domain/state-machine/order-state-machine';
import { PaymentFulfillmentRegistry } from '../infrastructure/fulfillment/payment-fulfillment.registry';
import { PAYMENT_CONSTANTS } from '../payment.constants';

import type { PaymentConfig } from '@/core/config';
import type { PaymentGatewayPort } from '../domain/ports/payment-gateway.port';
import type { PaymentRepositoryPort } from '../domain/ports/payment-repository.port';
import type {
  PaymentAttemptRow,
  PaymentOrderRow,
  PaymentOrderStatus,
} from '../domain/types/payment.types';

export type OrderWithAttempt = {
  order: PaymentOrderRow;
  attempt: PaymentAttemptRow | null;
};

export type CreateCheckoutOrderResult = OrderWithAttempt & {
  isReplay: boolean;
};

export type PaginatedOrdersResult = {
  items: PaymentOrderRow[];
  hasNextPage: boolean;
  nextCursor: string | null;
  limit: number;
};

@Injectable()
export class PaymentCheckoutService {
  constructor(
    @Inject(PAYMENT_REPOSITORY_PORT)
    private readonly repository: PaymentRepositoryPort,
    @Inject(PAYMENT_GATEWAY_PORT)
    private readonly gateway: PaymentGatewayPort,
    private readonly fulfillmentRegistry: PaymentFulfillmentRegistry,
    @Inject(paymentConfig.KEY)
    private readonly config: PaymentConfig,
    @InjectPinoLogger(PaymentCheckoutService.name)
    private readonly logger: PinoLogger,
    @Optional()
    private readonly metrics?: PaymentMetricsService,
  ) {}

  async createOrder(params: {
    userId: string;
    productSku: string;
    idempotencyKey: string;
  }): Promise<CreateCheckoutOrderResult> {
    if (!this.config.enabled) {
      throw new PaymentsDisabledError();
    }

    const idempotencyKey = params.idempotencyKey.trim();
    if (
      idempotencyKey.length === 0 ||
      idempotencyKey.length > PAYMENT_CONSTANTS.IDEMPOTENCY_KEY_MAX_LENGTH
    ) {
      throw new PaymentInvalidIdempotencyKeyError();
    }

    const product = await this.repository.findProductBySku(params.productSku.trim());
    if (!product) {
      throw new PaymentProductNotFoundError(params.productSku);
    }
    if (!product.isActive) {
      throw new PaymentProductInactiveError(product.sku);
    }

    const fulfillmentHandler = this.fulfillmentRegistry.getHandler(product.productType);
    await fulfillmentHandler.validatePreCheckout(params.userId, product);

    const nowMs = Date.now();
    const expiresAtUnixSeconds = Math.floor(nowMs / 1000) + this.config.checkoutTtlSeconds;
    const expiresAtIso = new Date(expiresAtUnixSeconds * 1000).toISOString();

    // Phase 1 (Tx 1 ~5ms): Reserve idempotency key, enforce pending cap, allocate
    // PayOS orderCode sequence, insert pending order + initiated attempt.
    const reserved = await this.repository.reserveCheckoutOrder({
      userId: params.userId,
      productId: product.productId,
      orderType: product.productType,
      currency: product.currency,
      amountMinor: product.amountMinor,
      productSnapshot: {
        productId: product.productId,
        sku: product.sku,
        productType: product.productType,
        name: product.name,
        description: product.description,
        currency: product.currency,
        amountMinor: product.amountMinor,
        grantConfig: product.grantConfig,
      },
      idempotencyKey,
      provider: this.gateway.provider,
      checkoutMode: 'qr_inline',
      expiresAt: expiresAtIso,
      maxPendingPerUser: this.config.maxPendingPerUser,
    });

    if (reserved.kind === 'idempotent_hit') {
      if (reserved.attempt?.status === 'initiated') {
        throw new PaymentCheckoutInProgressError(idempotencyKey);
      }
      return {
        isReplay: true,
        order: reserved.order,
        attempt: reserved.attempt,
      };
    }

    const { order, attempt } = reserved;
    const providerOrderCode = attempt.providerOrderCode!;
    const baseReturnUrl = this.config.returnBaseUrl.replace(/\/+$/, '');
    const orderReturnUrl = `${baseReturnUrl}/${order.orderId}`;

    // Phase 2 (External HTTP — NO DB transaction held): Create PayOS payment link.
    try {
      const instruction = await this.gateway.createCheckout({
        orderId: order.orderId,
        attemptId: attempt.attemptId,
        providerOrderCode,
        amountMinor: order.amountMinor,
        currency: order.currency,
        description: `${PAYMENT_CONSTANTS.PAYOS_TRANSFER_MEMO_PREFIX} ${providerOrderCode}`,
        returnUrl: orderReturnUrl,
        cancelUrl: `${orderReturnUrl}?cancelled=1`,
        expiresAtUnixSeconds,
        items: [
          {
            name: product.name,
            quantity: 1,
            price: product.amountMinor,
          },
        ],
      });

      // Phase 3 (Tx 2 ~5ms): Persist QR/URL and flip attempt initiated → pending.
      const pendingAttempt = await this.repository.finalizeAttemptCheckout({
        attemptId: attempt.attemptId,
        expectedVersion: attempt.version,
        instruction,
      });

      this.metrics?.recordOrderCreated(pendingAttempt.provider, order.orderType);

      this.logger.info({
        event: 'payment_order_created',
        orderId: order.orderId,
        attemptId: pendingAttempt.attemptId,
        provider: pendingAttempt.provider,
        providerOrderCode,
        amountMinor: order.amountMinor,
        currency: order.currency,
        userId: params.userId,
      });

      return {
        isReplay: false,
        order,
        attempt: pendingAttempt,
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      await this.repository
        .markInitiatedAttemptFailed({
          orderId: order.orderId,
          orderVersion: order.version,
          attemptId: attempt.attemptId,
          attemptVersion: attempt.version,
          failureReason: `gateway_create_failed:${reason.slice(0, 200)}`,
        })
        .catch((cleanupErr) => {
          this.logger.error({
            event: 'payment_initiated_cleanup_failed',
            orderId: order.orderId,
            attemptId: attempt.attemptId,
            error: cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
          });
        });

      throw error;
    }
  }

  async getUserOrder(userId: string, orderId: string): Promise<OrderWithAttempt> {
    const order = await this.repository.findOrderByIdForUser(orderId, userId);
    if (!order) {
      throw new PaymentOrderNotFoundError(orderId);
    }
    const attempt = await this.repository.findLatestAttemptForOrder(order.orderId);
    return { order, attempt };
  }

  async listUserOrders(params: {
    userId: string;
    status?: PaymentOrderStatus;
    cursor?: string;
    limit?: number;
  }): Promise<PaginatedOrdersResult> {
    const limit = Math.min(Math.max(params.limit ?? 20, 1), 50);
    const decoded = params.cursor ? decodeOrderCursor(params.cursor) : null;

    const rows = await this.repository.listOrdersForUser({
      userId: params.userId,
      status: params.status,
      cursorCreatedAt: decoded?.createdAt ?? null,
      cursorOrderId: decoded?.orderId ?? null,
      limit: limit + 1,
    });

    const hasNextPage = rows.length > limit;
    const items = hasNextPage ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];
    const nextCursor = hasNextPage && last ? encodeOrderCursor(last.createdAt, last.orderId) : null;

    return { items, hasNextPage, nextCursor, limit };
  }

  async listAdminOrders(params: {
    status?: PaymentOrderStatus;
    userId?: string;
    providerOrderCode?: number;
    cursor?: string;
    limit?: number;
  }): Promise<PaginatedOrdersResult> {
    const limit = Math.min(Math.max(params.limit ?? 20, 1), 50);
    const decoded = params.cursor ? decodeOrderCursor(params.cursor) : null;

    const rows = await this.repository.listOrdersForAdmin({
      status: params.status,
      userId: params.userId,
      providerOrderCode: params.providerOrderCode,
      cursorCreatedAt: decoded?.createdAt ?? null,
      cursorOrderId: decoded?.orderId ?? null,
      limit: limit + 1,
    });

    const hasNextPage = rows.length > limit;
    const items = hasNextPage ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];
    const nextCursor = hasNextPage && last ? encodeOrderCursor(last.createdAt, last.orderId) : null;

    return { items, hasNextPage, nextCursor, limit };
  }

  async cancelUserOrder(
    userId: string,
    orderId: string,
    reason?: string,
  ): Promise<PaymentOrderRow> {
    const existing = await this.repository.findOrderByIdForUser(orderId, userId);
    if (!existing) {
      throw new PaymentOrderNotFoundError(orderId);
    }
    if (existing.status !== 'pending') {
      throw new PaymentOrderNotCancellableError(orderId, existing.status);
    }

    const latestAttempt = await this.repository.findLatestAttemptForOrder(orderId);

    // Best-effort gateway cancellation BEFORE opening DB lock so we never hold
    // a PostgreSQL transaction open across an external PayOS HTTP call.
    if (latestAttempt?.providerOrderCode && latestAttempt.status === 'pending') {
      await this.gateway
        .cancelCheckout({
          providerOrderCode: latestAttempt.providerOrderCode,
          providerPaymentId: latestAttempt.providerPaymentId,
          reason: reason ?? 'Cancelled by user',
        })
        .catch((err) => {
          this.logger.warn({
            event: 'payment_gateway_cancel_best_effort_failed',
            orderId,
            attemptId: latestAttempt.attemptId,
            error: err instanceof Error ? err.message : String(err),
          });
        });
    }

    const nowIso = new Date().toISOString();
    return this.repository.runInTransaction(async (tx) => {
      if (latestAttempt) {
        const locked = await this.repository.lockOrderAndAttemptInTx(
          tx,
          orderId,
          latestAttempt.attemptId,
        );
        if (!locked) {
          throw new PaymentOrderNotFoundError(orderId);
        }
        if (locked.order.status !== 'pending') {
          throw new PaymentOrderNotCancellableError(orderId, locked.order.status);
        }

        assertOrderTransition(locked.order.status, 'cancelled');
        if (locked.attempt.status === 'pending') {
          assertAttemptTransition(locked.attempt.status, 'cancelled');
          await this.repository.updateAttemptStatusInTx(tx, {
            attemptId: locked.attempt.attemptId,
            expectedStatus: locked.attempt.status,
            expectedVersion: locked.attempt.version,
            nextStatus: 'cancelled',
            completedAt: nowIso,
          });
        }

        const updatedOrder = await this.repository.updateOrderStatusInTx(tx, {
          orderId: locked.order.orderId,
          expectedStatus: locked.order.status,
          expectedVersion: locked.order.version,
          nextStatus: 'cancelled',
          cancelledAt: nowIso,
          failureReason: reason ?? 'user_cancelled',
        });

        if (!updatedOrder) {
          throw new PaymentOrderNotCancellableError(orderId, locked.order.status);
        }

        return updatedOrder;
      }

      const lockedOrder = await this.repository.lockOrderInTx(tx, orderId);
      if (!lockedOrder || lockedOrder.status !== 'pending') {
        throw new PaymentOrderNotCancellableError(orderId, lockedOrder?.status ?? 'missing');
      }
      assertOrderTransition(lockedOrder.status, 'cancelled');
      const updated = await this.repository.updateOrderStatusInTx(tx, {
        orderId: lockedOrder.orderId,
        expectedStatus: lockedOrder.status,
        expectedVersion: lockedOrder.version,
        nextStatus: 'cancelled',
        cancelledAt: nowIso,
        failureReason: reason ?? 'user_cancelled',
      });
      if (!updated) {
        throw new PaymentOrderNotCancellableError(orderId, lockedOrder.status);
      }
      return updated;
    });
  }
}

export function encodeOrderCursor(createdAt: string, orderId: string): string {
  return encodeBase64JsonCursor({ createdAt, orderId });
}

export function decodeOrderCursor(cursor: string): { createdAt: string; orderId: string } | null {
  try {
    const parsed = decodeBase64JsonCursor<{ createdAt: string; orderId: string }>(cursor);
    if (typeof parsed.createdAt === 'string' && typeof parsed.orderId === 'string') {
      return { createdAt: parsed.createdAt, orderId: parsed.orderId };
    }
    return null;
  } catch {
    return null;
  }
}
