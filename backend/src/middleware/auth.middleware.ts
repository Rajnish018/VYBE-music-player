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

/**
 * Authenticate requests using the Authorization Bearer token.
 *
 * Security:
 * - Accepts tokens only through the Authorization header.
 * - Never accepts access tokens from query parameters.
 * - Rejects missing, malformed, invalid, or expired tokens.
 * - Validates the token through verifyToken().
 * - Attaches the verified user ID and role to the request.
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
    // A JWT is deliberately not the source of current account authorization.
    // Loading this small projection on every protected request means blocking,
    // deletion, and role changes take effect immediately instead of waiting for
    // the seven-day access-token lifetime to elapse.
    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { role: true, status: true },
    });

    if (!user || user.status !== UserStatus.ACTIVE) {
      return res.status(401).json({
        error: 'User session is no longer active',
      });
    }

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
 * PostgreSQL immediately before this middleware runs.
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
