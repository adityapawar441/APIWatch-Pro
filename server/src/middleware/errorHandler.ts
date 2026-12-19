import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { env } from '../configuration/env.js';
import { AppError } from '../utilities/appError.js';

interface ErrorResponse {
  status: 'error';
  message: string;
  code?: string;
  details?: unknown;
  stack?: string;
}

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
}

export function errorHandler(
  err: Error | AppError,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  let statusCode = err instanceof AppError ? err.statusCode : 500;
  let message = err.message;
  let code = err instanceof AppError ? err.code : undefined;
  let details = err instanceof AppError ? err.details : undefined;
  let isOperational = err instanceof AppError && err.isOperational;

  // Handle common Mongoose errors cleanly without leaking internal database details.
  if ('type' in err && (err.type === 'entity.parse.failed' || err.type === 'entity.too.large')) {
    statusCode = err.type === 'entity.parse.failed' ? 400 : 413;
    message = statusCode === 400 ? 'Malformed request body' : 'Request body too large';
    isOperational = true;
  } else if (err instanceof mongoose.Error.CastError) {
    statusCode = 400;
    message = `Invalid identifier for "${err.path}"`;
    code = 'INVALID_ID';
    isOperational = true;
  } else if (err instanceof mongoose.Error.ValidationError) {
    statusCode = 400;
    message = 'Validation failed';
    code = 'VALIDATION_ERROR';
    details = Object.values(err.errors).map((e) => ({ field: e.path, message: e.message }));
    isOperational = true;
  } else if (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  ) {
    statusCode = 409;
    message = 'A record with that unique value already exists';
    code = 'DUPLICATE_KEY';
    isOperational = true;
  }

  if (!isOperational && env.nodeEnv === 'production') {
    message = 'Internal server error';
  }

  if (statusCode >= 500) {
    console.error(
      '[error]',
      env.nodeEnv === 'production' ? (code ?? 'INTERNAL_ERROR') : err.message,
    );
  }

  const payload: ErrorResponse = {
    status: 'error',
    message,
    ...(code ? { code } : {}),
    ...(details !== undefined ? { details } : {}),
  };

  if (env.nodeEnv === 'development' && err.stack) {
    payload.stack = err.stack;
  }

  res.status(statusCode).json(payload);
}
