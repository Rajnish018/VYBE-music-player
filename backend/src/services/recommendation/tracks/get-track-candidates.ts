import { withRecommendationDbLimit } from '../shared/recommendation-db';
import { prisma } from '../../../config/db';
import { playableTrackWhere } from '../shared/playable-track';
import { RECOMMENDATION_LIMITS } from '../shared/recommendation.constants';
import { Candidate, trackSelect } from '../shared/recommendation.types';
import { Prisma } from '@prisma/client';

type TrackIdSignal = {
    trackId: string;
};

type GetTrackCandidatesParams = {
    userId: string;
    seedTrackId?: string;
    focusArtistId?: string;
    personalizationDisabled: boolean;
    hideExplicit: boolean;
    excludeRecent: boolean;
    follows: Array<{ artistId: string }>;

    popular: Candidate[];
    favorites: TrackIdSignal[];
    history: TrackIdSignal[];
    completions: TrackIdSignal[];
    replays: TrackIdSignal[];
    playlistTracks: TrackIdSignal[];
    savedTracks: TrackIdSignal[];

    explicitArtists: Map<string, number>;
    behaviorArtists: Map<string, number>;
    genreWeights: Map<string, number>;
    tagWeights: Map<string, number>;
};

function topKeys(map: Map<string, number>, count: number): string[] {
    return [...map.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, count)
        .map(([key]) => key);
}

export async function getTrackCandidates({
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
}: GetTrackCandidatesParams) {
    // 1. Fetch seed track before excluding it from recommendations.
    const seed =
        seedTrackId && prisma.track.findFirst
            ? await withRecommendationDbLimit(() => prisma.track.findFirst({
                where: {
                    ...playableTrackWhere(userId),
                    id: seedTrackId,
                },
                select: trackSelect,
            }))
            : undefined;

    // 2. Build candidate expansion conditions.
    const expansionOr: Prisma.TrackWhereInput[] = [];

    if (seed) {
        const seedArtists = seed.artists.map(({ artistId }) => artistId);
        const seedGenres = seed.genres.map(({ genreId }) => genreId);
        const seedTags = seed.tags.map(({ tagId }) => tagId);

        if (seedArtists.length) {
            expansionOr.push({
                artists: { some: { artistId: { in: seedArtists } } },
            });
        }

        if (seedGenres.length) {
            expansionOr.push({
                genres: { some: { genreId: { in: seedGenres } } },
            });
        }

        if (seedTags.length) {
            expansionOr.push({
                tags: { some: { tagId: { in: seedTags } } },
            });
        }

        if (seed.albumId) {
            expansionOr.push({ albumId: seed.albumId });
        }

        if (seed.language?.trim()) {
            expansionOr.push({
                language: {
                    equals: seed.language,
                    mode: 'insensitive',
                },
            });
        }
    } else if (focusArtistId) {
        expansionOr.push({
            artists: { some: { artistId: focusArtistId } },
        });
    } else if (!personalizationDisabled) {
        const topArtists = topKeys(
            new Map([
                ...explicitArtists.entries(),
                ...behaviorArtists.entries(),
            ]),
            5,
        );

        const topGenres = topKeys(genreWeights, 5);
        const topTags = topKeys(tagWeights, 5);

        if (topArtists.length) {
            expansionOr.push({
                artists: { some: { artistId: { in: topArtists } } },
            });
        }

        if (topGenres.length) {
            expansionOr.push({
                genres: { some: { genreId: { in: topGenres } } },
            });
        }

        if (topTags.length) {
            expansionOr.push({
                tags: { some: { tagId: { in: topTags } } },
            });
        }
    }

    // 3. Fetch tracks related to the seed or user preferences.
    const expansionTracks = expansionOr.length
        ? await withRecommendationDbLimit(() => prisma.track.findMany({
            where: {
                ...playableTrackWhere(userId),
                AND: [{ OR: expansionOr }],
            },
            orderBy: [
                { popularityScore: 'desc' },
                { playCount: 'desc' },
                { createdAt: 'desc' },
                { id: 'asc' },
            ],
            take: 80,
            select: { id: true },
        }))
        : [];

    // 4. Combine candidate IDs from all sources.
    const ids = new Set<string>();

    expansionTracks.forEach(({ id }) => ids.add(id));
    popular.forEach(({ id }) => ids.add(id));

    if (!personalizationDisabled && follows.length) {
        const followedReleases = await withRecommendationDbLimit(() => prisma.track.findMany({
            where: {
                releaseDate: { gte: new Date(Date.now() - 90 * 86_400_000), lte: new Date() },
                artists: { some: { artistId: { in: follows.map((follow) => follow.artistId) }, artist: { status: 'PUBLISHED' } } },
                AND: [playableTrackWhere(userId), { OR: [{ albumId: null }, { albumRecord: { status: 'PUBLISHED' } }] }],
            },
            orderBy: [{ releaseDate: 'desc' }, { id: 'asc' }],
            take: 40,
            select: { id: true },
        }));
        followedReleases.forEach(({ id }) => ids.add(id));
    }

    if (!personalizationDisabled) {
        history.forEach(({ trackId }) => ids.add(trackId));
        completions.forEach(({ trackId }) => ids.add(trackId));
        replays.forEach(({ trackId }) => ids.add(trackId));
        playlistTracks.forEach(({ trackId }) => ids.add(trackId));
        savedTracks.forEach(({ trackId }) => ids.add(trackId));
    }

    // 5. Exclude favorites, recently played tracks when requested,
    // and the seed track itself.
    const favoriteIds = new Set(
        favorites.map(({ trackId }) => trackId),
    );

    const recent = new Set(
        history.slice(0, 20).map(({ trackId }) => trackId),
    );

    const heavyHistory = new Set([
        ...recent,
        ...completions.slice(0, 20).map(({ trackId }) => trackId),
    ]);

    const excluded = new Set<string>();

    if (excludeRecent) {
        heavyHistory.forEach((id) => excluded.add(id));
    }

    if (seedTrackId) {
        excluded.add(seedTrackId);
    }

    const candidateIds = [...ids].filter(
        (id) => !excluded.has(id) && !favoriteIds.has(id),
    );

    // 6. Fetch complete candidate records.
    const candidates: Candidate[] = await withRecommendationDbLimit(() => prisma.track.findMany({
        where: {
            ...playableTrackWhere(userId),
            id: {
                in: candidateIds.slice(
                    0,
                    RECOMMENDATION_LIMITS.TRACK_CANDIDATES,
                ),
            },
        },
        select: trackSelect,
        take: RECOMMENDATION_LIMITS.TRACK_CANDIDATES,
        orderBy: [
            { popularityScore: 'desc' },
            { playCount: 'desc' },
            { createdAt: 'desc' },
            { id: 'asc' },
        ],
    }));

    // 7. Apply the explicit-content preference.
    const filteredCandidates = hideExplicit
        ? candidates.filter((track) => !track.explicit)
        : candidates;

    return {
        seed,
        candidates: filteredCandidates,
        favoriteIds,
        heavyHistory,
    };
}
