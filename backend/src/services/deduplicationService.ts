import { prisma } from '../config/db';
import { Track } from '@prisma/client';

/**
 * Normalize a track title for database-level duplicate detection.
 *
 * The function is deterministic because its output is stored in
 * Track.normalizedTitle. It removes common YouTube/download noise while
 * preserving meaningful title information.
 */
export function normalizeTitle(title: string): string {
  if (!title) return '';

  let clean = String(title).toLowerCase();

  // Normalize filename separators.
  clean = clean.replace(/_+/g, ' ');

  // Remove bracketed content only when it contains recognizable release noise.
  clean = clean.replace(
    /[\(\[\{]([^\)\]\}]*)[\)\]\}]/g,
    (match, content: string) => {
      const noisePattern =
        /\b(?:official|video|audio|lyrics?|hd|hq|1080p|4k)\b|\b\d+(?:\.\d+)?\s*(?:kbps|k\/s|kbs|khz|hz)\b/i;

      return noisePattern.test(content) ? ' ' : match;
    },
  );

  // Remove bitrate / sample-rate metadata.
  clean = clean.replace(
    /\b\d+(?:\.\d+)?\s*(?:kbps|k\/s|kbs|khz|hz)\b/gi,
    ' ',
  );

  // Remove common video/audio labels wherever they occur.
  clean = clean.replace(
    /\b(?:official\s+music\s+video|official\s+video|official\s+audio|lyric\s+video|official\s+lyrics?|lyrics?|video|audio|hd|hq|1080p|4k)\b/gi,
    ' ',
  );

  // Remove trailing numeric download IDs, such as "- 26224".
  clean = clean.replace(/\s*[-–—]\s*\d+\s*$/g, ' ');

  // Remove a trailing standalone numeric ID.
  clean = clean.replace(/\s+\d+\s*$/g, ' ');

  // Treat punctuation and separators as whitespace so words do not merge.
  clean = clean.replace(/[-–—_]+/g, ' ');
  clean = clean.replace(/[.,/#!$%^&*;:{}=`~()[\]"']/g, ' ');

  return clean.replace(/\s+/g, ' ').trim();
}

/**
 * Normalize artist/channel names for duplicate detection.
 *
 * Removes common YouTube channel suffixes, including VEVO when it is appended
 * directly to the artist name (for example, "EdSheeranVEVO").
 */
export function normalizeArtist(artist: string): string {
  if (!artist) return '';

  let clean = String(artist).toLowerCase().trim();
  clean = clean.replace(/_+/g, ' ');

  // Remove suffixes only at the end, avoiding removal of meaningful words
  // in the middle of artist names.
  clean = clean.replace(
    /(?:\s*[-–—]?\s*(?:vevo|topic|official))+\s*$/i,
    '',
  );

  // Normalize punctuation while preserving word boundaries.
  clean = clean.replace(/[-–—_.,/#!$%^&*;:{}=`~()[\]"']/g, ' ');

  return clean.replace(/\s+/g, ' ').trim();
}

/**
 * Compute Levenshtein edit distance between two strings.
 */
export function getLevenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const matrix: number[][] = Array.from(
    { length: b.length + 1 },
    () => new Array<number>(a.length + 1).fill(0),
  );

  for (let i = 0; i <= b.length; i++) {
    matrix[i][0] = i;
  }

  for (let j = 0; j <= a.length; j++) {
    matrix[0][j] = j;
  }

  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1, // substitution
          matrix[i][j - 1] + 1,     // insertion
          matrix[i - 1][j] + 1,     // deletion
        );
      }
    }
  }

  return matrix[b.length][a.length];
}

/**
 * Return a similarity score in the range [0, 1].
 */
export function getStringSimilarity(a: string, b: string): number {
  if (a === b) return 1;

  const maxLength = Math.max(a.length, b.length);
  if (maxLength === 0) return 1;

  return 1 - getLevenshteinDistance(a, b) / maxLength;
}

export interface DeduplicationResult {
  matchType: 'EXACT_SOURCE' | 'EXACT_METADATA' | 'FUZZY_MATCH' | 'NONE';
  confidence: number;
  track: Track | null;
}

const YOUTUBE_PROVIDER = 'youtube';

/**
 * Build a canonical YouTube watch URL from a video ID.
 */
function youtubeWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
}

/**
 * Create a YouTube source link, treating a concurrent duplicate-source insert
 * as an idempotent operation. Other database errors are rethrown.
 */
