import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { env } from '../configuration/env.js';

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.nodeEnv === 'test' ? 500 : env.authRateLimitMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    status: 'error',
    code: 'RATE_LIMITED',
    message: 'Too many authentication attempts. Please try again later.',
  },
});

export const passwordResetRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.nodeEnv === 'test' ? 500 : Math.min(10, env.authRateLimitMax),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    status: 'error',
    code: 'RATE_LIMITED',
    message: 'Too many password reset requests. Please try again later.',
  },
});

export const manualCheckUserRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: env.nodeEnv === 'test' ? 500 : env.manualCheckRateLimitMax,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `user:${req.auth?.userId ?? ipKeyGenerator(req.ip ?? '127.0.0.1')}`,
  message: {
    status: 'error',
    code: 'RATE_LIMITED',
    message: 'Manual check rate limit exceeded for your account. Please wait a moment.',
  },
});

export const manualCheckWorkspaceRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: env.nodeEnv === 'test' ? 500 : env.manualCheckRateLimitMax * 2,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) =>
    `ws:${req.workspaceContext?.workspaceId ?? ipKeyGenerator(req.ip ?? '127.0.0.1')}`,
  message: {
    status: 'error',
    code: 'RATE_LIMITED',
    message: 'Manual check rate limit exceeded for this workspace. Please wait a moment.',
  },
});
