import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';

import './index.css';

import Sidebar from './components/Sidebar';
import Player from './components/Player';

import Home from './pages/Home';
import LoginPage from './pages/Auth/LoginPage';
import SignupPage from './pages/Auth/SignupPage';
import Loading from './components/Loading/Loading';

import {
  toggleFavorite as toggleFavoriteHandler,
} from './handlers/favoriteHandlers';

import { saveTrackToLibrary } from './handlers/libraryHandlers';
import { tracksApi } from './api';

import { useAdmin } from './hooks/useAdmin';
import { useAuth } from './hooks/useAuth';
import { useDiscover } from './hooks/useDiscover';
import { useFavorites } from './hooks/useFavorites';
import { useLibrary } from './hooks/useLibrary';
import { useSettings } from './hooks/useSettings';
import { useAppStore } from './store/appStore';

import { PlayerProvider } from './context/PlayerContext';
import { usePlayer } from './context/usePlayer';

import AdminRoute from './routes/AdminRoute';
import PrivateRoute from './routes/PrivateRoute';
import PublicRoute from './routes/PublicRoute';

import { routeToView } from './utils/route';
const AdminPage = lazy(() => import('./pages/Admin/AdminPage'));
const Discover = lazy(() => import('./pages/Discover'));
const Favorites = lazy(() => import('./pages/Favorites'));
const Library = lazy(() => import('./pages/Library'));
const Albums = lazy(() => import('./pages/Albums/Albums'));
const SettingsPage = lazy(() => import('./pages/Settings/SettingsPage'));
const ManageSongs = lazy(() => import('./pages/Admin/ManageSongs'));
const AlbumDetail = lazy(() => import('./pages/Albums/AlbumDetail'));
const Artists = lazy(() => import('./pages/Artists/Artists'));
const ArtistDetail = lazy(() => import('./pages/Artists/ArtistDetail'));
const ManageArtists = lazy(() => import('./pages/Admin/ManageArtists'));
const Playlists = lazy(() => import('./pages/Playlist/Playlists'));
const PlaylistDetails = lazy(() => import('./pages/Playlist/PlaylistDetails'));


