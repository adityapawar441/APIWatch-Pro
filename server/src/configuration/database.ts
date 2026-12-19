import mongoose from 'mongoose';
import type { DatabaseConnectionState, DatabaseStatus } from '../types/health.js';
import { env } from './env.js';
import { AppError } from '../utilities/appError.js';

let currentState: DatabaseConnectionState = env.mongoUri ? 'disconnected' : 'not_configured';
let configuredUri = env.mongoUri;
let listenersRegistered = false;

function registerConnectionListeners(): void {
  if (listenersRegistered) return;
  listenersRegistered = true;

  mongoose.connection.on('connecting', () => {
    currentState = 'connecting';
  });

  mongoose.connection.on('connected', () => {
    currentState = 'connected';
  });

  mongoose.connection.on('disconnected', () => {
    currentState = configuredUri ? 'disconnected' : 'not_configured';
  });

  mongoose.connection.on('error', () => {
    currentState = 'error';
  });
}

export function sanitizeMongoErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'Unknown database connection error';
  }

  // Strip any embedded credentials, connection URIs, or password query values before logging.
  return error.message
    .replace(/mongodb(?:\+srv)?:\/\/[^\s]+/gi, '[REDACTED_MONGODB_URI]')
    .replace(/(password|pwd)=[^&\s]+/gi, '$1=[REDACTED]');
}

export interface ConnectDatabaseOptions {
  uri?: string;
  serverSelectionTimeoutMS?: number;
  silent?: boolean;
}

export async function connectDatabase(
  options: ConnectDatabaseOptions = {},
): Promise<DatabaseStatus> {
  const targetUri = (options.uri ?? env.mongoUri).trim();
  configuredUri = targetUri;

  if (!targetUri) {
    currentState = 'not_configured';
    if (!options.silent) {
      console.warn(
        '[database] MONGODB_URI is not configured. Starting server without a database connection.',
      );
    }
    return getDatabaseStatus();
  }

  registerConnectionListeners();

  if (mongoose.connection.readyState === 1) {
    currentState = 'connected';
    return getDatabaseStatus();
  }

  currentState = 'connecting';

  try {
    await mongoose.connect(targetUri, {
      serverSelectionTimeoutMS: options.serverSelectionTimeoutMS ?? 5000,
    });
    currentState = 'connected';
    if (!options.silent) {
      console.log('[database] MongoDB connection established.');
    }
  } catch (error) {
    currentState = 'error';
    if (!options.silent) {
      console.error(`[database] Failed to connect to MongoDB: ${sanitizeMongoErrorMessage(error)}`);
    }
  }

  return getDatabaseStatus();
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState === 0) {
    currentState = configuredUri ? 'disconnected' : 'not_configured';
    return;
  }

  await mongoose.disconnect();
  currentState = configuredUri ? 'disconnected' : 'not_configured';
}

export function getDatabaseStatus(): DatabaseStatus {
  if (!configuredUri) {
    return { status: 'not_configured', connected: false };
  }

  const readyState = mongoose.connection.readyState;

  if (readyState === 1) {
    return { status: 'connected', connected: true };
  }

  if (readyState === 2) {
    return { status: 'connecting', connected: false };
  }

  if (currentState === 'error') {
    return { status: 'error', connected: false };
  }

  return { status: 'disconnected', connected: false };
}

/**
 * Database-backed routes should fail immediately when the service was started
 * without a usable MongoDB connection. Mongoose otherwise buffers the query and
 * reports a misleading "buffering timed out" error several seconds later.
 */
export function requireDatabaseConnection(): void {
  if (mongoose.connection.readyState !== 1) {
    throw new AppError(
      'The database is unavailable. Start MongoDB and verify MONGODB_URI, then try again.',
      503,
      { code: 'DATABASE_UNAVAILABLE' },
    );
  }
}

export function resetDatabaseStateForTests(): void {
  configuredUri = env.mongoUri;
  currentState = env.mongoUri ? 'disconnected' : 'not_configured';
}
