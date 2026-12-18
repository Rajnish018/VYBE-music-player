import { withRecommendationDbLimit } from '../shared/recommendation-db';
import { prisma } from '../../../config/db';

export async function getUserAlbumSignals(userId: string) {
  const [
    favorites,
    history,
    saved,
    completions,
    follows,
  ] = await Promise.all([
    // 1. User favorites
    withRecommendationDbLimit(() => prisma.favorite.findMany({
      where: { userId },
      take: 100,
      select: {
        track: {
          select: {
            albumId: true,
            album: true,
            albumArtist: true,
            artist: true,
            artists: {
              select: {
                artistId: true,
              },
            },
          },
        },
      },
    })),

    // 2. Listening history
    withRecommendationDbLimit(() => prisma.playbackHistory.findMany({
      where: { userId },
      orderBy: {
        lastPlayedAt: 'desc',
      },
      take: 100,
      select: {
        trackId: true,
        lastPlayedAt: true,
        track: {
          select: {
            albumId: true,
            album: true,
            albumArtist: true,
            artist: true,
            artists: {
              select: {
                artistId: true,
              },
            },
          },
        },
      },
    })),

    // 3. Tracks saved through playlists
    withRecommendationDbLimit(() => prisma.playlistTrack.findMany({
      where: {
        playlist: { userId },
        track: { album: { not: null } },
      },
      take: 200,
      select: {
        trackId: true,
        track: {
          select: {
            albumId: true,
            album: true,
            albumArtist: true,
            artist: true,
            artists: {
              select: {
                artistId: true,
              },
            },
          },
        },
      },
    })),

    // 4. Completed tracks
    withRecommendationDbLimit(() => prisma.playbackEvent.findMany({
      where: {
        userId,
        type: 'COMPLETE',
      },
      orderBy: {
        createdAt: 'desc',
      },
      distinct: ['trackId'],
      take: 100,
      select: {
        createdAt: true,
        track: {
          select: {
            albumId: true,
            album: true,
            albumArtist: true,
            artist: true,
            artists: {
              select: {
                artistId: true,
              },
            },
          },
        },
      },
    })),

    // 5. Followed artists
    withRecommendationDbLimit(() => prisma.userArtistFollow.findMany({
      where: { userId },
      select: {
        artistId: true,
      },
    })),
  ]);

  return {
    favorites,
    history,
    saved,
    completions,
    follows,
  };
}