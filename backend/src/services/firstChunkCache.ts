import type { Readable } from 'node:stream';

export const FIRST_CHUNK_MAX_BYTES = 512 * 1024; // 512 KiB
const FIRST_CHUNK_MAX_ENTRIES = 24; // ~12 MiB upper bound in RAM
const FIRST_CHUNK_TTL_MS = 10 * 60 * 1000; // 10 minutes

interface CachedChunk {
  buffer: Buffer;
  fileSize: number;
  expiresAt: number;
}

const chunkCache = new Map<string, CachedChunk>();
const inFlightWarms = new Map<string, Promise<Buffer | null>>();

function pruneIfNeeded(): void {
  const now = Date.now();
  for (const [key, entry] of chunkCache.entries()) {
    if (entry.expiresAt <= now) {
      chunkCache.delete(key);
    }
  }
  while (chunkCache.size >= FIRST_CHUNK_MAX_ENTRIES) {
    const oldestKey = chunkCache.keys().next().value;
    if (oldestKey === undefined) break;
    chunkCache.delete(oldestKey);
  }
}

export function getCachedFirstChunk(key: string): CachedChunk | null {
  if (!key) return null;
  const entry = chunkCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    chunkCache.delete(key);
    return null;
  }
  // Refresh LRU recency.
  chunkCache.delete(key);
  chunkCache.set(key, entry);
  return entry;
}

export function setCachedFirstChunk(key: string, buffer: Buffer, fileSize: number): void {
  if (!key || !Buffer.isBuffer(buffer) || buffer.length === 0) return;
  if (buffer.length > FIRST_CHUNK_MAX_BYTES) return;
  if (!Number.isSafeInteger(fileSize) || fileSize <= 0) return;

  pruneIfNeeded();
  chunkCache.delete(key);
  chunkCache.set(key, {
    buffer,
    fileSize,
    expiresAt: Date.now() + FIRST_CHUNK_TTL_MS,
  });
}

export function invalidateFirstChunk(key: string): void {
  if (!key) return;
  chunkCache.delete(key);
}

export function clearFirstChunkCache(): void {
  chunkCache.clear();
  inFlightWarms.clear();
}

export function getFirstChunkCacheStats() {
  return {
    entries: chunkCache.size,
    inFlight: inFlightWarms.size,
  };
}

/**
 * Resolves a safe byte slice from a cached prefix buffer for HTTP Range
 * responses starting at byte 0. Returns null when the range cannot be served
 * from the prefix cache.
 */
export function resolveCachedPrefixRange(
  cached: CachedChunk,
  start: number,
  requestedEnd: number,
): { start: number; end: number; data: Buffer } | null {
  if (start !== 0) return null;
  if (cached.buffer.length === 0) return null;
  const maxCachedEnd = cached.buffer.length - 1;
  const end = Math.min(requestedEnd, maxCachedEnd);
  if (end < 0) return null;
  const data = end === maxCachedEnd
    ? cached.buffer
    : cached.buffer.subarray(0, end + 1);
  return { start: 0, end, data };
}

/**
 * Collects up to `maxBytes` from a readable stream into a single Buffer,
 * destroying the source stream once enough bytes are buffered.
 */
export function readStreamPrefix(stream: Readable, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const cleanup = () => {
      stream.removeListener('data', onData);
      stream.removeListener('end', onEnd);
      stream.removeListener('error', onError);
    };

    const finish = (err: Error | null, result?: Buffer) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (!stream.destroyed) {
        try {
          stream.destroy();
        } catch {
          // Ignore destroy errors.
        }
      }
      if (err) reject(err);
      else resolve(result || Buffer.alloc(0));
    };

    const onData = (raw: Buffer | Uint8Array | string) => {
      const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      const remaining = maxBytes - total;
      if (remaining <= 0) {
        finish(null, Buffer.concat(chunks, total));
        return;
      }
      if (buf.length >= remaining) {
        chunks.push(buf.subarray(0, remaining));
        total += remaining;
        finish(null, Buffer.concat(chunks, total));
      } else {
        chunks.push(buf);
        total += buf.length;
      }
    };

    const onEnd = () => finish(null, Buffer.concat(chunks, total));
    const onError = (err: Error) => finish(err);

    stream.on('data', onData);
    stream.once('end', onEnd);
    stream.once('error', onError);
  });
}

/**
 * Pre-warms the first 512 KiB of a MEGA track in RAM with single-flight
 * deduplication so concurrent requests never trigger duplicate MEGA downloads.
 */
export function warmFirstChunk(
  key: string,
  fileSize: number,
  openStream: (range: { start: number; end: number }) => Promise<Readable>,
): Promise<Buffer | null> {
  if (!key || !Number.isSafeInteger(fileSize) || fileSize <= 0) {
    return Promise.resolve(null);
  }

  const existing = getCachedFirstChunk(key);
  if (existing && existing.fileSize === fileSize) {
    return Promise.resolve(existing.buffer);
  }

  const pending = inFlightWarms.get(key);
  if (pending) {
    return pending;
  }

  const prefixBytes = Math.min(FIRST_CHUNK_MAX_BYTES, fileSize);
  const promise = openStream({ start: 0, end: prefixBytes - 1 })
    .then((stream) => readStreamPrefix(stream, prefixBytes))
    .then((buffer) => {
      if (buffer.length > 0) {
        setCachedFirstChunk(key, buffer, fileSize);
        return buffer;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      inFlightWarms.delete(key);
    });

  inFlightWarms.set(key, promise);
  return promise;
}
