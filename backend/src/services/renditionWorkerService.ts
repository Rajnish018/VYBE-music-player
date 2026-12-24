import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  AudioRenditionProfile,
  AudioRenditionStatus,
  Prisma,
  RenditionWorkerOutcome,
  UploadOperationType,
  UploadStatus,
} from '@prisma/client';

import { prisma } from '../config/db';
import { detectAudioSignature } from './audioUploadValidationService';
import { recordRenditionWorkerMetric } from './renditionMetricsService';
import {
  LocalHlsSegment,
  parseGeneratedHlsPlaylist,
} from './renditionHlsService';
import { getStorageAdapter } from './storage';
import { invalidateHlsAvailabilityCache } from './hlsAvailabilityCache';

const PROFILE_BITRATES: Record<AudioRenditionProfile, number> = {
  [AudioRenditionProfile.LOW]: 64,
  [AudioRenditionProfile.STANDARD]: 128,
  [AudioRenditionProfile.HIGH]: 192,
  [AudioRenditionProfile.VERY_HIGH]: 320,
};

const MAX_ATTEMPTS = 3;
const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_LEASE_MS = 5 * 60_000;
const DEFAULT_HEARTBEAT_MS = 30_000;
const DEFAULT_MAX_SOURCE_BYTES = 512 * 1024 * 1024;
const DEFAULT_MAX_DURATION_SECONDS = 2 * 60 * 60;
const DEFAULT_PROCESS_TIMEOUT_MS = 15 * 60_000;
const MAX_PROCESS_TIMEOUT_MS = 30 * 60_000;

const SUPPORTED_INPUT_FORMATS = new Set([
  'aac',
  'aiff',
  'aif',
  'flac',
  'matroska',
  'mp3',
  'mov',
  'mp4',
  'ogg',
  'opus',
  'wav',
  'webm',
]);

interface RenditionJob {
  id: string;
  trackId: string;
  renditionId: string;
  updatedAt: Date;
  attemptCount: number;
  workerToken: string;
}

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  profile?: string;
  sample_rate?: string;
  channels?: number;
}

interface ProbeResult {
  streams?: ProbeStream[];
  format?: {
    duration?: string;
    format_name?: string;
  };
}

class RenditionWorkerError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'RenditionWorkerError';
  }
}

class LeaseLostError extends Error {
  constructor() {
    super('Rendition job lease is no longer owned by this worker.');
    this.name = 'LeaseLostError';
  }
}

