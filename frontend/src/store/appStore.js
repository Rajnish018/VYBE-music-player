import { create } from 'zustand';

import {
  authApi,
  favoritesApi,
  playlistsApi,
  tracksApi,
} from '../api';
import publicArtistsApi from '../api/publicArtistsApi.js';
import recommendationsApi from '../api/recommendationsApi.js';

import {
  clearStoredSession,
  STORAGE_TOKEN_KEY,
  STORAGE_USER_KEY,
} from '../handlers/authHandlers';

const DEFAULT_API_STATE = {
  label: 'Not connected',
  detail: 'Apply a backend token to load your library.',
  tone: 'neutral',
};

let initializationPromise = null;
let playlistsRequest = null;
let playlistsRequestToken = '';
const playlistDetailRequests = new Map();
const artistListRequests = new Map();
const artistDetailRequests = new Map();
const artistTracksRequests = new Map();
let artistDiscoveryRequest = null;
let artistDiscoveryToken = '';
let recommendationsRequest = null;
let recommendationsRequestToken = '';
let discoveryRequest = null;
let discoveryRequestToken = '';
const RECOMMENDATION_ALBUM_VERSION = 4;

function unwrapPlaylists(data) {
  if (Array.isArray(data)) {
    return data;
  }

  if (Array.isArray(data?.playlists)) {
    return data.playlists;
  }

  if (Array.isArray(data?.data)) {
    return data.data;
  }

  return [];
}

function unwrapPlaylist(data) {
  return data?.playlist ?? data?.data?.playlist ?? data;
}

function unwrapArtists(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.artists)) return data.artists;
  if (Array.isArray(data?.data?.artists)) return data.data.artists;
  if (Array.isArray(data?.data)) return data.data;
  return [];
}

function getArtistCacheKey(search = '') {
  return String(search || '').trim().toLocaleLowerCase();
}

function getPlaylistId(playlist) {
  return playlist?.id ?? playlist?.playlistId;
}

function readStoredToken() {
  try {
    return (
      localStorage.getItem(STORAGE_TOKEN_KEY) ||
      ''
    );
  } catch {
    return '';
  }
}

function readStoredUser() {
  try {
    return JSON.parse(
      localStorage.getItem(STORAGE_USER_KEY) ||
        'null',
    );
  } catch {
    return null;
  }
}

function writeStoredSession(token, user) {
  try {
    localStorage.setItem(
      STORAGE_TOKEN_KEY,
      token,
    );

    localStorage.setItem(
      STORAGE_USER_KEY,
      JSON.stringify(user),
    );
  } catch {
    // Ignore localStorage errors.
  }
}

function createFavoriteIds(favoriteTracks) {
  return new Set(
    (Array.isArray(favoriteTracks)
      ? favoriteTracks
      : []
    )
      .map((track) => track?.id)
      .filter(Boolean),
  );
}

function applyLibraryTracksState(
  state,
  nextTracks,
) {
  const safeTracks = Array.isArray(nextTracks)
    ? nextTracks
    : [];

  if (safeTracks.length === 0) {
    return {
      libraryTracks: [],
      tracks:
        state.tracks.length > 0
          ? state.tracks
          : [],
      activeIndex: state.activeIndex,
      apiState: {
        label: 'Library empty',
        detail:
          'Backend is reachable, but no playable tracks were returned.',
        tone: 'warning',
      },
    };
  }

  return {
    libraryTracks: safeTracks,
    tracks:
      state.tracks.length > 0
        ? state.tracks
        : safeTracks,
    activeIndex: state.activeIndex,
    apiState: {
      label: 'Library connected',
      detail: `${safeTracks.length} playable tracks loaded.`,
      tone: 'success',
    },
  };
}

function replaceTrack(list, updatedTrack) {
  if (!updatedTrack?.id) {
    return list;
  }

  return list.map((track) =>
    track.id === updatedTrack.id
      ? {
          ...track,
          ...updatedTrack,
        }
      : track,
  );
}

function addTrackToList(list, track) {
  if (!track?.id) {
    return list;
  }

  if (
    list.some(
      (current) => current.id === track.id,
    )
  ) {
    return replaceTrack(list, track);
  }

  return [...list, track];
}

