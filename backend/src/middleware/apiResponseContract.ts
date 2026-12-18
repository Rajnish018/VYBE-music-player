import type { RequestHandler, Response } from 'express';

function isResponseObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export const standardizeErrorResponses: RequestHandler = (
  _req,
  res,
  next,
) => {
  const originalJson = res.json;

  res.json = function addErrorContract(body?: unknown): Response {
    if (res.statusCode < 400 || !isResponseObject(body)) {
      return originalJson.call(res, body);
    }

    const requestId = res.getHeader('X-Request-ID');
    const explicitCode =
      typeof body.code === 'string' &&
      /^[A-Z0-9_]{1,64}$/.test(body.code)
        ? body.code
        : typeof body.error === 'string' &&
            /^[A-Z0-9_]{1,64}$/.test(body.error)
          ? body.error
          : undefined;

    return originalJson.call(res, {
      ...body,
      code: explicitCode ?? `HTTP_${res.statusCode}`,
      ...(requestId === undefined ? {} : { requestId }),
    });
  };

  next();
};