async function createSourceLink(trackId: string, videoId: string): Promise<void> {
  try {
    await prisma.trackSource.create({
      data: {
        trackId,
        provider: YOUTUBE_PROVIDER,
        sourceId: videoId,
        sourceUrl: youtubeWatchUrl(videoId),
      },
    });
  } catch (error: unknown) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002'
    ) {
      return;
    }

    throw error;
  }
}

export class DeduplicationService {
  /**
   * Find an existing track using this order:
   * 1. Exact YouTube source ID.
   * 2. Exact normalized title + artist.
   * 3. Fuzzy title/artist similarity with a duration guard.
   */
  async findDuplicate(
    videoId: string,
    title: string,
    channelTitle: string,
    duration: number,
  ): Promise<DeduplicationResult> {
    // 1. Exact source match.
    const sourceMatch = await prisma.trackSource.findUnique({
      where: {
        provider_sourceId: {
          provider: YOUTUBE_PROVIDER,
          sourceId: videoId,
        },
      },
      include: {
        track: true,
      },
    });

    if (sourceMatch?.track) {
      return {
        matchType: 'EXACT_SOURCE',
        confidence: 1,
        track: sourceMatch.track,
      };
    }

    const normTitle = normalizeTitle(title);
    const normArtist = normalizeArtist(channelTitle);

    // Do not attempt metadata matching with empty normalized values.
    if (!normTitle || !normArtist) {
      return {
        matchType: 'NONE',
        confidence: 0,
        track: null,
      };
    }

    // 2. Exact normalized metadata match.
    const metadataMatch = await prisma.track.findFirst({
      where: {
        normalizedTitle: normTitle,
        normalizedArtist: normArtist,
      },
    });

    if (metadataMatch) {
      await createSourceLink(metadataMatch.id, videoId);

      return {
        matchType: 'EXACT_METADATA',
        confidence: 1,
        track: metadataMatch,
      };
    }

    // 3. Fuzzy metadata match. Keep the candidate set bounded.
    // Note: this is a bounded fallback, not a full-catalog fuzzy search.
    const candidates = await prisma.track.findMany({
      take: 100,
    });

    let bestCandidate: Track | null = null;
    let maxConfidence = 0;

    for (const candidate of candidates) {
      // Duration is an important guard against matching different songs.
      if (
        Number.isFinite(duration) &&
        duration > 0 &&
        Math.abs(candidate.duration - duration) > 15
      ) {
        continue;
      }

      const candidateTitle =
        candidate.normalizedTitle || normalizeTitle(candidate.title);
      const candidateArtist =
        candidate.normalizedArtist || normalizeArtist(candidate.artist);

      if (!candidateTitle || !candidateArtist) {
        continue;
      }

      const titleSimilarity = getStringSimilarity(candidateTitle, normTitle);
      const artistSimilarity = getStringSimilarity(candidateArtist, normArtist);

      // Require artist evidence as well as title similarity.
      const confidence = titleSimilarity * 0.7 + artistSimilarity * 0.3;

      if (confidence > maxConfidence) {
        maxConfidence = confidence;
        bestCandidate = candidate;
      }
    }

    if (bestCandidate && maxConfidence >= 0.85) {
      await createSourceLink(bestCandidate.id, videoId);

      return {
        matchType: 'FUZZY_MATCH',
        confidence: maxConfidence,
        track: bestCandidate,
      };
    }

    // Preserve the existing moderate-confidence behavior without linking
    // the source automatically.
    if (bestCandidate && maxConfidence >= 0.6) {
      return {
        matchType: 'FUZZY_MATCH',
        confidence: maxConfidence,
        track: bestCandidate,
      };
    }

    return {
      matchType: 'NONE',
      confidence: 0,
      track: null,
    };
  }

  /**
   * Explicitly associate a YouTube source with a Track.
   * Existing source associations are updated to the requested track.
   */
  async linkSourceToTrack(trackId: string, videoId: string): Promise<void> {
    const existing = await prisma.trackSource.findUnique({
      where: {
        provider_sourceId: {
          provider: YOUTUBE_PROVIDER,
          sourceId: videoId,
        },
      },
    });

    if (existing) {
      if (existing.trackId !== trackId) {
        await prisma.trackSource.update({
          where: {
            id: existing.id,
          },
          data: {
            trackId,
            sourceUrl: youtubeWatchUrl(videoId),
          },
        });
      }

      return;
    }

    await createSourceLink(trackId, videoId);
  }
}

export const deduplicationService = new DeduplicationService();
