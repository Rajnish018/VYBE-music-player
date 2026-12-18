import { Response } from 'express';
import { randomUUID } from 'crypto';
import { AuthRequest } from '../middleware/auth.middleware';
import { prisma } from '../config/db';
import { canUserPlayTrack } from '../services/playbackAuthorizationService';
import { redisKeys, redisService, redisTtl } from '../services/redisService';
import { recommendationService } from '../services/recommendationService';
import { deduplicateAlbumCandidates } from '../utils/albumIdentity';
import { isArtistId, isUuid } from '../middleware/validateUuidParams';
import { parseIntegerQuery } from '../utils/apiContract';
import { validatePlaybackEvent } from '../utils/playbackEventContract';
import {
  coalesceRecommendation,
  withRecommendationGenerationLimit,
} from '../services/recommendation/shared/recommendation-db';

export async function getRecommendedTracks(req: AuthRequest, res: Response) {
  try {
    const userId = req.user!.id;
    const limitResult = parseIntegerQuery(req.query.limit, {
      name: 'limit',
      defaultValue: 20,
      minimum: 1,
      maximum: 50,
    });
    if (!limitResult.valid) {
      return res.status(400).json({
        error: 'INVALID_QUERY',
        message: limitResult.message,
        requestId: res.getHeader('X-Request-ID'),
      });
    }
    const limit = limitResult.value;
    const rawSeed = req.query.seedTrackId;
    if (
      rawSeed !== undefined &&
      (typeof rawSeed !== 'string' || !isUuid(rawSeed))
    ) {
      return res.status(400).json({
        error: 'INVALID_QUERY',
        message: 'seedTrackId must be a track UUID.',
        requestId: res.getHeader('X-Request-ID'),
      });
    }

    const rawFocusArtist = req.query.focusArtistId;
    if (
      rawFocusArtist !== undefined &&
      !isArtistId(rawFocusArtist)
    ) {
      return res.status(400).json({
        error: 'INVALID_QUERY',
        message: 'focusArtistId must be a valid artist identifier.',
        requestId: res.getHeader('X-Request-ID'),
      });
    }

    const section = req.query.section;
    if (
      section !== undefined &&
      section !== 'personalized' &&
      section !== 'discovery'
    ) {
      return res.status(400).json({
        error: 'INVALID_QUERY',
        message: 'section must be personalized or discovery.',
        requestId: res.getHeader('X-Request-ID'),
      });
    }

    const seed = rawSeed;
    const focusArtistId = rawFocusArtist;
    const excludeRecent = section === 'discovery';
    const key = redisKeys.recommendations(
      userId,
      `tracks:v2:${limit}:${seed || ''}:${excludeRecent}:${focusArtistId || ''}`,
    );
    const cached = await redisService.getJson<unknown>(key);
    if (cached) return res.json(cached);
    const rawTracks = await coalesceRecommendation(
      key,
      () => withRecommendationGenerationLimit(() => recommendationService.tracks(
        userId,
        limit,
        seed,
        excludeRecent,
        focusArtistId,
      )),
    );
    const personalized = rawTracks.some((track) => {
      const flagged = (track as { isPersonalized?: boolean }).isPersonalized;
      return typeof flagged === 'boolean' ? flagged : track.score > 0.08;
    });
    const recommendations = rawTracks.map((track) => {
      const { isPersonalized: _isPersonalized, ...publicTrack } = track as typeof track & { isPersonalized?: boolean };
      return publicTrack;
    });
    const body = { recommendations, count: recommendations.length, personalized };
    await redisService.setJson(key, body, redisTtl.recommendations);
    return res.json(body);
  } catch (error) {
    console.error('[RECOMMENDATIONS] Track generation failed:', error);
    return res.status(500).json({ error: 'Unable to load recommendations.' });
  }
}

export async function getRecommendedAlbums(req: AuthRequest, res: Response) {
  try {
    const limitResult = parseIntegerQuery(req.query.limit, {
      name: 'limit',
      defaultValue: 12,
      minimum: 1,
      maximum: 30,
    });
    if (!limitResult.valid) {
      return res.status(400).json({
        error: 'INVALID_QUERY',
        message: limitResult.message,
        requestId: res.getHeader('X-Request-ID'),
      });
    }
    const limit = limitResult.value;
    // Version the key so results from the old title/credit grouping algorithm
    // cannot keep serving duplicate cards after deployment.
    const key = redisKeys.recommendations(req.user!.id, `albums:v5:${limit}`);
    const cached = await redisService.getJson<{ recommendations?: unknown; [key: string]: unknown }>(key);
    if (cached && Array.isArray(cached.recommendations)) {
      const recommendations = deduplicateAlbumCandidates(cached.recommendations as Parameters<typeof deduplicateAlbumCandidates>[0]);
      const body = { ...cached, recommendations: recommendations.slice(0, limit), count: Math.min(recommendations.length, limit) };
      if (recommendations.length !== cached.recommendations.length) {
        await redisService.setJson(key, body, redisTtl.recommendations);
      }
      return res.json(body);
    }
    const albums = await coalesceRecommendation(
      key,
      () => withRecommendationGenerationLimit(() =>
        recommendationService.albums(req.user!.id, limit),
      ),
    );
    const recommendations = deduplicateAlbumCandidates(albums).slice(0, limit);
    const body = { recommendations, count: recommendations.length };
    await redisService.setJson(key, body, redisTtl.recommendations);
    return res.json(body);
  } catch (error) {
    console.error('[RECOMMENDATIONS] Album generation failed:', error);
    return res.status(500).json({ error: 'Unable to load album recommendations.' });
  }
}

