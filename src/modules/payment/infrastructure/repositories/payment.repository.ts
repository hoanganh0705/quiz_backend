import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import type { DrizzleDB } from '@/core/database/database.module';
import {
  outboxEvents,
  paymentAttempts,
  paymentOrders,
  paymentProducts,
  paymentRefunds,
  paymentWebhookEvents,
} from '@/core/database/schema';
import { PAYMENT_CONSTANTS } from '../../payment.constants';
import {
  PaymentConcurrentModificationError,
  PaymentTooManyPendingOrdersError,
} from '../../domain/errors/payment-domain.errors';
import type {
  CreateRefundRowParams,
  EnqueuePaymentOutboxParams,
  InsertWebhookEventParams,
  PaymentRepositoryPort,
  PaymentTx,
  ReserveCheckoutOrderParams,
  ReserveCheckoutOrderResult,
} from '../../domain/ports/payment-repository.port';
import type {
  CheckoutInstruction,
  PaymentAttemptRow,
  PaymentAttemptStatus,
  PaymentOrderRow,
  PaymentOrderStatus,
  PaymentProductRow,
  PaymentProductType,
  PaymentProvider,
  PaymentRefundRow,
  PaymentRefundStatus,
  PaymentWebhookEventRow,
  PaymentWebhookStatus,
} from '../../domain/types/payment.types';
import {
  mapAttemptRow,
  mapOrderRow,
  mapProductRow,
  mapRefundRow,
  mapWebhookEventRow,
} from './payment-row.mappers';

const SAVEPOINT_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/;

type RawRowsResult<T> = {
  rows: T[];
};

