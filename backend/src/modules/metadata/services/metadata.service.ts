import { prisma } from '../../../config/db';
import { calculateMetadataQuality } from './metadataQuality.service';

const SUSPICIOUS_GENRE_PATTERNS = [
  /\.com/i,
  /koshalworld/i,
  /pagalnew/i,
  /download/i,
];

async function getAuditTracks() {
  return prisma.track.findMany({
    where: {
      status: 'ACTIVE',
    },
    select: {
      id: true,
      title: true,
      normalizedTitle: true,
      artist: true,
      album: true,
      language: true,
      releaseYear: true,
      releaseDate: true,
      thumbnailUrl: true,

      genres: {
        select: {
          genre: {
            select: {
              name: true,
            },
          },
        },
      },

      tags: {
        select: {
          tag: {
            select: {
              name: true,
            },
          },
        },
      },

      audioFeatures: {
        select: {
          bpm: true,
          energy: true,
          danceability: true,
          valence: true,
        },
      },

      musicFiles: {
        select: {
          audioHash: true,
          codec: true,
          bitrate: true,
          sampleRate: true,
          channels: true,
        },
      },
    },
  });
}

export async function getMetadataStats() {
  const tracks = await getAuditTracks();

  const results = tracks.map((track) => {
    const genres = track.genres.map(
      (item) => item.genre.name,
    );

    const tags = track.tags.map(
      (item) => item.tag.name,
    );

    const quality = calculateMetadataQuality({
      ...track,
      genres,
      tags,
    });

    return {
      id: track.id,
      title: track.title,
      artist: track.artist,
      quality,
    };
  });

  const total = tracks.length;

  const averageQuality = total
    ? Math.round(
        results.reduce(
          (sum, item) => sum + item.quality.score,
          0,
        ) / total,
      )
    : 0;

  const coverage = {
    language: tracks.filter((t) => t.language).length,
    genre: tracks.filter((t) => t.genres.length > 0).length,
    tags: tracks.filter((t) => t.tags.length > 0).length,
    artwork: tracks.filter((t) => t.thumbnailUrl).length,
    releaseDate: tracks.filter(
      (t) => t.releaseDate || t.releaseYear,
    ).length,
    audioFeatures: tracks.filter(
      (t) => t.audioFeatures &&
        (
          t.audioFeatures.bpm != null ||
          t.audioFeatures.energy != null ||
          t.audioFeatures.danceability != null
        ),
    ).length,
    audioFiles: tracks.filter(
      (t) => t.musicFiles.length > 0,
    ).length,
  };

  return {
    totalTracks: total,
    averageQuality,
    grades: {
      excellent: results.filter(
        (r) => r.quality.grade === 'EXCELLENT',
      ).length,
      good: results.filter(
        (r) => r.quality.grade === 'GOOD',
      ).length,
      fair: results.filter(
        (r) => r.quality.grade === 'FAIR',
      ).length,
      poor: results.filter(
        (r) => r.quality.grade === 'POOR',
      ).length,
    },
    coverage,
  };
}

export async function getMissingMetadata() {
  const tracks = await getAuditTracks();

  return tracks.map((track) => {
    const missing: string[] = [];

    if (!track.language) missing.push('language');
    if (!track.genres.length) missing.push('genre');
    if (!track.tags.length) missing.push('tags');
    if (!track.thumbnailUrl) missing.push('artwork');

    if (!track.releaseDate && !track.releaseYear) {
      missing.push('releaseDate');
    }

    if (!track.audioFeatures) {
      missing.push('audioFeatures');
    }

    if (!track.musicFiles.length) {
      missing.push('audioFile');
    }

    return {
      id: track.id,
      title: track.title,
      artist: track.artist,
      missing,
    };
  }).filter((track) => track.missing.length > 0);
}

export async function getMetadataReview() {
  const tracks = await getAuditTracks();

  const suspiciousGenres = tracks.flatMap((track) =>
    track.genres
      .map((item) => item.genre.name)
      .filter((genre) =>
        SUSPICIOUS_GENRE_PATTERNS.some((pattern) =>
          pattern.test(genre),
        ),
      )
      .map((genre) => ({
        trackId: track.id,
        title: track.title,
        genre,
      })),
  );

  const duplicateGroups = new Map<string, typeof tracks>();

  for (const track of tracks) {
    const key = track.normalizedTitle?.trim().toLowerCase();

    if (!key) continue;

    const group = duplicateGroups.get(key) || [];
    group.push(track);
    duplicateGroups.set(key, group);
  }

  const duplicates = Array.from(duplicateGroups.entries())
    .filter(([, group]) => group.length > 1)
    .map(([normalizedTitle, group]) => {
      const hashes = group.flatMap((track) =>
        track.musicFiles
          .map((file) => file.audioHash)
          .filter((hash): hash is string => Boolean(hash)),
      );

      return {
        normalizedTitle,
        tracks: group.map((track) => ({
          id: track.id,
          title: track.title,
          artist: track.artist,
        })),
        sameAudioHash:
          hashes.length > 1 &&
          new Set(hashes).size === 1,
      };
    });

  return {
    suspiciousGenres,
    duplicates,
  };
}