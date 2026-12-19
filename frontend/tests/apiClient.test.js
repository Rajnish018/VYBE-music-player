import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

it('does not log the API base URL when the client module loads', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});

  await import('../src/api/client.js');

  expect(log).not.toHaveBeenCalled();
});
