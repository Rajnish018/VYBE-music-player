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

const SEARCH_DEBOUNCE_MS = 650;
const YOUTUBE_STARTER_QUERY = 'music videos';

export function useDiscover({
  token,
  authReady,
  view,
  clearSession,
}) {
  /*
   * Cache search results.
   *
   * key:
   * source:query
   */
  const discoverCacheRef = useRef(
    new Map(),
  );

  /*
   * Track the latest request.
   *
   * Prevents an old request from updating
   * loading/results after a newer request starts.
   */
  const requestIdRef = useRef(0);
  const catalogVersion = useAppStore((state) => state.catalogVersion);

  const [
    discoverQuery,
    setDiscoverQuery,
  ] = useState('');

  const [
    debouncedQuery,
    setDebouncedQuery,
  ] = useState('');

  const [
    discoverSource,
    setDiscoverSource,
  ] = useState('youtube');

  const [
    discoverResults,
    setDiscoverResults,
  ] = useState([]);

  const [
    discoverLoading,
    setDiscoverLoading,
  ] = useState(false);

  const [
    discoverError,
    setDiscoverError,
  ] = useState('');

  const [discoverPage, setDiscoverPage] = useState(0);
  const [discoverHasMore, setDiscoverHasMore] = useState(false);
  const [discoverLoadingMore, setDiscoverLoadingMore] = useState(false);

  /*
   * Normalize results only when results change.
   */
  const normalizedDiscoverResults =
    useMemo(
      () =>
        discoverResults.map(
          normalizeTrack,
        ),
      [discoverResults],
    );

  useEffect(() => {
    for (const key of discoverCacheRef.current.keys()) {
      if (key.startsWith('library:')) discoverCacheRef.current.delete(key);
    }
  }, [catalogVersion]);

  /*
   * DEBOUNCE SEARCH INPUT
   *
   * User can type freely without making
   * an API request for every character.
   */
  useEffect(() => {
    const timeoutId =
      window.setTimeout(() => {
        setDebouncedQuery(
          discoverQuery,
        );
      }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [discoverQuery]);

  /*
   * SEARCH API
   */
  useEffect(() => {
    /*
     * Don't search when:
     * - authentication isn't ready
     * - user isn't on Discover page
     */
    if (
      !authReady ||
      view !== 'discover'
    ) {
      setDiscoverLoading(false);
      return undefined;
    }

    const cleanQuery =
      debouncedQuery.trim();

    // Give the YouTube tab a useful first-open experience instead of an empty
    // state. Library search remains opt-in because it only searches the user's
    // catalog.
    const isYouTubeFeed =
      discoverSource === 'youtube' && cleanQuery.length === 0;
    const searchQuery = isYouTubeFeed
      ? YOUTUBE_STARTER_QUERY
      : cleanQuery;

    /*
     * Require at least 3 characters for an entered search.
     */
    if (searchQuery.length < 3) {
      setDiscoverResults([]);
      setDiscoverError('');
      setDiscoverLoading(false);
      setDiscoverPage(0);
      setDiscoverHasMore(false);

      return undefined;
    }

    /*
     * Create cache key.
     */
    const cacheKey =
      `${discoverSource}:${searchQuery.toLowerCase()}`;

    /*
     * Check cache first.
     */
    const cachedResults =
      discoverCacheRef.current.get(
        cacheKey,
      );

    if (cachedResults) {
      setDiscoverResults(
        cachedResults,
      );
      setDiscoverError('');
      setDiscoverLoading(false);
      setDiscoverPage(1);
      setDiscoverHasMore(
        discoverSource === 'youtube' && cachedResults.length >= 20,
      );

      return undefined;
    }

    /*
     * New request ID.
     */
    const requestId =
      ++requestIdRef.current;

    /*
     * Abort controller for this request.
     */
    const controller =
      new AbortController();

    setDiscoverLoading(true);
    setDiscoverError('');

    const source =
      discoverSource === 'youtube'
        ? 'youtube'
        : '';

    tracksApi
      .search(
        searchQuery,
        token,
        controller.signal,
        source,
      )
      .then((results) => {
        /*
         * Ignore results from an old request.
         */
        if (
          requestId !==
          requestIdRef.current
        ) {
          return;
        }

        /*
         * Save to cache.
         */
        discoverCacheRef.current.set(
          cacheKey,
          results,
        );

        /*
         * Update current results.
         */
        setDiscoverResults(
          results,
        );
        setDiscoverPage(1);
        setDiscoverHasMore(
          discoverSource === 'youtube' && results.length >= 20,
        );
      })
      .catch((error) => {
        /*
         * Ignore aborted requests.
         */
        if (
          error?.name ===
          'AbortError'
        ) {
          return;
        }

        /*
         * Ignore stale requests.
         */
        if (
          requestId !==
          requestIdRef.current
        ) {
          return;
        }

        /*
         * Authentication expired.
         */
        if (error?.status === 401) {
          clearSession();
          return;
        }

        setDiscoverResults([]);
      setDiscoverPage(0);
      setDiscoverHasMore(false);
        setDiscoverError(
          error?.message ||
            'Search failed.',
        );
      })
      .finally(() => {
        /*
         * Only the latest request can
         * change loading state.
         */
        if (
          requestId ===
          requestIdRef.current
        ) {
          setDiscoverLoading(false);
        }
      });

    /*
     * Abort request when:
     *
     * - query changes
     * - source changes
     * - page changes
     * - token changes
     * - component unmounts
     */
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

  /*
   * Change search source.
   */
  const changeDiscoverSource =
    useCallback((nextSource) => {
      setDiscoverSource(
        nextSource,
      );

      setDiscoverResults([]);
      setDiscoverPage(0);
      setDiscoverHasMore(false);
      setDiscoverLoadingMore(false);

      setDiscoverError('');
    }, []);

  /*
   * Clear search error.
   */
  const clearDiscoverError =
    useCallback(() => {
      setDiscoverError('');
    }, []);

  const loadMoreDiscoverResults = useCallback(async () => {
    if (
      discoverLoading ||
      discoverLoadingMore ||
      !discoverHasMore ||
      discoverSource !== 'youtube' ||
      !token
    ) {
      return;
    }

    const cleanQuery = debouncedQuery.trim();
    const searchQuery = cleanQuery || YOUTUBE_STARTER_QUERY;
    const requestId = ++requestIdRef.current;

    setDiscoverLoadingMore(true);
    try {
      const nextResults = await tracksApi.search(
        searchQuery,
        token,
        undefined,
        'youtube',
        discoverPage,
      );

      if (requestId !== requestIdRef.current) return;

      setDiscoverResults((current) => {
        const knownIds = new Set(current.map((track) => track.id));
        return current.concat(nextResults.filter((track) => !knownIds.has(track.id)));
      });
      setDiscoverPage((current) => current + 1);
      setDiscoverHasMore(nextResults.length >= 20);
    } catch (error) {
      if (requestId === requestIdRef.current) {
        setDiscoverError(error?.message || 'Unable to load more YouTube results.');
      }
    } finally {
      if (requestId === requestIdRef.current) {
        setDiscoverLoadingMore(false);
      }
    }
  }, [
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

    discoverResults:
      normalizedDiscoverResults,

    discoverLoading,

    discoverLoadingMore,

    discoverHasMore,

    discoverError,

    setDiscoverQuery,

    setDiscoverSource:
      changeDiscoverSource,

    loadMoreDiscoverResults,

    clearDiscoverError,
  };
}
