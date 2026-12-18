import { PlaybackMetricType } from '@prisma/client';
import { Request, Response } from 'express';
import { prisma } from '../config/db';
import { canUserPlayTrack } from '../services/playbackAuthorizationService';
import { getPlaybackMetricSummary } from '../services/playbackMetricsService';
import { getRenditionWorkerMetricSummary } from '../services/renditionMetricsService';
import { isUuid } from '../middleware/validateUuidParams';

function isPlaybackMetricType(
  value: unknown,
): value is PlaybackMetricType {
  return Object.values(PlaybackMetricType).some(
    (metricType) => metricType === value,
  );
}

export async function recordPlaybackMetric(
  req: Request,
  res: Response,
) {
  const { eventId, trackId, type, valueMs } = req.body || {};
  const userId = req.user!.id;

  if (
    typeof eventId !== 'string' ||
    eventId.length < 8 ||
    eventId.length > 128 ||
    !isUuid(trackId) ||
    !isPlaybackMetricType(type) ||
    !Number.isInteger(valueMs) ||
    valueMs < 0 ||
    valueMs > 3_600_000 ||
    (type === PlaybackMetricType.REBUFFER && valueMs === 0)
  ) {
    return res.status(400).json({ error: 'Invalid playback metric.' });
  }

  try {
    if (!(await canUserPlayTrack(userId, trackId))) {
      return res.status(404).json({ error: 'Track not found.' });
    }

    await prisma.playbackMetric.upsert({
      where: { eventId },
      create: {
        eventId,
        type,
        valueMs,
      },
      update: {},
    });

    return res.status(202).json({ accepted: true });
  } catch (error) {
    console.error('[PLAYBACK_METRICS] Failed to record metric.', {
      requestId: req.header('X-Request-ID') || '-',
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
    return res.status(500).json({ error: 'Unable to record playback metric.' });
  }
}

export async function getPlaybackMetricsSummary(
  _req: Request,
  res: Response,
) {
  try {
    const summary = await getPlaybackMetricSummary();
    return res.status(200).json(summary);
  } catch (error) {
    console.error('[PLAYBACK_METRICS] Failed to load summary.', {
      requestId: _req.header('X-Request-ID') || '-',
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
    return res.status(500).json({ error: 'Unable to load playback metrics.' });
  }
}

export async function getRenditionWorkerMetricsSummary(
  _req: Request,
  res: Response,
) {
  if (process.env.RENDITION_METRICS_ENABLED !== 'true') {
    return res.status(503).json({
      error: 'Rendition worker metrics are not enabled.',
    });
  }

  try {
    const summary = await getRenditionWorkerMetricSummary();
    return res.status(200).json(summary);
  } catch (error) {
    console.error('[RENDITION_METRICS] Failed to load summary.', {
      requestId: _req.header('X-Request-ID') || '-',
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
    return res.status(500).json({
      error: 'Unable to load rendition worker metrics.',
    });
  }
}
