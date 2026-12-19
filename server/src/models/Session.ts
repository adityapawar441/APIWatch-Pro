import { Schema, model, type Document, type Model, type Types } from 'mongoose';
import { applySafeSerialization } from '../utilities/database.js';

export const SESSION_REVOKE_REASONS = [
  'rotated',
  'logout',
  'logout_all',
  'password_reset',
  'reuse_detected',
  'account_disabled',
] as const;
export type SessionRevokeReason = (typeof SESSION_REVOKE_REASONS)[number];

export interface ISession {
  userId: Types.ObjectId;
  familyId: string;
  tokenHash: string;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: Date;
  lastUsedAt: Date;
  revokedAt: Date | null;
  revokeReason: SessionRevokeReason | null;
  replacedBySessionId: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

export type SessionDocument = ISession & Document;

const sessionSchema = new Schema<ISession>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'userId is required'],
    },
    familyId: {
      type: String,
      required: [true, 'familyId is required'],
      trim: true,
      maxlength: 128,
    },
    tokenHash: {
      type: String,
      required: [true, 'tokenHash is required'],
      unique: true, // Fast lookup & prevents duplicate stored token digests
      select: false,
    },
    userAgent: {
      type: String,
      default: null,
      maxlength: 256,
    },
    ipAddress: {
      type: String,
      default: null,
      maxlength: 64,
    },
    expiresAt: {
      type: Date,
      required: [true, 'expiresAt is required'],
    },
    lastUsedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    revokeReason: {
      type: String,
      enum: {
        values: SESSION_REVOKE_REASONS,
        message: 'Invalid revoke reason: {VALUE}',
      },
      default: null,
    },
    replacedBySessionId: {
      type: Schema.Types.ObjectId,
      ref: 'Session',
      default: null,
    },
  },
  {
    timestamps: true,
    strict: true,
  },
);

// Supports listing/revoking all active sessions for a user.
sessionSchema.index({ userId: 1, revokedAt: 1 });

// Supports revoking an entire token family upon refresh token reuse detection.
sessionSchema.index({ familyId: 1 });

// Automatically cleans up expired sessions once past `expiresAt`.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

applySafeSerialization(sessionSchema, ['tokenHash']);

export const SessionModel: Model<ISession> = model<ISession>('Session', sessionSchema);
