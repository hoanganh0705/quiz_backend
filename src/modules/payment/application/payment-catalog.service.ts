import { Inject, Injectable, Optional } from '@nestjs/common';

import { paymentConfig } from '@/core/config';

import { AuditLogService } from '@/common/audit/audit-log.service';

import {
  PaymentProductNotFoundError,
  PaymentsDisabledError,
} from '../domain/errors/payment-domain.errors';
import { PAYMENT_REPOSITORY_PORT } from '../domain/ports/payment-repository.port';
import { validateGrantConfigForProductType } from '../domain/services/grant-config.util';

import type { PaymentConfig } from '@/core/config';
import type { PaymentRepositoryPort } from '../domain/ports/payment-repository.port';
import type { PaymentProductRow, PaymentProductType } from '../domain/types/payment.types';

export type CatalogAdminActor = {
  adminUserId: string;
  ipAddress?: string | null;
};

@Injectable()
export class PaymentCatalogService {
  constructor(
    @Inject(PAYMENT_REPOSITORY_PORT)
    private readonly repository: PaymentRepositoryPort,
    @Inject(paymentConfig.KEY)
    private readonly config: PaymentConfig,
    @Optional()
    private readonly auditLog?: AuditLogService,
  ) {}

  async listActiveProducts(filters?: {
    currency?: string;
    productType?: PaymentProductType;
  }): Promise<PaymentProductRow[]> {
    if (!this.config.enabled) {
      throw new PaymentsDisabledError();
    }
    return this.repository.listActiveProducts(filters);
  }

  async upsertProduct(
    params: {
      sku: string;
      productType: PaymentProductType;
      name: string;
      description?: string | null;
      currency: string;
      amountMinor: number;
      grantConfig: Record<string, unknown>;
      isActive: boolean;
      sortOrder: number;
    },
    actor?: CatalogAdminActor,
  ): Promise<PaymentProductRow> {
    validateGrantConfigForProductType(params.productType, params.grantConfig);
    const product = await this.repository.upsertProduct(params);

    if (actor && this.auditLog) {
      await this.auditLog.record({
        domain: 'payment',
        action: 'payment.product.upsert',
        eventType: 'payment_admin_product_upserted',
        actorId: actor.adminUserId,
        ipAddress: actor.ipAddress ?? null,
        metadata: {
          productId: product.productId,
          sku: product.sku,
          amountMinor: product.amountMinor,
          isActive: product.isActive,
        },
      });
    }

    return product;
  }

  async updateProduct(
    productId: string,
    patch: Partial<{
      name: string;
      description: string | null;
      amountMinor: number;
      grantConfig: Record<string, unknown>;
      isActive: boolean;
      sortOrder: number;
    }>,
    actor?: CatalogAdminActor,
  ): Promise<PaymentProductRow> {
    if (patch.grantConfig !== undefined) {
      const existing = await this.repository.findProductById(productId);
      if (!existing) {
        throw new PaymentProductNotFoundError(productId);
      }
      validateGrantConfigForProductType(existing.productType, patch.grantConfig);
    }

    const updated = await this.repository.updateProductById(productId, patch);
    if (!updated) {
      throw new PaymentProductNotFoundError(productId);
    }

    if (actor && this.auditLog) {
      await this.auditLog.record({
        domain: 'payment',
        action: 'payment.product.update',
        eventType: 'payment_admin_product_updated',
        actorId: actor.adminUserId,
        ipAddress: actor.ipAddress ?? null,
        metadata: {
          productId: updated.productId,
          sku: updated.sku,
          patch,
        },
      });
    }

    return updated;
  }
}
