/**
 * Recommendation generation is intentionally conservative with database
 * connections. A single request fans out into several independent reads and
 * must coexist with library and playback traffic in Prisma's connection pool.
 * A three-query ceiling leaves capacity for normal library/playback requests
 * while still allowing a recommendation to finish well within the HTTP budget.
 */
const MAX_CONCURRENT_RECOMMENDATION_QUERIES = 3;

let activeQueries = 0;
const waitingQueue: Array<() => void> = [];

async function acquireSlot(): Promise<void> {
  if (activeQueries < MAX_CONCURRENT_RECOMMENDATION_QUERIES) {
    activeQueries++;
    return;
  }

  await new Promise<void>((resolve) => {
    waitingQueue.push(resolve);
  });
}

function releaseSlot(): void {
  const next = waitingQueue.shift();

  if (next) {
    // Hand the existing slot directly to the next waiting query.
    next();
  } else {
    activeQueries--;
  }
}

export async function withRecommendationDbLimit<T>(
  operation: () => Promise<T>
): Promise<T> {
  await acquireSlot();

  try {
    return await operation();
  } finally {
    releaseSlot();
  }
}

// Generation is limited separately from individual queries. Without this,
// tracks, albums, and artists can each queue a large batch of reads after a
// simultaneous cache miss. The database-query limit alone does not prevent
// that request stampede or its long tail of queued work.
const MAX_CONCURRENT_RECOMMENDATION_GENERATIONS = 2;
let activeGenerations = 0;
const generationQueue: Array<() => void> = [];

async function acquireGenerationSlot(): Promise<void> {
  if (activeGenerations < MAX_CONCURRENT_RECOMMENDATION_GENERATIONS) {
    activeGenerations++;
    return;
  }

  await new Promise<void>((resolve) => generationQueue.push(resolve));
}

function releaseGenerationSlot(): void {
  const next = generationQueue.shift();
  if (next) next();
  else activeGenerations--;
}

export async function withRecommendationGenerationLimit<T>(
  operation: () => Promise<T>,
): Promise<T> {
  await acquireGenerationSlot();
  try {
    return await operation();
  } finally {
    releaseGenerationSlot();
  }
}

/**
 * Shares a cache-miss calculation among concurrent requests in this API
 * process. Redis remains the cross-process cache; this closes the short race
 * between a cache miss and its write.
 */
const inFlightRecommendations = new Map<string, Promise<unknown>>();

export function coalesceRecommendation<T>(
  key: string,
  operation: () => Promise<T>,
): Promise<T> {
  const current = inFlightRecommendations.get(key) as Promise<T> | undefined;
  if (current) return current;

  const pending = operation().finally(() => {
    if (inFlightRecommendations.get(key) === pending) {
      inFlightRecommendations.delete(key);
    }
  });

  inFlightRecommendations.set(key, pending);
  return pending;
}
