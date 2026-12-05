import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { COIN_ECONOMY_LIMITS } from '@/modules/coins/coin.constants';
import {
  COIN_REPOSITORY_PORT,
  type CoinRepositoryPort,
  type CoinTx,
} from '@/modules/coins/domain/ports/coin-repository.port';
import {
  PaymentRefundInsufficientCoinsError,
  PaymentWalletCapExceededError,
} from '../../domain/errors/payment-domain.errors';
import type {
  ClawbackResult,
  FulfillmentResult,
  PaymentFulfillmentHandler,
} from '../../domain/ports/payment-fulfillment.port';
import type {
  PaymentOrderRow,
  PaymentProductRow,
  PaymentProductType,
  PaymentRefundRow,
} from '../../domain/types/payment.types';

export function resolveTotalCoinsFromGrantConfig(grantConfig: Record<string, unknown>): number {
  const coinAmount = Number(grantConfig.coinAmount ?? 0);
  const bonusCoins = Number(grantConfig.bonusCoins ?? 0);
  const total = coinAmount + bonusCoins;
  if (!Number.isInteger(total) || total <= 0) {
    throw new Error(`Invalid coin_pack grantConfig: expected positive integer coins, got ${total}`);
  }
  return total;
}

@Injectable()
export class CoinPackFulfillmentAdapter implements PaymentFulfillmentHandler {
  constructor(
    @Inject(COIN_REPOSITORY_PORT)
    private readonly coinRepository: CoinRepositoryPort,
  ) {}

  supports(productType: PaymentProductType): boolean {
    return productType === 'coin_pack';
  }

  async validatePreCheckout(userId: string, product: PaymentProductRow): Promise<void> {
    const totalCoins = resolveTotalCoinsFromGrantConfig(product.grantConfig);
    const wallet = await this.coinRepository.getWallet(userId);
    const currentBalance = wallet?.balance ?? 0;

    if (currentBalance + totalCoins > COIN_ECONOMY_LIMITS.WALLET_BALANCE_MAX) {
      throw new PaymentWalletCapExceededError(
        currentBalance,
        totalCoins,
        COIN_ECONOMY_LIMITS.WALLET_BALANCE_MAX,
      );
    }
  }

  async fulfillInTx(tx: CoinTx, order: PaymentOrderRow, now: Date): Promise<FulfillmentResult> {
    const totalCoins = resolveTotalCoinsFromGrantConfig(order.productSnapshot.grantConfig);

    // Lock the wallet row (if it exists) inside the settlement SAVEPOINT and
    // reject rather than silently clamping purchased coins at WALLET_BALANCE_MAX.
    const walletResult = (await tx.execute(sql<{ balance: number | string }>`
      SELECT balance
      FROM user_wallets
      WHERE user_id = ${order.userId}::uuid
      FOR UPDATE
    `)) as { rows: Array<{ balance: number | string }> };

    const currentBalance = Number(walletResult.rows[0]?.balance ?? 0);
    if (currentBalance + totalCoins > COIN_ECONOMY_LIMITS.WALLET_BALANCE_MAX) {
      throw new PaymentWalletCapExceededError(
        currentBalance,
        totalCoins,
        COIN_ECONOMY_LIMITS.WALLET_BALANCE_MAX,
      );
    }

    const applied = await this.coinRepository.applyDeltaInTx(tx, {
      userId: order.userId,
      delta: totalCoins,
      expectedDelta: totalCoins,
      reason: 'COIN_PACK_PURCHASE',
      referenceType: 'payment_order',
      referenceId: order.orderId,
      idempotencyKey: `payment:fulfill:${order.orderId}`,
      now,
      metadata: {
        orderId: order.orderId,
        sku: order.productSnapshot.sku,
        amountMinor: order.amountMinor,
        currency: order.currency,
      },
    });

    return {
      fulfillmentRef: applied.transactionId,
      metadata: {
        coinsCredited: totalCoins,
        newBalance: applied.wallet.balance,
        coinTransactionId: applied.transactionId,
      },
    };
  }

  async clawbackInTx(
    tx: CoinTx,
    params: {
      order: PaymentOrderRow;
      refund: Pick<PaymentRefundRow, 'refundId' | 'clawbackCoins' | 'reason'>;
      adminUserId: string;
      now: Date;
    },
  ): Promise<ClawbackResult> {
    const { order, refund, adminUserId, now } = params;
    if (refund.clawbackCoins <= 0) {
      return { clawbackTxId: null, clawbackCoins: 0 };
    }

    const applied = await this.coinRepository.applySpendInTx(tx, {
      userId: order.userId,
      cost: refund.clawbackCoins,
      reason: 'COIN_PACK_REFUND',
      referenceType: 'payment_order',
      referenceId: order.orderId,
      idempotencyKey: `payment:refund:${refund.refundId}`,
      now,
      metadata: {
        orderId: order.orderId,
        refundId: refund.refundId,
        reason: refund.reason,
        adminUserId,
      },
    });

    if (!applied) {
      throw new PaymentRefundInsufficientCoinsError(0, refund.clawbackCoins);
    }

    return {
      clawbackTxId: applied.transactionId,
      clawbackCoins: refund.clawbackCoins,
    };
  }
}
