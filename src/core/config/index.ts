/**
 * Configuration module barrel export.
 *
 * Provides typed configuration using NestJS registerAs() pattern.
 * All configs are loaded via ConfigModule.forRoot({ load: [...] }).
 *
 * Access patterns:
 *
 * // New typed access (recommended for new code)
 * configService.get('database.url')
 * configService.get('jwt.accessSecret')
 * configService.get('email.provider')
 *
 * // Old flat access (still works for backward compatibility)
 * configService.get('DATABASE_URL')
 * configService.get('JWT_ACCESS_TOKEN_SECRET')
 */

// Environment validation (must be loaded first for fail-fast)
export {
  validateEnv,
  type NodeEnv,
  type EmailProviderName,
  type PaymentGatewayAdapter,
} from './env.validation';

// Configuration modules
export { appConfig, type AppConfig } from './app.config';
export { databaseConfig, type DatabaseConfig } from './database.config';
export { redisConfig, type RedisConfig } from './redis.config';
export { jwtConfig, type JwtConfig } from './jwt.config';
export { emailConfig, type EmailConfig } from './email.config';
export { emailVerificationConfig, type EmailVerificationConfig } from './email-verification.config';
export { securityConfig, type SecurityConfig } from './security.config';
export { serverConfig, type ServerConfig } from './server.config';
export { sessionsConfig, type SessionsConfig } from './sessions.config';
export { passwordResetConfig, type PasswordResetConfig } from './password-reset.config';
export { authSecurityConfig, type AuthSecurityConfig } from './auth-security.config';
export {
  authThrottleConfig,
  AUTH_THROTTLE_VALUES,
  type AuthThrottleConfig,
} from './auth-throttle.config';
export { ATTEMPT_THROTTLE_VALUES, type AttemptThrottleConfig } from './attempt-throttle.config';
export { BOOKMARK_THROTTLE_VALUES, type BookmarkThrottleConfig } from './bookmark-throttle.config';
export { REVIEW_THROTTLE_VALUES, type ReviewThrottleConfig } from './review-throttle.config';
export { QUIZ_THROTTLE_VALUES, type QuizThrottleConfig } from './quiz-throttle.config';
export { COMMENT_THROTTLE_VALUES, type CommentThrottleConfig } from './comment-throttle.config';
export { SOCIAL_THROTTLE_VALUES, type SocialThrottleConfig } from './social-throttle.config';
export { CHAT_THROTTLE_VALUES, type ChatThrottleConfig } from './chat-throttle.config';
export { SEARCH_THROTTLE_VALUES, type SearchThrottleConfig } from './search-throttle.config';
export {
  TOURNAMENT_THROTTLE_VALUES,
  type TournamentThrottleConfig,
} from './tournament-throttle.config';
export {
  ACHIEVEMENT_THROTTLE_VALUES,
  type AchievementThrottleConfig,
} from './achievement-throttle.config';
export {
  NOTIFICATION_THROTTLE_VALUES,
  type NotificationThrottleConfig,
} from './notification-throttle.config';
export { googleOAuthConfig, type GoogleOAuthConfig } from './google-oauth.config';
export { swaggerConfig, type SwaggerConfig } from './swagger.config';
export { r2Config, type R2Config } from './r2.config';
export { coinAdminConfig, type CoinAdminConfig } from './coin-admin.config';
export { paymentConfig, type PaymentConfig } from './payment.config';
export {
  retryQueueConfig,
  DEFAULT_RETRY_QUEUE_DLQ_KEYS,
  type RetryQueueConfig,
} from './retry-queue.config';
export { supportConfig, type SupportConfig } from './support.config';
