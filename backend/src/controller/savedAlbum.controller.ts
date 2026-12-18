import { Response } from 'express';
import { prisma } from '../config/db';
import { AuthRequest } from '../middleware/auth.middleware';
import { isUuid } from '../middleware/validateUuidParams';
import { playableTrackWhere } from '../services/recommendation/shared/playable-track';
import { invalidateUserRecommendationsCache } from '../services/redisService';
import { parseIntegerQuery } from '../utils/apiContract';

async function availableAlbum(userId: string, albumId: string) {
  return prisma.album.findFirst({
    where: { id: albumId, status: 'PUBLISHED', tracks: { some: playableTrackWhere(userId) } },
    select: { id: true, name: true, albumArtist: true, thumbnailUrl: true, releaseYear: true },
  });
}

export async function saveAlbum(req: AuthRequest, res: Response) {
  try {
    const userId = req.user!.id;
    const album = await availableAlbum(userId, req.params.id);
    if (!album) return res.status(404).json({ error: 'Album not found.' });
    await prisma.userSavedAlbum.createMany({ data: [{ userId, albumId: album.id }], skipDuplicates: true });
    await invalidateUserRecommendationsCache(userId);
    return res.json({ isSaved: true, album });
  } catch (error) {
    console.error('Save album error:', error);
    return res.status(500).json({ error: 'Unable to save album.' });
  }
}

export async function unsaveAlbum(req: AuthRequest, res: Response) {
  try {
    const userId = req.user!.id;
    const album = await prisma.album.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!album) return res.status(404).json({ error: 'Album not found.' });
    await prisma.userSavedAlbum.deleteMany({ where: { userId, albumId: album.id } });
    await invalidateUserRecommendationsCache(userId);
    return res.json({ isSaved: false, albumId: album.id });
  } catch (error) {
    console.error('Unsave album error:', error);
    return res.status(500).json({ error: 'Unable to remove album.' });
  }
}

export async function getAlbumSaveStatus(req: AuthRequest, res: Response) {
  try {
    const userId = req.user!.id;
    if (!(await availableAlbum(userId, req.params.id))) return res.status(404).json({ error: 'Album not found.' });
    const saved = await prisma.userSavedAlbum.findUnique({ where: { userId_albumId: { userId, albumId: req.params.id } }, select: { id: true } });
    return res.json({ albumId: req.params.id, isSaved: Boolean(saved) });
  } catch (error) {
    console.error('Album save status error:', error);
    return res.status(500).json({ error: 'Unable to load album save status.' });
  }
}

export async function listSavedAlbums(req: AuthRequest, res: Response) {
  const limit = parseIntegerQuery(req.query.limit, { name: 'limit', defaultValue: 20, minimum: 1, maximum: 50 });
  if (!limit.valid) return res.status(400).json({ error: 'INVALID_QUERY', message: limit.message });
  const cursor = req.query.cursor;
  if (cursor !== undefined && !isUuid(cursor)) return res.status(400).json({ error: 'INVALID_CURSOR' });
  try {
    const userId = req.user!.id;
    if (cursor && !(await prisma.userSavedAlbum.findFirst({ where: { id: cursor, userId }, select: { id: true } }))) {
      return res.status(400).json({ error: 'INVALID_CURSOR' });
    }
    const rows = await prisma.userSavedAlbum.findMany({
      where: { userId, album: { status: 'PUBLISHED', tracks: { some: playableTrackWhere(userId) } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit.value + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, createdAt: true, album: { select: {
        id: true, name: true, albumArtist: true, thumbnailUrl: true, releaseYear: true,
        tracks: { where: playableTrackWhere(userId), select: { thumbnailUrl: true }, take: 1 },
        _count: { select: { tracks: { where: playableTrackWhere(userId) } } },
      } } },
    });
    const hasMore = rows.length > limit.value;
    const page = rows.slice(0, limit.value);
    return res.json({ albums: page.map(({ album, createdAt }) => ({
      id: album.id, name: album.name, artist: album.albumArtist,
      thumbnailUrl: album.thumbnailUrl || album.tracks[0]?.thumbnailUrl || null,
      releaseYear: album.releaseYear, trackCount: album._count.tracks, savedAt: createdAt, isSaved: true,
    })), hasMore, nextCursor: hasMore ? page[page.length - 1].id : null });
  } catch (error) {
    console.error('Saved albums error:', error);
    return res.status(500).json({ error: 'Unable to load saved albums.' });
  }
}
