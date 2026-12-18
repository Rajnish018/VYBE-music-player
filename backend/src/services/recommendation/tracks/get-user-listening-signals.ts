import { withRecommendationDbLimit } from '../shared/recommendation-db';
import { prisma } from '../../../config/db';
import {
  signalTrackSelect,
  trackSelect,
} from '../shared/recommendation.types';
import { FOURTEEN_DAYS_MS } from '../shared/recommendation.constants';

export async function getUserListeningSignals(userId: string) {
  const skipWindowStart = new Date(Date.now() - FOURTEEN_DAYS_MS);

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
  ] = await Promise.all([
    // User favorites
    withRecommendationDbLimit(() => prisma.favorite.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        trackId: true,
        track: { select: signalTrackSelect },
      },
    })),

    // Listening history
    withRecommendationDbLimit(() => prisma.playbackHistory.findMany({
      where: { userId },
      orderBy: { lastPlayedAt: 'desc' },
      take: 100,
      select: {
        trackId: true,
        lastPlayedAt: true,
        track: { select: signalTrackSelect },
      },
    })),

    // Followed artists
    withRecommendationDbLimit(() => prisma.userArtistFollow.findMany({
      where: { userId },
      select: { artistId: true },
    })),

    // Popular playable tracks
    withRecommendationDbLimit(() => prisma.track.findMany({
      where: {
        status: 'ACTIVE',
        musicFiles: { some: {} },
        OR: [
          { isPublic: true },
          { ownerId: userId },
          { accessGrants: { some: { userId } } },
        ],
      },
      orderBy: [
        { popularityScore: 'desc' },
        { playCount: 'desc' },
        { createdAt: 'desc' },
        { id: 'asc' },
      ],
      take: 120,
      select: trackSelect,
    })),

    // Completed tracks
    withRecommendationDbLimit(() => prisma.playbackEvent.findMany({
      where: { userId, type: 'COMPLETE' },
      orderBy: { createdAt: 'desc' },
      distinct: ['trackId'],
      take: 100,
      select: {
        trackId: true,
        createdAt: true,
        track: { select: signalTrackSelect },
      },
    })),

    // Replayed tracks
    withRecommendationDbLimit(() => prisma.playbackEvent.findMany({
      where: { userId, type: 'REPLAY' },
      orderBy: { createdAt: 'desc' },
      distinct: ['trackId'],
      take: 80,
      select: {
        trackId: true,
        createdAt: true,
        track: { select: signalTrackSelect },
      },
    })),

    // Skipped tracks during the last 14 days
    withRecommendationDbLimit(() => prisma.playbackEvent.findMany({
      where: {
        userId,
        type: 'SKIP',
        createdAt: { gte: skipWindowStart },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        trackId: true,
        createdAt: true,
        track: {
          select: {
            artists: {
              select: { artistId: true },
            },
          },
        },
      },
    })),

    // Tracks with at least 30 seconds of progress
    withRecommendationDbLimit(() => prisma.playbackEvent.findMany({
      where: {
        userId,
        type: 'PROGRESS',
        listenedDurationMs: { gte: 30_000 },
      },
      orderBy: { createdAt: 'desc' },
      distinct: ['trackId'],
      take: 50,
      select: {
        trackId: true,
        createdAt: true,
        track: { select: signalTrackSelect },
      },
    })),

    // Playlist tracks
    withRecommendationDbLimit(() => prisma.playlistTrack.findMany({
      where: { playlist: { userId } },
      orderBy: { createdAt: 'desc' },
      take: 150,
      select: {
        trackId: true,
        track: { select: signalTrackSelect },
      },
    })),

    // Saved tracks (optional model)
    prisma.userTrack?.findMany
      ? withRecommendationDbLimit(() => prisma.userTrack.findMany({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          take: 150,
          select: {
            trackId: true,
            track: { select: signalTrackSelect },
          },
        }))
      : Promise.resolve([]),
  ]);

  return {
    favorites,
    history,
    follows,
    popular,
    completions,
    replays: Array.isArray(replays) ? replays : [],
    skips: Array.isArray(skips) ? skips : [],
    progressEvents: Array.isArray(progressEvents) ? progressEvents : [],
    playlistTracks: Array.isArray(playlistTracks) ? playlistTracks : [],
    savedTracks: Array.isArray(savedTracks) ? savedTracks : [],
  };
}
