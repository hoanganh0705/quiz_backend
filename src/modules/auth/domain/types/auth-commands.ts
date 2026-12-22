export type LoginCommand = {
  email: string;
  password: string;
  rememberMe?: boolean;
};

export type RegisterCommand = {
  username: string;
  email: string;
  password: string;
};

export type VerifyEmailCommand = {
  email: string;
  otp: string;
};

export type ResendVerificationEmailCommand = {
  email: string;
};

export type ForgotPasswordCommand = {
  email: string;
};

export type ResetPasswordCommand = {
  token: string;
  newPassword: string;
};

export type ChangePasswordCommand = {
  userId: string;
  currentPassword: string;
  newPassword: string;
};
