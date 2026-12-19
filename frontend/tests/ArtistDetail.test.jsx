import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ArtistDetail from '../src/pages/Artists/ArtistDetail';
import { useAppStore } from '../src/store/appStore';
import publicArtistsApi from '../src/api/publicArtistsApi';

const artist = { id: 'artist-ameen', name: 'A R Ameen', normalizedName: 'a r ameen' };
const unrelatedTrack = {
  id: 'old-track', title: 'Ghar Kab Aaoge', album: 'Border 2',
  artists: [{ artist: { ...artist } }],
};
const actualTrack = { id: 'actual-track', title: 'Sitas Aspiration', album: 'Ramayana', artists: [] };

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function NavigateToAnotherArtist() {
  const navigate = useNavigate();
  return <button onClick={() => navigate('/artists/another%20artist')}>Open another artist</button>;
}

function renderArtist(initialEntry = '/artists/a%20r%20ameen') {
  vi.spyOn(publicArtistsApi, 'followStatus').mockResolvedValue({ followed: false });
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <NavigateToAnotherArtist />
      <Routes>
        <Route path="/artists/:artistKey" element={
          <ArtistDetail tracks={[unrelatedTrack]} token="test-token" onSelectTrack={vi.fn()} onTogglePlayback={vi.fn()} />
        } />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('artist detail loading', () => {
  it('does not show library fallback tracks while the authoritative artist catalog is loading', async () => {
    const pending = deferred();
    useAppStore.setState({
      artistDetailsByName: { 'a r ameen': artist },
      loadArtistByName: vi.fn().mockResolvedValue(artist),
      loadArtistTracks: vi.fn().mockReturnValue(pending.promise),
      loadArtistDiscovery: vi.fn().mockResolvedValue({ following: [] }),
    });
    renderArtist();
    expect(screen.queryByText('Ghar Kab Aaoge')).toBeNull();
    await act(async () => pending.resolve({ tracks: [actualTrack], songCount: 1, albumCount: 1 }));
    await waitFor(() => expect(screen.getByText('Sitas Aspiration')).toBeTruthy());
    expect(screen.queryByText('Ghar Kab Aaoge')).toBeNull();
  });

  it('keeps an empty catalog empty instead of showing library fallback tracks', async () => {
    useAppStore.setState({
      artistDetailsByName: { 'a r ameen': artist },
      loadArtistByName: vi.fn().mockResolvedValue(artist),
      loadArtistTracks: vi.fn().mockResolvedValue({ tracks: [], songCount: 0, albumCount: 0 }),
      loadArtistDiscovery: vi.fn().mockResolvedValue({ following: [] }),
    });
    renderArtist();
    await waitFor(() => expect(screen.getByText('0 songs · 0 albums')).toBeTruthy());
    expect(screen.queryByText('Ghar Kab Aaoge')).toBeNull();
    expect(screen.getByText('0 songs · 0 albums')).toBeTruthy();
  });

  it('starts loading tracks from the selected artist immediately without a name lookup', async () => {
    const pending = deferred();
    const loadArtistByName = vi.fn();
    const loadArtistTracks = vi.fn().mockReturnValue(pending.promise);
    useAppStore.setState({
      artistDetailsByName: {},
      loadArtistByName,
      loadArtistTracks,
      loadArtistDiscovery: vi.fn().mockResolvedValue({ following: [] }),
    });
    renderArtist({ pathname: '/artists/a%20r%20ameen', state: { artist } });
    expect(screen.getByRole('heading', { name: 'A R Ameen' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Loading');
    await waitFor(() => expect(loadArtistTracks).toHaveBeenCalledWith(artist.id, { force: false }));
    expect(loadArtistByName).not.toHaveBeenCalled();
    await act(async () => pending.resolve({ tracks: [actualTrack], songCount: 1, albumCount: 1 }));
    expect(await screen.findByText('Sitas Aspiration')).toBeTruthy();
  });

  it('shows a retryable error instead of library fallback when the track request fails', async () => {
    const loadArtistTracks = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ tracks: [actualTrack], songCount: 1, albumCount: 1 });
    useAppStore.setState({
      artistDetailsByName: { 'a r ameen': artist },
      loadArtistByName: vi.fn().mockResolvedValue(artist),
      loadArtistTracks,
      loadArtistDiscovery: vi.fn().mockResolvedValue({ following: [] }),
    });
    renderArtist();
    expect((await screen.findByRole('alert')).textContent).toContain('Unable to load');
    expect(screen.queryByText('Ghar Kab Aaoge')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Sitas Aspiration')).toBeTruthy();
  });

  it('does not show the previous artist while navigating to a different profile', async () => {
    const pending = deferred();
    const nextArtist = { id: 'artist-next', name: 'Another Artist', normalizedName: 'another artist' };
    useAppStore.setState({
      artistDetailsByName: { 'a r ameen': artist, 'another artist': nextArtist },
      loadArtistByName: vi.fn(),
      loadArtistTracks: vi.fn((id) => id === artist.id
        ? Promise.resolve({ tracks: [actualTrack], songCount: 1, albumCount: 1 })
        : pending.promise),
      loadArtistDiscovery: vi.fn().mockResolvedValue({ following: [] }),
    });
    renderArtist();
    await screen.findByText('Sitas Aspiration');
    fireEvent.click(screen.getByRole('button', { name: 'Open another artist' }));
    expect(screen.queryByText('Sitas Aspiration')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'A R Ameen' })).toBeNull();
    await act(async () => pending.resolve({ tracks: [], songCount: 0, albumCount: 0 }));
    expect(await screen.findByRole('heading', { name: 'Another Artist' })).toBeTruthy();
  });

  it('updates follow state after success and prevents duplicate submissions', async () => {
    const pending = deferred();
    const follow = vi.spyOn(publicArtistsApi, 'follow').mockReturnValue(pending.promise);
    const unfollow = vi.spyOn(publicArtistsApi, 'unfollow').mockResolvedValue({ followed: false });
    const updateArtistDiscovery = vi.fn();
    useAppStore.setState({
      artistDetailsByName: { 'a r ameen': artist },
      loadArtistByName: vi.fn().mockResolvedValue(artist),
      loadArtistTracks: vi.fn().mockResolvedValue({ tracks: [actualTrack], songCount: 1, albumCount: 1 }),
      updateArtistDiscovery,
    });
    renderArtist();
    const button = await screen.findByRole('button', { name: 'Follow' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(follow).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve({ followed: true }));
    expect(await screen.findByRole('button', { name: 'Following' })).toBeTruthy();
    expect(updateArtistDiscovery).toHaveBeenCalledWith(artist, true);
    fireEvent.click(screen.getByRole('button', { name: 'Following' }));
    await waitFor(() => expect(unfollow).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('button', { name: 'Follow' })).toBeTruthy();
    expect(updateArtistDiscovery).toHaveBeenCalledWith(artist, false);
  });
});
