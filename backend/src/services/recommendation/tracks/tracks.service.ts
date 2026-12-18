import { getUserListeningSignals } from './get-user-listening-signals';
import { getUserPreferences } from './get-user-preferences';
import { getTrackCandidates } from './get-track-candidates';
import { scoreTracks } from './score-tracks';
import { deduplicateTracks } from './deduplicate-tracks';
import { diversifyTracks } from './diversify-tracks';

import { recencyWeight } from '../../../utils/recommendationScoring';
import { SignalTrack } from '../shared/recommendation.types';

type MetadataTargets = {
  artists: Map<string, number>;
  genres: Map<string, number>;
  tags: Map<string, number>;
  languages: Map<string, number>;
  movies: Map<string, number>;
  years: number[];
};

function addWeightedMetadata(
  track: SignalTrack,
  weight: number,
  targets: MetadataTargets,
) {
  const bump = (map: Map<string, number>, key: string, amount: number) => {
    map.set(key, (map.get(key) || 0) + amount);
  };

  track.artists.forEach(({ artistId }) =>
    bump(targets.artists, artistId, weight),
  );

  track.genres.forEach(({ genreId }) =>
    bump(targets.genres, genreId, weight),
  );

  track.tags.forEach(({ tagId }) =>
    bump(targets.tags, tagId, weight),
  );

  const lang = track.language?.trim().toLowerCase();
  if (lang) bump(targets.languages, lang, weight);

  const movie = track.movie?.trim().toLowerCase();
  if (movie) bump(targets.movies, movie, weight);

  if (track.releaseYear && track.releaseYear > 1900) {
    targets.years.push(track.releaseYear);
  }
}

function topKeys(map: Map<string, number>, count: number): string[] {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, count)
    .map(([key]) => key);
}

export class TracksService {
  async recommendations(
    userId: string,
    limit: number,
    seedTrackId?: string,
    excludeRecent = false,
    focusArtistId?: string,
  ) {
    // 1. Fetch user signals and preferences.
    const [signals, userPreference] = await Promise.all([
      getUserListeningSignals(userId),
      getUserPreferences(userId),
    ]);

    const {
      favorites,
      history,
      follows,
      popular,
      completions,
      replays,
      skips,
      progressEvents,
      playlistTracks,
      savedTracks,
    } = signals;

    const personalizationDisabled =
      userPreference?.personalized === false;

    const hideExplicit =
      userPreference?.explicitContent === false;

    const preferredLang =
      userPreference?.preferredLanguage?.trim().toLowerCase() || '';

    // 2. Initialize preference maps.
    const explicitArtists = new Map<string, number>();
    const behaviorArtists = new Map<string, number>();
    const genreWeights = new Map<string, number>();
    const tagWeights = new Map<string, number>();
    const languageWeights = new Map<string, number>();
    const movieWeights = new Map<string, number>();
    const preferredYears: number[] = [];

    const targets: MetadataTargets = {
      artists: explicitArtists,
      genres: genreWeights,
      tags: tagWeights,
      languages: languageWeights,
      movies: movieWeights,
      years: preferredYears,
    };

    const now = Date.now();

    // 3. Build user preference weights.
    if (!personalizationDisabled) {
      favorites.forEach(({ track }) =>
        addWeightedMetadata(track, 1.0, targets),
      );

      follows.forEach(({ artistId }) => {
        explicitArtists.set(
          artistId,
          (explicitArtists.get(artistId) || 0) + 1.0,
        );
      });

      const playlistSeen = new Set<string>();

      playlistTracks.forEach(({ trackId, track }) => {
        if (playlistSeen.has(trackId)) return;

        playlistSeen.add(trackId);
        addWeightedMetadata(track, 0.75, targets);
      });

      savedTracks.forEach(({ track }) =>
        addWeightedMetadata(track, 0.55, targets),
      );

      history.forEach(({ track, lastPlayedAt }) =>
        addWeightedMetadata(
          track,
          recencyWeight(now - lastPlayedAt.getTime()),
          {
            ...targets,
            artists: behaviorArtists,
          },
        ),
      );

      completions.forEach(({ track, createdAt }) =>
        addWeightedMetadata(
          track,
          1.5 * recencyWeight(now - createdAt.getTime()),
          {
            ...targets,
            artists: behaviorArtists,
          },
        ),
      );

      replays.forEach(({ track, createdAt }) =>
        addWeightedMetadata(
          track,
          1.8 * recencyWeight(now - createdAt.getTime()),
          {
            ...targets,
            artists: behaviorArtists,
          },
        ),
      );

      progressEvents.forEach(({ track, createdAt }) =>
        addWeightedMetadata(
          track,
          0.5 * recencyWeight(now - createdAt.getTime()),
          {
            ...targets,
            artists: behaviorArtists,
          },
        ),
      );
    }

    // 4. Apply preferred language.
    if (preferredLang) {
      languageWeights.set(
        preferredLang,
        (languageWeights.get(preferredLang) || 0) + 1.5,
      );
    }

    // 5. Generate candidates.
    const candidateResult = await getTrackCandidates({
      userId,
      seedTrackId,
      focusArtistId,
      personalizationDisabled,
      hideExplicit,
      excludeRecent,
      follows,
      popular,
      favorites,
      history,
      completions,
      replays,
      playlistTracks,
      savedTracks,
      explicitArtists,
      behaviorArtists,
      genreWeights,
      tagWeights,
    });

    // 6. Score candidates.
    const scored = scoreTracks({
      candidates: candidateResult.candidates,
      popular,
      seed: candidateResult.seed,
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
    });

    // 7. Deduplicate and diversify.
    const deduplicated = deduplicateTracks(scored);

    const diversified = diversifyTracks(deduplicated, limit);
    if (limit > 1 && diversified.length && diversified.every((track) => track.isFollowedArtist)) {
      const discovery = deduplicated.find((track) => !track.isFollowedArtist && !diversified.some((item) => item.id === track.id));
      if (discovery) diversified[diversified.length - 1] = discovery;
    }
    return diversified.map(
      ({ artistKey: _artist, albumKey: _album, genreKey: _genre, isFollowedArtist: _followed, ...track }) =>
        track,
    );
  }
}

export const tracksService = new TracksService();
