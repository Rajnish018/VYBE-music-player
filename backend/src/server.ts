import express, {
  Request,
  Response,
  NextFunction,
} from 'express';

import cors from 'cors';
import morgan from 'morgan';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';

/* =========================================================
   ENVIRONMENT (load before importing config modules)
========================================================= */

dotenv.config({
  path: path.join(__dirname, '../.env'),
  override: true,
});

dotenv.config({
  path: path.join(__dirname, '../../.env'),
});

import { bigIntJsonReplacer } from './utils/jsonSerialization';
import {
  getHttpErrorCode,
  getHttpErrorStatus,
  sanitizeRequestPath,
} from './utils/apiContract';

/* =========================================================
   MIDDLEWARE
========================================================= */

import { rateLimiter } from './middleware/rateLimiter';
import { albumSaveRoutes, userSavedAlbumRoutes } from './routes/savedAlbums';
import { validateObjectBody } from './middleware/validateRequest';
import { standardizeErrorResponses } from './middleware/apiResponseContract';
import { securityHeaders } from './middleware/securityHeaders';

/* =========================================================
   ROUTES
========================================================= */

import authRoutes from './routes/auth';
import shareRoutes from './routes/youtube';
import trackRoutes from './routes/tracks';
import playlistRoutes from './routes/playlists';
import favoriteRoutes from './routes/favorites';
import historyRoutes from './routes/history';
import adminRoutes from './routes/adminTracks';
import artistRoutes from './routes/artistRoutes';
import publicArtistRoutes from './routes/publicArtist';

/* =========================================================
   DATABASE
========================================================= */

import { prisma } from './config/db';

/* =========================================================
   REDIS
========================================================= */

import redis, {
  connectRedis,
  disconnectRedis,
} from './config/redis';

/* =========================================================
   SERVICES
========================================================= */

import { megaService } from './services/megaService';

import {
  recoverStaleUploadOperations,
} from './services/uploadRecoveryService';
import { pruneExpiredPlaybackMetrics } from './services/playbackMetricsService';
import { pruneExpiredPlaybackEvents } from './services/playbackEventRetentionService';
import { pruneExpiredRenditionWorkerMetrics } from './services/renditionMetricsService';
import { refreshTrackPopularityScores } from './services/recommendationPopularityService';

import {
  acquireLock,
  releaseLock,
} from './services/distributedLock';

/* =========================================================
   APP
========================================================= */

const app = express();

// Serialize Prisma BigInt values safely in all JSON responses.
app.set('json replacer', bigIntJsonReplacer);
app.use(securityHeaders);

const PORT = Number(
  process.env.PORT || 3000,
);

/*
 * Every replica gets its own instance ID.
 *
 * Example:
 *
 * API #1 → api-1
 * API #2 → api-2
 * API #3 → api-3
 */

const INSTANCE_ID =
  process.env.INSTANCE_ID ||
  `api-${process.pid}`;

/* =========================================================
   TRUST PROXY
========================================================= */

if (
  process.env.NODE_ENV === 'production'
) {
  /*
   * Required when Express is behind:
   *
   * Nginx
   * Load balancer
   * Kubernetes ingress
   * Cloud proxy
   */

  app.set('trust proxy', 1);
}

/* =========================================================
   CORS
========================================================= */

const allowedOrigins = (
  process.env.CORS_ORIGINS ||
  process.env.FRONTEND_URL ||
  'http://localhost:5173'
)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: allowedOrigins,

    methods: [
      'GET',
      'POST',
      'PUT',
      'PATCH',
      'DELETE',
      'OPTIONS',
    ],

    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Idempotency-Key',
      'Range',
      'X-Request-ID',
    ],

    exposedHeaders: [
      'Content-Range',
      'Accept-Ranges',
      'Content-Length',
      'X-Request-ID',
      'Idempotency-Replayed',
      'Retry-After',
    ],
  }),
);

/* =========================================================
   LOGGING
========================================================= */

