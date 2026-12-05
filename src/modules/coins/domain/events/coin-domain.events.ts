import type { CoinReason } from '../types/coin.types';
import type { CoinReferenceType } from '../ports/coin-repository.port';

export interface CoinBalanceChangedEvent {
  readonly eventType: 'coin.balance_changed';
  readonly userId: string;
  readonly delta: number;
  readonly reason: CoinReason;
  readonly newBalance: number;
  readonly referenceType: CoinReferenceType | null;
  readonly referenceId: string | null;
  readonly timestamp: Date;
}

export interface CoinTransactionRecordedEvent {
  readonly eventType: 'coin.transaction_recorded';
  readonly transactionId: string;
  readonly userId: string;
  readonly reason: CoinReason;
  readonly amount: number;
  readonly balanceAfter: number;
  readonly referenceType: CoinReferenceType | null;
  readonly referenceId: string | null;
  readonly timestamp: Date;
}

export interface CoinRefundedEvent {
  readonly eventType: 'coin.refunded';
  readonly refundId: string;
  readonly userId: string;
  readonly originalTransactionId: string;
  readonly originalReason: CoinReason;
  readonly refundAmount: number;
  readonly balanceAfter: number;
  readonly refundReason: string;
  readonly referenceType: CoinReferenceType | null;
  readonly referenceId: string | null;
  readonly timestamp: Date;
}

export type CoinDomainEvent =
  CoinBalanceChangedEvent | CoinTransactionRecordedEvent | CoinRefundedEvent;
