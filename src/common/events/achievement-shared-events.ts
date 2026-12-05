export interface SharedAchievementAwardedEvent {
  readonly eventType: 'achievement.awarded';
  readonly userId: string;
  readonly achievementType: string;
  readonly badgeType: string;
  readonly period?: string;
  readonly rank?: number;
  readonly timestamp: Date;
}

export interface SharedBadgeEarnedEvent {
  readonly eventType: 'badge.earned';
  readonly userId: string;
  readonly badgeType: string;
  readonly awardedAt: Date;
}

export interface SharedBadgeRevokedEvent {
  readonly eventType: 'badge.revoked';
  readonly userId: string;
  readonly badgeId: string;
  readonly badgeType: string;
  readonly revokedAt: Date;
  readonly reason: string;
  readonly revokedBy: string;
}

export interface SharedBadgeRestoredEvent {
  readonly eventType: 'badge.restored';
  readonly userId: string;
  readonly badgeId: string;
  readonly badgeType: string;
  readonly restoredAt: Date;
  readonly restoredBy: string;
}

export interface SharedStreakMilestoneEvent {
  readonly eventType: 'streak.milestone';
  readonly userId: string;
  readonly streakDays: number;
  readonly timestamp: Date;
}

export type SharedAchievementDomainEvent =
  | SharedAchievementAwardedEvent
  | SharedBadgeEarnedEvent
  | SharedBadgeRevokedEvent
  | SharedBadgeRestoredEvent
  | SharedStreakMilestoneEvent;

export type InternalBadgeEarnedEvent = SharedBadgeEarnedEvent;
export type InternalBadgeRevokedEvent = SharedBadgeRevokedEvent;
export type InternalBadgeRestoredEvent = SharedBadgeRestoredEvent;

export interface SharedAchievementEventBusPort {
  subscribe(handler: (event: SharedAchievementDomainEvent) => void): () => void;
}

export const SHARED_ACHIEVEMENT_EVENT_BUS = Symbol('SHARED_ACHIEVEMENT_EVENT_BUS');
