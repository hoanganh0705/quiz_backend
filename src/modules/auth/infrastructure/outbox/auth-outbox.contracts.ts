export const AUTH_OUTBOX_AGGREGATE_TYPES = [
  'password_reset',
  'account',
  'session',
  'oauth_account',
  'oauth_login',
] as const;

export type AuthOutboxAggregateType = (typeof AUTH_OUTBOX_AGGREGATE_TYPES)[number];

export type AuthOutboxEvent =
  | {
      aggregateType: 'password_reset';
      eventType: 'password_reset_requested';
      payload: {
        eventType?: 'password_reset_requested';
        userId: string;
        passwordResetTokenId?: string;
        resetId?: string;
        timestamp?: string;
        ipAddress?: string;
      };
    }
  | {
      aggregateType: 'password_reset';
      eventType: 'password_reset_completed';
      payload: {
        eventType?: 'password_reset_completed';
        userId: string;
        passwordResetTokenId?: string;
        resetId?: string;
        timestamp?: string;
        ipAddress?: string;
      };
    }
  | {
      aggregateType: 'account';
      eventType: 'account_deleted';
      payload: {
        eventType?: 'account_deleted';
        userId: string;
        timestamp?: string;
        ipAddress?: string;
      };
    }
  | {
      aggregateType: 'account';
      eventType: 'password_changed';
      payload: {
        eventType?: 'password_changed';
        userId: string;
        sessionId?: string;
        currentSessionId?: string;
        timestamp?: string;
        ipAddress?: string;
      };
    }
  | {
      aggregateType: 'session';
      eventType: 'session_revoked';
      payload: {
        eventType?: 'session_revoked';
        userId: string;
        sessionId: string;
        timestamp?: string;
        ipAddress?: string;
        revokedByIp?: string;
      };
    }
  | {
      aggregateType: 'session';
      eventType: 'all_other_sessions_revoked';
      payload: {
        eventType?: 'all_other_sessions_revoked';
        userId: string;
        currentSessionId: string;
        revokedSessionCount: number;
        timestamp?: string;
        ipAddress?: string;
      };
    }
  | {
      aggregateType: 'oauth_account';
      eventType: 'oauth_account_created';
      payload: {
        userId: string;
        provider: string;
        providerUserId: string;
        username: string;
      };
    }
  | {
      aggregateType: 'oauth_account';
      eventType: 'oauth_account_linked';
      payload: {
        userId: string;
        provider: string;
        providerUserId: string;
      };
    }
  | {
      aggregateType: 'oauth_account';
      eventType: 'oauth_account_unlinked';
      payload: {
        userId: string;
        provider: string;
      };
    }
  | {
      aggregateType: 'oauth_login';
      eventType: 'oauth_login';
      payload: {
        userId: string;
        provider: string;
        sessionId?: string;
      };
    }
  | {
      aggregateType: 'oauth_login';
      eventType: 'oauth_login_failed';
      payload: {
        provider: string;
        reason: string;
        userId?: string;
        ipAddress?: string;
      };
    };
