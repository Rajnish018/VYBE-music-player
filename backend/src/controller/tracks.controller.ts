import { Request, Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  AudioRenditionStatus,
  Prisma,
  Role,
  UploadOperationType,
  UploadStatus,
} from '@prisma/client';

import { prisma } from '../config/db';
import { megaService } from '../services/megaService';
import {
  createUploadOperation,
  updateUploadOperation,
} from '../services/uploadOperationService';
import {
  cleanupDeletedAudioOperation,
  cleanupDeletedCoverOperation,
  cleanupDeletedTrackOperation,
  rollbackMegaResources,
  rollbackUploadOperation,
} from '../services/rollbackService';
import {
  normalizeTitle,
  normalizeArtist,
} from '../services/deduplicationService';
import { parseSingleByteRange } from '../utils/httpRange';
import { extractAudioMetadata } from '../services/audioMetadataService';
import {
  invalidateAllFavoritesCaches,
  invalidateAllRecommendationCaches,
  invalidateTrackCache,
  invalidateUserRecommendationsCache,
  redisKeys,
  redisService,
  redisTtl,
} from '../services/redisService';
import { createArtistSlug, syncTrackArtists } from '../services/artistService';
import { normalizeAlbumIdentityPart, upsertAlbumForTrack } from '../services/albumService';
import { isDatabaseUnavailable } from '../utils/prismaErrors';
import { parseAlbumLookupQuery } from '../utils/albumLookupContract';
import {
  generatePlaybackTicket,
  PLAYBACK_TICKET_EXPIRES_SECONDS,
  verifyPlaybackTicket,
} from '../utils/auth';
import {
  authorizeAndLoadPlaybackTrack,
  canUserPlayTrack,
} from '../services/playbackAuthorizationService';
import { hasAnyReadyHlsRenditions } from '../services/hlsAvailabilityCache';
import {
  getCachedFirstChunk,
  invalidateFirstChunk,
  resolveCachedPrefixRange,
  warmFirstChunk,
} from '../services/firstChunkCache';
import { playableTrackWhere } from '../services/recommendation/shared/playable-track';
import {
  getStorageAdapter,
  StorageObjectNotFoundError,
} from '../services/storage';
import { enqueueTrackRenditions } from '../services/renditionQueueService';
import { stageRenditionCleanup } from '../services/renditionCleanupService';
import {
  AudioUploadValidationError,
  validateAudioUploadFile,
} from '../services/audioUploadValidationService';
import {
  resolveYouTubeAudio,
  YoutubeAvailabilityError,
  youtubeService,
  YouTubeStreamError,
} from '../services/youtubeService';

// Shared YouTube process helper used by the user-facing import endpoint.
const execFileAsync = promisify(execFile);

function isTrackOperationInProgressError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message === 'TRACK_OPERATION_IN_PROGRESS'
  );
}

function sendTrackOperationConflict(res: Response) {
  return res.status(409).json({
    error: 'TRACK_OPERATION_IN_PROGRESS',
    message: 'Another operation is already in progress for this track.',
  });
}

/*
|--------------------------------------------------------------------------
| Filename helpers
|--------------------------------------------------------------------------
*/

function cleanFilePart(value: string) {
  return value
    .replace(/\.[^/.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanTrackTitle(value: string) {
  return value
    /*
     * Remove:
     *
     * (320 Kbps)
     * (128 Kbps)
     * (44.1 Khz)
     * (320 kb/s)
     */
    .replace(
      /\s*\([^)]*\b(?:kbps|kb\/s|kbs|khz|hz)\b[^)]*\)/gi,
      '',
    )

    /*
     * Remove trailing:
     *
     * - 26224
     * - 12345
     */
    .replace(/\s*[-–—]\s*\d+\s*$/g, '')

    /*
     * Remove trailing number if still present.
     */
    .replace(/\s+\d+\s*$/g, '')

    .replace(/\s+/g, ' ')
    .trim();
}

function titleCase(value: string) {
  return value
    .split(' ')
    .filter(Boolean)
    .map(
      (part) =>
        part.charAt(0).toUpperCase() +
        part.slice(1),
    )
    .join(' ');
}

function inferTrackMetadata(fileName: string) {
  const baseName =
    cleanFilePart(fileName);

  const [
    artistPart,
    ...titleParts
  ] =
    baseName.split(
      /\s+-\s+|\s+--\s+/,
    );

  const hasArtistTitle =
    Boolean(
      artistPart &&
      titleParts.length > 0,
    );

  const title =
    cleanTrackTitle(
      hasArtistTitle
        ? titleParts.join(' - ')
        : baseName,
    );

  const artist =
    hasArtistTitle
      ? artistPart
      : 'Unknown Artist';

  return {
    title:
      titleCase(
        title ||
        'Untitled Track',
      ),

    artist:
      titleCase(
        artist ||
        'Unknown Artist',
      ),

    album:
      'Single',
  };
}

function normalizedAudioFileName(originalFileName: string) {
  const extension =
    path.extname(originalFileName).toLowerCase() ||
    '.mp3';

  return `audio${extension}`;
}

function isCoverFile(child: any) {
  if (child.directory) {
    return false;
  }

  const name =
    String(child.name || '').toLowerCase();

  return (
    name === 'cover.jpg' ||
    name === 'cover.jpeg' ||
    name === 'cover.png' ||
    name === 'cover.webp' ||
    name === 'cover.gif'
  );
}

function computeFileHash(filePath: string) {
  return new Promise<string>((resolve, reject) => {
    const hash =
      crypto.createHash('sha256');

    const stream =
      fs.createReadStream(filePath);

    stream.on('error', reject);

    stream.on('data', (chunk) => {
      hash.update(chunk);
    });

    stream.on('end', () => {
      resolve(hash.digest('hex'));
    });
  });
}

function optionalString(value: unknown) {
  const stringValue =
    String(value || '').trim();

  return stringValue || null;
}

function optionalNumber(value: unknown) {
  const numericValue =
    Number(value);

  return Number.isFinite(numericValue) && numericValue > 0
    ? Math.round(numericValue)
    : null;
}

function optionalBoolean(value: unknown) {
  if (typeof value === 'boolean') {
    return value;
  }

  const stringValue =
    String(value || '').trim().toLowerCase();

  return (
    stringValue === 'true' ||
    stringValue === '1' ||
    stringValue === 'yes' ||
    stringValue === 'explicit'
  );
}

function parseDate(value: unknown) {
  const stringValue =
    optionalString(value);

  if (!stringValue) {
    return null;
  }

  const parsedDate =
    new Date(stringValue);

  return Number.isNaN(parsedDate.getTime())
    ? null
    : parsedDate;
}

function parseList(value: unknown, lowercase = false) {
  const rawValues =
    Array.isArray(value)
      ? value
      : String(value || '').split(/[;,]/);

  const seen =
    new Set<string>();

  const result: string[] =
    [];

  rawValues.forEach((item) => {
    const cleanValue =
      String(item || '').trim();

    if (!cleanValue) {
      return;
    }

    const displayValue =
      lowercase
        ? cleanValue.toLowerCase()
        : titleCase(cleanValue);

    const key =
      displayValue.toLowerCase();

    if (seen.has(key)) {
      return;
    }

    seen.add(key);
    result.push(displayValue);
  });

  return result;
}

/** Safely read optional metadata from the audio metadata service. */
function getMetadataValue(metadata: any, ...keys: string[]) {
  for (const key of keys) {
    const value = metadata?.[key];
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      return value;
    }
  }
  return null;
}

function getMetadataList(metadata: any, ...keys: string[]): string[] {
  for (const key of keys) {
    if (metadata?.[key] !== undefined && metadata?.[key] !== null) {
      return parseList(metadata[key]);
    }
  }
  return [];
}

function getMetadataNumber(metadata: any, ...keys: string[]) {
  return optionalNumber(getMetadataValue(metadata, ...keys));
}

function getMetadataBoolean(metadata: any, ...keys: string[]) {
  return optionalBoolean(getMetadataValue(metadata, ...keys));
}

function getDuplicateResponse(track: any) {
  return {
    error: 'DUPLICATE_TRACK',
    message:
      'This song is already in your library.',
    track: {
      id: track.id,
      title: track.title,
      artist: track.artist,
      album: track.album,
      thumbnailUrl:
        track.thumbnailUrl,
    },
  };
}

async function findDuplicateTrack(
  normalizedTitle: string,
  normalizedArtist: string,
  audioHash: string,
) {
  return prisma.track.findFirst({
    where: {
      OR: [
        {
          normalizedTitle,
          normalizedArtist,
          musicFiles: {
            some: {},
          },
        },
        {
          musicFiles: {
            some: {
              audioHash,
            },
          },
        },
      ],
    },
    select: {
      id: true,
      title: true,
      artist: true,
      album: true,
      thumbnailUrl: true,
    },
  });
}

async function syncTrackTaxonomy(
  db: Prisma.TransactionClient | typeof prisma,
  trackId: string,
  genres: unknown,
  tags: unknown,
) {
  const cleanGenres = parseList(genres);
  const cleanTags = parseList(tags, true);

  await db.trackGenre.deleteMany({
    where: {
      trackId,
    },
  });

  await db.trackTag.deleteMany({
    where: {
      trackId,
    },
  });

  for (const genreName of cleanGenres) {
    const normalizedName = normalizeTitle(
      genreName,
    );

    if (!normalizedName) continue;

    const genre = await db.genre.upsert({
      where: {
        normalizedName,
      },
      update: {
        name: genreName,
      },
      create: {
        name: genreName,
        normalizedName,
      },
    });

    await db.trackGenre.create({
      data: {
        trackId,
        genreId: genre.id,
      },
    });
  }

  for (const tagName of cleanTags) {
    const normalizedName =
      tagName.toLowerCase().trim();

    if (!normalizedName) continue;

    const tag = await db.tag.upsert({
      where: {
        normalizedName,
      },
      update: {
        name: tagName,
      },
      create: {
        name: tagName,
        normalizedName,
      },
    });

    await db.trackTag.create({
      data: {
        trackId,
        tagId: tag.id,
      },
    });
  }
}

async function getMegaTrackFolder(trackId: string) {
  const musicFolder =
    await megaService.getOrCreateFolder(
      'Music',
    );

  return megaService.getOrCreateFolder(
    `track_${trackId}`,
    musicFolder,
  );
}

async function findMegaTrackFolder(trackId: string) {
  const musicFolder =
    await megaService.getFolder(
      'Music',
    );

  if (!musicFolder) {
    return null;
  }

  return megaService.getFolder(
    `track_${trackId}`,
    musicFolder,
  );
}

async function deleteMegaCoverFiles(
  trackFolder: any,
  keepNodeId?: string,
) {
  const coverFiles = (trackFolder.children || []).filter(isCoverFile);
  for (const coverFile of coverFiles) {
    const nodeId = megaService.getNodeId(coverFile);
    if (keepNodeId && nodeId === keepNodeId) continue;
    try {
      await coverFile.delete(true);
      console.log(`[ARTWORK] Deleted existing cover '${coverFile.name}'.`);
    } catch (error) {
      console.warn('[ARTWORK] Could not delete old cover:', error);
    }
  }
}

async function uploadAudioToMega(
  localPath: string,
  fileName: string,
  trackId: string,
) {
  await megaService.connect();

  const trackFolder =
    await getMegaTrackFolder(trackId);

  const storedFileName =
    normalizedAudioFileName(fileName);

  /*
   * Upload audio to MEGA only.
   *
   * IMPORTANT:
   * This function does NOT create a MusicFile database record.
   * Database work will happen later inside a Prisma transaction.
   */
  const uploadedNode =
    await megaService.uploadFile(
      localPath,
      megaService.getNodeId(trackFolder),
      storedFileName,
    );

  return {
    trackFolder,
    trackFolderId:
      megaService.getNodeId(trackFolder),
    uploadedNode,
    megaNodeId:
      megaService.getNodeId(uploadedNode),
    storedFileName,
  };
}


/**
 * Legacy helper kept temporarily for the replacement-audio route.
 *
 * Phase 4.1 changes only the new-track creation flow. The replacement
 * route still uses this helper until its staging/versioning phase is
 * implemented. Do not use this helper for new-track creation.
 */
async function uploadToMegaAndSave(
  localPath: string,
  fileName: string,
  fileSize: number,
  mimeType: string,
  trackId: string,
  audioHash: string,
) {
  const megaAudio = await uploadAudioToMega(
    localPath,
    fileName,
    trackId,

  );

  try {
    return await prisma.musicFile.create({
      data: {
        trackId,
        megaNodeId: megaAudio.megaNodeId,
        fileName: megaAudio.storedFileName,
        mimeType,
        fileSize,
        audioHash,
      },
    });
  } catch (error) {
    try {
      await megaService.deleteFile(megaAudio.megaNodeId);
    } catch (deleteError) {
      console.warn(
        'Uploaded file could not be removed after database failure:',
        deleteError,
      );
    }

    throw error;
  }
}

/*
|--------------------------------------------------------------------------
| GET /api/admin/storage/mega
|--------------------------------------------------------------------------
*/


/** Handles GET /storage/mega. */
export async function getMegaStorage(req: Request, res: Response) {
  if (
    !megaService.isConfigured()
  ) {
    return res
      .status(200)
      .json({
        provider: 'mega',

        configured: false,

        connected: false,

        message:
          'MEGA_EMAIL and MEGA_PASSWORD environment variables are required.',
      });
  }

  try {
    await megaService.connect();

    const musicFolder =
      await megaService.getOrCreateFolder(
        'Music',
      );

    return res
      .status(200)
      .json({
        provider: 'mega',

        configured: true,

        connected:
          megaService.isConnected(),

        musicFolder: {
          name:
            musicFolder.name,

          nodeId:
            megaService.getNodeId(
              musicFolder,
            ),
        },
      });
  } catch (
  error: any
  ) {
    return res
      .status(503)
      .json({
        provider: 'mega',

        configured: true,

        connected: false,

        error:
          error?.message ||
          'MEGA connection failed',
      });
  }
}


