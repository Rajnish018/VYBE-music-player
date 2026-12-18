ALTER TABLE "PlaybackMetric"
DROP CONSTRAINT "PlaybackMetric_userId_fkey",
DROP CONSTRAINT "PlaybackMetric_trackId_fkey";

DROP INDEX "PlaybackMetric_userId_createdAt_idx";

ALTER TABLE "PlaybackMetric"
DROP COLUMN "userId",
DROP COLUMN "trackId",
DROP COLUMN "sessionId";
