import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  Music2,
  ListMusic,
  Search,
  ArrowRight,
  Disc3,
  LoaderCircle,
  RefreshCw,
} from 'lucide-react';

import { Link, useNavigate } from 'react-router-dom';

import Icon from '../components/Icons';
import CoverImage from '../components/CoverImage';
import TrackList from '../components/TrackList';
import PageHeader from '../components/PageHeader';
import FollowingArtistsSection from '../components/FollowingArtistsSection';

import { useAppStore } from '../store/appStore';

import './Library.css';

const TRACKS_PER_LOAD = 20;

/* =========================================================
   PLAYLIST HELPERS
========================================================= */

function getPlaylistId(playlist) {
  return playlist?.id ?? playlist?.playlistId;
}

function getPlaylistName(playlist) {
  return playlist?.name ?? playlist?.title ?? 'Untitled playlist';
}

function getPlaylistTracks(playlist) {
  const entries =
    playlist?.tracks ??
    playlist?.playlistTracks ??
    playlist?.songs ??
    playlist?.items ??
    [];

  if (!Array.isArray(entries)) {
    return [];
  }

  return entries
    .map((entry) => entry?.track ?? entry?.song ?? entry)
    .filter(Boolean);
}

function getPlaylistCount(playlist) {
  if (typeof playlist?.trackCount === 'number') {
    return playlist.trackCount;
  }

  if (typeof playlist?._count?.tracks === 'number') {
    return playlist._count.tracks;
  }

  if (typeof playlist?._count?.playlistTracks === 'number') {
    return playlist._count.playlistTracks;
  }

  if (typeof playlist?.tracksCount === 'number') {
    return playlist.tracksCount;
  }

  return getPlaylistTracks(playlist).length;
}

function getTrackThumbnailUrl(track) {
  if (!track || typeof track !== 'object') {
    return '';
  }

  const candidates = [
    track.thumbnailUrl,
    track.coverUrl,
    track.artworkUrl,
    track.imageUrl,
    track.cover,
    track.artwork,
    track.album?.thumbnailUrl,
    track.album?.coverUrl,
    track.album?.imageUrl,
    track.album?.artworkUrl,
    track.album?.cover,
    track.album?.artwork,
    track.metadata?.thumbnailUrl,
    track.metadata?.coverUrl,
  ];

  return (
    candidates.find(
      (value) =>
        typeof value === 'string' && value.trim().length > 0,
    )?.trim() ?? ''
  );
}

function getPlaylistArtwork(playlist) {
  return getPlaylistTracks(playlist)
    .map((track) => ({
      id: track?.id,
      title: track?.title,
      thumbnailUrl: getTrackThumbnailUrl(track),
    }))
    .filter((track) => track.thumbnailUrl)
    .slice(0, 4);
}

/* =========================================================
   PLAYLIST ARTWORK
========================================================= */

function PlaylistArtwork({ playlist, token }) {
  const covers = getPlaylistArtwork(playlist);

  if (covers.length === 0) {
    return (
      <div className="library-playlist-artwork library-playlist-artwork-empty">
        <Disc3 size={44} strokeWidth={1.4} />

        <span className="library-artwork-note">
          <Music2 size={18} />
        </span>
      </div>
    );
  }

  if (covers.length === 1) {
    return (
      <div className="library-playlist-artwork">
        <CoverImage
          key={covers[0].id ?? covers[0].thumbnailUrl}
          src={covers[0].thumbnailUrl}
          token={token}
          className="library-playlist-artwork-image"
        />
      </div>
    );
  }

  return (
    <div className="library-playlist-artwork library-playlist-artwork-grid">
      {covers.map((track, index) => (
        <div
          className="library-playlist-artwork-cell"
          key={`${track.id ?? track.title ?? 'track'}-${index}`}
        >
          <CoverImage
            src={track.thumbnailUrl}
            token={token}
            className="library-playlist-artwork-image"
          />
        </div>
      ))}
    </div>
  );
}

/* =========================================================
   PLAYLIST CARD

   Clicking a playlist navigates directly to its details page:
   /playlists/:id
========================================================= */

