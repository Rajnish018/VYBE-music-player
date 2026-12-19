import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.resetModules();
});

it('reuses an upload key for an identical retry and rotates it after success', async () => {
  const {
    clearUploadIdempotencyKey,
    getUploadIdempotencyKey,
  } = await import('../src/api/adminApi.js');
  const audio = new File(['audio bytes'], 'track.mp3', {
    type: 'audio/mpeg',
    lastModified: 1,
  });

  function makeFormData() {
    const formData = new FormData();
    formData.append('title', 'Track');
    formData.append('audio', audio);
    return formData;
  }

  const firstRequest = makeFormData();
  const key = getUploadIdempotencyKey(firstRequest);

  expect(getUploadIdempotencyKey(makeFormData())).toBe(key);

  clearUploadIdempotencyKey(firstRequest);

  expect(getUploadIdempotencyKey(makeFormData())).not.toBe(key);
});
