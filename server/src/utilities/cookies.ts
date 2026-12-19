import type { CookieOptions, Response } from 'express';
import { env } from '../configuration/env.js';

function getBaseCookieOptions(): CookieOptions {
  const isProduction = env.nodeEnv === 'production';

  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'strict' : 'lax',
    path: '/api/v1/auth',
    ...(env.cookieDomain ? { domain: env.cookieDomain } : {}),
  };
}

export function setRefreshTokenCookie(res: Response, rawToken: string, expiresAt: Date): void {
  res.cookie(env.refreshCookieName, rawToken, {
    ...getBaseCookieOptions(),
    expires: expiresAt,
  });
}

export function clearRefreshTokenCookie(res: Response): void {
  res.clearCookie(env.refreshCookieName, getBaseCookieOptions());
}
