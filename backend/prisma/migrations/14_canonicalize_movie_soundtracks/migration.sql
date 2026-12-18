-- When the album title is also explicitly recorded as the movie title, Track.artist
-- is a per-track performer credit rather than an album artist. Link those tracks
-- to one Various Artists album row while retaining every Track and old Album row.
WITH movie_albums AS (
    SELECT
        LOWER(REGEXP_REPLACE(BTRIM(t."album"), '\s+', ' ', 'g')) AS normalized_name,
        t."releaseYear" AS release_year,
        MIN(BTRIM(t."movie")) AS movie_name,
        MIN(t."albumId") AS canonical_album_id
    FROM "Track" t
    WHERE NULLIF(BTRIM(t."album"), '') IS NOT NULL
      AND NULLIF(BTRIM(t."movie"), '') IS NOT NULL
      AND LOWER(REGEXP_REPLACE(BTRIM(t."album"), '\s+', ' ', 'g')) =
          LOWER(REGEXP_REPLACE(BTRIM(t."movie"), '\s+', ' ', 'g'))
      AND NULLIF(BTRIM(t."albumArtist"), '') IS NULL
      AND t."albumId" IS NOT NULL
    GROUP BY
        LOWER(REGEXP_REPLACE(BTRIM(t."album"), '\s+', ' ', 'g')),
        t."releaseYear"
), updated_canonical_albums AS (
    UPDATE "Album" a
    SET
        "identityKey" = movie_albums.normalized_name || CHR(31) || 'various artists' || CHR(31) || COALESCE(movie_albums.release_year::TEXT, 'unknown'),
        "normalizedName" = movie_albums.normalized_name,
        "albumArtist" = 'Various Artists',
        "normalizedAlbumArtist" = 'various artists',
        "movie" = movie_albums.movie_name,
        "updatedAt" = CURRENT_TIMESTAMP
    FROM movie_albums
    WHERE a."id" = movie_albums.canonical_album_id
    RETURNING a."id", movie_albums.normalized_name, movie_albums.release_year
)
UPDATE "Track" t
SET "albumId" = canonical."id"
FROM updated_canonical_albums canonical
WHERE NULLIF(BTRIM(t."album"), '') IS NOT NULL
  AND NULLIF(BTRIM(t."albumArtist"), '') IS NULL
  AND LOWER(REGEXP_REPLACE(BTRIM(t."album"), '\s+', ' ', 'g')) = canonical.normalized_name
  AND t."releaseYear" IS NOT DISTINCT FROM canonical.release_year;
