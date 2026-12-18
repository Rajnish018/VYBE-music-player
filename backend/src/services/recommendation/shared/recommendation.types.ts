
import { Prisma } from '@prisma/client';

/**
 * Complete track selection used by track recommendations.
 * Keep musicFiles because deduplication uses audioHash.
 */
export const trackSelect = {
  id: true,
  title: true,
  artist: true,
  album: true,
  albumArtist: true,
  albumId: true,
  movie: true,
  version: true,
  isRemix: true,
  explicit: true,
  duration: true,
  thumbnailUrl: true,
  releaseYear: true,
  releaseDate: true,
  language: true,
  normalizedArtist: true,
  normalizedTitle: true,
  playCount: true,
  popularityScore: true,
  createdAt: true,

  musicFiles: {
    select: {
      id: true,
      trackId: true,
      fileName: true,
      fileSize: true,
      mimeType: true,
      audioHash: true,
    },
  },

  artists: {
    select: {
      artistId: true,
      artist: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  },

  genres: {
    select: {
      genreId: true,
    },
  },

  tags: {
    select: {
      tagId: true,
    },
  },
} satisfies Prisma.TrackSelect;

export type Candidate = Prisma.TrackGetPayload<{
  select: typeof trackSelect;
}>;

/**
 * Minimal metadata required to build user listening signals.
 */
export const signalTrackSelect = {
  artists: {
    select: {
      artistId: true,
    },
  },
  genres: {
    select: {
      genreId: true,
    },
  },
  tags: {
    select: {
      tagId: true,
    },
  },
  language: true,
  movie: true,
  releaseYear: true,
} satisfies Prisma.TrackSelect;

export type SignalTrack = Prisma.TrackGetPayload<{
  select: typeof signalTrackSelect;
}>;

export type WeightedMetadataTargets = {
  artists: Map<string, number>;
  genres: Map<string, number>;
  tags: Map<string, number>;
  languages: Map<string, number>;
  movies: Map<string, number>;
  years: number[];
};

