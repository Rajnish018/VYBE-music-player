-- Existing listeners receive followed-artist updates by default.
ALTER TABLE "UserPreference"
ADD COLUMN "followedArtistUpdates" BOOLEAN NOT NULL DEFAULT true;
