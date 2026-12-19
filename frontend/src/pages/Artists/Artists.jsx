import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { useNavigate } from 'react-router-dom';
import Icon from '../../components/Icons';
import CoverImage from '../../components/CoverImage';
import PageHeader from '../../components/PageHeader';
import publicArtistsApi from '../../api/publicArtistsApi.js';
import { useAppStore } from '../../store/appStore';

import './Artists.css';

const ARTISTS_PER_LOAD = 8;
const LOAD_MORE_DELAY = 500;

function normalizeName(value) {
  return String(value || '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase();
}

function coverUrl(value) {
  const url = String(value || '').trim();

  const markdownMatch = url.match(
    /^\[.*?\]\((https?:\/\/.+?)\)$/
  );

  return markdownMatch?.[1] || url;
}

function Artists({ token }) {
  const navigate = useNavigate();

  const loadMoreRef = useRef(null);
  const loadingMoreRef = useRef(false);
  const timeoutRef = useRef(null);
  const prefetchTimerRef = useRef(null);
  const followPendingRef = useRef(false);

  const [query, setQuery] = useState('');

  const artistDiscovery = useAppStore((state) => state.artistDiscovery);
  const loadArtistDiscovery = useAppStore((state) => state.loadArtistDiscovery);
  const refreshArtistDiscovery = useAppStore((state) => state.refreshArtistDiscovery);
  const updateArtistDiscovery = useAppStore((state) => state.updateArtistDiscovery);
  const loadArtistTracks = useAppStore((state) => state.loadArtistTracks);
  const following = artistDiscovery.following;
  const recommended = artistDiscovery.recommended;
  const loading = artistDiscovery.loading;

  const [visibleCount, setVisibleCount] = useState(
    ARTISTS_PER_LOAD
  );

  const [pendingId, setPendingId] = useState('');
  const [error, setError] = useState('');

  /*
   * Load followed and recommended artists.
   */
  const load = useCallback(async () => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }

    loadingMoreRef.current = false;

    setVisibleCount(ARTISTS_PER_LOAD);
    setError('');

    if (!token) {
      return;
    }

    try {
      await loadArtistDiscovery();
    } catch (cause) {
      setError(cause?.message || 'Unable to load artists.');
    }
  }, [loadArtistDiscovery, token]);

  useEffect(() => {
    load();

    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      if (prefetchTimerRef.current) clearTimeout(prefetchTimerRef.current);
    };
  }, [load]);

  /*
   * Search both sections.
   */
  const filterArtists = useCallback(
    (items) => {
      const search = normalizeName(query);

      if (!search) {
        return items;
      }

      return items.filter((artist) =>
        normalizeName(artist.name).includes(search)
      );
    },
    [query]
  );

  const shownFollowing = useMemo(
    () => filterArtists(following),
    [following, filterArtists]
  );

  const shownRecommended = useMemo(
    () => filterArtists(recommended),
    [recommended, filterArtists]
  );

  /*
   * Display a limited number of artists initially.
   * Scrolling to the bottom reveals more artists.
   */
  const visibleFollowing = useMemo(
    () => shownFollowing.slice(0, visibleCount),
    [shownFollowing, visibleCount]
  );

  const visibleRecommended = useMemo(
    () => shownRecommended.slice(0, visibleCount),
    [shownRecommended, visibleCount]
  );

  const hasMore =
    visibleCount < shownFollowing.length ||
    visibleCount < shownRecommended.length;

  const noMatches =
    Boolean(query.trim()) &&
    shownFollowing.length === 0 &&
    shownRecommended.length === 0;

  /*
   * Reset the visible count when the search changes.
   */
  useEffect(() => {
    setVisibleCount(ARTISTS_PER_LOAD);
    loadingMoreRef.current = false;
  }, [query]);

  /*
   * Load more artists with a short loading animation.
   */
  const loadMore = useCallback(() => {
    if (
      loading ||
      loadingMoreRef.current ||
      !hasMore
    ) {
      return;
    }

    loadingMoreRef.current = true;

    timeoutRef.current = setTimeout(() => {
      setVisibleCount((current) => current + ARTISTS_PER_LOAD);

      loadingMoreRef.current = false;
      timeoutRef.current = null;
    }, LOAD_MORE_DELAY);
  }, [loading, hasMore]);

  /*
   * IntersectionObserver triggers when the bottom sentinel
   * enters the viewport.
   */
  useEffect(() => {
    const sentinel = loadMoreRef.current;

    if (!sentinel || loading || !hasMore) {
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];

        if (entry?.isIntersecting) {
          loadMore();
        }
      },
      {
        root: null,
        rootMargin: '250px 0px',
        threshold: 0,
      }
    );

    observer.observe(sentinel);

    return () => {
      observer.disconnect();
    };
  }, [loadMore, loading, hasMore]);

  /*
   * Navigate to the artist detail page.
   */
  const prefetchArtist = useCallback((artist) => {
    if (token && artist?.id) {
      void loadArtistTracks(artist.id).catch(() => {});
    }
  }, [loadArtistTracks, token]);

  const scheduleArtistPrefetch = useCallback((artist) => {
    clearTimeout(prefetchTimerRef.current);
    prefetchTimerRef.current = setTimeout(() => prefetchArtist(artist), 300);
  }, [prefetchArtist]);

  const cancelArtistPrefetch = useCallback(() => {
    clearTimeout(prefetchTimerRef.current);
    prefetchTimerRef.current = null;
  }, []);

  const openArtist = useCallback(
    (artist) => {
      const key =
        artist.normalizedName ||
        normalizeName(artist.name);

      if (key) {
        cancelArtistPrefetch();
        prefetchArtist(artist);
        navigate(`/artists/${encodeURIComponent(key)}`, { state: { artist } });
      }
    },
    [cancelArtistPrefetch, navigate, prefetchArtist]
  );

  /*
   * Follow or unfollow an artist.
   */
  const updateFollow = async (
    event,
    artist,
    shouldFollow
  ) => {
    event.stopPropagation();

    if (!token || !artist?.id || followPendingRef.current) {
      return;
    }

    followPendingRef.current = true;
    setPendingId(artist.id);
    setError('');

    try {
      if (shouldFollow) {
        await publicArtistsApi.follow(token, artist.id);

        updateArtistDiscovery(artist, true);
      } else {
        await publicArtistsApi.unfollow(token, artist.id);
        updateArtistDiscovery(artist, false);
      }
    } catch (cause) {
      setError(
        cause?.message ||
          'Unable to update followed artists.'
      );
    } finally {
      followPendingRef.current = false;
      setPendingId('');
    }
  };

  /*
   * Circular artist card.
   */
  const ArtistCard = ({ artist, isFollowing }) => {
    const imageUrl = coverUrl(artist.coverUrl);

    const isPending = pendingId === artist.id;

    return (
      <article className="artist-card">
        <button
          className="artist-card-open"
          type="button"
          onClick={() => openArtist(artist)}
          onMouseEnter={() => scheduleArtistPrefetch(artist)}
          onMouseLeave={cancelArtistPrefetch}
          onFocus={() => scheduleArtistPrefetch(artist)}
          onBlur={cancelArtistPrefetch}
          aria-label={`Open artist ${artist.name}`}
        >
          <span className="artist-card-cover">
            {imageUrl ? (
              <CoverImage
                src={imageUrl}
                token={token}
              />
            ) : (
              <span className="artist-cover-placeholder">
                <Icon name="user" />
              </span>
            )}

          </span>

          <strong
            className="artist-card-name"
            title={artist.name}
          >
            {artist.name}
          </strong>
        </button>

        <button
          className={`artist-follow-button ${
            isFollowing ? 'following' : ''
          }`}
          type="button"
          disabled={isPending}
          aria-label={
            isFollowing
              ? `Unfollow ${artist.name}`
              : `Follow ${artist.name}`
          }
          onClick={(event) =>
            updateFollow(event, artist, !isFollowing)
          }
        >
          {isPending
            ? 'Saving…'
            : isFollowing
              ? 'Following'
              : 'Follow'}
        </button>
      </article>
    );
  };

  /*
   * Artist section.
   */
  const ArtistSection = ({
    title,
    artists,
    isFollowing = false,
  }) => {
    const emptyMessage = query.trim()
      ? `No ${title.toLowerCase()} match your search.`
      : isFollowing
        ? 'Follow artists to see them here.'
        : 'No artist recommendations yet.';

    return (
      <section className="artists-section">
        <h2>{title}</h2>

        {artists.length > 0 ? (
          <div className="artists-grid">
            {artists.map((artist) => (
              <ArtistCard
                key={artist.id}
                artist={artist}
                isFollowing={isFollowing}
              />
            ))}
          </div>
        ) : (
          <p className="artists-section-empty">
            {emptyMessage}
          </p>
        )}
      </section>
    );
  };

  return (
    <section className="artists-page">
      <PageHeader
        eyebrow="Library"
        title="Artists"
        description="Artists you follow and recommendations based on your listening."
      />

      {/* Search */}
      <div className="artists-toolbar">
        <label className="artist-search">
          <Icon name="search" />

          <input
            type="search"
            value={query}
            onChange={(event) =>
              setQuery(event.target.value)
            }
            placeholder="Search artists..."
            aria-label="Search followed and recommended artists"
          />

          {query && (
            <button
              className="artist-search-clear"
              type="button"
              aria-label="Clear artist search"
              onClick={() => setQuery('')}
            >
              <Icon name="close" />
            </button>
          )}
        </label>
      </div>

      {/* Error */}
      {error && (
        <div className="artists-error" role="alert">
          <span>{error}</span>

          <button
            type="button"
            onClick={() => refreshArtistDiscovery().catch((cause) => setError(cause?.message || 'Unable to load artists.'))}
          >
            Retry
          </button>
        </div>
      )}

      {/* Initial loading */}
      {loading &&
        following.length === 0 &&
        recommended.length === 0 && (
          <div
            className="artists-loading"
            role="status"
            aria-live="polite"
          >
            <span className="artists-loader" />
            <span>Loading artists...</span>
          </div>
        )}

      {/* Artist sections */}
      {!(
        loading &&
        following.length === 0 &&
        recommended.length === 0
      ) && (
        <>
          {noMatches ? (
            <div className="artists-empty">
              <Icon name="user" />

              <h2>No artists match your search</h2>

              <p>
                Try another artist name.
              </p>
            </div>
          ) : (
            <>
              <ArtistSection
                title="Following Artists"
                artists={visibleFollowing}
                isFollowing
              />

              <ArtistSection
                title="Recommended Artists"
                artists={visibleRecommended}
              />
            </>
          )}

          {/* Infinite-scroll sentinel */}
          {!noMatches && hasMore && (
            <div
              className="artists-load-more"
              ref={loadMoreRef}
              role="status"
              aria-live="polite"
            >
            </div>
          )}

          {!loading && !hasMore && !noMatches && (
            <div className="artists-load-end">
              You have reached the end.
            </div>
          )}
        </>
      )}
    </section>
  );
}

export default Artists;
