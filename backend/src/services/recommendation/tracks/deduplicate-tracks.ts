import { deduplicateTrackCandidates } from '../../../utils/recommendationScoring';

export function deduplicateTracks<T extends {
  id: string;
  normalizedTitle?: string | null;
  normalizedArtist?: string | null;
  version?: string | null;
  score: number;
  musicFiles?: Array<{ audioHash?: string | null }>;
}>(tracks: T[]): T[] {
  return deduplicateTrackCandidates(tracks);
}