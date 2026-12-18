CREATE TABLE "UserArtistFollow" (
    "userId" TEXT NOT NULL,
    "artistId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UserArtistFollow_pkey" PRIMARY KEY ("userId", "artistId")
);

CREATE INDEX "UserArtistFollow_artistId_idx" ON "UserArtistFollow"("artistId");
CREATE INDEX "UserArtistFollow_userId_createdAt_idx" ON "UserArtistFollow"("userId", "createdAt");

ALTER TABLE "UserArtistFollow" ADD CONSTRAINT "UserArtistFollow_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserArtistFollow" ADD CONSTRAINT "UserArtistFollow_artistId_fkey"
FOREIGN KEY ("artistId") REFERENCES "Artist"("id") ON DELETE CASCADE ON UPDATE CASCADE;
