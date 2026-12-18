import { isUuid } from '../middleware/validateUuidParams';

const MAX_PLAYBACK_TIME_MS = 86_400_000;
const PLAYBACK_EVENT_TYPES = [
  'PLAY',
  'PROGRESS',
  'PAUSE',
  'COMPLETE',
  'SKIP',
  'REPLAY',
] as const;

export type PlaybackEventType = (typeof PLAYBACK_EVENT_TYPES)[number];

export interface PlaybackEventPayload {
  trackId: string;
  sessionId: string;
  eventId: string | null;
  type: PlaybackEventType;
  positionMs: number;
  listenedDurationMs: number;
  trackDurationMs: number | null;
}

export type PlaybackEventValidation =
  | { valid: true; value: PlaybackEventPayload }
  | { valid: false; code: string; message: string };

function isBoundedMilliseconds(
  value: unknown,
  allowZero: boolean,
): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    (allowZero ? value >= 0 : value > 0) &&
    value <= MAX_PLAYBACK_TIME_MS
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isPlaybackEventType(value: unknown): value is PlaybackEventType {
  return PLAYBACK_EVENT_TYPES.some((eventType) => eventType === value);
}

export function validatePlaybackEvent(
  input: unknown,
): PlaybackEventValidation {
  if (!isRecord(input)) {
    return {
      valid: false,
      code: 'INVALID_PLAYBACK_EVENT',
      message: 'Playback event must be an object.',
    };
  }

  const {
    trackId,
    sessionId,
    eventId,
    type,
    positionMs,
    listenedDurationMs,
    trackDurationMs,
  } = input;

  if (
    !isUuid(trackId) ||
    typeof sessionId !== 'string' ||
    sessionId.length < 8 ||
    sessionId.length > 100 ||
    !isPlaybackEventType(type)
  ) {
    return {
      valid: false,
      code: 'INVALID_PLAYBACK_EVENT',
      message: 'A valid trackId, sessionId, and event type are required.',
    };
  }

  if (
    eventId !== undefined &&
    (typeof eventId !== 'string' ||
      eventId.length < 8 ||
      eventId.length > 128)
  ) {
    return {
      valid: false,
      code: 'INVALID_EVENT_ID',
      message: 'eventId must be a string between 8 and 128 characters.',
    };
  }

  const listened = listenedDurationMs === undefined
    ? 0
    : listenedDurationMs;
  const duration = trackDurationMs == null ? null : trackDurationMs;

  if (
    !isBoundedMilliseconds(positionMs, true) ||
    !isBoundedMilliseconds(listened, true) ||
    (duration !== null && !isBoundedMilliseconds(duration, false))
  ) {
    return {
      valid: false,
      code: 'INVALID_PLAYBACK_DURATION',
      message: 'Playback positions and durations must be bounded integer milliseconds.',
    };
  }

  return {
    valid: true,
    value: {
      trackId,
      sessionId,
      eventId: typeof eventId === 'string' ? eventId : null,
      type,
      positionMs,
      listenedDurationMs: listened,
      trackDurationMs: duration,
    },
  };
}
