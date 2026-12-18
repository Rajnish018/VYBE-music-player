export type RecommendationSignals = {
  favorite: number;
  history: number;
  artist: number;
  metadata: number;
  popularity: number;
  discovery: number;
  seedSimilarity?: number;
  skipPenalty?: number;
  freshness?: number;
  isSeeded?: boolean;
};

export const RECOMMENDATION_WEIGHTS = {
  favorite: 0.28,
  history: 0.27,
  artist: 0.18,
  metadata: 0.17,
  popularity: 0.10,
} as const;

export const SEEDED_RECOMMENDATION_WEIGHTS = {
  seedSimilarity: 0.50,
  favorite: 0.20,
  history: 0.15,
  popularity: 0.15,
} as const;

export function clampScore(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

export function recencyWeight(ageMs: number, halfLifeDays = 30): number {
  const ageDays = Math.max(0, ageMs) / 86_400_000;
  return Math.pow(2, -ageDays / Math.max(1, halfLifeDays));
}

export function scoreRecommendation(signals: RecommendationSignals): number {
  const skipPenalty = clampScore(signals.skipPenalty ?? 0) * 0.35;
  const freshnessBoost = clampScore(signals.freshness ?? 0) * 0.05;

  if (signals.isSeeded) {
    const seedSimilarity = clampScore(signals.seedSimilarity ?? signals.metadata);
    const base =
      seedSimilarity * SEEDED_RECOMMENDATION_WEIGHTS.seedSimilarity +
      clampScore(signals.favorite) * SEEDED_RECOMMENDATION_WEIGHTS.favorite +
      clampScore(signals.history) * SEEDED_RECOMMENDATION_WEIGHTS.history +
      clampScore(signals.popularity) * SEEDED_RECOMMENDATION_WEIGHTS.popularity;
    return clampScore(base + freshnessBoost - skipPenalty);
  }

  const weights = RECOMMENDATION_WEIGHTS;
  const base = Object.entries(weights).reduce((sum, [key, weight]) => {
    return sum + clampScore(signals[key as keyof typeof weights]) * weight;
  }, 0);
  // Keep cold-start discovery boost small so genuine weak relevance signals still win.
  const discoveryBoost = clampScore(signals.discovery) * 0.03;
  return clampScore(base + freshnessBoost + discoveryBoost - skipPenalty);
}

export function deduplicateTrackCandidates<
  T extends {
    id: string;
    normalizedTitle?: string | null;
    normalizedArtist?: string | null;
    version?: string | null;
    score: number;
    musicFiles?: Array<{ audioHash?: string | null }>;
  },
>(candidates: T[]): T[] {
  const ordered = [...candidates].sort((a, b) => {
    const scoreDiff = b.score - a.score;
    if (Math.abs(scoreDiff) > 1e-9) return scoreDiff;
    const aOriginal = a.version === 'ORIGINAL' ? 0 : 1;
    const bOriginal = b.version === 'ORIGINAL' ? 0 : 1;
    if (aOriginal !== bOriginal) return aOriginal - bOriginal;
    return a.id.localeCompare(b.id);
  });

  const seenHashes = new Set<string>();
  const seenTitleArtists = new Set<string>();
  const result: T[] = [];

  for (const candidate of ordered) {
    const audioHash = candidate.musicFiles?.find((file) => file?.audioHash)?.audioHash?.trim();
    if (audioHash && seenHashes.has(audioHash)) {
      continue;
    }

    const title = String(candidate.normalizedTitle || '').trim();
    const artist = String(candidate.normalizedArtist || '').trim();
    const titleArtistKey = title && artist ? `${title}::${artist}` : '';
    if (titleArtistKey && seenTitleArtists.has(titleArtistKey)) {
      continue;
    }

    if (audioHash) seenHashes.add(audioHash);
    if (titleArtistKey) seenTitleArtists.add(titleArtistKey);
    result.push(candidate);
  }

  return result;
}

export function diversify<
  T extends { id: string; artistKey: string; albumKey: string; genreKey?: string; score: number },
>(
  candidates: T[],
  limit: number,
  artistLimit = 2,
  albumLimit = 2,
  genreLimit = 4,
): T[] {
  const remaining = [...candidates].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const result: T[] = [];
  const artists = new Map<string, number>();
  const albums = new Map<string, number>();
  const genres = new Map<string, number>();

  while (remaining.length && result.length < limit) {
    let index = remaining.findIndex((item) => {
      const artistOk = (artists.get(item.artistKey) ?? 0) < artistLimit;
      const albumOk = (albums.get(item.albumKey) ?? 0) < albumLimit;
      const genreOk = !item.genreKey || (genres.get(item.genreKey) ?? 0) < genreLimit;
      return artistOk && albumOk && genreOk;
    });

    if (index < 0) {
      index = remaining.findIndex((item) =>
        (artists.get(item.artistKey) ?? 0) < artistLimit &&
        (albums.get(item.albumKey) ?? 0) < albumLimit);
    }

    if (index < 0) index = 0;

    const [item] = remaining.splice(index, 1);
    result.push(item);
    artists.set(item.artistKey, (artists.get(item.artistKey) ?? 0) + 1);
    albums.set(item.albumKey, (albums.get(item.albumKey) ?? 0) + 1);
    if (item.genreKey) {
      genres.set(item.genreKey, (genres.get(item.genreKey) ?? 0) + 1);
    }
  }
  return result;
}
