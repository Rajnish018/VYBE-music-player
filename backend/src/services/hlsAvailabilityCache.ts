import { AudioRenditionStatus } from '@prisma/client';
import { prisma } from '../config/db';

const HLS_AVAILABILITY_TTL_MS = 60 * 1000;

let cachedHasReady: boolean | null = null;
let cacheExpiresAt = 0;
let inFlightCheck: Promise<boolean> | null = null;

/**
 * Caches whether any READY HLS audio rendition exists in the database so
 * playback-ticket creation skips a wasted cross-region query when HLS
 * renditions have not been generated yet.
 */
export async function hasAnyReadyHlsRenditions(): Promise<boolean> {
  if (process.env.HLS_ENABLED !== 'true') {
    return false;
  }

  const now = Date.now();
  if (cachedHasReady !== null && cacheExpiresAt > now) {
    return cachedHasReady;
  }

  if (inFlightCheck) {
    return inFlightCheck;
  }

  inFlightCheck = prisma.audioRendition
    .findFirst({
      where: { status: AudioRenditionStatus.READY },
      select: { id: true },
    })
    .then((row) => {
      const hasReady = Boolean(row);
      cachedHasReady = hasReady;
      cacheExpiresAt = Date.now() + HLS_AVAILABILITY_TTL_MS;
      return hasReady;
    })
    .catch((error) => {
      console.warn('[HLS] Availability check failed; skipping HLS lookup:', error);
      cachedHasReady = false;
      cacheExpiresAt = Date.now() + 10 * 1000;
      return false;
    })
    .finally(() => {
      inFlightCheck = null;
    });

  return inFlightCheck;
}

export function invalidateHlsAvailabilityCache(): void {
  cachedHasReady = null;
  cacheExpiresAt = 0;
}
