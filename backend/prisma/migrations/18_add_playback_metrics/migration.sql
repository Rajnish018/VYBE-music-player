CREATE TYPE "PlaybackMetricType" AS ENUM (
    'FIRST_AUDIO',
    'STARTUP_FAILURE',
    'REBUFFER',
    'SEEK'
);

CREATE TABLE "PlaybackMetric" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "trackId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "type" "PlaybackMetricType" NOT NULL,
    "valueMs" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlaybackMetric_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PlaybackMetric_eventId_key" ON "PlaybackMetric"("eventId");
CREATE INDEX "PlaybackMetric_createdAt_idx" ON "PlaybackMetric"("createdAt");
CREATE INDEX "PlaybackMetric_type_createdAt_idx" ON "PlaybackMetric"("type", "createdAt");
CREATE INDEX "PlaybackMetric_userId_createdAt_idx" ON "PlaybackMetric"("userId", "createdAt");

ALTER TABLE "PlaybackMetric"
ADD CONSTRAINT "PlaybackMetric_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PlaybackMetric"
ADD CONSTRAINT "PlaybackMetric_trackId_fkey"
FOREIGN KEY ("trackId") REFERENCES "Track"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
