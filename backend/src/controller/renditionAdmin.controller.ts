import { Request, Response } from 'express';
import {
  AudioRenditionStatus,
  UploadOperationType,
  UploadStatus,
} from '@prisma/client';

import { prisma } from '../config/db';

export async function cancelTrackRendition(
  req: Request,
  res: Response,
): Promise<Response> {
  const { id: trackId, renditionId } = req.params;

  try {
    const result = await prisma.$transaction(async (tx) => {
      const rendition = await tx.audioRendition.findFirst({
        where: { id: renditionId, trackId },
        select: {
          id: true,
          status: true,
          uploadOperation: {
            select: { id: true, type: true, status: true },
          },
        },
      });

      if (!rendition) {
        return 'NOT_FOUND' as const;
      }

      if (
        rendition.status === AudioRenditionStatus.READY ||
        rendition.status === AudioRenditionStatus.FAILED ||
        rendition.status === AudioRenditionStatus.CANCELLED ||
        !rendition.uploadOperation ||
        rendition.uploadOperation.type !== UploadOperationType.PROCESS_RENDITION ||
        (
          rendition.uploadOperation.status !== UploadStatus.PENDING &&
          rendition.uploadOperation.status !== UploadStatus.UPLOADING
        )
      ) {
        return 'CONFLICT' as const;
      }

      const cancelled = await tx.uploadOperation.updateMany({
        where: {
          id: rendition.uploadOperation.id,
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
          error: 'CANCELLED_BY_ADMIN',
        },
      });

      if (cancelled.count !== 1) {
        return 'CONFLICT' as const;
      }

      await tx.audioRendition.update({
        where: { id: rendition.id },
        data: {
          status: AudioRenditionStatus.CANCELLED,
          failureCode: 'CANCELLED_BY_ADMIN',
        },
      });
      return 'CANCELLED' as const;
    });

    if (result === 'NOT_FOUND') {
      return res.status(404).json({
        error: 'Rendition not found for this track.',
        code: 'RENDITION_NOT_FOUND',
      });
    }
    if (result === 'CONFLICT') {
      return res.status(409).json({
        error: 'Rendition cannot be cancelled in its current state.',
        code: 'RENDITION_NOT_CANCELLABLE',
      });
    }

    return res.status(200).json({ status: AudioRenditionStatus.CANCELLED });
  } catch (error) {
    console.error('[RENDITION_ADMIN] Cancellation failed.', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
    return res.status(500).json({
      error: 'Unable to cancel rendition processing.',
      code: 'RENDITION_CANCEL_FAILED',
    });
  }
}

export async function retryTrackRendition(
  req: Request,
  res: Response,
): Promise<Response> {
  const { id: trackId, renditionId } = req.params;

  try {
    const result = await prisma.$transaction(async (tx) => {
      const rendition = await tx.audioRendition.findFirst({
        where: { id: renditionId, trackId },
        select: {
          id: true,
          sourceHash: true,
          status: true,
          uploadOperation: {
            select: { id: true, type: true, status: true },
          },
        },
      });

      if (!rendition) {
        return 'NOT_FOUND' as const;
      }

      if (
        rendition.status !== AudioRenditionStatus.FAILED ||
        !rendition.uploadOperation ||
        rendition.uploadOperation.type !== UploadOperationType.PROCESS_RENDITION ||
        rendition.uploadOperation.status !== UploadStatus.FAILED
      ) {
        return 'CONFLICT' as const;
      }

      const source = await tx.musicFile.findFirst({
        where: {
          trackId,
          audioHash: rendition.sourceHash,
        },
        select: { id: true },
      });
      if (!source) {
        return 'SOURCE_NOT_FOUND' as const;
      }

      const queued = await tx.uploadOperation.updateMany({
        where: {
          id: rendition.uploadOperation.id,
          type: UploadOperationType.PROCESS_RENDITION,
          status: UploadStatus.FAILED,
        },
        data: {
          status: UploadStatus.PENDING,
          attemptCount: 0,
          nextAttemptAt: null,
          workerToken: null,
          leaseExpiresAt: null,
          lastHeartbeatAt: null,
          error: null,
        },
      });
      if (queued.count !== 1) {
        return 'CONFLICT' as const;
      }

      await tx.audioRendition.update({
        where: { id: rendition.id },
        data: {
          status: AudioRenditionStatus.PENDING,
          failureCode: null,
        },
      });
      return 'QUEUED' as const;
    });

    if (result === 'NOT_FOUND') {
      return res.status(404).json({
        error: 'Rendition not found for this track.',
        code: 'RENDITION_NOT_FOUND',
      });
    }
    if (result === 'SOURCE_NOT_FOUND') {
      return res.status(409).json({
        error: 'Original source media is no longer available.',
        code: 'RENDITION_SOURCE_UNAVAILABLE',
      });
    }
    if (result === 'CONFLICT') {
      return res.status(409).json({
        error: 'Only failed renditions with an available source can be retried.',
        code: 'RENDITION_NOT_RETRYABLE',
      });
    }

    return res.status(202).json({ status: AudioRenditionStatus.PENDING });
  } catch (error) {
    console.error('[RENDITION_ADMIN] Retry request failed.', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
    return res.status(500).json({
      error: 'Unable to retry rendition processing.',
      code: 'RENDITION_RETRY_FAILED',
    });
  }
}
