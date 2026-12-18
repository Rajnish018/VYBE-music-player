import dotenv from 'dotenv';
import path from 'node:path';
import { prisma } from '../config/db';
import { recommendationService } from '../services/recommendationService';
import { evaluateRankings, type RankingEvaluationCase } from '../utils/recommendationEvaluation';

dotenv.config({ path: path.join(__dirname, '../../.env') });
dotenv.config({ path: path.join(__dirname, '../../../.env') });

/**
 * Offline sanitized recommendation evaluation on a time-based holdout split.
 * Strips all user and session identifiers before evaluating NDCG@K, Recall@K,
 * and catalog coverage via evaluateRankings().
 */
export async function runSanitizedEvaluation(options: { cutoff?: number; lookbackDays?: number; holdoutRatio?: number } = {}) {
  const cutoff = options.cutoff ?? 12;
  const lookbackDays = options.lookbackDays ?? 30;
  const holdoutRatio = options.holdoutRatio ?? 0.25;

  const now = Date.now();
  const windowStart = new Date(now - lookbackDays * 86_400_000);
  const splitDate = new Date(now - Math.round(lookbackDays * holdoutRatio) * 86_400_000);

  const [catalogTrackCount, positiveHoldouts] = await Promise.all([
    prisma.track.count({
      where: { status: 'ACTIVE', musicFiles: { some: {} }, isPublic: true },
    }),
    prisma.playbackEvent.findMany({
      where: {
        createdAt: { gte: splitDate },
        type: { in: ['COMPLETE', 'REPLAY'] },
      },
      select: { userId: true, trackId: true },
    }),
  ]);

  if (catalogTrackCount === 0 || positiveHoldouts.length === 0) {
    return {
      windowStart: windowStart.toISOString(),
      splitDate: splitDate.toISOString(),
      catalogTrackCount,
      metrics: null,
      note: 'Insufficient holdout completion/replay events for offline evaluation.',
    };
  }

  const relevantByUser = new Map<string, Set<string>>();
  for (const row of positiveHoldouts) {
    const set = relevantByUser.get(row.userId) || new Set<string>();
    set.add(row.trackId);
    relevantByUser.set(row.userId, set);
  }

  // Strip user IDs into anonymous evaluation cases containing only track IDs.
  const cases: RankingEvaluationCase[] = [];
  for (const [userId, relevantSet] of relevantByUser.entries()) {
    const ranked = await recommendationService.tracks(userId, cutoff);
    cases.push({
      rankedTrackIds: ranked.map((track) => track.id),
      relevantTrackIds: [...relevantSet],
    });
  }

  const metrics = evaluateRankings(cases, cutoff, catalogTrackCount);
  return {
    windowStart: windowStart.toISOString(),
    splitDate: splitDate.toISOString(),
    catalogTrackCount,
    metrics,
  };
}

if (require.main === module) {
  runSanitizedEvaluation()
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
      return prisma.$disconnect();
    })
    .catch(async (error) => {
      console.error('[EVALUATION] Offline recommendation evaluation failed:', error);
      await prisma.$disconnect();
      process.exit(1);
    });
}
