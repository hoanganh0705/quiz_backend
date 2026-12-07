import { Injectable } from '@nestjs/common';

import { AccountSecurityDto } from '../dto/response/account-security.dto';
import { ChangePasswordResponseDto } from '../dto/response/change-password-response.dto';
import { CheckEmailResponseDto } from '../dto/response/check-email-response.dto';
import { CheckUsernameResponseDto } from '../dto/response/check-username-response.dto';
import { CurrentUserResponseDto } from '../dto/response/current-user-response.dto';
import { DeleteAccountResponseDto } from '../dto/response/delete-account-response.dto';
import { LoginResponseDto } from '../dto/response/login-response.dto';
import { LogoutResponseDto } from '../dto/response/logout-response.dto';
import {
  OAuthAccountListResponseDto,
  OAuthLinkedAccountDto,
  UnlinkOAuthAccountResponseDto,
} from '../dto/response/oauth-accounts.dto';
import {
  ForgotPasswordResponseDto,
  ResetPasswordResponseDto,
} from '../dto/response/password-reset.dto';
import { RefreshTokenResponseDto } from '../dto/response/refresh-token-response.dto';
import { RegisterResponseDto } from '../dto/response/register-response.dto';
import {
  SessionListItemDto,
  SessionListResponseDto,
  SessionManagementResultDto,
} from '../dto/response/session-management.dto';
import { VerifyEmailResponseDto } from '../dto/response/verify-email-response.dto';
import { VerifyPasswordResponseDto } from '../dto/response/verify-password-response.dto';

import type { AccountSecurityMetadata } from '../domain/account-security.service';
import type { OAuthAccountRecord, OAuthProvider } from '../domain/oauth/oauth.types';
import type {
  AccountDeletionResult,
  ActiveSessionResult,
  AvailabilityResult,
  CredentialVerificationResult,
  CurrentUserResult,
  ForgotPasswordResult,
  LoginResult,
  RefreshTokenResult,
  RegisterResult,
  ResetPasswordResult,
  VerifyEmailResult,
} from '../types/auth-result.types';

const MS_PER_DAY = 1000 * 60 * 60 * 24;

@Injectable()
export class AuthResponseMapper {
  toLoginResponse(result: LoginResult): LoginResponseDto {
    const dto = new LoginResponseDto();
    dto.userId = result.userId;
    dto.username = result.username;
    dto.email = result.email;
    dto.accessToken = result.accessToken;
    dto.sessionId = result.sessionId;
    return dto;
  }

  toRefreshTokenResponse(result: RefreshTokenResult): RefreshTokenResponseDto {
    const dto = new RefreshTokenResponseDto();
    dto.accessToken = result.accessToken;
    return dto;
  }

  toLogoutResponse(message: string): LogoutResponseDto {
    const dto = new LogoutResponseDto();
    dto.message = message;
    return dto;
  }

  toChangePasswordResponse(message: string): ChangePasswordResponseDto {
    const dto = new ChangePasswordResponseDto();
    dto.message = message;
    return dto;
  }

  toForgotPasswordResponse(result: ForgotPasswordResult): ForgotPasswordResponseDto {
    const dto = new ForgotPasswordResponseDto();
    dto.message = result.message;
    return dto;
  }

  toResetPasswordResponse(result: ResetPasswordResult): ResetPasswordResponseDto {
    const dto = new ResetPasswordResponseDto();
    dto.message = result.message;
    return dto;
  }

  toRegisterResponse(result: RegisterResult): RegisterResponseDto {
    const dto = new RegisterResponseDto();
    dto.message = result.message;
    return dto;
  }

  toVerifyEmailResponse(result: VerifyEmailResult): VerifyEmailResponseDto {
    const dto = new VerifyEmailResponseDto();
    dto.message = result.message;
    return dto;
  }

  toCurrentUserResponse(result: CurrentUserResult): CurrentUserResponseDto {
    const dto = new CurrentUserResponseDto();
    dto.userId = result.userId;
    dto.username = result.username;
    dto.email = result.email;
    dto.role = result.role;
    dto.isVerified = result.isVerified;
    return dto;
  }

  toVerifyPasswordResponse(result: CredentialVerificationResult): VerifyPasswordResponseDto {
    const dto = new VerifyPasswordResponseDto();
    dto.valid = result.valid;
    return dto;
  }

  toCheckEmailResponse(result: AvailabilityResult): CheckEmailResponseDto {
    const dto = new CheckEmailResponseDto();
    dto.available = result.available;
    return dto;
  }

  toCheckUsernameResponse(result: AvailabilityResult): CheckUsernameResponseDto {
    const dto = new CheckUsernameResponseDto();
    dto.available = result.available;
    return dto;
  }

  toDeleteAccountResponse(result: AccountDeletionResult): DeleteAccountResponseDto {
    const dto = new DeleteAccountResponseDto();
    dto.message = result.message;
    return dto;
  }

  toOAuthLinkedAccountResponse(record: OAuthAccountRecord): OAuthLinkedAccountDto {
    const dto = new OAuthLinkedAccountDto();
    dto.oauthAccountId = record.oauthAccountId;
    dto.provider = record.provider;
    dto.providerUserId = record.providerUserId;
    dto.createdAt = record.createdAt;
    return dto;
  }

  toOAuthAccountListResponse(records: OAuthAccountRecord[]): OAuthAccountListResponseDto {
    const dto = new OAuthAccountListResponseDto();
    dto.accounts = records.map((record) => this.toOAuthLinkedAccountResponse(record));
    return dto;
  }

  toUnlinkOAuthAccountResponse(
    provider: OAuthProvider,
    message: string,
  ): UnlinkOAuthAccountResponseDto {
    const dto = new UnlinkOAuthAccountResponseDto();
    dto.provider = provider;
    dto.unlinked = true;
    dto.message = message;
    return dto;
  }

  toSessionListResponse(
    sessions: ActiveSessionResult[],
    currentSessionId: string,
  ): SessionListResponseDto {
    const dto = new SessionListResponseDto();
    dto.sessions = sessions.map((session) => {
      const item = new SessionListItemDto();
      item.sessionId = session.sessionId;
      item.deviceBrowser = session.deviceBrowser;
      item.deviceOs = session.deviceOs;
      item.deviceType = session.deviceType;
      item.ipAddress = session.ipAddress;
      item.lastActiveAt = session.lastActiveAt;
      item.isCurrentSession = session.sessionId === currentSessionId;
      return item;
    });
    return dto;
  }

  toSessionManagementResult(message: string): SessionManagementResultDto {
    const dto = new SessionManagementResultDto();
    dto.message = message;
    return dto;
  }

  toAccountSecurityResponse(metadata: AccountSecurityMetadata): AccountSecurityDto {
    const passwordAgeDays =
      metadata.lastPasswordChangedAt === null
        ? null
        : Math.max(
            0,
            Math.floor((Date.now() - Date.parse(metadata.lastPasswordChangedAt)) / MS_PER_DAY),
          );

    const dto = new AccountSecurityDto();
    dto.emailVerified = metadata.emailVerified;
    dto.activeSessionCount = metadata.activeSessionCount;
    dto.lastSuccessfulLoginAt = metadata.lastLoginAt;
    dto.lastPasswordChangeAt = metadata.lastPasswordChangedAt;
    dto.passwordAgeDays = passwordAgeDays;
    return dto;
  }
}
