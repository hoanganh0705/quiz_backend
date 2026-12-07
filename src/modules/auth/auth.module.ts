import { Module } from '@nestjs/common';

import { DatabaseModule } from '@/core/database/database.module';
import { RedisModule } from '@/core/redis/redis.module';

import { CommonModule } from '@/common/common.module';

import { EmailModule } from '@/modules/email/email.module';
import { EmailService } from '@/modules/email/email.service';
import { NotificationModule } from '@/modules/notification/notification.module';

import { AuthApplicationService } from './application/auth.application.service';
import { EmailVerificationConfig } from './config/email-verification-token.config';
import { GoogleOAuthConfig } from './config/google-oauth.config';
import { PasswordResetConfig } from './config/password-reset-token.config';
import { SecurityConfig } from './config/security.config';
import { SessionConfig } from './config/session.config';
import { TokenConfig } from './config/token.config';
import { AccountDeletionService } from './domain/account-deletion.service';
import { AccountSecurityService } from './domain/account-security.service';
import { AuthLoginService } from './domain/auth-login.service';
import { AuthRefreshService } from './domain/auth-refresh.service';
import { AuthRegistrationService } from './domain/auth-registration.service';
import { ChangePasswordService } from './domain/change-password.service';
import { CredentialVerificationService } from './domain/credential-verification.service';
import { OAuthDomainEventPublisher } from './domain/oauth/events/oauth-domain-event-publisher';
import { OAuthAccountLinker } from './domain/oauth/oauth-account-linker';
import { OAuthEventService } from './domain/oauth/oauth-event.service';
import { OAuthIdentityResolver } from './domain/oauth/oauth-identity-resolver';
import { OAuthLoginService } from './domain/oauth/oauth-login.service';
import { OAuthMetricsService } from './domain/oauth/oauth-metrics.service';
import { OAuthProviderRegistryAdapter } from './domain/oauth/oauth-provider-registry.adapter';
import { OAuthSessionIssuer } from './domain/oauth/oauth-session-issuer';
import { OAUTH_ACCOUNT_REPOSITORY_PORT } from './domain/oauth/ports/oauth-account-repository.port';
import { OAUTH_PROVIDER_PORT } from './domain/oauth/ports/oauth-provider.port';
import { OAUTH_PROVIDER_REGISTRY } from './domain/oauth/ports/oauth-provider-registry.port';
import { PasswordResetService } from './domain/password-reset.service';
import { CRYPTO_PROVIDER } from './domain/ports/crypto.provider';
import { EMAIL_PROVIDER } from './domain/ports/email.provider';
import { OUTBOX_PORT } from './domain/ports/outbox.port';
import { PASSWORD_PROVIDER } from './domain/ports/password.provider';
import { SESSION_REPOSITORY_PORT } from './domain/ports/session-repository.port';
import { TOKEN_PROVIDER } from './domain/ports/token.provider';
import { AUTH_USER_REPOSITORY_PORT } from './domain/ports/user-repository.port';
import { RegistrationAvailabilityService } from './domain/registration-availability.service';
import { SecurityService } from './domain/security.service';
import { SessionManagementService } from './domain/session-management.service';
import { SessionService } from './domain/session.service';
import { VerificationTokenService } from './domain/verification-token.service';
import { AuthAuditLogService } from './infrastructure/audit/auth-audit-log.service';
import { AuthRequestContextService } from './infrastructure/context/auth-request-context.service';
import { DeviceParserService } from './infrastructure/context/device-parser.service';
import { GoogleOAuthAdapter } from './infrastructure/oauth/google-oauth.adapter';
import { OAuthAccountRepository } from './infrastructure/oauth/oauth-account.repository';
import { OutboxNotifyListener } from './infrastructure/outbox/outbox-notify.listener';
import { OutboxProcessorService } from './infrastructure/outbox/outbox-processor.service';
import { OutboxAdapter } from './infrastructure/outbox/outbox.adapter';
import { AccountLifecycleRepository } from './infrastructure/repositories/aggregates/account-lifecycle.repository';
import { EmailVerificationRepository } from './infrastructure/repositories/aggregates/email-verification.repository';
import { PasswordChangeRepository } from './infrastructure/repositories/aggregates/password-change.repository';
import { PasswordResetTokensRepository } from './infrastructure/repositories/aggregates/password-reset-tokens.repository';
import { UserIdentityRepository } from './infrastructure/repositories/aggregates/user-identity.repository';
import { UserRegistrationRepository } from './infrastructure/repositories/aggregates/user-registration.repository';
import { UserSessionRepository } from './infrastructure/repositories/user-session.repository';
import { UserRepository } from './infrastructure/repositories/user.repository';
import { SessionCleanupScheduler } from './infrastructure/scheduler/session-cleanup.scheduler';
import { PasswordAdapter } from './infrastructure/security/password.adapter';
import { SessionInvalidationBus } from './infrastructure/session/session-invalidation.bus';
import { CryptoAdapter } from './infrastructure/tokens/crypto.adapter';
import { JwtTokenAdapter } from './infrastructure/tokens/jwt-token.adapter';
import { AuthResponseMapper } from './mappers/auth-response.mapper';
import { AuthController } from './transport/controller/auth.controller';
import { AuthCookieService } from './transport/cookies/auth-cookie.service';
import { RefreshTokenInterceptor } from './transport/interceptors/refresh-token.interceptor';
import { RequestContextInterceptor } from './transport/interceptors/request-context.interceptor';
import { AuthPresenter } from './transport/presenters/auth.presenter';

