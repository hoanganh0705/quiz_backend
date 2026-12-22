import { BaseDomainException } from '@/common/errors/base-domain.exception';

export abstract class VipDomainError extends BaseDomainException {}

export class VipRequiredLargeRoomError extends VipDomainError {
  readonly code = 'VIP_REQUIRED_LARGE_ROOM';

  constructor(
    readonly freeLimit: number,
    readonly requestedCapacity: number,
  ) {
    super(
      `Free rooms support up to ${freeLimit} players. Upgrade to VIP to host rooms up to 100 players.`,
    );
  }
}

export class VipRequiredCollectionLimitError extends VipDomainError {
  readonly code = 'VIP_REQUIRED_COLLECTION_LIMIT';

  constructor(readonly freeLimit: number) {
    super(
      `Free accounts can create up to ${freeLimit} bookmark collections. Upgrade to VIP for unlimited collections.`,
    );
  }
}

export class VipRequiredPracticeMissedError extends VipDomainError {
  readonly code = 'VIP_REQUIRED_PRACTICE_MISSED';

  constructor() {
    super(
      'Practice Missed Questions is a VIP perk. Upgrade to VIP to unlock focused retry drills.',
    );
  }
}

export class VipInvalidGrantConfigError extends VipDomainError {
  readonly code = 'VIP_INVALID_GRANT_CONFIG';

  constructor(detail = 'VIP pass product must configure a positive integer durationDays.') {
    super(detail);
  }
}