/** Handles POST /tracks. */
export async function createTrack(req: Request, res: Response) {
  let tempFilePath: string | null = null;
  let createdTrackId: string | null = null;
  let uploadedAudioNodeId: string | null = null;
  let uploadedCoverNodeId: string | null = null;
  let customCover: Express.Multer.File | undefined;
  let operationId: string | null = null;
  let transactionCommitted = false;
  let normalizedTitleForError: string | null = null;
  let normalizedArtistForError: string | null = null;

  try {
    const uploadedFiles = req.files as {
      audio?: Express.Multer.File[];
      cover?: Express.Multer.File[];
    };

    const file = uploadedFiles?.audio?.[0];
    customCover = uploadedFiles?.cover?.[0];

    if (!file) {
      return res.status(400).json({
        error: 'AUDIO_REQUIRED',
        message: 'Audio file is required.',
      });
    }

    tempFilePath = file.path;
    await validateAudioUploadFile(
      file.path,
      file.originalname,
      file.mimetype,
      file.size,
    );

    // 1. Extract metadata before any MEGA operation.
    const metadata = await extractAudioMetadata(
      file.path,
      file.originalname,
    );

    // Keep this compatible with older/newer metadata-service return shapes.
    const richMetadata: any = metadata as any;

    console.log('[AUDIO METADATA]', {
      title: metadata.title,
      artist: metadata.artist,
      album: metadata.album,
      duration: metadata.duration,
      hasCover: Boolean(metadata.coverBuffer),
      coverSize: metadata.coverBuffer?.length || 0,
      coverMimeType: metadata.coverMimeType,
      coverExtension: metadata.coverExtension,
      pictureCount: metadata.pictureCount,
      selectedPictureType: metadata.selectedPictureType,
    });

    // 2. Admin metadata has priority; filename is the fallback.
    const bodyTitle = String(req.body.title || '').trim();
    const bodyArtist = String(req.body.artist || '').trim();
    const bodyAlbum = String(req.body.album || '').trim();

    const fallback = inferTrackMetadata(
      file.originalname,
    );

    const finalTitle =
      bodyTitle ||
      metadata.title ||
      fallback.title;

    const finalArtist =
      bodyArtist ||
      metadata.artist ||
      fallback.artist;

    const finalAlbum =
      bodyAlbum ||
      metadata.album ||
      fallback.album;

    const finalDuration =
      metadata.duration ||
      Number(req.body.duration);

    // Metadata fields are intentionally split between Track (descriptive)
    // and MusicFile (file/codec-specific). Admin form values override tags.
    const albumArtist =
      optionalString(req.body.albumArtist) ||
      optionalString(getMetadataValue(richMetadata, 'albumArtist', 'album_artist'));

    const movie =
      optionalString(req.body.movie) ||
      optionalString(getMetadataValue(richMetadata, 'movie', 'film', 'show'));

    const releaseYear =
      optionalNumber(req.body.releaseYear) ??
      getMetadataNumber(richMetadata, 'releaseYear', 'year');

    const releaseDate =
      parseDate(req.body.releaseDate) ||
      parseDate(getMetadataValue(richMetadata, 'releaseDate', 'date'));

    const language =
      optionalString(req.body.language) ||
      optionalString(getMetadataValue(richMetadata, 'language', 'lang'));

    const explicit =
      req.body.explicit !== undefined
        ? optionalBoolean(req.body.explicit)
        : getMetadataBoolean(richMetadata, 'explicit', 'ratingExplicit', 'contentRating');

    const composer =
      optionalString(req.body.composer) ||
      optionalString(getMetadataValue(richMetadata, 'composer'));

    const copyright =
      optionalString(req.body.copyright) ||
      optionalString(getMetadataValue(richMetadata, 'copyright'));

    const publisher =
      optionalString(req.body.publisher) ||
      optionalString(getMetadataValue(richMetadata, 'publisher', 'label'));

    const description =
      optionalString(req.body.description) ||
      optionalString(getMetadataValue(richMetadata, 'description', 'comment'));

    const trackNumber =
      optionalNumber(req.body.trackNumber) ??
      getMetadataNumber(richMetadata, 'trackNumber', 'track');

    const discNumber =
      optionalNumber(req.body.discNumber) ??
      getMetadataNumber(richMetadata, 'discNumber', 'disc');

    const genres = parseList(
      req.body.genres ?? req.body.genre ?? getMetadataValue(richMetadata, 'genres', 'genre'),
    );

    const tags = parseList(
      req.body.tags ?? req.body.tag ?? getMetadataValue(richMetadata, 'tags', 'tag'),
    );

    if (
      !finalTitle ||
      !String(finalTitle).trim()
    ) {
      if (tempFilePath && fs.existsSync(tempFilePath)) {
        fs.unlinkSync(tempFilePath);
        tempFilePath = null;
      }

      return res.status(400).json({
        error: 'INVALID_TITLE',
        message: 'Could not determine the track title.',
      });
    }

    if (
      !finalArtist ||
      !String(finalArtist).trim()
    ) {
      if (tempFilePath && fs.existsSync(tempFilePath)) {
        fs.unlinkSync(tempFilePath);
        tempFilePath = null;
      }

      return res.status(400).json({
        error: 'INVALID_ARTIST',
        message: 'Could not determine the track artist.',
      });
    }

    if (
      !finalDuration ||
      !Number.isFinite(Number(finalDuration)) ||
      Number(finalDuration) <= 0
    ) {
      if (tempFilePath && fs.existsSync(tempFilePath)) {
        fs.unlinkSync(tempFilePath);
        tempFilePath = null;
      }

      return res.status(400).json({
        error: 'INVALID_DURATION',
        message: 'Could not determine audio duration.',
      });
    }


    // 3. Normalize using the existing deduplication functions.
    const normTitle = normalizeTitle(
      String(finalTitle),
    );

    const normArtist = normalizeArtist(
      String(finalArtist),
    );

    normalizedTitleForError = normTitle;
    normalizedArtistForError = normArtist;

    if (!normTitle || !normArtist) {
      if (tempFilePath && fs.existsSync(tempFilePath)) {
        fs.unlinkSync(tempFilePath);
        tempFilePath = null;
      }

      return res.status(400).json({
        error: 'INVALID_METADATA',
        message: 'Valid track title and artist are required.',
      });
    }

    // 4. Calculate SHA-256 before touching MEGA.
    const audioHash = await computeFileHash(
      tempFilePath,
    );

    // 5. Application-level duplicate check.
    const duplicateTrack =
      await findDuplicateTrack(
        normTitle,
        normArtist,
        audioHash,
      );

    if (duplicateTrack) {
      if (
        tempFilePath &&
        fs.existsSync(tempFilePath)
      ) {
        fs.unlinkSync(tempFilePath);
        tempFilePath = null;
      }

      return res
        .status(409)
        .json(
          getDuplicateResponse(
            duplicateTrack,
          ),
        );
    }

    // Create an operation record only after duplicate protection passes.
    const uploadOperation = await createUploadOperation();
    operationId = uploadOperation.id;

    await updateUploadOperation(operationId, {
      status: 'UPLOADING',
    });

    /*
     * 6. Stage all external MEGA resources before touching PostgreSQL.
     *
     * PostgreSQL cannot participate in a MEGA transaction. Therefore:
     *
     *   validate → dedupe → stage MEGA → short Prisma transaction
     *
     * If the Prisma transaction fails, the outer catch compensates by
     * deleting the newly uploaded MEGA nodes.
     */
    const stagedTrackId = crypto.randomUUID();

    /*
     * Create the MEGA track folder and upload audio using the final
     * Track UUID that will be persisted by Prisma.
     */
    const megaAudio =
      await uploadAudioToMega(
        tempFilePath,
        file.originalname,
        stagedTrackId,
      );

    uploadedAudioNodeId =
      megaAudio.megaNodeId;

    /*
     * Save the staged MEGA identifiers on the operation as soon as the
     * external upload succeeds. These values are useful for recovery if
     * the process crashes before the DB transaction starts.
     */
    await updateUploadOperation(operationId, {
      megaFolder: megaAudio.trackFolderId,
      megaAudioNodeId: uploadedAudioNodeId,
    });

    /*
     * Find the MEGA track folder and stage artwork before the DB
     * transaction. Old resources cannot be affected because this is a
     * brand-new track folder.
     */
    const trackFolder =
      megaAudio.trackFolder;

    const trackFolderId =
      megaAudio.trackFolderId;

    /*
     * 7. Stage artwork.
     *
     * Priority:
     *   manually selected cover > embedded cover
     */
    let thumbnailUrl: string | null = null;

    const coverBuffer = customCover
      ? fs.readFileSync(customCover.path)
      : metadata.coverBuffer;

    const coverMimeType = customCover
      ? customCover.mimetype
      : metadata.coverMimeType;

    const coverExtension = customCover
      ? path.extname(customCover.originalname).toLowerCase()
      : metadata.coverExtension;

    console.log('[ARTWORK] Checking artwork...', {
      source: customCover ? 'custom' : 'embedded',
      hasCover: Boolean(coverBuffer),
      size: coverBuffer?.length || 0,
      mimeType: coverMimeType,
      extension: coverExtension,
      picturesDetected: metadata.pictureCount,
      selectedPictureType: metadata.selectedPictureType,
    });

    if (
      coverBuffer &&
      coverMimeType &&
      coverExtension
    ) {
      const coverFileName =
        `cover${coverExtension}`;

      console.log(
        `[ARTWORK] Uploading ${coverFileName}...`,
      );

      const uploadedCover =
        await megaService.uploadCoverFile(
          coverBuffer,
          coverFileName,
          coverMimeType,
          trackFolderId,
        );

      uploadedCoverNodeId =
        megaService.getNodeId(
          uploadedCover,
        );

      await updateUploadOperation(
        operationId,
        {
          megaCoverNodeId:
            uploadedCoverNodeId,
        },
      );

      console.log(
        `[ARTWORK] Cover uploaded successfully: ${uploadedCoverNodeId}`,
      );

      thumbnailUrl =
        `/api/tracks/${stagedTrackId}/cover`;
    } else {
      console.log(
        '[ARTWORK] No artwork found.',
      );
    }


    /*
     * 8. Move the operation into DB_COMMITTING before entering the
     * short ACID transaction. This state is persisted outside the
     * transaction because the UploadOperation row itself must survive
     * a failed transaction for rollback/recovery.
     */
    await updateUploadOperation(operationId, {
      status: 'DB_COMMITTING',
    });

    /*
     * Short ACID database transaction.
     *
     * No MEGA network calls happen inside this transaction.
     * If any DB operation fails, every DB change below is rolled back.
     */
    const transactionResult =
      await prisma.$transaction(
        async (tx) => {
          let transactionTrack;

          try {
            const albumId = await upsertAlbumForTrack(tx, {
              name: finalAlbum,
              albumArtist,
              trackArtist: String(finalArtist).trim(),
              releaseYear,
              releaseDate,
              movie,
              language,
              explicit,
              copyright,
              publisher,
              description,
              thumbnailUrl,
              coverMimeType,
              coverWidth: getMetadataNumber(richMetadata, 'coverWidth', 'width'),
              coverHeight: getMetadataNumber(richMetadata, 'coverHeight', 'height'),
            });

            transactionTrack =
              await tx.track.create({
                data: {
                  id: stagedTrackId,
                  ownerId: req.user!.id,

                  title:
                    String(finalTitle).trim(),

                  normalizedTitle:
                    normTitle,

                  artist:
                    String(finalArtist).trim(),

                  normalizedArtist:
                    normArtist,

                  album:
                    String(
                      finalAlbum || '',
                    ).trim() || null,

                  albumArtist,

                  albumId,

                  movie,

                  releaseYear,

                  releaseDate,

                  language,

                  explicit,

                  composer,

                  copyright,

                  publisher,

                  description,

                  trackNumber,

                  discNumber,

                  duration:
                    Math.round(
                      Number(
                        finalDuration,
                      ),
                    ),

                  thumbnailUrl,

                  coverMimeType:
                    coverMimeType || null,

                  coverWidth:
                    getMetadataNumber(
                      richMetadata,
                      'coverWidth',
                      'width',
                    ),

                  coverHeight:
                    getMetadataNumber(
                      richMetadata,
                      'coverHeight',
                      'height',
                    ),
                },
              });
          } catch (error: any) {
            if (
              error instanceof
              Prisma.PrismaClientKnownRequestError &&
              error.code === 'P2002'
            ) {
              /*
               * Re-throw. The outer catch handles the duplicate response
               * and compensating MEGA cleanup.
               */
              throw error;
            }

            throw error;
          }

          createdTrackId =
            transactionTrack.id;

          await syncTrackArtists(
            tx,
            transactionTrack.id,
            String(finalArtist).trim(),
            {
              replaceExisting: false,
            },
          );

          const technicalMetadata = {
            codec:
              optionalString(
                getMetadataValue(
                  richMetadata,
                  'codec',
                  'codecName',
                  'format',
                ),
              ),

            bitrate:
              getMetadataNumber(
                richMetadata,
                'bitrate',
                'bitRate',
              ),

            sampleRate:
              getMetadataNumber(
                richMetadata,
                'sampleRate',
                'sample_rate',
              ),

            bitsPerSample:
              getMetadataNumber(
                richMetadata,
                'bitsPerSample',
                'bitDepth',
                'bitsPerSample',
              ),

            channels:
              getMetadataNumber(
                richMetadata,
                'channels',
                'channelCount',
              ),
          };

          const transactionMusicFile =
            await tx.musicFile.create({
              data: {
                trackId:
                  transactionTrack.id,

                megaNodeId:
                  megaAudio.megaNodeId,

                fileName:
                  megaAudio.storedFileName,

                mimeType:
                  file.mimetype,

                fileSize:
                  file.size,

                audioHash,

                ...technicalMetadata,
              },
            });

          await enqueueTrackRenditions(
            tx,
            transactionTrack.id,
            audioHash,
          );

          await syncTrackTaxonomy(
            tx,
            transactionTrack.id,
            genres,
            tags,
          );

          /*
           * The operation is completed in the SAME transaction as the
           * Track/MusicFile/taxonomy records. Therefore COMPLETED can
           * never be committed if the DB transaction itself fails.
           */
          if (!operationId) {
            throw new Error(
              'Upload operation ID is missing before DB commit.',
            );
          }

          await tx.uploadOperation.update({
            where: {
              id: operationId,
            },

            data: {
              status: 'COMPLETED',

              megaFolder:
                megaAudio.trackFolderId,

              megaAudioNodeId:
                uploadedAudioNodeId,

              megaCoverNodeId:
                uploadedCoverNodeId,

              trackId:
                transactionTrack.id,

              leaseExpiresAt:
                null,

              lastHeartbeatAt:
                null,
            },
          });

          return {
            track:
              transactionTrack,

            musicFile:
              transactionMusicFile,
          };
        },
        {
          maxWait: 10000,
          timeout: 60000
        }
      );

    transactionCommitted = true;

    const track =
      transactionResult.track;

    const musicFile =
      transactionResult.musicFile;

    /*
     * At this point the DB transaction has committed successfully.
     * Keep the response object in sync with the committed row.
     */
    createdTrackId =
      track.id;

    /*
     * Delete temporary custom cover upload.
     */
    if (
      customCover?.path &&
      fs.existsSync(
        customCover.path,
      )
    ) {
      try {
        fs.unlinkSync(
          customCover.path,
        );
      } catch { }
    }

    /*
     * Delete temporary local audio upload.
     */
    if (
      tempFilePath &&
      fs.existsSync(
        tempFilePath,
      )
    ) {
      fs.unlinkSync(
        tempFilePath,
      );

      tempFilePath =
        null;
    }

    /*
     * The transaction result is already the committed Track. Reusing it
     * avoids a second database round-trip after commit.
     */
    const finalTrack =
      track;

    try {
      await invalidateTrackCache();
    } catch (cacheError) {
      console.warn(
        '[REDIS] Cache invalidation failed after successful upload:',
        cacheError,
      );
    }

    return res
      .status(201)
      .json({
        message: thumbnailUrl
          ? 'Track, audio and cover uploaded successfully.'
          : 'Track and audio uploaded successfully. No embedded cover art was found.',

        track:
          finalTrack,

        musicFile,

        artwork: {
          uploaded:
            Boolean(
              thumbnailUrl,
            ),

          url:
            thumbnailUrl,
        },
      });
  } catch (error: any) {
    const errorMessage =
      error instanceof Error
        ? error.message
        : String(error);

    console.error(
      'Track creation/upload error:',
      error,
    );

    /*
     * IMPORTANT:
     *
     * A committed transaction must never trigger MEGA rollback.
     * Once PostgreSQL commits, Track/MusicFile and the UploadOperation
     * are the durable state and the uploaded MEGA resources belong to
     * that committed track.
     */
    if (operationId && !transactionCommitted) {
      try {
        const rollbackResult =
          await rollbackUploadOperation(
            operationId,
            errorMessage,
            {
              megaAudioNodeId:
                uploadedAudioNodeId,
              megaCoverNodeId:
                uploadedCoverNodeId,
              trackId:
                createdTrackId,
            },
          );

        if (!rollbackResult.success) {
          console.error(
            '[ROLLBACK] Cleanup completed with errors:',
            rollbackResult.errors,
          );
        }
      } catch (rollbackError) {
        /*
         * The operation row itself may be unavailable if the failure
         * occurred while persisting its MEGA node IDs. Fall back to the
         * in-memory IDs so the external resources are still compensated.
         */
        console.error(
          '[ROLLBACK] Operation-based rollback failed. Falling back to in-memory MEGA IDs:',
          rollbackError,
        );

        const fallbackRollback =
          await rollbackMegaResources({
            operationId,
            megaFolderNodeId: null,
            megaAudioNodeId: uploadedAudioNodeId,
            megaCoverNodeId: uploadedCoverNodeId,
            trackId: createdTrackId,
          });

        if (!fallbackRollback.success) {
          console.error(
            '[ROLLBACK] Fallback cleanup also failed:',
            fallbackRollback.errors,
          );
        }

        try {
          await updateUploadOperation(
            operationId,
            {
              status: fallbackRollback.success
                ? 'ROLLED_BACK'
                : 'FAILED',
              error: [
                errorMessage,
                ...fallbackRollback.errors,
              ]
                .filter(Boolean)
                .join('\n'),
            },
          );
        } catch (operationError) {
          console.error(
            '[UPLOAD OPERATION] Could not persist fallback rollback state:',
            operationError,
          );
        }
      }
    }

    /*
     * Handle a race where the database unique constraint rejects the
     * staged Track even though the application-level duplicate check
     * already passed. The MEGA cleanup above happens BEFORE this response.
     */
    if (
      error instanceof
      Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002' &&
      normalizedTitleForError &&
      normalizedArtistForError
    ) {
      const duplicateTrack =
        await prisma.track.findFirst({
          where: {
            normalizedTitle:
              normalizedTitleForError,
            normalizedArtist:
              normalizedArtistForError,
            musicFiles: {
              some: {},
            },
          },
          select: {
            id: true,
            title: true,
            artist: true,
            album: true,
            thumbnailUrl: true,
          },
        });

      if (duplicateTrack) {
        if (
          tempFilePath &&
          fs.existsSync(tempFilePath)
        ) {
          try {
            fs.unlinkSync(tempFilePath);
          } catch { }
        }

        const duplicateResponse =
          getDuplicateResponse(
            duplicateTrack,
          );

        return res
          .status(409)
          .json(duplicateResponse);
      }
    }

    /*
     * Remove temporary custom cover upload.
     */
    const customCoverPath =
      customCover?.path ?? null;

    if (
      customCoverPath &&
      fs.existsSync(customCoverPath)
    ) {
      try {
        fs.unlinkSync(customCoverPath);
      } catch { }
    }

    /*
     * Remove temporary local audio upload.
     */
    if (
      tempFilePath &&
      fs.existsSync(tempFilePath)
    ) {
      try {
        fs.unlinkSync(tempFilePath);
      } catch { }
    }

    /*
     * If the transaction already committed, do not report a rollback.
     * This branch is defensive for future post-commit code additions.
     */
    if (transactionCommitted) {
      return res
        .status(500)
        .json({
          error: errorMessage ||
            'Track was committed, but the request could not be finalized.',
        });
    }

    return res
      .status(error instanceof AudioUploadValidationError ? 400 : 500)
      .json({
        ...(error instanceof AudioUploadValidationError
          ? { code: error.code }
          : {}),
        error:
          errorMessage ||
          'Internal server error uploading track.',
      });
  }
}