/** Daily Mix uses the same follow-aware, deduplicated and diversified ranking. */
export async function getDailyMix(req: AuthRequest, res: Response) {
  const limitResult = parseIntegerQuery(req.query.limit, { name: 'limit', defaultValue: 25, minimum: 1, maximum: 50 });
  if (!limitResult.valid) return res.status(400).json({ error: 'INVALID_QUERY', message: limitResult.message });
  try {
    const now = new Date();
    const date = now.toISOString().slice(0, 10);
    const key = redisKeys.recommendations(req.user!.id, `daily-mix:v1:${date}:${limitResult.value}`);
    const cached = await redisService.getJson<unknown>(key);
    if (cached) return res.json(cached);
    const tracks = await coalesceRecommendation(key, () => withRecommendationGenerationLimit(() =>
      recommendationService.tracks(req.user!.id, limitResult.value),
    ));
    const body = { date, title: 'Daily Mix', tracks, count: tracks.length };
    const nextDay = new Date(`${date}T00:00:00.000Z`).getTime() + 86_400_000;
    // Keep catalog/access changes from sitting in the mix for a whole day.
    await redisService.setJson(key, body, Math.min(redisTtl.recommendations, Math.max(1, Math.floor((nextDay - now.getTime()) / 1000))));
    return res.json(body);
  } catch (error) {
    console.error('[DAILY MIX] Generation failed:', error);
    return res.status(500).json({ error: 'Unable to load Daily Mix.' });
  }
}

export async function recordPlaybackEvent(req: AuthRequest, res: Response) {
  const validation = validatePlaybackEvent(req.body);
  if (!validation.valid) {
    return res.status(400).json({
      error: validation.code,
      message: validation.message,
      requestId: res.getHeader('X-Request-ID'),
    });
  }

  const {
    trackId,
    sessionId,
    eventId,
    type,
    positionMs: pos,
    listenedDurationMs: listened,
    trackDurationMs: duration,
  } = validation.value;

  try {
    if (!(await canUserPlayTrack(req.user!.id, trackId))) {
      return res.status(404).json({ error: 'Track not found.' });
    }

    const track = await prisma.track.findUnique({
      where: { id: trackId },
      select: { id: true, duration: true },
    });

    if (!track) {
      return res.status(404).json({ error: 'Track not found.' });
    }

    const evidenceDuration = duration || track.duration * 1000;

    if (
      type === 'COMPLETE' &&
      (pos < evidenceDuration * 0.8 ||
        listened < Math.min(evidenceDuration * 0.5, 30_000))
    ) {
      return res.status(400).json({
        error: 'INSUFFICIENT_COMPLETION_EVIDENCE',
        message: 'Completion requires sufficient playback evidence.',
        requestId: res.getHeader('X-Request-ID'),
      });
    }

    if (
      type === 'SKIP' &&
      (pos < 10_000 || pos / evidenceDuration > 0.5)
    ) {
      return res.status(400).json({
        error: 'INSUFFICIENT_SKIP_EVIDENCE',
        message: 'Skip event is not sufficiently early playback evidence.',
        requestId: res.getHeader('X-Request-ID'),
      });
    }

    // eventId is nullable and unique in the updated schema:
    // - distinct events (including repeated PROGRESS events) are inserted;
    // - retries with the same eventId do not create duplicate rows;
    // - clients that omit eventId can still insert events, but their retries
    //   are not idempotent.
    const rows = await prisma.$queryRaw<
      Array<{ id: string; type: string; createdAt: Date; trackId: string }>
    >`
      INSERT INTO "PlaybackEvent" (
        "id",
        "eventId",
        "userId",
        "trackId",
        "sessionId",
        "type",
        "positionMs",
        "listenedDurationMs",
        "trackDurationMs",
        "createdAt"
      )
      VALUES (
        ${randomUUID()},
        ${eventId},
        ${req.user!.id},
        ${trackId},
        ${sessionId},
        ${type}::"PlaybackEventType",
        ${Math.floor(pos)},
        ${Math.floor(listened)},
        ${duration ? Math.floor(duration) : track.duration * 1000},
        CURRENT_TIMESTAMP
      )
      ON CONFLICT ("eventId") DO NOTHING
      RETURNING "id", "type", "createdAt", "trackId"
    `;

    let event = rows[0];

    // A duplicate eventId means the client retried an event already stored.
    // Return that event only if it belongs to the authenticated user.
    if (!event && eventId) {
      const existing = await prisma.playbackEvent.findFirst({
        where: {
          eventId,
          userId: req.user!.id,
        },
        select: {
          id: true,
          type: true,
          createdAt: true,
          trackId: true,
        },
      });

      if (!existing) {
        return res.status(409).json({
          error: 'Event ID already belongs to another event.',
        });
      }

      event = existing;
    }

    if (!event) {
      return res.status(500).json({
        error: 'Unable to record playback event.',
      });
    }

    await redisService.delByPattern(
      `recommendations:user:${req.user!.id}:*`
    );

    return res.status(202).json({ event });
  } catch (error) {
    console.error('[RECOMMENDATIONS] Playback event failed:', error);
    return res.status(500).json({
      error: 'Unable to record playback event.',
    });
  }
}
