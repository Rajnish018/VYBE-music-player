import { withRecommendationDbLimit } from '../shared/recommendation-db';
import { prisma } from '../../../config/db';

export async function getUserArtistSignals(userId: string) {
  const [
    history,
    favorites,
    savedTracks,
    follows,
    completions,
  ] = await Promise.all([
    // Listening history
    withRecommendationDbLimit(() => prisma.playbackHistory.findMany({
      where: { userId },
      orderBy: { lastPlayedAt: 'desc' },
      take: 100,
      select: {
        trackId: true,
        lastPlayedAt: true,
        track: {
          select: {
            artists: {
              select: { artistId: true },
            },
            genres: {
              select: { genreId: true },
            },
          },
        },
      },
    })),

    // Favorite tracks
    withRecommendationDbLimit(() => prisma.favorite.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        track: {
          select: {
            artists: {
              select: { artistId: true },
            },
            genres: {
              select: { genreId: true },
            },
          },
        },
      },
    })),

    // Saved playlist tracks
    withRecommendationDbLimit(() => prisma.playlistTrack.findMany({
      where: {
        playlist: { userId },
      },
      take: 200,
      select: {
        trackId: true,
        track: {
          select: {
            artists: {
              select: { artistId: true },
            },
            genres: {
              select: { genreId: true },
            },
          },
        },
      },
    })),

    // Followed artists
    withRecommendationDbLimit(() => prisma.userArtistFollow.findMany({
      where: { userId },
      select: { artistId: true },
    })),

    // Completed tracks
    withRecommendationDbLimit(() => prisma.playbackEvent.findMany({
      where: {
        userId,
        type: 'COMPLETE',
      },
      orderBy: { createdAt: 'desc' },
      distinct: ['trackId'],
      take: 100,
      select: {
        createdAt: true,
        track: {
          select: {
            artists: {
              select: { artistId: true },
            },
            genres: {
              select: { genreId: true },
            },
          },
        },
      },
    })),
  ]);

  return {
    history,
    favorites,
    savedTracks,
    follows,
    completions,
  };
}