/** Handles POST /tracks/:id/audio. */
export async function replaceTrackAudio(req: Request, res: Response) {
  let tempFilePath: string | null = null;

  let operationId: string | null = null;

  let uploadedAudioNodeId: string | null = null;

  let uploadedCoverNodeId: string | null = null;

  let transactionCommitted = false;

  let audioHash: string | null = null;
  let oldRenditionNodeIds: string[] = [];
  let mediaCleanupPending = false;

  try {
    const { id } = req.params;

    const file = req.file;

    if (!file) {
      return res
        .status(400)
        .json({
          error: 'Audio file is required',
        });
    }

    tempFilePath = file.path;
    await validateAudioUploadFile(
      file.path,
      file.originalname,
      file.mimetype,
      file.size,
    );

    /*
     * ------------------------------------------------------------------
     * 1. Load existing track
     * ------------------------------------------------------------------
     */
    const track =
      await prisma.track.findUnique({
        where: {
          id,
        },
      });

    if (!track) {
      if (
        tempFilePath &&
        fs.existsSync(tempFilePath)
      ) {
        try {
          fs.unlinkSync(tempFilePath);
        } catch { }
      }

      tempFilePath = null;

      return res
        .status(404)
        .json({
          error: 'Track not found',
        });
    }

    /*
     * ------------------------------------------------------------------
     * 2. Extract metadata + artwork
     * ------------------------------------------------------------------
     */
    const metadata =
      await extractAudioMetadata(
        file.path,
        file.originalname,
      );

    const richMetadata: any =
      metadata as any;

    const albumArtist =
      optionalString(
        req.body.albumArtist,
      ) ||
      optionalString(
        getMetadataValue(
          richMetadata,
          'albumArtist',
          'album_artist',
        ),
      );

    const movie =
      optionalString(
        req.body.movie,
      ) ||
      optionalString(
        getMetadataValue(
          richMetadata,
          'movie',
          'film',
          'show',
        ),
      );

    const releaseYear =
      req.body.releaseYear !== undefined
        ? optionalNumber(
          req.body.releaseYear,
        )
        : getMetadataNumber(
          richMetadata,
          'releaseYear',
          'year',
        );

    const releaseDate =
      req.body.releaseDate !== undefined
        ? parseDate(
          req.body.releaseDate,
        )
        : parseDate(
          getMetadataValue(
            richMetadata,
            'releaseDate',
            'date',
          ),
        );

    const language =
      optionalString(
        req.body.language,
      ) ||
      optionalString(
        getMetadataValue(
          richMetadata,
          'language',
          'lang',
        ),
      );

    const explicit =
      req.body.explicit !== undefined
        ? optionalBoolean(
          req.body.explicit,
        )
        : getMetadataBoolean(
          richMetadata,
          'explicit',
          'ratingExplicit',
          'contentRating',
        );

    const composer =
      optionalString(
        req.body.composer,
      ) ||
      optionalString(
        getMetadataValue(
          richMetadata,
          'composer',
        ),
      );

    const copyright =
      optionalString(
        req.body.copyright,
      ) ||
      optionalString(
        getMetadataValue(
          richMetadata,
          'copyright',
        ),
      );

    const publisher =
      optionalString(
        req.body.publisher,
      ) ||
      optionalString(
        getMetadataValue(
          richMetadata,
          'publisher',
          'label',
        ),
      );

    const description =
      optionalString(
        req.body.description,
      ) ||
      optionalString(
        getMetadataValue(
          richMetadata,
          'description',
          'comment',
        ),
      );

    const trackNumber =
      req.body.trackNumber !== undefined
        ? optionalNumber(
          req.body.trackNumber,
        )
        : getMetadataNumber(
          richMetadata,
          'trackNumber',
          'track',
        );

    const discNumber =
      req.body.discNumber !== undefined
        ? optionalNumber(
          req.body.discNumber,
        )
        : getMetadataNumber(
          richMetadata,
          'discNumber',
          'disc',
        );

    const genres = parseList(
      req.body.genres ??
      req.body.genre ??
      getMetadataValue(
        richMetadata,
        'genres',
        'genre',
      ),
    );

    const tags = parseList(
      req.body.tags ??
      req.body.tag ??
      getMetadataValue(
        richMetadata,
        'tags',
        'tag',
      ),
    );

    console.log(
      '[AUDIO REPLACEMENT METADATA]',
      {
        title: metadata.title,
        artist: metadata.artist,
        album: metadata.album,
        duration: metadata.duration,
        hasCover: Boolean(
          metadata.coverBuffer,
        ),
        coverSize:
          metadata.coverBuffer?.length ||
          0,
        coverMimeType:
          metadata.coverMimeType,
        coverExtension:
          metadata.coverExtension,
        pictureCount:
          metadata.pictureCount,
        selectedPictureType:
          metadata.selectedPictureType,
        genres,
        tags,
      },
    );

    /*
     * ------------------------------------------------------------------
     * 3. Calculate the new audio hash BEFORE touching old resources
     * ------------------------------------------------------------------
     */
    audioHash =
      await computeFileHash(
        tempFilePath,
      );

    /*
     * ------------------------------------------------------------------
     * 4. Application-level duplicate protection
     *
     * Exclude current track because replacing the track with the same
     * binary audio is not a cross-track duplicate.
     * ------------------------------------------------------------------
     */
    const duplicateFile =
      await prisma.musicFile.findFirst({
        where: {
          audioHash,
          NOT: {
            trackId: track.id,
          },
        },
        select: {
          trackId: true,
          track: {
            select: {
              id: true,
              title: true,
              artist: true,
              album: true,
              thumbnailUrl: true,
            },
          },
        },
      });

    if (duplicateFile?.track) {
      if (
        tempFilePath &&
        fs.existsSync(tempFilePath)
      ) {
        try {
          fs.unlinkSync(
            tempFilePath,
          );
        } catch { }
      }

      tempFilePath = null;

      return res
        .status(409)
        .json(
          getDuplicateResponse(
            duplicateFile.track,
          ),
        );
    }

    /*
     * ------------------------------------------------------------------
     * 5. Load current MusicFile
     * ------------------------------------------------------------------
     */
    const existingFile =
      await prisma.musicFile.findFirst({
        where: {
          trackId: track.id,
        },
      });

    /*
     * ------------------------------------------------------------------
     * 6. Locate current MEGA track folder
     *
     * Nothing is deleted yet.
     * ------------------------------------------------------------------
     */
    await megaService.connect();

    const trackFolder =
      await getMegaTrackFolder(
        track.id,
      );

    const trackFolderId =
      megaService.getNodeId(
        trackFolder,
      );

    const oldMegaAudioNodeId =
      existingFile?.megaNodeId ??
      null;

    const existingCover =
      (trackFolder.children || [])
        .filter(isCoverFile)[0];

    const oldMegaCoverNodeId =
      existingCover
        ? megaService.getNodeId(
          existingCover,
        )
        : null;

    /*
     * ------------------------------------------------------------------
     * 7. Create persistent replacement operation
     * ------------------------------------------------------------------
     */
    const operation =
      await createUploadOperation({
        type:
          UploadOperationType.REPLACE_AUDIO,

        trackId:
          track.id,
      });

    operationId = operation.id;

    await updateUploadOperation(
      operationId,
      {
        status:
          UploadStatus.UPLOADING,

        megaFolder:
          trackFolderId,

        trackId:
          track.id,

        oldMegaAudioNodeId,

        oldMegaCoverNodeId,
      },
    );

    console.log(
      `[AUDIO REPLACEMENT] Operation ${operationId} started.`,
    );

    /*
     * ------------------------------------------------------------------
     * 8. Upload NEW audio first
     *
     * Old audio remains untouched.
     * Use a unique filename to avoid collision in the track folder.
     * ------------------------------------------------------------------
     */
    const audioExtension =
      path
        .extname(
          file.originalname,
        )
        .toLowerCase() ||
      '.mp3';

    const stagedAudioFileName =
      `audio-replacement-${operationId}${audioExtension}`;

    console.log(
      `[AUDIO REPLACEMENT] Uploading new audio as ${stagedAudioFileName}...`,
    );

    const uploadedAudio =
      await megaService.uploadFile(
        tempFilePath,
        trackFolderId,
        stagedAudioFileName,
      );

    uploadedAudioNodeId =
      megaService.getNodeId(
        uploadedAudio,
      );

    await updateUploadOperation(
      operationId,
      {
        megaAudioNodeId:
          uploadedAudioNodeId,
      },
    );

    console.log(
      `[AUDIO REPLACEMENT] New audio uploaded: ${uploadedAudioNodeId}`,
    );

    /*
     * ------------------------------------------------------------------
     * 9. Upload NEW cover, when embedded artwork exists
     *
     * The old cover is intentionally kept until the DB transaction
     * commits successfully.
     * ------------------------------------------------------------------
     */
    let thumbnailUrl =
      track.thumbnailUrl;

    let newCoverMimeType =
      track.coverMimeType;

    let newCoverWidth =
      track.coverWidth;

    let newCoverHeight =
      track.coverHeight;

    if (
      metadata.coverBuffer &&
      metadata.coverMimeType &&
      metadata.coverExtension
    ) {
      const coverFileName =
        `cover${metadata.coverExtension}`;

      console.log(
        `[ARTWORK] Uploading replacement ${coverFileName}...`,
      );

      const uploadedCover =
        await megaService.uploadCoverFile(
          metadata.coverBuffer,
          coverFileName,
          metadata.coverMimeType,
          trackFolderId,
        );

      uploadedCoverNodeId =
        megaService.getNodeId(
          uploadedCover,
        );

      await updateUploadOperation(
        operationId,
        {
          megaCoverNodeId:
            uploadedCoverNodeId,
        },
      );

      thumbnailUrl =
        `/api/tracks/${track.id}/cover`;

      newCoverMimeType =
        metadata.coverMimeType;

      newCoverWidth =
        getMetadataNumber(
          richMetadata,
          'coverWidth',
          'width',
        ) ?? track.coverWidth;

      newCoverHeight =
        getMetadataNumber(
          richMetadata,
          'coverHeight',
          'height',
        ) ?? track.coverHeight;

      console.log(
        `[ARTWORK] New cover uploaded: ${uploadedCoverNodeId}`,
      );
    } else {
      console.log(
        '[ARTWORK] New audio has no embedded artwork. Existing cover will be preserved.',
      );
    }

    /*
     * ------------------------------------------------------------------
     * 10. Mark operation as entering DB commit phase
     * ------------------------------------------------------------------
     */
    await updateUploadOperation(
      operationId,
      {
        status:
          UploadStatus.DB_COMMITTING,
      },
    );

    const newSourceHash = audioHash;
    if (!newSourceHash) {
      throw new Error('Validated source hash is unavailable.');
    }

    /*
     * ------------------------------------------------------------------
     * 11. SHORT DATABASE TRANSACTION
     *
     * No MEGA network calls occur inside this transaction.
     * ------------------------------------------------------------------
     */
    const transactionResult =
      await prisma.$transaction(
        async (tx) => {
          oldRenditionNodeIds = await stageRenditionCleanup(
            tx,
            {
              trackId: track.id,
              sourceHash: { not: newSourceHash },
            },
            'SOURCE_AUDIO_REPLACED',
          );

          let committedMusicFile;

          const technicalMetadata = {
            codec:
              optionalString(
                getMetadataValue(
                  richMetadata,
                  'codec',
                  'codecName',
                  'format',
                ),
              ),

            bitrate:
              getMetadataNumber(
                richMetadata,
                'bitrate',
                'bitRate',
              ),

            sampleRate:
              getMetadataNumber(
                richMetadata,
                'sampleRate',
                'sample_rate',
              ),

            bitsPerSample:
              getMetadataNumber(
                richMetadata,
                'bitsPerSample',
                'bitDepth',
              ),

            channels:
              getMetadataNumber(
                richMetadata,
                'channels',
                'channelCount',
              ),
          };

          if (existingFile) {
            committedMusicFile =
              await tx.musicFile.update({
                where: {
                  id:
                    existingFile.id,
                },

                data: {
                  megaNodeId:
                    uploadedAudioNodeId!,

                  fileName:
                    stagedAudioFileName,

                  mimeType:
                    file.mimetype,

                  fileSize:
                    file.size,

                  audioHash:
                    audioHash!,

                  ...technicalMetadata,
                },
              });
          } else {
            committedMusicFile =
              await tx.musicFile.create({
                data: {
                  trackId:
                    track.id,

                  megaNodeId:
                    uploadedAudioNodeId!,

                  fileName:
                    stagedAudioFileName,

                  mimeType:
                    file.mimetype,

                  fileSize:
                    file.size,

                  audioHash:
                    audioHash!,

                  ...technicalMetadata,
                },
              });
          }

          await enqueueTrackRenditions(
            tx,
            track.id,
            newSourceHash,
          );

          const albumId = await upsertAlbumForTrack(tx, {
            name: track.album,
            albumArtist,
            trackArtist: track.artist,
            releaseYear,
            releaseDate,
            movie,
            language,
            explicit,
            copyright,
            publisher,
            description,
            thumbnailUrl,
            coverMimeType: newCoverMimeType,
            coverWidth: newCoverWidth,
            coverHeight: newCoverHeight,
          });

          const committedTrack =
            await tx.track.update({
              where: {
                id: track.id,
              },

              data: {
                duration:
                  metadata.duration ||
                  track.duration,

                albumArtist,

                albumId,

                movie,

                releaseYear,

                releaseDate,

                language,

                explicit,

                composer,

                copyright,

                publisher,

                description,

                trackNumber,

                discNumber,

                coverMimeType:
                  newCoverMimeType,

                coverWidth:
                  newCoverWidth,

                coverHeight:
                  newCoverHeight,

                thumbnailUrl,
              },
            });

          await tx.uploadOperation.update({
            where: {
              id:
                operationId!,
            },

            data: {
              type: UploadOperationType.DELETE_AUDIO,
              status: UploadStatus.ROLLING_BACK,
              oldRenditionNodeIds,
              error:
                null,
            },
          });

          return {
            track:
              committedTrack,

            musicFile:
              committedMusicFile,
          };
        },
      );

    transactionCommitted = true;
    trackFileCache.delete(track.id);
    if (oldMegaAudioNodeId) {
      invalidateFirstChunk(oldMegaAudioNodeId);
    }

    console.log(
      `[AUDIO REPLACEMENT] DB transaction committed for operation ${operationId}.`,
    );

    /*
     * ------------------------------------------------------------------
     * 12. Delete OLD MEGA resources ONLY AFTER DB COMMIT
     * ------------------------------------------------------------------
     */
    const cleanupResult = await cleanupDeletedAudioOperation(
      operationId,
      undefined,
      {
        oldMegaAudioNodeId,
        oldRenditionNodeIds,
        trackId: track.id,
      },
    );
    mediaCleanupPending = !cleanupResult.success;
    if (mediaCleanupPending) {
      console.warn('[AUDIO REPLACEMENT] Old media cleanup is queued for recovery.', {
        operationId,
        failedObjectCount: cleanupResult.errors.length,
      });
    }

    /*
     * Delete old cover(s) only when a new cover was actually uploaded.
     */
    if (uploadedCoverNodeId) {
      try {
        const refreshedTrackFolder =
          await getMegaTrackFolder(
            track.id,
          );

        await deleteMegaCoverFiles(
          refreshedTrackFolder,
          uploadedCoverNodeId,
        );

        console.log(
          `[ARTWORK] Old cover cleanup completed. Kept ${uploadedCoverNodeId}.`,
        );
      } catch (cleanupError) {
        console.warn(
          '[ARTWORK] Could not complete old-cover cleanup:',
          cleanupError,
        );
      }
    }

    /*
     * ------------------------------------------------------------------
     * 13. Remove local temporary upload
     * ------------------------------------------------------------------
     */
    if (
      tempFilePath &&
      fs.existsSync(tempFilePath)
    ) {
      try {
        fs.unlinkSync(
          tempFilePath,
        );
      } catch { }
    }

    tempFilePath = null;

    /*
     * ------------------------------------------------------------------
     * 14. Cache invalidation
     *
     * Cache failure must not roll back already committed DB/MEGA state.
     * ------------------------------------------------------------------
     */
    try {
      await invalidateTrackCache();
      await invalidateAllFavoritesCaches();
    } catch (cacheError) {
      console.warn(
        '[AUDIO REPLACEMENT] Cache invalidation failed after successful commit:',
        cacheError,
      );
    }

    /*
     * ------------------------------------------------------------------
     * 15. Return successful replacement
     * ------------------------------------------------------------------
     */
    return res
      .status(200)
      .json({
        message:
          'Audio file uploaded/replaced successfully',

        track:
          transactionResult.track,

        musicFile:
          transactionResult.musicFile,

        artwork: {
          uploaded:
            Boolean(
              uploadedCoverNodeId,
            ),

          url:
            transactionResult.track
              .thumbnailUrl,
        },

        operationId,
        mediaCleanupPending,
      });
  } catch (error: any) {
    if (isTrackOperationInProgressError(error)) {
      if (tempFilePath && fs.existsSync(tempFilePath)) {
        try {
          fs.unlinkSync(tempFilePath);
        } catch { }
      }

      tempFilePath = null;
      return sendTrackOperationConflict(res);
    }

    console.error(
      '[AUDIO REPLACEMENT] Upload error:',
      error,
    );

    /*
     * ------------------------------------------------------------------
     * Before DB commit:
     *   Delete ONLY newly uploaded resources.
     *
     * Old audio/cover remain untouched.
     * ------------------------------------------------------------------
     */
    if (
      operationId &&
      !transactionCommitted
    ) {
      try {
        const rollbackResult =
          await rollbackUploadOperation(
            operationId,
            error,
            {
              megaAudioNodeId:
                uploadedAudioNodeId,

              megaCoverNodeId:
                uploadedCoverNodeId,

              trackId:
                req.params.id,
            },
          );

        console.log(
          '[AUDIO REPLACEMENT] Rollback result:',
          rollbackResult,
        );
      } catch (rollbackError) {
        console.error(
          '[AUDIO REPLACEMENT] Rollback itself failed:',
          rollbackError,
        );
      }
    }

    /*
     * Remove temporary local upload.
     */
    if (
      tempFilePath &&
      fs.existsSync(tempFilePath)
    ) {
      try {
        fs.unlinkSync(
          tempFilePath,
        );
      } catch { }
    }

    /*
     * Handle a race where the database unique constraint rejects the
     * new audioHash even though the application-level duplicate check
     * already passed.
     */
    if (
      error instanceof
      Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002' &&
      audioHash
    ) {
      const conflictingFile =
        await prisma.musicFile.findFirst({
          where: {
            audioHash,
            NOT: {
              trackId:
                req.params.id,
            },
          },

          select: {
            track: {
              select: {
                id: true,
                title: true,
                artist: true,
                album: true,
                thumbnailUrl: true,
              },
            },
          },
        }).catch(() => null);

      if (
        conflictingFile?.track
      ) {
        return res
          .status(409)
          .json(
            getDuplicateResponse(
              conflictingFile.track,
            ),
          );
      }
    }

    /*
     * Once the DB transaction has committed, never claim that the track
     * was rolled back.
     */
    if (transactionCommitted) {
      return res
        .status(error instanceof AudioUploadValidationError ? 400 : 500)
        .json({
          ...(error instanceof AudioUploadValidationError
            ? { code: error.code }
            : {}),
          error:
            error?.message ||
            'Track was committed, but the request could not be finalized.',
        });
    }

    return res
      .status(500)
      .json({
        error:
          error?.message ||
          'Internal server error uploading audio',
      });
  }
}


