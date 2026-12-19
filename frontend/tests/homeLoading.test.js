import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../src/store/appStore';
import recommendationsApi from '../src/api/recommendationsApi';
import { favoritesApi, tracksApi } from '../src/api';

const originalState = useAppStore.getState();
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  useAppStore.setState({ token: 'home-test', recommendations: { ...originalState.recommendations }, tracks: [], libraryTracks: [], favoriteTracks: [] });
});
afterEach(() => { vi.restoreAllMocks(); useAppStore.setState(originalState); });

describe('home startup', () => {
  it('does not request discovery until needed and shares concurrent discovery requests', async () => {
    const discovery = deferred();
    const tracks = vi.spyOn(recommendationsApi, 'tracks').mockImplementation((_token, _limit, section) =>
      section === 'discovery' ? discovery.promise : Promise.resolve({ recommendations: [{ id: 'personal' }] }),
    );
    vi.spyOn(recommendationsApi, 'albums').mockResolvedValue({ recommendations: [] });
    await useAppStore.getState().refreshRecommendations();
    expect(tracks).toHaveBeenCalledTimes(1);
    expect(tracks).toHaveBeenCalledWith('home-test', 12, 'personalized');

    const first = useAppStore.getState().loadDiscoveryRecommendations();
    const second = useAppStore.getState().loadDiscoveryRecommendations();
    expect(tracks).toHaveBeenCalledTimes(2);
    discovery.resolve({ recommendations: [{ id: 'discovery' }] });
    await Promise.all([first, second]);
    await useAppStore.getState().loadDiscoveryRecommendations();
    expect(tracks).toHaveBeenCalledTimes(2);
    expect(useAppStore.getState().recommendations.discoveryTracks).toEqual([{ id: 'discovery' }]);
  });

  it('shows the library as soon as it loads without waiting for favorites', async () => {
    const favorites = deferred();
    vi.spyOn(tracksApi, 'getLibrary').mockResolvedValue([{ id: 'song' }]);
    vi.spyOn(favoritesApi, 'getAll').mockReturnValue(favorites.promise);
    const request = useAppStore.getState().loadProtectedData('home-test');
    await vi.waitFor(() => expect(useAppStore.getState().libraryTracks).toEqual([{ id: 'song' }]));
    expect(useAppStore.getState().isLoadingLibrary).toBe(false);
    expect(useAppStore.getState().favoritesLoading).toBe(true);
    favorites.resolve([]);
    await request;
  });

  it('does not replace a new session with a late library response', async () => {
    const library = deferred();
    vi.spyOn(tracksApi, 'getLibrary').mockReturnValue(library.promise);
    vi.spyOn(favoritesApi, 'getAll').mockResolvedValue([]);
    const request = useAppStore.getState().loadProtectedData('home-test');
    useAppStore.setState({ token: 'other-user', libraryTracks: [] });
    library.resolve([{ id: 'old-user-track' }]);
    await request;
    expect(useAppStore.getState().libraryTracks).toEqual([]);
  });

  it('still renders the library if the favorites request fails', async () => {
    const library = deferred();
    vi.spyOn(tracksApi, 'getLibrary').mockReturnValue(library.promise);
    vi.spyOn(favoritesApi, 'getAll').mockRejectedValue(new Error('favorites unavailable'));
    const request = useAppStore.getState().loadProtectedData('home-test');
    await expect(request).rejects.toThrow('favorites unavailable');
    library.resolve([{ id: 'song' }]);
    await vi.waitFor(() => expect(useAppStore.getState().libraryTracks).toEqual([{ id: 'song' }]));
    expect(useAppStore.getState().favoritesError).toBe('favorites unavailable');
  });
});
