import type { UserRole } from './user-role.type';

export type JwtPayload = {
  sub: string;
  role: UserRole;
  sessionId?: string;
  iss?: string;
  aud?: string | string[];
  iat?: number;
  exp?: number;
};