morgan.token('url', (req) => sanitizeRequestPath(req?.url || '-'));
morgan.token('referrer', (req) => {
  const referrer = req?.headers.referer;
  return typeof referrer === 'string'
    ? sanitizeRequestPath(referrer)
    : '-';
});
morgan.token('request-id', (_req, res) => {
  const requestId = res.getHeader('X-Request-ID');
  return typeof requestId === 'string' &&
    /^[A-Za-z0-9._:-]{1,128}$/.test(requestId)
    ? requestId
    : '-';
});

app.use(
  morgan(
    process.env.NODE_ENV === 'production'
      ? ':remote-addr - :remote-user [:date[clf]] ":method :url HTTP/:http-version" :status :res[content-length] :response-time ms ":referrer" ":user-agent" :request-id'
      : ':method :url :status :response-time ms - :res[content-length] :request-id',
  ),
);

/* =========================================================
   BODY PARSER
========================================================= */

app.use(
  express.json({
    limit:
      process.env.JSON_BODY_LIMIT ||
      '1mb',
  }),
);

/* =========================================================
   REQUEST ID
========================================================= */

app.use(
  (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    const requestIdCandidates = [
      req.header('X-Request-ID'),
      typeof req.query.rid === 'string' ? req.query.rid : undefined,
    ];
    const requestId =
      requestIdCandidates.find((candidate) =>
        typeof candidate === 'string' &&
        /^[A-Za-z0-9._:-]{1,128}$/.test(candidate),
      ) ||
      `${Date.now()}-${Math.random()
        .toString(36)
        .slice(2)}`;

    res.setHeader(
      'X-Request-ID',
      requestId,
    );

    next();
  },
);

app.use(standardizeErrorResponses);
app.use(validateObjectBody);

/* =========================================================
   DISTRIBUTED RATE LIMIT
========================================================= */

/*
 * IMPORTANT:
 *
 * This must NOT use an in-memory Map.
 *
 * Redis makes the rate limit shared between:
 *
 * API #1
 * API #2
 * API #3
 * ...
 */

app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.path === '/api' || req.path.startsWith('/api/')) {
    return rateLimiter(req, res, next);
  }
  return next();
});

/* =========================================================
   LOCAL UPLOADS
========================================================= */

const uploadsPath = path.resolve(
  process.cwd(),
  'uploads',
);

// Artist covers are intentionally public; private uploads and temp files are not.
app.use(
  '/uploads/artists',
  express.static(path.join(uploadsPath, 'artists'), {
    dotfiles: 'deny',
    index: false,
  }),
);
/* =========================================================
   LIVENESS HEALTH CHECK
========================================================= */

/*
 * This endpoint only tells the load balancer:
 *
 * "Is this Node process alive?"
 *
 * It does NOT depend on Redis/PostgreSQL.
 */

app.get(
  '/health/live',
  (
    _req: Request,
    res: Response,
  ) => {
    res.status(200).json({
      status: 'ok',
      instance: INSTANCE_ID,
      pid: process.pid,
      timestamp:
        new Date().toISOString(),
    });
  },
);

/* =========================================================
   READINESS HEALTH CHECK
========================================================= */

/*
 * This endpoint tells the load balancer:
 *
 * "Can this instance safely receive traffic?"
 *
 * PostgreSQL + Redis must be available.
 */

app.get(
  '/health/ready',
  async (
    _req: Request,
    res: Response,
  ) => {
    let database = 'down';
    let redisStatus = 'down';

    /* ---------------------------------------------
       PostgreSQL
    --------------------------------------------- */

    try {
      await prisma.$queryRaw`
        SELECT 1
      `;

      database = 'up';
    } catch (error) {
      console.error(
        '[HEALTH] PostgreSQL check failed:',
        error,
      );
    }

    /* ---------------------------------------------
       Redis
    --------------------------------------------- */

    try {
      /*
       * Upstash Redis uses request-based REST
       * communication. There is no isReady
       * connection-state property.
       *
       * Therefore directly ping Redis.
       */

      const result = await redis.ping();

      if (result === 'PONG') {
        redisStatus = 'up';
      }
    } catch (error) {
      console.error(
        '[HEALTH] Redis check failed:',
        error,
      );
    }

    const ready =
      database === 'up' &&
      redisStatus === 'up';

    return res
      .status(ready ? 200 : 503)
      .json({
        status: ready
          ? 'ready'
          : 'not_ready',

        instance: INSTANCE_ID,

        services: {
          database,
          redis: redisStatus,
        },

        timestamp:
          new Date().toISOString(),
      });
  },
);

