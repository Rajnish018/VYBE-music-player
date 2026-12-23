import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Icon from '../components/Icons';
import CoverImage from '../components/CoverImage';
import ArtistAvatar from '../components/ArtistAvatar';
import TrackList from '../components/TrackList';
import { useFeedback } from '../components/FeedbackProvider';
import { formatTime } from '../utils/track';
import { buildAlbumRoute } from '../utils/album';
import { useAppStore } from '../store/appStore';

const SUGGESTED_SEARCHES = {
  library: ['Favorites', 'Chill', 'Workout', 'Acoustic'],
  youtube: ['Lo-fi beats', 'Top hits 2026', 'Instrumental', 'Live session'],
};

function YoutubeThumbnailGrid({
  results,
  libraryTracks = [],
  activeTrack,
  isPlaying,
  onSelectTrack,
  onAddToQueue,
  onSaveYouTube,
  token,
  hasMore,
  isLoadingMore,
  loadMoreError,
  onLoadMore,
}) {
  const sentinelRef = useRef(null);
  const { showToast } = useFeedback();
  const [savingId, setSavingId] = useState('');
  const [savedIds, setSavedIds] = useState(() => new Set());
  const [queuedIds, setQueuedIds] = useState(() => new Set());

  const persistedYoutubeIds = useMemo(() => {
    const ids = new Set();
    for (const item of Array.isArray(libraryTracks) ? libraryTracks : []) {
      const ytId = item?.youtubeId || item?.youtubeVideoId;
      if (ytId) ids.add(String(ytId));
      const sourceUrl = String(item?.sourceUrl || '');
      const match = sourceUrl.match(/[?&]v=([^&#]+)/i) || sourceUrl.match(/youtu\.be\/([^?#]+)/i);
      if (match?.[1]) ids.add(match[1]);
    }
    return ids;
  }, [libraryTracks]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !hasMore || isLoadingMore || loadMoreError || !onLoadMore) {
      return undefined;
    }

    const scrollRoot = sentinel.closest('.content, main') || null;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) onLoadMore();
      },
      { root: scrollRoot, rootMargin: '420px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, isLoadingMore, loadMoreError, onLoadMore, results.length]);

  const handleSave = async (event, track) => {
    event.stopPropagation();
    const ytId = String(track?.youtubeId || track?.id || '');
    if (
      !ytId ||
      typeof onSaveYouTube !== 'function' ||
      savingId === ytId ||
      savedIds.has(ytId) ||
      persistedYoutubeIds.has(ytId)
    ) {
      return;
    }
    setSavingId(ytId);
    try {
      await onSaveYouTube(ytId, {
        title: track.title,
        artist: track.artist,
        duration: track.duration,
        thumbnailUrl: track.thumbnailUrl,
      });
      setSavedIds((current) => new Set(current).add(ytId));
      showToast(`Saved "${track.title || 'track'}" to your library.`, 'success');
    } catch (err) {
      showToast(err?.message || 'Unable to save YouTube track.', 'error');
    } finally {
      setSavingId('');
    }
  };

  const handleAddToQueue = (event, track) => {
    event.stopPropagation();
    if (typeof onAddToQueue !== 'function') return;
    const result = onAddToQueue(track);
    const id = String(track?.id || '');
    if (id) {
      setQueuedIds((current) => new Set(current).add(id));
    }
    if (result?.alreadyQueued) {
      showToast(`"${track.title || 'Track'}" is already in your queue.`, 'info');
    } else if (result?.added) {
      showToast(`Added "${track.title || 'track'}" to queue.`, 'success');
    }
  };

  if (!results.length) {
    return (
      <div className="empty-state">
        <h3>No YouTube matches</h3>
        <p>Try a song title, artist, or a different search phrase.</p>
      </div>
    );
  }

  return (
    <section className="youtube-thumbnail-grid" aria-label="YouTube results">
      {results.map((track, index) => {
        const ytId = String(track?.youtubeId || track?.id || '');
        const isActive = Boolean(
          activeTrack?.id && String(activeTrack.id) === String(track.id),
        );
        const isLive = Number(track.duration) === 0;
        const isSaving = savingId === ytId;
        const isSaved = savedIds.has(ytId) || persistedYoutubeIds.has(ytId);
        const isQueued = queuedIds.has(String(track.id));

        return (
          <div
            key={`${track.id}-${index}`}
            className={`youtube-thumbnail-card ${isActive ? 'active' : ''}`}
          >
            <button
              type="button"
              className="youtube-thumbnail-image youtube-thumbnail-play-btn"
              onClick={() => onSelectTrack(track.id, results, true)}
              title={`Play ${track.title || 'track'}`}
              aria-label={`Play ${track.title || 'track'}`}
            >
              <CoverImage src={track.thumbnailUrl} token={token} />
              {isLive ? (
                <span className="youtube-thumbnail-duration youtube-thumbnail-live">
                  LIVE
                </span>
              ) : track.duration ? (
                <span className="youtube-thumbnail-duration">
                  {formatTime(track.duration)}
                </span>
              ) : null}
              <span className="youtube-thumbnail-play" aria-hidden="true">
                <Icon name={isActive && isPlaying ? 'pause' : 'play'} />
              </span>
            </button>
            <div className="youtube-thumbnail-meta-row">
              <button
                type="button"
                className="youtube-thumbnail-copy"
                onClick={() => onSelectTrack(track.id, results, true)}
              >
                <strong>{track.title || 'Untitled track'}</strong>
                <small>{track.artist || 'Unknown artist'}</small>
              </button>
              <div className="youtube-card-actions">
                {typeof onAddToQueue === 'function' ? (
                  <button
                    type="button"
                    className={`youtube-card-save ${isQueued ? 'saved' : ''}`}
                    onClick={(event) => handleAddToQueue(event, track)}
                    aria-label={`Add ${track.title || 'track'} to queue`}
                    title={isQueued ? 'Added to queue' : 'Add to queue'}
                  >
                    <Icon name={isQueued ? 'check' : 'plus'} />
                  </button>
                ) : null}
                {typeof onSaveYouTube === 'function' ? (
                  <button
                    type="button"
                    className={`youtube-card-save ${isSaved ? 'saved' : ''}`}
                    disabled={isSaving || isSaved}
                    onClick={(event) => handleSave(event, track)}
                    aria-label={isSaved ? 'Saved to library' : `Save ${track.title || 'track'} to library`}
                    title={isSaved ? 'Saved to library' : 'Save to library'}
                  >
                    <Icon name={isSaving ? 'loader' : isSaved ? 'check' : 'download'} />
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        );
      })}
      {hasMore ? (
        <div ref={sentinelRef} className="youtube-load-more" aria-live="polite">
          {loadMoreError ? (
            <div className="youtube-load-more-error" role="alert">
              <span>{loadMoreError}</span>
              <button
                type="button"
                className="youtube-load-more-btn"
                onClick={() => onLoadMore?.()}
              >
                Retry
              </button>
            </div>
          ) : isLoadingMore ? (
            <span className="youtube-load-more-status">
              <Icon name="loader" />
              Loading more videos…
            </span>
          ) : (
            <button
              type="button"
              className="youtube-load-more-btn"
              onClick={() => onLoadMore?.()}
            >
              Load more videos
            </button>
          )}
        </div>
      ) : results.length > 0 ? (
        <p className="youtube-end-message">You’ve reached the end of the results.</p>
      ) : null}
    </section>
  );
}

function formatAlbumTypeLabel(type) {
  const raw = String(type || '').toUpperCase();
  if (raw === 'SINGLE') return 'Single';
  if (raw === 'EP') return 'EP';
  if (raw === 'COMPILATION') return 'Compilation';
  return 'Album';
}

function DiscoverCatalogMatches({ artists = [], albums = [], token, compact = false }) {
  const navigate = useNavigate();
  if (!artists.length && !albums.length) return null;

  const openAlbum = (album) => {
    const explicitArtist = album?.albumArtist && album.albumArtist !== 'Various Artists' ? album.albumArtist : '';
    navigate(buildAlbumRoute(album.name, '', album.id), {
      state: {
        albumId: album.id,
        albumArtist: explicitArtist,
        releaseYear: album.releaseYear || null,
      },
    });
  };

  const openArtist = (artist) => {
    const key = artist.normalizedName || artist.name;
    navigate(`/artists/${encodeURIComponent(key)}`, { state: { artist } });
  };

  return (
    <div className={compact ? 'discover-catalog-strip' : 'discover-meta-sections'}>
      {compact ? (
        <p className="discover-meta-kicker">Matching artists &amp; albums in your catalog</p>
      ) : null}

      {artists.length > 0 ? (
        <section className="discover-meta-section" aria-label="Matching artists">
          {!compact ? <h3 className="discover-meta-title">Artists</h3> : null}
          <div className={compact ? 'discover-compact-row' : 'discover-meta-grid'}>
            {artists.map((artist) => (
              <button
                type="button"
                key={artist.id}
                className={compact ? 'discover-compact-chip' : 'discover-meta-card discover-artist-card'}
                onClick={() => openArtist(artist)}
              >
                <ArtistAvatar
                  name={artist.name}
                  src={artist.coverUrl}
                  token={token}
                  className={compact ? 'discover-compact-avatar is-round' : 'discover-meta-avatar is-round'}
                  shape="circle"
                />
                {compact ? (
                  <span className="discover-compact-text">
                    <strong>{artist.name}</strong>
                    <small>Artist</small>
                  </span>
                ) : (
                  <>
                    <strong title={artist.name}>{artist.name}</strong>
                    <span>Artist</span>
                  </>
                )}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {albums.length > 0 ? (
        <section className="discover-meta-section" aria-label="Matching albums">
          {!compact ? <h3 className="discover-meta-title">Albums</h3> : null}
          <div className={compact ? 'discover-compact-row' : 'discover-meta-grid'}>
            {albums.map((album) => {
              const count = Number(album?._count?.tracks || 0);
              return (
                <button
                  type="button"
                  key={album.id}
                  className={compact ? 'discover-compact-chip' : 'discover-meta-card'}
                  onClick={() => openAlbum(album)}
                >
                  <div className={compact ? 'discover-compact-avatar' : 'discover-meta-cover'}>
                    <CoverImage src={album.thumbnailUrl} token={token} />
                  </div>
                  {compact ? (
                    <span className="discover-compact-text">
                      <strong>{album.name}</strong>
                      <small>{formatAlbumTypeLabel(album.type)}{count ? ` · ${count} ${count === 1 ? 'song' : 'songs'}` : ''}</small>
                    </span>
                  ) : (
                    <>
                      <strong title={album.name}>{album.name}</strong>
                      <span title={album.albumArtist}>{album.albumArtist || 'Unknown artist'}</span>
                      <span className="discover-meta-sub">
                        {formatAlbumTypeLabel(album.type)}
                        {album.releaseYear ? ` · ${album.releaseYear}` : ''}
                        {count ? ` · ${count} ${count === 1 ? 'song' : 'songs'}` : ''}
                      </span>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function Discover({
  query,
  source,
  results,
  albums = [],
  artists = [],
  isSearching,
  error,
  onQueryChange,
  onSourceChange,
  onRetry,
  activeTrack,
  isPlaying,
  favoriteIds,
  onSelectTrack,
  onAddToQueue,
  onToggleFavorite,
  onSaveToLibrary,
  onSaveYouTube,
  libraryTracks = [],
  token,
  hasMore,
  isLoadingMore,
  loadMoreError,
  onLoadMore,
}) {
  const inputRef = useRef(null);
  const isYoutube = source === 'youtube';
  const trimmedQuery = query.trim();
  const hasQuery = trimmedQuery.length > 0;
  const isYoutubeFeed = isYoutube && !hasQuery;
  const safeAlbums = Array.isArray(albums) ? albums : [];
  const safeArtists = Array.isArray(artists) ? artists : [];
  const hasCatalogMeta = hasQuery && (safeAlbums.length > 0 || safeArtists.length > 0);
  const hasAnyLibraryMatch = results.length > 0 || safeAlbums.length > 0 || safeArtists.length > 0;
  const recommendationCache = useAppStore((state) => state.recommendations);
  const loadDiscoveryRecommendations = useAppStore((state) => state.loadDiscoveryRecommendations);
  const discoveryTracks = Array.isArray(recommendationCache?.discoveryTracks)
    ? recommendationCache.discoveryTracks
    : [];

  useEffect(() => {
    if (token && !isYoutube && !hasQuery) {
      void loadDiscoveryRecommendations().catch(() => {});
    }
  }, [token, isYoutube, hasQuery, loadDiscoveryRecommendations, recommendationCache.discoveryLoadedAt]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleClearQuery = () => {
    onQueryChange('');
    inputRef.current?.focus();
  };

  return (
    <div className="discover-page">
      <header className="page-heading compact-heading">
        <p className="eyebrow">Discover</p>
        <h1>Search music</h1>
        <p className="page-subtitle">
          {isYoutube
            ? 'Browse YouTube music, then search for any song, artist, or video.'
            : 'Browse and play songs already saved in your catalog.'}
        </p>
      </header>

      <section className="discover-toolbar" aria-label="Search controls">
        <div className="search-box discover-search">
          <Icon name="search" aria-hidden="true" />

          <input
            ref={inputRef}
            type="text"
            inputMode="search"
            autoComplete="off"
            spellCheck="false"
            aria-label={
              isYoutube ? 'Search YouTube tracks' : 'Search your library'
            }
            placeholder={
              isYoutube
                ? 'Search songs, artists, or videos on YouTube...'
                : 'Search songs, artists, or albums in your library...'
            }
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
          />

          {hasQuery ? (
            <button
              type="button"
              className="search-clear-btn"
              onClick={handleClearQuery}
              aria-label="Clear search"
              title="Clear search"
            >
              ×
            </button>
          ) : null}
        </div>

        <div
          className="segmented-control"
          role="tablist"
          aria-label="Search source"
        >
          <button
            role="tab"
            aria-selected={!isYoutube}
            className={!isYoutube ? 'active' : ''}
            type="button"
            onClick={() => onSourceChange('library')}
          >
            Library
          </button>

          <button
            role="tab"
            aria-selected={isYoutube}
            className={isYoutube ? 'active' : ''}
            type="button"
            onClick={() => onSourceChange('youtube')}
          >
            YouTube
          </button>
        </div>
      </section>

      {!hasQuery && !isSearching && (isYoutube || results.length === 0) ? (
        <section className="discover-suggestions" aria-label="Suggested searches">
          <span className="suggestions-label">Try searching:</span>
          <div className="suggestion-chips">
            {SUGGESTED_SEARCHES[source].map((term) => (
              <button
                key={term}
                type="button"
                className="suggestion-chip"
                onClick={() => onQueryChange(term)}
              >
                {term}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {error ? (
        <div className="error-state" role="alert">
          <span>{error}</span>
          {onRetry || hasQuery ? (
            <button
              type="button"
              className="retry-btn"
              onClick={() =>
                onRetry ? onRetry() : onQueryChange(trimmedQuery)
              }
            >
              Retry
            </button>
          ) : null}
        </div>
      ) : null}

      {hasQuery || isSearching || results.length > 0 || hasCatalogMeta ? (
        <section
          className={
            isSearching
              ? 'library-header searching-header'
              : 'library-header'
          }
          aria-live="polite"
        >
          <div>
            <h2>
              {isSearching
                ? isYoutubeFeed
                  ? 'Loading YouTube music...'
                  : `Searching ${isYoutube ? 'YouTube' : 'Library'}...`
                : isYoutubeFeed
                  ? 'Popular on YouTube'
                  : `Results for “${trimmedQuery}”`}
            </h2>

            {!isSearching ? (
              <p>
                {isYoutubeFeed
                  ? `${results.length} fresh music videos ready to play or save`
                  : isYoutube
                    ? `${results.length} ${results.length === 1 ? 'video' : 'videos'} found`
                    : [
                        safeArtists.length ? `${safeArtists.length} ${safeArtists.length === 1 ? 'artist' : 'artists'}` : '',
                        safeAlbums.length ? `${safeAlbums.length} ${safeAlbums.length === 1 ? 'album' : 'albums'}` : '',
                        `${results.length} ${results.length === 1 ? 'song' : 'songs'}`,
                      ].filter(Boolean).join(' · ')}
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      {isSearching ? (
        <div className={`search-skeleton ${isYoutube ? 'youtube-thumbnail-skeleton' : ''}`} aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
          {isYoutube ? <><span /><span /><span /><span /><span /><span /></> : null}
        </div>
      ) : isYoutube ? (
        <>
          {hasCatalogMeta ? (
            <DiscoverCatalogMatches
              artists={safeArtists.slice(0, 4)}
              albums={safeAlbums.slice(0, 4)}
              token={token}
              compact
            />
          ) : null}
          <YoutubeThumbnailGrid
            results={results}
            libraryTracks={libraryTracks}
            activeTrack={activeTrack}
            isPlaying={isPlaying}
            onSelectTrack={onSelectTrack}
            onAddToQueue={onAddToQueue}
            onSaveYouTube={onSaveYouTube}
            token={token}
            hasMore={hasMore}
            isLoadingMore={isLoadingMore}
            loadMoreError={loadMoreError}
            onLoadMore={onLoadMore}
          />
        </>
      ) : !hasQuery && !discoveryTracks.length && recommendationCache.discoveryError ? (
        <div className="empty-state" role="alert">
          <p>{recommendationCache.discoveryError}</p>
          <button type="button" onClick={() => void loadDiscoveryRecommendations({ force: true }).catch(() => {})}>Try again</button>
        </div>
      ) : !hasQuery && !discoveryTracks.length && !recommendationCache.discoveryLoadedAt && token ? (
        <p className="recommendation-empty" role="status">Loading fresh discovery…</p>
      ) : !isYoutube && !hasQuery && discoveryTracks.length > 0 ? (
        <section className="home-recommendations" aria-labelledby="discover-fresh-title">
          <div className="library-header">
            <div>
              <h2 id="discover-fresh-title">Fresh discovery</h2>
              <p>Tracks from your playable catalog to explore next</p>
            </div>
          </div>
          <TrackList
            tracks={discoveryTracks}
            queueTracks={discoveryTracks}
            activeTrack={activeTrack}
            isPlaying={isPlaying}
            favoriteIds={favoriteIds}
            onSelectTrack={onSelectTrack}
            onToggleFavorite={onToggleFavorite}
            onSaveToLibrary={onSaveToLibrary}
            token={token}
            showReasons
          />
        </section>
      ) : (
        <>
          {hasCatalogMeta ? (
            <DiscoverCatalogMatches
              artists={safeArtists}
              albums={safeAlbums}
              token={token}
            />
          ) : null}

          {results.length > 0 || !hasAnyLibraryMatch ? (
            <section className="discover-songs-section" aria-label="Matching songs">
              {hasCatalogMeta && results.length > 0 ? (
                <h3 className="discover-meta-title">Songs</h3>
              ) : null}
              <TrackList
                tracks={results}
                queueTracks={results}
                activeTrack={activeTrack}
                isPlaying={isPlaying}
                favoriteIds={favoriteIds}
                onSelectTrack={onSelectTrack}
                onToggleFavorite={onToggleFavorite}
                onSaveToLibrary={onSaveToLibrary}
                onSaveYouTube={onSaveYouTube}
                token={token}
                emptyTitle={
                  hasQuery
                    ? `No ${isYoutube ? 'YouTube' : 'library'} matches`
                    : 'Discover your next track'
                }
                emptyCopy={
                  hasQuery
                    ? `Nothing matched “${trimmedQuery}”. Try another song, album, or artist, or switch to ${
                        isYoutube ? 'Library' : 'YouTube'
                      }.`
                    : 'Type a song title, album, or artist above, or pick a suggestion to get started.'
                }
                showSource
              />
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

export default Discover;
