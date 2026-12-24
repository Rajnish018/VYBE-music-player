import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { RotateCw } from 'lucide-react';
import Icon from '../../components/Icons';
import CoverImage from '../../components/CoverImage';
import EditSong from './EditSong';
import { useFeedback } from '../../components/FeedbackProvider';
import { adminSongsApi } from '../../api';
import { formatAdminSongCount } from '../../utils/optimisticUpdates';

import './ManageSongs.css';

const SONGS_PER_LOAD = 20;
const MANAGE_SONGS_CACHE_TTL_MS = 5 * 60 * 1000;
const MANAGE_SONGS_CACHE_MAX = 20;
const manageSongsCache = new Map();

function getCacheKey(token, search) {
  return `${token || ''}|${String(search || '').trim().toLowerCase()}`;
}

function readManageSongsCache(token, search) {
  if (!token) return null;
  const key = getCacheKey(token, search);
  const entry = manageSongsCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    manageSongsCache.delete(key);
    return null;
  }
  manageSongsCache.delete(key);
  manageSongsCache.set(key, entry);
  return entry;
}

function writeManageSongsCache(token, search, payload) {
  if (!token) return;
  const key = getCacheKey(token, search);
  if (manageSongsCache.size >= MANAGE_SONGS_CACHE_MAX) {
    const oldest = manageSongsCache.keys().next().value;
    if (oldest !== undefined) manageSongsCache.delete(oldest);
  }
  manageSongsCache.set(key, {
    ...payload,
    expiresAt: Date.now() + MANAGE_SONGS_CACHE_TTL_MS,
  });
}

function invalidateManageSongsCache(token) {
  if (!token) {
    manageSongsCache.clear();
    return;
  }
  for (const key of manageSongsCache.keys()) {
    if (key.startsWith(`${token}|`)) {
      manageSongsCache.delete(key);
    }
  }
}

function formatDuration(seconds) {
  if (
    seconds === '' ||
    seconds === null ||
    seconds === undefined
  ) {
    return '';
  }

  const value = Number(seconds);

  if (!Number.isFinite(value) || value < 0) {
    return '—';
  }

  const totalSeconds = Math.round(value);
  const minutes = Math.floor(totalSeconds / 60);
  const remainingSeconds = totalSeconds % 60;

  return `${minutes}:${String(remainingSeconds).padStart(
    2,
    '0',
  )}`;
}

function getSourceLabel(track) {
  const hasMega = Array.isArray(track?.musicFiles) && track.musicFiles.some((file) => file?.megaNodeId);
  const hasYoutube = Array.isArray(track?.sources) && track.sources.some((source) =>
    String(source?.provider || '').toLowerCase() === 'youtube',
  );
  if (hasMega) return 'MEGA';
  if (hasYoutube) return 'YouTube';
  return '';
}

