import { Prisma } from '@prisma/client';
import { prisma } from '../config/db';
import {
  deduplicateTrackCandidates,
  diversify,
  recencyWeight,
  scoreRecommendation,
} from '../utils/recommendationScoring';
import { albumIdentity, albumReleaseIdentity, deduplicateAlbumCandidates } from '../utils/albumIdentity';

const trackSelect = {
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
  language: true,
  normalizedArtist: true,
  normalizedTitle: true,
  playCount: true,
  popularityScore: true,
  createdAt: true,
  musicFiles: { select: { id: true, trackId: true, fileName: true, fileSize: true, mimeType: true, audioHash: true } },
  artists: { select: { artistId: true, artist: { select: { id: true, name: true } } } },
  genres: { select: { genreId: true } },
  tags: { select: { tagId: true } },
} satisfies Prisma.TrackSelect;

type Candidate = Prisma.TrackGetPayload<{ select: typeof trackSelect }>;
const albumKey = (track: Candidate) => albumIdentity(track.album, track.albumArtist?.trim() || track.artist);
const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

function playableTrackWhere(userId: string): Prisma.TrackWhereInput {
  return {
    status: 'ACTIVE',
    musicFiles: { some: {} },
    OR: [
      { isPublic: true },
      { ownerId: userId },
      { accessGrants: { some: { userId } } },
    ],
  };
}

function topKeys(map: Map<string, number>, count: number): string[] {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, count)
    .map(([key]) => key);
}

function addWeightedMetadata(
  track: {
    artists?: Array<{ artistId: string }>;
    genres?: Array<{ genreId: string }>;
    tags?: Array<{ tagId: string }>;
    language?: string | null;
    movie?: string | null;
    releaseYear?: number | null;
  },
  weight: number,
  targets: {
    artists: Map<string, number>;
    genres: Map<string, number>;
    tags: Map<string, number>;
    languages: Map<string, number>;
    movies: Map<string, number>;
    years: number[];
  },
) {
  const bump = (map: Map<string, number>, key: string, amount: number) => {
    map.set(key, (map.get(key) || 0) + amount);
  };
  track.artists?.forEach(({ artistId }) => bump(targets.artists, artistId, weight));
  track.genres?.forEach(({ genreId }) => bump(targets.genres, genreId, weight));
  track.tags?.forEach(({ tagId }) => bump(targets.tags, tagId, weight));
  const lang = track.language?.trim().toLowerCase();
  if (lang) bump(targets.languages, lang, weight);
  const movie = track.movie?.trim().toLowerCase();
  if (movie) bump(targets.movies, movie, weight);
  if (track.releaseYear && track.releaseYear > 1900) targets.years.push(track.releaseYear);
}

