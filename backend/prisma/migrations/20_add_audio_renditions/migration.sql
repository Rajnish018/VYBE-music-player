CREATE TYPE "AudioRenditionProfile" AS ENUM (
    'LOW',
    'STANDARD',
    'HIGH',
    'VERY_HIGH'
);

CREATE TYPE "AudioRenditionStatus" AS ENUM (
    'PENDING',
    'PROCESSING',
    'READY',
    'FAILED'
);

CREATE TABLE "AudioRendition" (
    "id" TEXT NOT NULL,
    "trackId" TEXT NOT NULL,
    "profile" "AudioRenditionProfile" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "bitrateKbps" INTEGER,
    "codec" TEXT,
    "container" TEXT,
    "sampleRate" INTEGER,
    "channels" INTEGER,
    "fileSize" BIGINT,
    "storageProvider" TEXT,
    "storageKey" TEXT,
    "checksum" TEXT,
    "status" "AudioRenditionStatus" NOT NULL DEFAULT 'PENDING',
    "failureCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AudioRendition_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AudioRendition_trackId_profile_version_key"
ON "AudioRendition"("trackId", "profile", "version");

CREATE UNIQUE INDEX "AudioRendition_storageProvider_storageKey_key"
ON "AudioRendition"("storageProvider", "storageKey");

CREATE INDEX "AudioRendition_trackId_status_idx"
ON "AudioRendition"("trackId", "status");

ALTER TABLE "AudioRendition"
ADD CONSTRAINT "AudioRendition_trackId_fkey"
FOREIGN KEY ("trackId") REFERENCES "Track"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
