import type { UserRole } from '@/common/types/user-role.type';

export type { UserRole };

export enum Permission {
  // Quiz
  QUIZ_CREATE = 'QUIZ_CREATE',
  QUIZ_VERIFY = 'QUIZ_VERIFY',
  QUIZ_EDIT_OWN = 'QUIZ_EDIT_OWN',
  QUIZ_EDIT_ANY = 'QUIZ_EDIT_ANY',
  QUIZ_DELETE_OWN = 'QUIZ_DELETE_OWN',
  QUIZ_DELETE_ANY = 'QUIZ_DELETE_ANY',

  // Quiz version
  QUIZ_VERSION_CREATE_OWN = 'QUIZ_VERSION_CREATE_OWN',
  QUIZ_VERSION_CREATE_ANY = 'QUIZ_VERSION_CREATE_ANY',
  QUIZ_VERSION_VIEW_OWN = 'QUIZ_VERSION_VIEW_OWN',
  QUIZ_VERSION_VIEW_ANY = 'QUIZ_VERSION_VIEW_ANY',
  QUIZ_VERSION_EDIT_OWN = 'QUIZ_VERSION_EDIT_OWN',
  QUIZ_VERSION_EDIT_ANY = 'QUIZ_VERSION_EDIT_ANY',
  QUIZ_VERSION_PUBLISH_OWN = 'QUIZ_VERSION_PUBLISH_OWN',
  QUIZ_VERSION_PUBLISH_ANY = 'QUIZ_VERSION_PUBLISH_ANY',

  // Tournament
  TOURNAMENT_CREATE = 'TOURNAMENT_CREATE',
  TOURNAMENT_REGISTER = 'TOURNAMENT_REGISTER',
  TOURNAMENT_ATTEMPT = 'TOURNAMENT_ATTEMPT',
  TOURNAMENT_EDIT_OWN = 'TOURNAMENT_EDIT_OWN',
  TOURNAMENT_EDIT_ANY = 'TOURNAMENT_EDIT_ANY',
  TOURNAMENT_CANCEL = 'TOURNAMENT_CANCEL',

  // Moderation
  COMMENT_MODERATE = 'COMMENT_MODERATE',
  REVIEW_MODERATE = 'REVIEW_MODERATE',
  REVIEW_VIEW_QUIZ_ANALYTICS = 'REVIEW_VIEW_QUIZ_ANALYTICS',

  // Taxonomy
  TAG_MANAGE = 'TAG_MANAGE',
  CATEGORY_MANAGE = 'CATEGORY_MANAGE',

  // Achievement
  ACHIEVEMENT_REVOKE = 'ACHIEVEMENT_REVOKE',
  ACHIEVEMENT_ADMIN = 'ACHIEVEMENT_ADMIN',

  // Platform ops
  NOTIFICATION_ANALYTICS = 'NOTIFICATION_ANALYTICS',
  RANKING_ADMIN = 'RANKING_ADMIN',
  COIN_ADMIN = 'COIN_ADMIN',

  // Payment ops (split per ADR-0033 financial operation isolation)
  PAYMENT_READ = 'PAYMENT_READ',
  PAYMENT_REFUND = 'PAYMENT_REFUND',
  PAYMENT_CATALOG_MANAGE = 'PAYMENT_CATALOG_MANAGE',

  AUDIT_READ = 'AUDIT_READ',
  ADMIN_DASHBOARD_READ = 'ADMIN_DASHBOARD_READ',

  // User management
  USER_MANAGE = 'USER_MANAGE',
  USER_GRANT_ROLE = 'USER_GRANT_ROLE',
  USER_REVOKE_ROLE = 'USER_REVOKE_ROLE',
}

export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  admin: [
    // Quiz lifecycle
    Permission.QUIZ_CREATE,
    Permission.QUIZ_VERIFY,
    Permission.QUIZ_EDIT_OWN,
    Permission.QUIZ_EDIT_ANY,
    Permission.QUIZ_DELETE_OWN,
    Permission.QUIZ_DELETE_ANY,
    Permission.QUIZ_VERSION_CREATE_OWN,
    Permission.QUIZ_VERSION_CREATE_ANY,
    Permission.QUIZ_VERSION_VIEW_OWN,
    Permission.QUIZ_VERSION_VIEW_ANY,
    Permission.QUIZ_VERSION_EDIT_OWN,
    Permission.QUIZ_VERSION_EDIT_ANY,
    Permission.QUIZ_VERSION_PUBLISH_OWN,
    Permission.QUIZ_VERSION_PUBLISH_ANY,

    Permission.TOURNAMENT_CREATE,
    Permission.TOURNAMENT_REGISTER,
    Permission.TOURNAMENT_ATTEMPT,
    Permission.TOURNAMENT_EDIT_OWN,
    Permission.TOURNAMENT_EDIT_ANY,
    Permission.TOURNAMENT_CANCEL,

    // Moderation
    Permission.COMMENT_MODERATE,
    Permission.REVIEW_MODERATE,

    Permission.REVIEW_VIEW_QUIZ_ANALYTICS,
    Permission.AUDIT_READ,
    Permission.ADMIN_DASHBOARD_READ,

    // Taxonomy
    Permission.TAG_MANAGE,
    Permission.CATEGORY_MANAGE,

    // Achievement
    Permission.ACHIEVEMENT_REVOKE,
    Permission.ACHIEVEMENT_ADMIN,

    // Platform ops
    Permission.NOTIFICATION_ANALYTICS,
    Permission.RANKING_ADMIN,
    Permission.COIN_ADMIN,

    // Payment ops
    Permission.PAYMENT_READ,
    Permission.PAYMENT_REFUND,
    Permission.PAYMENT_CATALOG_MANAGE,

    // User management
    Permission.USER_MANAGE,
    Permission.USER_GRANT_ROLE,
    Permission.USER_REVOKE_ROLE,
  ],
  moderator: [
    Permission.QUIZ_VERSION_VIEW_ANY,
    Permission.QUIZ_VERSION_PUBLISH_ANY,
    Permission.QUIZ_VERIFY,

    Permission.TOURNAMENT_REGISTER,
    Permission.TOURNAMENT_ATTEMPT,

    Permission.COMMENT_MODERATE,
    Permission.REVIEW_MODERATE,
    Permission.REVIEW_VIEW_QUIZ_ANALYTICS,
    Permission.ADMIN_DASHBOARD_READ,
  ],
  user: [
    Permission.QUIZ_CREATE,
    Permission.QUIZ_EDIT_OWN,
    Permission.QUIZ_DELETE_OWN,
    Permission.QUIZ_VERSION_CREATE_OWN,
    Permission.QUIZ_VERSION_VIEW_OWN,
    Permission.QUIZ_VERSION_EDIT_OWN,
    Permission.QUIZ_VERSION_PUBLISH_OWN,
    Permission.TOURNAMENT_REGISTER,
    Permission.TOURNAMENT_ATTEMPT,
    Permission.TOURNAMENT_EDIT_OWN,
  ],
};

export const hasPermission = (role: UserRole, permission: Permission): boolean => {
  const permissions = ROLE_PERMISSIONS[role] ?? [];
  return permissions.includes(permission);
};
