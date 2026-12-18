const MAX_QUEUE_LENGTH = 100;
const MAX_SNAPSHOT_BYTES = 32 * 1024;
const MAX_DURATION_SECONDS = 24 * 60 * 60;
const MAX_FUTURE_TIMESTAMP_MS = 5 * 60 * 1000;
const TRANSIENT_MEDIA_FIELDS = new Set([
  'audioUrl',
  'streamUrl',
  'playbackUrl',
  'sourceUrl',
  'megaNodeId',
  'storageKey',
  'filePath',
]);

export interface PlayerStatePayload {
  trackId: string | null;
  sourceType: string | null;
  sourceProvider: string | null;
  youtubeVideoId: string | null;
  trackSnapshot: Record<string, unknown> | null;
  queue: Array<Record<string, unknown> | null> | null;
  position: number;
  duration: number | null;
  playbackRequested: boolean;
  paused: boolean;
  repeatMode: 'off' | 'all' | 'one';
  shuffle: boolean;
  updatedAt: number;
}

export type PlayerStateValidation =
  | { valid: true; value: PlayerStatePayload }
  | { valid: false; message: string };

export function isValidPlaybackPosition(
  value: unknown,
): value is number | undefined {
  return (
    value === undefined ||
    (typeof value === 'number' &&
      Number.isSafeInteger(value) &&
      value >= 0 &&
      value <= MAX_DURATION_SECONDS)
  );
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function sanitizeSnapshotRecord(
  value: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !TRANSIENT_MEDIA_FIELDS.has(key))
      .map(([key, child]) => [key, sanitizePlayerSnapshot(child)]),
  );
}

function isBoundedString(
  value: unknown,
  maximumLength: number,
): value is string {
  return typeof value === 'string' && value.length <= maximumLength;
}

function snapshotIsWithinLimit(value: Record<string, unknown>): boolean {
  return Buffer.byteLength(JSON.stringify(value), 'utf8') <= MAX_SNAPSHOT_BYTES;
}

export function sanitizePlayerSnapshot(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sanitizePlayerSnapshot);
  }

  if (!isObjectRecord(value)) {
    return value;
  }

  return sanitizeSnapshotRecord(value);
}

export function validatePlayerState(
  input: unknown,
  now = Date.now(),
): PlayerStateValidation {
  if (!isObjectRecord(input)) {
    return { valid: false, message: 'Player state must be an object.' };
  }

  const {
    trackId,
    sourceType,
    sourceProvider,
    youtubeVideoId,
    trackSnapshot,
    queue,
    position,
    duration,
    playbackRequested,
    paused,
    repeatMode,
    shuffle,
    updatedAt,
  } = input;

  if (
    trackId !== undefined &&
    trackId !== null &&
    !isBoundedString(trackId, 128)
  ) {
    return { valid: false, message: 'trackId must be a string of at most 128 characters.' };
  }

  if (
    sourceType !== undefined &&
    sourceType !== null &&
    !isBoundedString(sourceType, 64)
  ) {
    return { valid: false, message: 'sourceType must be a string of at most 64 characters.' };
  }

  if (
    sourceProvider !== undefined &&
    sourceProvider !== null &&
    !isBoundedString(sourceProvider, 64)
  ) {
    return { valid: false, message: 'sourceProvider must be a string of at most 64 characters.' };
  }

  if (
    youtubeVideoId !== undefined &&
    youtubeVideoId !== null &&
    !isBoundedString(youtubeVideoId, 128)
  ) {
    return { valid: false, message: 'youtubeVideoId must be a string of at most 128 characters.' };
  }

  if (
    trackSnapshot !== undefined &&
    trackSnapshot !== null &&
    (!isObjectRecord(trackSnapshot) || !snapshotIsWithinLimit(trackSnapshot))
  ) {
    return {
      valid: false,
      message: 'trackSnapshot must be an object no larger than 32 KiB.',
    };
  }

  if (queue !== undefined && queue !== null) {
    if (!Array.isArray(queue) || queue.length > MAX_QUEUE_LENGTH) {
      return {
        valid: false,
        message: `queue must contain at most ${MAX_QUEUE_LENGTH} track snapshots.`,
      };
    }

    for (const snapshot of queue) {
      if (
        snapshot !== null &&
        (!isObjectRecord(snapshot) || !snapshotIsWithinLimit(snapshot))
      ) {
        return {
          valid: false,
          message: 'Each queue item must be an object no larger than 32 KiB.',
        };
      }
    }
  }

  if (
    position !== undefined &&
    (typeof position !== 'number' ||
      !Number.isSafeInteger(position) ||
      position < 0 ||
      position > MAX_DURATION_SECONDS)
  ) {
    return {
      valid: false,
      message: `position must be an integer from 0 to ${MAX_DURATION_SECONDS}.`,
    };
  }

  if (
    duration !== undefined &&
    duration !== null &&
    (typeof duration !== 'number' ||
      !Number.isSafeInteger(duration) ||
      duration < 0 ||
      duration > MAX_DURATION_SECONDS)
  ) {
    return {
      valid: false,
      message: `duration must be null or an integer from 0 to ${MAX_DURATION_SECONDS}.`,
    };
  }

  if (
    (playbackRequested !== undefined && typeof playbackRequested !== 'boolean') ||
    (paused !== undefined && typeof paused !== 'boolean') ||
    (shuffle !== undefined && typeof shuffle !== 'boolean')
  ) {
    return {
      valid: false,
      message: 'playbackRequested, paused, and shuffle must be booleans.',
    };
  }

  if (
    repeatMode !== undefined &&
    repeatMode !== 'off' &&
    repeatMode !== 'all' &&
    repeatMode !== 'one'
  ) {
    return {
      valid: false,
      message: 'repeatMode must be off, all, or one.',
    };
  }

  if (
    updatedAt !== undefined &&
    (typeof updatedAt !== 'number' ||
      !Number.isSafeInteger(updatedAt) ||
      updatedAt < 0 ||
      updatedAt > now + MAX_FUTURE_TIMESTAMP_MS)
  ) {
    return {
      valid: false,
      message: 'updatedAt must be a valid Unix timestamp in milliseconds.',
    };
  }

  return {
    valid: true,
    value: {
      trackId: trackId ?? null,
      sourceType: sourceType ?? null,
      sourceProvider: sourceProvider ?? null,
      youtubeVideoId: youtubeVideoId ?? null,
      trackSnapshot: trackSnapshot
        ? sanitizeSnapshotRecord(trackSnapshot)
        : null,
      queue: queue
        ? queue.map((snapshot) =>
          isObjectRecord(snapshot)
            ? sanitizeSnapshotRecord(snapshot)
            : null,
        )
        : null,
      position: position ?? 0,
      duration: duration ?? null,
      playbackRequested: playbackRequested ?? false,
      paused: paused ?? false,
      repeatMode: repeatMode ?? 'off',
      shuffle: shuffle ?? false,
      updatedAt: updatedAt ?? now,
    },
  };
}
