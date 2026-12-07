import type { CoinReferenceType } from '../ports/coin-repository.port';
import type { CoinReason } from '../types/coin.types';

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

export type CoinDomainEvent = CoinBalanceChangedEvent | CoinTransactionRecordedEvent;