function AppRoutes() {
  const routerNavigate = useNavigate();
  const location = useLocation();
  const view = routeToView(location.pathname);

  const initializeApp = useAppStore(
    (state) => state.initializeApp,
  );

  const updateTrackCollections = useAppStore(
    (state) => state.updateTrackCollections,
  );
  const addTrackToLibrary = useAppStore(
    (state) => state.addTrackToLibrary,
  );

  useEffect(() => {
    initializeApp();
  }, [initializeApp]);

  useEffect(() => {
    const content = document.querySelector('.content');

    if (!content) {
      return;
    }

    content.scrollTo({
      top: 0,
      left: 0,
      behavior: 'instant',
    });
  }, [location.pathname]);

  /*
   * Settings owns volume persistence and theme.
   */
  const {
    volume,
    setVolume,
    theme,
    setTheme,
    reduceMotion,
    setReduceMotion,
    compactDensity,
    setCompactDensity,
  } = useSettings();

  const navigate = useCallback(
    (nextRoute, options = {}) => {
      routerNavigate(nextRoute, {
        replace: options.replace,
      });
    },
    [routerNavigate],
  );

  /*
   * Authentication
   */
  const {
    token,
    user,
    loading,
    authForm,
    authError,
    authLoading,
    setAuthForm,
    clearSession,
    logout,
    submitLogin,
    submitSignup,
  } = useAuth({ navigate });

  const authReady = !loading && Boolean(token && user);

  /*
   * Library
   *
   * tracks + activeIndex remain owned by useLibrary.
   * PlayerProvider uses them as the current playback queue.
   */
  const {
    tracks,
    setTracks,
    libraryTracks,
    activeIndex,
    setActiveIndex,
    isLoadingLibrary,
    query,
    setQuery,
    apiState,
    dataError,
    featuredTracks,
    recentlyAddedTracks,
    filteredLibraryTracks,
    refreshLibrary,
  } = useLibrary({
    token,
    authReady,
    clearSession,
  });

  /*
   * Favorites
   */
  const {
    favoriteTracks,
    setFavoriteTracks,
    favoriteIds,
    normalizedFavoriteTracks,
  } = useFavorites({
    token,
    authReady,
    clearSession,
  });

  /*
   * Discover
   */
  const {
    discoverQuery,
    discoverSource,
    discoverResults,
    discoverAlbums,
    discoverArtists,
    discoverLoading,
    discoverLoadingMore,
    discoverHasMore,
    discoverError,
    discoverLoadMoreError,
    setDiscoverQuery,
    setDiscoverSource,
    loadMoreDiscoverResults,
    clearDiscoverError,
  } = useDiscover({
    token,
    authReady,
    view,
    clearSession,
  });

  /*
   * Player
   *
   * PlayerProvider is mounted below and owns the single
   * persistent audio element.
   */
  return (
    <PlayerProvider
      tracks={tracks}
      setTracks={setTracks}
      activeIndex={activeIndex}
      setActiveIndex={setActiveIndex}
      token={token}
      volume={volume}
      setVolume={setVolume}
    >
      <AuthenticatedApp
        location={location}
        view={view}
        navigate={navigate}
        token={token}
        user={user}
        loading={loading}
        authReady={authReady}
        authForm={authForm}
        authError={authError}
        authLoading={authLoading}
        setAuthForm={setAuthForm}
        submitLogin={submitLogin}
        submitSignup={submitSignup}
        clearSession={clearSession}
        logout={logout}
        isLoadingLibrary={isLoadingLibrary}
        query={query}
        setQuery={setQuery}
        apiState={apiState}
        dataError={dataError}
        featuredTracks={featuredTracks}
        recentlyAddedTracks={recentlyAddedTracks}
        filteredLibraryTracks={filteredLibraryTracks}
        favoriteTracks={favoriteTracks}
        favoriteIds={favoriteIds}
        normalizedFavoriteTracks={normalizedFavoriteTracks}
        setFavoriteTracks={setFavoriteTracks}
        discoverQuery={discoverQuery}
        discoverSource={discoverSource}
        discoverResults={discoverResults}
        discoverAlbums={discoverAlbums}
        discoverArtists={discoverArtists}
        discoverLoading={discoverLoading}
        discoverLoadingMore={discoverLoadingMore}
        discoverHasMore={discoverHasMore}
        discoverError={discoverError}
        discoverLoadMoreError={discoverLoadMoreError}
        setDiscoverQuery={setDiscoverQuery}
        setDiscoverSource={setDiscoverSource}
        loadMoreDiscoverResults={loadMoreDiscoverResults}
        clearDiscoverError={clearDiscoverError}
        tracks={tracks}
        setTracks={setTracks}
        libraryTracks={libraryTracks}
        addTrackToLibrary={addTrackToLibrary}
        updateTrackCollections={updateTrackCollections}
        refreshLibrary={refreshLibrary}
        theme={theme}
        setTheme={setTheme}
        reduceMotion={reduceMotion}
        setReduceMotion={setReduceMotion}
        compactDensity={compactDensity}
        setCompactDensity={setCompactDensity}
        volume={volume}
        setVolume={setVolume}
      />
    </PlayerProvider>
  );
}


/*
 * This component is inside PlayerProvider,
 * so it can safely use usePlayer().
 */
