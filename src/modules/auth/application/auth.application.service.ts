import { Injectable } from '@nestjs/common';

import { AccountDeletionService } from '../domain/account-deletion.service';
import { AccountSecurityService } from '../domain/account-security.service';
import { AuthLoginService } from '../domain/auth-login.service';
import { AuthRefreshService } from '../domain/auth-refresh.service';
import { AuthRegistrationService } from '../domain/auth-registration.service';
import { ChangePasswordService } from '../domain/change-password.service';
import { CredentialVerificationService } from '../domain/credential-verification.service';
import { OAuthLoginService as OAuthLoginServiceClass } from '../domain/oauth/oauth-login.service';
import { PasswordResetService } from '../domain/password-reset.service';
import { RegistrationAvailabilityService } from '../domain/registration-availability.service';
import { SessionManagementService } from '../domain/session-management.service';
import { AuthResponseMapper } from '../mappers/auth-response.mapper';

import type {
  ChangePasswordCommand,
  ForgotPasswordCommand,
  LoginCommand,
  RegisterCommand,
  ResendVerificationEmailCommand,
  ResetPasswordCommand,
  VerifyEmailCommand,
} from '../domain/types/auth-commands';
import type { AccountSecurityDto } from '../dto/response/account-security.dto';
import type { ChangePasswordResponseDto } from '../dto/response/change-password-response.dto';
import type { CheckEmailResponseDto } from '../dto/response/check-email-response.dto';
import type { CheckUsernameResponseDto } from '../dto/response/check-username-response.dto';
import type { CurrentUserResponseDto } from '../dto/response/current-user-response.dto';
import type { DeleteAccountResponseDto } from '../dto/response/delete-account-response.dto';
import type { LogoutResponseDto } from '../dto/response/logout-response.dto';
import type {
  OAuthAccountListResponseDto,
  OAuthLinkedAccountDto,
  UnlinkOAuthAccountResponseDto,
} from '../dto/response/oauth-accounts.dto';
import type {
  ForgotPasswordResponseDto,
  ResetPasswordResponseDto,
} from '../dto/response/password-reset.dto';
import type { RegisterResponseDto } from '../dto/response/register-response.dto';
import type {
  SessionListResponseDto,
  SessionManagementResultDto,
} from '../dto/response/session-management.dto';
import type { VerifyEmailResponseDto } from '../dto/response/verify-email-response.dto';
import type { VerifyPasswordResponseDto } from '../dto/response/verify-password-response.dto';
import type { SessionRequestContext } from '../types/auth-context.types';
import type {
  LoginApplicationResult,
  LoginResult,
  RefreshTokenApplicationResult,
  RefreshTokenResult,
} from '../types/auth-result.types';

@Injectable()
export class AuthApplicationService {
  constructor(
    private readonly authRegistrationService: AuthRegistrationService,
    private readonly authLoginService: AuthLoginService,
    private readonly authRefreshService: AuthRefreshService,
    private readonly passwordResetService: PasswordResetService,
    private readonly changePasswordService: ChangePasswordService,
    private readonly sessionManagementService: SessionManagementService,
    private readonly accountSecurityService: AccountSecurityService,
    private readonly credentialVerificationService: CredentialVerificationService,
    private readonly accountDeletionService: AccountDeletionService,
    private readonly registrationAvailabilityService: RegistrationAvailabilityService,
    private readonly authResponseMapper: AuthResponseMapper,
    private readonly oauthLoginService: OAuthLoginServiceClass,
  ) {}

  async register(registerCommand: RegisterCommand): Promise<RegisterResponseDto> {
    const result = await this.authRegistrationService.register(registerCommand);
    return this.authResponseMapper.toRegisterResponse(result);
  }

  async verifyEmail(verifyEmailCommand: VerifyEmailCommand): Promise<VerifyEmailResponseDto> {
    const result = await this.authRegistrationService.verifyEmail(verifyEmailCommand);
    return this.authResponseMapper.toVerifyEmailResponse(result);
  }

  async resendVerificationEmail(
    resendVerificationCommand: ResendVerificationEmailCommand,
  ): Promise<VerifyEmailResponseDto> {
    const result =
      await this.authRegistrationService.resendVerificationEmail(resendVerificationCommand);
    return this.authResponseMapper.toVerifyEmailResponse(result);
  }

  async login(
    loginCommand: LoginCommand,
    session: SessionRequestContext,
  ): Promise<LoginApplicationResult> {
    const result = await this.authLoginService.login(loginCommand, session);
    return this.toLoginApplicationResult(result);
  }

  async googleLogin(
    idToken: string,
    session: SessionRequestContext,
  ): Promise<LoginApplicationResult> {
    const result = await this.oauthLoginService.login(
      { provider: 'google', authentication: { idToken } },
      session,
    );
    return this.toLoginApplicationResult(result);
  }

  async listOAuthAccounts(userId: string): Promise<OAuthAccountListResponseDto> {
    const records = await this.oauthLoginService.listLinkedAccounts(userId);
    return this.authResponseMapper.toOAuthAccountListResponse(records);
  }

  async linkGoogleAccount(userId: string, idToken: string): Promise<OAuthLinkedAccountDto> {
    const linked = await this.oauthLoginService.linkAccount(userId, 'google', { idToken });
    return this.authResponseMapper.toOAuthLinkedAccountResponse(linked);
  }

