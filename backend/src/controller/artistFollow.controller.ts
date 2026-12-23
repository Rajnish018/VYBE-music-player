import { Response } from 'express';
import { prisma } from '../config/db';
import { AuthRequest } from '../middleware/auth.middleware';
import { redisService } from '../services/redisService';
import { isArtistId, isUuid } from '../middleware/validateUuidParams';
import { parseIntegerQuery } from '../utils/apiContract';
import { playableTrackWhere } from '../services/recommendation/shared/playable-track';

export async function listFollowedArtists(req: AuthRequest, res: Response) {
  try {
    // Existing clients without pagination parameters continue to receive the
    // full list. New clients opt into bounded, stable cursor pagination.
    const paginated = req.query.limit !== undefined || req.query.cursor !== undefined;
    const parsed = parseIntegerQuery(req.query.limit, { name: 'limit', defaultValue: 30, minimum: 1, maximum: 100 });
    if (!parsed.valid) return res.status(400).json({ error: 'INVALID_QUERY', message: parsed.message });
    const cursor = req.query.cursor;
    if (cursor !== undefined && !isArtistId(cursor)) {
      return res.status(400).json({ error: 'INVALID_QUERY', message: 'cursor must be an artist identifier.' });
    }
    const userId = req.user!.id;
    if (cursor) {
      const exists = await prisma.userArtistFollow.findUnique({
        where: { userId_artistId: { userId, artistId: cursor } }, select: { artistId: true },
      });
      if (!exists) return res.status(400).json({ error: 'INVALID_CURSOR', message: 'Follow cursor not found.' });
    }
    const rows = await prisma.userArtistFollow.findMany({
      where: { userId, artist: { status: 'PUBLISHED' } },
      orderBy: [{ createdAt: 'desc' }, { artistId: 'desc' }],
      ...(paginated ? { take: parsed.value + 1 } : {}),
      ...(cursor ? { cursor: { userId_artistId: { userId, artistId: cursor } }, skip: 1 } : {}),
      select: { createdAt: true, artistId: true, artist: { select: {
        id: true, name: true, normalizedName: true, coverUrl: true, description: true,
        _count: { select: { tracks: { where: { track: playableTrackWhere(userId) } } } },
      } } },
    });
    const hasMore = paginated && rows.length > parsed.value;
    const items = hasMore ? rows.slice(0, parsed.value) : rows;
    return res.json({ artists: items.map(({ artist, createdAt }) => ({
      id: artist.id, name: artist.name, normalizedName: artist.normalizedName,
      coverUrl: artist.coverUrl, description: artist.description, trackCount: artist._count.tracks, createdAt,
    })), hasMore, nextCursor: hasMore ? items[items.length - 1]?.artistId : null });
  } catch (error) {
    console.error('List followed artists error:', error);
    return res.status(500).json({ error: 'Unable to load followed artists.' });
  }
}

export async function followArtist(req: AuthRequest, res: Response) {
  try {
    const artistId = req.params.id;
    const artist = await prisma.artist.findFirst({ where: { id: artistId, status: 'PUBLISHED' }, select: { id: true } });
    if (!artist) return res.status(404).json({ error: 'Artist not found.' });
    await prisma.userArtistFollow.createMany({ data: [{ userId: req.user!.id, artistId }], skipDuplicates: true });
    await redisService.delByPattern(`recommendations:user:${req.user!.id}:*`);
    return res.status(200).json({ followed: true, artistId });
  } catch (error) {
    console.error('Follow artist error:', error);
    return res.status(500).json({ error: 'Unable to follow artist.' });
  }
}

export async function unfollowArtist(req: AuthRequest, res: Response) {
  try {
    const artist = await prisma.artist.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!artist) return res.status(404).json({ error: 'Artist not found.' });
    await prisma.userArtistFollow.deleteMany({ where: { userId: req.user!.id, artistId: req.params.id } });
    await redisService.delByPattern(`recommendations:user:${req.user!.id}:*`);
    return res.status(200).json({ followed: false, artistId: req.params.id });
  } catch (error) {
    console.error('Unfollow artist error:', error);
    return res.status(500).json({ error: 'Unable to unfollow artist.' });
  }
}

