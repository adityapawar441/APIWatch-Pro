import { Schema, model, type Document, type Model } from 'mongoose';
import { applySafeSerialization, EMAIL_PATTERN, isValidHttpUrl } from '../utilities/database.js';

export const ACCOUNT_STATUSES = ['active', 'suspended', 'pending', 'deactivated'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export interface IUser {
  name: string;
  email: string;
  passwordHash: string;
  avatar: string | null;
  accountStatus: AccountStatus;
  isEmailVerified: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type UserDocument = IUser & Document;

const userSchema = new Schema<IUser>(
  {
    name: {
      type: String,
      required: [true, 'User name is required'],
      trim: true,
      minlength: [2, 'User name must be at least 2 characters'],
      maxlength: [100, 'User name must not exceed 100 characters'],
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true, // Creates the unique normalized email index for authentication lookups
      trim: true,
      lowercase: true,
      maxlength: [254, 'Email must not exceed 254 characters'],
      validate: {
        validator: (value: string) => EMAIL_PATTERN.test(value),
        message: 'Email must be a valid email address',
      },
    },
    passwordHash: {
      type: String,
      required: [true, 'Password hash is required'],
      select: false, // Excluded from normal queries by default
    },
    avatar: {
      type: String,
      default: null,
      trim: true,
      validate: {
        validator: (value: string | null) => value === null || isValidHttpUrl(value),
        message: 'Avatar must be a valid HTTP/HTTPS URL',
      },
    },
    accountStatus: {
      type: String,
      enum: {
        values: ACCOUNT_STATUSES,
        message: 'Invalid account status: {VALUE}',
      },
      default: 'active',
    },
    isEmailVerified: {
      type: Boolean,
      default: false,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    strict: true,
  },
);

userSchema.pre('validate', function normalizeEmail(next) {
  if (typeof this.email === 'string') {
    this.email = this.email.trim().toLowerCase();
  }
  next();
});

applySafeSerialization(userSchema, ['passwordHash']);

export const UserModel: Model<IUser> = model<IUser>('User', userSchema);
