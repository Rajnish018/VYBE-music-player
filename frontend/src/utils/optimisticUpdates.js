/**
 * Pure helpers for instant optimistic UI updates with safe per-item rollback
 * and flicker-free admin song count display.
 */

export function applyOptimisticFavoriteToggle({
  currentFavorites = [],
  trackId,
  fallbackTrack = null,
  shouldBeFavorite,
} = {}) {
  const list = Array.isArray(currentFavorites) ? currentFavorites : [];
  const id = trackId == null ? '' : String(trackId);
  if (!id) return list;

  if (!shouldBeFavorite) {
    return list.filter((item) => String(item?.id) !== id);
  }

  if (list.some((item) => String(item?.id) === id)) {
    return list;
  }

  const entry = fallbackTrack && String(fallbackTrack.id || id) === id
    ? fallbackTrack
    : { ...(fallbackTrack || {}), id };

  return [entry, ...list];
}

/**
 * Reverts only the specific track that failed without overwriting concurrent
 * favorite updates made to other songs while the request was in flight.
 */
export function revertOptimisticFavoriteToggle({
  currentFavorites = [],
  trackId,
  wasFavorite,
  previousTrack = null,
  previousIndex = 0,
} = {}) {
  const list = Array.isArray(currentFavorites) ? currentFavorites : [];
  const id = trackId == null ? '' : String(trackId);
  if (!id) return list;

  if (!wasFavorite) {
    return list.filter((item) => String(item?.id) !== id);
  }

  if (list.some((item) => String(item?.id) === id)) {
    return list;
  }

  const entry = previousTrack && String(previousTrack.id || id) === id
    ? previousTrack
    : { id };

  const safeIndex = Math.max(0, Math.min(Number(previousIndex) || 0, list.length));
  const next = list.slice();
  next.splice(safeIndex, 0, entry);
  return next;
}

/**
 * Formats the admin Manage Songs header/toolbar count without flashing a
 * partial user library count before the dedicated admin API responds.
 */
export function formatAdminSongCount({
  hasLoaded = false,
  total = 0,
  filteredTotal = null,
  hasSearch = false,
} = {}) {
  if (!hasLoaded) {
    return {
      headerCount: '—',
      toolbarRatio: 'Loading…',
    };
  }

  const safeTotal = Math.max(0, Number(total) || 0);
  const safeFiltered = hasSearch && Number.isFinite(Number(filteredTotal))
    ? Math.max(0, Number(filteredTotal))
    : safeTotal;

  return {
    headerCount: String(safeTotal),
    toolbarRatio: hasSearch
      ? `${safeFiltered} / ${safeTotal}`
      : `${safeTotal}`,
  };
}
