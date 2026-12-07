// Domain event types (in-process — fire-and-forget via OAuthDomainEventPublisher)
export {
  type OAuthDomainEvent,
  type OAuthAccountCreatedDomainEvent,
  type OAuthAccountLinkedDomainEvent,
  type OAuthLoginDomainEvent,
  type OAuthLoginFailedDomainEvent,
} from './oauth-domain.events';