@Module({
  imports: [CommonModule, DatabaseModule, RedisModule, EmailModule, NotificationModule],
  controllers: [AuthController],
  providers: [
    AuthApplicationService,
    AuthResponseMapper,
    AuthPresenter,

    AuthRegistrationService,
    AuthLoginService,
    AuthRefreshService,
    PasswordResetService,
    ChangePasswordService,
    SessionManagementService,
    VerificationTokenService,
    SessionService,
    SecurityService,
    AccountSecurityService,
    CredentialVerificationService,
    AccountDeletionService,
    RegistrationAvailabilityService,

    TokenConfig,
    SessionConfig,
    EmailVerificationConfig,
    PasswordResetConfig,
    SecurityConfig,

    AuthCookieService,
    AuthRequestContextService,
    DeviceParserService,
    RequestContextInterceptor,
    RefreshTokenInterceptor,
    UserRepository,
    UserIdentityRepository,
    UserRegistrationRepository,
    EmailVerificationRepository,
    PasswordResetTokensRepository,
    PasswordChangeRepository,
    AccountLifecycleRepository,
    UserSessionRepository,
    AuthAuditLogService,

    { provide: TOKEN_PROVIDER, useClass: JwtTokenAdapter },
    { provide: CRYPTO_PROVIDER, useClass: CryptoAdapter },
    { provide: PASSWORD_PROVIDER, useClass: PasswordAdapter },

    { provide: AUTH_USER_REPOSITORY_PORT, useExisting: UserRepository },
    { provide: SESSION_REPOSITORY_PORT, useExisting: UserSessionRepository },
    { provide: EMAIL_PROVIDER, useExisting: EmailService },
    { provide: OUTBOX_PORT, useExisting: OutboxAdapter },
    { provide: OAUTH_ACCOUNT_REPOSITORY_PORT, useExisting: OAuthAccountRepository },
    { provide: OAUTH_PROVIDER_PORT, useExisting: GoogleOAuthAdapter },
    { provide: OAUTH_PROVIDER_REGISTRY, useExisting: OAuthProviderRegistryAdapter },

    OutboxAdapter,
    OutboxProcessorService,
    OutboxNotifyListener,
    GoogleOAuthConfig,
    GoogleOAuthAdapter,
    OAuthAccountRepository,
    OAuthDomainEventPublisher,
    OAuthMetricsService,
    OAuthProviderRegistryAdapter,
    OAuthIdentityResolver,
    OAuthAccountLinker,
    OAuthSessionIssuer,
    OAuthEventService,
    OAuthLoginService,

    SessionInvalidationBus,
    SessionCleanupScheduler,
  ],
  exports: [SessionService],
})
export class AuthModule {}