/** Handles DELETE /tracks/:id/audio. */
export async function deleteTrackAudio(req: Request, res: Response) {
  let operationId: string | null = null;
  let transactionCommitted = false;

  try {
    const { id } = req.params;

    /*
     * ------------------------------------------------------------------
     * 1. Load the current audio record.
     * ------------------------------------------------------------------
     */
    const existingFile =
      await prisma.musicFile.findFirst({
        where: {
          trackId:
            id,
        },
      });

    if (!existingFile) {
      return res
        .status(404)
        .json({
          error:
            'No audio file associated with this track',
        });
    }

    /*
     * ------------------------------------------------------------------
     * 2. Locate the MEGA track folder.
     *
     * Nothing is deleted yet.
     * ------------------------------------------------------------------
     */
    await megaService.connect();

    const trackFolder =
      await findMegaTrackFolder(id);

    const trackFolderId =
      trackFolder
        ? megaService.getNodeId(
          trackFolder,
        )
        : null;

    const oldMegaAudioNodeId =
      existingFile.megaNodeId;

    /*
     * ------------------------------------------------------------------
     * 3. Create persistent DELETE_AUDIO operation.
     *
     * The old MEGA node ID is stored before the DB deletion so startup
     * recovery can finish the external cleanup after a crash.
     * ------------------------------------------------------------------
     */
    const operation =
      await createUploadOperation({
        type:
          UploadOperationType.DELETE_AUDIO,

        trackId:
          id,
      });

    operationId =
      operation.id;

    await updateUploadOperation(
      operationId,
      {
        status:
          UploadStatus.DB_COMMITTING,

        megaFolder:
          trackFolderId,

        trackId:
          id,

        oldMegaAudioNodeId,
      },
    );

    console.log(
      `[DELETE AUDIO] Operation ${operationId} started for track ${id}.`,
    );

    /*
     * ------------------------------------------------------------------
     * 4. SHORT DATABASE TRANSACTION
     *
     * Delete only the PostgreSQL MusicFile row. Do not make MEGA calls
     * inside the transaction.
     * ------------------------------------------------------------------
     */
    await prisma.$transaction(
      async (tx) => {
        const oldRenditionNodeIds = await stageRenditionCleanup(
          tx,
          { trackId: id },
          'SOURCE_AUDIO_DELETED',
        );

        await tx.musicFile.delete({
          where: {
            id:
              existingFile.id,
          },
        });

        /*
         * The DB deletion is now durable only when this transaction
         * commits. The operation must remain ROLLING_BACK until the
         * MEGA node itself has been deleted.
         */
        await tx.uploadOperation.update({
          where: {
            id:
              operationId!,
          },

          data: {
            status:
              UploadStatus.ROLLING_BACK,

            oldRenditionNodeIds,

            error:
              null,
          },
        });
      },
    );

    transactionCommitted =
      true;
    trackFileCache.delete(id);
    invalidateFirstChunk(existingFile.megaNodeId);

    console.log(
      `[DELETE AUDIO] Database transaction committed for operation ${operationId}.`,
    );

    /*
     * ------------------------------------------------------------------
     * 5. Delete OLD MEGA audio after DB commit.
     *
     * The cleanup service reads the persisted old node ID, so this step
     * is recoverable if the process crashes before completion.
     * ------------------------------------------------------------------
     */
    const cleanupResult =
      await cleanupDeletedAudioOperation(
        operationId,
        undefined,
        {
          megaFolderNodeId:
            trackFolderId,

          oldMegaAudioNodeId:
            oldMegaAudioNodeId,

          trackId:
            id,
        },
      );

    if (!cleanupResult.success) {
      console.error(
        `[DELETE AUDIO] MEGA cleanup incomplete for operation ${operationId}:`,
        cleanupResult.errors,
      );

      return res
        .status(500)
        .json({
          error:
            'Audio was deleted from the database, but storage cleanup is incomplete.',
          operationId,
          cleanupErrors:
            cleanupResult.errors,
        });
    }

    /*
     * ------------------------------------------------------------------
     * 6. Cache invalidation.
     *
     * Cache failure must never turn a successful deletion into a
     * database rollback.
     * ------------------------------------------------------------------
     */
    try {
      await invalidateTrackCache();
      await invalidateAllFavoritesCaches();
    } catch (cacheError) {
      console.warn(
        '[DELETE AUDIO] Cache invalidation failed after successful deletion:',
        cacheError,
      );
    }

    console.log(
      `[DELETE AUDIO] Operation ${operationId} completed successfully.`,
    );

    return res
      .status(200)
      .json({
        message:
          'Audio file deleted successfully',

        operationId,
      });
  } catch (error: any) {
    if (isTrackOperationInProgressError(error)) {
      return sendTrackOperationConflict(res);
    }

    console.error(
      '[DELETE AUDIO] Delete error:',
      error,
    );

    /*
     * Before DB commit:
     *   old MEGA audio remains untouched.
     *
     * After DB commit:
     *   never attempt to restore the MusicFile here. The operation row
     *   remains the durable source of truth for external cleanup.
     */
    if (transactionCommitted) {
      return res
        .status(500)
        .json({
          error:
            error?.message ||
            'Audio was deleted, but the request could not be finalized.',

          operationId,
        });
    }

    if (operationId) {
      try {
        await prisma.uploadOperation.update({
          where: {
            id:
              operationId,
          },

          data: {
            status:
              UploadStatus.FAILED,

            error:
              error?.message ||
              'Audio deletion transaction failed.',
            leaseExpiresAt: null,
            lastHeartbeatAt: null,
          },
        });
      } catch (operationError) {
        console.warn(
          '[DELETE AUDIO] Could not persist failed operation state:',
          operationError,
        );
      }
    }

    return res
      .status(500)
      .json({
        error:
          error?.message ||
          'Internal server error deleting audio file',
      });
  }
}


/** Handles POST /tracks/:id/cover. */
export async function uploadTrackCover(req: Request, res: Response) {
  let uploadedCoverNodeId: string | null = null;

  try {
    const { id } = req.params;
    const file = req.file;

    const cleanup = () => {
      if (file?.path && fs.existsSync(file.path)) {
        try { fs.unlinkSync(file.path); } catch { }
      }
    };

    if (!file) {
      return res.status(400).json({
        error: 'COVER_REQUIRED',
        message: 'Cover image is required.',
      });
    }

    const track = await prisma.track.findUnique({ where: { id } });
    if (!track) {
      cleanup();
      return res.status(404).json({ error: 'Track not found' });
    }

    const allowedExtensions = new Set([
      '.jpg', '.jpeg', '.png', '.webp', '.gif',
    ]);
    const extension = path.extname(file.originalname).toLowerCase();

    if (!file.mimetype.startsWith('image/')) {
      cleanup();
      return res.status(400).json({
        error: 'INVALID_COVER_TYPE',
        message: 'Only image files are allowed as cover artwork.',
      });
    }

    if (!allowedExtensions.has(extension)) {
      cleanup();
      return res.status(400).json({
        error: 'INVALID_COVER_EXTENSION',
        message: 'Supported cover formats are JPG, JPEG, PNG, WEBP and GIF.',
      });
    }

    const coverBuffer = fs.readFileSync(file.path);
    if (!coverBuffer.length) {
      cleanup();
      return res.status(400).json({
        error: 'EMPTY_COVER',
        message: 'The uploaded cover image is empty.',
      });
    }

    await megaService.connect();
    const trackFolder = await getMegaTrackFolder(id);
    const folderId = megaService.getNodeId(trackFolder);

    // Upload first; old artwork is removed only after the new node exists.
    const uploadedCover = await megaService.uploadCoverFile(
      coverBuffer,
      `cover${extension}`,
      file.mimetype,
      folderId,
    );
    uploadedCoverNodeId = megaService.getNodeId(uploadedCover);

    await deleteMegaCoverFiles(trackFolder, uploadedCoverNodeId);

    const thumbnailUrl = `/api/tracks/${id}/cover`;
    const updatedTrack = await prisma.$transaction(async (tx) => {
      const savedTrack = await tx.track.update({
        where: { id },
        data: { thumbnailUrl, coverMimeType: file.mimetype },
      });
      if (track.albumId) {
        await tx.album.update({
          where: { id: track.albumId },
          data: { thumbnailUrl, coverMimeType: file.mimetype },
        });
      }
      return savedTrack;
    });

    cleanup();

    await invalidateTrackCache();
    await invalidateAllFavoritesCaches();

    return res.status(200).json({
      message: 'Cover uploaded successfully.',
      track: updatedTrack,
      artwork: {
        uploaded: true,
        url: thumbnailUrl,
        mimeType: file.mimetype,
      },
    });
  } catch (error: any) {
    console.error('Cover upload error:', error);

    if (uploadedCoverNodeId) {
      try {
        await megaService.deleteFile(uploadedCoverNodeId);
      } catch (deleteError) {
        console.warn('Could not remove failed cover upload:', deleteError);
      }
    }

    if (req.file?.path && fs.existsSync(req.file.path)) {
      try { fs.unlinkSync(req.file.path); } catch { }
    }

    return res.status(500).json({
      error: error?.message || 'Internal server error uploading cover',
    });
  }
}


/** Handles DELETE /tracks/:id/cover. */
export async function deleteTrackCover(req: Request, res: Response) {
  let operationId: string | null = null;
  let transactionCommitted = false;

  try {
    const { id } = req.params;

    /*
     * ------------------------------------------------------------------
     * 1. Load the track.
     * ------------------------------------------------------------------
     */
    const track =
      await prisma.track.findUnique({
        where: {
          id,
        },

        select: {
          id: true,
          albumId: true,
        },
      });

    if (!track) {
      return res
        .status(404)
        .json({
          error:
            'Track not found',
        });
    }

    /*
     * ------------------------------------------------------------------
     * 2. Locate the current MEGA cover.
     *
     * Nothing is deleted yet.
     * ------------------------------------------------------------------
     */
    await megaService.connect();

    const trackFolder =
      await findMegaTrackFolder(id);

    const trackFolderId =
      trackFolder
        ? megaService.getNodeId(
          trackFolder,
        )
        : null;

    let oldMegaCoverNodeId:
      string | null = null;

    if (trackFolder) {
      const existingCover =
        (trackFolder.children || [])
          .filter(isCoverFile)[0];

      if (existingCover) {
        oldMegaCoverNodeId =
          megaService.getNodeId(
            existingCover,
          );
      }
    }

    /*
     * If there is neither a MEGA cover nor a DB cover reference, the
     * request is idempotently resolved as "no cover present". We still
     * clear the DB reference below when needed.
     */
    const currentTrack =
      await prisma.track.findUnique({
        where: {
          id,
        },

        select: {
          thumbnailUrl: true,
          coverMimeType: true,
          coverWidth: true,
          coverHeight: true,
        },
      });

    const hasDbCoverReference =
      Boolean(
        currentTrack?.thumbnailUrl ||
        currentTrack?.coverMimeType ||
        currentTrack?.coverWidth ||
        currentTrack?.coverHeight,
      );

    if (
      !oldMegaCoverNodeId &&
      !hasDbCoverReference
    ) {
      return res
        .status(200)
        .json({
          message:
            'No cover is associated with this track.',

          artwork: {
            uploaded: false,
            url: null,
          },
        });
    }

    /*
     * ------------------------------------------------------------------
     * 3. Create persistent DELETE_COVER operation.
     *
     * The old MEGA node ID is persisted before the DB update so startup
     * recovery can finish the external cleanup after a crash.
     * ------------------------------------------------------------------
     */
    const operation =
      await createUploadOperation({
        type:
          UploadOperationType.DELETE_COVER,

        trackId:
          id,
      });

    operationId =
      operation.id;

    await updateUploadOperation(
      operationId,
      {
        status:
          UploadStatus.DB_COMMITTING,

        megaFolder:
          trackFolderId,

        trackId:
          id,

        oldMegaCoverNodeId,
      },
    );

    console.log(
      `[DELETE COVER] Operation ${operationId} started for track ${id}.`,
    );

    /*
     * ------------------------------------------------------------------
     * 4. SHORT DATABASE TRANSACTION
     *
     * Clear the cover reference/metadata only. No MEGA calls occur
     * inside the transaction.
     * ------------------------------------------------------------------
     */
    const updatedTrack =
      await prisma.$transaction(
        async (tx) => {
          const result =
            await tx.track.update({
              where: {
                id,
              },

              data: {
                thumbnailUrl:
                  null,

                coverMimeType:
                  null,

                coverWidth:
                  null,

                coverHeight:
                  null,
              },
            });

          if (track.albumId) {
            const nextArtwork = await tx.track.findFirst({
              where: { albumId: track.albumId, id: { not: id }, thumbnailUrl: { not: null } },
              select: { thumbnailUrl: true, coverMimeType: true, coverWidth: true, coverHeight: true },
              orderBy: [{ discNumber: 'asc' }, { trackNumber: 'asc' }, { id: 'asc' }],
            });
            await tx.album.update({
              where: { id: track.albumId },
              data: {
                thumbnailUrl: nextArtwork?.thumbnailUrl || null,
                coverMimeType: nextArtwork?.coverMimeType || null,
                coverWidth: nextArtwork?.coverWidth || null,
                coverHeight: nextArtwork?.coverHeight || null,
              },
            });
          }

          await tx.uploadOperation.update({
            where: {
              id:
                operationId!,
            },

            data: {
              status:
                UploadStatus.ROLLING_BACK,

              error:
                null,
            },
          });

          return result;
        },
      );

    transactionCommitted =
      true;

    console.log(
      `[DELETE COVER] Database transaction committed for operation ${operationId}.`,
    );

    /*
     * ------------------------------------------------------------------
     * 5. Delete OLD MEGA cover after DB commit.
     *
     * If no old node exists, cleanup is still considered successful
     * because the database reference has already been cleared.
     * ------------------------------------------------------------------
     */
    const cleanupResult =
      await cleanupDeletedCoverOperation(
        operationId,
        undefined,
        {
          megaFolderNodeId:
            trackFolderId,

          oldMegaCoverNodeId:
            oldMegaCoverNodeId,

          trackId:
            id,
        },
      );

    if (!cleanupResult.success) {
      console.error(
        `[DELETE COVER] MEGA cleanup incomplete for operation ${operationId}:`,
        cleanupResult.errors,
      );

      return res
        .status(500)
        .json({
          error:
            'Cover reference was cleared from the database, but storage cleanup is incomplete.',

          operationId,

          cleanupErrors:
            cleanupResult.errors,
        });
    }

    /*
     * ------------------------------------------------------------------
     * 6. Cache invalidation.
     * ------------------------------------------------------------------
     */
    try {
      await invalidateTrackCache();
      await invalidateAllFavoritesCaches();
    } catch (cacheError) {
      console.warn(
        '[DELETE COVER] Cache invalidation failed after successful deletion:',
        cacheError,
      );
    }

    console.log(
      `[DELETE COVER] Operation ${operationId} completed successfully.`,
    );

    return res
      .status(200)
      .json({
        message:
          oldMegaCoverNodeId
            ? 'Cover deleted successfully.'
            : 'Cover reference cleared. No cover file was found.',

        track:
          updatedTrack,

        artwork: {
          uploaded: false,
          url: null,
        },

        operationId,
      });
  } catch (error: any) {
    if (isTrackOperationInProgressError(error)) {
      return sendTrackOperationConflict(res);
    }

    console.error(
      '[DELETE COVER] Delete error:',
      error,
    );

    /*
     * Before DB commit:
     *   old MEGA cover remains untouched.
     *
     * After DB commit:
     *   never attempt to restore the DB cover reference here. The
     *   operation row remains the durable source of truth for cleanup.
     */
    if (transactionCommitted) {
      return res
        .status(500)
        .json({
          error:
            error?.message ||
            'Cover reference was cleared, but the request could not be finalized.',

          operationId,
        });
    }

    if (operationId) {
      try {
        await prisma.uploadOperation.update({
          where: {
            id:
              operationId,
          },

          data: {
            status:
              UploadStatus.FAILED,

            error:
              error?.message ||
              'Cover deletion transaction failed.',
            leaseExpiresAt: null,
            lastHeartbeatAt: null,
          },
        });
      } catch (operationError) {
        console.warn(
          '[DELETE COVER] Could not persist failed operation state:',
          operationError,
        );
      }
    }

    return res
      .status(500)
      .json({
        error:
          error?.message ||
          'Internal server error deleting cover',
      });
  }
}


