import { withRecommendationDbLimit } from '../shared/recommendation-db';
import { prisma } from '../../../config/db';
import { playableTrackWhere } from '../shared/playable-track';
import { getUserArtistSignals } from './get-user-artist-signals';

type ArtistSignals = Awaited<
  ReturnType<typeof getUserArtistSignals>
>;

export async function getArtistCandidates(
  userId: string,
  signals: ArtistSignals,
) {
  const {
    follows,
    history,
    favorites,
    savedTracks,
    completions,
  } = signals;

  const artistAffinity = new Map<string, number>();
  const genreAffinity = new Map<string, number>();

  const addTrack = (
    track: {
      artists: { artistId: string }[];
      genres: { genreId: string }[];
    },
  ) => {
    track.artists.forEach(({ artistId }) => {
      artistAffinity.set(
        artistId,
        (artistAffinity.get(artistId) || 0) + 1,
      );
    });

    track.genres.forEach(({ genreId }) => {
      genreAffinity.set(
        genreId,
        (genreAffinity.get(genreId) || 0) + 1,
      );
    });
  };

  history.forEach(({ track }) => addTrack(track));
  completions.forEach(({ track }) => addTrack(track));
  favorites.forEach(({ track }) => addTrack(track));
  savedTracks.forEach(({ track }) => addTrack(track));

  const followedIds = new Set(
    follows.map(({ artistId }) => artistId),
  );

  if (followedIds.size) {
    const followedTracks = await withRecommendationDbLimit(() => prisma.track.findMany({
      where: { ...playableTrackWhere(userId), artists: { some: { artistId: { in: [...followedIds] } } } },
      select: { artists: { select: { artistId: true } }, genres: { select: { genreId: true } } },
      take: 100,
      orderBy: { createdAt: 'desc' },
    }));
    followedTracks.forEach(addTrack);
  }

  const preferredGenres = [...genreAffinity.keys()];

  const candidates = await withRecommendationDbLimit(() => prisma.artist.findMany({
    where: {
      status: 'PUBLISHED',
      id: {
        notIn: [...followedIds],
      },

      tracks: {
        some: {
          track: playableTrackWhere(userId),
        },
      },

      ...(preferredGenres.length || artistAffinity.size
        ? {
            OR: [
              ...(artistAffinity.size
                ? [
                    {
                      id: {
                        in: [...artistAffinity.keys()],
                      },
                    },
                  ]
                : []),

              ...(preferredGenres.length
                ? [
                    {
                      tracks: {
                        some: {
                          track: {
                            ...playableTrackWhere(userId),
                            genres: {
                              some: {
                                genreId: {
                                  in: preferredGenres,
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  ]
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

    orderBy: [
      {
        tracks: {
          _count: 'desc',
        },
      },
      {
        name: 'asc',
      },
    ],
  }));

  return candidates;
}
