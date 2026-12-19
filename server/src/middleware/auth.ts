import type { NextFunction, Request, Response } from 'express';
import { SessionModel, UserModel } from '../models/index.js';
import { AppError } from '../utilities/appError.js';
import { verifyAccessToken } from '../utilities/crypto.js';
import { isValidObjectId } from '../utilities/database.js';

export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const authHeader = req.get('authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) {
      throw new AppError('Authentication required', 401, { code: 'AUTH_REQUIRED' });
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new AppError('Authentication required', 401, { code: 'AUTH_REQUIRED' });
    }

    let payload;
    try {
      payload = verifyAccessToken(token);
    } catch (error) {
      const isExpired = error instanceof Error && error.name === 'TokenExpiredError';
      throw new AppError(isExpired ? 'Access token has expired' : 'Invalid access token', 401, {
        code: isExpired ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID',
      });
    }

    if (!isValidObjectId(payload.sub) || !isValidObjectId(payload.sid)) {
      throw new AppError('Invalid access token claims', 401, { code: 'TOKEN_INVALID' });
    }

    const session = await SessionModel.findOne({
      _id: payload.sid,
      userId: payload.sub,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    }).lean();

    if (!session) {
      throw new AppError('Session is expired or has been revoked', 401, {
        code: 'SESSION_INVALID',
      });
    }

    const user = await UserModel.findById(payload.sub);
    if (!user) {
      throw new AppError('Authenticated account no longer exists', 401, { code: 'AUTH_INVALID' });
    }

    if (user.accountStatus !== 'active') {
      throw new AppError('Your account is not active', 403, { code: 'ACCOUNT_DISABLED' });
    }

    req.auth = {
      userId: String(user._id),
      sessionId: String(session._id),
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        avatar: user.avatar,
        accountStatus: user.accountStatus,
        isEmailVerified: user.isEmailVerified,
        lastLoginAt: user.lastLoginAt,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
    };

    next();
  } catch (error) {
    next(error);
  }
}
