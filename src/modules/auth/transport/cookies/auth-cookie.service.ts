import { Injectable } from '@nestjs/common';

import { SessionConfig } from '../../config/session.config';
import { extractRefreshTokenFromCookies } from '../../utils/refresh-token.util';

import type { Response } from 'express';

@Injectable()
export class AuthCookieService {
  constructor(private readonly sessionConfig: SessionConfig) {}

  setRefreshTokenCookie(
    response: Response,
    refreshToken: string,
    rememberMe: boolean = false,
  ): void {
    const isProduction = this.sessionConfig.environment.isProduction;
    const cookieOptions: {
      httpOnly: boolean;
      secure: boolean;
      sameSite: 'lax';
      path: string;
      maxAge?: number;
    } = {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'lax',
      path: '/',
    };

    if (rememberMe) {
      cookieOptions.maxAge = this.sessionConfig.rememberMeTtlMs;
    }
    // When rememberMe is false, omitting maxAge makes Express emit a session cookie (no Expires/Max-Age).

    response.cookie('refreshToken', refreshToken, cookieOptions);
  }

  clearRefreshTokenCookie(response: Response): void {
    response.clearCookie('refreshToken', {
      httpOnly: true,
      secure: this.sessionConfig.environment.isProduction,
      sameSite: 'lax',
      path: '/',
    });
  }

  getRefreshTokenFromCookies(cookies: unknown): string | null {
    return extractRefreshTokenFromCookies(cookies);
  }
}
