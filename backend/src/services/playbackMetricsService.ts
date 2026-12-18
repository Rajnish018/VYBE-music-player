import { prisma } from '../config/db';

export const PLAYBACK_METRIC_RETENTION_DAYS = 30;

const retentionWindowMs =
  PLAYBACK_METRIC_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export function getPlaybackMetricCutoff(now = new Date()): Date {
  return new Date(now.getTime() - retentionWindowMs);
}

export async function pruneExpiredPlaybackMetrics(now = new Date()) {
  return prisma.playbackMetric.deleteMany({
    where: {
      createdAt: {
        lt: getPlaybackMetricCutoff(now),
      },
    },
  });
}

export async function getPlaybackMetricSummary(now = new Date()) {
  const windowStart = getPlaybackMetricCutoff(now);
  const metrics = await prisma.playbackMetric.groupBy({
    by: ['type'],
    where: {
      createdAt: {
        gte: windowStart,
      },
    },
    _avg: {
      valueMs: true,
    },
    _count: {
      _all: true,
    },
  });

  return {
    windowStart: windowStart.toISOString(),
    retentionDays: PLAYBACK_METRIC_RETENTION_DAYS,
    metrics: metrics.map((metric) => ({
      type: metric.type,
      count: metric._count._all,
      averageValueMs: metric._avg.valueMs,
    })),
  };
}