/* =========================================================
   LEGACY HEALTH CHECK
========================================================= */

/*
 * Keeps your existing:
 *
 * GET /health
 *
 * working.
 */

app.get(
  '/health',
  async (
    _req: Request,
    res: Response,
  ) => {
    let database = 'down';
    let redisStatus = 'down';

    try {
      await prisma.$queryRaw`
        SELECT 1
      `;

      database = 'up';
    } catch {
      database = 'down';
    }

    try {
      /*
       * Upstash Redis is REST based.
       * Do not use redis.isReady.
       */

      const result = await redis.ping();

      if (result === 'PONG') {
        redisStatus = 'up';
      }
    } catch {
      redisStatus = 'down';
    }

    const healthy =
      database === 'up' &&
      redisStatus === 'up';

    return res
      .status(
        healthy ? 200 : 503,
      )
      .json({
        status: healthy
          ? 'ok'
          : 'degraded',

        instance: INSTANCE_ID,

        services: {
          api: 'up',
          database,
          redis: redisStatus,
        },

        timestamp:
          new Date().toISOString(),
      });
  },
);

/* =========================================================
   FAVICON
========================================================= */

// get favicon.ico requests out of the logs

app.get(
  '/favicon.ico',
  (_req, res) => {
    res.sendFile(
      path.join(
        __dirname,
        '../public/favicon.ico',
      ),
    );
  },
);

/* =========================================================
   API ROUTES
========================================================= */

app.use(
  '/api/auth',
  authRoutes,
);

app.use(
  '/api/share',
  shareRoutes,
);

app.use(
  '/api/tracks',
  trackRoutes,
);

app.use('/api/albums', albumSaveRoutes);
app.use('/api/users', userSavedAlbumRoutes);

app.use(
  '/api/playlists',
  playlistRoutes,
);

app.use(
  '/api/favorites',
  favoriteRoutes,
);

app.use(
  '/api/history',
  historyRoutes,
);

app.use(
  '/api/artists',
  publicArtistRoutes,
);

app.use(
  '/api/admin',
  adminRoutes,
);

app.use(
  '/api/admin/artists',
  artistRoutes,
);

/* =========================================================
   FRONTEND STATIC & SPA FALLBACK
========================================================= */

const frontendDistPath = path.resolve(
  __dirname,
  '../../frontend/dist',
);
const frontendIndexPath = path.join(
  frontendDistPath,
  'index.html',
);

if (fs.existsSync(frontendDistPath)) {
  app.use(
    express.static(frontendDistPath, {
      index: false,
    }),
  );

  app.use(
    (
      req: Request,
      res: Response,
      next: NextFunction,
    ) => {
      if (
        (req.method !== 'GET' && req.method !== 'HEAD') ||
        req.path.startsWith('/api/') ||
        req.path === '/api' ||
        req.path.startsWith('/health') ||
        req.path.startsWith('/uploads/')
      ) {
        return next();
      }

      if (fs.existsSync(frontendIndexPath)) {
        return res.sendFile(frontendIndexPath);
      }

      return next();
    },
  );
}

/* =========================================================
   404 HANDLER
========================================================= */

app.use(
  (
    req: Request,
    res: Response,
  ) => {
    res.status(404).json({
      error: 'Route not found',
      code: 'ROUTE_NOT_FOUND',
      path: sanitizeRequestPath(req.originalUrl),
      requestId:
        res.getHeader(
          'X-Request-ID',
        ),
    });
  },
);

/* =========================================================
   GLOBAL ERROR HANDLER
========================================================= */