function AuthenticatedApp({
  location,
  view,
  navigate,
  token,
  user,
  loading,
  authReady,
  authForm,
  authError,
  authLoading,
  setAuthForm,
  submitLogin,
  submitSignup,
  logout,
  isLoadingLibrary,
  query,
  setQuery,
  apiState,
  dataError,
  featuredTracks,
  recentlyAddedTracks,
  filteredLibraryTracks,
  favoriteTracks,
  favoriteIds,
  normalizedFavoriteTracks,
  setFavoriteTracks,
  discoverQuery,
  discoverSource,
  discoverResults,
  discoverAlbums,
  discoverArtists,
  discoverLoading,
  discoverLoadingMore,
  discoverHasMore,
  discoverError,
  discoverLoadMoreError,
  setDiscoverQuery,
  setDiscoverSource,
  loadMoreDiscoverResults,
  clearDiscoverError,
  libraryTracks,
  addTrackToLibrary,
  updateTrackCollections,
  refreshLibrary,
  theme,
  setTheme,
  reduceMotion,
  setReduceMotion,
  compactDensity,
  setCompactDensity,
  volume,
  setVolume,
}) {
  const {
    activeTrack,
    activeIndex,
    queue,
    isPlaying,
    isLoadingAudio,
    playbackError,
    progressMax,
    progressValue,
    playbackQuality,
    setPlaybackQuality,
    availableAudioQualities,
    isHlsAvailable,
    isLiveStream,
    isUsingActiveYoutubeFallback,
    youtubeEmbedExpanded,
    setYoutubeEmbedExpanded,
    qualityFallbackMessage,
    setPlaybackError,
    stopPlayback,
    selectTrack,
    playTrackAt,
    togglePlayback,
    seekTo,
    addToQueue,
    removeFromQueue,
    clearQueue,
    nextTrack,
    previousTrack,
    shuffle,
    toggleShuffle,
    repeat,
    cycleRepeat,
  } = usePlayer();
  const albumSyncRef = useRef(new Set());

  useEffect(() => {
    if (!token || !activeTrack?.id) return undefined;

    const onKeyDown = (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'BUTTON' ||
          target.tagName === 'A' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.code === 'Space') {
        event.preventDefault();
        togglePlayback();
      } else if (!isLiveStream && event.key === 'ArrowRight') {
        event.preventDefault();
        seekTo(Math.min(progressMax || Infinity, (progressValue || 0) + 5));
      } else if (!isLiveStream && event.key === 'ArrowLeft') {
        event.preventDefault();
        seekTo(Math.max(0, (progressValue || 0) - 5));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [token, activeTrack?.id, isLiveStream, progressMax, progressValue, togglePlayback, seekTo]);

  const syncAlbumToLibrary = useCallback((albumTracks) => {
    const first = Array.isArray(albumTracks) ? albumTracks[0] : null;
    const albumName = String(first?.albumRecord?.name || first?.album || '').trim();
    const albumId = first?.albumId || first?.albumRecord?.id || '';
    const artistId = first?.artists?.[0]?.artistId || '';
    const syncKey = albumId || `${artistId}:${albumName}`;
    if (!token || !albumName || albumSyncRef.current.has(syncKey)) return;
    albumSyncRef.current.add(syncKey);
    tracksApi.saveAlbumToLibrary(albumName, token, artistId, undefined, albumId)
      .then((data) => {
        (Array.isArray(data?.tracks) ? data.tracks : []).forEach(addTrackToLibrary);
      })
      .catch((error) => {
        console.error('Album library synchronization failed:', error);
      })
      .finally(() => albumSyncRef.current.delete(syncKey));
  }, [token, addTrackToLibrary]);

  const recentlyPlayedStorageKey = user?.id
    ? `recentlyPlayedTracks:${user.id}`
    : '';

  /* =====================================================
   * RECENTLY PLAYED
   * ===================================================== */

  const [recentlyPlayedTracks, setRecentlyPlayedTracks] =
    useState(() => {
      try {
        const saved = recentlyPlayedStorageKey
          ? localStorage.getItem(recentlyPlayedStorageKey)
          : null;

        if (!saved) {
          return [];
        }

        const parsed = JSON.parse(saved);

        return Array.isArray(parsed)
          ? parsed
          : [];
      } catch {
        return [];
      }
    });

  useEffect(() => {
    if (!recentlyPlayedStorageKey) {
      setRecentlyPlayedTracks([]);
      return;
    }

    try {
      const saved = localStorage.getItem(recentlyPlayedStorageKey);
      const parsed = saved ? JSON.parse(saved) : [];
      setRecentlyPlayedTracks(Array.isArray(parsed) ? parsed : []);
    } catch {
      setRecentlyPlayedTracks([]);
    }
  }, [recentlyPlayedStorageKey]);

  useEffect(() => {
    if (!authReady || !token || !recentlyPlayedStorageKey) {
      return;
    }

    const controller = new AbortController();
    tracksApi.getHistory(token, controller.signal)
      .then((serverHistory) => {
        if (!Array.isArray(serverHistory) || serverHistory.length === 0) return;
        setRecentlyPlayedTracks((current) => {
          const merged = [];
          const seen = new Set();
          for (const track of [...current, ...serverHistory]) {
            const id = String(track?.id || '').trim();
            if (!id || seen.has(id)) continue;
            seen.add(id);
            merged.push(track);
            if (merged.length >= 10) break;
          }
          try {
            localStorage.setItem(recentlyPlayedStorageKey, JSON.stringify(merged));
          } catch {
            // Ignore localStorage errors.
          }
          return merged;
        });
      })
      .catch(() => {
        // Keep localStorage history when offline or unavailable.
      });

    return () => controller.abort();
  }, [authReady, token, recentlyPlayedStorageKey]);

  useEffect(() => {
    if (!activeTrack?.id) {
      return;
    }

    setRecentlyPlayedTracks((current) => {
      const withoutCurrent = current.filter(
        (track) =>
          String(track?.id) !==
          String(activeTrack.id),
      );

      const updated = [
        activeTrack,
        ...withoutCurrent,
      ].slice(0, 10);

      try {
        if (recentlyPlayedStorageKey) {
          localStorage.setItem(
            recentlyPlayedStorageKey,
            JSON.stringify(updated),
          );
        }
      } catch {
        // Ignore localStorage errors.
      }

      return updated;
    });
  }, [activeTrack, recentlyPlayedStorageKey]);

  const handleLogout = useCallback(() => {
    /*
     * Stop the actual HTMLAudioElement before logging out.
     * setIsPlaying(false) only changes React state and does not
     * stop the persistent audio element by itself.
     */
    stopPlayback();
    logout();
  }, [stopPlayback, logout]);

  const admin = useAdmin({
    token,
    refreshLibrary,
    logout: handleLogout,
  });

  const filteredFavoriteTracks = useMemo(
    () =>
      normalizedFavoriteTracks.filter((track) => {
        const cleanQuery = query.trim().toLowerCase();

        if (!cleanQuery) {
          return true;
        }

        return `${track.title} ${track.artist} ${track.album}`
          .toLowerCase()
          .includes(cleanQuery);
      }),
    [normalizedFavoriteTracks, query],
  );

  function changeView(nextView) {
    setQuery('');

    if (nextView !== 'discover') {
      clearDiscoverError();
    }

    let targetRoute;

    switch (nextView) {
      case 'home':
        targetRoute = '/dashboard';
        break;

      case 'manage-artists':
        targetRoute = '/admin/manage-artists';
        break;

      case 'manage-songs':
        targetRoute = '/manage-songs';
        break;

      case 'admin':
        targetRoute = '/admin';
        break;

      default:
        targetRoute = `/${nextView}`;
    }

    navigate(targetRoute);
  }

  function switchToSignup() {
    navigate('/register');
  }

  function switchToLogin() {
    navigate('/login');
  }

  function toggleFavorite(trackId, trackHint = null) {
    return toggleFavoriteHandler({
      trackId,
      trackHint,
      token,
      favoriteIds,
      setFavoriteTracks,
      setPlaybackError,
      logout: handleLogout,
    });
  }

  async function saveToLibrary(trackId) {
    return saveTrackToLibrary({
      trackId,
      token,
      libraryTracks,
      addTrackToLibrary,
      setPlaybackError,
      logout: handleLogout,
    });
  }

  async function saveYouTubeToMega(youtubeId, metadata) {
    if (!token || !youtubeId) {
      throw new Error('You must be logged in to save a YouTube track.');
    }

    try {
      const result = await tracksApi.saveYouTube(youtubeId, token, undefined, metadata);
      if (result?.track?.id) {
        addTrackToLibrary(result.track);
      }
      // The saved MEGA track is now eligible for the existing playlist picker.
      await refreshLibrary();
      return result;
    } catch (error) {
      setPlaybackError(error?.message || 'Unable to save this YouTube track to MEGA.');
      throw error;
    }
  }

  function renderShell(content) {
    return (
      <div className="app-shell">
        {/*
         * IMPORTANT:
         * Never mount <audio> inside this route shell.
         * PlayerProvider owns the single persistent audio
         * element so route changes do not recreate playback.
         */}

        <Sidebar
          view={
            location.pathname === '/admin'
              ? 'admin'
              : view
          }
          user={user}
          onNavigate={changeView}
          onLogout={handleLogout}
        />

        <main className="content">
          {admin.uploadBanner ? (
            <div
              className={`bg-upload-banner is-${admin.uploadBanner.type}`}
              role={admin.uploadBanner.type === 'error' ? 'alert' : 'status'}
              aria-live="polite"
            >
              <div className="bg-upload-banner-main">
                {admin.uploadBanner.type === 'loading' ? (
                  <span className="bg-upload-spinner" aria-hidden="true" />
                ) : (
                  <span className="bg-upload-dot" aria-hidden="true" />
                )}
                <div className="bg-upload-copy">
                  <strong>{admin.uploadBanner.title}</strong>
                  <span>{admin.uploadBanner.detail}</span>
                </div>
              </div>
              <div className="bg-upload-actions">
                {location.pathname !== '/admin' ? (
                  <button
                    type="button"
                    className="bg-upload-link"
                    onClick={() => navigate('/admin')}
                  >
                    View queue
                  </button>
                ) : null}
                <button
                  type="button"
                  className="bg-upload-dismiss"
                  aria-label="Dismiss upload status"
                  onClick={admin.dismissUploadBanner}
                >
                  ×
                </button>
              </div>
            </div>
          ) : null}
          <Suspense fallback={<Loading text="Loading page..." />}>
            {content}
          </Suspense>
        </main>

        <Player
          activeTrack={activeTrack}
          activeIndex={activeIndex}
          queue={queue}
          isPlaying={isPlaying}
          isLoading={isLoadingAudio}
          playbackError={playbackError}
          onDismissError={() => setPlaybackError('')}
          progressMax={progressMax}
          progressValue={progressValue}
          volume={volume}
          onPlayTrackAt={playTrackAt}
          onRemoveFromQueue={removeFromQueue}
          onClearQueue={clearQueue}
          favoriteIds={favoriteIds}
          onToggleFavorite={toggleFavorite}
          onSaveYouTube={saveYouTubeToMega}
          onTogglePlayback={togglePlayback}
          onSeek={seekTo}
          onVolumeChange={setVolume}
          onNextTrack={nextTrack}
          onPreviousTrack={previousTrack}
          onToggleShuffle={toggleShuffle}
          onCycleRepeat={cycleRepeat}
          shuffle={shuffle}
          repeat={repeat}
          playbackQuality={playbackQuality}
          onPlaybackQualityChange={setPlaybackQuality}
          availableAudioQualities={availableAudioQualities}
          isHlsAvailable={isHlsAvailable}
          isLiveStream={isLiveStream}
          isYoutubeEmbedActive={isUsingActiveYoutubeFallback}
          isYoutubeEmbedExpanded={youtubeEmbedExpanded}
          onToggleYoutubeEmbed={() => setYoutubeEmbedExpanded((current) => !current)}
          onCloseYoutubeEmbed={() => setYoutubeEmbedExpanded(false)}
          qualityFallbackMessage={qualityFallbackMessage}
          token={token}
        />
      </div>
    );
  }

  return (
    <Routes>
      {/* =========================
          PUBLIC ROUTES
      ========================== */}

      <Route
        element={
          <PublicRoute
            user={user}
            loading={loading}
          />
        }
      >
        <Route
          path="/login"
          element={
            <LoginPage
              form={authForm}
              loading={authLoading}
              error={authError}
              onChange={setAuthForm}
              onSubmit={submitLogin}
              onSwitch={switchToSignup}
            />
          }
        />

        <Route
          path="/register"
          element={
            <SignupPage
              form={authForm}
              loading={authLoading}
              error={authError}
              onChange={setAuthForm}
              onSubmit={submitSignup}
              onSwitch={switchToLogin}
            />
          }
        />
      </Route>

      {/* =========================
          PRIVATE ROUTES
      ========================== */}

      <Route
        element={
          <PrivateRoute
            user={user}
            loading={loading}
          />
        }
      >
        {/* DASHBOARD */}

        <Route
          path="/dashboard"
          element={renderShell(
            <Home
              apiState={apiState}
              dataError={dataError}
              onRetry={() => window.location.reload()}
              activeTrack={activeTrack}
              isPlaying={isPlaying}
              isLoading={
                isLoadingLibrary || isLoadingAudio
              }
              onTogglePlayback={togglePlayback}
              featuredTracks={featuredTracks}
              recentlyAddedTracks={recentlyAddedTracks}
              recentlyPlayedTracks={recentlyPlayedTracks}
              favoriteCount={favoriteTracks.length}
              favoriteIds={favoriteIds}
              onSelectTrack={selectTrack}
              onToggleFavorite={toggleFavorite}
              token={token}
            />,
          )}
        />

        {/* DISCOVER */}

        <Route
          path="/discover"
          element={renderShell(
            <Discover
              query={discoverQuery}
              source={discoverSource}
              results={discoverResults}
              albums={discoverAlbums}
              artists={discoverArtists}
              isSearching={discoverLoading}
              isLoadingMore={discoverLoadingMore}
              hasMore={discoverHasMore}
              error={discoverError}
              loadMoreError={discoverLoadMoreError}
              onQueryChange={setDiscoverQuery}
              onSourceChange={setDiscoverSource}
              onLoadMore={loadMoreDiscoverResults}
              onAddToQueue={addToQueue}
              libraryTracks={libraryTracks}
              activeTrack={activeTrack}
              isPlaying={isPlaying}
              favoriteIds={favoriteIds}
              onSelectTrack={selectTrack}
              onToggleFavorite={toggleFavorite}
              onSaveToLibrary={saveToLibrary}
              onSaveYouTube={saveYouTubeToMega}
              token={token}
            />,
          )}
        />

        {/* LIBRARY */}

        <Route
          path="/library"
          element={renderShell(
            <Library
              tracks={filteredLibraryTracks}
              query={query}
              onQueryChange={setQuery}
              activeTrack={activeTrack}
              isPlaying={isPlaying}
              favoriteIds={favoriteIds}
              onSelectTrack={selectTrack}
              onToggleFavorite={toggleFavorite}
              token={token}
            />,
          )}
        />

        <Route
          path="/albums"
          element={renderShell(
            <Albums
              tracks={libraryTracks}
              token={token}
              activeTrack={activeTrack}
              isPlaying={isPlaying}
            />,
          )}
        />

        <Route
          path="/albums/:albumKey"
          element={renderShell(
            <AlbumDetail
              tracks={libraryTracks}
              token={token}
              activeTrack={activeTrack}
              isPlaying={isPlaying}
              onPlay={(track, albumTracks) => {
                syncAlbumToLibrary(albumTracks);
                selectTrack(
                  track.id,
                  albumTracks,
                  true,
                );
              }}
              onTogglePlayback={togglePlayback}
              favoriteIds={favoriteIds}
              onToggleFavorite={toggleFavorite}
            />,
          )}
        />

        <Route
          path="/artists"
          element={renderShell(
            <Artists
              tracks={libraryTracks}
              token={token}
            />,
          )}
        />

        <Route
          path="/artists/:artistKey"
          element={renderShell(
            <ArtistDetail
              tracks={libraryTracks}
              token={token}
              activeTrack={activeTrack}
              isPlaying={isPlaying}
              favoriteIds={favoriteIds}
              onToggleFavorite={toggleFavorite}
              onSelectTrack={(trackId, queueTracks, shouldPlay) => {
                if (Array.isArray(queueTracks) && queueTracks[0]?.album) {
                  syncAlbumToLibrary(queueTracks);
                }
                selectTrack(trackId, queueTracks, shouldPlay);
              }}
              onTogglePlayback={togglePlayback}
            />,
          )}
        />

        {/* SETTINGS */}

        <Route
          path="/settings"
          element={renderShell(
            <SettingsPage
              user={user}
              volume={volume}
              onVolumeChange={setVolume}
              theme={theme}
              onThemeChange={setTheme}
              reduceMotion={reduceMotion}
              onReduceMotionChange={setReduceMotion}
              compactDensity={compactDensity}
              onCompactDensityChange={setCompactDensity}
              onLogout={handleLogout}
            />,
          )}
        />

        {/* FAVORITES */}

        <Route
          path="/favorites"
          element={renderShell(
            <Favorites
              tracks={filteredFavoriteTracks}
              query={query}
              onQueryChange={setQuery}
              activeTrack={activeTrack}
              isPlaying={isPlaying}
              favoriteIds={favoriteIds}
              onSelectTrack={selectTrack}
              onToggleFavorite={toggleFavorite}
              token={token}
            />,
          )}
        />
        {/* ALL PLAYLISTS */}
        <Route
          path="/playlists"
          element={renderShell(
            <Playlists token={token} />
          )}
        />

        {/* INDIVIDUAL PLAYLIST DETAILS */}
        <Route
          path="/playlists/:id"
          element={renderShell(
            <PlaylistDetails
              token={token}
              tracks={libraryTracks}
              onSelectTrack={selectTrack}
              onPlayPlaylist={(playlistTracks) => {
                if (playlistTracks.length > 0) {
                  selectTrack(
                    playlistTracks[0].id,
                    playlistTracks,
                    true
                  );
                }
              }}
            />
          )}
        />
      </Route>


      {/* =========================
          ADMIN ROUTE
      ========================== */}

      <Route
        element={
          <AdminRoute
            user={user}
            loading={loading}
          />
        }
      >
        <Route
          path="/admin"
          element={renderShell(
            <AdminPage
              admin={admin}
              tracks={libraryTracks}
            />,
          )}
        />

        <Route
          path="/manage-songs"
          element={renderShell(
            <ManageSongs
              tracks={libraryTracks}
              token={token}
              onTracksChange={updateTrackCollections}
              onRefresh={refreshLibrary}
            />,
          )}
        />

        <Route
          path="/admin/artists"
          element={renderShell(
            <ManageArtists
              token={token}
            />
          )}
        />
      </Route>

      {/* =========================
          FALLBACK ROUTES
      ========================== */}

      <Route
        path="/"
        element={
          <Navigate
            to="/dashboard"
            replace
          />
        }
      />

      <Route
        path="*"
        element={
          <Navigate
            to="/dashboard"
            replace
          />
        }
      />
    </Routes>
  );
}


function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}

export default App;
