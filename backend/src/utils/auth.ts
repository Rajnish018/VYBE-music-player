import bcrypt from 'bcryptjs';
import jwt, { type JwtPayload, type SignOptions } from 'jsonwebtoken';

import { Role } from '@prisma/client';

const JWT_ALGORITHM: jwt.Algorithm = 'HS256';
const JWT_EXPIRES_IN: SignOptions['expiresIn'] = '7d';

const PLAYBACK_TICKET_EXPIRES_IN: SignOptions['expiresIn'] = '10m';
export const PLAYBACK_TICKET_EXPIRES_SECONDS = 10 * 60;

const JWT_ISSUER = 'mega-music-api';
const PLAYBACK_TICKET_AUDIENCE = 'audio-stream';

const MIN_PASSWORD_LENGTH = 6;
const MAX_PASSWORD_LENGTH = 128;

/**
 * Retrieve the main JWT secret.
 *
 * Production must explicitly configure JWT_SECRET.
 * The development fallback must never be used in production.
 */
function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();

  if (secret) {
    if (secret.length < 32) {
      throw new Error(
        'JWT_SECRET must contain at least 32 characters.',
      );
    }

    return secret;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'JWT_SECRET must be configured in production.',
    );
  }

  return 'development-only-secret-change-me';
}

/**
 * Retrieve the separate playback-ticket secret.
 *
 * Using a separate secret prevents an audio playback ticket
 * from being interchangeable with an access token.
 */
function getPlaybackTicketSecret(): string {
  const secret = process.env.PLAYBACK_TICKET_SECRET?.trim();

  if (secret) {
    if (secret.length < 32) {
      throw new Error(
        'PLAYBACK_TICKET_SECRET must contain at least 32 characters.',
      );
    }

    return secret;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'PLAYBACK_TICKET_SECRET must be configured in production.',
    );
  }

  return 'development-only-playback-ticket-secret-change-me';
}

/**
 * Validate a password before hashing or comparison.
 */
function isValidPasswordInput(password: unknown): password is string {
  return (
    typeof password === 'string' &&
    password.length >= MIN_PASSWORD_LENGTH &&
    password.length <= MAX_PASSWORD_LENGTH
  );
}

/**
 * Hash a password using bcrypt.
 */
export async function hashPassword(
  password: string,
): Promise<string> {
  if (!isValidPasswordInput(password)) {
    throw new Error(
      `Password must contain between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`,
    );
  }

  const salt = await bcrypt.genSalt(10);

  return bcrypt.hash(password, salt);
}

/**
 * Compare a supplied password with a stored bcrypt hash.
 *
 * Returns false for invalid inputs instead of propagating
 * malformed-hash errors to the caller.
 */
export async function comparePassword(
  password: string,
  hash: string,
): Promise<boolean> {
  if (
    typeof password !== 'string' ||
    password.length < MIN_PASSWORD_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH ||
    typeof hash !== 'string' ||
    hash.length === 0
  ) {
    return false;
  }

  try {
    return await bcrypt.compare(password, hash);
  } catch {
    return false;
  }
}

/**
 * Generate a signed access token.
 */
export function generateToken(payload: {
  userId: string;
  role: Role | string;
}): string {
  if (
    typeof payload.userId !== 'string' ||
    payload.userId.length === 0 ||
    typeof payload.role !== 'string' ||
    payload.role.length === 0
  ) {
    throw new Error('Invalid access-token payload.');
  }

  return jwt.sign(
    {
      userId: payload.userId,
      role: payload.role,
    },
    getJwtSecret(),
    {
      algorithm: JWT_ALGORITHM,
      expiresIn: JWT_EXPIRES_IN,
      issuer: JWT_ISSUER,
    },
  );
}

/**
 * Verify an access token.
 *
 * Checks:
 * - JWT signature
 * - Expiration
 * - Expected signing algorithm
 * - Issuer
 * - Required application payload fields
 * - Valid Prisma role
 *
 * Returns null when verification fails.
 */
export function verifyToken(
  token: string,
): { userId: string; role: Role } | null {
  if (typeof token !== 'string' || token.length === 0) {
    return null;
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: [JWT_ALGORITHM],
      issuer: JWT_ISSUER,
    });

    if (
      typeof decoded === 'string' ||
      !decoded ||
      typeof decoded.userId !== 'string' ||
      decoded.userId.length === 0 ||
      typeof decoded.role !== 'string' ||
      !Object.values(Role).includes(decoded.role as Role)
    ) {
      return null;
    }

    return {
      userId: decoded.userId,
      role: decoded.role as Role,
    };
  } catch {
    return null;
  }
}

/**
 * Audio playback ticket payload.
 */
interface PlaybackTicketPayload {
  userId: string;
  trackId: string;
}

interface VerifiedPlaybackTicketPayload extends PlaybackTicketPayload {
  issuedAt: number;
}

/**
 * Generate a short-lived ticket for audio playback.
 *
 * Tickets are restricted to the audio-stream audience and
 * cannot be used as normal access tokens.
 */
export function generatePlaybackTicket(
  payload: PlaybackTicketPayload,
): string {
  if (
    typeof payload.userId !== 'string' ||
    payload.userId.length === 0 ||
    typeof payload.trackId !== 'string' ||
    payload.trackId.length === 0
  ) {
    throw new Error('Invalid playback-ticket payload.');
  }

  const issuedAt = Math.floor(Date.now() / 1000);

  return jwt.sign(
    {
      userId: payload.userId,
      trackId: payload.trackId,
      purpose: 'audio-playback',
      issuedAt,
      iat: issuedAt,
    },
    getPlaybackTicketSecret(),
    {
      algorithm: JWT_ALGORITHM,
      expiresIn: PLAYBACK_TICKET_EXPIRES_IN,
      issuer: JWT_ISSUER,
      audience: PLAYBACK_TICKET_AUDIENCE,
    },
  );
}

/**
 * Verify an audio playback ticket.
 *
 * A ticket is accepted only if its signature, expiry,
 * algorithm, issuer, audience, purpose, and payload are valid.
 */
export function verifyPlaybackTicket(
  ticket: string,
): VerifiedPlaybackTicketPayload | null {
  if (typeof ticket !== 'string' || ticket.length === 0) {
    return null;
  }

  try {
    const decoded = jwt.verify(
      ticket,
      getPlaybackTicketSecret(),
      {
        algorithms: [JWT_ALGORITHM],
        issuer: JWT_ISSUER,
        audience: PLAYBACK_TICKET_AUDIENCE,
      },
    );

    if (
      typeof decoded === 'string' ||
      !decoded ||
      decoded.purpose !== 'audio-playback' ||
      typeof decoded.userId !== 'string' ||
      decoded.userId.length === 0 ||
      typeof decoded.trackId !== 'string' ||
      decoded.trackId.length === 0 ||
      typeof decoded.issuedAt !== 'number' ||
      typeof decoded.iat !== 'number' ||
      decoded.issuedAt !== decoded.iat ||
      typeof decoded.exp !== 'number' ||
      decoded.exp <= decoded.iat ||
      decoded.exp - decoded.iat > PLAYBACK_TICKET_EXPIRES_SECONDS
    ) {
      return null;
    }

    return {
      userId: decoded.userId,
      trackId: decoded.trackId,
      issuedAt: decoded.issuedAt,
    };
  } catch {
    return null;
  }
}