export async function getFollowStatus(req: AuthRequest, res: Response) {
  try {
    const artistId = req.params.id;
    const artist = await prisma.artist.findFirst({ where: { id: artistId, status: 'PUBLISHED' }, select: { id: true } });
    if (!artist) return res.status(404).json({ error: 'Artist not found.' });
    const follow = await prisma.userArtistFollow.findUnique({
      where: { userId_artistId: { userId: req.user!.id, artistId } }, select: { artistId: true },
    });
    return res.json({ artistId, followed: Boolean(follow) });
  } catch (error) {
    console.error('Artist follow status error:', error);
    return res.status(500).json({ error: 'Unable to load follow status.' });
  }
}

export async function getArtistTracks(req: AuthRequest, res: Response) {
  const limitResult = parseIntegerQuery(req.query.limit, {
    name: 'limit',
    defaultValue: 20,
    minimum: 1,
    maximum: 100,
  });
  if (!limitResult.valid) {
    return res.status(400).json({
      error: 'INVALID_QUERY',
      message: limitResult.message,
      requestId: res.getHeader('X-Request-ID'),
    });
  }

  const rawCursor = req.query.cursor;
  if (
    rawCursor !== undefined &&
    (typeof rawCursor !== 'string' || !isUuid(rawCursor))
  ) {
    return res.status(400).json({
      error: 'INVALID_QUERY',
      message: 'cursor must be a track UUID.',
      requestId: res.getHeader('X-Request-ID'),
    });
  }

  try {
    const take = limitResult.value;
    const cursor = rawCursor;
    const [rows, counts] = await Promise.all([prisma.trackArtist.findMany({
      where: { artistId: req.params.id, track: playableTrackWhere(req.user!.id) },
      orderBy: [{ track: { title: 'asc' } }, { trackId: 'asc' }],
      take: take + 1,
      ...(cursor ? { cursor: { trackId_artistId: { trackId: cursor, artistId: req.params.id } }, skip: 1 } : {}),
      select: {
        trackId: true,
        track: {
          select: {
            id: true, title: true, normalizedTitle: true, artist: true, normalizedArtist: true,
            album: true, albumId: true, albumArtist: true, movie: true, releaseYear: true, releaseDate: true,
            albumRecord: {
              select: {
                id: true, name: true, type: true, releaseYear: true, releaseDate: true,
                thumbnailUrl: true, albumArtist: true,
              },
            },
            language: true, explicit: true, trackNumber: true, discNumber: true,
            thumbnailUrl: true, coverMimeType: true, duration: true,
            musicFiles: { select: { id: true, megaNodeId: true, fileName: true, fileSize: true, mimeType: true } },
            sources: { select: { id: true, provider: true, sourceId: true, sourceUrl: true } },
            artists: {
              select: {
                artistId: true,
                role: true,
                position: true,
                artist: { select: { id: true, name: true, normalizedName: true, coverUrl: true } },
              },
            },
          },
        },
      },
    }), prisma.$queryRawUnsafe<{ songCount: number; albumCount: number }[]>(
      `SELECT COUNT(DISTINCT ta."trackId")::int AS "songCount",
              COUNT(DISTINCT CASE
                WHEN LOWER(BTRIM(COALESCE(t."album", ''))) IN ('', 'single', 'youtube', 'unknown album') THEN NULL
                ELSE COALESCE(t."albumId"::text, BTRIM(t."album"))
              END)::int AS "albumCount"
       FROM "TrackArtist" ta JOIN "Track" t ON t."id" = ta."trackId"
       WHERE ta."artistId" = $1
         AND t."status" = 'ACTIVE'
         AND EXISTS (SELECT 1 FROM "MusicFile" f WHERE f."trackId" = t."id")
         AND (t."isPublic" = true OR t."ownerId" = $2 OR EXISTS (
           SELECT 1 FROM "TrackAccess" access
           WHERE access."trackId" = t."id" AND access."userId" = $2
         ))`,
      req.params.id, req.user!.id,
    )]);
    const hasMore = rows.length > take;
    const items = hasMore ? rows.slice(0, take) : rows;
    return res.json({ tracks: items.map((item) => item.track), nextCursor: hasMore ? items.at(-1)?.trackId ?? null : null, hasMore, songCount: counts[0]?.songCount || 0, albumCount: counts[0]?.albumCount || 0 });
  } catch (error) {
    console.error('Get artist tracks error:', error);
    return res.status(500).json({ error: 'Unable to load artist songs.' });
  }
}