function PlaylistCard({ playlist, token }) {
  const playlistId = getPlaylistId(playlist);
  const name = getPlaylistName(playlist);
  const count = getPlaylistCount(playlist);

  // A playlist without an ID cannot open a specific details page.
  if (playlistId == null || String(playlistId).trim() === '') {
    return (
      <div
        className="library-playlist-card"
        aria-label={`${name}, ${count} ${
          count === 1 ? 'song' : 'songs'
        }`}
      >
        <div className="library-playlist-card-artwork">
          <PlaylistArtwork playlist={playlist} token={token} />
        </div>

        <div className="library-playlist-card-info">
          <h3 title={name}>{name}</h3>
          <p>
            {count} {count === 1 ? 'song' : 'songs'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <Link
      className="library-playlist-card"
      to={`/playlists/${encodeURIComponent(String(playlistId))}`}
      aria-label={`Open playlist ${name}, ${count} ${
        count === 1 ? 'song' : 'songs'
      }`}
    >
      <div className="library-playlist-card-artwork">
        <PlaylistArtwork playlist={playlist} token={token} />

        <span className="library-playlist-card-play">
          <ArrowRight size={20} />
        </span>
      </div>

      <div className="library-playlist-card-info">
        <h3 title={name}>{name}</h3>

        <p>
          {count} {count === 1 ? 'song' : 'songs'}
        </p>
      </div>
    </Link>
  );
}

/* =========================================================
   MAIN LIBRARY
========================================================= */

function Library({
  tracks = [],
  query = '',
  onQueryChange,
  activeTrack,
  isPlaying,
  favoriteIds,
  onSelectTrack,
  onToggleFavorite,
  token,
}) {
  const [visibleCount, setVisibleCount] = useState(TRACKS_PER_LOAD);

  const loadMoreRef = useRef(null);

  /*
   * The Zustand store is the single source of truth for playlists.
   * Do not fetch playlists separately from this component.
   */

  const playlists = useAppStore((state) => state.playlists);

  const playlistsLoaded = useAppStore(
    (state) => state.playlistsLoaded,
  );

  const playlistsLoading = useAppStore(
    (state) => state.playlistsLoading,
  );

  const playlistsError = useAppStore(
    (state) => state.playlistsError,
  );

  const loadPlaylists = useAppStore(
    (state) => state.loadPlaylists,
  );

  const safePlaylists = Array.isArray(playlists) ? playlists : [];

  const safeTracks = Array.isArray(tracks) ? tracks : [];

  const playlistLoading =
    Boolean(token) && (!playlistsLoaded || playlistsLoading);

  /* =========================================================
     LOAD PLAYLISTS
  ========================================================= */

  useEffect(() => {
    if (!token) {
      return;
    }

    // Uses the shared store cache and deduplicates in-flight requests.
    loadPlaylists().catch((error) => {
      console.error(
        'Failed to load library playlists:',
        error,
      );
    });
  }, [token, loadPlaylists]);

  const retryLoadPlaylists = useCallback(() => {
    loadPlaylists({ force: true }).catch((error) => {
      console.error(
        'Failed to reload playlists:',
        error,
      );
    });
  }, [loadPlaylists]);

  /* =========================================================
     FILTER TRACKS
  ========================================================= */

  const filteredTracks = useMemo(() => {
    const search = query.trim().toLowerCase();

    if (!search) {
      return safeTracks;
    }

    return safeTracks.filter((track) => {
      const text = [
        track?.title,
        track?.artist,
        track?.album,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return text.includes(search);
    });
  }, [safeTracks, query]);

  /* =========================================================
     FILTER PLAYLISTS

     Search matches playlist name, description, and track metadata
     already present in the playlist response.
  ========================================================= */

  const filteredPlaylists = useMemo(() => {
    const search = query.trim().toLowerCase();

    if (!search) {
      return safePlaylists;
    }

    return safePlaylists.filter((playlist) => {
      const playlistText = [
        getPlaylistName(playlist),
        playlist?.description,
        ...getPlaylistTracks(playlist).flatMap((track) => [
          track?.title,
          track?.artist,
          track?.album,
        ]),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return playlistText.includes(search);
    });
  }, [safePlaylists, query]);

  /* =========================================================
     VISIBLE TRACKS
  ========================================================= */

  const visibleTracks = useMemo(
    () => filteredTracks.slice(0, visibleCount),
    [filteredTracks, visibleCount],
  );

  const hasMore = visibleCount < filteredTracks.length;

  /* =========================================================
     LOAD NEXT BATCH
  ========================================================= */

  const loadMore = useCallback(() => {
    setVisibleCount((current) =>
      Math.min(
        current + TRACKS_PER_LOAD,
        filteredTracks.length,
      ),
    );
  }, [filteredTracks.length]);

  /* =========================================================
     INFINITE SCROLL
  ========================================================= */

  useEffect(() => {
    const element = loadMoreRef.current;

    if (
      !element ||
      !hasMore ||
      typeof IntersectionObserver === 'undefined'
    ) {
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

  /* =========================================================
     RESET PAGINATION
  ========================================================= */

  useEffect(() => {
    setVisibleCount(TRACKS_PER_LOAD);
  }, [query, tracks]);

  /* =========================================================
     RENDER
  ========================================================= */

  return (
    <main className="library-page">
      <PageHeader
        eyebrow="YOUR COLLECTION"
        title="Your Library"
        description="Your playlists, your favorite tracks, all in one place."
        right={
          <div className="library-header-badge">
            <Music2 size={17} />

            <span>
              {safeTracks.length}{' '}
              {safeTracks.length === 1 ? 'track' : 'tracks'}
            </span>
          </div>
        }
      />

      {/* =====================================================
          GLOBAL SEARCH
      ===================================================== */}

      <section
        className="library-global-search-section"
        aria-label="Search your library"
      >
        <label className="library-search-box library-global-search-box">
          <Search size={19} />

          <input
            type="search"
            placeholder="Search playlists, songs, artists, or albums..."
            value={query}
            onChange={(event) =>
              onQueryChange?.(event.target.value)
            }
            aria-label="Search playlists and tracks"
          />

          {query && (
            <button
              type="button"
              className="library-clear-search"
              onClick={() => onQueryChange?.('')}
              aria-label="Clear search"
            >
              ×
            </button>
          )}
        </label>

        {query.trim() && (
          <p
            className="library-search-summary"
            aria-live="polite"
          >
            Found {filteredPlaylists.length}{' '}
            {filteredPlaylists.length === 1
              ? 'playlist'
              : 'playlists'}{' '}
            and {filteredTracks.length}{' '}
            {filteredTracks.length === 1 ? 'track' : 'tracks'}
          </p>
        )}
      </section>

      {/* =====================================================
          PLAYLISTS SECTION
      ===================================================== */}

      <section
        className="library-playlists-section"
        aria-labelledby="library-playlists-heading"
      >
        <div className="library-section-heading">
          <div className="library-section-title">
            <div className="library-section-icon">
              <ListMusic size={21} />
            </div>

            <div>
              <h2 id="library-playlists-heading">
                Your playlists
              </h2>

              <p>Collections you have created.</p>
            </div>
          </div>

          <Link
            to="/playlists"
            className="library-view-all"
          >
            Manage playlists
            <ArrowRight size={16} />
          </Link>
        </div>

        {/* NOT SIGNED IN */}

        {!token ? (
          <div className="library-playlists-empty">
            <div className="library-playlists-empty-icon">
              <ListMusic size={31} />
            </div>

            <div className="library-playlists-empty-copy">
              <h3>Sign in to view your playlists</h3>

              <p>
                Your personal playlists will appear here after
                you sign in.
              </p>

              <Link
                to="/login"
                className="library-create-playlist-button"
              >
                <span>Sign in</span>
                <ArrowRight size={17} />
              </Link>
            </div>
          </div>
        ) : playlistLoading ? (
          /* LOADING */

          <div
            className="library-playlists-status"
            role="status"
            aria-live="polite"
          >
            <LoaderCircle
              size={23}
              className="library-spin"
            />

            <span>Loading your playlists...</span>
          </div>
        ) : playlistsError ? (
          /* ERROR */

          <div
            className="library-playlists-error"
            role="alert"
          >
            <div>
              <h3>Could not load playlists</h3>
              <p>{playlistsError}</p>
            </div>

            <button
              type="button"
              className="library-retry-button"
              onClick={retryLoadPlaylists}
            >
              <RefreshCw size={16} />
              Retry
            </button>
          </div>
        ) : safePlaylists.length === 0 ? (
          /* NO PLAYLISTS */

          <div className="library-playlists-empty">
            <div className="library-playlists-empty-icon">
              <ListMusic size={31} />
            </div>

            <div className="library-playlists-empty-copy">
              <h3>Your playlists will appear here</h3>

              <p>
                Create a playlist and organize your music into
                collections for every mood.
              </p>

              <Link
                to="/playlists"
                className="library-create-playlist-button"
              >
                <span>Explore playlists</span>
                <ArrowRight size={17} />
              </Link>
            </div>
          </div>
        ) : filteredPlaylists.length === 0 ? (
          /* NO SEARCH MATCHES */

          <div className="library-playlists-empty library-search-empty">
            <div className="library-playlists-empty-icon">
              <Search size={28} />
            </div>

            <div className="library-playlists-empty-copy">
              <h3>No matching playlists</h3>

              <p>
                Try another playlist name, song title, or artist.
              </p>
            </div>
          </div>
        ) : (
          /* PLAYLIST GRID */

          <div className="library-playlists-grid">
            {filteredPlaylists.map((playlist, index) => (
              <PlaylistCard
                key={
                  getPlaylistId(playlist) ??
                  `playlist-${index}`
                }
                playlist={playlist}
                token={token}
              />
            ))}

            {!query.trim() && (
              <Link
                to="/playlists"
                className="library-create-playlist-card"
              >
                <div className="library-create-playlist-icon">
                  <span>+</span>
                </div>

                <h3>Create a playlist</h3>

                <p>
                  Build a collection of your favorite songs.
                </p>
              </Link>
            )}
          </div>
        )}
      </section>

      {/* =====================================================
          MUSIC LIBRARY SECTION
      ===================================================== */}

      {token && <FollowingArtistsSection token={token} onSelectTrack={onSelectTrack} />}

      <section className="library-music-section">
        <div className="library-music-heading">
          <div>
            <span className="library-section-eyebrow">
              YOUR MUSIC
            </span>

            <h2>All tracks</h2>

            <p>Search and play music from your library.</p>
          </div>

          <div className="library-track-total">
            <strong>{filteredTracks.length}</strong>

            <span>
              {filteredTracks.length === 1
                ? 'track'
                : 'tracks'}
            </span>
          </div>
        </div>

        {/* TRACK LIST */}

        <div className="library-track-list-container">
          <TrackList
            tracks={visibleTracks}
            queueTracks={visibleTracks}
            activeTrack={activeTrack}
            isPlaying={isPlaying}
            favoriteIds={favoriteIds}
            onSelectTrack={onSelectTrack}
            onToggleFavorite={onToggleFavorite}
            token={token}
            emptyTitle={
              query
                ? 'No matching tracks'
                : 'Your library is empty'
            }
            emptyCopy={
              query
                ? 'Try another title, artist, or album.'
                : 'Upload audio files from the admin panel to start listening.'
            }
          />
        </div>

        {/* LOAD MORE */}

        {hasMore && (
          <div
            ref={loadMoreRef}
            className="library-load-more"
            aria-live="polite"
          >
            <LoaderCircle
              size={19}
              className="library-spin"
            />

            <span>Loading more tracks...</span>
          </div>
        )}

        {!hasMore &&
          filteredTracks.length > TRACKS_PER_LOAD && (
            <div className="library-load-end">
              All {filteredTracks.length} tracks loaded
            </div>
          )}
      </section>
    </main>
  );
}

export default Library;
