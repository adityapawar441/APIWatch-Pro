import type { NextFunction, Request, Response } from 'express';
import type { ZodSchema } from 'zod';
import { AppError } from '../utilities/appError.js';

export function validateBody<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);

    if (!parsed.success) {
      const details = parsed.error.issues.map((issue) => ({
        field: issue.path.join('.') || 'body',
        message: issue.message,
      }));

      next(
        new AppError(details[0]?.message ?? 'Invalid request payload', 400, {
          code: 'VALIDATION_ERROR',
          details,
        }),
      );
      return;
    }

    req.body = parsed.data;
    next();
  };
}
