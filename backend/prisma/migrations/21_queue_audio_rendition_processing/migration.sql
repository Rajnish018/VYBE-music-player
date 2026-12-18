ALTER TABLE "AudioRendition"
ADD COLUMN "sourceHash" TEXT;

UPDATE "AudioRendition" AS rendition
SET "sourceHash" = source."audioHash"
FROM (
    SELECT DISTINCT ON ("trackId")
        "trackId",
        "audioHash"
    FROM "MusicFile"
    WHERE "audioHash" IS NOT NULL
    ORDER BY "trackId", "createdAt" DESC, "id" DESC
) AS source
WHERE source."trackId" = rendition."trackId"
  AND rendition."sourceHash" IS NULL;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "AudioRendition"
        WHERE "sourceHash" IS NULL OR "sourceHash" = ''
    ) THEN
        RAISE EXCEPTION
            'Cannot migrate AudioRendition rows without a matching MusicFile.audioHash';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM "AudioRendition"
        GROUP BY "trackId", "profile", "sourceHash"
        HAVING COUNT(*) > 1
    ) THEN
        RAISE EXCEPTION
            'Cannot migrate duplicate rendition profiles for the same source hash';
    END IF;
END $$;

ALTER TABLE "AudioRendition"
ALTER COLUMN "sourceHash" SET NOT NULL;

CREATE UNIQUE INDEX "AudioRendition_trackId_profile_sourceHash_key"
ON "AudioRendition"("trackId", "profile", "sourceHash");

ALTER TABLE "UploadOperation"
ADD COLUMN "renditionId" TEXT,
ADD COLUMN "attemptCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "nextAttemptAt" TIMESTAMP(3),
ADD COLUMN "workerToken" TEXT,
ADD COLUMN "oldRenditionNodeIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE UNIQUE INDEX "UploadOperation_renditionId_key"
ON "UploadOperation"("renditionId");

CREATE INDEX "UploadOperation_type_status_createdAt_idx"
ON "UploadOperation"("type", "status", "createdAt");

CREATE INDEX "UploadOperation_type_status_nextAttemptAt_createdAt_idx"
ON "UploadOperation"("type", "status", "nextAttemptAt", "createdAt");

ALTER TABLE "UploadOperation"
ADD CONSTRAINT "UploadOperation_renditionId_fkey"
FOREIGN KEY ("renditionId") REFERENCES "AudioRendition"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

DROP INDEX "UploadOperation_active_track_unique";

CREATE UNIQUE INDEX "UploadOperation_active_track_unique"
ON "UploadOperation" ("trackId")
WHERE "trackId" IS NOT NULL
  AND "status" IN (
    'PENDING',
    'UPLOADING',
    'DB_COMMITTING',
    'ROLLING_BACK'
  )
  AND "type" <> 'PROCESS_RENDITION';
