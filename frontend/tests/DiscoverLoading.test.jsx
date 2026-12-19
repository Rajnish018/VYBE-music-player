import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Discover from '../src/pages/Discover';
import { useAppStore } from '../src/store/appStore';

const originalState = useAppStore.getState();
afterEach(() => { cleanup(); useAppStore.setState(originalState); });

it('shows a loading state while on-demand discovery is pending', () => {
  useAppStore.setState({
    recommendations: { ...originalState.recommendations, discoveryTracks: [], discoveryLoadedAt: 0, discoveryError: '' },
    loadDiscoveryRecommendations: vi.fn().mockResolvedValue([]),
  });
  render(<Discover query="" source="library" results={[]} token="test-token" onQueryChange={vi.fn()} onSourceChange={vi.fn()} />);
  expect(screen.getByRole('status').textContent).toContain('Loading fresh discovery');
});
