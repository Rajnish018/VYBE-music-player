-- Commit these enum values before migration 21 uses PROCESS_RENDITION in an
-- index predicate. IF NOT EXISTS also permits upgrading databases on which
-- these values were introduced previously.
ALTER TYPE "UploadOperationType" ADD VALUE IF NOT EXISTS 'PROCESS_RENDITION';
ALTER TYPE "UploadStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';
ALTER TYPE "AudioRenditionStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';
