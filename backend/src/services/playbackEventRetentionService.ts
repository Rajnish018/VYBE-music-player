import { prisma } from '../config/db';

export const PLAYBACK_EVENT_RETENTION_DAYS = 90;

const retentionWindowMs =
  PLAYBACK_EVENT_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export function getPlaybackEventCutoff(now = new Date()): Date {
  return new Date(now.getTime() - retentionWindowMs);
}

export async function pruneExpiredPlaybackEvents(now = new Date()) {
  return prisma.playbackEvent.deleteMany({
    where: {
      createdAt: {
        lt: getPlaybackEventCutoff(now),
      },
    },
  });
}
