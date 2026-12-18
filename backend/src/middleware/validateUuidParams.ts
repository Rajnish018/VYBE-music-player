import type {
  RequestParamHandler,
  Router,
} from 'express';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LEGACY_ARTIST_ID_PATTERN = /^[0-9a-f]{32}$/;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

// Migration 7 created existing artist IDs using lowercase MD5 hex strings.
// Keep these as exact database identifiers; do not reformat them into UUIDs.
export function isArtistId(value: unknown): value is string {
  return isUuid(value) || (typeof value === 'string' && LEGACY_ARTIST_ID_PATTERN.test(value));
}

export function validateArtistParam(paramName: string): RequestParamHandler {
  return (_req, res, next, value) => {
    if (!isArtistId(value)) {
      return res.status(400).json({
        error: `Invalid ${paramName}.`,
        code: 'INVALID_IDENTIFIER',
        requestId: res.getHeader('X-Request-ID'),
      });
    }
    return next();
  };
}

export function validateUuidParam(
  paramName: string,
): RequestParamHandler {
  return (_req, res, next, value) => {
    if (!isUuid(value)) {
      return res.status(400).json({
        error: `Invalid ${paramName}.`,
        code: 'INVALID_IDENTIFIER',
        requestId: res.getHeader('X-Request-ID'),
      });
    }

    return next();
  };
}

export function registerUuidParams(
  router: Router,
  paramNames: readonly string[],
): void {
  for (const paramName of paramNames) {
    router.param(paramName, validateUuidParam(paramName));
  }
}
