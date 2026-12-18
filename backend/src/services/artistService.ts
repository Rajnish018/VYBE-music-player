import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';

export function splitArtistNames(
  value: string | null | undefined,
): string[] {
  if (!value) return [];

  return [
    ...new Set(
      String(value)
        .split(',')
        .map((artist) => artist.trim())
        .filter(Boolean),
    ),
  ];
}

export function normalizeArtistEntityName(value: string): string {
  return String(value || '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase();
}

/**
 * URL-safe catalog identifier. The caller supplies a short unique suffix so
 * transliteration collisions (or names made solely of punctuation) cannot
 * make a catalog write fail.
 */
export function createArtistSlug(value: string, uniqueSuffix: string): string {
  const base = String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72) || 'artist';

  return `${base}-${uniqueSuffix.replace(/[^a-z0-9]/gi, '').slice(0, 12)}`;
}

interface SyncTrackArtistsOptions {
  replaceExisting?: boolean;
}

export async function syncTrackArtists(
  tx: Prisma.TransactionClient,
  trackId: string,
  artistValue: string,
  options: SyncTrackArtistsOptions = {},
): Promise<void> {
  const startedAt = Date.now();

  const {
    replaceExisting = true,
  } = options;

  const log = (message: string, data?: unknown) => {
    console.log(
      `[ARTIST SYNC] ${message} | ${Date.now() - startedAt}ms`,
      data ?? '',
    );
  };

  try {
    // 1. Normalize and deduplicate artists.
    const uniqueArtists = new Map<
      string,
      { name: string; normalizedName: string }
    >();

    for (const artistName of splitArtistNames(artistValue)) {
      const normalizedName =
        normalizeArtistEntityName(artistName);

      if (!normalizedName) continue;

      if (!uniqueArtists.has(normalizedName)) {
        uniqueArtists.set(normalizedName, {
          name: artistName,
          normalizedName,
        });
      }
    }

    const artistsToSync = [...uniqueArtists.values()];

    log('Starting', {
      trackId,
      artistCount: artistsToSync.length,
      replaceExisting,
    });

    // 2. Delete existing relationships only when updating.
    if (replaceExisting) {
      await tx.trackArtist.deleteMany({
        where: { trackId },
      });

      log('Existing relationships deleted');
    }

    // 3. Nothing else to do if no artists exist.
    if (artistsToSync.length === 0) {
      log('No artists found');
      return;
    }

    const normalizedNames = artistsToSync.map(
      (artist) => artist.normalizedName,
    );

    // 4. Create missing artists.
    await tx.artist.createMany({
      data: artistsToSync.map((artist) => {
        const id = randomUUID();
        return {
          ...artist,
          id,
          slug: createArtistSlug(artist.name, id),
        };
      }),
      skipDuplicates: true,
    });

    log('Artist creation completed');

    // 5. Retrieve artist IDs.
    const artists = await tx.artist.findMany({
      where: {
        normalizedName: {
          in: normalizedNames,
        },
      },
      select: {
        id: true,
        normalizedName: true,
      },
    });

    if (artists.length !== artistsToSync.length) {
      const retrievedNames = new Set(
        artists.map((artist) => artist.normalizedName),
      );

      const missingArtists = normalizedNames.filter(
        (name) => !retrievedNames.has(name),
      );

      throw new Error(
        `Unable to retrieve all artists for track ${trackId}. Missing: ${missingArtists.join(', ')}`,
      );
    }

    log('Artists retrieved', {
      requested: artistsToSync.length,
      retrieved: artists.length,
    });

    // 6. Create relationships.
    await tx.trackArtist.createMany({
      data: artists.map((artist, position) => ({
        trackId,
        artistId: artist.id,
        role: position === 0 ? 'PRIMARY' : 'FEATURED',
        position,
      })),
      skipDuplicates: true,
    });

    log('Completed successfully', {
      relationshipCount: artists.length,
      totalDuration: Date.now() - startedAt,
    });
  } catch (error) {
    console.error(
      `[ARTIST SYNC] FAILED after ${Date.now() - startedAt}ms`,
      {
        trackId,
        error,
      },
    );

    throw error;
  }
}
