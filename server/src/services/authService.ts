import crypto from 'node:crypto';
import type { Types } from 'mongoose';
import { requireDatabaseConnection } from '../configuration/database.js';
import { env, getPrimaryClientUrl } from '../configuration/env.js';
import { PasswordResetTokenModel, SessionModel, UserModel, type IUser } from '../models/index.js';
import { AppError } from '../utilities/appError.js';
import {
  generateOpaqueToken,
  hashOpaqueToken,
  hashPassword,
  signAccessToken,
  simulatePasswordCheck,
  verifyPassword,
} from '../utilities/crypto.js';
import { isSmtpConfigured, sendPasswordResetEmail } from '../utilities/email.js';
import type {
  ForgotPasswordInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
} from '../validators/authValidators.js';
import { listUserWorkspaces, type WorkspaceSummary } from './workspaceService.js';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  avatar: string | null;
  accountStatus: IUser['accountStatus'];
  isEmailVerified: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SessionMeta {
  userAgent: string | null;
  ipAddress: string | null;
}

export interface IssuedAuthTokens {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  sessionId: string;
}

export interface AuthResult {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  workspaces: WorkspaceSummary[];
}

export function serializePublicUser(
  user: Pick<
    IUser,
    | 'name'
    | 'email'
    | 'avatar'
    | 'accountStatus'
    | 'isEmailVerified'
    | 'lastLoginAt'
    | 'createdAt'
    | 'updatedAt'
  > & { _id: Types.ObjectId },
): PublicUser {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    avatar: user.avatar,
    accountStatus: user.accountStatus,
    isEmailVerified: user.isEmailVerified,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function getRefreshExpiration(): Date {
  return new Date(Date.now() + env.refreshTokenTtlDays * 24 * 60 * 60 * 1000);
}

async function createSessionAndTokens(
  userId: Types.ObjectId,
  meta: SessionMeta,
  existingFamilyId?: string,
): Promise<IssuedAuthTokens> {
  const rawRefreshToken = generateOpaqueToken(32);
  const tokenHash = hashOpaqueToken(rawRefreshToken);
  const refreshExpiresAt = getRefreshExpiration();
  const familyId = existingFamilyId ?? crypto.randomUUID();

  const session = await SessionModel.create({
    userId,
    familyId,
    tokenHash,
    userAgent: meta.userAgent ? meta.userAgent.slice(0, 256) : null,
    ipAddress: meta.ipAddress ? meta.ipAddress.slice(0, 64) : null,
    expiresAt: refreshExpiresAt,
    lastUsedAt: new Date(),
  });

  const sessionId = String(session._id);
  const accessToken = signAccessToken(String(userId), sessionId);

  return {
    accessToken,
    refreshToken: rawRefreshToken,
    refreshExpiresAt,
    sessionId,
  };
}

export async function registerUser(input: RegisterInput, meta: SessionMeta): Promise<AuthResult> {
  requireDatabaseConnection();
  const normalizedEmail = input.email.trim().toLowerCase();
  const existing = await UserModel.findOne({ email: normalizedEmail }).lean();

  if (existing) {
    throw new AppError('An account with this email already exists', 409, {
      code: 'EMAIL_ALREADY_EXISTS',
    });
  }

  const passwordHash = await hashPassword(input.password);

  const user = await UserModel.create({
    name: input.name,
    email: normalizedEmail,
    passwordHash,
    accountStatus: 'active',
    isEmailVerified: false,
    lastLoginAt: new Date(),
  });

  const tokens = await createSessionAndTokens(user._id, meta);

  return {
    user: serializePublicUser(user),
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    refreshExpiresAt: tokens.refreshExpiresAt,
    workspaces: [],
  };
}

export async function loginUser(input: LoginInput, meta: SessionMeta): Promise<AuthResult> {
  requireDatabaseConnection();
  const normalizedEmail = input.email.trim().toLowerCase();
  const user = await UserModel.findOne({ email: normalizedEmail }).select('+passwordHash');

  if (!user) {
    await simulatePasswordCheck(input.password);
    throw new AppError('Invalid email or password', 401, { code: 'INVALID_CREDENTIALS' });
  }

  const passwordValid = await verifyPassword(input.password, user.passwordHash);
  if (!passwordValid) {
    throw new AppError('Invalid email or password', 401, { code: 'INVALID_CREDENTIALS' });
  }

  if (user.accountStatus !== 'active') {
    throw new AppError('Your account is currently disabled or unavailable', 403, {
      code: 'ACCOUNT_DISABLED',
    });
  }

  user.lastLoginAt = new Date();
  await user.save();

  const tokens = await createSessionAndTokens(user._id, meta);
  const workspaces = await listUserWorkspaces(user._id);

  return {
    user: serializePublicUser(user),
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    refreshExpiresAt: tokens.refreshExpiresAt,
    workspaces,
  };
}

export async function refreshUserSession(
  rawRefreshToken: string | undefined,
  meta: SessionMeta,
): Promise<AuthResult> {
  if (!rawRefreshToken) {
    throw new AppError('Refresh token is required', 401, { code: 'REFRESH_REQUIRED' });
  }

  const tokenHash = hashOpaqueToken(rawRefreshToken);
  const session = await SessionModel.findOne({ tokenHash }).select('+tokenHash');

  if (!session) {
    throw new AppError('Invalid refresh token', 401, { code: 'REFRESH_INVALID' });
  }

  // Reuse detection: if a rotated (or already compromised) token is presented again,
  // revoke the entire token family immediately to neutralize stolen tokens.
  if (session.revokedAt !== null) {
    if (session.revokeReason === 'rotated' || session.revokeReason === 'reuse_detected') {
      await SessionModel.updateMany(
        { familyId: session.familyId, revokedAt: null },
        { $set: { revokedAt: new Date(), revokeReason: 'reuse_detected' } },
      );
      console.warn(
        `[security] Refresh token reuse detected for session family ${session.familyId}.`,
      );
      throw new AppError('Session revoked due to security anomaly. Please sign in again.', 401, {
        code: 'TOKEN_REUSE_DETECTED',
      });
    }

    throw new AppError('Session has been revoked. Please sign in again.', 401, {
      code: 'SESSION_REVOKED',
    });
  }

  if (session.expiresAt.getTime() <= Date.now()) {
    session.revokedAt = new Date();
    session.revokeReason = 'logout';
    await session.save();
    throw new AppError('Session expired. Please sign in again.', 401, {
      code: 'SESSION_EXPIRED',
    });
  }

  const user = await UserModel.findById(session.userId);
  if (!user || user.accountStatus !== 'active') {
    session.revokedAt = new Date();
    session.revokeReason = 'account_disabled';
    await session.save();
    throw new AppError('Account is unavailable. Please sign in again.', 401, {
      code: 'ACCOUNT_DISABLED',
    });
  }

  // Atomically mark the old session as rotated before issuing a replacement so concurrent
  // refreshes presenting the same token cannot both succeed.
  const rotated = await SessionModel.findOneAndUpdate(
    { _id: session._id, revokedAt: null },
    { $set: { revokedAt: new Date(), revokeReason: 'rotated', lastUsedAt: new Date() } },
    { new: true },
  );

  if (!rotated) {
    await SessionModel.updateMany(
      { familyId: session.familyId, revokedAt: null },
      { $set: { revokedAt: new Date(), revokeReason: 'reuse_detected' } },
    );
    throw new AppError(
      'Session revoked due to concurrent token reuse. Please sign in again.',
      401,
      {
        code: 'TOKEN_REUSE_DETECTED',
      },
    );
  }

  const tokens = await createSessionAndTokens(user._id, meta, session.familyId);
  await SessionModel.updateOne(
    { _id: rotated._id },
    { $set: { replacedBySessionId: tokens.sessionId } },
  );

  const workspaces = await listUserWorkspaces(user._id);

  return {
    user: serializePublicUser(user),
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    refreshExpiresAt: tokens.refreshExpiresAt,
    workspaces,
  };
}

export async function logoutSession(rawRefreshToken: string | undefined): Promise<void> {
  if (!rawRefreshToken) {
    return;
  }

  const tokenHash = hashOpaqueToken(rawRefreshToken);
  await SessionModel.updateOne(
    { tokenHash, revokedAt: null },
    { $set: { revokedAt: new Date(), revokeReason: 'logout' } },
  );
}

export async function logoutAllSessions(userId: string): Promise<void> {
  await SessionModel.updateMany(
    { userId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokeReason: 'logout_all' } },
  );
}

