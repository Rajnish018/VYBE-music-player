import { Prisma } from '@prisma/client';

export type TrackAlbumMetadata = {
  name: string | null | undefined;
  albumArtist?: string | null;
  trackArtist: string;
  releaseYear?: number | null;
  releaseDate?: Date | null;
  movie?: string | null;
  language?: string | null;
  explicit?: boolean | null;
  copyright?: string | null;
  publisher?: string | null;
  description?: string | null;
  thumbnailUrl?: string | null;
  coverMimeType?: string | null;
  coverWidth?: number | null;
  coverHeight?: number | null;
};

/** Keep this normalization in sync with migration 13's SQL normalization. */
export function normalizeAlbumIdentityPart(value: unknown): string {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function buildAlbumIdentityKey(name: unknown, albumArtist: unknown, releaseYear?: number | null): string {
  const normalizedName = normalizeAlbumIdentityPart(name);
  const normalizedArtist = normalizeAlbumIdentityPart(albumArtist);
  const year = Number.isInteger(releaseYear) && Number(releaseYear) > 0 ? String(releaseYear) : 'unknown';
  return `${normalizedName}\u001f${normalizedArtist}\u001f${year}`;
}

/** Create or update the album row and return the Track.albumId foreign key. */
export async function upsertAlbumForTrack(
  tx: Prisma.TransactionClient,
  metadata: TrackAlbumMetadata,
): Promise<string | null> {
  const name = String(metadata.name || '').trim();
  if (!name) return null;

  const normalizedName = normalizeAlbumIdentityPart(name);
  const suppliedAlbumArtist = String(metadata.albumArtist || '').trim();
  const suppliedMovie = String(metadata.movie || '').trim();
  let relatedMovieAlbum: { identityKey: string; releaseYear: number | null; movie: string | null; thumbnailUrl: string | null } | null = null;
  let relatedCompilation: { identityKey: string; releaseYear: number | null; thumbnailUrl: string | null } | null = null;

  // Imported soundtrack tracks often have no album artist: Track.artist is the
  // singer for each song. If other tracks for the same title, release year,
  // label, and copyright already demonstrate a multi-artist release, retain a
  // single Various Artists album identity for the whole compilation.
  if (!suppliedAlbumArtist && !suppliedMovie && metadata.releaseYear) {
    const compilationCandidates = await tx.album.findMany({
      where: {
        normalizedName,
        releaseYear: metadata.releaseYear,
        ...(metadata.publisher ? { publisher: metadata.publisher } : { publisher: null }),
        ...(metadata.copyright ? { copyright: metadata.copyright } : { copyright: null }),
      },
      select: {
        identityKey: true,
        releaseYear: true,
        thumbnailUrl: true,
        tracks: { select: { normalizedArtist: true } },
      },
      take: 10,
    });
    const candidatesWithMultipleArtists = compilationCandidates.filter((candidate) =>
      new Set((candidate.tracks || []).map((track) => normalizeAlbumIdentityPart(track.normalizedArtist)).filter(Boolean)).size > 1,
    );
    if (candidatesWithMultipleArtists.length === 1) relatedCompilation = candidatesWithMultipleArtists[0];
  }

  if (!suppliedAlbumArtist && normalizeAlbumIdentityPart(suppliedMovie) !== normalizedName) {
    const movieCandidates = await tx.album.findMany({
      where: {
        normalizedName,
        movie: { not: null },
        ...(metadata.releaseYear ? { releaseYear: metadata.releaseYear } : {}),
      },
      select: { identityKey: true, releaseYear: true, movie: true, thumbnailUrl: true },
      take: 3,
    });
    const matchingMovieAlbums = movieCandidates.filter((candidate) => normalizeAlbumIdentityPart(candidate.movie) === normalizedName);
    if (matchingMovieAlbums.length === 1) relatedMovieAlbum = matchingMovieAlbums[0];
  }

  const movieCollection = !suppliedAlbumArtist && (
    normalizeAlbumIdentityPart(suppliedMovie) === normalizedName
    || Boolean(relatedMovieAlbum)
  );
  const compilationCollection = !suppliedAlbumArtist && Boolean(relatedCompilation);
  const albumArtist = suppliedAlbumArtist || (movieCollection || compilationCollection ? 'Various Artists' : String(metadata.trackArtist || '').trim()) || 'Unknown Artist';
  const releaseYear = metadata.releaseYear ?? (movieCollection ? relatedMovieAlbum?.releaseYear : null) ?? (compilationCollection ? relatedCompilation?.releaseYear : null) ?? null;
  const movie = suppliedMovie || (movieCollection ? relatedMovieAlbum?.movie : null) || null;
  const normalizedAlbumArtist = normalizeAlbumIdentityPart(albumArtist);
  const identityKey = relatedMovieAlbum?.identityKey || relatedCompilation?.identityKey || buildAlbumIdentityKey(name, albumArtist, releaseYear);
  const optionalValues = {
    releaseYear: releaseYear ?? undefined,
    releaseDate: metadata.releaseDate ?? undefined,
    movie: movie ?? undefined,
    language: metadata.language ?? undefined,
    explicit: metadata.explicit ?? undefined,
    copyright: metadata.copyright ?? undefined,
    publisher: metadata.publisher ?? undefined,
    description: metadata.description ?? undefined,
  };

  const existing = await tx.album.findUnique({
    where: { identityKey },
    select: { id: true, thumbnailUrl: true },
  });
  const firstArtwork = existing?.thumbnailUrl ? {} : {
    thumbnailUrl: metadata.thumbnailUrl || undefined,
    coverMimeType: metadata.coverMimeType || undefined,
    coverWidth: metadata.coverWidth ?? undefined,
    coverHeight: metadata.coverHeight ?? undefined,
  };

  const album = await tx.album.upsert({
    where: { identityKey },
    create: {
      identityKey,
      name,
      normalizedName,
      albumArtist,
      normalizedAlbumArtist,
      releaseYear,
      releaseDate: metadata.releaseDate ?? null,
      movie,
      language: metadata.language ?? null,
      explicit: metadata.explicit ?? null,
      copyright: metadata.copyright ?? null,
      publisher: metadata.publisher ?? null,
      description: metadata.description ?? null,
      thumbnailUrl: metadata.thumbnailUrl ?? null,
      coverMimeType: metadata.coverMimeType ?? null,
      coverWidth: metadata.coverWidth ?? null,
      coverHeight: metadata.coverHeight ?? null,
    },
    update: {
      name,
      normalizedName,
      albumArtist,
      normalizedAlbumArtist,
      ...optionalValues,
      ...firstArtwork,
    },
    select: { id: true },
  });

  if (movieCollection || compilationCollection) {
    await tx.track.updateMany({
      where: {
        album: { equals: name, mode: 'insensitive' },
        releaseYear,
        OR: [{ albumArtist: null }, { albumArtist: '' }],
        ...(metadata.publisher ? { publisher: metadata.publisher } : { publisher: null }),
        ...(metadata.copyright ? { copyright: metadata.copyright } : { copyright: null }),
      },
      data: { albumId: album.id },
    });
  }

  return album.id;
}
