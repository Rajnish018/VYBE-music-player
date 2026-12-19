import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import FollowingArtistsSection from '../src/components/FollowingArtistsSection';
import publicArtistsApi from '../src/api/publicArtistsApi';

vi.mock('../src/components/CoverImage', () => ({ default: () => <span /> }));
afterEach(cleanup);

it('loads followed artists and releases page by page and saves the updates preference', async () => {
  const following = vi.spyOn(publicArtistsApi, 'following')
    .mockResolvedValueOnce({ artists: [{ id: 'a', name: 'Artist A' }], nextCursor: 'artist-next' })
    .mockResolvedValueOnce({ artists: [{ id: 'b', name: 'Artist B' }] });
  const feed = vi.spyOn(publicArtistsApi, 'followingReleases')
    .mockResolvedValueOnce({ enabled: true, releases: [{ id: 'one', kind: 'track', name: 'Single One', artist: 'Artist A', releaseDate: '2026-12-01T00:00:00Z' }], nextCursor: 'release-next' })
    .mockResolvedValueOnce({ enabled: true, releases: [{ id: 'two', kind: 'album', type: 'ALBUM', name: 'Album Two', artist: 'Artist B', releaseDate: '2026-11-01T00:00:00Z' }] });
  const update = vi.spyOn(publicArtistsApi, 'updatePreferences').mockResolvedValue({ enabled: false });
  const selectTrack = vi.fn();
  render(<MemoryRouter><FollowingArtistsSection token="token" onSelectTrack={selectTrack} /></MemoryRouter>);
  expect(await screen.findByText('Artist A')).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: /Single One/ }));
  expect(selectTrack).toHaveBeenCalledWith('one', expect.arrayContaining([expect.objectContaining({ id: 'one' })]), true);
  fireEvent.click(screen.getByRole('button', { name: 'Load more artists' }));
  fireEvent.click(screen.getByRole('button', { name: 'Load more releases' }));
  expect(await screen.findByText('Artist B')).toBeTruthy();
  expect(await screen.findByText('Album Two')).toBeTruthy();
  expect(following).toHaveBeenLastCalledWith('token', { limit: 20, cursor: 'artist-next' });
  expect(feed).toHaveBeenLastCalledWith('token', { limit: 12, cursor: 'release-next' });
  fireEvent.click(screen.getByRole('button', { name: 'Updates on' }));
  await waitFor(() => expect(update).toHaveBeenCalledWith('token', false));
  expect(await screen.findByText('Followed-artist updates are turned off.')).toBeTruthy();
  expect(screen.queryByText('Album Two')).toBeNull();
});

it('shows a retryable error when the feed cannot load', async () => {
  vi.spyOn(publicArtistsApi, 'following').mockResolvedValue({ artists: [] });
  vi.spyOn(publicArtistsApi, 'followingReleases')
    .mockRejectedValueOnce(new Error('Connection lost'))
    .mockResolvedValueOnce({ enabled: true, releases: [] });
  render(<MemoryRouter><FollowingArtistsSection token="token" /></MemoryRouter>);
  expect((await screen.findByRole('alert')).textContent).toContain('Connection lost');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('No releases available yet.')).toBeTruthy();
});
