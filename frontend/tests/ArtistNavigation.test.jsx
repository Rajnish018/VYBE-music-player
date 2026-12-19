import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import Artists from '../src/pages/Artists/Artists';
import { useAppStore } from '../src/store/appStore';

const artist = { id: 'artist-id', name: 'Vaishali Samant', normalizedName: 'vaishali samant' };

function Destination() {
  const location = useLocation();
  return <div>Selected: {location.state?.artist?.name}</div>;
}

afterEach(() => { cleanup(); vi.useRealTimers(); });

it('prefetches after sustained interest and passes the selected artist to the destination', () => {
  vi.useFakeTimers();
  const loadArtistTracks = vi.fn().mockResolvedValue({ tracks: [] });
  useAppStore.setState({
    artistDiscovery: { following: [], recommended: [artist], loading: false },
    loadArtistDiscovery: vi.fn().mockResolvedValue({ following: [], recommended: [artist] }),
    refreshArtistDiscovery: vi.fn(),
    updateArtistDiscovery: vi.fn(),
    loadArtistTracks,
  });
  render(
    <MemoryRouter initialEntries={['/artists']}>
      <Routes>
        <Route path="/artists" element={<Artists token="test-token" />} />
        <Route path="/artists/:artistKey" element={<Destination />} />
      </Routes>
    </MemoryRouter>,
  );
  const card = screen.getByRole('button', { name: 'Open artist Vaishali Samant' });
  fireEvent.mouseEnter(card);
  act(() => vi.advanceTimersByTime(299));
  expect(loadArtistTracks).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(loadArtistTracks).toHaveBeenCalledWith('artist-id');
  fireEvent.click(card);
  expect(screen.getByText('Selected: Vaishali Samant')).toBeTruthy();
});
