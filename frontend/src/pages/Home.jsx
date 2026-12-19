import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import Icon from '../components/Icons';
import CoverImage from '../components/CoverImage';
import TrackList from '../components/TrackList';
import HeroSection from '../pages/hero';
import QuickAccessSection from '../components/QuickAccessSection';

import { buildAlbumRoute } from '../utils/album';
import { useAppStore } from '../store/appStore';
import recommendationsApi from '../api/recommendationsApi';

import './Hero.css';

const EMPTY_ITEMS = Object.freeze([]);

function deduplicateTracks(tracks) {
  const seen = new Set();
  return (Array.isArray(tracks) ? tracks : []).filter((track) => {
    const key = String(track?.id || '').trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function Home({
  apiState,
  dataError,
  onRetry,
  activeTrack,
  isPlaying,
  isLoading,
  onTogglePlayback,
  featuredTracks = [],
  recentlyPlayedTracks = [],
  favoriteIds = [],
  onSelectTrack,
  onToggleFavorite,
  token,
}) {
  const navigate = useNavigate();
  const openArtist = (artist) => {
    const key = artist?.normalizedName || artist?.name;
    if (!key) return;
    if (token && artist.id) {
      void useAppStore.getState().loadArtistTracks(artist.id).catch(() => {});
    }
    navigate(`/artists/${encodeURIComponent(key)}`, { state: { artist } });
  };
  const safeFeaturedTracks = Array.isArray(featuredTracks) ? featuredTracks : EMPTY_ITEMS;
  const safeRecentlyPlayedTracks = Array.isArray(recentlyPlayedTracks) ? recentlyPlayedTracks : EMPTY_ITEMS;
  const [trackMode, setTrackMode] = useState('personalized');
  const [manualSeedTrack, setManualSeedTrack] = useState(null);
  const [dailyMix, setDailyMix] = useState({ tracks: [], loading: false, loaded: false, error: '' });
  const dailyMixPending = useRef(false);
  const dailyMixSession = useRef(token);
  useEffect(() => {
    dailyMixSession.current = token;
    dailyMixPending.current = false;
    setDailyMix({ tracks: [], loading: false, loaded: false, error: '' });
  }, [token]);

  const loadDailyMix = async () => {
    if (!token || dailyMixPending.current) return;
    dailyMixPending.current = true;
    setDailyMix((current) => ({ ...current, loading: true, error: '' }));
    try {
      const result = await recommendationsApi.dailyMix(token);
      if (dailyMixSession.current === token) setDailyMix({ tracks: result.tracks || [], loading: false, loaded: true, error: '' });
    } catch (error) {
      if (dailyMixSession.current === token) setDailyMix((current) => ({ ...current, loading: false, error: error?.message || 'Unable to load Daily Mix.' }));
    } finally {
      if (dailyMixSession.current === token) dailyMixPending.current = false;
    }
  };

  const recommendationCache = useAppStore((state) => state.recommendations);
  const loadRecommendations = useAppStore((state) => state.loadRecommendations);
  const loadDiscoveryRecommendations = useAppStore((state) => state.loadDiscoveryRecommendations);
  const loadSimilarTracks = useAppStore((state) => state.loadSimilarTracks);
  const refreshArtistDiscovery = useAppStore((state) => state.loadArtistDiscovery);
  const artistDiscovery = useAppStore((state) => state.artistDiscovery);

  const recommendations = useMemo(
    () => deduplicateTracks(recommendationCache?.tracks),
    [recommendationCache?.tracks],
  );
  const discoveryTracks = useMemo(
    () => deduplicateTracks(recommendationCache?.discoveryTracks),
    [recommendationCache?.discoveryTracks],
  );
  const similarTracks = useMemo(
    () => deduplicateTracks(recommendationCache?.similarTracks),
    [recommendationCache?.similarTracks],
  );
  const recommendedAlbums = useMemo(
    () => (Array.isArray(recommendationCache?.albums) ? recommendationCache.albums : EMPTY_ITEMS),
    [recommendationCache?.albums],
  );
  const recommendedArtists = useMemo(() => {
    const seen = new Set();
    return (Array.isArray(artistDiscovery?.recommended) ? artistDiscovery.recommended : []).filter((artist) => {
      const key = String(artist?.normalizedName || artist?.name || artist?.id || '').trim().toLocaleLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [artistDiscovery?.recommended]);
  const followedArtists = useMemo(
    () => (Array.isArray(artistDiscovery?.following) ? artistDiscovery.following : EMPTY_ITEMS),
    [artistDiscovery?.following],
  );

  const activeSeedCandidate = useMemo(() => {
    if (manualSeedTrack?.id && manualSeedTrack?.source !== 'youtube') return manualSeedTrack;
    if (activeTrack?.id && activeTrack?.source !== 'youtube') return activeTrack;
    return safeRecentlyPlayedTracks.find((track) => track?.id && track?.source !== 'youtube') || null;
  }, [manualSeedTrack, activeTrack, safeRecentlyPlayedTracks]);

  const activeTracks = trackMode === 'discovery' ? discoveryTracks : recommendations;
  const activeTracksLoading = trackMode === 'discovery'
    ? recommendationCache.discoveryLoading
    : recommendationCache.tracksLoading;
  const activeTracksError = trackMode === 'discovery'
    ? recommendationCache.discoveryError || ''
    : recommendationCache.tracksError || '';
  const recommendedAlbumsError = recommendationCache.albumsError || '';
  const recommendedArtistsError = artistDiscovery.error || '';
  const showSimilarTracks = Boolean(
    activeSeedCandidate && (
      recommendationCache.similarLoading ||
      recommendationCache.similarError ||
      similarTracks.length > 0 ||
      recommendationCache.similarSeedTrack?.id === activeSeedCandidate.id
    ),
  );

  useEffect(() => {
    if (!token) return;
    void loadRecommendations().catch((error) => console.warn('Failed to load recommendations:', error));
    void refreshArtistDiscovery().catch((error) => console.warn('Failed to load artist recommendations:', error));
  }, [token, loadRecommendations, refreshArtistDiscovery]);

  useEffect(() => {
    if (token && trackMode === 'discovery') {
      void loadDiscoveryRecommendations().catch(() => {});
    }
  }, [token, trackMode, loadDiscoveryRecommendations, recommendationCache.discoveryLoadedAt]);

  // Keep the related shelf tied to the song the listener actually starts.
  // This deliberately keys off activeTrack rather than the last history item,
  // so opening Home alone does not create an extra recommendation request.
  useEffect(() => {
    if (!token || !activeTrack?.id || activeTrack.source === 'youtube') return;
    if (recommendationCache?.similarSeedTrack?.id === activeTrack.id) {
      return;
    }

    void loadSimilarTracks(activeTrack);
  }, [
    token,
    activeTrack,
    loadSimilarTracks,
    recommendationCache?.similarSeedTrack?.id,
  ]);

  const handleFindSimilar = (track) => {
    if (!track?.id || track?.source === 'youtube') return;
    setManualSeedTrack(track);
    void loadSimilarTracks(track);
  };

  /* =====================================================
     RENDER
  ===================================================== */

  return (
    <>
      {/* =====================================================
          HEADER
      ===================================================== */}

      <header className="topbar">
        <div>
          <p className="eyebrow">
            Home
          </p>

          <h1>
            Your listening room
          </h1>
        </div>

        {dataError ? (
          <div className="home-error-reload-wrap">
            <button
              type="button"
              className="home-error-reload"
              onClick={onRetry}
              aria-label="Reload home data"
              aria-describedby="home-error-tooltip"
            >
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                focusable="false"
              >
                <path d="M20 7v5h-5" />
                <path d="M19 12a7 7 0 1 1-2-4.9L20 12" />
              </svg>
            </button>
            <span
              id="home-error-tooltip"
              className="home-error-tooltip"
              role="status"
            >
              {dataError}
            </span>
          </div>
        ) : apiState ? (
          <div className={`status-pill ${apiState.tone || ''}`}>
            <span>{apiState.label}</span>
          </div>
        ) : null}
      </header>

      {/* Dedicated hero: keeps playback/discovery presentation out of Home. */}
      <HeroSection
        activeTrack={activeTrack}
        featuredTrack={safeFeaturedTracks[0] || null}
        featuredTracks={safeFeaturedTracks}
        isPlaying={isPlaying}
        isLoading={isLoading}
        onTogglePlayback={onTogglePlayback}
        onSelectTrack={onSelectTrack}
        token={token}
      />

      {/* =====================================================
          QUICK ACCESS
      ===================================================== */}
      <QuickAccessSection />

      {/* =====================================================
          JUMP BACK IN / RECENTLY PLAYED
      ===================================================== */}

      <section
        className="jump-back-section"
        aria-labelledby="jump-back-title"
      >
        <div className="jump-back-header">
          <h2 id="jump-back-title">
            Jump back in
          </h2>
        </div>

        {safeRecentlyPlayedTracks.length >
          0 ? (
          <div className="jump-back-list">
            {safeRecentlyPlayedTracks.map(
              (track) => {
                const isActive =
                  activeTrack?.id ===
                  track?.id;

                const showPause =
                  isActive &&
                  isPlaying;

                return (
                  <button
                    type="button"
                    key={track.id}
                    className={`jump-back-card ${isActive
                      ? 'jump-back-card-active'
                      : ''
                      }`}
                    onClick={() =>
                      onSelectTrack?.(
                        track.id,
                        safeRecentlyPlayedTracks,
                        true
                      )
                    }
                    aria-label={`Play ${track.title ||
                      'Unknown title'
                      }`}
                  >
                    {/* Cover */}

                    <div className="jump-back-cover">
                      <CoverImage
                        src={
                          track.thumbnailUrl
                        }
                        token={token}
                      />

                      <span
                        className="jump-back-play"
                        aria-hidden="true"
                      >
                        <Icon
                          name={
                            showPause
                              ? 'pause'
                              : 'play'
                          }
                        />
                      </span>
                    </div>

                    {/* Track information */}

                    <div className="jump-back-info">
                      <strong
                        title={
                          track.title ||
                          'Unknown title'
                        }
                      >
                        {track.title ||
                          'Unknown title'}
                      </strong>

                      <span
                        title={
                          track.artist ||
                          'Unknown artist'
                        }
                      >
                        {track.artist ||
                          'Unknown artist'}
                      </span>
                    </div>
                  </button>
                );
              }
            )}
          </div>
        ) : (
          <div className="jump-back-empty">
            <Icon name="music" />

            <div>
              <strong>
                No recently played songs
              </strong>

              <span>
                Songs you play will appear
                here.
              </span>
            </div>
          </div>
        )}
      </section>


      {/* Recommended Albums — uses the same card layout as Jump Back In. */}
      <section className="jump-back-section recommendation-shelf" aria-labelledby="recommended-albums-title">
        <div className="jump-back-header">
          <div>
            <h2 id="recommended-albums-title">Recommended Albums</h2>
            <p className="recommendation-section-copy">Albums from your playable catalog</p>
          </div>
          <button type="button" className="jump-back-show-all" onClick={() => navigate('/albums')}>
            Browse albums
          </button>
        </div>

        {recommendedAlbumsError ? (
          <p className="recommendation-empty" role="status">{recommendedAlbumsError}</p>
        ) : recommendationCache.albumsLoading && !recommendedAlbums.length ? (
          <p className="recommendation-empty" role="status">Loading album recommendations…</p>
        ) : recommendedAlbums.length ? (
          <div className="jump-back-list recommendation-album-list">
            {recommendedAlbums.map((album) => (
              <button
                className="jump-back-card recommendation-album-card"
                type="button"
                key={album.id}
                onClick={() => navigate(buildAlbumRoute(album.key || album.name), {
                  state: {
                    albumId: album.albumId || album.id || '',
                    albumArtist: album.artist,
                    artistId: album.artistId || '',
                    releaseYear: album.releaseYear || null,
                  },
                })}
                aria-label={`Open album ${album.name}`}
              >
                <div className="jump-back-cover">
                  <CoverImage src={album.thumbnailUrl} token={token} />
                </div>
                <div className="jump-back-info">
                  <strong title={album.name}>{album.name}</strong>
                  <span title={album.artist || 'Unknown artist'}>
                    {album.artist || 'Unknown artist'}{album.releaseYear ? ` · ${album.releaseYear}` : ''}
                  </span>
                  {album.reason ? (
                    <span className="recommendation-artist-meta" title={album.reason}>
                      {album.reason}
                    </span>
                  ) : null}
                </div>
              </button>
            ))}
          </div>
        ) : (
          <p className="recommendation-empty">Albums will appear when playable tracks have album metadata.</p>
        )}
      </section>

      {/* Recommended Artists — reuses the Popular artists circular-card style. */}
      <section className="popular-artists-section recommendation-artists-section" aria-labelledby="recommended-artists-title">
        <div className="popular-artists-header">
          <div>
            <h2 id="recommended-artists-title">Recommended Artists</h2>
            <p className="recommendation-section-copy">Artists connected to your listening</p>
          </div>
          <button type="button" className="popular-artists-show-all" onClick={() => navigate('/artists')}>
            Browse artists
          </button>
        </div>

        {recommendedArtistsError ? (
          <p className="recommendation-empty" role="status">{recommendedArtistsError}</p>
        ) : artistDiscovery.loading && !recommendedArtists.length ? (
          <p className="recommendation-empty" role="status">Loading artist recommendations…</p>
        ) : recommendedArtists.length ? (
          <div className="popular-artists-list">
            {recommendedArtists.map((artist) => (
              <button
                className="popular-artist-card recommendation-artist-card"
                type="button"
                key={artist.id}
                onClick={() => openArtist(artist)}
                aria-label={`Open artist ${artist.name}`}
              >
                <div className="popular-artist-image">
                  {artist.coverUrl ? (
                    <CoverImage src={artist.coverUrl} token={token} />
                  ) : (
                    <div className="popular-artist-placeholder"><Icon name="user" /></div>
                  )}
                  <span className="popular-artist-play" aria-hidden="true">
                    <Icon name="play" />
                  </span>
                </div>
                <div className="popular-artist-info">
                  <strong title={artist.name}>{artist.name}</strong>
                  <span className="recommendation-artist-meta" title={artist.reason || ''}>
                    {artist.reason || `${artist.trackCount || 0} tracks · ${artist.albumCount || 0} albums`}
                  </span>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <p className="recommendation-empty">Follow artists or play music to personalize artist recommendations.</p>
        )}
      </section>



      {/* =====================================================
          MADE FOR YOU / FRESH DISCOVERY
      ===================================================== */}

      <section className="home-recommendations" aria-labelledby="made-for-you-title">
        <div className="recommendation-header-row">
          <div className="library-header">
            <div>
              <h2 id="made-for-you-title">
                {trackMode === 'discovery' ? 'Fresh discovery' : 'Made for you'}
              </h2>
              <p>
                {activeTracksLoading
                  ? 'Finding your next listen…'
                  : trackMode === 'discovery'
                    ? 'New picks beyond your recent queue'
                    : 'Picked from your playable catalog'}
              </p>
            </div>
          </div>

          <div className="segmented-control" role="tablist" aria-label="Recommendation mode">
            <button
              type="button"
              role="tab"
              aria-selected={trackMode === 'personalized'}
              className={trackMode === 'personalized' ? 'active' : ''}
              onClick={() => setTrackMode('personalized')}
            >
              For You
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={trackMode === 'discovery'}
              className={trackMode === 'discovery' ? 'active' : ''}
              onClick={() => setTrackMode('discovery')}
            >
              Fresh Discovery
            </button>
          </div>
        </div>

        {activeTracksError ? (
          <p className="recommendation-empty" role="status">{activeTracksError}</p>
        ) : (
          <TrackList
            tracks={activeTracks}
            queueTracks={activeTracks}
            activeTrack={activeTrack}
            isPlaying={isPlaying}
            favoriteIds={favoriteIds}
            onSelectTrack={onSelectTrack}
            onToggleFavorite={onToggleFavorite}
            onFindSimilar={handleFindSimilar}
            token={token}
            showReasons
            emptyTitle={activeTracksLoading ? 'Loading recommendations' : 'More music will appear here'}
            emptyCopy="Play, save, or follow artists to personalize this section."
          />
        )}
      </section>

      {/* =====================================================
          SIMILAR TRACKS (SEEDED RADIO)
      ===================================================== */}

      <section className="home-recommendations" aria-labelledby="daily-mix-title">
        <div className="recommendation-header-row"><div><h2 id="daily-mix-title">Daily Mix</h2><p>For you, including artists you follow.</p></div>
          <button type="button" className="popular-artists-show-all" onClick={loadDailyMix} disabled={dailyMix.loading}>{dailyMix.loading ? 'Loading…' : dailyMix.loaded ? 'Reload mix' : 'Load mix'}</button>
        </div>
        {dailyMix.error && <p role="alert">{dailyMix.error}</p>}
        {dailyMix.loaded && <TrackList tracks={dailyMix.tracks} queueTracks={dailyMix.tracks} activeTrack={activeTrack} isPlaying={isPlaying} favoriteIds={favoriteIds} onSelectTrack={onSelectTrack} onToggleFavorite={onToggleFavorite} token={token} emptyTitle="No tracks in your mix yet" emptyCopy="Follow artists or add songs to your library." />}
      </section>

      {showSimilarTracks ? (
        <section className="home-recommendations" aria-labelledby="similar-tracks-title">
          <div className="recommendation-header-row">
            <div className="library-header">
              <div>
                <h2 id="similar-tracks-title">
                  More like “{activeSeedCandidate.title || 'this track'}”
                </h2>
                <p>
                  {recommendationCache.similarLoading
                    ? 'Finding similar tracks…'
                    : `Similar to ${activeSeedCandidate.artist || 'the selected track'}`}
                </p>
              </div>
            </div>
            {manualSeedTrack ? (
              <button
                type="button"
                className="popular-artists-show-all"
                onClick={() => setManualSeedTrack(null)}
              >
                Follow now playing
              </button>
            ) : null}
          </div>

          {recommendationCache.similarError ? (
            <p className="recommendation-empty" role="status">{recommendationCache.similarError}</p>
          ) : (
            <TrackList
              tracks={similarTracks}
              queueTracks={similarTracks}
              activeTrack={activeTrack}
              isPlaying={isPlaying}
              favoriteIds={favoriteIds}
              onSelectTrack={onSelectTrack}
              onToggleFavorite={onToggleFavorite}
              onFindSimilar={handleFindSimilar}
              token={token}
              showReasons
              emptyTitle={recommendationCache.similarLoading ? 'Loading similar tracks' : 'No similar tracks yet'}
              emptyCopy="More matching tracks will appear as the catalog grows."
            />
          )}
        </section>
      ) : null}

      {/* =====================================================
          FOLLOWED ARTISTS
      ===================================================== */}

      {followedArtists.length > 0 ? (
        <section
          className="popular-artists-section"
          aria-labelledby="followed-artists-title"
        >
          <div className="popular-artists-header">
            <h2 id="followed-artists-title">
              Artists you follow
            </h2>

            <button
              type="button"
              className="popular-artists-show-all"
              onClick={() => navigate('/artists')}
            >
              Show all
            </button>
          </div>

          <div className="popular-artists-list">
            {followedArtists.slice(0, 10).map((artist) => {
              const artistRouteKey = artist.normalizedName || artist.name;
              return (
                <button
                  type="button"
                  key={artist.id || artistRouteKey}
                  className="popular-artist-card"
                  onClick={() => openArtist(artist)}
                >
                  <div className="popular-artist-image">
                    {artist.coverUrl ? (
                      <CoverImage src={artist.coverUrl} token={token} />
                    ) : (
                      <div className="popular-artist-placeholder">
                        <Icon name="user" />
                      </div>
                    )}

                    <span className="popular-artist-play" aria-hidden="true">
                      <Icon name="play" />
                    </span>
                  </div>

                  <div className="popular-artist-info">
                    <strong title={artist.name}>{artist.name}</strong>
                    <span className="recommendation-artist-meta">
                      {artist.trackCount || 0} tracks
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}


      {/* =====================================================
          LIBRARY STATS
      ===================================================== */}

      {/* <section
        className="stat-grid"
        aria-label="Library summary"
      >
        <div className="stat-tile">
          <span>
            {featuredTracks.length}
          </span>

          <small>
            Playable tracks
          </small>
        </div>

        <div className="stat-tile">
          <span>
            {favoriteCount}
          </span>

          <small>
            Favorites
          </small>
        </div>

        <div className="stat-tile">
          <span>
            {recentlyAddedTracks.length}
          </span>

          <small>
            Recently added
          </small>
        </div>
      </section> */}

      {/* =====================================================
          RECOMMENDED
      ===================================================== */}

      {/* <section
        className="library-header"
        aria-labelledby="recommended-title"
      >
        <div>
          <h2 id="recommended-title">
            Recommended from your
            library
          </h2>

          <p>
            {featuredTracks.length}{' '}
            {featuredTracks.length === 1
              ? 'track'
              : 'tracks'}{' '}
            ready to play
          </p>
        </div>
      </section> */}

      {/* <TrackList
        tracks={featuredTracks}
        queueTracks={featuredTracks}
        activeTrack={activeTrack}
        isPlaying={isPlaying}
        favoriteIds={favoriteIds}
        onSelectTrack={
          onSelectTrack
        }
        onToggleFavorite={
          onToggleFavorite
        }
        token={token}
        emptyTitle="Your library is empty"
        emptyCopy="Upload an audio file from the admin panel to start listening."
      /> */}
    </>
  );
}

export default Home;
