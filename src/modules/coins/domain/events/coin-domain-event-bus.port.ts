import type {
  CoinBalanceChangedEvent,
  CoinDomainEvent,
  CoinTransactionRecordedEvent,
} from './coin-domain.events';

export const COIN_DOMAIN_EVENT_BUS = Symbol('COIN_DOMAIN_EVENT_BUS');

export interface CoinDomainEventBusPort {
  subscribe(handler: (event: CoinDomainEvent) => void): () => void;
  emitBalanceChanged(event: CoinBalanceChangedEvent): void;
  emitTransactionRecorded(event: CoinTransactionRecordedEvent): void;
}
