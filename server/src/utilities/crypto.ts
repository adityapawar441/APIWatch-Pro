import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { env } from '../configuration/env.js';

const BCRYPT_ROUNDS = env.nodeEnv === 'test' ? 6 : 12;
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('apiwatch-dummy-timing-shield-value', BCRYPT_ROUNDS);

export interface AccessTokenPayload {
  sub: string;
  sid: string;
  iss: string;
  aud: string;
  iat?: number;
  exp?: number;
}

export async function hashPassword(plainPassword: string): Promise<string> {
  return bcrypt.hash(plainPassword, BCRYPT_ROUNDS);
}

export async function verifyPassword(
  plainPassword: string,
  passwordHash: string,
): Promise<boolean> {
  // Phase 2 demo seed hashes use `scrypt$...`; never throw if encountered during login.
  if (!passwordHash.startsWith('$2')) {
    await bcrypt.compare(plainPassword, DUMMY_PASSWORD_HASH);
    return false;
  }

  return bcrypt.compare(plainPassword, passwordHash);
}

/**
 * Executes a constant-cost bcrypt comparison when an email does not exist
 * to reduce timing-based account enumeration.
 */
export async function simulatePasswordCheck(plainPassword: string): Promise<void> {
  await bcrypt.compare(plainPassword, DUMMY_PASSWORD_HASH);
}

export function generateOpaqueToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

export function hashOpaqueToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function signAccessToken(userId: string, sessionId: string): string {
  return jwt.sign({ sid: sessionId }, env.jwtAccessSecret, {
    algorithm: 'HS256',
    subject: userId,
    issuer: env.jwtIssuer,
    audience: env.jwtAudience,
    expiresIn: env.accessTokenTtlSeconds,
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, env.jwtAccessSecret, {
    algorithms: ['HS256'],
    issuer: env.jwtIssuer,
    audience: env.jwtAudience,
  });

  if (
    typeof decoded === 'string' ||
    typeof decoded.sub !== 'string' ||
    typeof decoded.sid !== 'string'
  ) {
    throw new Error('Malformed access token payload');
  }

  return decoded as AccessTokenPayload;
}

export function slugify(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}
