import { withRecommendationDbLimit } from '../shared/recommendation-db';
import { prisma } from '../../../config/db';

export type AlbumCandidateGroup = {
  albumId: string;
  album: string;
  albumArtist: string;
  albumCount: number;
  popularitySum: number;
  artistIds: string[];
  releaseYear: number | null;
  releaseDate: Date | null;
  thumbnailUrl: string | null;
};

export async function getAlbumCandidates(
  userId: string,
): Promise<AlbumCandidateGroup[]> {
  return withRecommendationDbLimit(() => prisma.$queryRaw<AlbumCandidateGroup[]>`
    SELECT
      a."id" AS "albumId",
      a."name" AS "album",
      a."albumArtist" AS "albumArtist",
      COUNT(DISTINCT t."id")::int AS "albumCount",
      COALESCE(SUM(t."popularityScore"), 0)::float AS "popularitySum",
      COALESCE(
        ARRAY_AGG(DISTINCT ta."artistId")
          FILTER (WHERE ta."artistId" IS NOT NULL),
        ARRAY[]::text[]
      ) AS "artistIds",
      a."releaseYear" AS "releaseYear",
      a."releaseDate" AS "releaseDate",
      a."thumbnailUrl" AS "thumbnailUrl"

    FROM "Album" a

    JOIN "Track" t
      ON t."albumId" = a."id"

    LEFT JOIN "TrackArtist" ta
      ON ta."trackId" = t."id"

    WHERE EXISTS (
      SELECT 1
      FROM "MusicFile" mf
      WHERE mf."trackId" = t."id"
    )
    AND t."status" = 'ACTIVE'::"TrackStatus"
    AND (
      t."isPublic" = TRUE
      OR t."ownerId" = ${userId}
      OR EXISTS (
        SELECT 1
        FROM "TrackAccess" grant_row
        WHERE grant_row."trackId" = t."id"
          AND grant_row."userId" = ${userId}
      )
    )

    GROUP BY a."id"

    ORDER BY
      COALESCE(SUM(t."popularityScore"), 0) DESC,
      COUNT(DISTINCT t."id") DESC,
      a."name" ASC

    LIMIT 150
  `);
}