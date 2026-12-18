import { randomUUID } from 'node:crypto';
import {
  AudioRenditionProfile,
  RenditionWorkerOutcome,
} from '@prisma/client';
import { prisma } from '../config/db';

export const RENDITION_METRIC_RETENTION_DAYS = 30;

const retentionWindowMs =
  RENDITION_METRIC_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export function getRenditionMetricCutoff(now = new Date()): Date {
  return new Date(now.getTime() - retentionWindowMs);
}

export async function recordRenditionWorkerMetric(
  profile: AudioRenditionProfile,
  outcome: RenditionWorkerOutcome,
  durationMs: number,
): Promise<void> {
  if (!Number.isSafeInteger(durationMs) || durationMs < 0) {
    throw new Error('Rendition worker duration must be a non-negative integer.');
  }

  await prisma.renditionWorkerMetric.create({
    data: {
      eventId: randomUUID(),
      profile,
      outcome,
      durationMs,
    },
  });
}

export async function pruneExpiredRenditionWorkerMetrics(now = new Date()) {
  return prisma.renditionWorkerMetric.deleteMany({
    where: {
      createdAt: {
        lt: getRenditionMetricCutoff(now),
      },
    },
  });
}

export async function getRenditionWorkerMetricSummary(now = new Date()) {
  const windowStart = getRenditionMetricCutoff(now);
  const metrics = await prisma.renditionWorkerMetric.groupBy({
    by: ['profile', 'outcome'],
    where: {
      createdAt: {
        gte: windowStart,
      },
    },
    _avg: {
      durationMs: true,
    },
    _count: {
      _all: true,
    },
  });

  return {
    windowStart: windowStart.toISOString(),
    retentionDays: RENDITION_METRIC_RETENTION_DAYS,
    metrics: metrics.map((metric) => ({
      profile: metric.profile,
      outcome: metric.outcome,
      count: metric._count._all,
      averageDurationMs: metric._avg.durationMs,
    })),
  };
}
