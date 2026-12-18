import { Request, Response } from 'express';
import { Prisma, Role, UserStatus } from '@prisma/client';
import { prisma } from '../config/db';
import {
  comparePassword,
  generateToken,
  hashPassword,
  verifyToken,
} from '../utils/auth';

/**
 * Email format validation.
 */
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Shared password limits.
 */
const MIN_PASSWORD_LENGTH = 6;
const MAX_PASSWORD_LENGTH = 128;

/**
 * Normalize and validate email input.
 */
function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const email = value.trim().toLowerCase();

  if (!email || email.length > 254 || !EMAIL_REGEX.test(email)) {
    return null;
  }

  return email;
}

/**
 * GET /api/auth/me
 *
 * Returns the currently authenticated user.
 * Requires the authenticate middleware.
 */
export const getCurrentUser = async (
  req: Request,
  res: Response,
): Promise<Response> => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({
        error: 'Authentication required',
      });
    }

    const user = await prisma.user.findUnique({
      where: {
        id: req.user.id,
      },
      select: {
        id: true,
        email: true,
        role: true,
      },
    });

    if (!user) {
      return res.status(401).json({
        error: 'User session is no longer valid',
      });
    }

    return res.status(200).json({
      user,
    });
  } catch (error: unknown) {
    console.error('Fetch current user error:', error);

    return res.status(500).json({
      error: 'Unable to verify the current session',
    });
  }
};

/**
 * POST /api/auth/register
 *
 * Public registration always creates a normal USER.
 *
 * IMPORTANT:
 * Never promote a public registration to ADMIN based on the
 * number of users in the database or a role supplied by the client.
 *
 * Administrator accounts must be provisioned separately through
 * a trusted administrative process.
 */
export const register = async (
  req: Request,
  res: Response,
): Promise<Response> => {
  try {
    const body = req.body ?? {};
    const { email, password } = body;

    const normalizedEmail = normalizeEmail(email);

    if (
      !normalizedEmail ||
      typeof password !== 'string' ||
      password.length < MIN_PASSWORD_LENGTH ||
      password.length > MAX_PASSWORD_LENGTH
    ) {
      return res.status(422).json({
        error:
          'A valid email and password between 6 and 128 characters are required',
      });
    }

    const passwordHash = await hashPassword(password);

    const user = await prisma.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,

        // Security requirement: public registration is always USER.
        role: Role.USER,
      },
      select: {
        id: true,
        email: true,
        role: true,
      },
    });

    const token = generateToken({
      userId: user.id,
      role: user.role,
    });

    return res.status(201).json({
      message: 'Registration successful',
      token,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error: unknown) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return res.status(409).json({
        error: 'Email is already registered',
      });
    }

    console.error('Registration error:', error);

    return res.status(500).json({
      error: 'Internal server error during registration',
    });
  }
};

/**
 * POST /api/auth/login
 *
 * Authenticates a user using email and password.
 */
export const login = async (
  req: Request,
  res: Response,
): Promise<Response> => {
  try {
    const body = req.body ?? {};
    const { email, password } = body;

    const normalizedEmail = normalizeEmail(email);

    if (
      !normalizedEmail ||
      typeof password !== 'string' ||
      password.length < MIN_PASSWORD_LENGTH ||
      password.length > MAX_PASSWORD_LENGTH
    ) {
      return res.status(422).json({
        error: 'Enter a valid email and password.',
      });
    }

    const user = await prisma.user.findUnique({
      where: {
        email: normalizedEmail,
      },
    });

    if (!user || user.status !== UserStatus.ACTIVE) {
      return res.status(401).json({
        error: 'Invalid email or password',
      });
    }

    const passwordMatches = await comparePassword(
      password,
      user.passwordHash,
    );

    if (!passwordMatches) {
      return res.status(401).json({
        error: 'Invalid email or password',
      });
    }

    const token = generateToken({
      userId: user.id,
      role: user.role,
    });

    return res.status(200).json({
      message: 'Login successful',
      token,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error: unknown) {
    console.error('Login error:', error);

    return res.status(500).json({
      error: 'Internal server error during login',
    });
  }
};

/**
 * POST /api/auth/refresh
 *
 * Renews an access token after verifying the existing token.
 *
 * This is stateless JWT renewal, not refresh-token rotation.
 * The current user and role are reloaded from the database.
 *
 * IMPORTANT:
 * verifyToken() must validate the JWT signature and expiration
 * and return a validated payload or null.
 */
export const refreshToken = async (
  req: Request,
  res: Response,
): Promise<Response> => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader?.startsWith('Bearer ')) {
      return res.status(401).json({
        error: 'Authorization header missing or invalid',
      });
    }

    const token = authHeader.slice('Bearer '.length).trim();

    if (!token) {
      return res.status(401).json({
        error: 'Authorization header missing or invalid',
      });
    }

    const decoded = verifyToken(token);

    if (
      !decoded ||
      typeof decoded.userId !== 'string' ||
      decoded.userId.length === 0
    ) {
      return res.status(401).json({
        error: 'Invalid or expired token',
      });
    }

    // Never trust an old token's role as the source of current authority.
    const user = await prisma.user.findUnique({
      where: {
        id: decoded.userId,
      },
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
      },
    });

    if (!user || user.status !== UserStatus.ACTIVE) {
      return res.status(401).json({
        error: 'User no longer exists',
      });
    }

    const newToken = generateToken({
      userId: user.id,
      role: user.role,
    });

    return res.status(200).json({
      message: 'Token refreshed successfully',
      token: newToken,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error: unknown) {
    console.error('Token refresh error:', error);

    return res.status(500).json({
      error: 'Internal server error during token refresh',
    });
  }
};

/**
 * POST /api/auth/logout
 *
 * Stateless JWT logout.
 *
 * The client must discard its token after logout.
 * This endpoint alone does not revoke a previously issued JWT.
 */
export const logout = (
  _req: Request,
  res: Response,
): Response => {
  return res.status(200).json({
    message: 'Logged out successfully',
  });
};