export const useAppStore = create(
  (set, get) => ({
    token: readStoredToken(),

    user: readStoredUser(),

    sessionState: readStoredToken()
      ? 'checking'
      : 'anonymous',

    authLoading: false,

    authError: '',

    /*
     * tracks
     *
     * Global/discovery collection.
     *
     * This can contain tracks returned by:
     * - global library
     * - search
     * - YouTube
     * - other discovery sources
     */
    tracks: [],

    /*
     * libraryTracks
     *
     * Personal user library.
     *
     * Only tracks explicitly saved by the
     * authenticated user should appear here.
     */
    libraryTracks: [],

    activeIndex: 0,

    isLoadingLibrary: false,

    dataError: '',

    query: '',

    apiState: DEFAULT_API_STATE,

    favoriteTracks: [],

    favoriteIds: new Set(),

    playlists: [],

    playlistsLoaded: false,

    // Public artist collections are cached by normalized search query.
    artistLists: {},

    artistListsLoadedAt: {},

    artists: [],

    artistsLoaded: false,

    artistsLoading: false,

    artistsRefreshing: false,

    artistsError: '',

    artistDetails: {},

    artistDetailsByName: {},

    artistDetailsLoadedAt: {},

    artistTrackDetails: {},

    // User-scoped by the session reset in setToken/clearSessionState. This is
    // intentionally in-memory: following and recommendations must not leak
    // across accounts or survive an expired session.
    artistDiscovery: {
      following: [],
      recommended: [],
      loadedAt: 0,
      loading: false,
      error: '',
    },

    recommendations: {
      tracks: [],
      discoveryTracks: [],
      discoveryLoadedAt: 0,
      albums: [],
      similarTracks: [],
      similarSeedTrack: null,
      similarLoading: false,
      similarError: '',
      albumsVersion: 0,
      loadedAt: 0,
      loading: false,
      tracksLoading: false,
      discoveryLoading: false,
      albumsLoading: false,
      tracksError: '',
      discoveryError: '',
      albumsError: '',
      error: '',
    },

    catalogVersion: 0,

    playlistsLoading: false,

    playlistsError: '',

    playlistDetails: {},

    favoritesLoading: false,

    favoritesError: '',

    pendingFavoriteTrackIds: new Set(),

    initialized: false,

    initializing: false,

    initializationError: '',

    setToken(token) {
      if (get().token !== token) {
        playlistsRequest = null;
        playlistsRequestToken = '';
        playlistDetailRequests.clear();
        artistListRequests.clear();
        artistDetailRequests.clear();
        artistTracksRequests.clear();
        artistDiscoveryRequest = null;
        artistDiscoveryToken = '';
        recommendationsRequest = null;
        recommendationsRequestToken = '';
        discoveryRequest = null;
        discoveryRequestToken = '';

        set({
          token,
          playlists: [],
          playlistsLoaded: false,
          playlistsLoading: false,
          playlistsError: '',
          playlistDetails: {},
          artistLists: {},
          artistListsLoadedAt: {},
          artists: [],
          artistsLoaded: false,
          artistsLoading: false,
          artistsRefreshing: false,
          artistsError: '',
          artistDetails: {},
          artistDetailsByName: {},
          artistDetailsLoadedAt: {},
          artistTrackDetails: {},
          artistDiscovery: { following: [], recommended: [], loadedAt: 0, loading: false, error: '' },
          recommendations: { tracks: [], discoveryTracks: [], discoveryLoadedAt: 0, albums: [], similarTracks: [], similarSeedTrack: null, similarLoading: false, similarError: '', albumsVersion: 0, loadedAt: 0, loading: false, tracksLoading: false, discoveryLoading: false, albumsLoading: false, tracksError: '', discoveryError: '', albumsError: '', error: '' },
          catalogVersion: 0,
        });
        return;
      }

      set({ token });
    },

    async refreshRecommendations() {
      const token = get().token;
      if (!token) return { tracks: [], discoveryTracks: [], albums: [], loadedAt: 0, loading: false, error: '' };
      if (recommendationsRequest && recommendationsRequestToken === token) return recommendationsRequest;

      set((state) => ({ recommendations: {
        ...state.recommendations,
        loading: true,
        tracksLoading: true,
        albumsLoading: true,
        tracksError: '',
        albumsError: '',
        error: '',
      } }));
      const tracksRequest = recommendationsApi.tracks(token, 12, 'personalized').then((data) => {
        if (get().token === token) set((state) => ({ recommendations: {
          ...state.recommendations,
          tracks: data?.recommendations || [],
          tracksLoading: false,
          tracksError: '',
          loadedAt: Date.now(),
        } }));
        return true;
      }).catch((error) => {
        if (get().token === token) set((state) => ({ recommendations: {
          ...state.recommendations,
          tracksLoading: false,
          tracksError: state.recommendations.tracks.length ? '' : (error?.message || 'Track recommendations are temporarily unavailable.'),
        } }));
        return false;
      });
      // Discovery is not visible initially; only refresh it here after the
      // listener has requested it at least once.
      const refreshDiscovery = get().recommendations.discoveryLoadedAt
        ? get().loadDiscoveryRecommendations({ force: true }).then(() => true).catch(() => false)
        : Promise.resolve(false);
      const albumsRequest = recommendationsApi.albums(token, 8).then((data) => {
        if (get().token === token) set((state) => ({ recommendations: {
          ...state.recommendations,
          albums: Array.isArray(data?.recommendations) ? data.recommendations : [],
          albumsVersion: RECOMMENDATION_ALBUM_VERSION,
          albumsLoading: false,
          albumsError: '',
          loadedAt: Date.now(),
        } }));
        return true;
      }).catch((error) => {
        if (get().token === token) set((state) => ({ recommendations: {
          ...state.recommendations,
          albumsLoading: false,
          albumsError: state.recommendations.albums.length ? '' : (error?.message || 'Album recommendations are temporarily unavailable.'),
        } }));
        return false;
      });
      const request = Promise.all([tracksRequest, refreshDiscovery, albumsRequest]).then(([tracksOk, discoveryOk, albumsOk]) => {
        const current = get().recommendations;
        const failed = !tracksOk && !discoveryOk && !albumsOk;
        const error = failed && !current.loadedAt
          ? current.tracksError || current.discoveryError || current.albumsError || 'Recommendations are temporarily unavailable.'
          : '';
        if (get().token === token) set((state) => ({ recommendations: { ...state.recommendations, loading: false, error } }));
        if (error) throw new Error(error);
        return get().recommendations;
      }).finally(() => {
        if (recommendationsRequest === request) { recommendationsRequest = null; recommendationsRequestToken = ''; }
      });
      recommendationsRequest = request;
      recommendationsRequestToken = token;
      return request;
    },

    async loadDiscoveryRecommendations({ force = false } = {}) {
      const token = get().token;
      if (!token) return [];
      const cached = get().recommendations;
      if (!force && cached.discoveryLoadedAt) return cached.discoveryTracks;
      if (discoveryRequest && discoveryRequestToken === token) return discoveryRequest;

      set((state) => ({ recommendations: {
        ...state.recommendations, discoveryLoading: true, discoveryError: '',
      } }));
      const request = recommendationsApi.tracks(token, 12, 'discovery')
        .then((data) => {
          const tracks = Array.isArray(data?.recommendations) ? data.recommendations : [];
          if (get().token === token) set((state) => ({ recommendations: {
            ...state.recommendations, discoveryTracks: tracks, discoveryLoadedAt: Date.now(),
            discoveryLoading: false, discoveryError: '',
          } }));
          return tracks;
        })
        .catch((error) => {
          if (get().token === token) set((state) => ({ recommendations: {
            ...state.recommendations, discoveryLoading: false,
            discoveryError: state.recommendations.discoveryTracks.length ? '' : (error?.message || 'Discovery recommendations are temporarily unavailable.'),
          } }));
          throw error;
        })
        .finally(() => {
          if (discoveryRequest === request) { discoveryRequest = null; discoveryRequestToken = ''; }
        });
      discoveryRequest = request;
      discoveryRequestToken = token;
      return request;
    },

    async loadSimilarTracks(seedTrack) {
      const token = get().token;
      const seedTrackId = seedTrack?.id ? String(seedTrack.id) : '';
      if (!token || !seedTrackId) {
        set((state) => ({
          recommendations: { ...state.recommendations, similarTracks: [], similarSeedTrack: null, similarLoading: false, similarError: '' },
        }));
        return [];
      }
      set((state) => ({
        recommendations: { ...state.recommendations, similarSeedTrack: seedTrack, similarLoading: true, similarError: '' },
      }));
      try {
        const data = await recommendationsApi.tracks(token, 12, 'personalized', seedTrackId);
        const similarTracks = Array.isArray(data?.recommendations) ? data.recommendations : [];
        if (get().token === token) {
          set((state) => ({
            recommendations: {
              ...state.recommendations,
              similarTracks,
              similarSeedTrack: seedTrack,
              similarLoading: false,
              similarError: '',
            },
          }));
        }
        return similarTracks;
      } catch (error) {
        if (get().token === token) {
          set((state) => ({
            recommendations: {
              ...state.recommendations,
              similarLoading: false,
              similarError: error?.message || 'Unable to load similar tracks.',
            },
          }));
        }
        return [];
      }
    },

    invalidateRecommendations() {
      set((state) => ({
        artistDiscovery: { ...state.artistDiscovery, loadedAt: 0 },
        recommendations: { ...state.recommendations, loadedAt: 0, discoveryLoadedAt: 0 },
      }));
    },

    async loadRecommendations({ force = false } = {}) {
      const cached = get().recommendations;
      if (!force && cached.loadedAt && cached.albumsVersion === RECOMMENDATION_ALBUM_VERSION) return cached;
      return get().refreshRecommendations();
    },

    async refreshArtistDiscovery() {
      const token = get().token;
      if (!token) return { following: [], recommended: [] };
      if (artistDiscoveryRequest && artistDiscoveryToken === token) return artistDiscoveryRequest;

      set((state) => ({ artistDiscovery: { ...state.artistDiscovery, loading: !state.artistDiscovery.loadedAt, error: '' } }));
      const request = Promise.all([
        publicArtistsApi.following(token),
        publicArtistsApi.recommendations(token, 12),
      ]).then(([followingData, recommendationData]) => {
        const following = unwrapArtists(followingData);
        const followedIds = new Set(following.map((artist) => artist?.id));
        const recommended = (Array.isArray(recommendationData?.recommendations) ? recommendationData.recommendations : [])
          .filter((artist) => artist?.id && !followedIds.has(artist.id));
        if (get().token === token) set({ artistDiscovery: { following, recommended, loadedAt: Date.now(), loading: false, error: '' } });
        return { following, recommended };
      }).catch((error) => {
        if (get().token === token) set((state) => ({ artistDiscovery: { ...state.artistDiscovery, loading: false, error: state.artistDiscovery.loadedAt ? '' : (error?.message || 'Unable to load artists.') } }));
        throw error;
      }).finally(() => {
        if (artistDiscoveryRequest === request) { artistDiscoveryRequest = null; artistDiscoveryToken = ''; }
      });
      artistDiscoveryRequest = request;
      artistDiscoveryToken = token;
      return request;
    },

    async loadArtistDiscovery({ force = false } = {}) {
      const cached = get().artistDiscovery;
      if (!force && cached.loadedAt) return cached;

      return get().refreshArtistDiscovery();
    },

    updateArtistDiscovery(artist, followed) {
      if (!artist?.id) return;
      set((state) => {
        const current = state.artistDiscovery;
        const following = followed
          ? [artist, ...current.following.filter((item) => item.id !== artist.id)]
          : current.following.filter((item) => item.id !== artist.id);
        return { artistDiscovery: {
          ...current,
          following,
          recommended: followed ? current.recommended.filter((item) => item.id !== artist.id) : current.recommended,
          loadedAt: current.loadedAt,
        }, recommendations: { ...state.recommendations, loadedAt: 0, discoveryLoadedAt: 0 } };
      });
    },

    invalidateCatalogData() {
      set((state) => ({
        catalogVersion: state.catalogVersion + 1,
        artistLists: {},
        artistListsLoadedAt: {},
        artists: [],
        artistsLoaded: false,
        artistDetails: {},
        artistDetailsByName: {},
        artistDetailsLoadedAt: {},
        artistTrackDetails: {},
        artistDiscovery: { ...state.artistDiscovery, loadedAt: 0 },
        recommendations: { ...state.recommendations, loadedAt: 0, discoveryLoadedAt: 0 },
      }));
    },

    /**
     * Load public artists. Cached data is returned immediately on repeat visits;
     * a background refresh is started without clearing the visible collection.
     * Search results are cached independently by normalized query.
     */
    async loadArtists({ search = '', force = false } = {}) {
      const token = get().token;
      if (!token) return [];

      const normalizedSearch = String(search || '').trim();
      const cacheKey = getArtistCacheKey(normalizedSearch);
      const cached = get().artistLists[cacheKey];

      if (!force && Array.isArray(cached)) {
        return cached;
      }

      const requestKey = `${token}:${cacheKey}`;
      if (artistListRequests.has(requestKey)) {
        return artistListRequests.get(requestKey);
      }

      set((state) => ({
        artistsLoading: !Array.isArray(state.artistLists[cacheKey]),
        artistsRefreshing: Array.isArray(state.artistLists[cacheKey]),
        artistsError: '',
      }));

      const requestPromise = (async () => {
        try {
          const response = await publicArtistsApi.list(token, normalizedSearch);
          const nextArtists = unwrapArtists(response);

          if (get().token === token) {
            set((state) => ({
              artistLists: {
                ...state.artistLists,
                [cacheKey]: nextArtists,
              },
              artistListsLoadedAt: { ...state.artistListsLoadedAt, [cacheKey]: Date.now() },
              ...(cacheKey === '' ? { artists: nextArtists, artistsLoaded: true } : {}),
              artistsLoading: false,
              artistsRefreshing: false,
              artistsError: '',
            }));
          }

          return nextArtists;
        } catch (error) {
          if (get().token === token) {
            const hasCached = Array.isArray(get().artistLists[cacheKey]);
            set({
              artistsLoading: false,
              artistsRefreshing: false,
              // Keep cached data; only expose the error for an empty cache.
              artistsError: hasCached
                ? ''
                : error?.message || 'Unable to load artists.',
            });
          }
          throw error;
        } finally {
          if (artistListRequests.get(requestKey) === requestPromise) {
            artistListRequests.delete(requestKey);
          }
        }
      })();

      artistListRequests.set(requestKey, requestPromise);
      return requestPromise;
    },

    /** Force a refresh while preserving the last successful artist list. */
    async refreshArtists({ search = '' } = {}) {
      const token = get().token;
      if (!token) return [];

      const normalizedSearch = String(search || '').trim();
      const cacheKey = getArtistCacheKey(normalizedSearch);
      const requestKey = `${token}:${cacheKey}`;
      if (artistListRequests.has(requestKey)) {
        return artistListRequests.get(requestKey);
      }

      const hasCached = Array.isArray(get().artistLists[cacheKey]);
      set({
        artistsLoading: !hasCached,
        artistsRefreshing: hasCached,
        artistsError: '',
      });

      const requestPromise = (async () => {
        try {
          const response = await publicArtistsApi.list(token, normalizedSearch);
          const nextArtists = unwrapArtists(response);
          if (get().token === token) {
            set((state) => ({
              artistLists: { ...state.artistLists, [cacheKey]: nextArtists },
              artistListsLoadedAt: { ...state.artistListsLoadedAt, [cacheKey]: Date.now() },
              ...(cacheKey === '' ? { artists: nextArtists, artistsLoaded: true } : {}),
              artistsLoading: false,
              artistsRefreshing: false,
              artistsError: '',
            }));
          }
          return nextArtists;
        } catch (error) {
          if (get().token === token) {
            set({
              artistsLoading: false,
              artistsRefreshing: false,
              artistsError: hasCached ? '' : (error?.message || 'Unable to load artists.'),
            });
          }
          throw error;
        } finally {
          if (artistListRequests.get(requestKey) === requestPromise) {
            artistListRequests.delete(requestKey);
          }
        }
      })();

      artistListRequests.set(requestKey, requestPromise);
      return requestPromise;
    },

    /** Get one public artist, with an in-memory detail cache. */
    async loadArtistDetails(artistId, { force = false } = {}) {
      const token = get().token;
      if (!token || !artistId) return null;
      const key = String(artistId);
      const cached = get().artistDetails[key];
      if (!force && cached) return cached;

      const requestKey = `${token}:${key}`;
      if (artistDetailRequests.has(requestKey)) {
        return artistDetailRequests.get(requestKey);
      }

      const requestPromise = (async () => {
        try {
          const response = await publicArtistsApi.get(token, key);
          const artist = response?.artist ?? response?.data?.artist ?? response?.data ?? response;
          if (get().token === token && artist) {
            set((state) => ({
              artistDetails: { ...state.artistDetails, [key]: artist },
              artistDetailsByName: {
                ...state.artistDetailsByName,
                [getArtistCacheKey(artist.normalizedName || artist.name)]: artist,
              },
              artistDetailsLoadedAt: { ...state.artistDetailsLoadedAt, [key]: Date.now() },
            }));
          }
          return artist || null;
        } finally {
          artistDetailRequests.delete(requestKey);
        }
      })();

      artistDetailRequests.set(requestKey, requestPromise);
      return requestPromise;
    },

    async loadArtistByName(name, { force = false } = {}) {
      const key = getArtistCacheKey(name);
      if (!key || !get().token) return null;
      const cached = get().artistDetailsByName[key];
      if (!force && cached) return cached;

      const existing = Object.values(get().artistLists)
        .flat()
        .concat(get().artistDiscovery.following, get().artistDiscovery.recommended)
        .find((artist) => getArtistCacheKey(artist?.normalizedName || artist?.name) === key);
      if (existing && !force) {
        set((state) => ({
          artistDetails: { ...state.artistDetails, [String(existing.id)]: existing },
          artistDetailsByName: { ...state.artistDetailsByName, [key]: existing },
          artistDetailsLoadedAt: { ...state.artistDetailsLoadedAt, [String(existing.id)]: Date.now() },
        }));
        return existing;
      }

      const artists = await get().loadArtists({ search: name, force });
      const artist = artists.find((item) => getArtistCacheKey(item?.normalizedName || item?.name) === key) || null;
      if (artist) {
        set((state) => ({
          artistDetails: { ...state.artistDetails, [String(artist.id)]: artist },
          artistDetailsByName: { ...state.artistDetailsByName, [key]: artist },
          artistDetailsLoadedAt: { ...state.artistDetailsLoadedAt, [String(artist.id)]: Date.now() },
        }));
      }
      return artist;
    },

    async loadArtistTracks(artistId, { cursor = '', force = false } = {}) {
      const token = get().token;
      const key = String(artistId || '');
      if (!token || !key) return { tracks: [], nextCursor: null, loadedAt: 0 };
      const cached = get().artistTrackDetails[key];
      if (!cursor && !force && cached?.loadedAt) return cached;

      const requestKey = `${token}:${key}:${cursor || 'first'}`;
      if (artistTracksRequests.has(requestKey)) return artistTracksRequests.get(requestKey);
      const request = publicArtistsApi.tracks(token, key, cursor)
        .then((data) => {
          const page = Array.isArray(data?.tracks) ? data.tracks : [];
          const previous = get().artistTrackDetails[key];
          const tracks = cursor
            ? [...(previous?.tracks || []), ...page.filter((track) => !(previous?.tracks || []).some((item) => item.id === track.id))]
            : page;
          const result = { tracks, nextCursor: data?.nextCursor || null, hasMore: Boolean(data?.hasMore), songCount: Number(data?.songCount) || tracks.length, albumCount: Number(data?.albumCount) || 0, loadedAt: Date.now(), loading: false, error: '' };
          if (get().token === token) set((state) => ({ artistTrackDetails: { ...state.artistTrackDetails, [key]: result } }));
          return result;
        })
        .catch((error) => {
          if (get().token === token && !cached?.loadedAt) {
            set((state) => ({
              artistTrackDetails: {
                ...state.artistTrackDetails,
                [key]: {
                  tracks: [], nextCursor: null, loadedAt: 0, loading: false,
                  error: error?.message || 'Unable to load artist songs.',
                },
              },
            }));
          }
          throw error;
        })
        .finally(() => artistTracksRequests.delete(requestKey));
      artistTracksRequests.set(requestKey, request);
      return request;
    },

    /** Update artist cache after a successful admin mutation. */
    invalidateArtists(artist) {
      set((state) => {
        const nextLists = { ...state.artistLists };
        const nextListTimes = { ...state.artistListsLoadedAt };
        // Do not leave search results stale after an artist mutation.
        Object.keys(nextLists).forEach((key) => { delete nextLists[key]; delete nextListTimes[key]; });
        const nextDetails = { ...state.artistDetails };
        if (artist?.id) nextDetails[String(artist.id)] = artist;
        return {
          artistLists: nextLists,
          artistListsLoadedAt: nextListTimes,
          artists: [],
          artistsLoaded: false,
          artistsError: '',
          artistDetails: nextDetails,
          artistDetailsByName: {},
          artistDetailsLoadedAt: {},
          artistTrackDetails: {},
          artistDiscovery: { ...state.artistDiscovery, loadedAt: 0 },
          recommendations: { ...state.recommendations, loadedAt: 0, discoveryLoadedAt: 0 },
          catalogVersion: state.catalogVersion + 1,
        };
      });
    },

    async loadPlaylists({ force = false } = {}) {
      const token = get().token;
      if (!token) return [];

      if (!force && get().playlistsLoaded) {
        return get().playlists;
      }

      if (
        playlistsRequest &&
        playlistsRequestToken === token
      ) {
        return playlistsRequest;
      }

      playlistsRequestToken = token;
      set({
        playlistsLoading: true,
        playlistsError: '',
      });

      const requestPromise = (async () => {
        try {
          const data = await playlistsApi.getAll(token);
          const nextPlaylists = unwrapPlaylists(data);

          if (get().token === token) {
            set({
              playlists: nextPlaylists,
              playlistsLoaded: true,
              playlistsLoading: false,
              playlistsError: '',
            });
          }

          return nextPlaylists;
        } catch (error) {
          if (get().token === token) {
            set({
              playlistsLoading: false,
              playlistsError:
                error?.message ||
                'Unable to load playlists.',
            });
          }
          throw error;
        } finally {
          if (playlistsRequest === requestPromise) {
            playlistsRequest = null;
            playlistsRequestToken = '';
          }
        }
      })();

      playlistsRequest = requestPromise;
      return requestPromise;
    },

    async loadPlaylistDetails(playlistId, { force = false } = {}) {
      const token = get().token;
      if (!token || !playlistId) return null;

      const key = String(playlistId);
      const cached = get().playlistDetails[key];
      if (!force && cached) return cached;

      const requestKey = `${token}:${key}`;
      if (playlistDetailRequests.has(requestKey)) {
        return playlistDetailRequests.get(requestKey);
      }

      const requestPromise = (async () => {
        try {
          const data = await playlistsApi.getById(
            playlistId,
            token,
          );
          const playlist = unwrapPlaylist(data);

          if (get().token === token && playlist) {
            set((state) => ({
              playlistDetails: {
                ...state.playlistDetails,
                [key]: playlist,
              },
              playlists: state.playlists.map((item) =>
                String(getPlaylistId(item)) === key
                  ? { ...item, ...playlist }
                  : item,
              ),
            }));
          }

          return playlist;
        } finally {
          playlistDetailRequests.delete(requestKey);
        }
      })();

      playlistDetailRequests.set(requestKey, requestPromise);
      return requestPromise;
    },

    upsertPlaylist(playlist, { detail = false } = {}) {
      const id = getPlaylistId(playlist);
      if (id == null) return;

      const key = String(id);
      set((state) => ({
        playlists: state.playlists.some(
          (item) => String(getPlaylistId(item)) === key,
        )
          ? state.playlists.map((item) =>
              String(getPlaylistId(item)) === key
                ? { ...item, ...playlist }
                : item,
            )
          : [playlist, ...state.playlists],
        playlistDetails: detail
          ? {
              ...state.playlistDetails,
              [key]: {
                ...state.playlistDetails[key],
                ...playlist,
              },
            }
          : state.playlistDetails,
        recommendations: { ...state.recommendations, loadedAt: 0 },
      }));
    },

    removePlaylist(playlistId) {
      const key = String(playlistId);
      set((state) => {
        const playlistDetails = { ...state.playlistDetails };
        delete playlistDetails[key];

        return {
          playlists: state.playlists.filter(
            (item) => String(getPlaylistId(item)) !== key,
          ),
          playlistDetails,
          recommendations: { ...state.recommendations, loadedAt: 0 },
        };
      });
    },

    setUser(user) {
      set({
        user,
      });
    },

    setSessionState(sessionState) {
      set({
        sessionState,
      });
    },

    setAuthLoading(authLoading) {
      set({
        authLoading,
      });
    },

    setAuthError(authError) {
      set({
        authError,
      });
    },

    setQuery(query) {
      set({
        query,
      });
    },

    setActiveIndex(activeIndex) {
      set({
        activeIndex,
      });
    },

    /*
     * Replace/update the global tracks collection.
     *
     * IMPORTANT:
     * This does NOT automatically modify libraryTracks.
     *
     * A global/discovery track is not automatically
     * considered saved to the user's library.
     */
    setTracks(nextTracks) {
      if (typeof nextTracks === 'function') {
        set((state) => ({
          tracks: nextTracks(state.tracks),
        }));

        return;
      }

      set({
        tracks: Array.isArray(nextTracks)
          ? nextTracks
          : [],
      });
    },

    /*
     * Existing generic collection updater.
     *
     * Kept for existing favorite/library workflows.
     */
    updateTrackCollections(updater) {
      if (typeof updater !== 'function') {
        return;
      }

      set((state) => {
        const nextLibraryTracks =
          updater(
            state.libraryTracks,
          );

        const nextTracks =
          updater(
            state.tracks,
          );

        const nextFavoriteTracks =
          updater(
            state.favoriteTracks,
          );

        const safeFavoriteTracks =
          Array.isArray(nextFavoriteTracks)
            ? nextFavoriteTracks
            : state.favoriteTracks;

        return {
          libraryTracks:
            Array.isArray(nextLibraryTracks)
              ? nextLibraryTracks
              : state.libraryTracks,

          tracks:
            Array.isArray(nextTracks)
              ? nextTracks
              : state.tracks,

          favoriteTracks:
            safeFavoriteTracks,

          favoriteIds:
            createFavoriteIds(
              safeFavoriteTracks,
            ),
        };
      });
    },

    /*
     * Replace favorites.
     */
    setFavoriteTracks(
      nextFavoriteTracks,
    ) {
      if (
        typeof nextFavoriteTracks ===
        'function'
      ) {
        set((state) => {
          const favoriteTracks =
            nextFavoriteTracks(
              state.favoriteTracks,
            );

          return {
            favoriteTracks,

            favoriteIds:
              createFavoriteIds(
                favoriteTracks,
              ),
          };
        });

        return;
      }

      const favoriteTracks =
        Array.isArray(
          nextFavoriteTracks,
        )
          ? nextFavoriteTracks
          : [];

      set({
        favoriteTracks,

        favoriteIds:
          createFavoriteIds(
            favoriteTracks,
          ),
      });
    },

    /*
     * Apply a complete personal library.
     *
     * This should be used with:
     * GET /api/tracks/library
     */
    applyLibraryTracks(
      nextTracks,
    ) {
      set((state) =>
        applyLibraryTracksState(
          state,
          nextTracks,
        ),
      );
    },

    /*
     * Add a track to the personal library
     * without refreshing the page.
     *
     * IMPORTANT:
     * This intentionally does NOT touch
     * favoriteTracks or favoriteIds.
     */
    addTrackToLibrary(track) {
      if (!track?.id) {
        return;
      }

      set((state) => {
        const nextLibraryTracks =
          addTrackToList(
            state.libraryTracks,
            track,
          );

        /*
         * Keep the global track collection in sync
         * when this exact track already exists there.
         *
         * If it doesn't exist, add it as well so
         * Player/search-related consumers can use
         * the returned saved track immediately.
         */
        const nextTracks =
          addTrackToList(
            state.tracks,
            track,
          );

        return {
          libraryTracks:
            nextLibraryTracks,

          tracks:
            nextTracks,

          apiState: {
            label: 'Library connected',
            detail: `${nextLibraryTracks.length} playable tracks loaded.`,
            tone: 'success',
          },
        };
      });
    },

    /*
     * Add a track to both global tracks and
     * personal library.
     *
     * Existing behavior kept for compatibility.
     */
    addTrack(track) {
      if (!track?.id) {
        return;
      }

      set((state) => {
        const nextLibraryTracks =
          addTrackToList(
            state.libraryTracks,
            track,
          );

        return {
          tracks:
            addTrackToList(
              state.tracks,
              track,
            ),

          libraryTracks:
            nextLibraryTracks,

          apiState: {
            label: 'Library connected',
            detail: `${nextLibraryTracks.length} playable tracks loaded.`,
            tone: 'success',
          },
        };
      });
    },

    /*
     * Update an existing track everywhere
     * where it already exists.
     */
    updateTrack(updatedTrack) {
      if (!updatedTrack?.id) {
        return;
      }

      set((state) => ({
        tracks:
          replaceTrack(
            state.tracks,
            updatedTrack,
          ),

        libraryTracks:
          replaceTrack(
            state.libraryTracks,
            updatedTrack,
          ),

        favoriteTracks:
          replaceTrack(
            state.favoriteTracks,
            updatedTrack,
          ),
      }));
    },

    /*
     * Remove a track from all local collections.
     */
    removeTrack(trackId) {
      set((state) => {
        const nextFavorites =
          state.favoriteTracks.filter(
            (track) =>
              track.id !== trackId,
          );

        return {
          tracks:
            state.tracks.filter(
              (track) =>
                track.id !== trackId,
            ),

          libraryTracks:
            state.libraryTracks.filter(
              (track) =>
                track.id !== trackId,
            ),

          favoriteTracks:
            nextFavorites,

          favoriteIds:
            createFavoriteIds(
              nextFavorites,
            ),

          activeIndex:
            Math.min(
              state.activeIndex,
              Math.max(
                state.tracks.length - 2,
                0,
              ),
            ),
        };
      });
    },

    /*
     * Clear authentication and all
     * user-specific application state.
     */
    clearSessionState() {
      clearStoredSession();

      initializationPromise = null;
      playlistsRequest = null;
      playlistsRequestToken = '';
      playlistDetailRequests.clear();
      artistListRequests.clear();
      artistDetailRequests.clear();
      artistTracksRequests.clear();
      artistDiscoveryRequest = null;
      artistDiscoveryToken = '';
      recommendationsRequest = null;
      recommendationsRequestToken = '';
      discoveryRequest = null;
      discoveryRequestToken = '';

      set({
        token: '',

        user: null,

        sessionState: 'anonymous',

        authLoading: false,

        authError: '',

        tracks: [],

        libraryTracks: [],

        activeIndex: 0,

        isLoadingLibrary: false,

        dataError: '',

        apiState:
          DEFAULT_API_STATE,

        favoriteTracks: [],

        favoriteIds: new Set(),

        playlists: [],

        playlistsLoaded: false,

        playlistsLoading: false,

        playlistsError: '',

        playlistDetails: {},

        artistLists: {},
        artistListsLoadedAt: {},

        artists: [],

        artistsLoaded: false,

        artistsLoading: false,

        artistsRefreshing: false,

        artistsError: '',

        artistDetails: {},

        artistDetailsByName: {},

        artistDetailsLoadedAt: {},

        artistTrackDetails: {},

        artistDiscovery: { following: [], recommended: [], loadedAt: 0, loading: false, error: '' },
        recommendations: { tracks: [], discoveryTracks: [], discoveryLoadedAt: 0, albums: [], similarTracks: [], similarSeedTrack: null, similarLoading: false, similarError: '', albumsVersion: 0, loadedAt: 0, loading: false, tracksLoading: false, discoveryLoading: false, albumsLoading: false, tracksError: '', discoveryError: '', albumsError: '', error: '' },
        catalogVersion: 0,

        favoritesLoading: false,

        favoritesError: '',

        pendingFavoriteTrackIds:
          new Set(),

        initialized: true,

        initializing: false,

        initializationError: '',
      });
    },

    /*
     * Load protected application data.
     *
     * IMPORTANT:
     *
     * tracksApi.getLibrary(token)
     * returns ONLY the authenticated user's
     * saved library.
     *
     * It must NOT be replaced with
     * tracksApi.getAll(token).
     */
    async loadProtectedData(
      token = get().token,
      {
        clearOnUnauthorized = true,
      } = {},
    ) {
      if (!token) {
        return {
          tracks: [],
          favorites: [],
        };
      }

      set({
        isLoadingLibrary: true,

        favoritesLoading: true,

        dataError: '',

        favoritesError: '',

        apiState: {
          label: 'Connecting',

          detail:
            'Loading tracks from the backend.',

          tone: 'neutral',
        },
      });

      try {
        /*
         * Load the PERSONAL library and
         * favorites independently.
         *
         * Do not use getAll() here.
         */
        const libraryRequest = tracksApi.getLibrary(token).then((tracks) => {
          if (get().token === token) set((state) => ({
            ...applyLibraryTracksState(state, tracks),
            isLoadingLibrary: false,
            dataError: '',
          }));
          return tracks;
        }).catch((error) => {
          if (get().token === token) set({
            isLoadingLibrary: false,
            dataError: error?.message || 'Unable to load library.',
            apiState: { label: 'Library unavailable', detail: error?.message || 'Unable to load library.', tone: 'warning' },
          });
          throw error;
        });
        const favoritesRequest = favoritesApi.getAll(token).then((favoriteTracks) => {
          if (get().token === token) set({
            favoriteTracks: Array.isArray(favoriteTracks) ? favoriteTracks : [],
            favoriteIds: createFavoriteIds(favoriteTracks),
            favoritesLoading: false,
            favoritesError: '',
          });
          return favoriteTracks;
        }).catch((error) => {
          if (get().token === token) set({
            favoritesLoading: false,
            favoritesError: error?.message || 'Unable to load favorites.',
          });
          throw error;
        });
        const [tracks, favoriteTracks] = await Promise.all([libraryRequest, favoritesRequest]);

        return {
          tracks,

          favorites:
            favoriteTracks,
        };
      } catch (error) {
        if (
          error?.status === 401 &&
          clearOnUnauthorized &&
          get().token === token
        ) {
          get().clearSessionState();

          return {
            tracks: [],
            favorites: [],
          };
        }

        throw error;
      }
    },

    /*
     * Refresh ONLY the authenticated user's
     * personal library.
     *
     * IMPORTANT:
     * Do not use tracksApi.getAll() here.
     */
    async refreshLibrary(signal) {
      const { token } = get();

      if (!token) {
        return [];
      }

      set({
        isLoadingLibrary: true,

        dataError: '',
      });

      try {
        const nextTracks =
          await tracksApi.getLibrary(
            token,
            signal,
          );

        set((state) => ({
          ...applyLibraryTracksState(
            state,
            nextTracks,
          ),

          /*
           * Explicitly keep this collection
           * user-specific.
           */
          libraryTracks:
            Array.isArray(
              nextTracks,
            )
              ? nextTracks
              : [],

          isLoadingLibrary: false,

          dataError: '',
        }));

        return nextTracks;
      } catch (error) {
        set({
          isLoadingLibrary: false,

          dataError:
            error?.message ||
            'Unable to load library.',

          apiState: {
            label:
              'Library unavailable',

            detail:
              error?.message ||
              'Unable to load library.',

            tone: 'warning',
          },
        });

        throw error;
      }
    },

    /*
     * Initialize application state.
     */
    async initializeApp() {
      if (get().initialized) {
        return get();
      }

      if (initializationPromise) {
        return initializationPromise;
      }

      initializationPromise =
        (async () => {
          const token =
            get().token ||
            readStoredToken();

          set({
            initialized: false,

            initializing: true,

            initializationError: '',

            sessionState: token
              ? 'checking'
              : 'anonymous',
          });

          if (!token) {
            set({
              token: '',

              user: null,

              sessionState:
                'anonymous',

              initialized: true,

              initializing: false,
            });

            return get();
          }

          try {
            const authData = await authApi.me(token);
            const currentUser = authData?.user;

            if (!currentUser) {
              get().clearSessionState();

              return get();
            }

            writeStoredSession(
              token,
              currentUser,
            );

            set({
              token,

              user: currentUser,

              sessionState:
                'authenticated',

              initialized: true,

              initializing: false,
            });

            // Let the authenticated shell render while the library and
            // favorites load. Home can start its recommendation requests at
            // the same time instead of waiting for both payloads first.
            void get().loadProtectedData(token, {
              clearOnUnauthorized: false,
            }).catch((error) => {
              if (error?.status === 401 && get().token === token) {
                get().clearSessionState();
              }
            });

            return get();
          } catch (error) {
            if (error?.status === 401) {
              get().clearSessionState();
              return get();
            }

            set({
              user: null,

              sessionState:
                'anonymous',

              initialized: true,

              initializing: false,

              initializationError:
                error?.message ||
                'Unable to initialize app.',
            });

            return get();
          } finally {
            initializationPromise =
              null;
          }
        })();

      return initializationPromise;
    },

    /*
     * Login / registration.
     */
    async authenticate({
      authMode,
      authForm,
    }) {
      set({
        authLoading: true,

        authError: '',
      });

      try {
        const data =
          await (
            authMode === 'login'
              ? authApi.login(
                  authForm,
                )
              : authApi.register(
                  authForm,
                )
          );

        writeStoredSession(
          data.token,
          data.user,
        );

        set({
          token: data.token,

          user: data.user,

          sessionState:
            'authenticated',

          initialized: true,

          initializing: false,
        });

        // Navigation and the Home recommendations no longer wait for the
        // library and favorites requests to finish.
        void get().loadProtectedData(data.token).catch(() => {});

        return data;
      } catch (error) {
        set({
          authError:
            error?.message ||
            'Authentication failed.',
        });

        throw error;
      } finally {
        set({
          authLoading: false,
        });
      }
    },
  }),
);