/** Handles DELETE /tracks/:id. */
export async function deleteTrack(req: Request, res: Response) {
  let operationId: string | null = null;

  let transactionCommitted = false;

  try {
    const { id } = req.params;

    /*
     * ------------------------------------------------------------------
     * 1. Load the track and its current audio.
     * ------------------------------------------------------------------
     */
    const track =
      await prisma.track.findUnique({
        where: {
          id,
        },

        include: {
          musicFiles: true,
        },
      });

    if (!track) {
      return res
        .status(404)
        .json({
          error: 'Track not found',
        });
    }

    /*
     * ------------------------------------------------------------------
     * 2. Connect to MEGA and locate the track folder.
     *
     * Nothing is deleted yet.
     * ------------------------------------------------------------------
     */
    await megaService.connect();

    const trackFolder =
      await findMegaTrackFolder(id);

    const trackFolderId =
      trackFolder
        ? megaService.getNodeId(
          trackFolder,
        )
        : null;

    /*
     * Capture the current audio node.
     *
     * The current application normally has one MusicFile per Track.
     */
    const oldMegaAudioNodeId =
      track.musicFiles[0]
        ?.megaNodeId ?? null;

    /*
     * Capture the current cover node.
     *
     * The folder itself is NOT deleted.
     */
    let oldMegaCoverNodeId:
      string | null = null;

    if (trackFolder) {
      const existingCover =
        (trackFolder.children || [])
          .filter(isCoverFile)[0];

      if (existingCover) {
        oldMegaCoverNodeId =
          megaService.getNodeId(
            existingCover,
          );
      }
    }

    /*
     * ------------------------------------------------------------------
     * 3. Create persistent DELETE_TRACK operation.
     *
     * This must happen BEFORE the database deletion so a crash can be
     * recovered later.
     * ------------------------------------------------------------------
     */
    const operation =
      await createUploadOperation({
        type:
          UploadOperationType.DELETE_TRACK,

        trackId:
          track.id,
      });

    operationId =
      operation.id;

    await updateUploadOperation(
      operationId,
      {
        status:
          UploadStatus.DB_COMMITTING,

        megaFolder:
          trackFolderId,

        trackId:
          track.id,

        oldMegaAudioNodeId,

        oldMegaCoverNodeId,
      },
    );

    console.log(
      `[DELETE TRACK] Operation ${operationId} started for track ${track.id}.`,
    );

    /*
     * ------------------------------------------------------------------
     * 4. DATABASE TRANSACTION
     *
     * Track + cascading relations are deleted atomically.
     *
     * We deliberately mark the operation ROLLING_BACK rather than
     * COMPLETED because MEGA cleanup has NOT happened yet.
     *
     * If the process crashes immediately after this transaction,
     * startup recovery will see the stale operation and clean MEGA.
     * ------------------------------------------------------------------
     */
    await prisma.$transaction(
      async (tx) => {
        const oldRenditionNodeIds = await stageRenditionCleanup(
          tx,
          { trackId: id },
          'TRACK_DELETED',
        );

        await tx.uploadOperation.update({
          where: {
            id:
              operationId!,
          },

          data: {
            status: UploadStatus.ROLLING_BACK,
            oldRenditionNodeIds,
            error:
              null,
          },
        });

        await tx.track.delete({
          where: {
            id,
          },
        });
      },
    );

    transactionCommitted =
      true;

    console.log(
      `[DELETE TRACK] Database transaction committed for operation ${operationId}.`,
    );

    /*
     * ------------------------------------------------------------------
     * 5. Delete OLD MEGA resources after DB commit.
     *
     * cleanupDeletedTrackOperation() reads the persisted old node IDs
     * from UploadOperation, so this remains recoverable.
     * ------------------------------------------------------------------
     */
    const cleanupResult =
      await cleanupDeletedTrackOperation(
        operationId,
        undefined,
        {
          megaFolderNodeId:
            trackFolderId,

          oldMegaAudioNodeId:
            oldMegaAudioNodeId,

          oldMegaCoverNodeId:
            oldMegaCoverNodeId,

          trackId:
            track.id,
        },
      );

    if (!cleanupResult.success) {
      /*
       * The DB deletion already succeeded.
       *
       * Do not pretend the track was restored.
       * The operation remains ROLLING_BACK so startup recovery can retry.
       */
      console.error(
        `[DELETE TRACK] MEGA cleanup incomplete for operation ${operationId}:`,
        cleanupResult.errors,
      );

      return res
        .status(500)
        .json({
          error:
            'Track was deleted from the database, but storage cleanup is incomplete.',
          operationId,
          cleanupErrors:
            cleanupResult.errors,
        });
    }

    /*
     * ------------------------------------------------------------------
     * 6. Cache invalidation.
     *
     * Cache failure must not turn a successful deletion into a rollback.
     * ------------------------------------------------------------------
     */
    try {
      await invalidateTrackCache();
      await invalidateAllFavoritesCaches();
    } catch (cacheError) {
      console.warn(
        '[DELETE TRACK] Cache invalidation failed after successful deletion:',
        cacheError,
      );
    }

    console.log(
      `[DELETE TRACK] Operation ${operationId} completed successfully.`,
    );

    return res
      .status(200)
      .json({
        message:
          'Track deleted successfully',

        operationId,
      });
  } catch (error: any) {
    if (isTrackOperationInProgressError(error)) {
      return sendTrackOperationConflict(res);
    }

    console.error(
      '[DELETE TRACK] Delete error:',
      error,
    );

    /*
     * IMPORTANT:
     *
     * Before DB commit:
     *   nothing from the old track has been deleted.
     *
     * Therefore there is nothing to compensate in MEGA.
     *
     * After DB commit:
     *   never attempt to restore the Track automatically here.
     *
     * The DELETE_TRACK operation remains the source of truth for
     * external cleanup.
     */
    if (
      transactionCommitted
    ) {
      return res
        .status(500)
        .json({
          error:
            error?.message ||
            'Track was deleted, but the request could not be finalized.',

          operationId,
        });
    }

    /*
     * If the operation was created but the DB transaction failed,
     * remove the operation record only when possible.
     *
     * No MEGA deletion is necessary because the Track was never
     * committed as deleted.
     */
    if (
      operationId
    ) {
      try {
        await prisma.uploadOperation.update({
          where: {
            id:
              operationId,
          },

          data: {
            status:
              UploadStatus.FAILED,

            error:
              error?.message ||
              'Track deletion transaction failed.',
            // Terminal state → release operation lease
            leaseExpiresAt: null,
            lastHeartbeatAt: null,
          },
        });
      } catch (
      operationError
      ) {
        console.warn(
          '[DELETE TRACK] Could not persist failed operation state:',
          operationError,
        );
      }
    }

    return res
      .status(500)
      .json({
        error:
          error?.message ||
          'Internal server error deleting track',
      });
  }
}


/** Handles PATCH /tracks/:id. */
export async function updateTrack(req: Request, res: Response) {
  try {
    const { id } = req.params;
    const {
      title,
      artist,
      album,
      albumArtist,
      movie,
      releaseYear,
      releaseDate,
      language,
      explicit,
      composer,
      copyright,
      publisher,
      description,
      trackNumber,
      discNumber,
      duration,
      thumbnailUrl,
      genres,
      tags,
    } = req.body;

    const track = await prisma.track.findUnique({ where: { id } });
    if (!track) {
      return res.status(404).json({ error: 'Track not found' });
    }

    const data: Record<string, unknown> = {};

    if (title !== undefined) {
      const cleanTitle = String(title).trim();
      const normalizedTitle = normalizeTitle(cleanTitle);
      if (!cleanTitle || !normalizedTitle) {
        return res.status(400).json({
          error: 'INVALID_TITLE',
          message: 'Track title cannot be empty.',
        });
      }
      data.title = cleanTitle;
      data.normalizedTitle = normalizedTitle;
    }

    if (artist !== undefined) {
      const cleanArtist = String(artist).trim();
      const normalizedArtist = normalizeArtist(cleanArtist);
      if (!cleanArtist || !normalizedArtist) {
        return res.status(400).json({
          error: 'INVALID_ARTIST',
          message: 'Track artist cannot be empty.',
        });
      }
      data.artist = cleanArtist;
      data.normalizedArtist = normalizedArtist;
    }

    if (album !== undefined) {
      data.album = optionalString(album);
    }

    if (duration !== undefined) {
      const parsedDuration = optionalNumber(duration);
      if (parsedDuration === null) {
        return res.status(400).json({
          error: 'INVALID_DURATION',
          message: 'Duration must be greater than zero.',
        });
      }
      data.duration = parsedDuration;
    }

    const optionalPatchFields: Record<string, unknown> = {
      albumArtist: albumArtist === undefined ? undefined : optionalString(albumArtist),
      movie: movie === undefined ? undefined : optionalString(movie),
      releaseYear: releaseYear === undefined ? undefined : optionalNumber(releaseYear),
      releaseDate: releaseDate === undefined ? undefined : parseDate(releaseDate),
      language: language === undefined ? undefined : optionalString(language),
      explicit: explicit === undefined ? undefined : optionalBoolean(explicit),
      composer: composer === undefined ? undefined : optionalString(composer),
      copyright: copyright === undefined ? undefined : optionalString(copyright),
      publisher: publisher === undefined ? undefined : optionalString(publisher),
      description: description === undefined ? undefined : optionalString(description),
      trackNumber: trackNumber === undefined ? undefined : optionalNumber(trackNumber),
      discNumber: discNumber === undefined ? undefined : optionalNumber(discNumber),
    };

    for (const [key, value] of Object.entries(optionalPatchFields)) {
      if (value !== undefined) data[key] = value;
    }

    if (thumbnailUrl !== undefined) {
      data.thumbnailUrl = optionalString(thumbnailUrl);
    }

    const taxonomyChanged = genres !== undefined || tags !== undefined;
    let finalGenres: string[] = [];
    let finalTags: string[] = [];

    if (taxonomyChanged) {
      const current = await prisma.track.findUnique({
        where: { id },
        include: {
          genres: { include: { genre: true } },
          tags: { include: { tag: true } },
        },
      });

      finalGenres = genres !== undefined
        ? parseList(genres)
        : (current?.genres || []).map((item: any) => item.genre.name);

      finalTags = tags !== undefined
        ? parseList(tags, true)
        : (current?.tags || []).map((item: any) => item.tag.name);
    }

    // Keep track metadata, artist relationships, and taxonomy changes atomic.
    // Artist synchronization may involve several DB queries, so use an explicit
    // interactive-transaction timeout rather than Prisma's short default.
    await prisma.$transaction(
      async (tx) => {
        const effectiveTrack = { ...track, ...data } as typeof track;
        const albumId = await upsertAlbumForTrack(tx, {
          name: effectiveTrack.album,
          albumArtist: effectiveTrack.albumArtist,
          trackArtist: effectiveTrack.artist,
          releaseYear: effectiveTrack.releaseYear,
          releaseDate: effectiveTrack.releaseDate,
          movie: effectiveTrack.movie,
          language: effectiveTrack.language,
          explicit: effectiveTrack.explicit,
          copyright: effectiveTrack.copyright,
          publisher: effectiveTrack.publisher,
          description: effectiveTrack.description,
          thumbnailUrl: effectiveTrack.thumbnailUrl,
          coverMimeType: effectiveTrack.coverMimeType,
          coverWidth: effectiveTrack.coverWidth,
          coverHeight: effectiveTrack.coverHeight,
        });
        data.albumId = albumId;

        await tx.track.update({
          where: { id },
          data,
        });

        if (artist !== undefined) {
          await syncTrackArtists(
            tx,
            id,
            String(artist).trim(),
          );
        }

        if (taxonomyChanged) {
          await syncTrackTaxonomy(
            tx,
            id,
            finalGenres,
            finalTags,
          );
        }
      },
      {
        maxWait: 10000,
        timeout: 20000,
      },
    );

    const finalTrack = await prisma.track.findUnique({
      where: { id },
      include: {
        musicFiles: true,
        sources: true,
        artists: {
          include: {
            artist: true,
          },
        },
        genres: { include: { genre: true } },
        tags: { include: { tag: true } },
      },
    });

    await invalidateTrackCache();
    await invalidateAllFavoritesCaches();

    return res.status(200).json({
      message: 'Track metadata updated successfully',
      track: finalTrack,
    });
  } catch (error: any) {
    console.error('Update track metadata error:', error);

    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return res.status(409).json({
        error: 'DUPLICATE_TRACK',
        message: 'This song is already in your library.',
      });
    }

    return res.status(500).json({
      error:
        error?.message ||
        'Internal server error updating track details',
    });
  }
}

/* ======================================================================
 * User-facing track routes: library, YouTube import, covers and playback.
 * ====================================================================== */


/* ============================================================
* YouTube import helpers
* ============================================================ */
function normalizeYouTubeTitle(value: string): string {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeYouTubeArtist(value: string): string {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9\s,&]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const MAX_YOUTUBE_IMPORT_BYTES = 100 * 1024 * 1024;
const YOUTUBE_DOWNLOAD_USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
let ytDlpImportAvailable: boolean | null = null;

class YouTubeImportError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 502,
  ) {
    super(message);
    this.name = 'YouTubeImportError';
  }
}

function getRawAudioExtension(mimeType: string | null): string {
  const normalized = String(mimeType || '').toLowerCase();
  if (normalized.includes('webm') || normalized.includes('opus')) return '.webm';
  if (normalized.includes('mpeg') || normalized.includes('mp3')) return '.mp3';
  if (normalized.includes('ogg')) return '.ogg';
  if (normalized.includes('mp4') || normalized.includes('m4a')) return '.m4a';
  return '.audio';
}

async function downloadStreamToFile(
  streamUrl: string,
  destinationPath: string,
): Promise<number> {
  const response = await fetch(streamUrl, {
    headers: {
      'User-Agent': YOUTUBE_DOWNLOAD_USER_AGENT,
      Accept: '*/*',
      'Accept-Encoding': 'identity',
    },
    signal: AbortSignal.timeout(120_000),
  });

  if (!response.ok || !response.body) {
    throw new YouTubeImportError(
      response.status === 403 || response.status === 429
        ? "This YouTube track can't be saved to your library right now because YouTube blocked the audio download. You can still play it directly."
        : `YouTube audio download failed (HTTP ${response.status}).`,
      response.status === 403 || response.status === 429 ? 422 : 502,
    );
  }

  const contentLength = Number(response.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_YOUTUBE_IMPORT_BYTES) {
    throw new YouTubeImportError(
      'This YouTube track is too large to import into your library.',
      413,
    );
  }

  let downloadedBytes = 0;
  const nodeReadable = Readable.fromWeb(
    response.body as import('node:stream/web').ReadableStream<Uint8Array>,
  );
  nodeReadable.on('data', (chunk: Buffer) => {
    downloadedBytes += chunk.length;
    if (downloadedBytes > MAX_YOUTUBE_IMPORT_BYTES) {
      nodeReadable.destroy(
        new YouTubeImportError(
          'This YouTube track is too large to import into your library.',
          413,
        ),
      );
    }
  });

  await pipeline(nodeReadable, fs.createWriteStream(destinationPath));

  if (downloadedBytes === 0) {
    throw new YouTubeImportError('YouTube returned an empty audio stream.', 502);
  }

  return downloadedBytes;
}

async function transcodeToMp3(inputPath: string, outputPath: string): Promise<void> {
  const ffmpegPath = process.env.FFMPEG_PATH || 'ffmpeg';
  try {
    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-i',
        inputPath,
        '-vn',
        '-acodec',
        'libmp3lame',
        '-q:a',
        '0',
        outputPath,
      ],
      {
        maxBuffer: 10 * 1024 * 1024,
      },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      throw new YouTubeImportError(
        'Audio conversion is currently unavailable on the server.',
        503,
      );
    }
    throw error;
  }
}

async function downloadYouTubeAudio(youtubeId: string, outputPath: string): Promise<string> {
  const youtubeUrl = `https://www.youtube.com/watch?v=${youtubeId}`;
  const outputTemplate = outputPath.replace(/\.mp3$/i, '.%(ext)s');
  const ytDlpCommand = process.env.YTDLP_COMMAND || 'yt-dlp';

  if (ytDlpImportAvailable !== false) {
    try {
      await execFileAsync(ytDlpCommand, [
        '--js-runtimes',
        'node',
        '--no-playlist',
        '--no-warnings',
        '--extract-audio',
        '--audio-format',
        'mp3',
        '--audio-quality',
        '0',
        '--output',
        outputTemplate,
        youtubeUrl,
      ], {
        maxBuffer: 10 * 1024 * 1024,
      });
      ytDlpImportAvailable = true;
      if (fs.existsSync(outputPath)) {
        return outputPath;
      }
      throw new Error('yt-dlp completed but the MP3 file was not created.');
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        ytDlpImportAvailable = false;
        console.warn('[YouTube Import] yt-dlp not installed; falling back to youtubei.js + ffmpeg.');
      } else {
        throw error;
      }
    }
  }

  const stream = await resolveYouTubeAudio(youtubeId, 'high');
  if (!stream?.url) {
    throw new YouTubeImportError(
      'Unable to resolve a downloadable audio stream for this YouTube video.',
      502,
    );
  }

  const rawExt = getRawAudioExtension(stream.mimeType);
  const rawTempPath = outputPath.replace(/\.mp3$/i, `.raw${rawExt}`);
  try {
    console.log(`[YouTube Import] Fallback downloading ${youtubeId} via ${stream.source}`);
    const bytes = await downloadStreamToFile(stream.url, rawTempPath);
    console.log(`[YouTube Import] Fallback downloaded ${bytes} bytes (${stream.mimeType || 'unknown'})`);

    if (rawExt === '.mp3') {
      fs.renameSync(rawTempPath, outputPath);
    } else {
      await transcodeToMp3(rawTempPath, outputPath);
    }
  } finally {
    if (fs.existsSync(rawTempPath)) {
      try {
        fs.unlinkSync(rawTempPath);
      } catch (cleanupError) {
        console.warn('[YouTube Import] Failed to remove temporary raw audio:', cleanupError);
      }
    }
  }

  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size === 0) {
    throw new YouTubeImportError('Audio conversion failed to produce an MP3 file.', 502);
  }
  return outputPath;
}

async function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => {
      hash.update(chunk);
    });
    stream.on('end', () => {
      resolve(hash.digest('hex'));
    });
  });
}

