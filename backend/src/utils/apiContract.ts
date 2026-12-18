import { isDatabaseUnavailable } from './prismaErrors';

export interface PaginationOptions {
  defaultLimit: number;
  maximumLimit: number;
  defaultSortBy: string;
  sortFields: readonly string[];
}

export interface PaginationParameters {
  limit: number;
  cursor?: string;
  sortBy: string;
  sortOrder: 'asc' | 'desc';
}

export type PaginationResult =
  | { valid: true; value: PaginationParameters }
  | { valid: false; message: string };

export type IntegerQueryResult =
  | { valid: true; value: number }
  | { valid: false; message: string };

function singleQueryString(value: unknown): string | undefined | null {
  if (value === undefined) return undefined;
  return typeof value === 'string' ? value : null;
}

export function parseIntegerQuery(
  value: unknown,
  options: {
    name: string;
    defaultValue: number;
    minimum: number;
    maximum: number;
  },
): IntegerQueryResult {
  const rawValue = singleQueryString(value);

  if (rawValue === null) {
    return { valid: false, message: `${options.name} must be a single integer.` };
  }

  if (rawValue === undefined) {
    return { valid: true, value: options.defaultValue };
  }

  const parsedValue = /^\d+$/.test(rawValue)
    ? Number(rawValue)
    : Number.NaN;

  if (
    !Number.isSafeInteger(parsedValue) ||
    parsedValue < options.minimum ||
    parsedValue > options.maximum
  ) {
    return {
      valid: false,
      message: `${options.name} must be an integer from ${options.minimum} to ${options.maximum}.`,
    };
  }

  return { valid: true, value: parsedValue };
}

export function parsePaginationQuery(
  query: {
    limit?: unknown;
    cursor?: unknown;
    sortBy?: unknown;
    sortOrder?: unknown;
  },
  options: PaginationOptions,
): PaginationResult {
  const rawLimit = singleQueryString(query.limit);
  if (rawLimit === null) {
    return { valid: false, message: 'limit must be a single integer.' };
  }

  const limit = rawLimit === undefined
    ? options.defaultLimit
    : /^\d+$/.test(rawLimit)
      ? Number(rawLimit)
      : Number.NaN;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > options.maximumLimit
  ) {
    return {
      valid: false,
      message: `limit must be between 1 and ${options.maximumLimit}.`,
    };
  }

  const rawCursor = singleQueryString(query.cursor);
  if (rawCursor === null || (
    rawCursor !== undefined &&
    !/^[A-Za-z0-9._:-]{1,128}$/.test(rawCursor)
  )) {
    return { valid: false, message: 'cursor is invalid.' };
  }

  const rawSortBy = singleQueryString(query.sortBy);
  if (rawSortBy === null) {
    return { valid: false, message: 'sortBy must be a single value.' };
  }
  const sortBy = rawSortBy ?? options.defaultSortBy;
  if (!options.sortFields.includes(sortBy)) {
    return { valid: false, message: 'sortBy is not supported.' };
  }

  const rawSortOrder = singleQueryString(query.sortOrder);
  if (
    rawSortOrder !== undefined &&
    rawSortOrder !== 'asc' &&
    rawSortOrder !== 'desc'
  ) {
    return { valid: false, message: 'sortOrder must be asc or desc.' };
  }

  return {
    valid: true,
    value: {
      limit,
      cursor: rawCursor,
      sortBy,
      sortOrder: rawSortOrder ?? 'desc',
    },
  };
}

export function sanitizeRequestPath(url: string): string {
  return url
    .split('?')[0]
    .replace(/(\/tracks\/)[^/]+/g, '$1:trackId')
    .replace(/(\/access\/)[^/]+/g, '$1:userId')
    .replace(/(\/renditions\/)[^/]+/g, '$1:renditionId')
    .replace(/(\/albums\/)[^/]+/g, '$1:albumKey');
}

export function getHttpErrorStatus(error: unknown): number {
  if (!error || typeof error !== 'object') {
    return 500;
  }

  if (isDatabaseUnavailable(error)) return 503;

  if (
    'name' in error &&
    error.name === 'MulterError' &&
    'code' in error
  ) {
    if (error.code === 'LIMIT_FILE_SIZE') return 413;
    if (typeof error.code === 'string') return 400;
  }

  const status = 'status' in error
    ? error.status
    : 'statusCode' in error
      ? error.statusCode
      : undefined;
  return typeof status === 'number' &&
    Number.isInteger(status) &&
    status >= 400 &&
    status <= 599
    ? status
    : 500;
}

export function getHttpErrorCode(error: unknown, status: number): string {
  if (isDatabaseUnavailable(error)) return 'DATABASE_UNAVAILABLE';
  if (
    error &&
    typeof error === 'object' &&
    'name' in error &&
    error.name === 'MulterError' &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^[A-Z0-9_]{1,64}$/.test(error.code)
  ) {
    return error.code;
  }

  return `HTTP_${status}`;
}
