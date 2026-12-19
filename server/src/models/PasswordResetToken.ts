import { Schema, model, type Document, type Model, type Types } from 'mongoose';
import { applySafeSerialization } from '../utilities/database.js';

export interface IPasswordResetToken {
  userId: Types.ObjectId;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

export type PasswordResetTokenDocument = IPasswordResetToken & Document;

const passwordResetTokenSchema = new Schema<IPasswordResetToken>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'userId is required'],
    },
    tokenHash: {
      type: String,
      required: [true, 'tokenHash is required'],
      unique: true,
      select: false,
    },
    expiresAt: {
      type: Date,
      required: [true, 'expiresAt is required'],
    },
    usedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    strict: true,
  },
);

// Invalidates prior unused tokens when a new reset request is issued.
passwordResetTokenSchema.index({ userId: 1, usedAt: 1 });

// Automatically purges expired reset tokens.
passwordResetTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

applySafeSerialization(passwordResetTokenSchema, ['tokenHash']);

export const PasswordResetTokenModel: Model<IPasswordResetToken> = model<IPasswordResetToken>(
  'PasswordResetToken',
  passwordResetTokenSchema,
);