function getSafeTrackTitle(title: string): string {
  return title
    .replace(/[\\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180) || 'YouTube Track';
}

export async function getTracks(req: Request, res: Response) {
  try {
    const cachedTracks = await redisService.getJson<any[]>(redisKeys.tracksAll);
    if (cachedTracks) {
      return res
        .status(200)
        .json(cachedTracks);
    }
    const tracks = await prisma.track.findMany({
      where: {
        musicFiles: {
          some: {},
        },
      },
      orderBy: {
        title: 'asc',
      },
      include: { albumRecord: true },
    });
    await redisService.setJson(redisKeys.tracksAll, tracks, redisTtl.tracks);
    return res
      .status(200)
      .json(tracks);
  }
  catch (error) {
    console.error('Fetch tracks error:', error);
    return res
      .status(500)
      .json({
        error: 'Internal server error fetching tracks',
      });
  }
}

export async function getUserLibrary(req: Request, res: Response) {
  try {
    const userId = req.user!.id;
    const userTracks = await prisma.userTrack.findMany({
      where: {
        userId,
        track: {
          OR: [
            {
              musicFiles: {
                some: {},
              },
            },
            {
              sources: {
                some: {
                  provider: 'youtube',
                },
              },
            },
          ],
        },
      },
      include: {
        track: {
          include: {
            albumRecord: true,
            musicFiles: true,
            sources: true,
            artists: {
              include: {
                artist: true,
              },
            },
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
    /*
    * Return Track objects directly so the existing frontend
    * Library can consume the response without needing to know
    * about the UserTrack junction table.
    */
    const tracks = userTracks.map((userTrack) => userTrack.track);
    return res
      .status(200)
      .json(tracks);
  }
  catch (error) {
    console.error('Fetch user library error:', error);
    return res
      .status(500)
      .json({
        error: 'Internal server error fetching your library',
      });
  }
}

const albumTrackInclude = {
  albumRecord: {
    select: {
      id: true,
      name: true,
      albumArtist: true,
      type: true,
      releaseYear: true,
      releaseDate: true,
      thumbnailUrl: true,
    },
  },
  musicFiles: {
    select: {
      id: true,
      fileName: true,
      mimeType: true,
    },
  },
  sources: {
    select: {
      id: true,
      provider: true,
      sourceId: true,
      sourceUrl: true,
    },
  },
  artists: {
    select: {
      artistId: true,
      role: true,
      position: true,
      artist: {
        select: {
          id: true,
          name: true,
          normalizedName: true,
          slug: true,
          coverUrl: true,
        },
      },
    },
    orderBy: { position: 'asc' },
  },
} satisfies Prisma.TrackInclude;

function albumWhere(albumKey: string, artistId?: string, albumArtist?: string, releaseYear?: number): Prisma.TrackWhereInput {
  const artistFilters: Prisma.TrackWhereInput[] = [];
  if (artistId) artistFilters.push({ artists: { some: { artistId } } });
  if (albumArtist) {
    artistFilters.push(
      { albumArtist: { equals: albumArtist, mode: 'insensitive' } },
      { albumArtist: null, artist: { equals: albumArtist, mode: 'insensitive' } },
    );
  }
  return {
    album: { equals: albumKey, mode: 'insensitive' },
    musicFiles: { some: {} },
    ...(artistFilters.length && releaseYear ? {
      AND: [
        { OR: artistFilters },
        { OR: [{ releaseYear }, { releaseYear: null }] },
      ]
    } : artistFilters.length ? { OR: artistFilters } : {}),
    ...(!artistFilters.length && releaseYear ? { OR: [{ releaseYear }, { releaseYear: null }] } : {}),
  };
}

/**
 * Catalog album lookup. New navigation uses the stable Album.id carried in
 * router state; legacy title and artist query links remain supported.
 */
export async function getAlbumByKey(req: Request, res: Response) {
  try {
    const userId = req.user!.id;
    const visibleTracks = playableTrackWhere(userId);
    const albumKey = String(req.params.albumKey || '').trim();
    const queryValidation = parseAlbumLookupQuery(req.query);
    if (!queryValidation.valid) {
      return res.status(400).json({
        error: 'INVALID_QUERY',
        message: queryValidation.message,
        requestId: res.getHeader('X-Request-ID'),
      });
    }

    const { albumId, artistId, albumArtist, releaseYear } =
      queryValidation.value;
    if (!albumKey || albumKey.length > 256) {
      return res.status(400).json({
        error: 'INVALID_ALBUM_NAME',
        message: 'Album name must be between 1 and 256 characters.',
        requestId: res.getHeader('X-Request-ID'),
      });
    }

    const cacheVariant = [
      normalizeAlbumIdentityPart(albumKey),
      albumId || '',
      artistId || '',
      albumArtist ? normalizeAlbumIdentityPart(albumArtist) : '',
      releaseYear || '',
    ].join('|');
    const cacheKey = redisKeys.albumDetail(userId, cacheVariant);
    const cached = await redisService.getJson<{ album: Record<string, unknown> }>(cacheKey);
    if (cached?.album) {
      return res.json(cached);
    }

    if (albumId) {
      const albumRecord = await prisma.album.findUnique({
        where: { id: albumId },
        include: {
          tracks: {
            where: visibleTracks,
            include: albumTrackInclude,
            orderBy: [{ discNumber: 'asc' }, { trackNumber: 'asc' }, { title: 'asc' }],
          },
        },
      });
      if (!albumRecord
        || albumRecord.normalizedName !== normalizeAlbumIdentityPart(albumKey)) {
        return res.status(404).json({ error: 'Album not found.' });
      }
      let detailTracks = albumRecord.tracks;
      let detailAlbumArtist = albumRecord.albumArtist;

      // Older imports created multiple Album rows per soundtrack when tracks
      // had inconsistent albumArtist strings or publisher/copyright casing.
      // Only run this fallback when a canonical album looks truncated (<= 1 track).
      if (detailTracks.length <= 1 && albumRecord.releaseYear && (albumRecord.publisher?.trim() || albumRecord.copyright?.trim())) {
        const metadataFilters: Prisma.TrackWhereInput[] = [];
        if (albumRecord.publisher?.trim()) {
          metadataFilters.push({ publisher: { equals: albumRecord.publisher.trim(), mode: 'insensitive' } });
        }
        if (albumRecord.copyright?.trim()) {
          metadataFilters.push({ copyright: { equals: albumRecord.copyright.trim(), mode: 'insensitive' } });
        }
        const siblingTracks = await prisma.track.findMany({
          where: {
            album: { equals: albumRecord.name, mode: 'insensitive' },
            releaseYear: albumRecord.releaseYear,
            AND: [visibleTracks, ...metadataFilters],
          },
          include: albumTrackInclude,
          orderBy: [{ discNumber: 'asc' }, { trackNumber: 'asc' }, { title: 'asc' }],
        });
        const performers = new Set(
          siblingTracks.map((track) => normalizeAlbumIdentityPart(track.normalizedArtist)),
        );
        if (siblingTracks.length > detailTracks.length && performers.size > 1) {
          detailTracks = siblingTracks;
          detailAlbumArtist = 'Various Artists';
        }
      }
      if (!detailTracks.length) return res.status(404).json({ error: 'Album not found.' });
      const payload = {
        album: {
          id: albumRecord.id,
          name: albumRecord.name,
          albumArtist: detailAlbumArtist,
          type: albumRecord.type,
          releaseYear: albumRecord.releaseYear,
          releaseDate: albumRecord.releaseDate,
          thumbnailUrl: albumRecord.thumbnailUrl,
          tracks: detailTracks,
        },
      };
      await redisService.setJson(cacheKey, payload, redisTtl.albums);
      return res.json(payload);
    }

    let effectiveAlbumArtist = albumArtist;
    if (!effectiveAlbumArtist && artistId) {
      const seedTrack = await prisma.track.findFirst({
        where: {
          album: { equals: albumKey, mode: 'insensitive' },
          artists: { some: { artistId } },
          AND: [visibleTracks],
          ...(releaseYear ? { OR: [{ releaseYear }, { releaseYear: null }] } : {}),
        },
        select: { albumArtist: true, albumId: true },
      });
      if (seedTrack?.albumId) {
        const albumRecord = await prisma.album.findUnique({
          where: { id: seedTrack.albumId },
          include: {
            tracks: {
              where: visibleTracks,
              include: albumTrackInclude,
              orderBy: [{ discNumber: 'asc' }, { trackNumber: 'asc' }, { title: 'asc' }],
            },
          },
        });
        if (albumRecord?.tracks.length) {
          const payload = {
            album: {
              id: albumRecord.id,
              name: albumRecord.name,
              albumArtist: albumRecord.albumArtist,
              type: albumRecord.type,
              releaseYear: albumRecord.releaseYear,
              releaseDate: albumRecord.releaseDate,
              thumbnailUrl: albumRecord.thumbnailUrl,
              tracks: albumRecord.tracks,
            },
          };
          await redisService.setJson(cacheKey, payload, redisTtl.albums);
          return res.json(payload);
        }
      }
      effectiveAlbumArtist = seedTrack?.albumArtist?.trim() || undefined;
    }
    let tracks = await prisma.track.findMany({
      // An artist id identifies a matching album track. Once that track
      // supplies the album artist, fetch the entire playable album so
      // compilations are not truncated to tracks by just one artist.
      where: { AND: [visibleTracks, effectiveAlbumArtist
        ? albumWhere(albumKey, undefined, effectiveAlbumArtist, releaseYear)
        : albumWhere(albumKey, artistId, undefined, releaseYear)] },
      include: albumTrackInclude,
      orderBy: [{ discNumber: 'asc' }, { trackNumber: 'asc' }, { title: 'asc' }],
    });
    // Some legacy imports predate Artist relationships. The album itself
    // is still valid, so an artist query parameter must not turn it into
    // a false 404.
    if (!tracks.length && albumArtist) {
      tracks = await prisma.track.findMany({
        where: { AND: [visibleTracks, albumWhere(albumKey, undefined, effectiveAlbumArtist)] },
        include: albumTrackInclude,
        orderBy: [{ discNumber: 'asc' }, { trackNumber: 'asc' }, { title: 'asc' }],
      });
    }
    if (!tracks.length) return res.status(404).json({ error: 'Album not found.' });
    const firstAlbumRecord = tracks.find((t) => t.albumRecord)?.albumRecord;
    const distinctArtists = new Set(tracks.map((t) => normalizeAlbumIdentityPart(t.normalizedArtist)));
    const payload = {
      album: {
        ...(firstAlbumRecord ? {
          id: firstAlbumRecord.id,
          type: firstAlbumRecord.type,
          releaseYear: firstAlbumRecord.releaseYear,
          releaseDate: firstAlbumRecord.releaseDate,
          thumbnailUrl: firstAlbumRecord.thumbnailUrl,
          albumArtist: distinctArtists.size > 1 && !firstAlbumRecord.albumArtist ? 'Various Artists' : firstAlbumRecord.albumArtist,
        } : {}),
        name: firstAlbumRecord?.name || tracks[0].album || albumKey,
        tracks,
      },
    };
    await redisService.setJson(cacheKey, payload, redisTtl.albums);
    return res.json(payload);
  } catch (error) {
    if (isDatabaseUnavailable(error)) {
      console.warn('Fetch album temporarily unavailable: database connection failed.');
      return res.status(503).json({ error: 'Album service is temporarily unavailable. Please retry shortly.' });
    }
    console.error('Fetch album error:', error);
    return res.status(500).json({ error: 'Unable to load album.' });
  }
}

/** Add every currently playable catalog track in an album to the caller's library. */
export async function saveAlbumToLibrary(req: Request, res: Response) {
  try {
    const visibleTracks = playableTrackWhere(req.user!.id);
    const albumKey = String(req.params.albumKey || '').trim();
    const queryValidation = parseAlbumLookupQuery(req.query);
    if (!queryValidation.valid) {
      return res.status(400).json({
        error: 'INVALID_QUERY',
        message: queryValidation.message,
        requestId: res.getHeader('X-Request-ID'),
      });
    }

    const { albumId, artistId } = queryValidation.value;
    if (!albumKey || albumKey.length > 256) {
      return res.status(400).json({
        error: 'INVALID_ALBUM_NAME',
        message: 'Album name must be between 1 and 256 characters.',
        requestId: res.getHeader('X-Request-ID'),
      });
    }
    let tracks = albumId
      ? await prisma.track.findMany({
        where: { AND: [visibleTracks, { albumId }] },
        include: albumTrackInclude,
        orderBy: [{ discNumber: 'asc' }, { trackNumber: 'asc' }, { title: 'asc' }],
      })
      : await prisma.track.findMany({
        where: { AND: [visibleTracks, albumWhere(albumKey, artistId)] },
        include: albumTrackInclude,
        orderBy: [{ discNumber: 'asc' }, { trackNumber: 'asc' }, { title: 'asc' }],
      });
    if (!tracks.length && artistId && !albumId) {
      tracks = await prisma.track.findMany({
        where: { AND: [visibleTracks, albumWhere(albumKey)] },
        include: albumTrackInclude,
        orderBy: [{ discNumber: 'asc' }, { trackNumber: 'asc' }, { title: 'asc' }],
      });
    }
    if (!tracks.length) return res.status(404).json({ error: 'Playable album not found.' });
    const userId = req.user!.id;
    await prisma.userTrack.createMany({
      data: tracks.map((track) => ({ userId, trackId: track.id })),
      skipDuplicates: true,
    });
    await invalidateUserRecommendationsCache(userId);
    return res.json({ saved: true, tracks, addedCount: tracks.length });
  } catch (error) {
    console.error('Save album to library error:', error);
    return res.status(500).json({ error: 'Unable to save album to your library.' });
  }
}

export async function searchTracks(req: Request, res: Response) {
  try {
    const rawQuery = req.query.q;
    if (rawQuery === undefined) {
      return res
        .status(200)
        .json([]);
    }
    if (typeof rawQuery !== 'string' || rawQuery.length > 200) {
      return res.status(400).json({
        error: 'INVALID_QUERY',
        message: 'q must be a single string no longer than 200 characters.',
        requestId: res.getHeader('X-Request-ID'),
      });
    }

    const source = req.query.source;
    if (
      source !== undefined &&
      source !== 'library' &&
      source !== 'youtube'
    ) {
      return res.status(400).json({
        error: 'INVALID_QUERY',
        message: 'source must be library or youtube.',
        requestId: res.getHeader('X-Request-ID'),
      });
    }

    const query = rawQuery.trim();
    if (!query) {
      return res.status(200).json([]);
    }

    const cleanQuery = query
      .trim()
      .toLowerCase();
    /*
    * ========================================================
    * YouTube search
    * ========================================================
    *
    * IMPORTANT:
    *
    * There is intentionally NO:
    *
    * process.env.YOUTUBE_API_KEY
    *
    * check here.
    *
    * youtubeService.searchVideos() is responsible for
    * performing the keyless YouTube search.
    */
    if (source === 'youtube') {
      try {
        const rawPage = req.query.page;
        const page =
          typeof rawPage === 'string' && /^\d+$/.test(rawPage)
            ? Math.min(Number(rawPage), 20)
            : 0;
        const results = await youtubeService.searchVideos(query, 20, page);
        return res
          .status(200)
          .json(results);
      }
      catch (error) {
        console.error('YouTube search error:', error);
        return res
          .status(502)
          .json({
            error: error instanceof Error
              ? error.message
              : 'YouTube search failed',
          });
      }
    }
    /*
    * ========================================================
    * Library search (songs, albums, artists)
    * ========================================================
    */
    const includeMeta =
      req.query.includeMeta === '1' || req.query.includeMeta === 'true';

    const trackSearchPromise = prisma.track.findMany({
      where: {
        status: 'ACTIVE',
        musicFiles: {
          some: {},
        },
        OR: [
          { normalizedTitle: { contains: cleanQuery } },
          { normalizedArtist: { contains: cleanQuery } },
          { title: { contains: query, mode: 'insensitive' } },
          { artist: { contains: query, mode: 'insensitive' } },
          { album: { contains: query, mode: 'insensitive' } },
          { albumArtist: { contains: query, mode: 'insensitive' } },
          { movie: { contains: query, mode: 'insensitive' } },
          { albumRecord: { is: { normalizedName: { contains: cleanQuery } } } },
          {
            artists: {
              some: {
                artist: {
                  OR: [
                    { normalizedName: { contains: cleanQuery } },
                    { name: { contains: query, mode: 'insensitive' } },
                  ],
                },
              },
            },
          },
        ],
      },
      take: 24,
      orderBy: [{ popularityScore: 'desc' }, { title: 'asc' }],
      include: {
        albumRecord: {
          select: {
            id: true,
            name: true,
            albumArtist: true,
            type: true,
            releaseYear: true,
            releaseDate: true,
            thumbnailUrl: true,
          },
        },
        artists: {
          select: {
            artistId: true,
            role: true,
            position: true,
            artist: {
              select: {
                id: true,
                name: true,
                normalizedName: true,
                slug: true,
                coverUrl: true,
              },
            },
          },
          orderBy: { position: 'asc' },
        },
      },
    });

    if (!includeMeta) {
      const tracks = await trackSearchPromise;
      return res.status(200).json(tracks);
    }

    const [tracks, albums, artists] = await Promise.all([
      trackSearchPromise,
      prisma.album.findMany({
        where: {
          status: 'PUBLISHED',
          tracks: {
            some: {
              status: 'ACTIVE',
              musicFiles: { some: {} },
            },
          },
          OR: [
            { normalizedName: { contains: cleanQuery } },
            { name: { contains: query, mode: 'insensitive' } },
            { normalizedAlbumArtist: { contains: cleanQuery } },
            { albumArtist: { contains: query, mode: 'insensitive' } },
            { movie: { contains: query, mode: 'insensitive' } },
          ],
        },
        take: 10,
        orderBy: [{ releaseYear: 'desc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          albumArtist: true,
          type: true,
          releaseYear: true,
          releaseDate: true,
          thumbnailUrl: true,
          _count: {
            select: {
              tracks: {
                where: {
                  status: 'ACTIVE',
                  musicFiles: { some: {} },
                },
              },
            },
          },
        },
      }),
      prisma.artist.findMany({
        where: {
          status: 'PUBLISHED',
          OR: [
            { normalizedName: { contains: cleanQuery } },
            { name: { contains: query, mode: 'insensitive' } },
          ],
        },
        take: 10,
        orderBy: [{ verified: 'desc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          normalizedName: true,
          slug: true,
          coverUrl: true,
          verified: true,
        },
      }),
    ]);

    return res.status(200).json({ tracks, albums, artists });
  }
  catch (error) {
    console.error('Search tracks error:', error);
    return res
      .status(500)
      .json({
        error: 'Internal server error searching tracks',
      });
  }
}

export async function saveYouTubeTrack(req: Request, res: Response) {
  let tempAudioPath: string | null = null;
  let uploadedAudioNodeId: string | null = null;
  let createdTrackId: string | null = null;
  let createdTrack = false;
  let importPersisted = false;
  try {
    const userId = req.user!.id;
    const youtubeId = String(req.body?.youtubeId ||
      '').trim();
    /* ======================================================
    * 1. Validate YouTube ID
    * ====================================================== */
    if (!youtubeId) {
      return res
        .status(400)
        .json({
          error: 'YouTube video ID is required',
        });
    }
    if (!/^[A-Za-z0-9\_-]{11}$/.test(youtubeId)) {
      return res
        .status(400)
        .json({
          error: 'Invalid YouTube video ID',
        });
    }
    /* ======================================================
    * 2. Check existing YouTube source
    * ====================================================== */
    const existingSource = await prisma.trackSource.findUnique({
      where: {
        provider_sourceId: {
          provider: 'youtube',
          sourceId: youtubeId,
        },
      },
      include: {
        track: {
          include: {
            musicFiles: true,
            sources: true,
            artists: {
              include: {
                artist: true,
              },
            },
          },
        },
      },
    });
    /*
    * Already imported completely.
    *
    * Do not download again.
    */
    const hintTitle =
      typeof req.body?.title === 'string' &&
      req.body.title.trim() &&
      req.body.title.trim() !== 'Untitled video'
        ? req.body.title.trim().slice(0, 180)
        : '';
    const hintArtist =
      typeof req.body?.artist === 'string' &&
      req.body.artist.trim() &&
      req.body.artist.trim().toLowerCase() !== 'unknown artist'
        ? req.body.artist.trim().slice(0, 120)
        : '';
    const rawHintDuration = Number(req.body?.duration);
    const hintDuration =
      Number.isFinite(rawHintDuration) &&
      rawHintDuration > 0 &&
      rawHintDuration <= 86400
        ? Math.round(rawHintDuration)
        : 0;
    const hintThumbnailUrl =
      typeof req.body?.thumbnailUrl === 'string' &&
      req.body.thumbnailUrl.trim().startsWith('https://')
        ? req.body.thumbnailUrl.trim().slice(0, 500)
        : '';

    if (existingSource?.track) {
      let track = existingSource.track;
      const linkedOnly = !track.musicFiles?.length;
      const hasStaleMeta =
        !track.title ||
        track.title === 'Untitled video' ||
        !track.artist ||
        track.artist.toLowerCase() === 'unknown artist' ||
        !track.thumbnailUrl ||
        (!track.duration && hintDuration > 0);

      if (hasStaleMeta) {
        try {
          const freshMeta = await youtubeService.getVideoMetadata(youtubeId);
          const nextTitle =
            (freshMeta?.title && freshMeta.title !== 'Untitled video'
              ? freshMeta.title
              : '') ||
            hintTitle ||
            track.title;
          const nextArtist =
            (freshMeta?.channelTitle &&
            freshMeta.channelTitle.toLowerCase() !== 'unknown artist'
              ? freshMeta.channelTitle
              : '') ||
            hintArtist ||
            track.artist;
          const nextDuration =
            Math.max(0, Math.round(Number(freshMeta?.duration) || 0)) ||
            track.duration ||
            hintDuration;
          const nextThumb =
            freshMeta?.thumbnailUrl ||
            hintThumbnailUrl ||
            track.thumbnailUrl ||
            null;

          if (
            nextTitle !== track.title ||
            nextArtist !== track.artist ||
            nextDuration !== track.duration ||
            nextThumb !== track.thumbnailUrl
          ) {
            const nextNormTitle = normalizeYouTubeTitle(nextTitle) || track.normalizedTitle;
            const nextNormArtist = normalizeYouTubeArtist(nextArtist) || track.normalizedArtist;
            await prisma.track.update({
              where: { id: track.id },
              data: {
                title: nextTitle,
                normalizedTitle: nextNormTitle,
                artist: nextArtist,
                normalizedArtist: nextNormArtist,
                duration: nextDuration,
                thumbnailUrl: nextThumb,
              },
            });

            if (nextArtist && nextArtist.toLowerCase() !== 'unknown artist' && nextNormArtist) {
              const healedArtistId = crypto.randomUUID();
              const healedArtist = await prisma.artist.upsert({
                where: { normalizedName: nextNormArtist },
                create: {
                  id: healedArtistId,
                  name: nextArtist,
                  normalizedName: nextNormArtist,
                  slug: createArtistSlug(nextArtist, healedArtistId),
                },
                update: {},
              });
              await prisma.trackArtist.deleteMany({
                where: {
                  trackId: track.id,
                  artist: { normalizedName: 'unknown artist' },
                },
              });
              await prisma.trackArtist.upsert({
                where: {
                  trackId_artistId: {
                    trackId: track.id,
                    artistId: healedArtist.id,
                  },
                },
                create: {
                  trackId: track.id,
                  artistId: healedArtist.id,
                },
                update: {},
              });
            }

            const refreshed = await prisma.track.findUnique({
              where: { id: track.id },
              include: {
                musicFiles: true,
                sources: true,
                artists: { include: { artist: true } },
              },
            });
            if (refreshed) {
              track = refreshed;
            }
          }
        } catch (refreshError) {
          console.warn('[YouTube Import] Metadata refresh skipped:', refreshError);
        }
      }

      const userTrack = await prisma.userTrack.upsert({
        where: {
          userId_trackId: {
            userId,
            trackId: track.id,
          },
        },
        create: {
          userId,
          trackId: track.id,
        },
        update: {},
      });
      return res
        .status(200)
        .json({
          message: linkedOnly
            ? 'Track saved to your library (streams via YouTube)'
            : 'Track saved to your library',
          saved: true,
          existing: true,
          linkedOnly,
          youtubeId,
          userTrack,
          track,
        });
    }
    /* ======================================================
    * 3. Get YouTube metadata
    * ====================================================== */
    const metadata = await youtubeService.getVideoMetadata(youtubeId);
    if (!metadata) {
      return res
        .status(404)
        .json({
          error: 'Unable to retrieve YouTube video metadata',
        });
    }
    const serverTitle = String(metadata.title || '').trim();
    const serverArtist = String(metadata.channelTitle || '').trim();
    const title =
      (serverTitle && serverTitle !== 'Untitled video' ? serverTitle : '') ||
      hintTitle ||
      serverTitle ||
      'Untitled YouTube Track';
    const artist =
      (serverArtist && serverArtist.toLowerCase() !== 'unknown artist'
        ? serverArtist
        : '') ||
      hintArtist ||
      serverArtist ||
      'Unknown Artist';
    const normalizedTitle = normalizeYouTubeTitle(title);
    const normalizedArtist = normalizeYouTubeArtist(artist);
    if (!normalizedTitle ||
      !normalizedArtist) {
      return res
        .status(422)
        .json({
          error: 'YouTube metadata does not contain a usable title and artist.',
        });
    }
    const duration =
      Math.max(0, Math.round(Number(metadata.duration) || 0)) ||
      hintDuration;
    const resolvedThumbnailUrl =
      metadata.thumbnailUrl ||
      hintThumbnailUrl ||
      `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`;
    const sourceUrl = `https://www.youtube.com/watch?v=${youtubeId}`;
    /* ======================================================
    * 4. Create temporary directory
    * ====================================================== */
    const tempDir = path.join(process.cwd(), 'tmp', 'youtube-imports');
    fs.mkdirSync(tempDir, {
      recursive: true,
    });
    const tempBase = `youtube-${youtubeId}-${Date.now()}`;
    tempAudioPath =
      path.join(tempDir, `${tempBase}.mp3`);
    /* ======================================================
    * 5. Download YouTube audio
    * ====================================================== */
    console.log(`[YouTube Import] Downloading ${youtubeId}`);
    try {
      await downloadYouTubeAudio(youtubeId, tempAudioPath);
    } catch (downloadError) {
      const isBotOrBlocked =
        (downloadError instanceof YouTubeStreamError &&
          downloadError.code === 'YOUTUBE_BOT_CHECK') ||
        (downloadError instanceof YouTubeImportError &&
          downloadError.statusCode === 422);

      if (!isBotOrBlocked) {
        throw downloadError;
      }

      console.warn(
        `[YouTube Import] Direct audio download blocked for ${youtubeId}; saving as YouTube-linked library track.`,
      );

      const linkedTrackId = crypto.randomUUID();
      createdTrackId = linkedTrackId;
      createdTrack = true;

      await prisma.track.create({
        data: {
          id: linkedTrackId,
          ownerId: userId,
          title,
          normalizedTitle,
          artist,
          normalizedArtist,
          album: 'Single',
          albumId: null,
          duration,
          thumbnailUrl: resolvedThumbnailUrl,
        },
      });

      await prisma.trackSource.upsert({
        where: {
          provider_sourceId: {
            provider: 'youtube',
            sourceId: youtubeId,
          },
        },
        create: {
          trackId: linkedTrackId,
          provider: 'youtube',
          sourceId: youtubeId,
          sourceUrl,
        },
        update: {
          trackId: linkedTrackId,
          sourceUrl,
        },
      });

      const linkedArtistId = crypto.randomUUID();
      const linkedArtist = await prisma.artist.upsert({
        where: {
          normalizedName: normalizedArtist,
        },
        create: {
          id: linkedArtistId,
          name: artist,
          normalizedName: normalizedArtist,
          slug: createArtistSlug(artist, linkedArtistId),
        },
        update: {},
      });

      await prisma.trackArtist.upsert({
        where: {
          trackId_artistId: {
            trackId: linkedTrackId,
            artistId: linkedArtist.id,
          },
        },
        create: {
          trackId: linkedTrackId,
          artistId: linkedArtist.id,
        },
        update: {},
      });

      const userTrack = await prisma.userTrack.upsert({
        where: {
          userId_trackId: {
            userId,
            trackId: linkedTrackId,
          },
        },
        create: {
          userId,
          trackId: linkedTrackId,
        },
        update: {},
      });

      importPersisted = true;

      const linkedTrack = await prisma.track.findUnique({
        where: { id: linkedTrackId },
        include: {
          musicFiles: true,
          sources: true,
          artists: {
            include: {
              artist: true,
            },
          },
        },
      });

      await invalidateUserRecommendationsCache(userId);
      return res.status(201).json({
        message: 'Track saved to your library (streams via YouTube)',
        saved: true,
        existing: false,
        deduplicated: false,
        linkedOnly: true,
        youtubeId,
        userTrack,
        track: linkedTrack,
      });
    }
    const fileStats = fs.statSync(tempAudioPath);
    console.log(`[YouTube Import] Downloaded ${fileStats.size} bytes`);
    /* ======================================================
    * 6. Calculate SHA-256
    * ====================================================== */
    const audioHash = await sha256File(tempAudioPath);
    console.log(`[YouTube Import] SHA-256: ${audioHash}`);
    /* ======================================================
    * 7. Audio-level duplicate check
    * ====================================================== */
    const existingMusicFile = await prisma.musicFile.findUnique({
      where: {
        audioHash,
      },
      include: {
        track: {
          include: {
            musicFiles: true,
            sources: true,
            artists: {
              include: {
                artist: true,
              },
            },
          },
        },
      },
    });
    if (existingMusicFile) {
      const track = existingMusicFile.track;
      console.log(`[YouTube Import] Audio duplicate found: ${track.id}`);
      await prisma.trackSource.upsert({
        where: {
          provider_sourceId: {
            provider: 'youtube',
            sourceId: youtubeId,
          },
        },
        create: {
          trackId: track.id,
          provider: 'youtube',
          sourceId: youtubeId,
          sourceUrl,
        },
        update: {
          trackId: track.id,
          sourceUrl,
        },
      });
      const userTrack = await prisma.userTrack.upsert({
        where: {
          userId_trackId: {
            userId,
            trackId: track.id,
          },
        },
        create: {
          userId,
          trackId: track.id,
        },
        update: {},
      });
      return res
        .status(200)
        .json({
          message: 'Matching audio already exists and was saved to your library',
          saved: true,
          existing: true,
          deduplicated: true,
          youtubeId,
          userTrack,
          track,
        });
    }
    /* ======================================================
    * 8. Metadata duplicate check
    * ====================================================== */
    const existingTrack = await prisma.track.findFirst({
      where: {
        normalizedTitle,
        normalizedArtist,
        // Only treat a track as a metadata duplicate when it is playable.
        // The schema now allows multiple tracks with the same title/artist.
        musicFiles: {
          some: {},
        },
      },
      // When multiple playable matches exist, choose the oldest existing
      // record consistently rather than relying on an unspecified row order.
      orderBy: {
        createdAt: 'asc',
      },
      include: {
        musicFiles: true,
        sources: true,
        artists: {
          include: {
            artist: true,
          },
        },
      },
    });
    /*
    * Same title + artist and already playable.
    */
    if (existingTrack?.musicFiles
      ?.length) {
      const track = existingTrack;
      console.log(`[YouTube Import] Metadata duplicate found: ${track.id}`);
      await prisma.trackSource.upsert({
        where: {
          provider_sourceId: {
            provider: 'youtube',
            sourceId: youtubeId,
          },
        },
        create: {
          trackId: track.id,
          provider: 'youtube',
          sourceId: youtubeId,
          sourceUrl,
        },
        update: {
          trackId: track.id,
          sourceUrl,
        },
      });
      const userTrack = await prisma.userTrack.upsert({
        where: {
          userId_trackId: {
            userId,
            trackId: track.id,
          },
        },
        create: {
          userId,
          trackId: track.id,
        },
        update: {},
      });
      return res
        .status(200)
        .json({
          message: 'Matching track already exists and was saved to your library',
          saved: true,
          existing: true,
          deduplicated: true,
          youtubeId,
          userTrack,
          track,
        });
    }
    /* ======================================================
    * 9. Create Track
    * ====================================================== */
    /*
    * Generate the Prisma Track ID ourselves.
    *
    * This lets us create:
    *
    * Music/
    *   track\_<trackId>/
    *
    * in MEGA before the MusicFile row exists.
    */
    const trackId = existingTrack?.id ||
      crypto.randomUUID();
    createdTrackId =
      trackId;
    createdTrack =
      !existingTrack;
    if (!existingTrack) {
      await prisma.track.create({
        data: {
          id: trackId,
          ownerId: userId,
          title,
          normalizedTitle,
          artist,
          normalizedArtist,
          album: 'Single',
          albumId: null,
          duration,
          thumbnailUrl: resolvedThumbnailUrl,
        },
      });
    }
    /* ======================================================
    * 10. Connect MEGA
    * ====================================================== */
    await megaService.connect();
    /* ======================================================
    * 11. Get/Create Music folder
    * ====================================================== */
    const musicFolder = await megaService.getOrCreateFolder('Music');
    /* ======================================================
    * 12. Get/Create Track folder
    * ====================================================== */
    const trackFolder = await megaService.getOrCreateFolder(`track\_${trackId}`, musicFolder);
    /* ======================================================
    * 13. Upload MP3 to MEGA
    * ====================================================== */
    const fileName = `${getSafeTrackTitle(title)}.mp3`;
    console.log(`[YouTube Import] Uploading ${fileName} to MEGA`);
    const uploadedAudio = await getStorageAdapter('MEGA').putObject({
      localPath: tempAudioPath,
      key: `Music/track_${trackId}/${fileName}`,
    });
    uploadedAudioNodeId = uploadedAudio.key;
    console.log(`[YouTube Import] MEGA node: ${uploadedAudioNodeId}`);
    /* ======================================================
    * 14. Create MusicFile
    * ====================================================== */
    /* ======================================================
    * 15. Create/Update TrackSource
    * ====================================================== */
    await prisma.trackSource.upsert({
      where: {
        provider_sourceId: {
          provider: 'youtube',
          sourceId: youtubeId,
        },
      },
      create: {
        trackId,
        provider: 'youtube',
        sourceId: youtubeId,
        sourceUrl,
      },
      update: {
        trackId,
        sourceUrl,
      },
    });
    /* ======================================================
    * 16. Create/Find Artist
    * ====================================================== */
    const artistId = crypto.randomUUID();
    const artistRecord = await prisma.artist.upsert({
      where: {
        normalizedName: normalizedArtist,
      },
      create: {
        id: artistId,
        name: artist,
        normalizedName: normalizedArtist,
        slug: createArtistSlug(artist, artistId),
      },
      update: {},
    });
    /* ======================================================
    * 17. Connect Track -> Artist
    * ====================================================== */
    await prisma.trackArtist.upsert({
      where: {
        trackId_artistId: {
          trackId,
          artistId: artistRecord.id,
        },
      },
      create: {
        trackId,
        artistId: artistRecord.id,
      },
      update: {},
    });
    /* ======================================================
    * 18. Save to current user's Library
    * ====================================================== */
    const userTrack = await prisma.userTrack.upsert({
      where: {
        userId_trackId: {
          userId,
          trackId,
        },
      },
      create: {
        userId,
        trackId,
      },
      update: {},
    });
    const musicFile = await prisma.$transaction(async (tx) => {
      const created = await tx.musicFile.create({
        data: {
          trackId,
          megaFileId: uploadedAudioNodeId!,
          megaNodeId: uploadedAudioNodeId!,
          fileName,
          fileSize: Number(fileStats.size),
          mimeType: 'audio/mpeg',
          audioHash,
        },
      });
      await enqueueTrackRenditions(tx, trackId, audioHash);
      return created;
    });
    importPersisted = true;
    /* ======================================================
    * 19. Return complete Track
    * ====================================================== */
    const track = await prisma.track.findUnique({
      where: {
        id: trackId,
      },
      include: {
        musicFiles: true,
        sources: true,
        artists: {
          include: {
            artist: true,
          },
        },
      },
    });
    console.log(`[YouTube Import] Successfully imported ${youtubeId} as Track ${trackId}`);
    await invalidateUserRecommendationsCache(userId);
    return res
      .status(201)
      .json({
        message: 'YouTube track downloaded and saved to your library',
        saved: true,
        existing: false,
        deduplicated: false,
        youtubeId,
        userTrack,
        musicFile,
        track,
      });
  }
  catch (error) {
    const isExpectedYouTubeError =
      error instanceof YouTubeStreamError ||
      error instanceof YoutubeAvailabilityError ||
      error instanceof YouTubeImportError;
    if (isExpectedYouTubeError) {
      console.warn('YouTube save/import skipped:', error.message);
    } else {
      console.error('YouTube save/import error:', error);
    }
    /* ======================================================
    * Cleanup MEGA upload
    * ====================================================== */
    if (uploadedAudioNodeId && !importPersisted) {
      try {
        await getStorageAdapter('MEGA').deleteObject(uploadedAudioNodeId);
      }
      catch (cleanupError) {
        console.error('Failed to clean up uploaded YouTube audio:', cleanupError);
      }
    }
    /* ======================================================
    * Cleanup newly-created Track
    * ====================================================== */
    if (!importPersisted &&
      createdTrack &&
      createdTrackId) {
      try {
        await prisma.track.delete({
          where: {
            id: createdTrackId,
          },
        });
      }
      catch (cleanupError) {
        console.error('Failed to clean up partially created Track:', cleanupError);
      }
    }
    if (error instanceof YouTubeStreamError && error.code === 'YOUTUBE_BOT_CHECK') {
      return res.status(422).json({
        error:
          "This YouTube track can't be saved to your library right now because YouTube blocked the audio download. You can still play it directly.",
        code: error.code,
      });
    }
    if (error instanceof YoutubeAvailabilityError || error instanceof YouTubeStreamError) {
      return res.status(error.statusCode).json({
        error: error.message,
      });
    }
    if (error instanceof YouTubeImportError) {
      return res.status(error.statusCode).json({
        error: error.message,
      });
    }
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return res.status(503).json({
        error: 'Saving YouTube tracks is currently unavailable on this server.',
      });
    }
    const message = error instanceof Error
      ? error.message
      : 'Failed to save YouTube track';
    return res
      .status(500)
      .json({
        error: message,
      });
  }
  finally {
    /* ======================================================
    * Always delete local temporary MP3
    * ====================================================== */
    if (tempAudioPath &&
      fs.existsSync(tempAudioPath)) {
      try {
        fs.unlinkSync(tempAudioPath);
      }
      catch (cleanupError) {
        console.warn('Failed to remove temporary YouTube audio:', cleanupError);
      }
    }
  }
}

export async function getTrackCover(req: Request, res: Response) {
  try {
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'no-store');
    const { id } = req.params;
    const userId = req.user!.id;
    // authenticate already verifies the user's status. Apply the same track
    // access rules as playback in this lookup instead of issuing two more
    // authorization queries for every cover on a grid.
    const track = await prisma.track.findFirst({
      where: {
        id,
        status: 'ACTIVE',
        OR: [
          { isPublic: true },
          { ownerId: userId },
          { accessGrants: { some: { userId } } },
        ],
      },
      select: {
        id: true,
        thumbnailUrl: true,
      },
    });
    if (!track) {
      return res
        .status(404)
        .json({
          error: 'Track not found',
        });
    }
    await megaService.connect();
    const musicFolder = await megaService.getFolder('Music');
    if (!musicFolder) {
      return res
        .status(404)
        .json({
          error: 'Track artwork not found',
        });
    }
    const trackFolder = await megaService.getFolder(`track\_${track.id}`, musicFolder);
    if (!trackFolder) {
      return res
        .status(404)
        .json({
          error: 'Track artwork not found',
        });
    }
    const children = trackFolder.children ||
      [];
    const coverFile = children.find((child: any) => {
      if (child.directory) {
        return false;
      }
      const name = String(child.name ||
        '').toLowerCase();
      return (name ===
        'cover.jpg' ||
        name ===
        'cover.jpeg' ||
        name ===
        'cover.png' ||
        name ===
        'cover.webp' ||
        name ===
        'cover.gif');
    });
    if (!coverFile) {
      return res
        .status(404)
        .json({
          error: 'Track artwork not found',
        });
    }
    const mimeType = megaService.getMimeType(coverFile.name);
    res.setHeader('Content-Type', mimeType);
    if (coverFile.size) {
      res.setHeader('Content-Length', String(coverFile.size));
    }
    /*
    * Browser/private cache.
    */
    res.setHeader('Cache-Control', 'private, max-age=3600');
    console.log(`[COVER] Streaming '${coverFile.name}' for track ${id}`);
    const stream = coverFile.download();
    stream.on('error', (error: any) => {
      console.error('[COVER] MEGA stream error:', error);
      if (!res.headersSent) {
        res
          .status(500)
          .end();
      }
      else {
        res.destroy();
      }
    });
    stream.pipe(res);
  }
  catch (error) {
    console.error('Track cover error:', error);
    if (!res.headersSent) {
      return res
        .status(500)
        .json({
          error: 'Internal server error loading artwork',
        });
    }
  }
}

export async function getTrackById(req: Request, res: Response) {
  try {
    const { id } = req.params;
    if (!(await canUserPlayTrack(req.user!.id, id))) {
      return res.status(404).json({ error: 'Track not found' });
    }
    const track = await prisma.track.findUnique({
      where: {
        id,
      },
      include: {
        musicFiles: true,
        sources: true,
      },
    });
    if (!track) {
      return res
        .status(404)
        .json({
          error: 'Track not found',
        });
    }
    return res
      .status(200)
      .json(track);
  }
  catch (error) {
    console.error('Fetch track by id error:', error);
    return res
      .status(500)
      .json({
        error: 'Internal server error fetching track',
      });
  }
}

interface CachedTrackFile {
  megaNodeId: string;
  fileSize: number;
  mimeType: string;
  expiresAt: number;
}

const TRACK_FILE_CACHE_TTL_MS = 2 * 60 * 1000;
const TRACK_FILE_CACHE_MAX = 500;
const STREAM_AUTH_CACHE_TTL_MS = 30 * 1000;
const STREAM_AUTH_CACHE_MAX = 1000;
const trackFileCache = new Map<string, CachedTrackFile>();
const streamAuthCache = new Map<string, number>();

function setBoundedMapEntry<T>(map: Map<string, T>, key: string, value: T, maxSize: number) {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
}

function getCachedTrackFile(trackId: string): CachedTrackFile | null {
  const cached = trackFileCache.get(trackId);
  if (!cached) return null;
  if (cached.expiresAt <= Date.now()) {
    trackFileCache.delete(trackId);
    return null;
  }
  return cached;
}

function setCachedTrackFile(trackId: string, musicFile: { megaNodeId: string; fileSize: bigint | number; mimeType: string | null }): CachedTrackFile | null {
  const fileSize = Number(musicFile.fileSize);
  if (!musicFile.megaNodeId || !Number.isSafeInteger(fileSize) || fileSize <= 0) {
    return null;
  }
  const entry: CachedTrackFile = {
    megaNodeId: musicFile.megaNodeId,
    fileSize,
    mimeType: musicFile.mimeType || 'audio/mpeg',
    expiresAt: Date.now() + TRACK_FILE_CACHE_TTL_MS,
  };
  setBoundedMapEntry(trackFileCache, trackId, entry, TRACK_FILE_CACHE_MAX);
  return entry;
}

function isStreamAuthCached(userId: string, trackId: string): boolean {
  const key = `${userId}:${trackId}`;
  const expiresAt = streamAuthCache.get(key);
  if (!expiresAt) return false;
  if (expiresAt <= Date.now()) {
    streamAuthCache.delete(key);
    return false;
  }
  return true;
}

function setStreamAuthCached(userId: string, trackId: string) {
  setBoundedMapEntry(
    streamAuthCache,
    `${userId}:${trackId}`,
    Date.now() + STREAM_AUTH_CACHE_TTL_MS,
    STREAM_AUTH_CACHE_MAX,
  );
}

export async function createPlaybackTicket(req: Request, res: Response) {
  try {
    const { id: trackId } = req.params;
    const userId = req.user!.id;
    const { allowed, musicFile } = await authorizeAndLoadPlaybackTrack(userId, trackId);
    if (!allowed || !musicFile) {
      return res.status(404).json({
        error: 'Playable track not found',
      });
    }
    setStreamAuthCached(userId, trackId);
    const cachedFile = setCachedTrackFile(trackId, musicFile);
    if (cachedFile) {
      // Pre-warm the first 512 KiB in RAM so the initial Range request starts instantly.
      void warmFirstChunk(
        cachedFile.megaNodeId,
        cachedFile.fileSize,
        (range) => getStorageAdapter('MEGA').getObjectStream(cachedFile.megaNodeId, range),
      );
    }

    const hlsProfiles = (await hasAnyReadyHlsRenditions())
      ? await prisma.audioRendition.findMany({
        where: {
          trackId,
          status: AudioRenditionStatus.READY,
          segments: { some: {} },
        },
        orderBy: { profile: 'asc' },
        select: { profile: true },
      })
      : [];
    const ticket = generatePlaybackTicket({ userId, trackId });
    return res.status(200).json({
      ticket,
      expiresIn: PLAYBACK_TICKET_EXPIRES_SECONDS,
      hlsAvailable: hlsProfiles.length > 0,
      hlsProfiles: hlsProfiles.map(({ profile }) => profile.toLowerCase()),
    });
  }
  catch (error) {
    console.error('[PLAYBACK] Ticket creation failed:', error);
    return res.status(500).json({
      error: 'Unable to authorize audio playback',
    });
  }
}

export async function streamTrack(req: Request, res: Response) {
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', 'no-store');
  const { id: trackId } = req.params;
  const ticket = typeof req.query.ticket === 'string'
    ? req.query.ticket
    : '';
  if (!ticket) {
    return res.status(401).json({ error: 'Playback ticket missing' });
  }
  const playback = verifyPlaybackTicket(ticket);
  if (!playback || playback.trackId !== trackId) {
    return res.status(401).json({
      error: 'Playback ticket is invalid or expired',
    });
  }
  const MAX_CHUNK_SIZE = 16 * 1024 * 1024; // 16 MiB per response to avoid repeated MEGA handshakes
  const requestId = String(res.getHeader('X-Request-ID') || '-');
  const storageAdapter = getStorageAdapter('MEGA');
  let stream: any = null;
  let clientAborted = false;
  let cleanupRequested = false;
  const cleanupStream = () => {
    cleanupRequested = true;
    if (!stream || stream.destroyed)
      return;
    try {
      stream.destroy();
    }
    catch (error) {
      console.warn('[STREAM] Cleanup error:', error);
    }
  };
  const clientIsGone = () => (clientAborted || req.aborted || res.destroyed || cleanupRequested);
  const markClientDisconnected = (reason: string) => {
    if (clientAborted)
      return;
    clientAborted = true;
    console.info('[STREAM] Client disconnected', {
      requestId,
      reason,
      range: req.headers.range ?? 'none',
    });
    cleanupStream();
  };
  req.once('aborted', () => {
    markClientDisconnected('request-aborted');
  });
  res.once('close', () => {
    if (!res.writableFinished) {
      markClientDisconnected('response-closed-before-finish');
    }
  });
  const sendError = (status: number, message: string) => {
    if (clientIsGone())
      return;
    if (!res.headersSent) {
      return res.status(status).json({ error: message });
    }
    if (!res.destroyed)
      res.destroy();
  };
  const attachStreamHandlers = (start: number, end: number, fullStream = false) => {
    if (!stream) {
      throw new Error('MEGA returned an empty audio stream');
    }
    stream.once('end', () => {
      console.info('[STREAM] MEGA stream completed', {
        requestId, start, end, fullStream,
      });
    });
    stream.once('error', (error: unknown) => {
      if (clientAborted || req.aborted || res.destroyed)
        return;
      console.error('[STREAM] MEGA stream error', {
        requestId,
        start,
        end,
        fullStream,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      if (!res.headersSent) {
        res.status(502).end();
      }
      else if (!res.destroyed) {
        res.destroy();
      }
    });
    res.once('finish', () => {
      console.info('[STREAM] HTTP response finished', {
        requestId, start, end, fullStream, statusCode: res.statusCode,
      });
    });
  };
  try {
    if (!isStreamAuthCached(playback.userId, trackId)) {
      if (!(await canUserPlayTrack(playback.userId, trackId))) {
        return sendError(404, 'Playable track not found');
      }
      setStreamAuthCached(playback.userId, trackId);
    }

    // Reuse cached track metadata across Range chunks to skip redundant DB queries.
    let cachedFile = getCachedTrackFile(trackId);
    if (!cachedFile) {
      const musicFile = await prisma.musicFile.findFirst({
        where: { trackId },
        select: {
          megaNodeId: true,
          fileSize: true,
          mimeType: true,
        },
      });
      if (clientIsGone())
        return;
      if (!musicFile) {
        return sendError(404, 'Audio file not found in library metadata');
      }
      cachedFile = setCachedTrackFile(trackId, musicFile);
      if (!cachedFile) {
        return sendError(500, 'Invalid audio file size');
      }
    }
    if (clientIsGone())
      return;
    const { megaNodeId, fileSize, mimeType: contentType } = cachedFile;
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=300');
    const rangeHeader = req.headers.range;
    // Full response when the client did not request a byte range.
    if (!rangeHeader) {
      if (req.method === 'HEAD') {
        await storageAdapter.headObject(megaNodeId);
        if (clientIsGone())
          return;
        res.writeHead(200, {
          'Content-Length': fileSize,
          'Content-Type': contentType,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'private, max-age=300',
        });
        return res.end();
      }

      const cachedFull = getCachedFirstChunk(megaNodeId);
      if (
        cachedFull &&
        cachedFull.fileSize === fileSize &&
        cachedFull.buffer.length === fileSize
      ) {
        res.writeHead(200, {
          'Content-Length': cachedFull.buffer.length,
          'Content-Type': contentType,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'private, max-age=300',
        });
        res.end(cachedFull.buffer);
        return;
      }

      stream = await storageAdapter.getObjectStream(megaNodeId);
      if (clientIsGone()) {
        cleanupStream();
        return;
      }
      attachStreamHandlers(0, fileSize - 1, true);
      if (clientIsGone()) {
        cleanupStream();
        return;
      }
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, max-age=300',
      });
      stream.pipe(res);
      return;
    }
    const parsedRange = parseSingleByteRange(
      rangeHeader,
      fileSize,
      MAX_CHUNK_SIZE,
    );
    if (!parsedRange) {
      res.setHeader('Content-Range', `bytes */${fileSize}`);
      return res.status(416).send('Requested range not satisfiable');
    }

    const { start, end } = parsedRange;
    const contentLength = end - start + 1;
    console.info('[STREAM] Starting Range request', {
      requestId, start, end, fileSize, contentLength, requestedRange: rangeHeader,
    });

    if (req.method === 'HEAD') {
      await storageAdapter.headObject(megaNodeId);
      if (clientIsGone())
        return;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': contentLength,
        'Content-Type': contentType,
        'Cache-Control': 'private, max-age=300',
      });
      return res.end();
    }

    if (start === 0) {
      const cachedPrefix = getCachedFirstChunk(megaNodeId);
      if (cachedPrefix && cachedPrefix.fileSize === fileSize) {
        const slice = resolveCachedPrefixRange(cachedPrefix, start, end);
        if (slice) {
          console.info('[STREAM] Serving initial range from first-chunk cache', {
            requestId, start: slice.start, end: slice.end, bytes: slice.data.length,
          });
          res.writeHead(206, {
            'Content-Range': `bytes ${slice.start}-${slice.end}/${fileSize}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': slice.data.length,
            'Content-Type': contentType,
            'Cache-Control': 'private, max-age=300',
          });
          res.end(slice.data);
          return;
        }
      }
    }

    // Create stream and attach error handlers before writing headers.
    stream = await storageAdapter.getObjectStream(
      megaNodeId,
      { start, end },
    );
    if (clientIsGone()) {
      cleanupStream();
      return;
    }
    attachStreamHandlers(start, end);
    if (clientIsGone()) {
      cleanupStream();
      return;
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': contentLength,
      'Content-Type': contentType,
      'Cache-Control': 'private, max-age=300',
    });
    stream.pipe(res);
    return;
  }
  catch (error) {
    if (clientAborted || req.aborted || res.destroyed)
      return;
    if (error instanceof StorageObjectNotFoundError) {
      return sendError(404, 'Audio file not found in storage node');
    }
    console.error('[STREAM] Playback error:', {
      requestId,
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
    cleanupStream();
    if (!res.headersSent) {
      return res.status(502).json({
        error: 'Unable to stream audio from storage',
      });
    }
    if (!res.destroyed)
      res.destroy();
  }
}

function canManageTrackAccess(
  actorId: string,
  actorRole: Role,
  ownerId: string | null,
): boolean {
  return (
    actorRole === Role.ADMIN ||
    actorRole === Role.SUPER_ADMIN ||
    ownerId === actorId
  );
}

export async function updateTrackVisibility(req: Request, res: Response) {
  try {
    const actor = req.user!;
    const isPublic = req.body?.isPublic;
    if (typeof isPublic !== 'boolean') {
      return res.status(400).json({
        error: 'isPublic must be a boolean',
      });
    }

    const track = await prisma.track.findUnique({
      where: { id: req.params.id },
      select: { ownerId: true },
    });
    if (!track) {
      return res.status(404).json({ error: 'Track not found' });
    }
    if (!canManageTrackAccess(actor.id, actor.role, track.ownerId)) {
      return res.status(403).json({ error: 'Track access denied' });
    }

    const updatedTrack = await prisma.track.update({
      where: { id: req.params.id },
      data: {
        isPublic,
        ...(!isPublic && !track.ownerId
          ? { ownerId: actor.id }
          : {}),
      },
      select: { id: true, isPublic: true, ownerId: true },
    });

    await invalidateAllRecommendationCaches();
    return res.status(200).json(updatedTrack);
  } catch (error) {
    console.error('[PLAYBACK] Track visibility update failed:', error);
    return res.status(500).json({
      error: 'Unable to update track visibility',
    });
  }
}

export async function grantTrackAccess(req: Request, res: Response) {
  try {
    const actor = req.user!;
    const track = await prisma.track.findUnique({
      where: { id: req.params.id },
      select: { ownerId: true },
    });
    if (!track) {
      return res.status(404).json({ error: 'Track not found' });
    }
    if (!canManageTrackAccess(actor.id, actor.role, track.ownerId)) {
      return res.status(403).json({ error: 'Track access denied' });
    }

    const targetUser = await prisma.user.findUnique({
      where: { id: req.params.userId },
      select: { id: true, status: true },
    });
    if (!targetUser || targetUser.status !== 'ACTIVE') {
      return res.status(404).json({ error: 'Active user not found' });
    }

    await prisma.trackAccess.upsert({
      where: {
        trackId_userId: {
          trackId: req.params.id,
          userId: targetUser.id,
        },
      },
      create: {
        trackId: req.params.id,
        userId: targetUser.id,
      },
      update: {},
    });

    await invalidateUserRecommendationsCache(targetUser.id);
    return res.status(204).end();
  } catch (error) {
    console.error('[PLAYBACK] Track access grant failed:', error);
    return res.status(500).json({
      error: 'Unable to grant track access',
    });
  }
}

export async function revokeTrackAccess(req: Request, res: Response) {
  try {
    const actor = req.user!;
    const track = await prisma.track.findUnique({
      where: { id: req.params.id },
      select: { ownerId: true },
    });
    if (!track) {
      return res.status(404).json({ error: 'Track not found' });
    }
    if (!canManageTrackAccess(actor.id, actor.role, track.ownerId)) {
      return res.status(403).json({ error: 'Track access denied' });
    }

    await prisma.trackAccess.deleteMany({
      where: {
        trackId: req.params.id,
        userId: req.params.userId,
      },
    });

    await invalidateUserRecommendationsCache(req.params.userId);
    return res.status(204).end();
  } catch (error) {
    console.error('[PLAYBACK] Track access revocation failed:', error);
    return res.status(500).json({
      error: 'Unable to revoke track access',
    });
  }
}

export async function saveTrackToLibrary(req: Request, res: Response) {
  try {
    const { id: trackId } = req.params;
    const userId = req.user!.id;
    const track = await prisma.track.findUnique({
      where: {
        id: trackId,
      },
      include: {
        musicFiles: true,
        sources: true,
        artists: {
          include: {
            artist: true,
          },
        },
      },
    });
    if (!track || track.musicFiles.length === 0) {
      return res
        .status(404)
        .json({
          error: 'Playable track not found',
        });
    }
    const userTrack = await prisma.userTrack.upsert({
      where: {
        userId_trackId: {
          userId,
          trackId,
        },
      },
      create: {
        userId,
        trackId,
      },
      update: {},
    });
    await invalidateUserRecommendationsCache(userId);
    return res
      .status(200)
      .json({
        message: 'Track saved to your library',
        saved: true,
        userTrack,
        track,
      });
  }
  catch (error) {
    console.error('Save track to library error:', error);
    return res
      .status(500)
      .json({
        error: 'Internal server error saving track to your library',
      });
  }
}
