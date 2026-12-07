import { Injectable, OnModuleInit, Optional } from '@nestjs/common';

import * as bcrypt from 'bcrypt';

import { SecurityConfig } from '../../config/security.config';

import type { PasswordProvider } from '../../domain/ports/password.provider';

const DEFAULT_BCRYPT_ROUNDS = 12;
const DUMMY_PASSWORD = 'unused-placeholder-for-timing-attack-mitigation';

@Injectable()
export class PasswordAdapter implements PasswordProvider, OnModuleInit {
  private dummyHashCache: { value: string } | null = null;

  constructor(@Optional() private readonly securityConfig?: SecurityConfig) {}

  private get bcryptRounds(): number {
    return this.securityConfig?.bcryptRounds ?? DEFAULT_BCRYPT_ROUNDS;
  }

  async onModuleInit(): Promise<void> {
    if (this.dummyHashCache === null) {
      const generated = await bcrypt.hash(DUMMY_PASSWORD, this.bcryptRounds);
      this.dummyHashCache = { value: generated };
    }
  }

  async hash(password: string): Promise<string> {
    return bcrypt.hash(password, this.bcryptRounds);
  }

  async verify(password: string, hash: string): Promise<boolean> {
    return bcrypt.compare(password, hash);
  }

  getDummyHash(): string {
    if (this.dummyHashCache === null) {
      const generated = bcrypt.hashSync(DUMMY_PASSWORD, this.bcryptRounds);
      this.dummyHashCache = { value: generated };
    }
    return this.dummyHashCache.value;
  }
}
