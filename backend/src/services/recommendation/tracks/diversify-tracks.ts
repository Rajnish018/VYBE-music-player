import { diversify } from '../../../utils/recommendationScoring';

export function diversifyTracks<
  T extends {
    id: string;
    artistKey: string;
    albumKey: string;
    genreKey?: string;
    score: number;
  },
>(
  tracks: T[],
  limit: number,
): T[] {
  return diversify(tracks, limit);
}