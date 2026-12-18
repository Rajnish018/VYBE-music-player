import { prisma } from '../config/db';
import { acquireLock, releaseLock } from './distributedLock';
import { invalidateAllRecommendationCaches } from './redisService';

const POPULARITY_LOCK_KEY = 'lock:recommendation-popularity';
const POPULARITY_LOCK_TTL_SECONDS = 300;

/**
 * Recompute Track.playCount (30-day plays/replays) and Track.popularityScore
 * using recency-decayed PlaybackEvent behavioral signals and Favorite counts.
 */
export async function refreshTrackPopularityScores(): Promise<{ updatedCount: number }> {
  const lockToken = await acquireLock(POPULARITY_LOCK_KEY, POPULARITY_LOCK_TTL_SECONDS);
  if (!lockToken) {
    return { updatedCount: 0 };
  }

  try {
    const updatedCount = await prisma.$executeRaw`
      WITH event_scores AS (
        SELECT
          pe."trackId",
          COUNT(*) FILTER (WHERE pe."type" IN ('PLAY'::"PlaybackEventType", 'REPLAY'::"PlaybackEventType"))::bigint AS event_plays,
          COALESCE(SUM(
            CASE pe."type"
              WHEN 'PLAY'::"PlaybackEventType" THEN 0.5
              WHEN 'COMPLETE'::"PlaybackEventType" THEN 2.0
              WHEN 'REPLAY'::"PlaybackEventType" THEN 2.5
              WHEN 'SKIP'::"PlaybackEventType" THEN -0.75
              ELSE 0.0
            END * POWER(2.0, -GREATEST(0.0, EXTRACT(EPOCH FROM (NOW() - pe."createdAt")) / 86400.0) / 14.0)
          ), 0.0) AS behavior_score
        FROM "PlaybackEvent" pe
        WHERE pe."createdAt" >= NOW() - INTERVAL '30 days'
        GROUP BY pe."trackId"
      ),
      favorite_scores AS (
        SELECT f."trackId", (COUNT(*) * 1.5)::double precision AS fav_score
        FROM "Favorite" f
        GROUP BY f."trackId"
      ),
      computed AS (
        SELECT
          t."id",
          COALESCE(es.event_plays, 0)::bigint AS next_play_count,
          GREATEST(0.0, COALESCE(es.behavior_score, 0.0) + COALESCE(fs.fav_score, 0.0))::double precision AS next_popularity_score
        FROM "Track" t
        LEFT JOIN event_scores es ON es."trackId" = t."id"
        LEFT JOIN favorite_scores fs ON fs."trackId" = t."id"
      )
      UPDATE "Track" t
      SET
        "playCount" = c.next_play_count,
        "popularityScore" = c.next_popularity_score
      FROM computed c
      WHERE t."id" = c."id"
        AND (
          t."playCount" IS DISTINCT FROM c.next_play_count
          OR ABS(t."popularityScore" - c.next_popularity_score) > 0.0001
        )
    `;

    if (updatedCount > 0) {
      await invalidateAllRecommendationCaches();
    }

    return { updatedCount };
  } finally {
    await releaseLock(POPULARITY_LOCK_KEY, lockToken).catch((error: unknown) => {
      console.warn('[POPULARITY] Failed to release popularity lock:', error);
    });
  }
}
