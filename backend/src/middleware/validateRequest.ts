import type { RequestHandler } from 'express';

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH']);

export const validateObjectBody: RequestHandler = (
  req,
  res,
  next,
) => {
  if (
    !BODY_METHODS.has(req.method) ||
    req.body === undefined
  ) {
    next();
    return;
  }

  if (
    req.body === null ||
    typeof req.body !== 'object' ||
    Array.isArray(req.body)
  ) {
    res.status(400).json({
      error: 'INVALID_BODY',
      message: 'Request body must be an object.',
      requestId: res.getHeader('X-Request-ID'),
    });
    return;
  }

  next();
};
