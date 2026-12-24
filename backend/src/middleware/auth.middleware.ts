import {
  Request,
  Response,
  NextFunction,
} from 'express';

import { Role, UserStatus } from '@prisma/client';

import { verifyToken } from '../utils/auth';
import { prisma } from '../config/db';

/**
 * Authenticated request type.
 */
export interface AuthRequest extends Request {
  user?: {
    id: string;
    role: Role;
  };
}

interface CachedUserAuth {
  role: Role;
  status: UserStatus;
  expiresAt: number;
}

const USER_AUTH_CACHE_TTL_MS = 45 * 1000;
const USER_AUTH_CACHE_MAX = 500;
const userAuthCache = new Map<string, CachedUserAuth>();

function getCachedUserAuth(userId: string): CachedUserAuth | null {
  const entry = userAuthCache.get(userId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    userAuthCache.delete(userId);
    return null;
  }
  userAuthCache.delete(userId);
  userAuthCache.set(userId, entry);
  return entry;
}

function setCachedUserAuth(userId: string, role: Role, status: UserStatus): void {
  if (status !== UserStatus.ACTIVE) {
    userAuthCache.delete(userId);
    return;
  }
  if (userAuthCache.has(userId)) {
    userAuthCache.delete(userId);
  } else if (userAuthCache.size >= USER_AUTH_CACHE_MAX) {
    const oldest = userAuthCache.keys().next().value;
    if (oldest !== undefined) {
      userAuthCache.delete(oldest);
    }
  }
  userAuthCache.set(userId, {
    role,
    status,
    expiresAt: Date.now() + USER_AUTH_CACHE_TTL_MS,
  });
}

export function invalidateUserAuthCache(userId?: string): void {
  if (userId) {
    userAuthCache.delete(userId);
  } else {
    userAuthCache.clear();
  }
}

/**
 * Authenticate requests using the Authorization Bearer token.
 *
 * Security:
 * - Accepts tokens only through the Authorization header.
 * - Never accepts access tokens from query parameters.
 * - Rejects missing, malformed, invalid, or expired tokens.
 * - Validates the token through verifyToken() on every request.
 * - Verifies active user status and current role against PostgreSQL with a
 *   short 45s bounded cache to avoid redundant cross-region round-trips.
 */
export async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void | Response> {
  const authReq = req as AuthRequest;
  const authHeader = req.headers.authorization;

  if (
    typeof authHeader !== 'string' ||
    !authHeader.startsWith('Bearer ')
  ) {
    return res.status(401).json({
      error: 'Authorization token missing or invalid',
    });
  }

  const token = authHeader.slice('Bearer '.length).trim();

  if (!token) {
    return res.status(401).json({
      error: 'Authorization token missing or invalid',
    });
  }

  const payload = verifyToken(token);

  if (
    !payload ||
    typeof payload.userId !== 'string' ||
    payload.userId.length === 0 ||
    typeof payload.role !== 'string' ||
    !Object.values(Role).includes(payload.role as Role)
  ) {
    return res.status(401).json({
      error: 'Token is invalid or expired',
    });
  }

  try {
    const cached = getCachedUserAuth(payload.userId);
    if (cached && cached.status === UserStatus.ACTIVE) {
      authReq.user = {
        id: payload.userId,
        role: cached.role,
      };
      return next();
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { role: true, status: true },
    });

    if (!user || user.status !== UserStatus.ACTIVE) {
      invalidateUserAuthCache(payload.userId);
      return res.status(401).json({
        error: 'User session is no longer active',
      });
    }

    setCachedUserAuth(payload.userId, user.role, user.status);

    authReq.user = {
      id: payload.userId,
      role: user.role,
    };

    return next();
  } catch (error: unknown) {
    return next(error);
  }
}

/**
 * Allow access only to users whose current database role is ADMIN or
 * SUPER_ADMIN.
 *
 * The role claim in the JWT is not treated as the source of current
 * authorization. authenticate() loads the user's current role from
 * PostgreSQL (with a short bounded cache) immediately before this middleware.
 *
 * Apply after authenticate:
 *
 * router.use(authenticate, requireAdmin);
 */
export async function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void | Response> {
  const authReq = req as AuthRequest;

  try {
    if (!authReq.user) {
      return res.status(401).json({
        error: 'Authentication required',
      });
    }

    // authenticate() has already loaded the current database role. Avoiding a
    // second query here keeps privileged requests from unnecessarily consuming
    // another Prisma pool slot.
    if (
      authReq.user.role !== Role.ADMIN &&
      authReq.user.role !== Role.SUPER_ADMIN
    ) {
      return res.status(403).json({
        error: 'Access denied: Admin privileges required',
      });
    }

    return next();
  } catch (error: unknown) {
    return next(error);
  }
}
