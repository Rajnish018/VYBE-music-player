import { stat } from 'node:fs/promises';
import path from 'node:path';

const MAX_HLS_SEGMENTS = 1_200;
const MAX_HLS_SEGMENT_BYTES = 16 * 1024 * 1024;
const MAX_HLS_PLAYLIST_BYTES = 256 * 1024;

export interface LocalHlsSegment {
  segmentIndex: number;
  durationMs: number;
  filePath: string;
  fileSize: number;
}

export async function parseGeneratedHlsPlaylist(
  playlist: string,
  directory: string,
  expectedDurationSeconds: number,
): Promise<LocalHlsSegment[]> {
  if (
    Buffer.byteLength(playlist, 'utf8') > MAX_HLS_PLAYLIST_BYTES ||
    !Number.isFinite(expectedDurationSeconds) ||
    expectedDurationSeconds <= 0
  ) {
    throw new Error('Generated HLS playlist is outside supported limits.');
  }

  const lines = playlist
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines[0] !== '#EXTM3U' || lines.at(-1) !== '#EXT-X-ENDLIST') {
    throw new Error('Generated HLS playlist is incomplete.');
  }

  const segments: LocalHlsSegment[] = [];
  let pendingDuration: number | undefined;

  for (const line of lines.slice(1, -1)) {
    if (line.startsWith('#EXTINF:')) {
      if (pendingDuration !== undefined) {
        throw new Error('Generated HLS playlist has an incomplete segment.');
      }

      const match = /^#EXTINF:([0-9]+(?:\.[0-9]+)?),?$/.exec(line);
      const seconds = match ? Number(match[1]) : NaN;
      if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 20) {
        throw new Error('Generated HLS segment duration is invalid.');
      }
      pendingDuration = seconds;
      continue;
    }

    if (line.startsWith('#')) {
      if (
        /^#EXT-X-(?:VERSION:\d+|TARGETDURATION:\d+|MEDIA-SEQUENCE:\d+|PLAYLIST-TYPE:VOD|INDEPENDENT-SEGMENTS)$/.test(
          line,
        )
      ) {
        continue;
      }
      throw new Error('Generated HLS playlist contains an unsupported directive.');
    }

    const match = /^segment_(\d{5})\.ts$/.exec(line);
    if (!match || pendingDuration === undefined) {
      throw new Error('Generated HLS playlist contains an invalid segment path.');
    }
    if (segments.length >= MAX_HLS_SEGMENTS) {
      throw new Error('Generated HLS playlist contains too many segments.');
    }

    const segmentIndex = Number(match[1]);
    if (segmentIndex !== segments.length) {
      throw new Error('Generated HLS segment sequence is not contiguous.');
    }

    const filePath = path.join(directory, line);
    const fileStats = await stat(filePath);
    if (
      !fileStats.isFile() ||
      fileStats.size <= 0 ||
      fileStats.size > MAX_HLS_SEGMENT_BYTES
    ) {
      throw new Error('Generated HLS segment size is invalid.');
    }

    segments.push({
      segmentIndex,
      durationMs: Math.round(pendingDuration * 1000),
      filePath,
      fileSize: fileStats.size,
    });
    pendingDuration = undefined;
  }

  if (pendingDuration !== undefined || segments.length === 0) {
    throw new Error('Generated HLS playlist has no complete segments.');
  }

  const actualDurationSeconds = segments.reduce(
    (total, segment) => total + segment.durationMs / 1000,
    0,
  );
  const allowedDifferenceSeconds = Math.max(2, expectedDurationSeconds * 0.02);
  if (
    Math.abs(actualDurationSeconds - expectedDurationSeconds) >
    allowedDifferenceSeconds
  ) {
    throw new Error('Generated HLS duration does not match the rendition.');
  }

  return segments;
}
