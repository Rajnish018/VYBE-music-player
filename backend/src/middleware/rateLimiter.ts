import {
  Request,
  Response,
  NextFunction,
} from 'express';
import { createHash } from 'node:crypto';

import redis from '../config/redis';
import { verifyPlaybackTicket } from '../utils/auth';

const WINDOW_SECONDS = 60;
const RATE_LIMIT_SCRIPT = `
  local count = redis.call("INCR", KEYS[1])
  if count == 1 or redis.call("TTL", KEYS[1]) < 0 then
    redis.call("EXPIRE", KEYS[1], ARGV[1])
  end
  return { count, redis.call("TTL", KEYS[1]) }
`;

const LIMITS = {
  // A signed-in app legitimately loads several resources in parallel and
  // polls playback state. This is still bounded, but no longer causes normal
  // dashboard startup to exhaust a shared localhost/proxy bucket.
  general: 600,
  auth: 30,
  upload: 6,
  ticket: 20,
  playback: 120,
  youtubePlayback: 30,
  follow: 40,
  admin: 30,
} as const;

type RateLimitCategory = keyof typeof LIMITS;

function getCategory(req: Request): RateLimitCategory {
  const path = req.originalUrl.split('?')[0];

  if ((req.method === 'POST' || req.method === 'DELETE') && /^\/api\/artists\/[^/]+\/follow$/.test(path)) {
    return 'follow';
  }

  if (
    req.method === 'POST' &&
    (
      path === '/api/admin/tracks' ||
      /^\/api\/admin\/tracks\/[^/]+\/(?:audio|cover)$/.test(path) ||
      path === '/api/tracks/youtube/save'
    )
  ) {
    return 'upload';
  }

  if (path.startsWith('/api/auth/')) {
    return 'auth';
  }

  if (path.includes('/playback-ticket')) {
    return 'ticket';
  }

  if (/\/api\/tracks\/[^/]+\/play$/.test(path)) {
    return 'playback';
  }

  // YouTube resolution/proxying is substantially more expensive than a normal
  // API read and is currently consumed by native/browser media elements that
  // cannot attach an Authorization header. Keep a separate conservative
  // network quota until the ticketed media-url migration is complete.
  if (path === '/api/share/youtube/audio') {
    return 'youtubePlayback';
  }

  if (path.startsWith('/api/admin/')) {
    return 'admin';
  }

  return 'general';
}

function getRequestIdentity(req: Request, category: RateLimitCategory) {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';

  if (category === 'playback') {
    const path = req.originalUrl.split('?')[0];
    const match = /\/api\/tracks\/([^/]+)\/play$/.exec(path);
    if (match) {
      const requestUrl = new URL(req.originalUrl, 'http://localhost');
      const playback = verifyPlaybackTicket(
        requestUrl.searchParams.get('ticket') || '',
      );
      if (
        playback &&
        encodeURIComponent(playback.trackId) === match[1]
      ) {
        return `user:${playback.userId}`;
      }
    }
  }

  if (category === 'youtubePlayback') {
    const requestUrl = new URL(req.originalUrl, 'http://localhost');
    const videoId = requestUrl.searchParams.get('id') || '';
    const playback = verifyPlaybackTicket(
      requestUrl.searchParams.get('ticket') || '',
    );
    if (playback && videoId && playback.trackId === `yt:${videoId}`) {
      return `user:${playback.userId}`;
    }
  }

  // Authentication routes deliberately remain IP-scoped to slow credential
  // stuffing. For an authenticated request, isolate the quota by credential
  // fingerprint so different users behind one NAT/reverse proxy do not block
  // one another. The token itself is never stored in Redis.
  const authorization = req.header('authorization') || '';
  if (category !== 'auth' && authorization.startsWith('Bearer ')) {
    return `user:${createHash('sha256').update(authorization.slice(7)).digest('hex').slice(0, 24)}`;
  }

  return `ip:${ip}`;
}

export async function rateLimiter(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (req.method === 'OPTIONS') {
      return next();
    }

    const category = getCategory(req);
    const maxRequests = LIMITS[category];
    const identity = getRequestIdentity(req, category);

    // Separate rate-limit bucket for each category.
    const key = `ratelimit:${category}:${identity}`;

    const result = await redis.eval(
      RATE_LIMIT_SCRIPT,
      [key],
      [String(WINDOW_SECONDS)],
    );
    if (!Array.isArray(result) || result.length !== 2) {
      throw new Error('Rate-limit script returned an invalid result');
    }

    const count = Number(result[0]);
    const ttl = Number(result[1]);
    if (
      !Number.isSafeInteger(count) ||
      count < 1 ||
      !Number.isSafeInteger(ttl) ||
      ttl < 0
    ) {
      throw new Error('Rate-limit script returned invalid counter values');
    }

    res.setHeader(
      'X-RateLimit-Limit',
      maxRequests,
    );

    res.setHeader(
      'X-RateLimit-Remaining',
      Math.max(0, maxRequests - count),
    );

    res.setHeader(
      'X-RateLimit-Reset',
      Math.max(1, ttl),
    );

    if (count > maxRequests) {
      res.setHeader('Retry-After', Math.max(1, ttl));

      return res.status(429).json({
        error: 'Too many requests. Please try again later.',
        retryAfter: Math.max(1, ttl),
      });
    }

    return next();
  } catch (error) {
    console.error('[RATE LIMIT] Redis error.', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });

    const category = getCategory(req);
    if (category === 'upload') {
      return res.status(503).json({
        error: 'Upload rate limiting is temporarily unavailable',
      });
    }
    if (category === 'follow') {
      return res.status(503).json({ error: 'Follow rate limiting is temporarily unavailable' });
    }
    if (['ticket', 'playback', 'youtubePlayback'].includes(category)) {
      return res.status(503).json({
        error: 'Playback rate limiting is temporarily unavailable',
      });
    }

    // Fail open if Redis is temporarily unavailable.
    return next();
  }
}