@Injectable()
export class PaymentRepository implements PaymentRepositoryPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async runInTransaction<T>(fn: (tx: PaymentTx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => fn(tx as unknown as PaymentTx));
  }

  async runInSavepoint<T>(tx: PaymentTx, name: string, fn: () => Promise<T>): Promise<T> {
    if (!SAVEPOINT_NAME_PATTERN.test(name)) {
      throw new Error(`Invalid PostgreSQL savepoint identifier: ${name}`);
    }

    await tx.execute(sql.raw(`SAVEPOINT ${name}`));
    try {
      const result = await fn();
      await tx.execute(sql.raw(`RELEASE SAVEPOINT ${name}`));
      return result;
    } catch (error) {
      await tx.execute(sql.raw(`ROLLBACK TO SAVEPOINT ${name}`));
      await tx.execute(sql.raw(`RELEASE SAVEPOINT ${name}`));
      throw error;
    }
  }

  // ===========================================================================
  // Products
  // ===========================================================================

  async listActiveProducts(filters?: {
    currency?: string;
    productType?: PaymentProductType;
  }): Promise<PaymentProductRow[]> {
    const conditions: SQL[] = [eq(paymentProducts.isActive, true)];
    if (filters?.currency) {
      conditions.push(eq(paymentProducts.currency, filters.currency.toUpperCase()));
    }
    if (filters?.productType) {
      conditions.push(eq(paymentProducts.productType, filters.productType));
    }

    const rows = await this.db
      .select()
      .from(paymentProducts)
      .where(and(...conditions))
      .orderBy(asc(paymentProducts.sortOrder), asc(paymentProducts.amountMinor));

    return rows.map((row) => mapProductRow(row));
  }

  async findProductBySku(sku: string): Promise<PaymentProductRow | null> {
    const [row] = await this.db
      .select()
      .from(paymentProducts)
      .where(eq(paymentProducts.sku, sku))
      .limit(1);
    return row ? mapProductRow(row) : null;
  }

  async findProductById(productId: string): Promise<PaymentProductRow | null> {
    const [row] = await this.db
      .select()
      .from(paymentProducts)
      .where(eq(paymentProducts.productId, productId))
      .limit(1);
    return row ? mapProductRow(row) : null;
  }

  async upsertProduct(params: {
    sku: string;
    productType: PaymentProductType;
    name: string;
    description?: string | null;
    currency: string;
    amountMinor: number;
    grantConfig: Record<string, unknown>;
    isActive: boolean;
    sortOrder: number;
  }): Promise<PaymentProductRow> {
    const nowIso = new Date().toISOString();
    const [row] = await this.db
      .insert(paymentProducts)
      .values({
        sku: params.sku,
        productType: params.productType,
        name: params.name,
        description: params.description ?? null,
        currency: params.currency.toUpperCase(),
        amountMinor: params.amountMinor,
        grantConfig: params.grantConfig,
        isActive: params.isActive,
        sortOrder: params.sortOrder,
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: paymentProducts.sku,
        set: {
          name: params.name,
          description: params.description ?? null,
          amountMinor: params.amountMinor,
          grantConfig: params.grantConfig,
          isActive: params.isActive,
          sortOrder: params.sortOrder,
          updatedAt: nowIso,
        },
      })
      .returning();

    return mapProductRow(row);
  }

  async updateProductById(
    productId: string,
    patch: Partial<{
      name: string;
      description: string | null;
      amountMinor: number;
      grantConfig: Record<string, unknown>;
      isActive: boolean;
      sortOrder: number;
    }>,
  ): Promise<PaymentProductRow | null> {
    const [row] = await this.db
      .update(paymentProducts)
      .set({
        ...patch,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(paymentProducts.productId, productId))
      .returning();

    return row ? mapProductRow(row) : null;
  }

  // ===========================================================================
  // Two-Phase Checkout Reservation
  // ===========================================================================

  async reserveCheckoutOrder(
    params: ReserveCheckoutOrderParams,
  ): Promise<ReserveCheckoutOrderResult> {
    return this.runInTransaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`payment:checkout:${params.userId}`}))`,
      );

      const [existingOrder] = await tx
        .select()
        .from(paymentOrders)
        .where(
          and(
            eq(paymentOrders.userId, params.userId),
            eq(paymentOrders.idempotencyKey, params.idempotencyKey),
          ),
        )
        .limit(1);

      if (existingOrder) {
        const [latestAttempt] = await tx
          .select()
          .from(paymentAttempts)
          .where(eq(paymentAttempts.orderId, existingOrder.orderId))
          .orderBy(desc(paymentAttempts.createdAt))
          .limit(1);

        return {
          kind: 'idempotent_hit',
          order: mapOrderRow(existingOrder),
          attempt: latestAttempt ? mapAttemptRow(latestAttempt) : null,
        };
      }

      const pendingCountResult = (await tx.execute(sql<{ count: string | number }>`
        SELECT COUNT(*)::int AS count
        FROM payment_orders
        WHERE user_id = ${params.userId}::uuid
          AND status = 'pending'
      `)) as RawRowsResult<{ count: string | number }>;

      const pendingCount = Number(pendingCountResult.rows[0]?.count ?? 0);
      if (pendingCount >= params.maxPendingPerUser) {
        throw new PaymentTooManyPendingOrdersError(params.maxPendingPerUser);
      }

      const seqResult = (await tx.execute(sql<{ code: string | number }>`
        SELECT nextval('payment_provider_order_code_seq') AS code
      `)) as RawRowsResult<{ code: string | number }>;
      const providerOrderCode = Number(seqResult.rows[0]?.code);

      const [orderRow] = await tx
        .insert(paymentOrders)
        .values({
          userId: params.userId,
          productId: params.productId,
          orderType: params.orderType,
          status: 'pending',
          currency: params.currency.toUpperCase(),
          amountMinor: params.amountMinor,
          productSnapshot: params.productSnapshot,
          idempotencyKey: params.idempotencyKey,
        })
        .returning();

      const [attemptRow] = await tx
        .insert(paymentAttempts)
        .values({
          orderId: orderRow.orderId,
          provider: params.provider,
          providerOrderCode,
          checkoutMode: params.checkoutMode,
          status: 'initiated',
          currency: params.currency.toUpperCase(),
          amountMinor: params.amountMinor,
          expiresAt: params.expiresAt,
        })
        .returning();

      return {
        kind: 'created',
        order: mapOrderRow(orderRow),
        attempt: mapAttemptRow(attemptRow),
      };
    });
  }

  async finalizeAttemptCheckout(params: {
    attemptId: string;
    expectedVersion: number;
    instruction: CheckoutInstruction;
  }): Promise<PaymentAttemptRow> {
    const nowIso = new Date().toISOString();
    const [row] = await this.db
      .update(paymentAttempts)
      .set({
        status: 'pending',
        providerPaymentId: params.instruction.providerPaymentId,
        checkoutMode: params.instruction.checkoutMode,
        checkoutUrl: params.instruction.checkoutUrl,
        qrPayload: params.instruction.qrPayload,
        expiresAt: params.instruction.expiresAt,
        providerRawResponse: params.instruction.rawResponse,
        version: params.expectedVersion + 1,
        updatedAt: nowIso,
      })
      .where(
        and(
          eq(paymentAttempts.attemptId, params.attemptId),
          eq(paymentAttempts.status, 'initiated'),
          eq(paymentAttempts.version, params.expectedVersion),
        ),
      )
      .returning();

    if (!row) {
      throw new PaymentConcurrentModificationError('attempt', params.attemptId);
    }

    return mapAttemptRow(row);
  }

  async markInitiatedAttemptFailed(params: {
    orderId: string;
    orderVersion: number;
    attemptId: string;
    attemptVersion: number;
    failureReason: string;
  }): Promise<void> {
    const nowIso = new Date().toISOString();
    await this.runInTransaction(async (tx) => {
      await tx
        .update(paymentAttempts)
        .set({
          status: 'failed',
          version: params.attemptVersion + 1,
          completedAt: nowIso,
          updatedAt: nowIso,
        })
        .where(
          and(
            eq(paymentAttempts.attemptId, params.attemptId),
            eq(paymentAttempts.status, 'initiated'),
            eq(paymentAttempts.version, params.attemptVersion),
          ),
        );

      await tx
        .update(paymentOrders)
        .set({
          status: 'failed',
          failureReason: params.failureReason,
          version: params.orderVersion + 1,
          updatedAt: nowIso,
        })
        .where(
          and(
            eq(paymentOrders.orderId, params.orderId),
            eq(paymentOrders.status, 'pending'),
            eq(paymentOrders.version, params.orderVersion),
          ),
        );
    });
  }

  // ===========================================================================
  // Order & Attempt Reads / Locks / State Transitions
  // ===========================================================================

  async findOrderById(orderId: string): Promise<PaymentOrderRow | null> {
    const [row] = await this.db
      .select()
      .from(paymentOrders)
      .where(eq(paymentOrders.orderId, orderId))
      .limit(1);
    return row ? mapOrderRow(row) : null;
  }

  async findOrderByIdForUser(orderId: string, userId: string): Promise<PaymentOrderRow | null> {
    const [row] = await this.db
      .select()
      .from(paymentOrders)
      .where(and(eq(paymentOrders.orderId, orderId), eq(paymentOrders.userId, userId)))
      .limit(1);
    return row ? mapOrderRow(row) : null;
  }

  async findLatestAttemptForOrder(orderId: string): Promise<PaymentAttemptRow | null> {
    const [row] = await this.db
      .select()
      .from(paymentAttempts)
      .where(eq(paymentAttempts.orderId, orderId))
      .orderBy(desc(paymentAttempts.createdAt))
      .limit(1);
    return row ? mapAttemptRow(row) : null;
  }

  async findAttemptByProviderOrderCode(
    provider: PaymentProvider,
    providerOrderCode: number,
  ): Promise<PaymentAttemptRow | null> {
    const [row] = await this.db
      .select()
      .from(paymentAttempts)
      .where(
        and(
          eq(paymentAttempts.provider, provider),
          eq(paymentAttempts.providerOrderCode, providerOrderCode),
        ),
      )
      .limit(1);
    return row ? mapAttemptRow(row) : null;
  }

  async listOrdersForUser(params: {
    userId: string;
    status?: PaymentOrderStatus;
    cursorCreatedAt: string | null;
    cursorOrderId: string | null;
    limit: number;
  }): Promise<PaymentOrderRow[]> {
    const conditions: SQL[] = [eq(paymentOrders.userId, params.userId)];
    if (params.status) {
      conditions.push(eq(paymentOrders.status, params.status));
    }
    if (params.cursorCreatedAt !== null && params.cursorOrderId !== null) {
      conditions.push(
        sql`(${paymentOrders.createdAt}, ${paymentOrders.orderId}) < (${params.cursorCreatedAt}::timestamptz, ${params.cursorOrderId}::uuid)`,
      );
    }

    const rows = await this.db
      .select()
      .from(paymentOrders)
      .where(and(...conditions))
      .orderBy(desc(paymentOrders.createdAt), desc(paymentOrders.orderId))
      .limit(params.limit);

    return rows.map((row) => mapOrderRow(row));
  }

  async listOrdersForAdmin(params: {
    status?: PaymentOrderStatus;
    userId?: string;
    providerOrderCode?: number;
    cursorCreatedAt: string | null;
    cursorOrderId: string | null;
    limit: number;
  }): Promise<PaymentOrderRow[]> {
    const conditions: SQL[] = [];
    if (params.status) {
      conditions.push(eq(paymentOrders.status, params.status));
    }
    if (params.userId) {
      conditions.push(eq(paymentOrders.userId, params.userId));
    }
    if (params.providerOrderCode !== undefined) {
      conditions.push(
        sql`EXISTS (
          SELECT 1 FROM payment_attempts pa
          WHERE pa.order_id = ${paymentOrders.orderId}
            AND pa.provider_order_code = ${params.providerOrderCode}
        )`,
      );
    }
    if (params.cursorCreatedAt !== null && params.cursorOrderId !== null) {
      conditions.push(
        sql`(${paymentOrders.createdAt}, ${paymentOrders.orderId}) < (${params.cursorCreatedAt}::timestamptz, ${params.cursorOrderId}::uuid)`,
      );
    }

    const rows = await this.db
      .select()
      .from(paymentOrders)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(paymentOrders.createdAt), desc(paymentOrders.orderId))
      .limit(params.limit);

    return rows.map((row) => mapOrderRow(row));
  }

  async lockOrderAndAttemptInTx(
    tx: PaymentTx,
    orderId: string,
    attemptId: string,
  ): Promise<{ order: PaymentOrderRow; attempt: PaymentAttemptRow } | null> {
    const [order] = await tx
      .select()
      .from(paymentOrders)
      .where(eq(paymentOrders.orderId, orderId))
      .for('update')
      .limit(1);

    if (!order) return null;

    const [attempt] = await tx
      .select()
      .from(paymentAttempts)
      .where(and(eq(paymentAttempts.attemptId, attemptId), eq(paymentAttempts.orderId, orderId)))
      .for('update')
      .limit(1);

    if (!attempt) return null;

    return {
      order: mapOrderRow(order),
      attempt: mapAttemptRow(attempt),
    };
  }

  async lockOrderInTx(tx: PaymentTx, orderId: string): Promise<PaymentOrderRow | null> {
    const [order] = await tx
      .select()
      .from(paymentOrders)
      .where(eq(paymentOrders.orderId, orderId))
      .for('update')
      .limit(1);
    return order ? mapOrderRow(order) : null;
  }

  async updateAttemptStatusInTx(
    tx: PaymentTx,
    params: {
      attemptId: string;
      expectedStatus: PaymentAttemptStatus;
      expectedVersion: number;
      nextStatus: PaymentAttemptStatus;
      paidAmountMinor?: number | null;
      completedAt?: string | null;
    },
  ): Promise<PaymentAttemptRow | null> {
    const patch: Partial<typeof paymentAttempts.$inferInsert> = {
      status: params.nextStatus,
      version: params.expectedVersion + 1,
      updatedAt: new Date().toISOString(),
    };
    if (params.paidAmountMinor !== undefined) patch.paidAmountMinor = params.paidAmountMinor;
    if (params.completedAt !== undefined) patch.completedAt = params.completedAt;

    const [row] = await tx
      .update(paymentAttempts)
      .set(patch)
      .where(
        and(
          eq(paymentAttempts.attemptId, params.attemptId),
          eq(paymentAttempts.status, params.expectedStatus),
          eq(paymentAttempts.version, params.expectedVersion),
        ),
      )
      .returning();

    return row ? mapAttemptRow(row) : null;
  }

  async updateOrderStatusInTx(
    tx: PaymentTx,
    params: {
      orderId: string;
      expectedStatus: PaymentOrderStatus;
      expectedVersion: number;
      nextStatus: PaymentOrderStatus;
      fulfillmentRef?: string | null;
      failureReason?: string | null;
      refundedAmountMinor?: number;
      paidAt?: string | null;
      fulfilledAt?: string | null;
      cancelledAt?: string | null;
      expiredAt?: string | null;
    },
  ): Promise<PaymentOrderRow | null> {
    const patch: Partial<typeof paymentOrders.$inferInsert> = {
      status: params.nextStatus,
      version: params.expectedVersion + 1,
      updatedAt: new Date().toISOString(),
    };
    if (params.fulfillmentRef !== undefined) patch.fulfillmentRef = params.fulfillmentRef;
    if (params.failureReason !== undefined) patch.failureReason = params.failureReason;
    if (params.refundedAmountMinor !== undefined) {
      patch.refundedAmountMinor = params.refundedAmountMinor;
    }
    if (params.paidAt !== undefined) patch.paidAt = params.paidAt;
    if (params.fulfilledAt !== undefined) patch.fulfilledAt = params.fulfilledAt;
    if (params.cancelledAt !== undefined) patch.cancelledAt = params.cancelledAt;
    if (params.expiredAt !== undefined) patch.expiredAt = params.expiredAt;

    const [row] = await tx
      .update(paymentOrders)
      .set(patch)
      .where(
        and(
          eq(paymentOrders.orderId, params.orderId),
          eq(paymentOrders.status, params.expectedStatus),
          eq(paymentOrders.version, params.expectedVersion),
        ),
      )
      .returning();

    return row ? mapOrderRow(row) : null;
  }

  // ===========================================================================
  // Webhook Events & Outbox
  // ===========================================================================

  async insertWebhookEventIdempotentInTx(
    tx: PaymentTx,
    params: InsertWebhookEventParams,
  ): Promise<{ inserted: boolean; row: PaymentWebhookEventRow | null }> {
    const [row] = await tx
      .insert(paymentWebhookEvents)
      .values({
        provider: params.provider,
        providerEventId: params.providerEventId,
        eventType: params.eventType,
        attemptId: params.attemptId ?? null,
        signatureValid: params.signatureValid,
        processingStatus: params.processingStatus,
        payload: params.payload,
        errorMessage: params.errorMessage ?? null,
        correlationId: params.correlationId ?? null,
        processedAt: params.processedAt ?? null,
      })
      .onConflictDoNothing({
        target: [paymentWebhookEvents.provider, paymentWebhookEvents.providerEventId],
      })
      .returning();

    if (!row) {
      return { inserted: false, row: null };
    }

    return { inserted: true, row: mapWebhookEventRow(row) };
  }

  async recordInvalidWebhookAudit(params: InsertWebhookEventParams): Promise<void> {
    await this.db
      .insert(paymentWebhookEvents)
      .values({
        provider: params.provider,
        providerEventId: params.providerEventId,
        eventType: params.eventType,
        attemptId: params.attemptId ?? null,
        signatureValid: false,
        processingStatus: 'ignored',
        payload: params.payload,
        errorMessage: params.errorMessage ?? 'invalid_signature',
        correlationId: params.correlationId ?? null,
        processedAt: new Date().toISOString(),
      })
      .onConflictDoNothing({
        target: [paymentWebhookEvents.provider, paymentWebhookEvents.providerEventId],
      });
  }

  async updateWebhookEventStatusInTx(
    tx: PaymentTx,
    webhookEventId: string,
    status: PaymentWebhookStatus,
    fields?: { attemptId?: string | null; errorMessage?: string | null; processedAt?: string },
  ): Promise<void> {
    await tx
      .update(paymentWebhookEvents)
      .set({
        processingStatus: status,
        ...(fields?.attemptId !== undefined ? { attemptId: fields.attemptId } : {}),
        ...(fields?.errorMessage !== undefined ? { errorMessage: fields.errorMessage } : {}),
        ...(fields?.processedAt !== undefined ? { processedAt: fields.processedAt } : {}),
      })
      .where(eq(paymentWebhookEvents.webhookEventId, webhookEventId));
  }

  async enqueueOutboxEventInTx(tx: PaymentTx, params: EnqueuePaymentOutboxParams): Promise<void> {
    await tx
      .insert(outboxEvents)
      .values({
        aggregateType: PAYMENT_CONSTANTS.OUTBOX_AGGREGATE_TYPE,
        eventType: params.eventType,
        payload: params.payload,
        idempotencyKey: params.idempotencyKey ?? null,
        correlationId: params.correlationId ?? null,
      })
      .onConflictDoNothing();
  }

  // ===========================================================================
  // Refunds
  // ===========================================================================

  async getRefundAggregatesInTx(
    tx: PaymentTx,
    orderId: string,
  ): Promise<{ committedRefundMinor: number; clawedBackCoins: number }> {
    const result = (await tx.execute(sql<{
      committedRefundMinor: string | number | null;
      clawedBackCoins: string | number | null;
    }>`
      SELECT
        COALESCE(SUM(amount_minor), 0) AS "committedRefundMinor",
        COALESCE(SUM(clawback_coins), 0) AS "clawedBackCoins"
      FROM payment_refunds
      WHERE order_id = ${orderId}::uuid
        AND status IN ('requested', 'processing', 'completed')
    `)) as RawRowsResult<{
      committedRefundMinor: string | number | null;
      clawedBackCoins: string | number | null;
    }>;

    const row = result.rows[0];
    return {
      committedRefundMinor: Number(row?.committedRefundMinor ?? 0),
      clawedBackCoins: Number(row?.clawedBackCoins ?? 0),
    };
  }

  async insertRefundInTx(tx: PaymentTx, params: CreateRefundRowParams): Promise<PaymentRefundRow> {
    const [row] = await tx
      .insert(paymentRefunds)
      .values({
        orderId: params.orderId,
        attemptId: params.attemptId,
        currency: params.currency.toUpperCase(),
        amountMinor: params.amountMinor,
        refundMethod: params.refundMethod,
        status: params.status,
        reason: params.reason,
        externalReference: params.externalReference ?? null,
        coinClawbackTxId: params.coinClawbackTxId ?? null,
        clawbackCoins: params.clawbackCoins,
        unrecoveredCoins: params.unrecoveredCoins,
        initiatedByUserId: params.initiatedByUserId,
        metadata: params.metadata ?? {},
      })
      .returning();

    return mapRefundRow(row);
  }

  async attachRefundClawbackTxInTx(
    tx: PaymentTx,
    refundId: string,
    coinClawbackTxId: string,
  ): Promise<void> {
    await tx
      .update(paymentRefunds)
      .set({
        coinClawbackTxId,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(paymentRefunds.refundId, refundId));
  }

  async findRefundByIdInTx(tx: PaymentTx, refundId: string): Promise<PaymentRefundRow | null> {
    const [row] = await tx
      .select()
      .from(paymentRefunds)
      .where(eq(paymentRefunds.refundId, refundId))
      .for('update')
      .limit(1);
    return row ? mapRefundRow(row) : null;
  }

  async updateRefundInTx(
    tx: PaymentTx,
    params: {
      refundId: string;
      expectedStatus: PaymentRefundStatus;
      nextStatus: PaymentRefundStatus;
      externalReference?: string | null;
      completedByUserId?: string | null;
      completedAt?: string | null;
    },
  ): Promise<PaymentRefundRow | null> {
    const [row] = await tx
      .update(paymentRefunds)
      .set({
        status: params.nextStatus,
        ...(params.externalReference !== undefined
          ? { externalReference: params.externalReference }
          : {}),
        ...(params.completedByUserId !== undefined
          ? { completedByUserId: params.completedByUserId }
          : {}),
        ...(params.completedAt !== undefined ? { completedAt: params.completedAt } : {}),
        updatedAt: new Date().toISOString(),
      })
      .where(
        and(
          eq(paymentRefunds.refundId, params.refundId),
          eq(paymentRefunds.status, params.expectedStatus),
        ),
      )
      .returning();

    return row ? mapRefundRow(row) : null;
  }

  // ===========================================================================
  // Scheduler & Audit Queries
  // ===========================================================================

  async findExpiredPendingAttempts(nowIso: string, limit: number): Promise<PaymentAttemptRow[]> {
    const rows = await this.db
      .select()
      .from(paymentAttempts)
      .where(and(eq(paymentAttempts.status, 'pending'), lt(paymentAttempts.expiresAt, nowIso)))
      .orderBy(asc(paymentAttempts.expiresAt))
      .limit(limit);
    return rows.map((row) => mapAttemptRow(row));
  }

  async findStuckInitiatedAttempts(cutoffIso: string, limit: number): Promise<PaymentAttemptRow[]> {
    const rows = await this.db
      .select()
      .from(paymentAttempts)
      .where(and(eq(paymentAttempts.status, 'initiated'), lt(paymentAttempts.createdAt, cutoffIso)))
      .orderBy(asc(paymentAttempts.createdAt))
      .limit(limit);
    return rows.map((row) => mapAttemptRow(row));
  }

  async findReconciliationCandidates(params: {
    provider: PaymentProvider;
    pendingOlderThanIso: string;
    expiredSinceIso: string;
    limit: number;
  }): Promise<PaymentAttemptRow[]> {
    const rows = await this.db
      .select()
      .from(paymentAttempts)
      .where(
        and(
          eq(paymentAttempts.provider, params.provider),
          or(
            and(
              eq(paymentAttempts.status, 'pending'),
              lt(paymentAttempts.createdAt, params.pendingOlderThanIso),
            ),
            and(
              inArray(paymentAttempts.status, ['expired']),
              gte(paymentAttempts.updatedAt, params.expiredSinceIso),
            ),
          ),
        ),
      )
      .orderBy(asc(paymentAttempts.createdAt))
      .limit(params.limit);

    return rows.map((row) => mapAttemptRow(row));
  }

  async findFulfilledOrdersMissingCoinLedger(): Promise<
    Array<{ orderId: string; userId: string }>
  > {
    const result = (await this.db.execute(sql<{ orderId: string; userId: string }>`
      SELECT po.order_id AS "orderId", po.user_id AS "userId"
      FROM payment_orders po
      LEFT JOIN coin_transactions ct
        ON ct.reference_type = 'payment_order'
       AND ct.reference_id = po.order_id::text
       AND ct.reason = 'COIN_PACK_PURCHASE'
      WHERE po.order_type = 'coin_pack'
        AND po.status IN ('fulfilled', 'partially_refunded', 'refunded')
        AND ct.transaction_id IS NULL
      LIMIT 200
    `)) as unknown as RawRowsResult<{ orderId: string; userId: string }>;

    return result.rows;
  }

  async findOrdersWithRefundSumDrift(): Promise<
    Array<{ orderId: string; storedRefundedMinor: number; expectedRefundedMinor: number }>
  > {
    const result = (await this.db.execute(sql<{
      orderId: string;
      storedRefundedMinor: string | number;
      expectedRefundedMinor: string | number;
    }>`
      SELECT
        po.order_id AS "orderId",
        po.refunded_amount_minor AS "storedRefundedMinor",
        COALESCE(SUM(pr.amount_minor) FILTER (WHERE pr.status = 'completed'), 0) AS "expectedRefundedMinor"
      FROM payment_orders po
      LEFT JOIN payment_refunds pr ON pr.order_id = po.order_id
      GROUP BY po.order_id, po.refunded_amount_minor
      HAVING po.refunded_amount_minor <> COALESCE(SUM(pr.amount_minor) FILTER (WHERE pr.status = 'completed'), 0)
      LIMIT 200
    `)) as unknown as RawRowsResult<{
      orderId: string;
      storedRefundedMinor: string | number;
      expectedRefundedMinor: string | number;
    }>;

    return result.rows.map((r) => ({
      orderId: r.orderId,
      storedRefundedMinor: Number(r.storedRefundedMinor),
      expectedRefundedMinor: Number(r.expectedRefundedMinor),
    }));
  }
}
