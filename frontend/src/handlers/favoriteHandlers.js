import { favoritesApi } from '../api';
import { useAppStore } from '../store/appStore';
import {
  applyOptimisticFavoriteToggle,
  revertOptimisticFavoriteToggle,
} from '../utils/optimisticUpdates';

function findTrack(trackId) {
  const { libraryTracks, tracks } =
    useAppStore.getState();

  return (
    libraryTracks.find(
      (track) => track.id === trackId,
    ) ||
    tracks.find(
      (track) => track.id === trackId,
    ) ||
    null
  );
}

function setPending(trackId, pending) {
  useAppStore.setState((state) => {
    const pendingFavoriteTrackIds =
      new Set(
        state.pendingFavoriteTrackIds,
      );

    if (pending) {
      pendingFavoriteTrackIds.add(trackId);
    } else {
      pendingFavoriteTrackIds.delete(trackId);
    }

    return {
      pendingFavoriteTrackIds,
    };
  });
}

export async function toggleFavorite({
  trackId,
  trackHint = null,
  token,
  favoriteIds,
  setFavoriteTracks,
  setPlaybackError,
  logout,
}) {
  if (!trackId) return;

  const {
    pendingFavoriteTrackIds,
    favoriteTracks,
  } = useAppStore.getState();

  if (
    pendingFavoriteTrackIds.has(trackId)
  ) {
    return;
  }

  const wasFavorite =
    favoriteIds instanceof Set
      ? favoriteIds.has(trackId)
      : favoriteTracks.some((item) => item?.id === trackId);

  const previousIndex = favoriteTracks.findIndex(
    (item) => item?.id === trackId,
  );
  const previousTrack =
    previousIndex >= 0 ? favoriteTracks[previousIndex] : null;
  const optimisticTrack =
    trackHint || findTrack(trackId) || previousTrack || { id: trackId };

  // Update the UI immediately before waiting for the network request.
  setPending(trackId, true);
  setFavoriteTracks((current) =>
    applyOptimisticFavoriteToggle({
      currentFavorites: current,
      trackId,
      fallbackTrack: optimisticTrack,
      shouldBeFavorite: !wasFavorite,
    }),
  );

  try {
    if (wasFavorite) {
      await favoritesApi.remove(
        trackId,
        token,
      );

      void useAppStore.getState().refreshRecommendations().catch(() => {});

      return;
    }

    const { track } =
      await favoritesApi.add(
        trackId,
        token,
      );

    void useAppStore.getState().refreshRecommendations().catch(() => {});

    if (track) {
      setFavoriteTracks((current) => {
        const withoutTrack =
          current.filter(
            (item) =>
              item.id !== trackId,
          );

        return [
          track,
          ...withoutTrack,
        ];
      });
    }
  } catch (error) {
    // Revert only this track so concurrent favorite toggles are preserved.
    setFavoriteTracks((current) =>
      revertOptimisticFavoriteToggle({
        currentFavorites: current,
        trackId,
        wasFavorite,
        previousTrack,
        previousIndex: previousIndex >= 0 ? previousIndex : 0,
      }),
    );

    if (error?.status === 401) {
      logout?.();
      return;
    }

    setPlaybackError?.(
      error?.message ||
        'Could not update favorites.',
    );
    throw error;
  } finally {
    setPending(trackId, false);
  }
}
