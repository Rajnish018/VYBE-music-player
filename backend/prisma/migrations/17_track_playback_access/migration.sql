ALTER TABLE "Track"
ADD COLUMN "isPublic" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "ownerId" TEXT;

CREATE INDEX "Track_ownerId_idx" ON "Track"("ownerId");

CREATE TABLE "TrackAccess" (
    "trackId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrackAccess_pkey" PRIMARY KEY ("trackId", "userId")
);

CREATE INDEX "TrackAccess_userId_idx" ON "TrackAccess"("userId");

ALTER TABLE "Track"
ADD CONSTRAINT "Track_ownerId_fkey"
FOREIGN KEY ("ownerId") REFERENCES "User"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "TrackAccess"
ADD CONSTRAINT "TrackAccess_trackId_fkey"
FOREIGN KEY ("trackId") REFERENCES "Track"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TrackAccess"
ADD CONSTRAINT "TrackAccess_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
