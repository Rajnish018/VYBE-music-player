import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { tracksApi } from '../api';
import { normalizeTrack } from '../utils/track';
import { useAppStore } from '../store/appStore';

const SEARCH_DEBOUNCE_MS = 450;
const YOUTUBE_STARTER_QUERY = 'music videos';
const YOUTUBE_MIN_PAGE_FOR_MORE = 10;

export function useDiscover({
  token,
  authReady,
  view,
  clearSession,
}) {
  /*
   * Cache search results.
   *
   * key: source:query
   * value: { results, albums, artists, page, hasMore }
   */
  const discoverCacheRef = useRef(new Map());

  /*
   * Track the latest primary search request and prevent stale
   * pagination responses from mutating a newer search.
   */
  const requestIdRef = useRef(0);
  const metaRequestIdRef = useRef(0);
  const searchVersionRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const catalogVersion = useAppStore((state) => state.catalogVersion);

  const [discoverQuery, setDiscoverQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [discoverSource, setDiscoverSource] = useState('youtube');
  const [discoverResults, setDiscoverResults] = useState([]);
  const [discoverAlbums, setDiscoverAlbums] = useState([]);
  const [discoverArtists, setDiscoverArtists] = useState([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverError, setDiscoverError] = useState('');
  const [discoverLoadMoreError, setDiscoverLoadMoreError] = useState('');
  const [discoverPage, setDiscoverPage] = useState(0);
  const [discoverHasMore, setDiscoverHasMore] = useState(false);
  const [discoverLoadingMore, setDiscoverLoadingMore] = useState(false);
  const discoverResultsRef = useRef([]);

  useEffect(() => {
    discoverResultsRef.current = discoverResults;
  }, [discoverResults]);

  const normalizedDiscoverResults = useMemo(
    () => discoverResults.map(normalizeTrack),
    [discoverResults],
  );

  useEffect(() => {
    for (const key of discoverCacheRef.current.keys()) {
      if (key.startsWith('library:') || key.startsWith('meta:')) {
        discoverCacheRef.current.delete(key);
      }
    }
  }, [catalogVersion]);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      setDebouncedQuery(discoverQuery);
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [discoverQuery]);

  useEffect(() => {
    if (!authReady || view !== 'discover') {
      setDiscoverLoading(false);
      return undefined;
    }

    const cleanQuery = debouncedQuery.trim();
    const isYouTubeFeed =
      discoverSource === 'youtube' && cleanQuery.length === 0;
    const searchQuery = isYouTubeFeed ? YOUTUBE_STARTER_QUERY : cleanQuery;
    const minLength = discoverSource === 'library' ? 2 : 3;

    if (searchQuery.length < minLength) {
      searchVersionRef.current += 1;
      loadingMoreRef.current = false;
      setDiscoverResults([]);
      setDiscoverAlbums([]);
      setDiscoverArtists([]);
      setDiscoverError('');
      setDiscoverLoadMoreError('');
      setDiscoverLoading(false);
      setDiscoverLoadingMore(false);
      setDiscoverPage(0);
      setDiscoverHasMore(false);
      return undefined;
    }

    const cacheKey = `${discoverSource}:${searchQuery.toLowerCase()}`;
    const cachedEntry = discoverCacheRef.current.get(cacheKey);
    const controller = new AbortController();

    if (cachedEntry) {
      searchVersionRef.current += 1;
      loadingMoreRef.current = false;
      const cachedResults = Array.isArray(cachedEntry)
        ? cachedEntry
        : cachedEntry.results;
      const cachedAlbums = Array.isArray(cachedEntry?.albums) ? cachedEntry.albums : [];
      const cachedArtists = Array.isArray(cachedEntry?.artists) ? cachedEntry.artists : [];
      const cachedPage = Array.isArray(cachedEntry) ? 1 : cachedEntry.page;
      const cachedHasMore = Array.isArray(cachedEntry)
        ? discoverSource === 'youtube' && cachedResults.length >= YOUTUBE_MIN_PAGE_FOR_MORE
        : Boolean(cachedEntry.hasMore);

      setDiscoverResults(cachedResults);
      setDiscoverAlbums(cachedAlbums);
      setDiscoverArtists(cachedArtists);
      setDiscoverError('');
      setDiscoverLoadMoreError('');
      setDiscoverLoading(false);
      setDiscoverLoadingMore(false);
      setDiscoverPage(cachedPage);
      setDiscoverHasMore(cachedHasMore);
      if (discoverSource === 'library' || isYouTubeFeed) {
        return undefined;
      }
    }

    const requestId = ++requestIdRef.current;
    const searchVersion = ++searchVersionRef.current;
    loadingMoreRef.current = false;

    if (!cachedEntry) {
      setDiscoverLoading(true);
      setDiscoverLoadingMore(false);
      setDiscoverError('');
      setDiscoverLoadMoreError('');
    }

    if (discoverSource === 'library') {
      tracksApi
        .searchCatalog(searchQuery, token, controller.signal)
        .then(({ tracks, albums, artists }) => {
          if (
            requestId !== requestIdRef.current ||
            searchVersion !== searchVersionRef.current
          ) {
            return;
          }
          discoverCacheRef.current.set(cacheKey, {
            results: tracks,
            albums,
            artists,
            page: 1,
            hasMore: false,
          });
          setDiscoverResults(tracks);
          setDiscoverAlbums(albums);
          setDiscoverArtists(artists);
          setDiscoverPage(1);
          setDiscoverHasMore(false);
        })
        .catch((error) => {
          if (error?.name === 'AbortError') return;
          if (requestId !== requestIdRef.current) return;
          if (error?.status === 401) {
            clearSession();
            return;
          }
          setDiscoverResults([]);
          setDiscoverAlbums([]);
          setDiscoverArtists([]);
          setDiscoverPage(0);
          setDiscoverHasMore(false);
          setDiscoverError(error?.message || 'Search failed.');
        })
        .finally(() => {
          if (requestId === requestIdRef.current) {
            setDiscoverLoading(false);
          }
        });

      return () => {
        controller.abort();
      };
    }

    // YouTube source: keep primary YouTube search and non-blockingly fetch
    // matching local albums & artists when the user entered a query.
    if (!cachedEntry) {
      tracksApi
        .search(searchQuery, token, controller.signal, 'youtube')
        .then((results) => {
          if (
            requestId !== requestIdRef.current ||
            searchVersion !== searchVersionRef.current
          ) {
            return;
          }

          const safeResults = Array.isArray(results) ? results : [];
          const hasMore = safeResults.length >= YOUTUBE_MIN_PAGE_FOR_MORE;

          discoverCacheRef.current.set(cacheKey, {
            results: safeResults,
            albums: discoverCacheRef.current.get(`meta:${cleanQuery.toLowerCase()}`)?.albums || [],
            artists: discoverCacheRef.current.get(`meta:${cleanQuery.toLowerCase()}`)?.artists || [],
            page: 1,
            hasMore,
          });

          setDiscoverResults(safeResults);
          setDiscoverPage(1);
          setDiscoverHasMore(hasMore);
        })
        .catch((error) => {
          if (error?.name === 'AbortError') return;
          if (requestId !== requestIdRef.current) return;
          if (error?.status === 401) {
            clearSession();
            return;
          }
          setDiscoverResults([]);
          setDiscoverPage(0);
          setDiscoverHasMore(false);
          setDiscoverError(error?.message || 'Search failed.');
        })
        .finally(() => {
          if (requestId === requestIdRef.current) {
            setDiscoverLoading(false);
          }
        });
    }

    if (!isYouTubeFeed && cleanQuery.length >= 2) {
      const metaCacheKey = `meta:${cleanQuery.toLowerCase()}`;
      const cachedMeta = discoverCacheRef.current.get(metaCacheKey);
      if (cachedMeta) {
        setDiscoverAlbums(cachedMeta.albums || []);
        setDiscoverArtists(cachedMeta.artists || []);
      } else {
        const metaRequestId = ++metaRequestIdRef.current;
        tracksApi
          .searchCatalog(cleanQuery, token, controller.signal)
          .then(({ albums, artists }) => {
            if (metaRequestId !== metaRequestIdRef.current) return;
            discoverCacheRef.current.set(metaCacheKey, { albums, artists });
            const existingYt = discoverCacheRef.current.get(cacheKey);
            if (existingYt && !Array.isArray(existingYt)) {
              discoverCacheRef.current.set(cacheKey, { ...existingYt, albums, artists });
            }
            setDiscoverAlbums(albums);
            setDiscoverArtists(artists);
          })
          .catch(() => {
            // Non-blocking catalog hint failure must not interrupt YouTube results.
          });
      }
    } else {
      setDiscoverAlbums([]);
      setDiscoverArtists([]);
    }

    return () => {
      controller.abort();
    };
  }, [
    token,
    authReady,
    view,
    debouncedQuery,
    discoverSource,
    catalogVersion,
    clearSession,
  ]);

  const changeDiscoverSource = useCallback((nextSource) => {
    searchVersionRef.current += 1;
    loadingMoreRef.current = false;
    setDiscoverSource(nextSource);
    setDiscoverResults([]);
    setDiscoverAlbums([]);
    setDiscoverArtists([]);
    setDiscoverPage(0);
    setDiscoverHasMore(false);
    setDiscoverLoadingMore(false);
    setDiscoverError('');
    setDiscoverLoadMoreError('');
  }, []);

  const clearDiscoverError = useCallback(() => {
    setDiscoverError('');
    setDiscoverLoadMoreError('');
  }, []);

  const loadMoreDiscoverResults = useCallback(async () => {
    if (
      discoverLoading ||
      loadingMoreRef.current ||
      discoverLoadingMore ||
      !discoverHasMore ||
      discoverSource !== 'youtube' ||
      !token
    ) {
      return;
    }

    const cleanQuery = debouncedQuery.trim();
    const searchQuery = cleanQuery || YOUTUBE_STARTER_QUERY;
    const cacheKey = `youtube:${searchQuery.toLowerCase()}`;
    const searchVersion = searchVersionRef.current;
    const nextPage = discoverPage;

    loadingMoreRef.current = true;
    setDiscoverLoadingMore(true);
    setDiscoverLoadMoreError('');

    try {
      const nextResults = await tracksApi.search(
        searchQuery,
        token,
        undefined,
        'youtube',
        nextPage,
      );

      if (searchVersion !== searchVersionRef.current) return;

      const safeNext = Array.isArray(nextResults) ? nextResults : [];
      const currentResults = discoverResultsRef.current;
      const knownIds = new Set(currentResults.map((track) => track.id));
      const uniqueNext = safeNext.filter((track) => !knownIds.has(track.id));
      const merged = currentResults.concat(uniqueNext);
      const nextHasMore =
        uniqueNext.length > 0 && safeNext.length >= YOUTUBE_MIN_PAGE_FOR_MORE;

      discoverResultsRef.current = merged;
      const existing = discoverCacheRef.current.get(cacheKey);
      discoverCacheRef.current.set(cacheKey, {
        ...(existing && !Array.isArray(existing) ? existing : {}),
        results: merged,
        page: nextPage + 1,
        hasMore: nextHasMore,
      });

      setDiscoverResults(merged);
      setDiscoverPage(nextPage + 1);
      setDiscoverHasMore(nextHasMore);
    } catch (error) {
      if (searchVersion === searchVersionRef.current) {
        if (error?.status === 401) {
          clearSession();
          return;
        }
        setDiscoverLoadMoreError(
          error?.message || 'Unable to load more YouTube results.',
        );
      }
    } finally {
      if (searchVersion === searchVersionRef.current) {
        loadingMoreRef.current = false;
        setDiscoverLoadingMore(false);
      }
    }
  }, [
    clearSession,
    debouncedQuery,
    discoverHasMore,
    discoverLoading,
    discoverLoadingMore,
    discoverPage,
    discoverSource,
    token,
  ]);

  return {
    discoverQuery,
    discoverSource,
    discoverResults: normalizedDiscoverResults,
    discoverAlbums,
    discoverArtists,
    discoverLoading,
    discoverLoadingMore,
    discoverHasMore,
    discoverError,
    discoverLoadMoreError,
    setDiscoverQuery,
    setDiscoverSource: changeDiscoverSource,
    loadMoreDiscoverResults,
    clearDiscoverError,
  };
}
