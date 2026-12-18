import { Response } from 'express';
import { prisma } from '../config/db';
import { AuthRequest } from '../middleware/auth.middleware';
import { parseIntegerQuery } from '../utils/apiContract';
import { isUuid } from '../middleware/validateUuidParams';

type FeedCursor = { date: string; kind: 'album' | 'track'; id: string };
type ReleaseRow = {
  id: string; kind: 'album' | 'track'; name: string; artist: string;
  type: string; coverUrl: string | null; releaseDate: Date;
};

function decodeCursor(value: unknown): FeedCursor | null {
  if (typeof value !== 'string' || value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const cursor = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as FeedCursor;
    const date = new Date(cursor.date);
    if (!isUuid(cursor.id) || !['album', 'track'].includes(cursor.kind) ||
      !Number.isFinite(date.getTime()) || date.toISOString() !== cursor.date) return null;
    return cursor;
  } catch { return null; }
}

export async function getFollowingFeedPreferences(req: AuthRequest, res: Response) {
  try {
    const preference = await prisma.userPreference.findUnique({ where: { userId: req.user!.id }, select: { followedArtistUpdates: true } });
    return res.json({ enabled: preference?.followedArtistUpdates ?? true });
  } catch (error) {
    console.error('Following feed preferences error:', error);
    return res.status(500).json({ error: 'Unable to load update preferences.' });
  }
}

export async function updateFollowingFeedPreferences(req: AuthRequest, res: Response) {
  if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be a boolean.' });
  try {
    const preference = await prisma.userPreference.upsert({
      where: { userId: req.user!.id },
      create: { userId: req.user!.id, followedArtistUpdates: req.body.enabled },
      update: { followedArtistUpdates: req.body.enabled },
      select: { followedArtistUpdates: true },
    });
    return res.json({ enabled: preference.followedArtistUpdates });
  } catch (error) {
    console.error('Update following feed preferences error:', error);
    return res.status(500).json({ error: 'Unable to update preferences.' });
  }
}

export async function getFollowingFeed(req: AuthRequest, res: Response) {
  const parsed = parseIntegerQuery(req.query.limit, { name: 'limit', defaultValue: 20, minimum: 1, maximum: 50 });
  if (!parsed.valid) return res.status(400).json({ error: 'INVALID_QUERY', message: parsed.message });
  const cursor = req.query.cursor === undefined ? null : decodeCursor(req.query.cursor);
  if (req.query.cursor !== undefined && !cursor) return res.status(400).json({ error: 'INVALID_CURSOR', message: 'Invalid release cursor.' });
  try {
    const userId = req.user!.id;
    const preference = await prisma.userPreference.findUnique({ where: { userId }, select: { followedArtistUpdates: true } });
    if (preference?.followedArtistUpdates === false) return res.json({ releases: [], enabled: false, hasMore: false, nextCursor: null });

    // Each album appears once, regardless of how many followed artists or
    // matching tracks it has. Legacy year-only releases use January 1.
    // All values are bound parameters; no user input is interpolated into SQL.
    const rows = await prisma.$queryRawUnsafe<ReleaseRow[]>(`
      WITH releases AS (
        SELECT a."id", 'album'::text AS kind, a."name", a."albumArtist" AS artist,
          a."type", a."thumbnailUrl" AS "coverUrl",
          COALESCE(a."releaseDate", CASE WHEN a."releaseYear" BETWEEN 1000 AND 9999 THEN make_date(a."releaseYear", 1, 1)::timestamp END) AS "releaseDate"
        FROM "Album" a
        WHERE a."status" = 'PUBLISHED' AND EXISTS (
          SELECT 1 FROM "Track" t
          JOIN "TrackArtist" ta ON ta."trackId" = t."id"
          JOIN "Artist" ar ON ar."id" = ta."artistId" AND ar."status" = 'PUBLISHED'
          JOIN "UserArtistFollow" f ON f."artistId" = ar."id" AND f."userId" = $1
          WHERE t."albumId" = a."id" AND t."status" = 'ACTIVE'
            AND (t."releaseDate" IS NULL OR t."releaseDate" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'))
            AND (t."releaseDate" IS NOT NULL OR t."releaseYear" IS NULL OR t."releaseYear" <= EXTRACT(YEAR FROM (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')))
            AND EXISTS (SELECT 1 FROM "MusicFile" mf WHERE mf."trackId" = t."id")
            AND (t."isPublic" OR t."ownerId" = $1 OR EXISTS (SELECT 1 FROM "TrackAccess" ac WHERE ac."trackId" = t."id" AND ac."userId" = $1))
        )
        UNION ALL
        SELECT t."id", 'track'::text AS kind, t."title" AS "name", t."artist",
          'SINGLE'::text AS "type", t."thumbnailUrl" AS "coverUrl",
          COALESCE(t."releaseDate", CASE WHEN t."releaseYear" BETWEEN 1000 AND 9999 THEN make_date(t."releaseYear", 1, 1)::timestamp END) AS "releaseDate"
        FROM "Track" t
        WHERE t."albumId" IS NULL AND t."status" = 'ACTIVE'
          AND EXISTS (SELECT 1 FROM "MusicFile" mf WHERE mf."trackId" = t."id")
          AND (t."isPublic" OR t."ownerId" = $1 OR EXISTS (SELECT 1 FROM "TrackAccess" ac WHERE ac."trackId" = t."id" AND ac."userId" = $1))
          AND EXISTS (SELECT 1 FROM "TrackArtist" ta JOIN "Artist" ar ON ar."id" = ta."artistId" AND ar."status" = 'PUBLISHED'
            JOIN "UserArtistFollow" f ON f."artistId" = ar."id" AND f."userId" = $1 WHERE ta."trackId" = t."id")
      )
      SELECT * FROM releases WHERE "releaseDate" IS NOT NULL AND "releaseDate" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
        AND ($2::timestamp IS NULL OR "releaseDate" < $2::timestamp OR
          ("releaseDate" = $2::timestamp AND (kind > $3 OR (kind = $3 AND "id" > $4))))
      ORDER BY "releaseDate" DESC, kind ASC, "id" ASC LIMIT $5`,
      userId, cursor?.date ?? null, cursor?.kind ?? '', cursor?.id ?? '', parsed.value + 1,
    );
    const hasMore = rows.length > parsed.value;
    const releases = hasMore ? rows.slice(0, parsed.value) : rows;
    const last = releases[releases.length - 1];
    const nextCursor = hasMore && last ? Buffer.from(JSON.stringify({ date: last.releaseDate.toISOString(), kind: last.kind, id: last.id })).toString('base64url') : null;
    return res.json({ releases, enabled: true, hasMore, nextCursor });
  } catch (error) {
    console.error('Following feed error:', error);
    return res.status(500).json({ error: 'Unable to load followed artist releases.' });
  }
}