function configuredPositiveInteger(
  name: string,
  fallback: number,
  maximum: number,
): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }

  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer.`);
  }

  return Math.min(parsed, maximum);
}

function getWorkerConfig() {
  const leaseMs = configuredPositiveInteger(
    'RENDITION_WORKER_LEASE_MS',
    DEFAULT_LEASE_MS,
    30 * 60_000,
  );
  const requestedHeartbeatMs = configuredPositiveInteger(
    'RENDITION_WORKER_HEARTBEAT_MS',
    DEFAULT_HEARTBEAT_MS,
    10 * 60_000,
  );

  return {
    pollIntervalMs: configuredPositiveInteger(
      'RENDITION_WORKER_POLL_INTERVAL_MS',
      DEFAULT_POLL_INTERVAL_MS,
      60_000,
    ),
    leaseMs,
    heartbeatMs: Math.min(
      requestedHeartbeatMs,
      Math.max(1, Math.floor(leaseMs / 3)),
    ),
    maxSourceBytes: configuredPositiveInteger(
      'RENDITION_MAX_SOURCE_BYTES',
      DEFAULT_MAX_SOURCE_BYTES,
      2 * 1024 * 1024 * 1024,
    ),
    maxDurationSeconds: configuredPositiveInteger(
      'RENDITION_MAX_DURATION_SECONDS',
      DEFAULT_MAX_DURATION_SECONDS,
      12 * 60 * 60,
    ),
    processTimeoutMs: configuredPositiveInteger(
      'RENDITION_PROCESS_TIMEOUT_MS',
      DEFAULT_PROCESS_TIMEOUT_MS,
      MAX_PROCESS_TIMEOUT_MS,
    ),
  };
}

function jobEligibility(now: Date, staleBefore: Date) {
  return {
    AND: [
      {
        OR: [
          { status: UploadStatus.PENDING },
          {
            status: UploadStatus.UPLOADING,
            OR: [
              { leaseExpiresAt: { lt: now } },
              {
                leaseExpiresAt: null,
                updatedAt: { lt: staleBefore },
              },
            ],
          },
        ],
      },
      {
        OR: [
          { nextAttemptAt: null },
          { nextAttemptAt: { lte: now } },
        ],
      },
      {
        OR: [
          { status: { not: UploadStatus.PENDING } },
          { leaseExpiresAt: null },
          { leaseExpiresAt: { lt: now } },
        ],
      },
    ],
  } satisfies Prisma.UploadOperationWhereInput;
}

async function failExhaustedJobs(
  now: Date,
  staleBefore: Date,
): Promise<void> {
  const exhausted = await prisma.uploadOperation.findMany({
    where: {
      type: UploadOperationType.PROCESS_RENDITION,
      attemptCount: { gte: MAX_ATTEMPTS },
      ...jobEligibility(now, staleBefore),
    },
    orderBy: { updatedAt: 'asc' },
    take: 20,
    select: {
      id: true,
      renditionId: true,
      status: true,
      updatedAt: true,
    },
  });

  for (const candidate of exhausted) {
    const renditionId = candidate.renditionId;
    if (!renditionId) {
      continue;
    }

    await prisma.$transaction(async (tx) => {
      const failed = await tx.uploadOperation.updateMany({
        where: {
          id: candidate.id,
          type: UploadOperationType.PROCESS_RENDITION,
          status: candidate.status,
          updatedAt: candidate.updatedAt,
          attemptCount: { gte: MAX_ATTEMPTS },
          ...jobEligibility(now, staleBefore),
        },
        data: {
          status: UploadStatus.FAILED,
          workerToken: null,
          leaseExpiresAt: null,
          lastHeartbeatAt: null,
          nextAttemptAt: null,
          error: 'RETRY_LIMIT_EXCEEDED',
        },
      });

      if (failed.count === 1) {
        await tx.audioRendition.updateMany({
          where: { id: renditionId },
          data: {
            status: AudioRenditionStatus.FAILED,
            failureCode: 'RETRY_LIMIT_EXCEEDED',
          },
        });
      }
    });
  }
}

async function claimNextJob(): Promise<RenditionJob | null> {
  const now = new Date();
  const { leaseMs } = getWorkerConfig();
  const staleBefore = new Date(now.getTime() - leaseMs);

  await failExhaustedJobs(now, staleBefore);

  const candidates = await prisma.uploadOperation.findMany({
    where: {
      type: UploadOperationType.PROCESS_RENDITION,
      attemptCount: { lt: MAX_ATTEMPTS },
      ...jobEligibility(now, staleBefore),
    },
    orderBy: { createdAt: 'asc' },
    take: 20,
    select: {
      id: true,
      trackId: true,
      renditionId: true,
      status: true,
      updatedAt: true,
      attemptCount: true,
    },
  });

  for (const candidate of candidates) {
    if (!candidate.trackId || !candidate.renditionId) {
      await prisma.$transaction(async (tx) => {
        const failed = await tx.uploadOperation.updateMany({
          where: {
            id: candidate.id,
            status: candidate.status,
            updatedAt: candidate.updatedAt,
          },
          data: {
            status: UploadStatus.FAILED,
            error: 'RENDITION_JOB_LINK_MISSING',
            workerToken: null,
            leaseExpiresAt: null,
            lastHeartbeatAt: null,
            nextAttemptAt: null,
          },
        });
        if (failed.count === 1 && candidate.renditionId) {
          await tx.audioRendition.updateMany({
            where: { id: candidate.renditionId },
            data: {
              status: AudioRenditionStatus.FAILED,
              failureCode: 'RENDITION_JOB_LINK_MISSING',
            },
          });
        }
      });
      continue;
    }

    const workerToken = randomUUID();
    const leaseExpiresAt = new Date(Date.now() + leaseMs);
    const claimed = await prisma.$transaction(async (tx) => {
      const result = await tx.uploadOperation.updateMany({
        where: {
          id: candidate.id,
          type: UploadOperationType.PROCESS_RENDITION,
          status: candidate.status,
          updatedAt: candidate.updatedAt,
          attemptCount: candidate.attemptCount,
          ...jobEligibility(now, staleBefore),
        },
        data: {
          status: UploadStatus.UPLOADING,
          attemptCount: { increment: 1 },
          workerToken,
          leaseExpiresAt,
          lastHeartbeatAt: now,
          nextAttemptAt: null,
          error: null,
        },
      });

      if (result.count !== 1) {
        return false;
      }

      await tx.audioRendition.update({
        where: { id: candidate.renditionId! },
        data: {
          status: AudioRenditionStatus.PROCESSING,
          failureCode: null,
        },
      });
      return true;
    });

    if (claimed) {
      return {
        id: candidate.id,
        trackId: candidate.trackId,
        renditionId: candidate.renditionId,
        updatedAt: candidate.updatedAt,
        attemptCount: candidate.attemptCount + 1,
        workerToken,
      };
    }
  }

  return null;
}

function runExecutable(
  executable: string,
  args: string[],
  timeout: number,
  signal?: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      executable,
      args,
      {
        timeout,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
        ...(signal ? { signal } : {}),
      },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(stdout);
      },
    );
  });
}

async function probeFile(
  filePath: string,
  signal?: AbortSignal,
): Promise<ProbeResult> {
  let output: string;
  try {
    output = await runExecutable(
      process.env.FFPROBE_PATH || 'ffprobe',
      [
        '-v', 'error',
        '-protocol_whitelist', 'file,pipe',
        '-show_entries',
        'format=duration,format_name:stream=codec_type,codec_name,profile,sample_rate,channels',
        '-of', 'json',
        filePath,
      ],
      30_000,
      signal,
    );
  } catch {
    throw new RenditionWorkerError(
      'FFPROBE_FAILED',
      'Media probing failed.',
      false,
    );
  }

  try {
    const result: unknown = JSON.parse(output);
    if (!result || typeof result !== 'object') {
      throw new Error('Invalid probe response.');
    }
    return result as ProbeResult;
  } catch {
    throw new RenditionWorkerError(
      'INVALID_PROBE_RESPONSE',
      'Media probe returned invalid metadata.',
      false,
    );
  }
}

function validateSourceProbe(probe: ProbeResult, maxDuration: number): number {
  const audioStream = probe.streams?.find(
    (stream) => stream.codec_type === 'audio',
  );
  const formats = probe.format?.format_name?.split(',') ?? [];
  const duration = Number(probe.format?.duration);

  if (
    !audioStream ||
    !formats.some((format) => SUPPORTED_INPUT_FORMATS.has(format)) ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > maxDuration
  ) {
    throw new RenditionWorkerError(
      'UNSUPPORTED_SOURCE',
      'Source media is unsupported or exceeds processing limits.',
      false,
    );
  }

  return duration;
}

function validateRenditionProbe(probe: ProbeResult): number {
  const audioStream = probe.streams?.find(
    (stream) => stream.codec_type === 'audio',
  );
  const formats = probe.format?.format_name?.split(',') ?? [];
  const duration = Number(probe.format?.duration);

  if (
    !audioStream ||
    audioStream.codec_name !== 'aac' ||
    audioStream.profile !== 'LC' ||
    audioStream.sample_rate !== '44100' ||
    audioStream.channels !== 2 ||
    !formats.some((format) => ['mov', 'mp4', 'm4a'].includes(format)) ||
    !Number.isFinite(duration) ||
    duration <= 0
  ) {
    throw new RenditionWorkerError(
      'RENDITION_VALIDATION_FAILED',
      'Generated audio did not match the required AAC-LC M4A profile.',
      false,
    );
  }

  return duration;
}

async function checksumFile(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  await updateHashFromStream(createReadStream(filePath), hash);
  return hash.digest('hex');
}

async function checksumObjectStream(stream: Readable): Promise<string> {
  const hash = createHash('sha256');
  await updateHashFromStream(stream, hash);
  return hash.digest('hex');
}

async function updateHashFromStream(
  stream: Readable,
  hash: ReturnType<typeof createHash>,
): Promise<void> {
  for await (const chunk of stream) {
    if (
      typeof chunk === 'string' ||
      Buffer.isBuffer(chunk) ||
      chunk instanceof Uint8Array
    ) {
      hash.update(chunk);
      continue;
    }
    throw new Error('Storage returned a non-binary media chunk.');
  }
}

function limitStreamBytes(maxBytes: number): Transform {
  let bytesSeen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytesSeen += chunk.length;
      if (bytesSeen > maxBytes) {
        callback(new RenditionWorkerError(
          'SOURCE_TOO_LARGE',
          'Downloaded source exceeded the processing size limit.',
          false,
        ));
        return;
      }
      callback(null, chunk);
    },
  });
}

function isRetryable(error: unknown): boolean {
  if (error instanceof LeaseLostError) {
    return false;
  }
  if (error instanceof RenditionWorkerError) {
    return error.retryable;
  }
  return true;
}

function errorCode(error: unknown): string {
  if (error instanceof LeaseLostError) {
    return 'WORKER_LEASE_LOST';
  }
  if (error instanceof RenditionWorkerError) {
    return error.code;
  }
  return 'RENDITION_WORKER_ERROR';
}

async function assertLease(job: RenditionJob): Promise<void> {
  const current = await prisma.uploadOperation.findFirst({
    where: {
      id: job.id,
      status: UploadStatus.UPLOADING,
      workerToken: job.workerToken,
    },
    select: { id: true },
  });

  if (!current) {
    throw new LeaseLostError();
  }
}

function startHeartbeat(job: RenditionJob): {
  stop: () => void;
  leaseLost: () => boolean;
  signal: AbortSignal;
} {
  const { heartbeatMs, leaseMs } = getWorkerConfig();
  let lost = false;
  let running = false;
  const controller = new AbortController();
  const timer = setInterval(() => {
    if (running || lost) {
      return;
    }

    running = true;
    const now = new Date();
    void prisma.uploadOperation.updateMany({
      where: {
        id: job.id,
        status: UploadStatus.UPLOADING,
        workerToken: job.workerToken,
      },
      data: {
        leaseExpiresAt: new Date(now.getTime() + leaseMs),
        lastHeartbeatAt: now,
      },
    }).then((result) => {
      if (result.count !== 1) {
        lost = true;
        controller.abort();
      }
    }).catch((error: unknown) => {
      lost = true;
      controller.abort();
      console.error('[RENDITION_WORKER] Lease heartbeat failed.', {
        operationId: job.id,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
    }).finally(() => {
      running = false;
    });
  }, heartbeatMs);

  timer.unref();
  return {
    stop: () => clearInterval(timer),
    leaseLost: () => lost,
    signal: controller.signal,
  };
}

async function markJobFailed(
  job: RenditionJob,
  error: unknown,
  leaseLost: boolean,
): Promise<void> {
  if (leaseLost || error instanceof LeaseLostError) {
    return;
  }

  const retryable = isRetryable(error) && job.attemptCount < MAX_ATTEMPTS;
  const now = new Date();
  const retryDelayMs = Math.min(
    15_000 * (2 ** Math.max(0, job.attemptCount - 1)),
    5 * 60_000,
  );
  const nextAttemptAt = retryable
    ? new Date(now.getTime() + retryDelayMs)
    : null;
  const code = errorCode(error);

  await prisma.$transaction(async (tx) => {
    const updated = await tx.uploadOperation.updateMany({
      where: {
        id: job.id,
        status: UploadStatus.UPLOADING,
        workerToken: job.workerToken,
      },
      data: {
        status: retryable ? UploadStatus.PENDING : UploadStatus.FAILED,
        workerToken: null,
        leaseExpiresAt: null,
        lastHeartbeatAt: null,
        nextAttemptAt,
        error: code,
      },
    });

    if (updated.count !== 1) {
      return;
    }

    await tx.audioRendition.updateMany({
      where: { id: job.renditionId },
      data: {
        status: retryable
          ? AudioRenditionStatus.PENDING
          : AudioRenditionStatus.FAILED,
        failureCode: retryable ? null : code,
      },
    });
  });
}

async function processJob(job: RenditionJob): Promise<void> {
  const heartbeat = startHeartbeat(job);
  const startedAt = Date.now();
  let tempDirectory: string | undefined;
  const uploadedObjectKeys: string[] = [];
  let metricProfile: AudioRenditionProfile | undefined;
  let metricOutcome: RenditionWorkerOutcome | undefined;
  const hlsEnabled = process.env.HLS_ENABLED === 'true';

  try {
    const rendition = await prisma.audioRendition.findUnique({
      where: { id: job.renditionId },
      select: {
        id: true,
        trackId: true,
        profile: true,
        version: true,
        sourceHash: true,
      },
    });

    if (!rendition || rendition.trackId !== job.trackId) {
      throw new RenditionWorkerError(
        'RENDITION_NOT_FOUND',
        'Rendition record is missing.',
        false,
      );
    }
    metricProfile = rendition.profile;

    const sourceFile = await prisma.musicFile.findFirst({
      where: {
        trackId: rendition.trackId,
        audioHash: rendition.sourceHash,
      },
      orderBy: { createdAt: 'desc' },
      select: {
        megaNodeId: true,
      },
    });

    if (!sourceFile?.megaNodeId) {
      throw new RenditionWorkerError(
        'SOURCE_NOT_FOUND',
        'Original source media is no longer available.',
        false,
      );
    }

    const config = getWorkerConfig();
    const adapter = getStorageAdapter('MEGA');
    const sourceMetadata = await adapter.headObject(sourceFile.megaNodeId);
    if (sourceMetadata.size > config.maxSourceBytes) {
      throw new RenditionWorkerError(
        'SOURCE_TOO_LARGE',
        'Source media exceeds the configured processing limit.',
        false,
      );
    }

    tempDirectory = await mkdtemp(
      path.join(tmpdir(), 'aura-rendition-'),
    );
    const sourcePath = path.join(tempDirectory, 'source.media');
    const outputPath = path.join(tempDirectory, 'rendition.m4a');
    const hlsDirectory = path.join(tempDirectory, 'hls');
    const hlsPlaylistPath = path.join(hlsDirectory, 'playlist.m3u8');

    const sourceStream = await adapter.getObjectStream(sourceFile.megaNodeId);
    await pipeline(
      sourceStream,
      limitStreamBytes(config.maxSourceBytes),
      createWriteStream(sourcePath, { flags: 'wx' }),
      { signal: heartbeat.signal },
    );

    const sourceStats = await stat(sourcePath);
    if (
      !sourceStats.isFile() ||
      sourceStats.size <= 0 ||
      sourceStats.size > config.maxSourceBytes ||
      sourceStats.size !== sourceMetadata.size
    ) {
      throw new RenditionWorkerError(
        'SOURCE_SIZE_MISMATCH',
        'Downloaded source size did not match storage metadata.',
        true,
      );
    }

    if ((await detectAudioSignature(sourcePath)) === 'unknown') {
      throw new RenditionWorkerError(
        'INVALID_MEDIA_SIGNATURE',
        'Source file signature is not a supported audio format.',
        false,
      );
    }
    const sourceChecksum = await checksumFile(sourcePath);
    if (sourceChecksum !== rendition.sourceHash) {
      throw new RenditionWorkerError(
        'SOURCE_HASH_MISMATCH',
        'Downloaded source did not match its recorded checksum.',
        false,
      );
    }

    const sourceProbe = await probeFile(sourcePath, heartbeat.signal);
    const sourceDuration = validateSourceProbe(
      sourceProbe,
      config.maxDurationSeconds,
    );

    if (heartbeat.leaseLost()) {
      throw new LeaseLostError();
    }
    await assertLease(job);

    const bitrateKbps = PROFILE_BITRATES[rendition.profile];
    try {
      await runExecutable(
        process.env.FFMPEG_PATH || 'ffmpeg',
        [
          '-nostdin',
          '-hide_banner',
          '-v', 'error',
          '-protocol_whitelist', 'file,pipe',
          '-max_alloc', String(256 * 1024 * 1024),
          '-threads', '2',
          '-i', sourcePath,
          '-map', '0:a:0',
          '-map_metadata', '-1',
          '-vn',
          '-c:a', 'aac',
          '-profile:a', 'aac_low',
          '-b:a', `${bitrateKbps}k`,
          '-ar', '44100',
          '-ac', '2',
          '-movflags', '+faststart',
          '-f', 'ipod',
          '-y',
          outputPath,
        ],
        config.processTimeoutMs,
        heartbeat.signal,
      );
    } catch {
      throw new RenditionWorkerError(
        'TRANSCODE_FAILED',
        'FFmpeg could not transcode the source media.',
        true,
      );
    }

    const outputStats = await stat(outputPath);
    if (!outputStats.isFile() || outputStats.size <= 0) {
      throw new RenditionWorkerError(
        'EMPTY_RENDITION',
        'FFmpeg produced no usable rendition.',
        true,
      );
    }

    const outputProbe = await probeFile(outputPath, heartbeat.signal);
    const durationSeconds = validateRenditionProbe(outputProbe);
    if (Math.abs(durationSeconds - sourceDuration) > Math.max(1, sourceDuration * 0.005)) {
      throw new RenditionWorkerError(
        'RENDITION_DURATION_MISMATCH',
        'Generated rendition duration did not match the source.',
        true,
      );
    }
    const checksum = await checksumFile(outputPath);

    if (heartbeat.leaseLost()) {
      throw new LeaseLostError();
    }
    await assertLease(job);

    let hlsSegments: LocalHlsSegment[] = [];
    if (hlsEnabled) {
      await mkdir(hlsDirectory, { mode: 0o700 });
      try {
        await runExecutable(
          process.env.FFMPEG_PATH || 'ffmpeg',
          [
            '-nostdin',
            '-hide_banner',
            '-v', 'error',
            '-protocol_whitelist', 'file,pipe',
            '-max_alloc', String(256 * 1024 * 1024),
            '-threads', '2',
            '-i', outputPath,
            '-map', '0:a:0',
            '-c:a', 'copy',
            '-f', 'hls',
            '-hls_time', '6',
            '-hls_list_size', '0',
            '-hls_playlist_type', 'vod',
            '-hls_segment_type', 'mpegts',
            '-hls_flags', 'independent_segments',
            '-hls_segment_filename', path.join(hlsDirectory, 'segment_%05d.ts'),
            '-y',
            hlsPlaylistPath,
          ],
          config.processTimeoutMs,
          heartbeat.signal,
        );
      } catch {
        throw new RenditionWorkerError(
          'HLS_PACKAGING_FAILED',
          'FFmpeg could not package the rendition as HLS.',
          true,
        );
      }

      const playlistStats = await stat(hlsPlaylistPath);
      if (!playlistStats.isFile() || playlistStats.size > 256 * 1024) {
        throw new RenditionWorkerError(
          'INVALID_HLS_PLAYLIST',
          'Generated HLS playlist is outside supported limits.',
          false,
        );
      }
      try {
        hlsSegments = await parseGeneratedHlsPlaylist(
          await readFile(hlsPlaylistPath, 'utf8'),
          hlsDirectory,
          durationSeconds,
        );
      } catch {
        throw new RenditionWorkerError(
          'INVALID_HLS_OUTPUT',
          'Generated HLS playlist or segments failed validation.',
          false,
        );
      }
    }

    const storageKey = [
      'Music',
      `track_${rendition.trackId}`,
      'renditions',
      rendition.sourceHash,
      `v${rendition.version}`,
      `${rendition.profile.toLowerCase()}.m4a`,
    ].join('/');
    const uploaded = await adapter.putObject({
      localPath: outputPath,
      key: storageKey,
      overwriteExisting: true,
    });
    uploadedObjectKeys.push(uploaded.key);

    if (uploaded.size !== outputStats.size) {
      throw new RenditionWorkerError(
        'UPLOADED_SIZE_MISMATCH',
        'Stored rendition size did not match the validated output.',
        true,
      );
    }

    const storedChecksum = await checksumObjectStream(
      await adapter.getObjectStream(uploaded.key),
    );
    if (storedChecksum !== checksum) {
      throw new RenditionWorkerError(
        'STORED_CHECKSUM_MISMATCH',
        'Stored rendition checksum did not match the validated output.',
        true,
      );
    }

    const storedSegments: Prisma.AudioRenditionSegmentCreateWithoutRenditionInput[] = [];
    for (const segment of hlsSegments) {
      const segmentChecksum = await checksumFile(segment.filePath);
      const segmentKey = [
        'Music',
        `track_${rendition.trackId}`,
        'renditions',
        rendition.sourceHash,
        `v${rendition.version}`,
        'hls',
        `segment_${String(segment.segmentIndex).padStart(5, '0')}.ts`,
      ].join('/');
      const storedSegment = await adapter.putObject({
        localPath: segment.filePath,
        key: segmentKey,
        overwriteExisting: true,
      });
      uploadedObjectKeys.push(storedSegment.key);

      if (storedSegment.size !== segment.fileSize) {
        throw new RenditionWorkerError(
          'HLS_SEGMENT_SIZE_MISMATCH',
          'Stored HLS segment size did not match the validated output.',
          true,
        );
      }

      const storedSegmentChecksum = await checksumObjectStream(
        await adapter.getObjectStream(storedSegment.key),
      );
      if (storedSegmentChecksum !== segmentChecksum) {
        throw new RenditionWorkerError(
          'HLS_SEGMENT_CHECKSUM_MISMATCH',
          'Stored HLS segment checksum did not match the validated output.',
          true,
        );
      }

      storedSegments.push({
        segmentIndex: segment.segmentIndex,
        durationMs: segment.durationMs,
        fileSize: BigInt(segment.fileSize),
        checksum: segmentChecksum,
        storageProvider: adapter.provider,
        storageKey: storedSegment.key,
      });
    }

    if (heartbeat.leaseLost()) {
      throw new LeaseLostError();
    }

    await prisma.$transaction(async (tx) => {
      const completed = await tx.uploadOperation.updateMany({
        where: {
          id: job.id,
          status: UploadStatus.UPLOADING,
          workerToken: job.workerToken,
        },
        data: {
          status: UploadStatus.COMPLETED,
          workerToken: null,
          leaseExpiresAt: null,
          lastHeartbeatAt: null,
          nextAttemptAt: null,
          error: null,
        },
      });

      if (completed.count !== 1) {
        throw new LeaseLostError();
      }

      await tx.audioRendition.update({
        where: { id: rendition.id },
        data: {
          status: AudioRenditionStatus.READY,
          bitrateKbps,
          codec: 'aac-lc',
          container: 'm4a',
          sampleRate: 44_100,
          channels: 2,
          fileSize: BigInt(outputStats.size),
          storageProvider: adapter.provider,
          storageKey: uploaded.key,
          checksum,
          failureCode: null,
          ...(storedSegments.length > 0
            ? { segments: { create: storedSegments } }
            : {}),
        },
      });
    });
    invalidateHlsAvailabilityCache();
    metricOutcome = RenditionWorkerOutcome.SUCCEEDED;

    console.info('[RENDITION_WORKER] Job attempt completed.', {
      profile: rendition.profile,
      outcome: RenditionWorkerOutcome.SUCCEEDED,
      durationMs: Date.now() - startedAt,
    });
  } catch (error) {
    for (const uploadedObjectKey of uploadedObjectKeys) {
      try {
        await getStorageAdapter('MEGA').deleteObject(uploadedObjectKey);
      } catch (cleanupError) {
        console.error('[RENDITION_WORKER] Failed to remove partial output.', {
          errorName: cleanupError instanceof Error
            ? cleanupError.name
            : 'UnknownError',
        });
      }
    }

    if (!(error instanceof LeaseLostError)) {
      console.error('[RENDITION_WORKER] Rendition processing failed.', {
        outcome: RenditionWorkerOutcome.FAILED,
        durationMs: Date.now() - startedAt,
        errorCode: errorCode(error),
      });
    }
    const leaseLost = heartbeat.leaseLost() || error instanceof LeaseLostError;
    await markJobFailed(job, error, leaseLost);
    if (!leaseLost && metricProfile) {
      metricOutcome = RenditionWorkerOutcome.FAILED;
    }
  } finally {
    heartbeat.stop();
    if (tempDirectory) {
      try {
        await rm(tempDirectory, { recursive: true, force: true });
      } catch (cleanupError) {
        console.error('[RENDITION_WORKER] Temporary directory cleanup failed.', {
          errorName: cleanupError instanceof Error
            ? cleanupError.name
            : 'UnknownError',
        });
      }
    }
    if (
      process.env.RENDITION_METRICS_ENABLED === 'true' &&
      metricProfile &&
      metricOutcome
    ) {
      try {
        await recordRenditionWorkerMetric(
          metricProfile,
          metricOutcome,
          Math.min(Date.now() - startedAt, 2_147_483_647),
        );
      } catch (metricError) {
        console.error('[RENDITION_WORKER] Metric recording failed.', {
          errorName: metricError instanceof Error
            ? metricError.name
            : 'UnknownError',
        });
      }
    }
  }
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const timer = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    signal.addEventListener('abort', finish, { once: true });
  });
}

export async function runRenditionWorker(signal: AbortSignal): Promise<void> {
  const config = getWorkerConfig();
  while (!signal.aborted) {
    try {
      const job = await claimNextJob();
      if (job) {
        await processJob(job);
        continue;
      }
    } catch (error) {
      console.error('[RENDITION_WORKER] Polling failed.', {
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
    }

    await wait(config.pollIntervalMs, signal);
  }
}
