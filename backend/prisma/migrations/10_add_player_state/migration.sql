CREATE TABLE "PlayerState" (
    "userId" TEXT NOT NULL,
    "trackId" TEXT,
    "sourceType" TEXT,
    "sourceProvider" TEXT,
    "youtubeVideoId" TEXT,
    "trackSnapshot" JSONB,
    "queueSnapshot" JSONB,
    "position" INTEGER NOT NULL DEFAULT 0,
    "duration" INTEGER,
    "playbackRequested" BOOLEAN NOT NULL DEFAULT false,
    "paused" BOOLEAN NOT NULL DEFAULT true,
    "repeatMode" TEXT NOT NULL DEFAULT 'off',
    "shuffle" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlayerState_pkey" PRIMARY KEY ("userId")
);

CREATE INDEX "PlayerState_updatedAt_idx" ON "PlayerState"("updatedAt");

ALTER TABLE "PlayerState"
ADD CONSTRAINT "PlayerState_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
