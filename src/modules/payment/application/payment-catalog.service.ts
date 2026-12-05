import { Inject, Injectable } from '@nestjs/common';
import { paymentConfig, type PaymentConfig } from '@/core/config';
import {
  PaymentProductNotFoundError,
  PaymentsDisabledError,
} from '../domain/errors/payment-domain.errors';
import {
  PAYMENT_REPOSITORY_PORT,
  type PaymentRepositoryPort,
} from '../domain/ports/payment-repository.port';
import type { PaymentProductRow, PaymentProductType } from '../domain/types/payment.types';

@Injectable()
export class PaymentCatalogService {
  constructor(
    @Inject(PAYMENT_REPOSITORY_PORT)
    private readonly repository: PaymentRepositoryPort,
    @Inject(paymentConfig.KEY)
    private readonly config: PaymentConfig,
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
    return this.repository.upsertProduct(params);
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
  ): Promise<PaymentProductRow> {
    const updated = await this.repository.updateProductById(productId, patch);
    if (!updated) {
      throw new PaymentProductNotFoundError(productId);
    }
    return updated;
  }
}
