import {
  AudioRendition,
  AudioRenditionSegment,
  Prisma,
  UploadOperationType,
  UploadStatus,
} from '@prisma/client';

type RenditionCleanupReason =
  | 'SOURCE_AUDIO_DELETED'
  | 'SOURCE_AUDIO_REPLACED'
  | 'TRACK_DELETED';

function getMegaRenditionNodeIds(
  renditions: Array<
    Pick<AudioRendition, 'storageProvider' | 'storageKey'> & {
      segments: Array<Pick<AudioRenditionSegment, 'storageProvider' | 'storageKey'>>;
    }
  >,
): string[] {
  const nodeIds = new Set<string>();
  for (const rendition of renditions) {
    const objects = [
      rendition,
      ...rendition.segments,
    ];
    for (const object of objects) {
      if (!object.storageKey) {
        continue;
      }
      if (object.storageProvider !== 'MEGA') {
        throw new Error(
          'Cannot delete a rendition from an unsupported storage provider.',
        );
      }
      nodeIds.add(object.storageKey);
    }
  }
  return [...nodeIds];
}

export async function stageRenditionCleanup(
  tx: Prisma.TransactionClient,
  where: Prisma.AudioRenditionWhereInput,
  reason: RenditionCleanupReason,
): Promise<string[]> {
  const candidates = await tx.audioRendition.findMany({
    where,
    select: { id: true },
  });
  const renditionIds = candidates.map(({ id }) => id);
  if (renditionIds.length === 0) {
    return [];
  }

  await tx.uploadOperation.updateMany({
    where: {
      renditionId: { in: renditionIds },
      type: UploadOperationType.PROCESS_RENDITION,
      status: {
        in: [UploadStatus.PENDING, UploadStatus.UPLOADING],
      },
    },
    data: {
      status: UploadStatus.CANCELLED,
      workerToken: null,
      leaseExpiresAt: null,
      lastHeartbeatAt: null,
      nextAttemptAt: null,
      error: reason,
    },
  });

  const renditions = await tx.audioRendition.findMany({
    where: { id: { in: renditionIds } },
    select: {
      storageProvider: true,
      storageKey: true,
      segments: {
        select: {
          storageProvider: true,
          storageKey: true,
        },
      },
    },
  });
  const nodeIds = getMegaRenditionNodeIds(renditions);

  await tx.audioRendition.deleteMany({
    where: { id: { in: renditionIds } },
  });

  return nodeIds;
}
