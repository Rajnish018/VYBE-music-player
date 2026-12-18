import {
  AudioRenditionProfile,
  AudioRenditionStatus,
  UploadOperationType,
  UploadStatus,
  Prisma,
} from '@prisma/client';

const profiles = Object.values(AudioRenditionProfile);

export async function enqueueTrackRenditions(
  tx: Prisma.TransactionClient,
  trackId: string,
  sourceHash: string,
): Promise<void> {
  if (!/^[a-f0-9]{64}$/.test(sourceHash)) {
    throw new Error('A valid SHA-256 source checksum is required.');
  }

  const existingSource = await tx.audioRendition.findFirst({
    where: { trackId, sourceHash },
    select: { version: true },
  });
  const latestVersion = existingSource
    ? null
    : await tx.audioRendition.aggregate({
      where: { trackId },
      _max: { version: true },
    });
  const version = existingSource?.version ??
    (latestVersion?._max.version ?? 0) + 1;

  for (const profile of profiles) {
    const rendition = await tx.audioRendition.upsert({
      where: {
        trackId_profile_sourceHash: {
          trackId,
          profile,
          sourceHash,
        },
      },
      create: {
        trackId,
        profile,
        sourceHash,
        version,
        status: AudioRenditionStatus.PENDING,
      },
      update: {},
    });

    const existingJob = await tx.uploadOperation.findUnique({
      where: { renditionId: rendition.id },
      select: { id: true },
    });

    if (!existingJob) {
      await tx.uploadOperation.create({
        data: {
          type: UploadOperationType.PROCESS_RENDITION,
          status: UploadStatus.PENDING,
          trackId,
          renditionId: rendition.id,
        },
      });
    }
  }
}
