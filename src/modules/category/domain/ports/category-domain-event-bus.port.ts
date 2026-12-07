import type { CategoryDomainEvent } from '../events/category-domain.events';

export const CATEGORY_DOMAIN_EVENT_BUS = Symbol('CATEGORY_DOMAIN_EVENT_BUS');

export type CategoryEventPayload = {
  categoryId: string;
  slug: string;
  nowIso: string;
};

export interface CategoryDomainEventBusPort {
  subscribe(handler: (event: CategoryDomainEvent) => void): () => void;
  emitCategoryCreated(event: CategoryEventPayload): void;
  emitCategoryUpdated(event: CategoryEventPayload): void;
  emitCategoryDeleted(event: CategoryEventPayload): void;
  emitCategoryRestored(event: CategoryEventPayload): void;
}
