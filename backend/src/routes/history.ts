import { Router, Request, Response } from 'express';
import { prisma } from '../config/db';
import { authenticate } from '../middleware/auth.middleware';
import { isUuid } from '../middleware/validateUuidParams';
import { invalidateUserRecommendationsCache } from '../services/redisService';
import {
  isValidPlaybackPosition,
  sanitizePlayerSnapshot,
  validatePlayerState,
} from '../utils/playerStateContract';

const router = Router();

async function getPlayerState(userId: string) {
  const rows = await prisma.$queryRawUnsafe<any[]>(
    'SELECT * FROM "PlayerState" WHERE "userId" = $1',
    userId,
  );
  return rows[0] ?? null;
}

// GET /api/history/state
router.get('/state', authenticate, async (req: Request, res: Response) => {
  try {
    const state = await getPlayerState(req.user!.id);
    const safeState = state
      ? {
          ...state,
          trackSnapshot: sanitizePlayerSnapshot(state.trackSnapshot),
          queueSnapshot: sanitizePlayerSnapshot(state.queueSnapshot),
        }
      : null;
    return res.status(200).json({ state: safeState });
  } catch (error) {
    console.error('Fetch player state error:', error);
    return res.status(500).json({ error: 'Internal server error fetching player state' });
  }
});

// PUT /api/history/state
// A state update is accepted only for the authenticated user. The client sends
// a stable source identity and small metadata snapshots, never a stream URL.
router.put('/state', authenticate, async (req: Request, res: Response) => {
  try {
    const validation = validatePlayerState(req.body);

    if (!validation.valid) {
      return res.status(400).json({
        error: 'INVALID_PLAYER_STATE',
        message: validation.message,
        requestId: res.getHeader('X-Request-ID'),
      });
    }

    const playerState = validation.value;
    const updatedAt = playerState.updatedAt;
    const current = await getPlayerState(req.user!.id);

    // Do not let an offline/stale device overwrite a newer server state.
    if (current && Number.isFinite(updatedAt) && updatedAt < current.updatedAt.getTime()) {
      return res.status(200).json({ stale: true, state: current });
    }

    const stateRows = await prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO "PlayerState" (
        "userId", "trackId", "sourceType", "sourceProvider", "youtubeVideoId",
        "trackSnapshot", "queueSnapshot", "position", "duration",
        "playbackRequested", "paused", "repeatMode", "shuffle", "updatedAt"
      ) VALUES (
        $1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10, $11, $12, $13, CURRENT_TIMESTAMP
      ) ON CONFLICT ("userId") DO UPDATE SET
        "trackId" = EXCLUDED."trackId", "sourceType" = EXCLUDED."sourceType",
        "sourceProvider" = EXCLUDED."sourceProvider", "youtubeVideoId" = EXCLUDED."youtubeVideoId",
        "trackSnapshot" = EXCLUDED."trackSnapshot", "queueSnapshot" = EXCLUDED."queueSnapshot",
        "position" = EXCLUDED."position", "duration" = EXCLUDED."duration",
        "playbackRequested" = EXCLUDED."playbackRequested", "paused" = EXCLUDED."paused",
        "repeatMode" = EXCLUDED."repeatMode", "shuffle" = EXCLUDED."shuffle",
        "updatedAt" = CURRENT_TIMESTAMP
      WHERE "PlayerState"."updatedAt" <= to_timestamp($14 / 1000.0)
      RETURNING *`,
      req.user!.id,
      playerState.trackId,
      playerState.sourceType,
      playerState.sourceProvider,
      playerState.youtubeVideoId,
      JSON.stringify(playerState.trackSnapshot),
      JSON.stringify(playerState.queue),
      playerState.position,
      playerState.duration,
      playerState.playbackRequested,
      playerState.paused,
      playerState.repeatMode,
      playerState.shuffle,
      updatedAt,
    );
    const state = stateRows[0] ?? await getPlayerState(req.user!.id);
    return res.status(200).json({ state });
  } catch (error) {
    console.error('Save player state error:', error);
    return res.status(500).json({ error: 'Internal server error saving player state' });
  }
});

// GET /api/history
router.get('/', authenticate, async (req: Request, res: Response) => {
  try {
    const history = await prisma.playbackHistory.findMany({
      where: { userId: req.user!.id },
      include: {
        track: {
          include: {
            musicFiles: true
          }
        }
      },
      orderBy: { lastPlayedAt: 'desc' },
      take: 20 // limit to recently played
    });
    
    // Return unique recently played tracks
    const tracks: any[] = [];
    const seen = new Set<string>();
    
    for (const entry of history) {
      if (!seen.has(entry.trackId) && entry.track) {
        seen.add(entry.trackId);
        tracks.push({
          ...entry.track,
          lastPlayedAt: entry.lastPlayedAt,
          position: entry.position
        });
      }
    }

    return res.status(200).json(tracks);
  } catch (error) {
    console.error('Fetch history error:', error);
    return res.status(500).json({ error: 'Internal server error fetching playback history' });
  }
});

// POST /api/history
// Adds or updates a playback history record
router.post('/', authenticate, async (req: Request, res: Response) => {
  try {
    const { trackId, position } = req.body;

    if (!isUuid(trackId)) {
      return res.status(400).json({
        error: 'trackId must be a UUID.',
        code: 'INVALID_IDENTIFIER',
      });
    }

    if (!isValidPlaybackPosition(position)) {
      return res.status(400).json({
        error: 'INVALID_POSITION',
        message: 'position must be an integer from 0 to 86400.',
        requestId: res.getHeader('X-Request-ID'),
      });
    }

    // Verify track exists
    const track = await prisma.track.findUnique({
      where: { id: trackId }
    });

    if (!track) {
      return res.status(404).json({ error: 'Track not found' });
    }

    // Check if entry already exists
    const existing = await prisma.playbackHistory.findFirst({
      where: {
        userId: req.user!.id,
        trackId
      }
    });

    let historyRecord;

    if (existing) {
      // Update existing record
      historyRecord = await prisma.playbackHistory.update({
        where: { id: existing.id },
        data: {
          lastPlayedAt: new Date(),
          position: position !== undefined ? position : existing.position
        }
      });
    } else {
      // Create new record
      historyRecord = await prisma.playbackHistory.create({
        data: {
          userId: req.user!.id,
          trackId,
          position: position !== undefined ? position : null
        }
      });
    }

    await invalidateUserRecommendationsCache(req.user!.id);

    return res.status(200).json(historyRecord);
  } catch (error) {
    console.error('Update history error:', error);
    return res.status(500).json({ error: 'Internal server error recording playback history' });
  }
});

export default router;
