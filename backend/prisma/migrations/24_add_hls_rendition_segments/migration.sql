CREATE TABLE "AudioRenditionSegment" (
    "id" TEXT NOT NULL,
    "renditionId" TEXT NOT NULL,
    "segmentIndex" INTEGER NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "fileSize" BIGINT NOT NULL,
    "checksum" TEXT NOT NULL,
    "storageProvider" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AudioRenditionSegment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AudioRenditionSegment_renditionId_segmentIndex_key"
ON "AudioRenditionSegment"("renditionId", "segmentIndex");

CREATE UNIQUE INDEX "AudioRenditionSegment_storageProvider_storageKey_key"
ON "AudioRenditionSegment"("storageProvider", "storageKey");

CREATE INDEX "AudioRenditionSegment_renditionId_segmentIndex_idx"
ON "AudioRenditionSegment"("renditionId", "segmentIndex");

ALTER TABLE "AudioRenditionSegment"
ADD CONSTRAINT "AudioRenditionSegment_renditionId_fkey"
FOREIGN KEY ("renditionId") REFERENCES "AudioRendition"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
