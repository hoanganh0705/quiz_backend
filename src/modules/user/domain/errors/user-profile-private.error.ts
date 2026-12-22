import { UserDomainError } from './user-domain.errors';

export class UserProfilePrivateError extends UserDomainError {
  readonly code = 'USER_PROFILE_PRIVATE';

  constructor(_targetUserId?: string) {
    super('This user profile is private');
  }
}
