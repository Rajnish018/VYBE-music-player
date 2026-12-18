CREATE TYPE "PlaybackEventType" AS ENUM ('PLAY', 'PROGRESS', 'PAUSE', 'COMPLETE', 'SKIP', 'REPLAY');

CREATE TABLE "PlaybackEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "trackId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "type" "PlaybackEventType" NOT NULL,
    "positionMs" INTEGER NOT NULL,
    "listenedDurationMs" INTEGER NOT NULL DEFAULT 0,
    "trackDurationMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlaybackEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PlaybackEvent_userId_sessionId_type_key" ON "PlaybackEvent"("userId", "sessionId", "type");
CREATE INDEX "PlaybackEvent_userId_createdAt_idx" ON "PlaybackEvent"("userId", "createdAt");
CREATE INDEX "PlaybackEvent_trackId_type_createdAt_idx" ON "PlaybackEvent"("trackId", "type", "createdAt");

ALTER TABLE "PlaybackEvent" ADD CONSTRAINT "PlaybackEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PlaybackEvent" ADD CONSTRAINT "PlaybackEvent_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE CASCADE ON UPDATE CASCADE;
