import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import Home from '../src/pages/Home';
import { useAppStore } from '../src/store/appStore';

vi.mock('../src/pages/hero', () => ({ default: () => null }));
vi.mock('../src/components/TrackList', () => ({ default: () => null }));
vi.mock('../src/components/QuickAccessSection', () => ({ default: () => null }));

const originalState = useAppStore.getState();
afterEach(() => { cleanup(); useAppStore.setState(originalState); });

it('requests discovery only after the listener selects it', () => {
  const discovery = vi.fn().mockResolvedValue([]);
  useAppStore.setState({
    recommendations: { ...originalState.recommendations, discoveryLoadedAt: 0 },
    artistDiscovery: { following: [], recommended: [], loadedAt: 0, loading: false, error: '' },
    loadRecommendations: vi.fn().mockResolvedValue({}),
    loadDiscoveryRecommendations: discovery,
    loadArtistDiscovery: vi.fn().mockResolvedValue({}),
    loadSimilarTracks: vi.fn().mockResolvedValue([]),
  });
  render(<MemoryRouter><Home token="test-token" /></MemoryRouter>);
  expect(discovery).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('tab', { name: 'Fresh Discovery' }));
  expect(discovery).toHaveBeenCalledTimes(1);
});
