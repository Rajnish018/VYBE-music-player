import type { NextFunction, Request, Response } from 'express';

export function securityHeaders(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const isApiRoute =
    req.path === '/api' ||
    req.path.startsWith('/api/') ||
    req.path.startsWith('/health') ||
    req.path.startsWith('/uploads/');

  res.setHeader(
    'Referrer-Policy',
    isApiRoute ? 'no-referrer' : 'strict-origin-when-cross-origin',
  );

  if (isApiRoute) {
    res.setHeader('X-Frame-Options', 'DENY');
    // The API serves JSON and media, not executable documents.
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
  }

  if (process.env.NODE_ENV === 'production' && req.secure) {
    res.setHeader(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains',
    );
  }

  next();
}
