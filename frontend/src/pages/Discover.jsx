import { useEffect, useRef } from 'react';
import Icon from '../components/Icons';
import CoverImage from '../components/CoverImage';
import TrackList from '../components/TrackList';
import { formatTime } from '../utils/track';
import { useAppStore } from '../store/appStore';

const SUGGESTED_SEARCHES = {
  library: ['Favorites', 'Chill', 'Workout', 'Acoustic'],
  youtube: ['Lo-fi beats', 'Top hits 2026', 'Instrumental', 'Live session'],
};

function YoutubeThumbnailGrid({
  results,
  onSelectTrack,
  token,
  hasMore,
  isLoadingMore,
  onLoadMore,
}) {
  const sentinelRef = useRef(null);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !hasMore || isLoadingMore || !onLoadMore) return undefined;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) onLoadMore();
      },
      { rootMargin: '360px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, isLoadingMore, onLoadMore]);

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
      {results.map((track, index) => (
        <button
          key={`${track.id}-${index}`}
          type="button"
          className="youtube-thumbnail-card"
          onClick={() => onSelectTrack(track.id, results, true)}
          title={`Play ${track.title || 'track'}`}
        >
          <span className="youtube-thumbnail-image">
            <CoverImage src={track.thumbnailUrl} token={token} />
            {track.duration ? (
              <span className="youtube-thumbnail-duration">
                {formatTime(track.duration)}
              </span>
            ) : null}
            <span className="youtube-thumbnail-play" aria-hidden="true">
              <Icon name="play" />
            </span>
          </span>
          <span className="youtube-thumbnail-copy">
            <strong>{track.title || 'Untitled track'}</strong>
            <small>{track.artist || 'Unknown artist'}</small>
          </span>
        </button>
      ))}
      {hasMore ? (
        <div ref={sentinelRef} className="youtube-load-more" aria-live="polite">
          {isLoadingMore ? 'Loading more videos…' : 'Scroll for more videos'}
        </div>
      ) : null}
    </section>
  );
}

function Discover({
  query,
  source,
  results,
  isSearching,
  error,
  onQueryChange,
  onSourceChange,
  onRetry,
  activeTrack,
  isPlaying,
  favoriteIds,
  onSelectTrack,
  onToggleFavorite,
  onSaveToLibrary,
  onSaveYouTube,
  token,
  hasMore,
  isLoadingMore,
  onLoadMore,
}) {
  const inputRef = useRef(null);
  const isYoutube = source === 'youtube';
  const trimmedQuery = query.trim();
  const hasQuery = trimmedQuery.length > 0;
  const isYoutubeFeed = isYoutube && !hasQuery;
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

      {hasQuery || isSearching || results.length > 0 ? (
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
                  ? 'Fresh music videos ready to play or save'
                  : `${results.length} ${results.length === 1 ? 'track' : 'tracks'} found`}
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
          {isYoutube ? <><span /><span /></> : null}
        </div>
      ) : isYoutube ? (
        <YoutubeThumbnailGrid
          results={results}
          onSelectTrack={onSelectTrack}
          token={token}
          hasMore={hasMore}
          isLoadingMore={isLoadingMore}
          onLoadMore={onLoadMore}
        />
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
              ? `Nothing matched “${trimmedQuery}”. Try another keyword or switch to ${
                  isYoutube ? 'Library' : 'YouTube'
                }.`
              : 'Type a song title or artist above, or pick a suggestion to get started.'
          }
          showSource
        />
      )}
    </div>
  );
}

export default Discover;
