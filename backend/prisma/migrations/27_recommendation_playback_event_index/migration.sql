-- Supports per-user recommendation signal queries filtered by event type and
-- ordered by recency (COMPLETE, REPLAY, SKIP, and PROGRESS).
CREATE INDEX "PlaybackEvent_userId_type_createdAt_idx"
ON "PlaybackEvent"("userId", "type", "createdAt" DESC);
