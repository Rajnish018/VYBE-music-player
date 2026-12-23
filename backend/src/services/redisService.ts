import redis from '../config/redis';
import { bigIntJsonReplacer } from '../utils/jsonSerialization';

class RedisService {
  private disabled = process.env.REDIS_DISABLED === 'true';

  /**
   * Check whether Redis is configured and enabled.
   */
  private isAvailable(): boolean {
    return (
      !this.disabled &&
      Boolean(
        process.env.UPSTASH_REDIS_REST_URL &&
          process.env.UPSTASH_REDIS_REST_TOKEN,
      )
    );
  }

  /**
   * Retrieve JSON data from Redis.
   */
  async getJson<T>(key: string): Promise<T | null> {
    if (!this.isAvailable()) {
      return null;
    }

    try {
      const value = await redis.get<T>(key);

      if (value === null || value === undefined) {
        return null;
      }

      // Upstash may return a parsed value or a JSON string.
      if (typeof value === 'string') {
        try {
          return JSON.parse(value) as T;
        } catch {
          return value as T;
        }
      }

      return value;
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : String(error);

      console.warn(`Redis get failed for ${key}:`, message);

      return null;
    }
  }

  /**
   * Store JSON data in Redis with a TTL.
   */
  async setJson(
    key: string,
    value: unknown,
    ttlSeconds: number,
  ): Promise<void> {
    if (!this.isAvailable()) {
      return;
    }

    if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
      console.warn(`Invalid Redis TTL for ${key}:`, ttlSeconds);
      return;
    }

    try {
      await redis.set(key, JSON.stringify(value, bigIntJsonReplacer), {
        ex: Math.floor(ttlSeconds),
      });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : String(error);

      console.warn(`Redis set failed for ${key}:`, message);
    }
  }

  /**
   * Delete specific Redis keys.
   */
  async del(...keys: string[]): Promise<void> {
    const safeKeys = [...new Set(keys.filter(Boolean))];

    if (safeKeys.length === 0 || !this.isAvailable()) {
      return;
    }

    try {
      await redis.del(...safeKeys);
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : String(error);

      console.warn('Redis delete failed:', message);
    }
  }

  /**
   * Delete Redis keys matching a pattern.
   *
   * Example:
   * artists:list:*
   *
   * Note: SCAN is used instead of KEYS to avoid blocking Redis.
   */
  async delByPattern(pattern: string): Promise<void> {
    if (!this.isAvailable()) {
      return;
    }

    try {
      let cursor = 0;

      do {
        const result = await redis.scan(cursor, {
          match: pattern,
          count: 100,
        });

        cursor = Number(result[0]);

        const keys = result[1];

        if (keys.length > 0) {
          await redis.del(...keys);
        }
      } while (cursor !== 0);
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : String(error);

      console.warn(
        `Redis pattern deletion failed for ${pattern}:`,
        message,
      );
    }
  }
}

/**
 * Shared Redis service instance.
 */
export const redisService = new RedisService();

/**
 * Redis key definitions.
 */
export const redisKeys = {
  // Tracks
  tracksAll: 'tracks:all:v2',

  // Albums
  albumDetail(userId: string, query: string): string {
    return `albums:detail:user:${userId}:${encodeURIComponent(query)}:v1`;
  },

  // Artists
  artistsAll: 'artists:all:v1',

  artistById(artistId: string): string {
    return `artists:detail:${artistId}:v1`;
  },

  /**
   * Use this for artist list queries.
   *
   * Include search, pagination, sorting, and other query
   * parameters when constructing the cache key.
   */
  artistsList(search = 'all'): string {
    return `artists:list:${encodeURIComponent(search)}:v1`;
  },

  // Favorites
  favoritesForUser(userId: string): string {
    return `favorites:user:${userId}:v1`;
  },

  recommendations(userId: string, query: string): string {
    return `recommendations:user:${userId}:${encodeURIComponent(query)}:v1`;
  },
};

/**
 * Cache TTL values in seconds.
 */
export const redisTtl = {
  tracks: 60,
  albums: 120,
  favorites: 60,
  artists: 300,
  recommendations: Number(process.env.RECOMMENDATION_CACHE_TTL_SECONDS || 180),
};

/**
 * Invalidate one user's recommendation caches.
 */
export async function invalidateUserRecommendationsCache(
  userId: string,
): Promise<void> {
  if (!userId) return;
  await redisService.delByPattern(`recommendations:user:${userId}:*`);
}

/**
 * Invalidate all users' recommendation caches (e.g., on track deletion,
 * visibility changes, or global popularity rollup).
 */
export async function invalidateAllRecommendationCaches(): Promise<void> {
  await redisService.delByPattern('recommendations:user:*');
}

/**
 * Invalidate all cached album detail responses.
 */
export async function invalidateAlbumCache(): Promise<void> {
  await redisService.delByPattern('albums:detail:*');
}

/**
 * Invalidate the global tracks cache.
 */
export async function invalidateTrackCache(
  _trackId?: string,
): Promise<void> {
  await redisService.del(redisKeys.tracksAll);
  await invalidateAlbumCache();
  await invalidateAllRecommendationCaches();
}

/**
 * Invalidate one user's favorites cache.
 */
export async function invalidateFavoritesCache(
  userId: string,
): Promise<void> {
  await redisService.del(redisKeys.favoritesForUser(userId));
}

/**
 * Invalidate all users' favorites caches.
 */
export async function invalidateAllFavoritesCaches(): Promise<void> {
  await redisService.delByPattern('favorites:user:*:v1');
}

/**
 * Invalidate artist list caches and optionally one artist's detail cache.
 *
 * Call this after:
 * - Creating an artist.
 * - Updating an artist.
 * - Deleting an artist.
 * - Changing an artist's track relationships.
 */
export async function invalidateArtistCache(
  artistId?: string,
): Promise<void> {
  // Remove the general artist list.
  await redisService.del(redisKeys.artistsAll);

  // Remove all artist-list variants, including search results.
  await redisService.delByPattern('artists:list:*');

  // Remove the detail cache for the affected artist.
  if (artistId) {
    await redisService.del(redisKeys.artistById(artistId));
    await redisService.delByPattern('artists:public-*');
  } else {
    // If the affected artist is unknown, invalidate all details.
    await redisService.delByPattern('artists:detail:*');
    await redisService.delByPattern('artists:public-*');
  }
}
