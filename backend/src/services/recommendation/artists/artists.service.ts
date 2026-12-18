import { getUserArtistSignals } from './get-user-artist-signals';
import { getArtistCandidates } from './get-artist-candidates';
import { getArtistStatistics } from './get-artist-statistics';
import { scoreArtists } from './score-artists';
import { deduplicateArtists } from './deduplicate-artists';

export async function getArtistRecommendations(
  userId: string,
  limit: number,
) {
  // 1. Fetch user signals.
  const signals = await getUserArtistSignals(userId);

  // 2. Retrieve eligible artist candidates.
  const candidates = await getArtistCandidates(
    userId,
    signals,
  );

  if (!candidates.length) {
    return [];
  }

  // 3. Calculate artist statistics and genres.
  const statistics = await getArtistStatistics(
    userId,
    candidates.map(({ id }) => id),
  );

  // 4. Calculate recommendation scores.
  const scoredArtists = scoreArtists(
    candidates,
    signals,
    statistics,
  );

  // 5. Remove duplicate artist names.
  const uniqueArtists = deduplicateArtists(
    scoredArtists,
  );

  // 6. Return the highest-ranked recommendations.
  return uniqueArtists.slice(0, limit);
}

export const artistsService = {
  recommendations: getArtistRecommendations,
};