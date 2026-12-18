import { scoreRecommendation } from '../../../utils/recommendationScoring';

import {
  albumIdentity,
  albumReleaseIdentity,
  type AlbumCandidate,
} from '../../../utils/albumIdentity';

import type { AlbumCandidateGroup } from './get-album-candidates';

export type AlbumScoringSignals = {
  favorites: Array<{
    track: {
      albumId: string | null;
      album: string | null;
      albumArtist: string | null;
      artist: string;
      artists: Array<{ artistId: string }>;
    };
  }>;

  history: Array<{
    trackId: string;
    lastPlayedAt: Date;
    track: {
      albumId: string | null;
      album: string | null;
      albumArtist: string | null;
      artist: string;
      artists: Array<{ artistId: string }>;
    };
  }>;

  saved: Array<{
    trackId: string;
    track: {
      albumId: string | null;
      album: string | null;
      albumArtist: string | null;
      artist: string;
      artists: Array<{ artistId: string }>;
    };
  }>;

  completions: Array<{
    createdAt: Date;
    track: {
      albumId: string | null;
      album: string | null;
      albumArtist: string | null;
      artist: string;
      artists: Array<{ artistId: string }>;
    };
  }>;

  follows: Array<{ artistId: string }>;
};

export function scoreAlbums(
  albumGroups: AlbumCandidateGroup[],
  signals: AlbumScoringSignals,
): AlbumCandidate[] {
  const {
    favorites,
    history,
    saved,
    completions,
    follows,
  } = signals;

  const favAlbumAffinity = new Map<string, number>();
  const histAlbumAffinity = new Map<string, number>();
  const artistAffinity = new Map<string, number>();

  const addAlbumSignal = (
    target: Map<string, number>,
    track: {
      albumId: string | null;
      album: string | null;
      albumArtist: string | null;
      artist: string;
      artists?: Array<{ artistId: string }>;
    },
    weight: number,
  ) => {
    track.artists?.forEach(({ artistId }) => {
      artistAffinity.set(
        artistId,
        (artistAffinity.get(artistId) || 0) + weight,
      );
    });

    if (!track.album?.trim()) return;

    const identity = track.albumId
      ? `album-id:${track.albumId}`
      : albumIdentity(
          track.album,
          track.albumArtist?.trim() || track.artist,
        );

    target.set(
      identity,
      (target.get(identity) || 0) + weight,
    );
  };

  // Followed artists
  follows.forEach(({ artistId }) => {
    artistAffinity.set(
      artistId,
      (artistAffinity.get(artistId) || 0) + 1.5,
    );
  });

  // Favorites
  favorites.forEach(({ track }) => {
    addAlbumSignal(favAlbumAffinity, track, 2);
  });

  // Saved playlist tracks
  const savedSeen = new Set<string>();

  saved.forEach(({ trackId, track }) => {
    if (savedSeen.has(trackId)) return;

    savedSeen.add(trackId);
    addAlbumSignal(favAlbumAffinity, track, 0.75);
  });

  // Listening history
  const historySeen = new Set<string>();
  const now = Date.now();

  history.forEach(({ trackId, track, lastPlayedAt }) => {
    if (historySeen.has(trackId)) return;

    historySeen.add(trackId);

    const weight = Math.pow(
      2,
      -Math.max(0, now - lastPlayedAt.getTime()) /
        86_400_000 /
        30,
    );

    addAlbumSignal(histAlbumAffinity, track, weight);
  });

  // Completed tracks
  completions.forEach(({ track, createdAt }) => {
    const ageDays = Math.max(
      0,
      now - createdAt.getTime(),
    ) / 86_400_000;

    const recency = Math.pow(2, -ageDays / 30);

    addAlbumSignal(
      histAlbumAffinity,
      track,
      1.5 * recency,
    );
  });

  // Normalize affinity values
  const maxFavAffinity = Math.max(
    1,
    ...favAlbumAffinity.values(),
  );

  const maxHistAffinity = Math.max(
    1,
    ...histAlbumAffinity.values(),
  );

  const maxArtistAffinity = Math.max(
    1,
    ...artistAffinity.values(),
  );

  const maxPopSum = Math.max(
    1,
    ...albumGroups.map(
      (group) => Number(group.popularitySum || 0),
    ),
  );

  // Calculate album scores
  return albumGroups.map((group) => {
    const name = group.album.trim();

    const artist =
      (group.albumArtist || '').trim() || 'Unknown Artist';

    const metadataKey = albumIdentity(name, artist);

    const stableKey = `album-id:${group.albumId}`;

    const key = albumReleaseIdentity(
      name,
      artist,
      group.releaseYear,
      group.artistIds[0] || null,
    );

    const favScore = Math.min(
      1,
      (
        (favAlbumAffinity.get(stableKey) || 0) +
        (favAlbumAffinity.get(metadataKey) || 0)
      ) / maxFavAffinity,
    );

    const histScore = Math.min(
      1,
      (
        (histAlbumAffinity.get(stableKey) || 0) +
        (histAlbumAffinity.get(metadataKey) || 0)
      ) / maxHistAffinity,
    );

    const artistScore = Math.min(
      1,
      Math.max(
        0,
        ...(group.artistIds || []).map(
          (id) =>
            (artistAffinity.get(id) || 0) /
            maxArtistAffinity,
        ),
      ),
    );

    const sizeScore = Math.min(
      1,
      Math.log2(group.albumCount + 1) / 8,
    );

    const popScore =
      Number(group.popularitySum || 0) > 0
        ? Math.min(
            1,
            Number(group.popularitySum) / maxPopSum,
          ) * 0.7 + sizeScore * 0.3
        : sizeScore;

    const hasAffinity =
      favScore > 0 ||
      histScore > 0 ||
      artistScore > 0;

    const score = scoreRecommendation({
      favorite: favScore,
      history: histScore,
      artist: artistScore,
      metadata: 0,
      popularity: popScore,
      discovery: hasAffinity ? 0 : 0.5,
    });

    const result: AlbumCandidate = {
      id: group.albumId || key,
      albumId: group.albumId,
      key: name,
      artistId: group.artistIds[0] || null,
      artistIds: group.artistIds,
      name,
      artist,
      thumbnailUrl: group.thumbnailUrl || null,
      releaseYear: group.releaseYear || null,
      releaseDate: group.releaseDate || null,
      trackCount: group.albumCount,
      score,

      reason:
        favScore > 0 || histScore > 0
          ? 'Related to your listening'
          : artistScore > 0
            ? 'From artists you listen to'
            : 'Popular in the playable catalog',

      tracks: [],
    };

    return result;
  });
}