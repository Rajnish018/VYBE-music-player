export type RankingEvaluationCase = {
  rankedTrackIds: string[];
  relevantTrackIds: string[];
};

export type RankingEvaluationMetrics = {
  cutoff: number;
  evaluatedCases: number;
  ndcgAtK: number | null;
  recallAtK: number | null;
  catalogCoverage: number;
};

export function evaluateRankings(
  cases: RankingEvaluationCase[],
  cutoff: number,
  catalogTrackCount: number,
): RankingEvaluationMetrics {
  if (!Number.isInteger(cutoff) || cutoff < 1) {
    throw new RangeError('cutoff must be a positive integer.');
  }
  if (!Number.isInteger(catalogTrackCount) || catalogTrackCount < 1) {
    throw new RangeError('catalogTrackCount must be a positive integer.');
  }

  let evaluatedCases = 0;
  let ndcgTotal = 0;
  let recallTotal = 0;
  const recommendedTracks = new Set<string>();

  for (const evaluationCase of cases) {
    const rankedTrackIds = [...new Set(evaluationCase.rankedTrackIds)].slice(0, cutoff);
    rankedTrackIds.forEach((trackId) => recommendedTracks.add(trackId));
    const relevantTrackIds = new Set(evaluationCase.relevantTrackIds);
    if (relevantTrackIds.size === 0) {
      continue;
    }

    evaluatedCases += 1;
    let hits = 0;
    let discountedGain = 0;
    rankedTrackIds.forEach((trackId, index) => {
      if (relevantTrackIds.has(trackId)) {
        hits += 1;
        discountedGain += 1 / Math.log2(index + 2);
      }
    });

    const idealHits = Math.min(relevantTrackIds.size, cutoff);
    const idealGain = Array.from(
      { length: idealHits },
      (_, index) => 1 / Math.log2(index + 2),
    ).reduce((sum, gain) => sum + gain, 0);
    ndcgTotal += discountedGain / idealGain;
    recallTotal += hits / relevantTrackIds.size;
  }

  if (recommendedTracks.size > catalogTrackCount) {
    throw new RangeError('catalogTrackCount is smaller than the unique recommendations.');
  }

  return {
    cutoff,
    evaluatedCases,
    ndcgAtK: evaluatedCases ? ndcgTotal / evaluatedCases : null,
    recallAtK: evaluatedCases ? recallTotal / evaluatedCases : null,
    catalogCoverage: recommendedTracks.size / catalogTrackCount,
  };
}