  async unlinkGoogleAccount(userId: string): Promise<UnlinkOAuthAccountResponseDto> {
    await this.oauthLoginService.unlinkAccount(userId, 'google');
    return this.authResponseMapper.toUnlinkOAuthAccountResponse(
      'google',
      'Google account unlinked successfully',
    );
  }

  async refreshToken(
    refreshToken: string,
    session: SessionRequestContext,
  ): Promise<RefreshTokenApplicationResult> {
    const result = await this.authRefreshService.refreshToken(refreshToken, session);
    return this.toRefreshTokenApplicationResult(result);
  }

  async logout(refreshToken: string | null): Promise<LogoutResponseDto> {
    if (refreshToken) {
      await this.authRefreshService.logout(refreshToken);
    }

    return this.authResponseMapper.toLogoutResponse('Logged out successfully');
  }

  async logoutAll(userId: string): Promise<LogoutResponseDto> {
    await this.authRefreshService.logoutAll(userId);
    return this.authResponseMapper.toLogoutResponse('Logged out from all sessions successfully');
  }

  async forgotPassword(
    forgotPasswordCommand: ForgotPasswordCommand,
    ipAddress?: string,
  ): Promise<ForgotPasswordResponseDto> {
    const result = await this.passwordResetService.requestPasswordReset(
      forgotPasswordCommand.email,
      ipAddress,
    );
    return this.authResponseMapper.toForgotPasswordResponse(result);
  }

  async resetPassword(
    resetPasswordCommand: ResetPasswordCommand,
    ipAddress?: string,
  ): Promise<ResetPasswordResponseDto> {
    const result = await this.passwordResetService.resetPassword(
      resetPasswordCommand.token,
      resetPasswordCommand.newPassword,
      ipAddress,
    );
    return this.authResponseMapper.toResetPasswordResponse(result);
  }

  async changePassword(
    changePasswordCommand: ChangePasswordCommand,
    currentSessionId: string,
    ipAddress?: string,
  ): Promise<ChangePasswordResponseDto> {
    const result = await this.changePasswordService.changePassword(
      changePasswordCommand.userId,
      changePasswordCommand.currentPassword,
      changePasswordCommand.newPassword,
      currentSessionId,
      ipAddress,
    );
    return this.authResponseMapper.toChangePasswordResponse(result.message);
  }

  async getActiveSessions(
    userId: string,
    currentSessionId: string,
  ): Promise<SessionListResponseDto> {
    const sessions = await this.sessionManagementService.getActiveSessions(userId);
    return this.authResponseMapper.toSessionListResponse(sessions, currentSessionId);
  }

  async revokeSession(
    userId: string,
    sessionId: string,
    currentSessionId: string,
    ipAddress?: string,
  ): Promise<SessionManagementResultDto> {
    await this.sessionManagementService.revokeSession(
      userId,
      sessionId,
      currentSessionId,
      ipAddress,
    );
    return this.authResponseMapper.toSessionManagementResult('Session revoked successfully');
  }

  async revokeAllOtherSessions(
    userId: string,
    currentSessionId: string,
    ipAddress?: string,
  ): Promise<SessionManagementResultDto> {
    const count = await this.sessionManagementService.revokeAllOtherSessions(
      userId,
      currentSessionId,
      ipAddress,
    );
    return this.authResponseMapper.toSessionManagementResult(
      `${count} session${count !== 1 ? 's' : ''} revoked. Current device remains logged in.`,
    );
  }

  async getSecurityDashboard(userId: string): Promise<AccountSecurityDto> {
    const metadata = await this.accountSecurityService.getAccountSecurity(userId);
    return this.authResponseMapper.toAccountSecurityResponse(metadata);
  }

  async getCurrentUser(userId: string): Promise<CurrentUserResponseDto> {
    const result = await this.accountSecurityService.getCurrentUser(userId);
    return this.authResponseMapper.toCurrentUserResponse(result);
  }

  async checkEmailAvailability(email: string): Promise<CheckEmailResponseDto> {
    const result = await this.registrationAvailabilityService.checkEmailAvailability(email);
    return this.authResponseMapper.toCheckEmailResponse(result);
  }

  async checkUsernameAvailability(username: string): Promise<CheckUsernameResponseDto> {
    const result = await this.registrationAvailabilityService.checkUsernameAvailability(username);
    return this.authResponseMapper.toCheckUsernameResponse(result);
  }

  async verifyPassword(userId: string, password: string): Promise<VerifyPasswordResponseDto> {
    const result = await this.credentialVerificationService.verifyPassword(userId, password);
    return this.authResponseMapper.toVerifyPasswordResponse(result);
  }

  async deleteAccount(
    userId: string,
    password: string,
    ipAddress?: string,
  ): Promise<DeleteAccountResponseDto> {
    const result = await this.accountDeletionService.deleteAccountWithCredentialVerification(
      userId,
      password,
      ipAddress,
    );
    return this.authResponseMapper.toDeleteAccountResponse(result);
  }

  private toLoginApplicationResult(result: LoginResult): LoginApplicationResult {
    return {
      response: this.authResponseMapper.toLoginResponse(result),
      refreshToken: result.refreshToken,
      sessionId: result.sessionId,
      rememberMe: result.rememberMe,
    };
  }

  private toRefreshTokenApplicationResult(
    result: RefreshTokenResult,
  ): RefreshTokenApplicationResult {
    return {
      response: this.authResponseMapper.toRefreshTokenResponse(result),
      refreshToken: result.refreshToken,
      rememberMe: result.rememberMe,
    };
  }
}
