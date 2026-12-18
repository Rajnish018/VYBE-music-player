-- Album tracks with no albumArtist were initially assigned Track.artist as
-- their album artist. Group records that independently confirm a compilation:
-- same normalized album title/year/label/copyright, with multiple performers.
-- The migration only relinks tracks and does not remove any tracks or files.
WITH eligible_collections AS (
    SELECT
        LOWER(REGEXP_REPLACE(BTRIM(t."album"), '\s+', ' ', 'g')) AS normalized_name,
        t."releaseYear" AS release_year,
        t."publisher" AS publisher,
        t."copyright" AS copyright,
        MIN(t."albumId") AS canonical_album_id
    FROM "Track" t
    WHERE NULLIF(BTRIM(t."album"), '') IS NOT NULL
      AND t."releaseYear" IS NOT NULL
      AND t."albumId" IS NOT NULL
      AND NULLIF(BTRIM(t."albumArtist"), '') IS NULL
    GROUP BY
        LOWER(REGEXP_REPLACE(BTRIM(t."album"), '\s+', ' ', 'g')),
        t."releaseYear",
        t."publisher",
        t."copyright"
    HAVING COUNT(DISTINCT LOWER(REGEXP_REPLACE(BTRIM(t."artist"), '\s+', ' ', 'g'))) > 1
       AND COUNT(DISTINCT t."albumId") > 1
), canonical_albums AS (
    UPDATE "Album" a
    SET "albumArtist" = 'Various Artists',
        "normalizedAlbumArtist" = 'various artists',
        "updatedAt" = CURRENT_TIMESTAMP
    FROM eligible_collections c
    WHERE a."id" = c.canonical_album_id
    RETURNING a."id", c.normalized_name, c.release_year, c.publisher, c.copyright
)
UPDATE "Track" t
SET "albumId" = canonical."id"
FROM canonical_albums canonical
WHERE NULLIF(BTRIM(t."album"), '') IS NOT NULL
  AND LOWER(REGEXP_REPLACE(BTRIM(t."album"), '\s+', ' ', 'g')) = canonical.normalized_name
  AND t."releaseYear" = canonical.release_year
  AND t."publisher" IS NOT DISTINCT FROM canonical.publisher
  AND t."copyright" IS NOT DISTINCT FROM canonical.copyright
  AND NULLIF(BTRIM(t."albumArtist"), '') IS NULL;
