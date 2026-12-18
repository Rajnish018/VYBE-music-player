import {
  recencyWeight,
  scoreRecommendation,
} from '../../../utils/recommendationScoring';

import { Candidate } from '../shared/recommendation.types';
import { SignalTrack } from '../shared/recommendation.types';
import { albumIdentity } from '../../../utils/albumIdentity';

type SkipSignal = {
  trackId: string;
  createdAt: Date;
  track: {
    artists: Array<{ artistId: string }>;
  } | null;
};

type ScoreTracksParams = {
  candidates: Candidate[];
  popular: Candidate[];

  seed?: Candidate | null;
  focusArtistId?: string;

  follows: Array<{ artistId: string }>;
  skips: SkipSignal[];

  explicitArtists: Map<string, number>;
  behaviorArtists: Map<string, number>;
  genreWeights: Map<string, number>;
  tagWeights: Map<string, number>;
  languageWeights: Map<string, number>;
  movieWeights: Map<string, number>;
  preferredYears: number[];

  preferredLang: string;
  personalizationDisabled: boolean;
  excludeRecent: boolean;
};

export function scoreTracks({
  candidates,
  popular,
  seed,
  focusArtistId,
  follows,
  skips,
  explicitArtists,
  behaviorArtists,
  genreWeights,
  tagWeights,
  languageWeights,
  movieWeights,
  preferredYears,
  preferredLang,
  personalizationDisabled,
  excludeRecent,
}: ScoreTracksParams) {
  const now = Date.now();

  // 1. Catalog popularity
  const catalogPopularity = new Map(
    popular.map((track, index) => {
      const rankScore =
        (popular.length - index) / Math.max(1, popular.length);

      const rawPop = Number(track.popularityScore || 0);

      const popValue =
        rawPop > 0
          ? Math.min(1, Math.log10(rawPop + 1) / 3)
          : 0;

      return [
        track.id,
        popValue > 0
          ? Math.max(rankScore * 0.5, popValue)
          : rankScore,
      ];
    }),
  );

  // 2. Track and artist skip penalties
  const trackSkipPenalty = new Map<string, number>();
  const artistSkipCount = new Map<string, number>();

  skips.forEach(({ trackId, createdAt, track }) => {
    const penalty =
      0.85 * recencyWeight(
        now - createdAt.getTime(),
        7,
      );

    trackSkipPenalty.set(
      trackId,
      Math.min(
        1,
        (trackSkipPenalty.get(trackId) || 0) + penalty,
      ),
    );

    track?.artists.forEach(({ artistId }) => {
      artistSkipCount.set(
        artistId,
        (artistSkipCount.get(artistId) || 0) + 1,
      );
    });
  });

  // 3. Normalization helpers
  const maxVal = (map: Map<string, number>) =>
    Math.max(1, ...map.values());

  const followsSet = new Set(
    follows.map(({ artistId }) => artistId),
  );

  const medianYear = preferredYears.length
    ? [...preferredYears].sort((a, b) => a - b)[
        Math.floor(preferredYears.length / 2)
      ]
    : null;

  // 4. Check whether user signals exist
  const hasUserSignals =
    !personalizationDisabled &&
    (
      explicitArtists.size > 0 ||
      behaviorArtists.size > 0 ||
      genreWeights.size > 0 ||
      tagWeights.size > 0 ||
      Boolean(preferredLang) ||
      Boolean(seed)
    );

  // 5. Score each candidate
  return candidates.map((track) => {
    const artists = track.artists.map(
      ({ artistId }) => artistId,
    );

    const explicitMatch =
      Math.max(
        0,
        ...artists.map(
          (id) => explicitArtists.get(id) || 0,
        ),
      ) / maxVal(explicitArtists);

    const historyScore =
      Math.max(
        0,
        ...artists.map(
          (id) => behaviorArtists.get(id) || 0,
        ),
      ) / maxVal(behaviorArtists);

    const isFollowed = !personalizationDisabled && artists.some(
      (id) => followsSet.has(id),
    );

    const focusBonus =
      focusArtistId && artists.includes(focusArtistId)
        ? 1
        : 0;

    const artistSignal = isFollowed
      ? 1
      : focusBonus ||
        Math.min(
          1,
          (explicitMatch * 0.5 + historyScore * 0.5) * 0.75,
        );

    // Genre similarity
    const genreOverlap = Math.max(
      0,
      ...track.genres.map(
        ({ genreId }) =>
          (genreWeights.get(genreId) || 0) /
          maxVal(genreWeights),
      ),
    );

    // Tag similarity
    const tagOverlap = Math.max(
      0,
      ...track.tags.map(
        ({ tagId }) =>
          (tagWeights.get(tagId) || 0) /
          maxVal(tagWeights),
      ),
    );

    // Language similarity
    const trackLang =
      track.language?.trim().toLowerCase() || '';

    const langOverlap = trackLang
      ? (languageWeights.get(trackLang) || 0) /
        maxVal(languageWeights)
      : 0;

    // Movie similarity
    const trackMovie =
      track.movie?.trim().toLowerCase() || '';

    const movieOverlap = trackMovie
      ? (movieWeights.get(trackMovie) || 0) /
        maxVal(movieWeights)
      : 0;

    // Release-year similarity
    const yearProximity =
      medianYear && track.releaseYear
        ? Math.max(
            0,
            1 - Math.abs(track.releaseYear - medianYear) / 25,
          )
        : 0;

    // Combined metadata similarity
    const metadataSignal = Math.min(
      1,
      Math.max(
        genreOverlap * 0.85,
        tagOverlap * 0.65,
      ) +
        langOverlap * 0.25 +
        movieOverlap * 0.15 +
        yearProximity * 0.10,
    );

    // 6. Seed-track similarity
    let seedSimilarity = 0;

    if (seed) {
      const seedArtists = new Set(
        seed.artists.map(({ artistId }) => artistId),
      );

      const seedGenres = new Set(
        seed.genres.map(({ genreId }) => genreId),
      );

      const seedTags = new Set(
        seed.tags.map(({ tagId }) => tagId),
      );

      const seedLanguage =
        seed.language?.trim().toLowerCase() || '';

      const seedMovie =
        seed.movie?.trim().toLowerCase() || '';

      const sameArtist = artists.some(
        (id) => seedArtists.has(id),
      )
        ? 1.0
        : 0;

      const sameGenre = track.genres.some(
        ({ genreId }) => seedGenres.has(genreId),
      )
        ? 0.8
        : 0;

      const sameTag = track.tags.some(
        ({ tagId }) => seedTags.has(tagId),
      )
        ? 0.6
        : 0;

      const sameAlbum =
        seed.albumId && track.albumId === seed.albumId
          ? 0.35
          : 0;

      const sameLang =
        seedLanguage && trackLang === seedLanguage
          ? 0.3
          : 0;

      const sameMovie =
        seedMovie && trackMovie === seedMovie
          ? 0.3
          : 0;

      const closeYear =
        seed.releaseYear &&
        track.releaseYear &&
        Math.abs(
          track.releaseYear - seed.releaseYear,
        ) <= 5
          ? 0.2
          : 0;

      seedSimilarity = Math.min(
        1,
        Math.max(
          sameArtist,
          sameGenre,
          sameTag,
        ) +
          (sameAlbum || sameMovie) * 0.25 +
          sameLang * 0.2 +
          closeYear * 0.15,
      );
    }

    // 7. Skip penalty
    const directSkip =
      trackSkipPenalty.get(track.id) || 0;

    const unrecoveredArtistSkip = artists.some((id) => {
      const skipsForArtist =
        artistSkipCount.get(id) || 0;

      return (
        skipsForArtist >= 2 &&
        !(explicitArtists.get(id) || 0) &&
        !(behaviorArtists.get(id) || 0)
      );
    })
      ? 0.3
      : 0;

    const skipPenalty = Math.min(
      1,
      Math.max(directSkip, unrecoveredArtistSkip),
    );

    // 8. Popularity and freshness
    const popularity =
      catalogPopularity.get(track.id) ?? 0;

    const freshness = track.createdAt
      ? recencyWeight(
          now - track.createdAt.getTime(),
          14,
        )
      : 0;

    const hasPersonalRelevance =
      explicitMatch > 0 ||
      historyScore > 0 ||
      artistSignal > 0 ||
      metadataSignal > 0 ||
      seedSimilarity > 0;

    // 9. Final recommendation score
    const releaseAge = track.releaseDate ? now - track.releaseDate.getTime() : null;
    const followedNewRelease = isFollowed && releaseAge !== null && releaseAge >= 0 && releaseAge <= 90 * 86_400_000;
    const baseScore = scoreRecommendation({
      favorite: explicitMatch,
      history: historyScore,
      artist: artistSignal,
      metadata: metadataSignal,
      popularity,
      discovery:
        hasUserSignals || hasPersonalRelevance
          ? 0
          : 1,
      seedSimilarity,
      skipPenalty,
      freshness,
      isSeeded: Boolean(seed),
    });
    const score = Math.min(1, baseScore + (followedNewRelease ? 0.12 * recencyWeight(releaseAge!, 45) : 0));

    // 10. Recommendation explanation
    const reason = followedNewRelease && !seed
      ? 'New release from an artist you follow'
      : seed
      ? 'Similar to the selected track'
      : focusArtistId && artists.includes(focusArtistId)
        ? 'Because you listen to this artist'
        : explicitMatch > 0.15
          ? 'Related to your favorites'
          : isFollowed
            ? 'From an artist you follow'
            : historyScore > 0.15
              ? 'Based on your listening'
              : metadataSignal > 0.15
                ? 'Matches your taste'
                : excludeRecent
                  ? 'Fresh discovery from the catalog'
                  : 'Popular in the playable catalog';

    return {
      ...track,
      score,
      reason,
      isFollowedArtist: isFollowed,
      isPersonalized: Boolean(
        hasPersonalRelevance && hasUserSignals,
      ),
      artistKey: artists[0] || track.normalizedArtist,
      albumKey: albumIdentity(
        track.album,
        track.albumArtist?.trim() || track.artist,
      ),
      genreKey:
        track.genres[0]?.genreId || trackLang || '',
    };
  });
}