function ManageSongs({
  token,
  onTracksChange,
  onRefresh,
}) {
  const { confirm, showToast } = useFeedback();
  const initialCache = readManageSongsCache(token, '');
  const [adminTracks, setAdminTracks] = useState(() => initialCache?.tracks || []);
  const [nextCursor, setNextCursor] = useState(() => initialCache?.nextCursor || null);
  const [catalogTotal, setCatalogTotal] = useState(() => initialCache?.total || 0);
  const [filteredTotal, setFilteredTotal] = useState(() => initialCache?.filteredTotal || 0);
  const [hasLoaded, setHasLoaded] = useState(() => Boolean(initialCache));
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [renditionActionId, setRenditionActionId] = useState('');

  const loadMoreRef = useRef(null);
  const requestIdRef = useRef(0);
  const abortRef = useRef(null);
  const loadingMoreRef = useRef(false);

  // Debounce server-side search so we mirror Manage Artists cleanly.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 300);

    return () => {
      window.clearTimeout(timer);
    };
  }, [query]);

  const fetchCatalogPage = useCallback(async ({ cursor = null, replace = false, search = '', force = false } = {}) => {
    if (!token) {
      setAdminTracks([]);
      setNextCursor(null);
      setCatalogTotal(0);
      setFilteredTotal(0);
      setHasLoaded(false);
      return;
    }

    if (replace && !cursor && !force) {
      const cached = readManageSongsCache(token, search);
      if (cached) {
        setAdminTracks(cached.tracks);
        setNextCursor(cached.nextCursor);
        setCatalogTotal(cached.total);
        setFilteredTotal(cached.filteredTotal);
        setHasLoaded(true);
        setCatalogError('');
        return;
      }
    }

    if (!replace && loadingMoreRef.current) {
      return;
    }

    if (replace && abortRef.current) {
      abortRef.current.abort();
    }

    const controller = new AbortController();
    if (replace) {
      abortRef.current = controller;
    } else {
      loadingMoreRef.current = true;
    }

    const requestId = ++requestIdRef.current;
    setCatalogLoading(true);
    setCatalogError('');

    try {
      const data = await adminSongsApi.list(token, {
        search,
        cursor,
        limit: SONGS_PER_LOAD,
        signal: controller.signal,
      });

      if (requestId !== requestIdRef.current) {
        return;
      }

      const page = Array.isArray(data?.tracks) ? data.tracks : [];
      const nextTotal = Number.isFinite(Number(data?.total)) ? Number(data.total) : 0;
      const nextFiltered = Number.isFinite(Number(data?.filteredTotal))
        ? Number(data.filteredTotal)
        : nextTotal;
      const resolvedCursor = data?.nextCursor || null;

      setAdminTracks((current) => {
        const merged = replace
          ? page
          : [...current, ...page.filter((track) => !current.some((item) => item.id === track.id))];
        writeManageSongsCache(token, search, {
          tracks: merged,
          nextCursor: resolvedCursor,
          total: nextTotal,
          filteredTotal: nextFiltered,
        });
        return merged;
      });
      setNextCursor(resolvedCursor);
      setCatalogTotal(nextTotal);
      setFilteredTotal(nextFiltered);
      setHasLoaded(true);
    } catch (error) {
      if (error?.name === 'AbortError' || controller.signal.aborted) {
        return;
      }
      if (requestId !== requestIdRef.current) {
        return;
      }
      setCatalogError(error?.message || 'Unable to load the music catalog.');
    } finally {
      if (!replace) {
        loadingMoreRef.current = false;
      }
      if (requestId === requestIdRef.current) {
        setCatalogLoading(false);
      }
    }
  }, [token]);

  useEffect(() => {
    fetchCatalogPage({ cursor: null, replace: true, search: debouncedQuery });

    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
    };
  }, [fetchCatalogPage, debouncedQuery]);

  const updateRendition = useCallback(async (track, rendition, action) => {
    const actionId = `${track.id}:${rendition.id}`;
    setRenditionActionId(actionId);
    setCatalogError('');

    try {
      await adminSongsApi.updateRendition(token, track.id, rendition.id, action);

      const status = action === 'cancel' ? 'CANCELLED' : 'PENDING';
      invalidateManageSongsCache(token);
      setAdminTracks((current) => current.map((item) => item.id !== track.id
        ? item
        : {
            ...item,
            renditions: (item.renditions || []).map((candidate) =>
              candidate.id === rendition.id
                ? { ...candidate, status, failureCode: null }
                : candidate,
            ),
          }));
      showToast(
        action === 'cancel' ? 'Rendition job cancelled.' : 'Rendition retry queued.',
        { type: 'success' },
      );
    } catch (error) {
      const msg = error?.message || `Unable to ${action} rendition processing.`;
      setCatalogError(msg);
      showToast(msg, 'error');
    } finally {
      setRenditionActionId('');
    }
  }, [token, showToast]);

  const hasSearch = Boolean(debouncedQuery);
  const hasMore = Boolean(nextCursor);

  const countDisplay = useMemo(
    () => formatAdminSongCount({
      hasLoaded,
      total: catalogTotal,
      filteredTotal,
      hasSearch,
    }),
    [hasLoaded, catalogTotal, filteredTotal, hasSearch],
  );

  const loadMore = useCallback(() => {
    if (nextCursor && !catalogLoading && !loadingMoreRef.current) {
      fetchCatalogPage({ cursor: nextCursor, replace: false, search: debouncedQuery });
    }
  }, [nextCursor, catalogLoading, fetchCatalogPage, debouncedQuery]);

  useEffect(() => {
    const element = loadMoreRef.current;

    if (!element || !hasMore) {
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          loadMore();
        }
      },
      {
        root: null,
        rootMargin: '500px',
        threshold: 0,
      },
    );

    observer.observe(element);

    return () => {
      observer.disconnect();
    };
  }, [loadMore, hasMore]);

  const selectedTrack = useMemo(
    () => adminTracks.find((track) => track.id === selectedId) || null,
    [adminTracks, selectedId],
  );

  async function deleteSong(track) {
    if (!track?.id || deleting) {
      return;
    }

    const confirmed = await confirm({
      title: 'Delete song permanently?',
      message: `Delete "${track.title || 'this song'}" permanently?\n\nThis will remove the audio, artwork, and database record.`,
      confirmLabel: 'Delete',
      danger: true,
    });

    if (!confirmed) {
      return;
    }

    setDeleting(true);

    try {
      await adminSongsApi.delete(token, track.id);

      onTracksChange?.((current) =>
        current.filter((item) => item.id !== track.id),
      );
      invalidateManageSongsCache(token);
      setAdminTracks((current) => current.filter((item) => item.id !== track.id));
      setCatalogTotal((current) => Math.max(0, current - 1));
      setFilteredTotal((current) => Math.max(0, current - 1));

      if (selectedId === track.id) {
        setSelectedId(null);
      }
      showToast(`Deleted "${track.title || 'song'}".`, { type: 'success' });
    } catch (error) {
      showToast(
        error?.message || 'Unable to delete song.',
        'error',
      );
    } finally {
      setDeleting(false);
    }
  }

  function openEditor(id) {
    setSelectedId(id);
  }

  function backToLibrary() {
    setSelectedId(null);
    invalidateManageSongsCache(token);
    fetchCatalogPage({ cursor: null, replace: true, search: debouncedQuery, force: true });
    onRefresh?.();
  }

  if (selectedTrack) {
    return (
      <section className="manage-songs-page">
        <EditSong
          track={selectedTrack}
          token={token}
          onTracksChange={onTracksChange}
          onBack={backToLibrary}
        />
      </section>
    );
  }

  return (
    <section className="manage-songs-page">
      <header className="manage-songs-header">
        <div>
          <p className="eyebrow">Administrator</p>
          <h1>Manage Songs</h1>
          <p className="manage-songs-subtitle">
            Manage metadata, artwork, audio files, and your complete music catalog.
          </p>
        </div>

        <div className="manage-songs-count" aria-live="polite">
          <strong>{countDisplay.headerCount}</strong>
          <span>songs</span>
        </div>
      </header>

      <div className="library-toolbar">
        <div>
          <span className="section-kicker">Catalog</span>
          <h2>All Songs</h2>
          <p>Select a song to edit details, artwork, or audio quality jobs.</p>
        </div>

        <div className="library-toolbar-right">
          <span className="songs-total large" aria-live="polite">
            {countDisplay.toolbarRatio}
          </span>

          <div className="song-search">
            <Icon name="search" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search title, artist, album..."
              aria-label="Search songs"
            />
          </div>

          <button
            type="button"
            className="songs-refresh-btn"
            onClick={() => {
              invalidateManageSongsCache(token);
              fetchCatalogPage({ cursor: null, replace: true, search: debouncedQuery, force: true });
            }}
            disabled={catalogLoading}
            aria-label="Refresh song catalog"
            title="Refresh catalog"
          >
            <RotateCw size={16} className={catalogLoading ? 'songs-refresh-spin' : ''} aria-hidden="true" />
          </button>
        </div>
      </div>

      {catalogError ? (
        <div className="manage-songs-error" role="alert">
          {catalogError}
        </div>
      ) : null}

      {!hasLoaded && catalogLoading ? (
        <div className="songs-library-grid manage-songs-skeleton-grid" role="status" aria-label="Loading catalog">
          {Array.from({ length: 8 }, (_, idx) => (
            <article key={idx} className="song-library-card song-skeleton-card" aria-hidden="true">
              <div className="song-library-cover song-skeleton-shimmer" />
              <div className="song-library-info">
                <div className="song-skeleton-line is-title song-skeleton-shimmer" />
                <div className="song-skeleton-line is-artist song-skeleton-shimmer" />
                <div className="song-skeleton-line is-meta song-skeleton-shimmer" />
              </div>
            </article>
          ))}
        </div>
      ) : adminTracks.length === 0 ? (
        <div className="library-empty">
          <div className="empty-icon">
            <Icon name="music" />
          </div>

          <h3>
            {catalogTotal === 0 ? 'No songs yet' : 'No songs found'}
          </h3>

          <p>
            {catalogTotal === 0
              ? 'Upload songs from the Admin Dashboard.'
              : 'Try a different title, artist, or album search.'}
          </p>
        </div>
      ) : (
        <>
          <div className="songs-library-grid">
            {adminTracks.map((track) => {
              const sourceLabel = getSourceLabel(track);
              return (
                <article key={track.id} className="song-library-card">
                  <div className="song-library-cover">
                    {track.thumbnailUrl ? (
                      <CoverImage src={track.thumbnailUrl} token={token} />
                    ) : (
                      <div className="song-cover-placeholder">
                        <Icon name="music" />
                      </div>
                    )}

                    <div className="song-library-overlay">
                      <button
                        type="button"
                        className="song-card-action edit"
                        onClick={() => openEditor(track.id)}
                      >
                        <Icon name="edit" />
                        Edit
                      </button>

                      <button
                        type="button"
                        className="song-card-action delete"
                        onClick={() => deleteSong(track)}
                        disabled={deleting}
                      >
                        <Icon name="trash" />
                        Delete
                      </button>
                    </div>
                  </div>

                  <div className="song-library-info">
                    <div className="song-title-row">
                      <h3>{track.title || 'Untitled'}</h3>
                      {track.explicit ? (
                        <span className="explicit-badge" title="Explicit">E</span>
                      ) : null}
                    </div>

                    <p>{track.artist || 'Unknown Artist'}</p>

                    <div className="song-library-meta">
                      <span>
                        {track.album || 'Single'}
                        {sourceLabel ? ` · ${sourceLabel}` : ''}
                      </span>
                      <span>{formatDuration(track.duration)}</span>
                    </div>

                    <div className="rendition-status-list" aria-label="Audio rendition status">
                      {(track.renditions || []).length === 0 ? (
                        <span className="rendition-empty">
                          Audio qualities not processed
                        </span>
                      ) : track.renditions.map((rendition) => {
                        const actionId = `${track.id}:${rendition.id}`;
                        const canCancel = ['PENDING', 'PROCESSING'].includes(rendition.status);
                        const canRetry = rendition.status === 'FAILED';

                        return (
                          <div className="rendition-status-row" key={rendition.id}>
                            <span>
                              {rendition.profile.replace('_', ' ')}: {rendition.status.toLowerCase()}
                            </span>
                            {rendition.status === 'READY' && rendition.bitrateKbps ? (
                              <span>{rendition.bitrateKbps} kbps</span>
                            ) : null}
                            {canCancel || canRetry ? (
                              <button
                                type="button"
                                className="rendition-action"
                                disabled={renditionActionId === actionId}
                                onClick={() => updateRendition(
                                  track,
                                  rendition,
                                  canCancel ? 'cancel' : 'retry',
                                )}
                              >
                                {renditionActionId === actionId
                                  ? 'Working...'
                                  : canCancel ? 'Cancel' : 'Retry'}
                              </button>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {hasMore ? (
            <div ref={loadMoreRef} className="songs-load-more" aria-hidden="true">
              <span className="songs-loader" />
              <span>
                {catalogLoading ? 'Loading more songs...' : 'Scroll to load more songs...'}
              </span>
            </div>
          ) : null}

          {!hasMore && adminTracks.length > SONGS_PER_LOAD ? (
            <div className="songs-load-end">
              <span>All {hasSearch ? filteredTotal : catalogTotal} songs loaded</span>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

export default ManageSongs;
