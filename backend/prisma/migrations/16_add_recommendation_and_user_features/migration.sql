-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'BLOCKED', 'DELETED');

-- CreateEnum
CREATE TYPE "TrackStatus" AS ENUM ('ACTIVE', 'PROCESSING', 'BLOCKED');

-- CreateEnum
CREATE TYPE "TrackVersion" AS ENUM ('ORIGINAL', 'REMIX', 'ACOUSTIC', 'LIVE', 'INSTRUMENTAL', 'COVER', 'EXTENDED', 'RADIO_EDIT', 'OTHER');

-- CreateEnum
CREATE TYPE "RecommendationType" AS ENUM ('PERSONALIZED', 'TRENDING', 'DAILY_MIX', 'SIMILAR_TRACKS', 'POPULAR_ARTISTS', 'RECOMMENDED_ALBUMS', 'ROMANTIC', 'BOLLYWOOD', 'PUNJABI', 'NEW_RELEASES');

-- CreateEnum
CREATE TYPE "RecommendationReason" AS ENUM ('BECAUSE_YOU_LISTEN', 'SIMILAR_TO_FAVORITES', 'POPULAR_IN_GENRE', 'TRENDING', 'NEW_RELEASE', 'SIMILAR_ARTIST', 'EDITORIAL', 'DISCOVERY');

-- CreateEnum
CREATE TYPE "InteractionType" AS ENUM ('LIKE', 'DISLIKE', 'SKIP', 'SAVE', 'SHARE', 'PLAY', 'ADD_TO_PLAYLIST');

-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'SUPER_ADMIN';

-- DropIndex
DROP INDEX "Favorite_userId_idx";

-- DropIndex
DROP INDEX "PlaybackEvent_userId_sessionId_type_key";

-- DropIndex
DROP INDEX "PlaybackHistory_lastPlayedAt_idx";

-- DropIndex
DROP INDEX "PlaybackHistory_trackId_idx";

-- DropIndex
DROP INDEX "PlaybackHistory_userId_idx";

-- DropIndex
DROP INDEX "Playlist_userId_idx";

-- DropIndex
DROP INDEX "Track_normalizedTitle_normalizedArtist_key";

-- DropIndex
DROP INDEX "TrackSource_sourceId_idx";

-- DropIndex
DROP INDEX "UploadOperation_status_idx";

-- AlterTable
ALTER TABLE "MusicFile" ALTER COLUMN "fileSize" SET DATA TYPE BIGINT;

-- AlterTable
ALTER TABLE "PlaybackEvent" ADD COLUMN     "eventId" TEXT;

-- AlterTable
ALTER TABLE "PlayerState" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "Playlist" ADD COLUMN     "coverUrl" TEXT,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "isPublic" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Track" ADD COLUMN     "isRemix" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "playCount" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "popularityScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "status" "TrackStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "version" "TrackVersion" NOT NULL DEFAULT 'ORIGINAL',
ADD COLUMN     "versionDetail" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "avatarUrl" TEXT,
ADD COLUMN     "isEmailVerified" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "name" TEXT,
ADD COLUMN     "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE';

-- CreateTable
CREATE TABLE "UserPreference" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "preferredLanguage" TEXT,
    "autoplay" BOOLEAN NOT NULL DEFAULT true,
    "explicitContent" BOOLEAN NOT NULL DEFAULT false,
    "personalized" BOOLEAN NOT NULL DEFAULT true,
    "audioQuality" TEXT NOT NULL DEFAULT 'auto',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserPreference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "refreshTokenHash" TEXT NOT NULL,
    "deviceName" TEXT,
    "deviceType" TEXT,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),

    CONSTRAINT "UserSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlbumArtist" (
    "albumId" TEXT NOT NULL,
    "artistId" TEXT NOT NULL,

    CONSTRAINT "AlbumArtist_pkey" PRIMARY KEY ("albumId","artistId")
);