export interface ForgotPasswordResult {
  message: string;
}

export async function requestPasswordReset(
  input: ForgotPasswordInput,
): Promise<ForgotPasswordResult> {
  // Never pretend reset emails were sent when SMTP is unconfigured.
  if (!isSmtpConfigured()) {
    throw new AppError(
      'Password reset email service is not configured on this server. Please contact an administrator.',
      503,
      { code: 'EMAIL_SERVICE_UNAVAILABLE' },
    );
  }

  const genericResponse: ForgotPasswordResult = {
    message: 'If an account exists for that email address, a password reset link has been sent.',
  };

  const normalizedEmail = input.email.trim().toLowerCase();
  const user = await UserModel.findOne({ email: normalizedEmail });

  if (!user || user.accountStatus !== 'active') {
    return genericResponse;
  }

  // Invalidate any previously issued unused reset tokens for this user.
  await PasswordResetTokenModel.updateMany(
    { userId: user._id, usedAt: null },
    { $set: { usedAt: new Date() } },
  );

  const rawResetToken = generateOpaqueToken(32);
  const tokenHash = hashOpaqueToken(rawResetToken);
  const expiresAt = new Date(Date.now() + env.passwordResetTokenTtlMinutes * 60 * 1000);

  await PasswordResetTokenModel.create({
    userId: user._id,
    tokenHash,
    expiresAt,
  });

  const resetUrl = `${getPrimaryClientUrl().replace(/\/+$/, '')}/reset-password?token=${encodeURIComponent(rawResetToken)}`;

  const delivery = await sendPasswordResetEmail({
    to: user.email,
    name: user.name,
    resetUrl,
    expiresInMinutes: env.passwordResetTokenTtlMinutes,
  });

  if (!delivery.sent) {
    // Roll back the token if delivery failed so the user can retry cleanly without false claims.
    await PasswordResetTokenModel.deleteOne({ tokenHash });
    throw new AppError(
      'Unable to deliver password reset email at this time. Please try again later.',
      502,
      { code: 'EMAIL_DELIVERY_FAILED' },
    );
  }

  return genericResponse;
}

export async function resetUserPassword(input: ResetPasswordInput): Promise<void> {
  const tokenHash = hashOpaqueToken(input.token);
  const now = new Date();

  // Atomically consume the token to guarantee single-use semantics.
  const resetDoc = await PasswordResetTokenModel.findOneAndUpdate(
    {
      tokenHash,
      usedAt: null,
      expiresAt: { $gt: now },
    },
    { $set: { usedAt: now } },
    { new: true },
  );

  if (!resetDoc) {
    throw new AppError('This password reset link is invalid or has expired.', 400, {
      code: 'RESET_TOKEN_INVALID',
    });
  }

  const user = await UserModel.findById(resetDoc.userId);
  if (!user || user.accountStatus !== 'active') {
    throw new AppError('Account is unavailable for password reset.', 400, {
      code: 'RESET_TOKEN_INVALID',
    });
  }

  user.passwordHash = await hashPassword(input.password);
  await user.save();

  // Revoke all active sessions so existing tokens cannot survive a password reset.
  await SessionModel.updateMany(
    { userId: user._id, revokedAt: null },
    { $set: { revokedAt: now, revokeReason: 'password_reset' } },
  );
}
