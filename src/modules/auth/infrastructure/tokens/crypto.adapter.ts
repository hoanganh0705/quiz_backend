import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import type { CryptoProvider } from '../../domain/ports/crypto.provider';

const HEX_PATTERN = /^[0-9a-fA-F]+$/;

@Injectable()
export class CryptoAdapter implements CryptoProvider {
  hashSha256(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  hmacSha256(value: string, secret: string): string {
    return createHmac('sha256', secret).update(value).digest('hex');
  }

  timingSafeEqualHex(a: string, b: string): boolean {
    if (typeof a !== 'string' || typeof b !== 'string') {
      return false;
    }
    if (a.length === 0 || b.length === 0 || a.length % 2 !== 0 || b.length % 2 !== 0) {
      return false;
    }
    if (!HEX_PATTERN.test(a) || !HEX_PATTERN.test(b)) {
      return false;
    }

    const bufA = Buffer.from(a, 'hex');
    const bufB = Buffer.from(b, 'hex');

    if (bufA.length !== bufB.length) {
      return false;
    }

    return timingSafeEqual(bufA, bufB);
  }
}