export class RecommendationService {
  async tracks(
    userId: string,
    limit: number,
    seedTrackId?: string,
    excludeRecent = false,
    focusArtistId?: string,
  ) {
    const skipWindowStart = new Date(Date.now() - FOURTEEN_DAYS_MS);
    const signalTrackSelect = {
      artists: { select: { artistId: true } },
      genres: { select: { genreId: true } },
      tags: { select: { tagId: true } },
      language: true,
      movie: true,
      releaseYear: true,
    } as const;

    const [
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
      userPreference,
    ] = await Promise.all([
      prisma.favorite.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: { trackId: true, track: { select: signalTrackSelect } },
      }),
      prisma.playbackHistory.findMany({
        where: { userId },
        orderBy: { lastPlayedAt: 'desc' },
        take: 100,
        select: { trackId: true, lastPlayedAt: true, track: { select: signalTrackSelect } },
      }),
      prisma.userArtistFollow.findMany({ where: { userId }, select: { artistId: true } }),
      prisma.track.findMany({
        where: playableTrackWhere(userId),
        orderBy: [
          { popularityScore: 'desc' },
          { playCount: 'desc' },
          { createdAt: 'desc' },
          { id: 'asc' },
        ],
        take: 120,
        select: trackSelect,
      }),
      prisma.playbackEvent.findMany({
        where: { userId, type: 'COMPLETE' },
        orderBy: { createdAt: 'desc' },
        distinct: ['trackId'],
        take: 100,
        select: { trackId: true, createdAt: true, track: { select: signalTrackSelect } },
      }),
      prisma.playbackEvent.findMany({
        where: { userId, type: 'REPLAY' },
        orderBy: { createdAt: 'desc' },
        distinct: ['trackId'],
        take: 80,
        select: { trackId: true, createdAt: true, track: { select: signalTrackSelect } },
      }),
      prisma.playbackEvent.findMany({
        where: { userId, type: 'SKIP', createdAt: { gte: skipWindowStart } },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
          trackId: true,
          createdAt: true,
          track: { select: { artists: { select: { artistId: true } } } },
        },
      }),
      prisma.playbackEvent.findMany({
        where: { userId, type: 'PROGRESS', listenedDurationMs: { gte: 30_000 } },
        orderBy: { createdAt: 'desc' },
        distinct: ['trackId'],
        take: 50,
        select: { trackId: true, createdAt: true, track: { select: signalTrackSelect } },
      }),
      prisma.playlistTrack.findMany({
        where: { playlist: { userId } },
        orderBy: { createdAt: 'desc' },
        take: 150,
        select: { trackId: true, track: { select: signalTrackSelect } },
      }),
      prisma.userTrack?.findMany
        ? prisma.userTrack.findMany({
            where: { userId },
            orderBy: { createdAt: 'desc' },
            take: 150,
            select: { trackId: true, track: { select: signalTrackSelect } },
          })
        : Promise.resolve([]),
      prisma.userPreference?.findUnique
        ? prisma.userPreference.findUnique({
            where: { userId },
            select: { preferredLanguage: true, explicitContent: true, personalized: true },
          })
        : Promise.resolve(null),
    ]);

    const safeReplays = Array.isArray(replays) ? replays : [];
    const safeSkips = Array.isArray(skips) ? skips : [];
    const safeProgress = Array.isArray(progressEvents) ? progressEvents : [];
    const safePlaylists = Array.isArray(playlistTracks) ? playlistTracks : [];
    const safeSaved = Array.isArray(savedTracks) ? savedTracks : [];

    const personalizationDisabled = userPreference?.personalized === false;
    const hideExplicit = userPreference?.explicitContent === false;
    const preferredLang = userPreference?.preferredLanguage?.trim().toLowerCase() || '';

    const explicitArtists = new Map<string, number>();
    const behaviorArtists = new Map<string, number>();
    const genreWeights = new Map<string, number>();
    const tagWeights = new Map<string, number>();
    const languageWeights = new Map<string, number>();
    const movieWeights = new Map<string, number>();
    const preferredYears: number[] = [];

    const now = Date.now();
    if (!personalizationDisabled) {
      favorites.forEach(({ track }) =>
        addWeightedMetadata(track, 1.0, {
          artists: explicitArtists,
          genres: genreWeights,
          tags: tagWeights,
          languages: languageWeights,
          movies: movieWeights,
          years: preferredYears,
        }),
      );
      follows.forEach(({ artistId }) => {
        explicitArtists.set(artistId, (explicitArtists.get(artistId) || 0) + 1.0);
      });
      const playlistSeen = new Set<string>();
      safePlaylists.forEach(({ trackId, track }) => {
        if (playlistSeen.has(trackId)) return;
        playlistSeen.add(trackId);
        addWeightedMetadata(track, 0.75, {
          artists: explicitArtists,
          genres: genreWeights,
          tags: tagWeights,
          languages: languageWeights,
          movies: movieWeights,
          years: preferredYears,
        });
      });
      safeSaved.forEach(({ track }) =>
        addWeightedMetadata(track, 0.55, {
          artists: explicitArtists,
          genres: genreWeights,
          tags: tagWeights,
          languages: languageWeights,
          movies: movieWeights,
          years: preferredYears,
        }),
      );
      history.forEach(({ track, lastPlayedAt }) =>
        addWeightedMetadata(track, recencyWeight(now - lastPlayedAt.getTime()), {
          artists: behaviorArtists,
          genres: genreWeights,
          tags: tagWeights,
          languages: languageWeights,
          movies: movieWeights,
          years: preferredYears,
        }),
      );
      completions.forEach(({ track, createdAt }) =>
        addWeightedMetadata(track, 1.5 * recencyWeight(now - createdAt.getTime()), {
          artists: behaviorArtists,
          genres: genreWeights,
          tags: tagWeights,
          languages: languageWeights,
          movies: movieWeights,
          years: preferredYears,
        }),
      );
      safeReplays.forEach(({ track, createdAt }) =>
        addWeightedMetadata(track, 1.8 * recencyWeight(now - createdAt.getTime()), {
          artists: behaviorArtists,
          genres: genreWeights,
          tags: tagWeights,
          languages: languageWeights,
          movies: movieWeights,
          years: preferredYears,
        }),
      );
      safeProgress.forEach(({ track, createdAt }) =>
        addWeightedMetadata(track, 0.5 * recencyWeight(now - createdAt.getTime()), {
          artists: behaviorArtists,
          genres: genreWeights,
          tags: tagWeights,
          languages: languageWeights,
          movies: movieWeights,
          years: preferredYears,
        }),
      );
    }

    if (preferredLang) {
      languageWeights.set(preferredLang, (languageWeights.get(preferredLang) || 0) + 1.5);
    }

    // Fetch seed track explicitly before exclusion so similarity scoring actually has the seed!
    const seed =
      seedTrackId && prisma.track.findFirst
        ? await prisma.track.findFirst({
            where: { ...playableTrackWhere(userId), id: seedTrackId },
            select: trackSelect,
          })
        : undefined;

    const seedArtists = new Set(seed?.artists.map(({ artistId }) => artistId) || []);
    const seedGenres = new Set(seed?.genres.map(({ genreId }) => genreId) || []);
    const seedTags = new Set(seed?.tags.map(({ tagId }) => tagId) || []);
    const seedLanguage = seed?.language?.trim().toLowerCase() || '';
    const seedMovie = seed?.movie?.trim().toLowerCase() || '';

    // Expand candidate pool from seed neighborhood or user's top taste entities.
    const expansionOr: Prisma.TrackWhereInput[] = [];
    if (seed) {
      if (seedArtists.size) expansionOr.push({ artists: { some: { artistId: { in: [...seedArtists] } } } });
      if (seedGenres.size) expansionOr.push({ genres: { some: { genreId: { in: [...seedGenres] } } } });
      if (seedTags.size) expansionOr.push({ tags: { some: { tagId: { in: [...seedTags] } } } });
      if (seed.albumId) expansionOr.push({ albumId: seed.albumId });
      if (seedLanguage) expansionOr.push({ language: { equals: seed.language!, mode: 'insensitive' } });
    } else if (focusArtistId) {
      expansionOr.push({ artists: { some: { artistId: focusArtistId } } });
    } else if (!personalizationDisabled) {
      const topArtists = topKeys(
        new Map([...explicitArtists.entries(), ...behaviorArtists.entries()]),
        5,
      );
      const topGenres = topKeys(genreWeights, 5);
      const topTags = topKeys(tagWeights, 5);
      if (topArtists.length) expansionOr.push({ artists: { some: { artistId: { in: topArtists } } } });
      if (topGenres.length) expansionOr.push({ genres: { some: { genreId: { in: topGenres } } } });
      if (topTags.length) expansionOr.push({ tags: { some: { tagId: { in: topTags } } } });
    }

    const expansionTracks = expansionOr.length
      ? await prisma.track.findMany({
          where: { ...playableTrackWhere(userId), AND: [{ OR: expansionOr }] },
          orderBy: [{ popularityScore: 'desc' }, { playCount: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
          take: 80,
          select: { id: true },
        })
      : [];

    const ids = new Set<string>();
    expansionTracks.forEach((item) => ids.add(item.id));
    popular.forEach((track) => ids.add(track.id));
    if (!personalizationDisabled) {
      history.forEach((item) => ids.add(item.trackId));
      completions.forEach((item) => ids.add(item.trackId));
      safeReplays.forEach((item) => ids.add(item.trackId));
      safePlaylists.forEach((item) => ids.add(item.trackId));
      safeSaved.forEach((item) => ids.add(item.trackId));
    }

    const favoriteIds = new Set(favorites.map((item) => item.trackId));
    const recent = new Set(history.slice(0, 20).map((item) => item.trackId));
    const heavyHistory = new Set([
      ...recent,
      ...completions.slice(0, 20).map((item) => item.trackId),
    ]);
    const excluded = new Set<string>(excludeRecent ? [...heavyHistory] : []);
    if (seedTrackId) excluded.add(seedTrackId);

    const candidateIds = [...ids].filter((id) => !excluded.has(id) && !favoriteIds.has(id));
    const candidates: Candidate[] = await prisma.track.findMany({
      where: { ...playableTrackWhere(userId), id: { in: candidateIds.slice(0, 400) } },
      select: trackSelect,
      take: 400,
      orderBy: [{ popularityScore: 'desc' }, { playCount: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
    });

    const filteredCandidates = hideExplicit
      ? candidates.filter((track) => !track.explicit)
      : candidates;

    const catalogPopularity = new Map(
      popular.map((track, index) => {
        const rankScore = (popular.length - index) / Math.max(1, popular.length);
        const rawPop = Number(track.popularityScore || 0);
        const popValue = rawPop > 0 ? Math.min(1, Math.log10(rawPop + 1) / 3) : 0;
        return [track.id, popValue > 0 ? Math.max(rankScore * 0.5, popValue) : rankScore];
      }),
    );

    const trackSkipPenalty = new Map<string, number>();
    const artistSkipCount = new Map<string, number>();
    safeSkips.forEach(({ trackId, createdAt, track }) => {
      const penalty = 0.85 * recencyWeight(now - createdAt.getTime(), 7);
      trackSkipPenalty.set(trackId, Math.min(1, (trackSkipPenalty.get(trackId) || 0) + penalty));
      track?.artists?.forEach(({ artistId }) => {
        artistSkipCount.set(artistId, (artistSkipCount.get(artistId) || 0) + 1);
      });
    });

    const maxVal = (map: Map<string, number>) => Math.max(1, ...map.values());
    const followsSet = new Set(follows.map(({ artistId }) => artistId));
    const medianYear = preferredYears.length
      ? [...preferredYears].sort((a, b) => a - b)[Math.floor(preferredYears.length / 2)]
      : null;

    const hasUserSignals =
      !personalizationDisabled &&
      (explicitArtists.size > 0 ||
        behaviorArtists.size > 0 ||
        genreWeights.size > 0 ||
        tagWeights.size > 0 ||
        Boolean(preferredLang) ||
        Boolean(seed));

    const scored = filteredCandidates.map((track) => {
      const artists = track.artists.map(({ artistId }) => artistId);
      const explicitMatch =
        Math.max(0, ...artists.map((id) => explicitArtists.get(id) || 0)) / maxVal(explicitArtists);
      const historyScore =
        Math.max(0, ...artists.map((id) => behaviorArtists.get(id) || 0)) / maxVal(behaviorArtists);
      const isFollowed = artists.some((id) => followsSet.has(id));
      const focusBonus = focusArtistId && artists.includes(focusArtistId) ? 1 : 0;
      const artistSignal = isFollowed
        ? 1
        : focusBonus || Math.min(1, (explicitMatch * 0.5 + historyScore * 0.5) * 0.75);

      const genreOverlap = Math.max(
        0,
        ...track.genres.map(({ genreId }) => (genreWeights.get(genreId) || 0) / maxVal(genreWeights)),
      );
      const tagOverlap = Math.max(
        0,
        ...track.tags.map(({ tagId }) => (tagWeights.get(tagId) || 0) / maxVal(tagWeights)),
      );
      const trackLang = track.language?.trim().toLowerCase() || '';
      const langOverlap = trackLang ? (languageWeights.get(trackLang) || 0) / maxVal(languageWeights) : 0;
      const trackMovie = track.movie?.trim().toLowerCase() || '';
      const movieOverlap = trackMovie ? (movieWeights.get(trackMovie) || 0) / maxVal(movieWeights) : 0;
      const yearProximity =
        medianYear && track.releaseYear
          ? Math.max(0, 1 - Math.abs(track.releaseYear - medianYear) / 25)
          : 0;

      const metadataSignal = Math.min(
        1,
        Math.max(genreOverlap * 0.85, tagOverlap * 0.65) +
          langOverlap * 0.25 +
          movieOverlap * 0.15 +
          yearProximity * 0.10,
      );

      let seedSimilarity = 0;
      if (seed) {
        const sameArtist = artists.some((id) => seedArtists.has(id)) ? 1.0 : 0;
        const sameGenre = track.genres.some(({ genreId }) => seedGenres.has(genreId)) ? 0.8 : 0;
        const sameTag = track.tags.some(({ tagId }) => seedTags.has(tagId)) ? 0.6 : 0;
        const sameAlbum = seed.albumId && track.albumId === seed.albumId ? 0.35 : 0;
        const sameLang = seedLanguage && trackLang === seedLanguage ? 0.3 : 0;
        const sameMovie = seedMovie && trackMovie === seedMovie ? 0.3 : 0;
        const closeYear =
          seed.releaseYear && track.releaseYear && Math.abs(seed.releaseYear - track.releaseYear) <= 5
            ? 0.2
            : 0;
        seedSimilarity = Math.min(
          1,
          Math.max(sameArtist, sameGenre, sameTag) +
            (sameAlbum || sameMovie) * 0.25 +
            sameLang * 0.2 +
            closeYear * 0.15,
        );
      }

      const directSkip = trackSkipPenalty.get(track.id) || 0;
      const unrecoveredArtistSkip = artists.some((id) => {
        const skipsForArtist = artistSkipCount.get(id) || 0;
        return skipsForArtist >= 2 && !(explicitArtists.get(id) || 0) && !(behaviorArtists.get(id) || 0);
      })
        ? 0.3
        : 0;
      const skipPenalty = Math.min(1, Math.max(directSkip, unrecoveredArtistSkip));

      const popularity = catalogPopularity.get(track.id) ?? 0;
      const freshness = track.createdAt ? recencyWeight(now - track.createdAt.getTime(), 14) : 0;
      const hasPersonalRelevance =
        explicitMatch > 0 || historyScore > 0 || artistSignal > 0 || metadataSignal > 0 || seedSimilarity > 0;

      const score = scoreRecommendation({
        favorite: explicitMatch,
        history: historyScore,
        artist: artistSignal,
        metadata: metadataSignal,
        popularity,
        discovery: hasUserSignals || hasPersonalRelevance ? 0 : 1,
        seedSimilarity,
        skipPenalty,
        freshness,
        isSeeded: Boolean(seed),
      });

      const reason = seed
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
        isPersonalized: Boolean(hasPersonalRelevance && hasUserSignals),
        artistKey: artists[0] || track.normalizedArtist,
        albumKey: albumKey(track),
        genreKey: track.genres[0]?.genreId || trackLang || '',
      };
    });

    const deduplicated = deduplicateTrackCandidates(scored);
    return diversify(deduplicated, limit).map(({ artistKey: _a, albumKey: _b, genreKey: _g, ...track }) => track);
  }

  async albums(userId: string, limit: number) {
    const [rawAlbumGroups, favorites, history, saved, completions, follows] = await Promise.all([
      prisma.$queryRaw<
        Array<{
          albumId: string;
          album: string;
          albumArtist: string;
          albumCount: number;
          popularitySum: number;
          artistIds: string[];
          releaseYear: number | null;
          releaseDate: Date | null;
          thumbnailUrl: string | null;
        }>
      >`
        SELECT a."id" AS "albumId",
          a."name" AS "album",
          a."albumArtist" AS "albumArtist",
          COUNT(DISTINCT t."id")::int AS "albumCount",
          COALESCE(SUM(t."popularityScore"), 0)::float AS "popularitySum",
          COALESCE(ARRAY_AGG(DISTINCT ta."artistId") FILTER (WHERE ta."artistId" IS NOT NULL), ARRAY[]::text[]) AS "artistIds",
          a."releaseYear" AS "releaseYear",
          a."releaseDate" AS "releaseDate",
          a."thumbnailUrl" AS "thumbnailUrl"
        FROM "Album" a
        JOIN "Track" t ON t."albumId" = a."id"
        LEFT JOIN "TrackArtist" ta ON ta."trackId" = t."id"
        WHERE EXISTS (SELECT 1 FROM "MusicFile" mf WHERE mf."trackId" = t."id")
          AND t."status" = 'ACTIVE'::"TrackStatus"
          AND (
            t."isPublic" = TRUE
            OR t."ownerId" = ${userId}
            OR EXISTS (
              SELECT 1 FROM "TrackAccess" grant_row
              WHERE grant_row."trackId" = t."id" AND grant_row."userId" = ${userId}
            )
          )
        GROUP BY a."id"
        ORDER BY COALESCE(SUM(t."popularityScore"), 0) DESC, COUNT(DISTINCT t."id") DESC, a."name" ASC
        LIMIT 150
      `,
      prisma.favorite.findMany({
        where: { userId },
        take: 100,
        select: { track: { select: { albumId: true, album: true, albumArtist: true, artist: true, artists: { select: { artistId: true } } } } },
      }),
      prisma.playbackHistory.findMany({
        where: { userId },
        orderBy: { lastPlayedAt: 'desc' },
        take: 100,
        select: { trackId: true, lastPlayedAt: true, track: { select: { albumId: true, album: true, albumArtist: true, artist: true, artists: { select: { artistId: true } } } } },
      }),
      prisma.playlistTrack.findMany({
        where: { playlist: { userId }, track: { album: { not: null } } },
        take: 200,
        select: { trackId: true, track: { select: { albumId: true, album: true, albumArtist: true, artist: true, artists: { select: { artistId: true } } } } },
      }),
      prisma.playbackEvent.findMany({
        where: { userId, type: 'COMPLETE' },
        orderBy: { createdAt: 'desc' },
        distinct: ['trackId'],
        take: 100,
        select: { createdAt: true, track: { select: { albumId: true, album: true, albumArtist: true, artist: true, artists: { select: { artistId: true } } } } },
      }),
      prisma.userArtistFollow.findMany({ where: { userId }, select: { artistId: true } }),
    ]);

    const albumGroups = rawAlbumGroups;
    const favAlbumAffinity = new Map<string, number>();
    const histAlbumAffinity = new Map<string, number>();
    const artistAffinity = new Map<string, number>();

    const addAlbumSignal = (
      target: Map<string, number>,
      track: { albumId: string | null; album: string | null; albumArtist: string | null; artist: string; artists?: Array<{ artistId: string }> },
      weight: number,
    ) => {
      track.artists?.forEach(({ artistId }) => {
        artistAffinity.set(artistId, (artistAffinity.get(artistId) || 0) + weight);
      });
      if (!track.album?.trim()) return;
      const identity = track.albumId
        ? `album-id:${track.albumId}`
        : albumIdentity(track.album, track.albumArtist?.trim() || track.artist);
      target.set(identity, (target.get(identity) || 0) + weight);
    };

    follows.forEach(({ artistId }) => {
      artistAffinity.set(artistId, (artistAffinity.get(artistId) || 0) + 1.5);
    });
    favorites.forEach(({ track }) => addAlbumSignal(favAlbumAffinity, track, 2));
    const savedSeen = new Set<string>();
    saved.forEach(({ trackId, track }) => {
      if (savedSeen.has(trackId)) return;
      savedSeen.add(trackId);
      addAlbumSignal(favAlbumAffinity, track, 0.75);
    });
    const historySeen = new Set<string>();
    const now = Date.now();
    history.forEach(({ trackId, track, lastPlayedAt }) => {
      if (historySeen.has(trackId)) return;
      historySeen.add(trackId);
      addAlbumSignal(histAlbumAffinity, track, recencyWeight(now - lastPlayedAt.getTime()));
    });
    completions.forEach(({ track, createdAt }) =>
      addAlbumSignal(histAlbumAffinity, track, 1.5 * recencyWeight(now - createdAt.getTime())),
    );

    const maxFavAffinity = Math.max(1, ...favAlbumAffinity.values());
    const maxHistAffinity = Math.max(1, ...histAlbumAffinity.values());
    const maxArtistAffinity = Math.max(1, ...artistAffinity.values());
    const maxPopSum = Math.max(1, ...albumGroups.map((g) => Number(g.popularitySum || 0)));

    const scored = albumGroups.map((group) => {
      const name = group.album!.trim();
      const artist = (group.albumArtist || '').trim() || 'Unknown Artist';
      const metadataKey = albumIdentity(name, artist);
      const stableKey = `album-id:${group.albumId}`;
      const key = albumReleaseIdentity(name, artist, group.releaseYear, group.artistIds[0] || null);
      const favScore = Math.min(
        1,
        ((favAlbumAffinity.get(stableKey) || 0) + (favAlbumAffinity.get(metadataKey) || 0)) / maxFavAffinity,
      );
      const histScore = Math.min(
        1,
        ((histAlbumAffinity.get(stableKey) || 0) + (histAlbumAffinity.get(metadataKey) || 0)) / maxHistAffinity,
      );
      const artistScore = Math.min(
        1,
        Math.max(0, ...(group.artistIds || []).map((id) => (artistAffinity.get(id) || 0) / maxArtistAffinity)),
      );
      const sizeScore = Math.min(1, Math.log2(group.albumCount + 1) / 8);
      const popScore = Number(group.popularitySum || 0) > 0
        ? Math.min(1, Number(group.popularitySum) / maxPopSum) * 0.7 + sizeScore * 0.3
        : sizeScore;
      const hasAffinity = favScore > 0 || histScore > 0 || artistScore > 0;
      const score = scoreRecommendation({
        favorite: favScore,
        history: histScore,
        artist: artistScore,
        metadata: 0,
        popularity: popScore,
        discovery: hasAffinity ? 0 : 0.5,
      });
      return {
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
        reason: favScore > 0 || histScore > 0
          ? 'Related to your listening'
          : artistScore > 0
            ? 'From artists you listen to'
            : 'Popular in the playable catalog',
        tracks: [] as Array<{ id: string; title: string; artist: string; duration: number; thumbnailUrl: string | null }>,
      };
    });

    const ranked = deduplicateAlbumCandidates(scored).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    const selected: typeof ranked = [];
    const perArtist = new Map<string, number>();
    for (const album of ranked) {
      const count = perArtist.get(album.artist) || 0;
      if (count >= 2) continue;
      selected.push(album);
      perArtist.set(album.artist, count + 1);
      if (selected.length >= limit) break;
    }

    const selectedAlbumIds = selected.map((album) => album.albumId).filter((id): id is string => Boolean(id));
    if (selectedAlbumIds.length > 0 && prisma.track?.findMany) {
      const previewTracks = await prisma.track.findMany({
        where: { ...playableTrackWhere(userId), albumId: { in: selectedAlbumIds } },
        orderBy: [{ popularityScore: 'desc' }, { trackNumber: 'asc' }, { title: 'asc' }],
        take: selectedAlbumIds.length * 3,
        select: { id: true, albumId: true, title: true, artist: true, duration: true, thumbnailUrl: true },
      });
      if (Array.isArray(previewTracks)) {
        const tracksByAlbum = new Map<string, Array<{ id: string; title: string; artist: string; duration: number; thumbnailUrl: string | null }>>();
        previewTracks.forEach((track) => {
          if (!track.albumId) return;
          const list = tracksByAlbum.get(track.albumId) || [];
          if (list.length < 3) {
            list.push({
              id: track.id,
              title: track.title,
              artist: track.artist,
              duration: track.duration,
              thumbnailUrl: track.thumbnailUrl,
            });
            tracksByAlbum.set(track.albumId, list);
          }
        });
        selected.forEach((album) => {
          if (album.albumId) {
            album.tracks = tracksByAlbum.get(album.albumId) || [];
          }
        });
      }
    }

    return selected;
  }

  async artists(userId: string, limit: number) {
    const [history, favorites, savedTracks, follows, completions] = await Promise.all([
      prisma.playbackHistory.findMany({
        where: { userId },
        orderBy: { lastPlayedAt: 'desc' },
        take: 100,
        select: { trackId: true, lastPlayedAt: true, track: { select: { artists: { select: { artistId: true } }, genres: { select: { genreId: true } } } } },
      }),
      prisma.favorite.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: { track: { select: { artists: { select: { artistId: true } }, genres: { select: { genreId: true } } } } },
      }),
      prisma.playlistTrack.findMany({
        where: { playlist: { userId } },
        take: 200,
        select: {
          trackId: true,
          track: { select: { artists: { select: { artistId: true } }, genres: { select: { genreId: true } } } },
        },
      }),
      prisma.userArtistFollow.findMany({ where: { userId }, select: { artistId: true } }),
      prisma.playbackEvent.findMany({
        where: { userId, type: 'COMPLETE' },
        orderBy: { createdAt: 'desc' },
        distinct: ['trackId'],
        take: 100,
        select: { createdAt: true, track: { select: { artists: { select: { artistId: true } }, genres: { select: { genreId: true } } } } },
      }),
    ]);

    const artistAffinity = new Map<string, number>();
    const artistExplicitAffinity = new Map<string, number>();
    const artistHistoryAffinity = new Map<string, number>();
    const genreAffinity = new Map<string, number>();

    const addTrack = (
      track: { artists: { artistId: string }[]; genres: { genreId: string }[] },
      weight: number,
      target: Map<string, number>,
    ) => {
      track.artists.forEach(({ artistId }) => {
        artistAffinity.set(artistId, (artistAffinity.get(artistId) || 0) + weight);
        target.set(artistId, (target.get(artistId) || 0) + weight);
      });
      track.genres.forEach(({ genreId }) => genreAffinity.set(genreId, (genreAffinity.get(genreId) || 0) + weight));
    };

    const now = Date.now();
    const historySeen = new Set<string>();
    history.forEach(({ trackId, track, lastPlayedAt }) => {
      if (historySeen.has(trackId)) return;
      historySeen.add(trackId);
      addTrack(track, recencyWeight(now - lastPlayedAt.getTime()), artistHistoryAffinity);
    });
    completions.forEach(({ track, createdAt }) =>
      addTrack(track, 1.5 * recencyWeight(now - createdAt.getTime()), artistHistoryAffinity),
    );
    favorites.forEach(({ track }) => addTrack(track, 2, artistExplicitAffinity));
    const savedSeen = new Set<string>();
    savedTracks.forEach(({ trackId, track }) => {
      if (savedSeen.has(trackId)) return;
      savedSeen.add(trackId);
      addTrack(track, 0.75, artistExplicitAffinity);
    });

    const followedIds = new Set(follows.map(({ artistId }) => artistId));
    const preferredGenres = [...genreAffinity.keys()];
    const candidates = await prisma.artist.findMany({
      where: {
        id: { notIn: [...followedIds] },
        tracks: { some: { track: playableTrackWhere(userId) } },
        ...((preferredGenres.length || artistAffinity.size)
          ? {
              OR: [
                ...(artistAffinity.size ? [{ id: { in: [...artistAffinity.keys()] } }] : []),
                ...(preferredGenres.length
                  ? [{ tracks: { some: { track: { ...playableTrackWhere(userId), genres: { some: { genreId: { in: preferredGenres } } } } } } }]
                  : []),
              ],
            }
          : {}),
      },
      select: {
        id: true,
        name: true,
        normalizedName: true,
        coverUrl: true,
        coverMimeType: true,
        coverUpdatedAt: true,
      },
      take: 300,
      orderBy: [{ tracks: { _count: 'desc' } }, { name: 'asc' }],
    });

    const genresByArtist = candidates.length
      ? await prisma.$queryRaw<Array<{ artistId: string; genreId: string }>>`
          SELECT ta."artistId" AS "artistId", tg."genreId" AS "genreId"
          FROM "TrackArtist" ta
          JOIN "TrackGenre" tg ON tg."trackId" = ta."trackId"
          JOIN "Track" t ON t."id" = ta."trackId"
          WHERE ta."artistId" IN (${Prisma.join(candidates.map(({ id }) => id))})
            AND EXISTS (SELECT 1 FROM "MusicFile" mf WHERE mf."trackId" = t."id")
            AND t."status" = 'ACTIVE'::"TrackStatus"
            AND (
              t."isPublic" = TRUE
              OR t."ownerId" = ${userId}
              OR EXISTS (
                SELECT 1 FROM "TrackAccess" grant_row
                WHERE grant_row."trackId" = t."id" AND grant_row."userId" = ${userId}
              )
            )
          GROUP BY ta."artistId", tg."genreId"
        `
      : [];

    const genresForArtist = new Map<string, Set<string>>();
    genresByArtist.forEach(({ artistId, genreId }) => {
      const set = genresForArtist.get(artistId) || new Set<string>();
      set.add(genreId);
      genresForArtist.set(artistId, set);
    });

    const genreRows = genresForArtist.size
      ? await prisma.genre.findMany({
          where: { id: { in: [...new Set([...genresForArtist.values()].flatMap((ids) => [...ids]))] } },
          select: { id: true, name: true },
        })
      : [];
    const genreNames = new Map(genreRows.map(({ id, name }) => [id, name]));

    const artistStats = candidates.length
      ? await prisma.$queryRaw<Array<{ artistId: string; trackCount: number; albumCount: number; popularitySum: number }>>`
          SELECT ta."artistId" AS "artistId",
            COUNT(DISTINCT t."id")::int AS "trackCount",
            COUNT(DISTINCT COALESCE(
              t."albumId",
              CASE WHEN NULLIF(BTRIM(t."album"), '') IS NOT NULL THEN
                LOWER(COALESCE(NULLIF(BTRIM(t."albumArtist"), ''), BTRIM(t."artist"))) || '::' || LOWER(BTRIM(t."album"))
              END
            ))::int AS "albumCount",
            COALESCE(SUM(t."popularityScore"), 0)::float AS "popularitySum"
          FROM "TrackArtist" ta
          JOIN "Track" t ON t."id" = ta."trackId"
          WHERE ta."artistId" IN (${Prisma.join(candidates.map(({ id }) => id))})
            AND EXISTS (SELECT 1 FROM "MusicFile" mf WHERE mf."trackId" = t."id")
            AND t."status" = 'ACTIVE'::"TrackStatus"
            AND (
              t."isPublic" = TRUE
              OR t."ownerId" = ${userId}
              OR EXISTS (
                SELECT 1 FROM "TrackAccess" grant_row
                WHERE grant_row."trackId" = t."id" AND grant_row."userId" = ${userId}
              )
            )
          GROUP BY ta."artistId"
        `
      : [];

    const statsByArtist = new Map(artistStats.map((stats) => [stats.artistId, stats]));
    const maxExplicit = Math.max(1, ...artistExplicitAffinity.values());
    const maxHist = Math.max(1, ...artistHistoryAffinity.values());
    const maxAffinity = Math.max(1, ...artistAffinity.values());
    const maxGenre = Math.max(1, ...genreAffinity.values());
    const maxPopSum = Math.max(1, ...artistStats.map((s) => Number(s.popularitySum || 0)));

    const ranked = candidates
      .map((candidate) => {
        const ids = genresForArtist.get(candidate.id) || new Set<string>();
        const knownAffinity = artistAffinity.get(candidate.id) || 0;
        const explicitScore = Math.min(1, (artistExplicitAffinity.get(candidate.id) || 0) / maxExplicit);
        const historyScore = Math.min(1, (artistHistoryAffinity.get(candidate.id) || 0) / maxHist);
        const genreScore = Math.max(0, ...[...ids].map((id) => (genreAffinity.get(id) || 0) / maxGenre));
        const artistSignal = Math.min(1, knownAffinity / maxAffinity);
        const stats = statsByArtist.get(candidate.id) || { trackCount: 0, albumCount: 0, popularitySum: 0 };
        const sizeScore = Math.min(1, Math.log2(stats.trackCount + 1) / 8);
        const popularity = Number(stats.popularitySum || 0) > 0
          ? Math.min(1, Number(stats.popularitySum) / maxPopSum) * 0.7 + sizeScore * 0.3
          : sizeScore;
        const hasPersonalSignal = artistSignal > 0 || genreScore > 0;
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
          reason: artistSignal > 0
            ? 'Connected to artists you listen to'
            : genreScore > 0
              ? 'Matches your genre preferences'
              : 'Popular in the playable catalog',
        };
      })
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

    const result: typeof ranked = [];
    const seenNames = new Set<string>();
    for (const artist of ranked) {
      if (seenNames.has(artist.normalizedName)) continue;
      seenNames.add(artist.normalizedName);
      result.push(artist);
      if (result.length >= limit) break;
    }
    return result;
  }
}

export const recommendationService = new RecommendationService();
