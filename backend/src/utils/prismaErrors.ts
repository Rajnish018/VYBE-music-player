const DATABASE_UNAVAILABLE_CODES = new Set(['P1001', 'P1002', 'P1017', 'P2024']);

/** Identify connectivity and connection-pool failures that should be retried. */
export function isDatabaseUnavailable(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const prismaError = error as { code?: unknown; errorCode?: unknown };
  return [prismaError.code, prismaError.errorCode]
    .some((code) => typeof code === 'string' && DATABASE_UNAVAILABLE_CODES.has(code));
}
