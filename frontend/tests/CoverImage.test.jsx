import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import CoverImage from '../src/components/CoverImage';

vi.mock('../src/api', () => ({ API_BASE_URL: 'http://localhost:3000' }));

function deferred() {
  let resolve;
  const promise = new Promise((res) => { resolve = res; });
  return { promise, resolve };
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('shares an in-flight protected cover without cancelling another visible consumer', async () => {
  const pending = deferred();
  const fetchMock = vi.fn().mockReturnValue(pending.promise);
  vi.stubGlobal('fetch', fetchMock);
  class TestURL extends URL {}
  TestURL.createObjectURL = vi.fn().mockReturnValue('blob:cover');
  TestURL.revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', TestURL);
  const url = '/api/tracks/track-1/cover';
  const first = render(<CoverImage src={url} token="token" />);
  const second = render(<CoverImage src={url} token="token" />);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const signal = fetchMock.mock.calls[0][1].signal;
  first.unmount();
  expect(signal.aborted).toBe(false);
  await act(async () => pending.resolve({ ok: true, blob: async () => new Blob(['cover'], { type: 'image/jpeg' }) }));
  await waitFor(() => expect(second.container.querySelector('img')?.getAttribute('src')).toBe('blob:cover'));
});

it('does not share a protected cover request between different tokens', () => {
  const pending = deferred();
  const fetchMock = vi.fn().mockReturnValue(pending.promise);
  vi.stubGlobal('fetch', fetchMock);
  render(<><CoverImage src="/api/tracks/track-1/cover" token="first" /><CoverImage src="/api/tracks/track-1/cover" token="second" /></>);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('aborts a pending cover after its last consumer unmounts', () => {
  const pending = deferred();
  const fetchMock = vi.fn().mockReturnValue(pending.promise);
  vi.stubGlobal('fetch', fetchMock);
  const cover = render(<CoverImage src="/api/tracks/track-1/cover" token="token" />);
  const signal = fetchMock.mock.calls[0][1].signal;
  cover.unmount();
  expect(signal.aborted).toBe(true);
  render(<CoverImage src="/api/tracks/track-1/cover" token="token" />);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
