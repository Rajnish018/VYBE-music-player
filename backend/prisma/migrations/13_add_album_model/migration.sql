-- Keep the existing Track album fields for compatibility while introducing a
-- normalized, first-class album record and linking every existing album track.
CREATE TABLE "Album" (
    "id" TEXT NOT NULL,
    "identityKey" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "albumArtist" TEXT NOT NULL,
    "normalizedAlbumArtist" TEXT NOT NULL,
    "releaseYear" INTEGER,
    "releaseDate" TIMESTAMP(3),
    "movie" TEXT,
    "language" TEXT,
    "explicit" BOOLEAN,
    "copyright" TEXT,
    "publisher" TEXT,
    "description" TEXT,
    "thumbnailUrl" TEXT,
    "coverMimeType" TEXT,
    "coverWidth" INTEGER,
    "coverHeight" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Album_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Album_identityKey_key" ON "Album"("identityKey");
CREATE INDEX "Album_normalizedName_idx" ON "Album"("normalizedName");
CREATE INDEX "Album_normalizedAlbumArtist_idx" ON "Album"("normalizedAlbumArtist");
CREATE INDEX "Album_releaseYear_idx" ON "Album"("releaseYear");

ALTER TABLE "Track" ADD COLUMN "albumId" TEXT;
CREATE INDEX "Track_albumId_idx" ON "Track"("albumId");

WITH normalized_tracks AS (
    SELECT
        t.*,
        LOWER(REGEXP_REPLACE(BTRIM(t."album"), '\s+', ' ', 'g')) AS normalized_name,
        LOWER(REGEXP_REPLACE(BTRIM(COALESCE(NULLIF(BTRIM(t."albumArtist"), ''), t."artist")), '\s+', ' ', 'g')) AS normalized_album_artist
    FROM "Track" t
    WHERE NULLIF(BTRIM(t."album"), '') IS NOT NULL
), keyed_tracks AS (
    SELECT
        normalized_tracks.*,
        normalized_name || CHR(31) || normalized_album_artist || CHR(31) || COALESCE("releaseYear"::TEXT, 'unknown') AS identity_key
    FROM normalized_tracks
), album_rows AS (
    SELECT
        identity_key,
        MIN(BTRIM("album")) AS name,
        normalized_name,
        MIN(BTRIM(COALESCE(NULLIF(BTRIM("albumArtist"), ''), "artist"))) AS album_artist,
        normalized_album_artist,
        "releaseYear",
        MIN("releaseDate") AS release_date,
        MIN("movie") AS movie,
        MIN("language") AS language,
        BOOL_OR("explicit") AS explicit,
        MIN("copyright") AS copyright,
        MIN("publisher") AS publisher,
        MIN("description") AS description,
        (ARRAY_AGG("thumbnailUrl" ORDER BY "discNumber" NULLS LAST, "trackNumber" NULLS LAST, "id") FILTER (WHERE "thumbnailUrl" IS NOT NULL))[1] AS thumbnail_url,
        (ARRAY_AGG("coverMimeType" ORDER BY "discNumber" NULLS LAST, "trackNumber" NULLS LAST, "id") FILTER (WHERE "thumbnailUrl" IS NOT NULL))[1] AS cover_mime_type,
        (ARRAY_AGG("coverWidth" ORDER BY "discNumber" NULLS LAST, "trackNumber" NULLS LAST, "id") FILTER (WHERE "thumbnailUrl" IS NOT NULL))[1] AS cover_width,
        (ARRAY_AGG("coverHeight" ORDER BY "discNumber" NULLS LAST, "trackNumber" NULLS LAST, "id") FILTER (WHERE "thumbnailUrl" IS NOT NULL))[1] AS cover_height,
        MIN("createdAt") AS created_at
    FROM keyed_tracks
    GROUP BY identity_key, normalized_name, normalized_album_artist, "releaseYear"
)
INSERT INTO "Album" (
    "id", "identityKey", "name", "normalizedName", "albumArtist", "normalizedAlbumArtist",
    "releaseYear", "releaseDate", "movie", "language", "explicit", "copyright", "publisher",
    "description", "thumbnailUrl", "coverMimeType", "coverWidth", "coverHeight", "createdAt", "updatedAt"
)
SELECT
    MD5(identity_key)::UUID::TEXT,
    identity_key,
    name,
    normalized_name,
    album_artist,
    normalized_album_artist,
    "releaseYear",
    release_date,
    movie,
    language,
    explicit,
    copyright,
    publisher,
    description,
    thumbnail_url,
    cover_mime_type,
    cover_width,
    cover_height,
    created_at,
    CURRENT_TIMESTAMP
FROM album_rows;

UPDATE "Track" t
SET "albumId" = a."id"
FROM "Album" a
WHERE NULLIF(BTRIM(t."album"), '') IS NOT NULL
  AND a."identityKey" =
    LOWER(REGEXP_REPLACE(BTRIM(t."album"), '\s+', ' ', 'g')) || CHR(31) ||
    LOWER(REGEXP_REPLACE(BTRIM(COALESCE(NULLIF(BTRIM(t."albumArtist"), ''), t."artist")), '\s+', ' ', 'g')) || CHR(31) ||
    COALESCE(t."releaseYear"::TEXT, 'unknown');

ALTER TABLE "Track"
ADD CONSTRAINT "Track_albumId_fkey"
FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE SET NULL ON UPDATE CASCADE;
