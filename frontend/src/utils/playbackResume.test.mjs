import test from 'node:test';
import assert from 'node:assert/strict';

import {
  toSafeSeconds,
  clampResumePosition,
  resolveRestoredPlaybackState,
  shouldIgnoreYouTubeTimeUpdate,
} from './playbackResume.js';

test('toSafeSeconds guards invalid, negative, and excessive values', () => {
  assert.equal(toSafeSeconds(-10), 0);
  assert.equal(toSafeSeconds('abc'), 0);
  assert.equal(toSafeSeconds(null), 0);
  assert.equal(toSafeSeconds(42.5), 42.5);
  assert.equal(toSafeSeconds(999999), 24 * 60 * 60);
});

test('clampResumePosition resets finished tracks and live streams', () => {
  assert.equal(clampResumePosition({ position: 120, duration: 240 }), 120);
  assert.equal(clampResumePosition({ position: 239, duration: 240 }), 0);
  assert.equal(clampResumePosition({ position: 300, duration: 240 }), 0);
  assert.equal(clampResumePosition({ position: 120, duration: 240, isLive: true }), 0);
  assert.equal(clampResumePosition({ position: 88, duration: 0 }), 88);
});

test('resolveRestoredPlaybackState prefers fresher localStorage snapshot over stale server state', () => {
  const result = resolveRestoredPlaybackState({
    localState: { trackId: 'yt-1', currentTime: 95, duration: 210, savedAt: 20000 },
    serverState: { trackId: 'yt-1', position: 42, duration: 210, updatedAt: 10000 },
  });
  assert.equal(result.source, 'local');
  assert.equal(result.trackId, 'yt-1');
  assert.equal(result.currentTime, 95);
});

test('resolveRestoredPlaybackState ignores immediate transient 0 from server within 5 seconds', () => {
  const result = resolveRestoredPlaybackState({
    localState: { trackId: 'yt-1', currentTime: 64, duration: 210, savedAt: 20000 },
    serverState: { trackId: 'yt-1', position: 0, duration: 210, updatedAt: 22000 },
  });
  assert.equal(result.source, 'local');
  assert.equal(result.currentTime, 64);
});

test('resolveRestoredPlaybackState chooses newer server track when local is older', () => {
  const result = resolveRestoredPlaybackState({
    localState: { trackId: 'track-a', currentTime: 30, duration: 180, savedAt: 1000 },
    serverState: { trackId: 'track-b', position: 77, duration: 200, updatedAt: 5000 },
  });
  assert.equal(result.source, 'server');
  assert.equal(result.trackId, 'track-b');
  assert.equal(result.currentTime, 77);
});

test('shouldIgnoreYouTubeTimeUpdate blocks transient zero poll before pending seek completes', () => {
  const pendingSeek = { trackId: 'yt-99', time: 80, confirmed: false };
  assert.equal(
    shouldIgnoreYouTubeTimeUpdate({ reportedTime: 0, pendingSeek, activeTrackId: 'yt-99' }),
    true,
  );
  assert.equal(
    shouldIgnoreYouTubeTimeUpdate({ reportedTime: 0.4, pendingSeek, activeTrackId: 'yt-99' }),
    true,
  );
  assert.equal(
    shouldIgnoreYouTubeTimeUpdate({ reportedTime: 79.5, pendingSeek, activeTrackId: 'yt-99' }),
    false,
  );
  assert.equal(
    shouldIgnoreYouTubeTimeUpdate({
      reportedTime: 0,
      pendingSeek: { ...pendingSeek, confirmed: true },
      activeTrackId: 'yt-99',
    }),
    false,
  );
});
