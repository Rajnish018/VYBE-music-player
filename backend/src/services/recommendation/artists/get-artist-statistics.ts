import { withRecommendationDbLimit } from '../shared/recommendation-db';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../config/db';
import { playableTrackWhere } from '../shared/playable-track';

export async function getArtistStatistics(
  userId: string,
  artistIds: string[],
) {
  const emptyResult = {
    genresForArtist: new Map<string, Set<string>>(),
    genreNames: new Map<string, string>(),
    statsByArtist: new Map<
      string,
      {
        trackCount: number;
        albumCount: number;
        popularitySum: number;
      }
    >(),
  };

  if (!artistIds.length) {
    return emptyResult;
  }

  // 1. Fetch artist genres.
  const genresByArtist = await withRecommendationDbLimit(() => prisma.$queryRaw<
    Array<{
      artistId: string;
      genreId: string;
    }>
  >`
    SELECT
      ta."artistId" AS "artistId",
      tg."genreId" AS "genreId"

    FROM "TrackArtist" ta

    JOIN "TrackGenre" tg
      ON tg."trackId" = ta."trackId"

    JOIN "Track" t
      ON t."id" = ta."trackId"

    WHERE ta."artistId" IN (${Prisma.join(artistIds)})

      AND EXISTS (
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

    GROUP BY ta."artistId", tg."genreId"
  `);

  const genresForArtist = new Map<string, Set<string>>();

  genresByArtist.forEach(({ artistId, genreId }) => {
    const genres =
      genresForArtist.get(artistId) || new Set<string>();

    genres.add(genreId);

    genresForArtist.set(artistId, genres);
  });

  // 2. Resolve genre IDs into genre names.
  const allGenreIds = [
    ...new Set(
      [...genresForArtist.values()].flatMap((ids) => [...ids]),
    ),
  ];

  const genreRows = allGenreIds.length
    ? await withRecommendationDbLimit(() => prisma.genre.findMany({
        where: {
          id: {
            in: allGenreIds,
          },
        },
        select: {
          id: true,
          name: true,
        },
      }))
    : [];

  const genreNames = new Map(
    genreRows.map(({ id, name }) => [id, name]),
  );

  // 3. Fetch artist statistics.
  const artistStats = await withRecommendationDbLimit(() => prisma.$queryRaw<
    Array<{
      artistId: string;
      trackCount: number;
      albumCount: number;
      popularitySum: number;
    }>
  >`
    SELECT
      ta."artistId" AS "artistId",

      COUNT(DISTINCT t."id")::int AS "trackCount",

      COUNT(
        DISTINCT COALESCE(
          t."albumId",
          CASE
            WHEN NULLIF(BTRIM(t."album"), '') IS NOT NULL
            THEN
              LOWER(
                COALESCE(
                  NULLIF(BTRIM(t."albumArtist"), ''),
                  BTRIM(t."artist")
                )
              )
              || '::' ||
              LOWER(BTRIM(t."album"))
          END
        )
      )::int AS "albumCount",

      COALESCE(
        SUM(t."popularityScore"),
        0
      )::float AS "popularitySum"

    FROM "TrackArtist" ta

    JOIN "Track" t
      ON t."id" = ta."trackId"

    WHERE ta."artistId" IN (${Prisma.join(artistIds)})

      AND EXISTS (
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

    GROUP BY ta."artistId"
  `);

  const statsByArtist = new Map(
    artistStats.map((stats) => [
      stats.artistId,
      stats,
    ]),
  );

  return {
    genresForArtist,
    genreNames,
    statsByArtist,
  };
}