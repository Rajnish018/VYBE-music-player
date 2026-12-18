import {
  recencyWeight,
  scoreRecommendation,
} from '../../../utils/recommendationScoring';

import { getUserArtistSignals } from './get-user-artist-signals';
import { getArtistStatistics } from './get-artist-statistics';
import { getArtistCandidates } from './get-artist-candidates';

type ArtistSignals = Awaited<
  ReturnType<typeof getUserArtistSignals>
>;

type ArtistCandidates = Awaited<
  ReturnType<typeof getArtistCandidates>
>;

type ArtistStatistics = Awaited<
  ReturnType<typeof getArtistStatistics>
>;

export function scoreArtists(
  candidates: ArtistCandidates,
  signals: ArtistSignals,
  statistics: ArtistStatistics,
) {
  const {
    history,
    favorites,
    savedTracks,
    completions,
  } = signals;

  const {
    genresForArtist,
    genreNames,
    statsByArtist,
  } = statistics;

  // 1. Initialize affinity maps.
  const artistAffinity = new Map<string, number>();

  const artistExplicitAffinity = new Map<string, number>();

  const artistHistoryAffinity = new Map<string, number>();

  const genreAffinity = new Map<string, number>();

  // 2. Add track signals.
  const addTrack = (
    track: {
      artists: { artistId: string }[];
      genres: { genreId: string }[];
    },
    weight: number,
    target: Map<string, number>,
  ) => {
    track.artists.forEach(({ artistId }) => {
      artistAffinity.set(
        artistId,
        (artistAffinity.get(artistId) || 0) + weight,
      );

      target.set(
        artistId,
        (target.get(artistId) || 0) + weight,
      );
    });

    track.genres.forEach(({ genreId }) => {
      genreAffinity.set(
        genreId,
        (genreAffinity.get(genreId) || 0) + weight,
      );
    });
  };

  // 3. Listening history.
  const now = Date.now();

  const historySeen = new Set<string>();

  history.forEach(({ trackId, track, lastPlayedAt }) => {
    if (historySeen.has(trackId)) return;

    historySeen.add(trackId);

    addTrack(
      track,
      recencyWeight(now - lastPlayedAt.getTime()),
      artistHistoryAffinity,
    );
  });

  // 4. Completed tracks.
  completions.forEach(({ track, createdAt }) => {
    addTrack(
      track,
      1.5 * recencyWeight(now - createdAt.getTime()),
      artistHistoryAffinity,
    );
  });

  // 5. Favorites.
  favorites.forEach(({ track }) => {
    addTrack(
      track,
      2,
      artistExplicitAffinity,
    );
  });

  // 6. Saved playlist tracks.
  const savedSeen = new Set<string>();

  savedTracks.forEach(({ trackId, track }) => {
    if (savedSeen.has(trackId)) return;

    savedSeen.add(trackId);

    addTrack(
      track,
      0.75,
      artistExplicitAffinity,
    );
  });

  // 7. Normalize affinity values.
  const maxExplicit = Math.max(
    1,
    ...artistExplicitAffinity.values(),
  );

  const maxHist = Math.max(
    1,
    ...artistHistoryAffinity.values(),
  );

  const maxAffinity = Math.max(
    1,
    ...artistAffinity.values(),
  );

  const maxGenre = Math.max(
    1,
    ...genreAffinity.values(),
  );

  const maxPopSum = Math.max(
    1,
    ...[...statsByArtist.values()].map(
      (stats) => Number(stats.popularitySum || 0),
    ),
  );

  // 8. Calculate recommendation scores.
  const ranked = candidates
    .map((candidate) => {
      const ids =
        genresForArtist.get(candidate.id) ||
        new Set<string>();

      const knownAffinity =
        artistAffinity.get(candidate.id) || 0;

      const explicitScore = Math.min(
        1,
        (artistExplicitAffinity.get(candidate.id) || 0) /
          maxExplicit,
      );

      const historyScore = Math.min(
        1,
        (artistHistoryAffinity.get(candidate.id) || 0) /
          maxHist,
      );

      const genreScore = Math.max(
        0,
        ...[...ids].map(
          (id) => (genreAffinity.get(id) || 0) / maxGenre,
        ),
      );

      const artistSignal = Math.min(
        1,
        knownAffinity / maxAffinity,
      );

      const stats = statsByArtist.get(candidate.id) || {
        trackCount: 0,
        albumCount: 0,
        popularitySum: 0,
      };

      const sizeScore = Math.min(
        1,
        Math.log2(stats.trackCount + 1) / 8,
      );

      const popularity =
        Number(stats.popularitySum || 0) > 0
          ? Math.min(
              1,
              Number(stats.popularitySum) / maxPopSum,
            ) *
              0.7 +
            sizeScore * 0.3
          : sizeScore;

      const hasPersonalSignal =
        artistSignal > 0 || genreScore > 0;

      const score = scoreRecommendation({
        favorite: explicitScore,
        history: historyScore,
        artist: artistSignal,
        metadata: genreScore,
        popularity,
        discovery: hasPersonalSignal ? 0 : 0.5,
      });

      return {
        id: candidate.id,
        name: candidate.name,
        normalizedName: candidate.normalizedName,
        coverUrl: candidate.coverUrl,
        coverMimeType: candidate.coverMimeType,
        coverUpdatedAt: candidate.coverUpdatedAt,

        trackCount: stats.trackCount,
        albumCount: stats.albumCount,

        genres: [...ids]
          .map((id) => genreNames.get(id))
          .filter((name): name is string => Boolean(name))
          .sort((a, b) => a.localeCompare(b)),

        score,

        isPersonalized: hasPersonalSignal,

        reason:
          artistSignal > 0
            ? 'Connected to artists you listen to'
            : genreScore > 0
              ? 'Matches your genre preferences'
              : 'Popular in the playable catalog',
      };
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.id.localeCompare(b.id),
    );

  return ranked;
}