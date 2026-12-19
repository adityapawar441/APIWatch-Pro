import type { NextFunction, Request, Response } from 'express';
import { env } from '../configuration/env.js';
import {
  loginUser,
  logoutAllSessions,
  logoutSession,
  refreshUserSession,
  registerUser,
  requestPasswordReset,
  resetUserPassword,
  serializePublicUser,
} from '../services/authService.js';
import { listUserWorkspaces } from '../services/workspaceService.js';
import { clearRefreshTokenCookie, setRefreshTokenCookie } from '../utilities/cookies.js';
import type {
  ForgotPasswordInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
} from '../validators/authValidators.js';

function getSessionMeta(req: Request) {
  return {
    userAgent: req.get('user-agent') ?? null,
    ipAddress: req.ip ?? null,
  };
}

function readRefreshCookie(req: Request): string | undefined {
  const value = (req.cookies as Record<string, unknown> | undefined)?.[env.refreshCookieName];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export async function register(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await registerUser(req.body as RegisterInput, getSessionMeta(req));
    setRefreshTokenCookie(res, result.refreshToken, result.refreshExpiresAt);

    res.status(201).json({
      user: result.user,
      accessToken: result.accessToken,
      workspaces: result.workspaces,
    });
  } catch (error) {
    next(error);
  }
}

export async function login(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await loginUser(req.body as LoginInput, getSessionMeta(req));
    setRefreshTokenCookie(res, result.refreshToken, result.refreshExpiresAt);

    res.status(200).json({
      user: result.user,
      accessToken: result.accessToken,
      workspaces: result.workspaces,
    });
  } catch (error) {
    next(error);
  }
}

export async function refresh(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await refreshUserSession(readRefreshCookie(req), getSessionMeta(req));
    setRefreshTokenCookie(res, result.refreshToken, result.refreshExpiresAt);

    res.status(200).json({
      user: result.user,
      accessToken: result.accessToken,
      workspaces: result.workspaces,
    });
  } catch (error) {
    clearRefreshTokenCookie(res);
    next(error);
  }
}

export async function logout(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await logoutSession(readRefreshCookie(req));
    clearRefreshTokenCookie(res);

    res.status(200).json({ message: 'Signed out successfully' });
  } catch (error) {
    next(error);
  }
}

export async function logoutAll(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (req.auth) {
      await logoutAllSessions(req.auth.userId);
    }
    clearRefreshTokenCookie(res);

    res.status(200).json({ message: 'Signed out from all devices' });
  } catch (error) {
    next(error);
  }
}

export async function me(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = req.auth!.user;
    const workspaces = await listUserWorkspaces(user._id);

    res.status(200).json({
      user: serializePublicUser(user),
      workspaces,
    });
  } catch (error) {
    next(error);
  }
}

export async function forgotPassword(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const result = await requestPasswordReset(req.body as ForgotPasswordInput);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function resetPassword(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    await resetUserPassword(req.body as ResetPasswordInput);
    clearRefreshTokenCookie(res);

    res.status(200).json({
      message: 'Your password has been reset. Please sign in with your new password.',
    });
  } catch (error) {
    next(error);
  }
}