-- CreateTable
CREATE TABLE "UserTrackInteraction" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "trackId" TEXT NOT NULL,
    "type" "InteractionType" NOT NULL,
    "weight" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserTrackInteraction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserTasteProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "preferredGenres" JSONB,
    "preferredArtists" JSONB,
    "preferredLanguages" JSONB,
    "preferredMoods" JSONB,
    "energyPreference" DOUBLE PRECISION,
    "popularityPreference" DOUBLE PRECISION,
    "profileVersion" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserTasteProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Recommendation" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "type" "RecommendationType" NOT NULL,
    "algorithmVersion" TEXT,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "context" JSONB,

    CONSTRAINT "Recommendation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecommendationItem" (
    "id" TEXT NOT NULL,
    "recommendationId" TEXT NOT NULL,
    "trackId" TEXT,
    "artistId" TEXT,
    "albumId" TEXT,
    "score" DOUBLE PRECISION NOT NULL,
    "reason" "RecommendationReason",
    "reasonDetail" TEXT,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecommendationItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrackAudioFeature" (
    "id" TEXT NOT NULL,
    "trackId" TEXT NOT NULL,
    "bpm" DOUBLE PRECISION,
    "energy" DOUBLE PRECISION,
    "danceability" DOUBLE PRECISION,
    "valence" DOUBLE PRECISION,
    "acousticness" DOUBLE PRECISION,
    "instrumentalness" DOUBLE PRECISION,
    "speechiness" DOUBLE PRECISION,
    "loudness" DOUBLE PRECISION,
    "key" INTEGER,
    "mode" INTEGER,
    "timeSignature" INTEGER,
    "analysisProvider" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrackAudioFeature_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrackFingerprint" (
    "id" TEXT NOT NULL,
    "trackId" TEXT NOT NULL,
    "algorithm" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "fingerprintHash" TEXT,
    "durationMs" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrackFingerprint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrackSimilarity" (
    "id" TEXT NOT NULL,
    "trackId" TEXT NOT NULL,
    "similarTrackId" TEXT NOT NULL,
    "similarityScore" DOUBLE PRECISION NOT NULL,
    "algorithmVersion" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrackSimilarity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyTrending" (
    "id" TEXT NOT NULL,
    "trackId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "region" TEXT NOT NULL DEFAULT 'GLOBAL',
    "score" DOUBLE PRECISION NOT NULL,
    "rank" INTEGER NOT NULL,
    "source" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyTrending_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyMix" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "algorithmVersion" TEXT,

    CONSTRAINT "DailyMix_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyMixTrack" (
    "id" TEXT NOT NULL,
    "dailyMixId" TEXT NOT NULL,
    "trackId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "score" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyMixTrack_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminAuditLog" (
    "id" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "metadata" JSONB,
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UserPreference_userId_key" ON "UserPreference"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "UserSession_refreshTokenHash_key" ON "UserSession"("refreshTokenHash");

-- CreateIndex
CREATE INDEX "UserSession_userId_expiresAt_idx" ON "UserSession"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "UserSession_expiresAt_idx" ON "UserSession"("expiresAt");

-- CreateIndex
CREATE INDEX "AlbumArtist_artistId_idx" ON "AlbumArtist"("artistId");

-- CreateIndex
CREATE INDEX "UserTrackInteraction_userId_type_createdAt_idx" ON "UserTrackInteraction"("userId", "type", "createdAt");

-- CreateIndex
CREATE INDEX "UserTrackInteraction_trackId_type_createdAt_idx" ON "UserTrackInteraction"("trackId", "type", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "UserTasteProfile_userId_key" ON "UserTasteProfile"("userId");

-- CreateIndex
CREATE INDEX "Recommendation_userId_type_generatedAt_idx" ON "Recommendation"("userId", "type", "generatedAt");

-- CreateIndex
CREATE INDEX "Recommendation_type_generatedAt_idx" ON "Recommendation"("type", "generatedAt");

-- CreateIndex
CREATE INDEX "Recommendation_expiresAt_idx" ON "Recommendation"("expiresAt");

-- CreateIndex
CREATE INDEX "RecommendationItem_recommendationId_score_idx" ON "RecommendationItem"("recommendationId", "score");

-- CreateIndex
CREATE INDEX "RecommendationItem_trackId_idx" ON "RecommendationItem"("trackId");

-- CreateIndex
CREATE INDEX "RecommendationItem_artistId_idx" ON "RecommendationItem"("artistId");

-- CreateIndex
CREATE INDEX "RecommendationItem_albumId_idx" ON "RecommendationItem"("albumId");

-- CreateIndex
CREATE UNIQUE INDEX "RecommendationItem_recommendationId_position_key" ON "RecommendationItem"("recommendationId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "TrackAudioFeature_trackId_key" ON "TrackAudioFeature"("trackId");

-- CreateIndex
CREATE INDEX "TrackFingerprint_algorithm_fingerprintHash_idx" ON "TrackFingerprint"("algorithm", "fingerprintHash");

-- CreateIndex
CREATE UNIQUE INDEX "TrackFingerprint_trackId_algorithm_key" ON "TrackFingerprint"("trackId", "algorithm");

-- CreateIndex
CREATE INDEX "TrackSimilarity_trackId_similarityScore_idx" ON "TrackSimilarity"("trackId", "similarityScore");

-- CreateIndex
CREATE INDEX "TrackSimilarity_similarTrackId_idx" ON "TrackSimilarity"("similarTrackId");

-- CreateIndex
CREATE UNIQUE INDEX "TrackSimilarity_trackId_similarTrackId_key" ON "TrackSimilarity"("trackId", "similarTrackId");

-- CreateIndex
CREATE INDEX "DailyTrending_date_region_rank_idx" ON "DailyTrending"("date", "region", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "DailyTrending_trackId_date_region_key" ON "DailyTrending"("trackId", "date", "region");

-- CreateIndex
CREATE INDEX "DailyMix_userId_generatedAt_idx" ON "DailyMix"("userId", "generatedAt");

-- CreateIndex
CREATE INDEX "DailyMix_expiresAt_idx" ON "DailyMix"("expiresAt");

-- CreateIndex
CREATE INDEX "DailyMixTrack_trackId_idx" ON "DailyMixTrack"("trackId");

-- CreateIndex
CREATE UNIQUE INDEX "DailyMixTrack_dailyMixId_position_key" ON "DailyMixTrack"("dailyMixId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "DailyMixTrack_dailyMixId_trackId_key" ON "DailyMixTrack"("dailyMixId", "trackId");

-- CreateIndex
CREATE INDEX "AdminAuditLog_adminId_createdAt_idx" ON "AdminAuditLog"("adminId", "createdAt");

-- CreateIndex
CREATE INDEX "AdminAuditLog_entityType_entityId_idx" ON "AdminAuditLog"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "AdminAuditLog_createdAt_idx" ON "AdminAuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "Favorite_userId_createdAt_idx" ON "Favorite"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "MusicFile_megaNodeId_idx" ON "MusicFile"("megaNodeId");

-- CreateIndex
CREATE UNIQUE INDEX "PlaybackEvent_eventId_key" ON "PlaybackEvent"("eventId");

-- CreateIndex
CREATE INDEX "PlaybackEvent_userId_sessionId_createdAt_idx" ON "PlaybackEvent"("userId", "sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "PlaybackHistory_userId_lastPlayedAt_idx" ON "PlaybackHistory"("userId", "lastPlayedAt");

-- CreateIndex
CREATE INDEX "PlaybackHistory_trackId_lastPlayedAt_idx" ON "PlaybackHistory"("trackId", "lastPlayedAt");

-- CreateIndex
CREATE INDEX "Playlist_userId_updatedAt_idx" ON "Playlist"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "Playlist_isPublic_createdAt_idx" ON "Playlist"("isPublic", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PlaylistTrack_playlistId_trackId_key" ON "PlaylistTrack"("playlistId", "trackId");

-- CreateIndex
CREATE INDEX "Track_normalizedTitle_normalizedArtist_idx" ON "Track"("normalizedTitle", "normalizedArtist");

-- CreateIndex
CREATE INDEX "Track_status_createdAt_idx" ON "Track"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Track_popularityScore_idx" ON "Track"("popularityScore");

-- CreateIndex
CREATE INDEX "UploadOperation_status_createdAt_idx" ON "UploadOperation"("status", "createdAt");

-- CreateIndex
CREATE INDEX "User_role_status_idx" ON "User"("role", "status");

-- CreateIndex
CREATE INDEX "User_createdAt_idx" ON "User"("createdAt");

-- AddForeignKey
ALTER TABLE "UserPreference" ADD CONSTRAINT "UserPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserSession" ADD CONSTRAINT "UserSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlbumArtist" ADD CONSTRAINT "AlbumArtist_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlbumArtist" ADD CONSTRAINT "AlbumArtist_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "Artist"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserTrackInteraction" ADD CONSTRAINT "UserTrackInteraction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserTrackInteraction" ADD CONSTRAINT "UserTrackInteraction_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserTasteProfile" ADD CONSTRAINT "UserTasteProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recommendation" ADD CONSTRAINT "Recommendation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecommendationItem" ADD CONSTRAINT "RecommendationItem_recommendationId_fkey" FOREIGN KEY ("recommendationId") REFERENCES "Recommendation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecommendationItem" ADD CONSTRAINT "RecommendationItem_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecommendationItem" ADD CONSTRAINT "RecommendationItem_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "Artist"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecommendationItem" ADD CONSTRAINT "RecommendationItem_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrackAudioFeature" ADD CONSTRAINT "TrackAudioFeature_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrackFingerprint" ADD CONSTRAINT "TrackFingerprint_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrackSimilarity" ADD CONSTRAINT "TrackSimilarity_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrackSimilarity" ADD CONSTRAINT "TrackSimilarity_similarTrackId_fkey" FOREIGN KEY ("similarTrackId") REFERENCES "Track"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyTrending" ADD CONSTRAINT "DailyTrending_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyMix" ADD CONSTRAINT "DailyMix_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyMixTrack" ADD CONSTRAINT "DailyMixTrack_dailyMixId_fkey" FOREIGN KEY ("dailyMixId") REFERENCES "DailyMix"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyMixTrack" ADD CONSTRAINT "DailyMixTrack_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
-- Repair historical UploadOperation references to deleted tracks.
-- Preserve operation records and all their other historical information.
UPDATE "UploadOperation" AS operation
SET "trackId" = NULL
WHERE operation."trackId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM "Track" AS track
    WHERE track."id" = operation."trackId"
  );

ALTER TABLE "UploadOperation" ADD CONSTRAINT "UploadOperation_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminAuditLog" ADD CONSTRAINT "AdminAuditLog_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

