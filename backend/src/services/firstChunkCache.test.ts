import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { beforeEach, describe, it } from 'node:test';

import {
  clearFirstChunkCache,
  FIRST_CHUNK_MAX_BYTES,
  getCachedFirstChunk,
  getFirstChunkCacheStats,
  invalidateFirstChunk,
  readStreamPrefix,
  resolveCachedPrefixRange,
  setCachedFirstChunk,
  warmFirstChunk,
} from './firstChunkCache';

describe('firstChunkCache', () => {
  beforeEach(() => {
    clearFirstChunkCache();
  });

  it('stores and retrieves valid prefix buffers and rejects oversized ones', () => {
    const sample = Buffer.from('hello-audio');
    setCachedFirstChunk('node-1', sample, 1024);
    const cached = getCachedFirstChunk('node-1');
    assert.ok(cached);
    assert.equal(cached.fileSize, 1024);
    assert.deepEqual(cached.buffer, sample);

    const oversized = Buffer.alloc(FIRST_CHUNK_MAX_BYTES + 1, 1);
    setCachedFirstChunk('node-big', oversized, oversized.length);
    assert.equal(getCachedFirstChunk('node-big'), null);
  });

  it('resolves exact and capped byte-0 slices and rejects non-zero starts', () => {
    const data = Buffer.from('0123456789');
    setCachedFirstChunk('node-slice', data, 1000);
    const cached = getCachedFirstChunk('node-slice');
    assert.ok(cached);

    assert.equal(resolveCachedPrefixRange(cached, 1, 5), null);

    const probe = resolveCachedPrefixRange(cached, 0, 1);
    assert.deepEqual(probe, { start: 0, end: 1, data: Buffer.from('01') });

    const capped = resolveCachedPrefixRange(cached, 0, 999);
    assert.deepEqual(capped, { start: 0, end: 9, data });
  });

  it('evicts the least recently used entry when capacity is exceeded', () => {
    for (let i = 0; i < 24; i += 1) {
      setCachedFirstChunk(`node-${i}`, Buffer.from([i]), 10);
    }
    // Touch node-0 so node-1 becomes oldest.
    assert.ok(getCachedFirstChunk('node-0'));
    setCachedFirstChunk('node-24', Buffer.from([24]), 10);

    assert.ok(getCachedFirstChunk('node-0'));
    assert.equal(getCachedFirstChunk('node-1'), null);
    assert.ok(getCachedFirstChunk('node-24'));
    assert.equal(getFirstChunkCacheStats().entries, 24);
  });

  it('reads at most maxBytes from a stream and destroys it early', async () => {
    let destroyed = false;
    const source = new Readable({
      read() {
        this.push(Buffer.from('abcdef'));
        this.push(Buffer.from('ghijkl'));
        this.push(null);
      },
      destroy(err, cb) {
        destroyed = true;
        cb(err);
      },
    });

    const prefix = await readStreamPrefix(source, 8);
    assert.equal(prefix.toString('utf8'), 'abcdefgh');
    assert.equal(destroyed, true);
  });

  it('deduplicates concurrent warmFirstChunk calls and supports invalidation', async () => {
    let openCount = 0;
    const openStream = async () => {
      openCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
      return Readable.from([Buffer.from('chunk-data')]);
    };

    const [a, b] = await Promise.all([
      warmFirstChunk('node-warm', 100, openStream),
      warmFirstChunk('node-warm', 100, openStream),
    ]);
    assert.equal(openCount, 1);
    assert.equal(a?.toString('utf8'), 'chunk-data');
    assert.equal(b?.toString('utf8'), 'chunk-data');

    invalidateFirstChunk('node-warm');
    assert.equal(getCachedFirstChunk('node-warm'), null);
  });
});
