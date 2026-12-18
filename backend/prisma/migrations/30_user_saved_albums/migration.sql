CREATE TABLE "UserSavedAlbum" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "albumId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UserSavedAlbum_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "UserSavedAlbum_userId_albumId_key" ON "UserSavedAlbum"("userId", "albumId");
CREATE INDEX "UserSavedAlbum_userId_createdAt_id_idx" ON "UserSavedAlbum"("userId", "createdAt", "id");
CREATE INDEX "UserSavedAlbum_albumId_idx" ON "UserSavedAlbum"("albumId");
ALTER TABLE "UserSavedAlbum" ADD CONSTRAINT "UserSavedAlbum_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserSavedAlbum" ADD CONSTRAINT "UserSavedAlbum_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE;
