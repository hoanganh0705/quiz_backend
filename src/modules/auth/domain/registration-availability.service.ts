import { Inject, Injectable } from '@nestjs/common';
import { AUTH_USER_REPOSITORY_PORT, type UserRepositoryPort } from './ports/user-repository.port';
import { normalizeUsername } from './utils/normalization.utils';
import type { AvailabilityResult } from '../types/auth-result.types';

@Injectable()
export class RegistrationAvailabilityService {
  constructor(
    @Inject(AUTH_USER_REPOSITORY_PORT)
    private readonly userRepository: UserRepositoryPort,
  ) {}

  async checkUsernameAvailability(username: string): Promise<AvailabilityResult> {
    const normalizedUsername = normalizeUsername(username);
    const available = await this.userRepository.isUsernameAvailable(normalizedUsername);
    return { available };
  }
}