app.use(
  (
    err: unknown,
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    if (res.headersSent) {
      return next(err);
    }

    const status = getHttpErrorStatus(err);
    console.error('[ERROR] Unhandled server error:', {
      requestId: res.getHeader('X-Request-ID'),
      errorName: err instanceof Error ? err.name : 'UnknownError',
      path: sanitizeRequestPath(req.originalUrl),
    });

    /*
     * Don't expose internal error details
     * in production.
     */

    const message = getHttpErrorCode(err, status) === 'DATABASE_UNAVAILABLE'
      ? 'Database temporarily unavailable. Please retry shortly.'
      : process.env.NODE_ENV === 'production'
      ? 'Internal server error'
      : err instanceof Error
        ? err.message
        : 'Internal server error';

    res.status(status).json({
      error: message,
      code: getHttpErrorCode(err, status),

      requestId:
        res.getHeader(
          'X-Request-ID',
        ),
    });
  },
);

/* =========================================================
   SERVER
========================================================= */

let server:
  | ReturnType<typeof app.listen>
  | undefined;
let playbackDataCleanupTimer: NodeJS.Timeout | undefined;

async function prunePlaybackData() {
  try {
    const [playbackResult, playbackEventResult, renditionResult, popularityResult] = await Promise.all([
      pruneExpiredPlaybackMetrics(),
      pruneExpiredPlaybackEvents(),
      process.env.RENDITION_METRICS_ENABLED === 'true'
        ? pruneExpiredRenditionWorkerMetrics()
        : Promise.resolve({ count: 0 }),
      refreshTrackPopularityScores().catch((error) => {
        console.warn('[POPULARITY] Failed to refresh track popularity scores:', error);
        return { updatedCount: 0 };
      }),
    ]);
    if (
      playbackResult.count > 0 ||
      playbackEventResult.count > 0 ||
      renditionResult.count > 0 ||
      popularityResult.updatedCount > 0
    ) {
      console.info('[RETENTION] Pruned expired playback data and refreshed popularity.', {
        playback: playbackResult.count,
        playbackEvents: playbackEventResult.count,
        renditionWorker: renditionResult.count,
        popularityUpdated: popularityResult.updatedCount,
      });
    }
  } catch (error) {
    console.error('[RETENTION] Playback data cleanup failed.', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
  }
}

/* =========================================================
   UPLOAD RECOVERY
========================================================= */

/*
 * Only ONE API instance should perform
 * stale upload recovery.
 *
 * Redis provides the distributed lock.
 */

async function runUploadRecovery() {
  const lockKey =
    'lock:upload-recovery';

  const lockTtlSeconds =
    Number(
      process.env
        .UPLOAD_RECOVERY_LOCK_TTL_SECONDS ||
        300,
    );

  let lockToken:
    | string
    | null = null;

  try {
    lockToken =
      await acquireLock(
        lockKey,
        lockTtlSeconds,
      );

    /*
     * Another instance already owns
     * the recovery lock.
     */

    if (!lockToken) {
      console.log(
        '[UPLOAD RECOVERY] Another instance is performing recovery.',
      );

      return;
    }

    console.log(
      `[UPLOAD RECOVERY] ${INSTANCE_ID} acquired distributed lock.`,
    );

    const recoverySummary =
      await recoverStaleUploadOperations();

    console.log(
      '[UPLOAD RECOVERY] Startup summary:',
      recoverySummary,
    );
  } catch (error) {
    console.error(
      '[UPLOAD RECOVERY] Recovery failed:',
      error,
    );

    throw error;
  } finally {
    if (lockToken) {
      try {
        await releaseLock(
          lockKey,
          lockToken,
        );

        console.log(
          `[UPLOAD RECOVERY] ${INSTANCE_ID} released distributed lock.`,
        );
      } catch (error) {
        console.error(
          '[UPLOAD RECOVERY] Failed to release distributed lock:',
          error,
        );
      }
    }
  }
}

/* =========================================================
   ENVIRONMENT VALIDATION
========================================================= */

function validateEnvironment() {
  const isProduction =
    process.env.NODE_ENV ===
    'production';

  if (!isProduction) {
    return;
  }

  const required = [
  'JWT_SECRET',
  'PLAYBACK_TICKET_SECRET',
  'DATABASE_URL',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
  'CORS_ORIGINS',
];

  const missing =
    required.filter(
      (key) =>
        !process.env[key]?.trim(),
    );

  if (missing.length > 0) {
    throw new Error(
      `Missing required production environment variables: ${missing.join(
        ', ',
      )}`,
    );
  }

  const weakSecrets = ['JWT_SECRET', 'PLAYBACK_TICKET_SECRET']
    .filter((key) => (process.env[key]?.trim().length ?? 0) < 32);
  if (weakSecrets.length > 0) {
    throw new Error(
      `Production secrets must contain at least 32 characters: ${weakSecrets.join(', ')}`,
    );
  }

  const origins = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  const hasInsecureOrigin = origins.some((origin) => {
    if (origin.includes('*')) {
      return true;
    }
    try {
      const parsed = new URL(origin);
      return parsed.protocol !== 'https:' || parsed.origin !== origin;
    } catch {
      return true;
    }
  });
  if (origins.length === 0 || hasInsecureOrigin) {
    throw new Error(
      'Production CORS_ORIGINS must contain only explicit HTTPS origins.',
    );
  }
}

/* =========================================================
   BOOTSTRAP
========================================================= */

async function bootstrap() {
  try {
    console.log('');

    console.log(
      '================================================',
    );

    console.log(
      ' Starting Music Player Backend',
    );

    console.log(
      '================================================',
    );

    console.log(
      `[STARTUP] Instance: ${INSTANCE_ID}`,
    );

    console.log(
      `[STARTUP] PID: ${process.pid}`,
    );

    console.log(
      `[STARTUP] Port: ${PORT}`,
    );

    console.log(
      `[STARTUP] Environment: ${
        process.env.NODE_ENV ||
        'development'
      }`,
    );

    /* ---------------------------------------------
       Validate environment
    --------------------------------------------- */

    validateEnvironment();

    /* ---------------------------------------------
       Start HTTP server immediately (non-blocking)
    --------------------------------------------- */

    server = app.listen(
      PORT,
      '0.0.0.0',
      () => {
        console.log('');
        console.log('================================================');
        console.log(' Music Player Backend');
        console.log(` Instance: ${INSTANCE_ID}`);
        console.log(` PID: ${process.pid}`);
        console.log(` Port: ${PORT}`);
        console.log(` Local: http://localhost:${PORT}`);
        console.log(` Environment: ${process.env.NODE_ENV || 'development'}`);
        console.log('================================================');
        console.log('');
      },
    );

    server.on(
      'error',
      (error) => {
        console.error(
          '[SERVER] HTTP server error:',
          error,
        );

        process.exit(1);
      },
    );

    /* ---------------------------------------------
       Connect external services in background
    --------------------------------------------- */

    void (async () => {
      let redisReady = false;
      try {
        console.log('[STARTUP] Connecting to Redis...');
        await connectRedis();
        redisReady = (await redis.ping()) === 'PONG';
        console.log(
          redisReady
            ? '[STARTUP] Redis ready.'
            : '[STARTUP] Redis unavailable — continuing without Redis.',
        );
      } catch (redisError) {
        console.warn(
          '[STARTUP] Redis unavailable — continuing without Redis:',
          redisError,
        );
      }

      let databaseReady = false;
      try {
        console.log('[STARTUP] Connecting to PostgreSQL...');
        await prisma.$connect();
        await prisma.$queryRaw`SELECT 1`;
        databaseReady = true;
        console.log('[STARTUP] PostgreSQL connected successfully.');

        void prunePlaybackData();
        playbackDataCleanupTimer = setInterval(
          () => void prunePlaybackData(),
          60 * 60 * 1000,
        );
        playbackDataCleanupTimer.unref();
      } catch (dbError) {
        console.warn(
          '[STARTUP] PostgreSQL unavailable — continuing without active DB connection:',
          dbError,
        );
      }

      if (megaService.isConfigured()) {
        try {
          console.log('[STARTUP] Connecting to MEGA...');
          await megaService.connect();
          console.log('[STARTUP] MEGA storage ready.');
        } catch (megaError) {
          console.warn(
            '[STARTUP] MEGA storage unavailable — continuing without MEGA:',
            megaError,
          );
        }
      } else {
        console.warn(
          '[STARTUP] MEGA credentials not configured — skipping MEGA connection.',
        );
      }

      if (redisReady && databaseReady) {
        try {
          await runUploadRecovery();
        } catch (recoveryError) {
          console.warn(
            '[UPLOAD RECOVERY] Skipping recovery due to startup error:',
            recoveryError,
          );
        }
      } else {
        console.warn(
          '[UPLOAD RECOVERY] Skipping recovery because Redis or PostgreSQL is unavailable.',
        );
      }
    })();
  } catch (error) {
    console.error(
      '[STARTUP] Failed to start server:',
      error,
    );

    /*
     * Close PostgreSQL.
     */

    try {
      await prisma.$disconnect();
    } catch (dbError) {
      console.error(
        '[DATABASE] Shutdown error:',
        dbError,
      );
    }

    /*
     * Close Redis.
     */

    try {
      await disconnectRedis();
    } catch (redisError) {
      console.error(
        '[REDIS] Shutdown error:',
        redisError,
      );
    }

    process.exit(1);
  }
}

/* =========================================================
   GRACEFUL SHUTDOWN
========================================================= */

let shuttingDown = false;

async function shutdown(
  signal: string,
) {
  /*
   * Prevent multiple SIGTERM/SIGINT
   * handlers from running simultaneously.
   */

  if (shuttingDown) {
    return;
  }

  shuttingDown = true;

  if (playbackDataCleanupTimer) {
    clearInterval(playbackDataCleanupTimer);
    playbackDataCleanupTimer = undefined;
  }

  console.log('');

  console.log(
    `[SHUTDOWN] ${signal} received.`,
  );

  /*
   * Stop receiving new HTTP requests.
   */

  if (server) {
    await new Promise<void>(
      (resolve) => {
        const forceExitTimer = setTimeout(() => {
          console.warn('[SHUTDOWN] Closing remaining HTTP connections forcefully.');
          resolve();
        }, 3000);
        forceExitTimer.unref();

        server!.close(() => {
          clearTimeout(forceExitTimer);
          console.log(
            '[SHUTDOWN] HTTP server closed.',
          );

          resolve();
        });
        server!.closeAllConnections?.();
      },
    );
  }

  /*
   * PostgreSQL.
   */

  try {
    await prisma.$disconnect();

    console.log(
      '[SHUTDOWN] PostgreSQL disconnected.',
    );
  } catch (error) {
    console.error(
      '[SHUTDOWN] PostgreSQL disconnect failed:',
      error,
    );
  }

  /*
   * Redis.
   */

  try {
    await disconnectRedis();

    console.log(
      '[SHUTDOWN] Redis disconnected.',
    );
  } catch (error) {
    console.error(
      '[SHUTDOWN] Redis disconnect failed:',
      error,
    );
  }

  console.log(
    '[SHUTDOWN] Complete.',
  );

  process.exit(0);
}

/* =========================================================
   PROCESS SIGNALS
========================================================= */

process.on(
  'SIGINT',
  () => {
    void shutdown('SIGINT');
  },
);

process.on(
  'SIGTERM',
  () => {
    void shutdown('SIGTERM');
  },
);

/* =========================================================
   UNHANDLED EXCEPTION
========================================================= */

process.on(
  'uncaughtException',
  (error) => {
    console.error(
      '[PROCESS] Uncaught exception:',
      error,
    );

    void shutdown(
      'uncaughtException',
    );
  },
);

/* =========================================================
   UNHANDLED REJECTION
========================================================= */

process.on(
  'unhandledRejection',
  (reason) => {
    console.error(
      '[PROCESS] Unhandled rejection:',
      reason,
    );

    /*
     * Don't immediately kill the process here.
     *
     * A rejected promise can be handled by
     * the application's error boundaries.
     */
  },
);

/* =========================================================
   START APPLICATION
========================================================= */

void bootstrap();
