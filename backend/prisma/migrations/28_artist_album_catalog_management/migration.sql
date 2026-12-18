-- Additive catalog metadata. Existing/imported records remain public so this
-- migration does not unexpectedly remove a listener's library or playback.
CREATE TYPE "CatalogStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');
CREATE TYPE "ArtistCreditRole" AS ENUM ('PRIMARY', 'FEATURED', 'REMIXER', 'PRODUCER', 'COMPOSER', 'LYRICIST', 'OTHER');

ALTER TABLE "Artist"
  ADD COLUMN "slug" TEXT,
  ADD COLUMN "status" "CatalogStatus" NOT NULL DEFAULT 'PUBLISHED',
  ADD COLUMN "bannerUrl" TEXT,
  ADD COLUMN "verified" BOOLEAN NOT NULL DEFAULT false;

-- The UUID suffix makes the backfill deterministic and collision-safe, even
-- for names that normalize to the same URL-safe text.
UPDATE "Artist"
SET "slug" = COALESCE(
  NULLIF(TRIM(BOTH '-' FROM REGEXP_REPLACE(LOWER("normalizedName"), '[^a-z0-9]+', '-', 'g')), ''),
  'artist'
) || '-' || SUBSTRING("id" FROM 1 FOR 8)
WHERE "slug" IS NULL;

ALTER TABLE "Artist" ALTER COLUMN "slug" SET NOT NULL;
CREATE UNIQUE INDEX "Artist_slug_key" ON "Artist"("slug");
CREATE INDEX "Artist_status_name_idx" ON "Artist"("status", "name");

ALTER TABLE "Album"
  ADD COLUMN "type" TEXT NOT NULL DEFAULT 'ALBUM',
  ADD COLUMN "status" "CatalogStatus" NOT NULL DEFAULT 'PUBLISHED';

ALTER TABLE "TrackArtist"
  ADD COLUMN "role" "ArtistCreditRole" NOT NULL DEFAULT 'PRIMARY',
  ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX "TrackArtist_trackId_position_idx" ON "TrackArtist"("trackId", "position");

ALTER TABLE "AlbumArtist"
  ADD COLUMN "role" "ArtistCreditRole" NOT NULL DEFAULT 'PRIMARY',
  ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX "AlbumArtist_albumId_position_idx" ON "AlbumArtist"("albumId", "position");

CREATE TABLE "ArtistAlias" (
  "id" TEXT NOT NULL,
  "artistId" TEXT NOT NULL,
  "alias" TEXT NOT NULL,
  "normalizedAlias" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ArtistAlias_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ArtistAlias_artistId_normalizedAlias_key" ON "ArtistAlias"("artistId", "normalizedAlias");
CREATE INDEX "ArtistAlias_normalizedAlias_idx" ON "ArtistAlias"("normalizedAlias");
ALTER TABLE "ArtistAlias" ADD CONSTRAINT "ArtistAlias_artistId_fkey"
  FOREIGN KEY ("artistId") REFERENCES "Artist"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ArtistExternalId" (
  "id" TEXT NOT NULL,
  "artistId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "externalId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ArtistExternalId_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ArtistExternalId_provider_externalId_key" ON "ArtistExternalId"("provider", "externalId");
CREATE INDEX "ArtistExternalId_artistId_idx" ON "ArtistExternalId"("artistId");
ALTER TABLE "ArtistExternalId" ADD CONSTRAINT "ArtistExternalId_artistId_fkey"
  FOREIGN KEY ("artistId") REFERENCES "Artist"("id") ON DELETE CASCADE ON UPDATE CASCADE;
