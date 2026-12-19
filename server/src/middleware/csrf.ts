import type { NextFunction, Request, Response } from 'express';
import { getAllowedOrigins } from '../configuration/env.js';
import { AppError } from '../utilities/appError.js';

const CSRF_HEADER_NAME = 'x-requested-with';
const CSRF_HEADER_VALUE = 'APIWatchPro';

/**
 * Explicit origin & custom-header CSRF defense for cookie-authenticated state-changing
 * endpoints (`/auth/refresh`, `/auth/logout`, `/auth/logout-all`).
 *
 * - Rejects requests whose `Origin` (or `Referer` origin) is not in the allow-list.
 * - Requires the `X-Requested-With: APIWatchPro` header when an `Origin` header is present
 *   (cross-site simple form/fetch requests cannot attach arbitrary custom headers without CORS).
 */
export function verifyCsrfProtection(req: Request, _res: Response, next: NextFunction): void {
  const allowedOrigins = getAllowedOrigins();
  const originHeader = req.get('origin');
  const refererHeader = req.get('referer');

  if (originHeader) {
    if (!allowedOrigins.includes(originHeader)) {
      next(new AppError('Cross-site request origin rejected', 403, { code: 'CSRF_ORIGIN_DENIED' }));
      return;
    }

    const customHeader = req.get(CSRF_HEADER_NAME);
    if (customHeader !== CSRF_HEADER_VALUE) {
      next(
        new AppError('Missing or invalid CSRF protection header', 403, {
          code: 'CSRF_HEADER_MISSING',
        }),
      );
      return;
    }

    next();
    return;
  }

  if (refererHeader) {
    try {
      const refererOrigin = new URL(refererHeader).origin;
      if (!allowedOrigins.includes(refererOrigin)) {
        next(
          new AppError('Cross-site request referer rejected', 403, {
            code: 'CSRF_ORIGIN_DENIED',
          }),
        );
        return;
      }
    } catch {
      next(new AppError('Invalid request referer', 403, { code: 'CSRF_ORIGIN_DENIED' }));
      return;
    }
  }

  next();
}
