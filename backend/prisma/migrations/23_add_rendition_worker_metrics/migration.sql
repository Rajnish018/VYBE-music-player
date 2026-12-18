CREATE TYPE "RenditionWorkerOutcome" AS ENUM ('SUCCEEDED', 'FAILED');

CREATE TABLE "RenditionWorkerMetric" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "profile" "AudioRenditionProfile" NOT NULL,
    "outcome" "RenditionWorkerOutcome" NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RenditionWorkerMetric_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RenditionWorkerMetric_eventId_key"
ON "RenditionWorkerMetric"("eventId");

CREATE INDEX "RenditionWorkerMetric_createdAt_idx"
ON "RenditionWorkerMetric"("createdAt");

CREATE INDEX "RenditionWorkerMetric_profile_outcome_createdAt_idx"
ON "RenditionWorkerMetric"("profile", "outcome", "createdAt");
