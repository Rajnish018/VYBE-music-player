import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';

import Icon from '../components/Icons';
import CoverImage from '../components/CoverImage';
import ArtistAvatar from '../components/ArtistAvatar';
import TrackList from '../components/TrackList';
import HeroSection from '../pages/hero';
import QuickAccessSection from '../components/QuickAccessSection';
import HomeShelf from '../components/HomeShelf';

import { buildAlbumRoute } from '../utils/album';
import { useAppStore } from '../store/appStore';
import recommendationsApi from '../api/recommendationsApi';
import publicArtistsApi from '../api/publicArtistsApi';

import './Hero.css';

const EMPTY_ITEMS = Object.freeze([]);
const SKELETON_SLOTS = [0, 1, 2, 3, 4, 5];

function getGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function deduplicateTracks(tracks) {
  const seen = new Set();
  return (Array.isArray(tracks) ? tracks : []).filter((track) => {
    const key = String(track?.id || '').trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function getArtistRouteKey(trackOrArtist) {
  const firstRel = Array.isArray(trackOrArtist?.artists)
    ? trackOrArtist.artists[0]?.artist
    : null;
  if (firstRel?.normalizedName || firstRel?.name) {
    return firstRel.normalizedName || firstRel.name;
  }
  if (trackOrArtist?.normalizedName) return trackOrArtist.normalizedName;
  const raw = String(trackOrArtist?.artist || trackOrArtist?.name || '').trim();
  if (!raw || raw === 'Various Artists' || raw === 'Unknown artist' || raw === 'Unknown Artist') {
    return '';
  }
  return raw.split(',')[0].trim();
}

function ShelfSkeletonRow({ variant = 'square' }) {
  return SKELETON_SLOTS.map((slot) => (
    <div
      key={slot}
      className={variant === 'circle' ? 'home-skeleton-artist' : 'home-skeleton-card'}
      aria-hidden="true"
    >
      <div className={variant === 'circle' ? 'home-skeleton-media is-circle' : 'home-skeleton-media'} />
      <div className="home-skeleton-line is-title" />
      <div className="home-skeleton-line is-sub" />
    </div>
  ));
}

function Home({
  dataError,
  onRetry,
  activeTrack,
  isPlaying,
  isLoading,
  onTogglePlayback,
  featuredTracks = [],
  recentlyPlayedTracks = [],
  favoriteCount = 0,
  favoriteIds = [],
  onSelectTrack,
  onToggleFavorite,
  token,
}) {
  const navigate = useNavigate();
  const greeting = useMemo(() => getGreeting(), []);

  const openArtist = useCallback((artist) => {
    const key = artist?.normalizedName || artist?.name;
    if (!key) return;
    if (token && artist.id) {
      void useAppStore.getState().loadArtistTracks(artist.id).catch(() => {});
    }
    navigate(`/artists/${encodeURIComponent(key)}`, { state: { artist } });
  }, [navigate, token]);

  const safeFeaturedTracks = Array.isArray(featuredTracks) ? featuredTracks : EMPTY_ITEMS;
  const safeRecentlyPlayedTracks = Array.isArray(recentlyPlayedTracks) ? recentlyPlayedTracks : EMPTY_ITEMS;

  const [trackMode, setTrackMode] = useState('personalized');
  const [manualSeedTrack, setManualSeedTrack] = useState(null);
  const [dailyMix, setDailyMix] = useState({ tracks: [], loading: false, loaded: false, error: '' });
  const [followingReleases, setFollowingReleases] = useState({ items: [], enabled: true });

  const dailyMixPending = useRef(false);
  const dailyMixSession = useRef(token);

  useEffect(() => {
    dailyMixSession.current = token;
    dailyMixPending.current = false;
    setDailyMix({ tracks: [], loading: false, loaded: false, error: '' });
    setFollowingReleases({ items: [], enabled: true });
  }, [token]);

  useEffect(() => {
    if (!token) return undefined;
    let cancelled = false;
    publicArtistsApi.followingReleases(token, { limit: 12 })
      .then((data) => {
        if (cancelled) return;
        setFollowingReleases({
          items: Array.isArray(data?.releases) ? data.releases : [],
          enabled: data?.enabled !== false,
        });
      })
      .catch(() => {
        if (!cancelled) setFollowingReleases({ items: [], enabled: true });
      });
    return () => { cancelled = true; };
  }, [token]);

  const openFollowingRelease = (release) => {
    if (release.kind === 'album') {
      navigate(buildAlbumRoute(release.name, '', release.id), {
        state: {
          albumId: release.id || '',
          albumArtist: release.artist || '',
          releaseYear: release.releaseDate ? new Date(release.releaseDate).getUTCFullYear() : null,
        },
      });
      return;
    }
    const track = {
      id: release.id,
      title: release.name,
      artist: release.artist,
      thumbnailUrl: release.coverUrl,
      album: 'Single',
    };
    onSelectTrack?.(track.id, [track], true);
  };

  const loadDailyMix = useCallback(async () => {
    if (!token || dailyMixPending.current) return;
    dailyMixPending.current = true;
    setDailyMix((current) => ({ ...current, loading: true, error: '' }));
    try {
      const result = await recommendationsApi.dailyMix(token);
      if (dailyMixSession.current === token) {
        setDailyMix({ tracks: result.tracks || [], loading: false, loaded: true, error: '' });
      }
    } catch (error) {
      if (dailyMixSession.current === token) {
        setDailyMix((current) => ({
          ...current,
          loading: false,
          error: error?.message || 'Unable to load Daily Mix.',
        }));
      }
    } finally {
      if (dailyMixSession.current === token) dailyMixPending.current = false;
    }
  }, [token]);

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
  const dailyMixTracks = useMemo(
    () => deduplicateTracks(dailyMix.tracks),
    [dailyMix.tracks],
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

  const activeTracks = trackMode === 'discovery'
    ? discoveryTracks
    : trackMode === 'daily'
      ? dailyMixTracks
      : recommendations;
  const activeTracksLoading = trackMode === 'discovery'
    ? recommendationCache.discoveryLoading
    : trackMode === 'daily'
      ? dailyMix.loading
      : recommendationCache.tracksLoading;
  const activeTracksError = trackMode === 'discovery'
    ? recommendationCache.discoveryError || ''
    : trackMode === 'daily'
      ? dailyMix.error || ''
      : recommendationCache.tracksError || '';

  const activeModeTitle = trackMode === 'discovery'
    ? 'Fresh discovery'
    : trackMode === 'daily'
      ? 'Daily Mix'
      : 'Made for you';
  const activeModeSubtitle = activeTracksLoading
    ? 'Finding your next listen…'
    : trackMode === 'discovery'
      ? 'New picks beyond your recent queue'
      : trackMode === 'daily'
        ? 'Tailored around artists you follow and play'
        : 'Picked from your playable catalog';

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
    if (!token) return;
    if (trackMode === 'discovery') {
      void loadDiscoveryRecommendations().catch(() => {});
    } else if (trackMode === 'daily' && !dailyMix.loaded && !dailyMix.loading) {
      void loadDailyMix();
    }
  }, [
    token,
    trackMode,
    loadDiscoveryRecommendations,
    recommendationCache.discoveryLoadedAt,
    dailyMix.loaded,
    dailyMix.loading,
    loadDailyMix,
  ]);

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

  return (
    <div className="home-page">
      {/* HEADER */}
      <header className="topbar home-topbar">
        <div>
          <p className="eyebrow">Home</p>
          <h1>{greeting}</h1>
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
              <RefreshCw size={18} />
            </button>
            <span
              id="home-error-tooltip"
              className="home-error-tooltip"
              role="status"
            >
              {dataError}
            </span>
          </div>
        ) : null}
      </header>

      {/* HERO */}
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

      {/* QUICK ACCESS SHORTCUTS */}
      <QuickAccessSection
        favoriteCount={favoriteCount}
        libraryCount={safeFeaturedTracks.length}
      />

      {/* JUMP BACK IN */}
      <HomeShelf
        id="jump-back-title"
        title="Jump back in"
        subtitle={safeRecentlyPlayedTracks.length ? 'Pick up where you left off' : undefined}
        actionLabel={safeRecentlyPlayedTracks.length > 0 ? 'Library' : undefined}
        onAction={safeRecentlyPlayedTracks.length > 0 ? () => navigate('/library') : undefined}
        listClassName={safeRecentlyPlayedTracks.length > 0 ? 'jump-back-list' : 'home-shelf-single'}
      >
        {safeRecentlyPlayedTracks.length > 0 ? (
          safeRecentlyPlayedTracks.map((track) => {
            const isActive = activeTrack?.id === track?.id;
            const showPause = isActive && isPlaying;
            const artistKey = getArtistRouteKey(track);

            return (
              <article
                role="button"
                tabIndex={0}
                key={track.id}
                className={`jump-back-card ${isActive ? 'jump-back-card-active' : ''}`}
                onClick={() => onSelectTrack?.(track.id, safeRecentlyPlayedTracks, true)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onSelectTrack?.(track.id, safeRecentlyPlayedTracks, true);
                  }
                }}
                aria-label={`Play ${track.title || 'Unknown title'}`}
              >
                <div className="jump-back-cover">
                  <CoverImage src={track.thumbnailUrl} token={token} />
                  <span className="jump-back-play" aria-hidden="true">
                    <Icon name={showPause ? 'pause' : 'play'} />
                  </span>
                </div>

                <div className="jump-back-info">
                  <strong title={track.title || 'Unknown title'}>
                    {track.title || 'Unknown title'}
                  </strong>
                  {artistKey ? (
                    <button
                      type="button"
                      className="home-card-link"
                      title={track.artist}
                      onClick={(event) => {
                        event.stopPropagation();
                        navigate(`/artists/${encodeURIComponent(artistKey)}`);
                      }}
                    >
                      {track.artist}
                    </button>
                  ) : (
                    <span title={track.artist || 'Unknown artist'}>
                      {track.artist || 'Unknown artist'}
                    </span>
                  )}
                </div>
              </article>
            );
          })
        ) : (
          <div className="jump-back-empty">
            <Icon name="music" />
            <div>
              <strong>No recently played songs yet</strong>
              <span>Songs you play will appear here for quick access.</span>
            </div>
          </div>
        )}
      </HomeShelf>

      {/* NEW FROM ARTISTS YOU FOLLOW */}
      {followingReleases.enabled && followingReleases.items.length > 0 ? (
        <HomeShelf
          id="following-releases-home-title"
          title="New from artists you follow"
          subtitle="Latest releases from your followed artists"
          actionLabel="See all"
          onAction={() => navigate('/library')}
        >
          {followingReleases.items.map((release) => {
            const year = release.releaseDate ? new Date(release.releaseDate).getUTCFullYear() : '';
            const rawType = String(release.type || '').toUpperCase();
            const typeLabel = release.kind === 'track' || rawType === 'SINGLE'
              ? 'Single'
              : rawType === 'EP'
                ? 'EP'
                : rawType === 'COMPILATION'
                  ? 'Compilation'
                  : 'Album';
            return (
              <button
                className="jump-back-card recommendation-album-card"
                type="button"
                key={`${release.kind}:${release.id}`}
                onClick={() => openFollowingRelease(release)}
                aria-label={`Open ${typeLabel.toLowerCase()} ${release.name}`}
              >
                <div className="jump-back-cover">
                  <CoverImage src={release.coverUrl} token={token} />
                  <span className="jump-back-play" aria-hidden="true">
                    <Icon name="play" />
                  </span>
                </div>
                <div className="jump-back-info">
                  <strong title={release.name}>{release.name}</strong>
                  <span title={release.artist || 'Unknown artist'}>
                    {release.artist || 'Unknown artist'}
                  </span>
                  <span className="recommendation-artist-meta">
                    {typeLabel}{year ? ` · ${year}` : ''}
                  </span>
                </div>
              </button>
            );
          })}
        </HomeShelf>
      ) : null}

      {/* RECOMMENDED ALBUMS */}
      {(recommendedAlbumsError || (recommendationCache.albumsLoading && !recommendedAlbums.length) || recommendedAlbums.length > 0) ? (
        <HomeShelf
          id="recommended-albums-title"
          title="Recommended albums"
          subtitle="Albums picked from your playable catalog"
          actionLabel="Browse all"
          onAction={() => navigate('/albums')}
          listClassName={recommendedAlbumsError ? 'home-shelf-single' : 'jump-back-list'}
        >
          {recommendedAlbumsError ? (
            <p className="recommendation-empty" role="status">{recommendedAlbumsError}</p>
          ) : recommendationCache.albumsLoading && !recommendedAlbums.length ? (
            <ShelfSkeletonRow variant="square" />
          ) : (
            recommendedAlbums.map((album) => {
              const artistKey = getArtistRouteKey(album);
              return (
                <article
                  role="button"
                  tabIndex={0}
                  className="jump-back-card recommendation-album-card"
                  key={album.id}
                  onClick={() => navigate(buildAlbumRoute(album.key || album.name, album.artistId || '', album.albumId || album.id || ''), {
                    state: {
                      albumId: album.albumId || album.id || '',
                      albumArtist: album.artist,
                      artistId: album.artistId || '',
                      releaseYear: album.releaseYear || null,
                    },
                  })}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      navigate(buildAlbumRoute(album.key || album.name, album.artistId || '', album.albumId || album.id || ''), {
                        state: {
                          albumId: album.albumId || album.id || '',
                          albumArtist: album.artist,
                          artistId: album.artistId || '',
                          releaseYear: album.releaseYear || null,
                        },
                      });
                    }
                  }}
                  aria-label={`Open album ${album.name}`}
                >
                  <div className="jump-back-cover">
                    <CoverImage src={album.thumbnailUrl} token={token} />
                    <span className="jump-back-play" aria-hidden="true">
                      <Icon name="play" />
                    </span>
                  </div>
                  <div className="jump-back-info">
                    <strong title={album.name}>{album.name}</strong>
                    {artistKey ? (
                      <button
                        type="button"
                        className="home-card-link"
                        title={album.artist}
                        onClick={(event) => {
                          event.stopPropagation();
                          navigate(`/artists/${encodeURIComponent(artistKey)}`);
                        }}
                      >
                        {album.artist}
                      </button>
                    ) : (
                      <span title={album.artist || 'Unknown artist'}>
                        {album.artist || 'Unknown artist'}
                      </span>
                    )}
                    <span className="recommendation-artist-meta" title={album.reason || ''}>
                      {[album.releaseYear, album.reason].filter(Boolean).join(' · ') || 'Album'}
                    </span>
                  </div>
                </article>
              );
            })
          )}
        </HomeShelf>
      ) : null}

      {/* UNIFIED TRACKS: MADE FOR YOU / FRESH DISCOVERY / DAILY MIX */}
      <section className="home-recommendations" aria-labelledby="made-for-you-title">
        <div className="recommendation-header-row">
          <div className="home-shelf-title-wrap">
            <h2 id="made-for-you-title">{activeModeTitle}</h2>
            <p className="home-shelf-subtitle">{activeModeSubtitle}</p>
          </div>

          <div className="home-track-controls">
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
              <button
                type="button"
                role="tab"
                aria-selected={trackMode === 'daily'}
                className={trackMode === 'daily' ? 'active' : ''}
                onClick={() => setTrackMode('daily')}
              >
                Daily Mix
              </button>
            </div>

            {trackMode === 'daily' ? (
              <button
                type="button"
                className="home-refresh-btn"
                onClick={loadDailyMix}
                disabled={dailyMix.loading}
                aria-label="Refresh Daily Mix"
                title="Refresh Daily Mix"
              >
                <RefreshCw size={15} className={dailyMix.loading ? 'is-spinning' : ''} />
              </button>
            ) : null}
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
            showReasons={trackMode !== 'daily'}
            emptyTitle={activeTracksLoading ? 'Loading recommendations' : 'More music will appear here'}
            emptyCopy="Play, save, or follow artists to personalize this section."
          />
        )}
      </section>

      {/* SIMILAR TRACKS (SEEDED RADIO) */}
      {showSimilarTracks ? (
        <section className="home-recommendations" aria-labelledby="similar-tracks-title">
          <div className="recommendation-header-row">
            <div className="home-shelf-title-wrap">
              <h2 id="similar-tracks-title">
                More like “{activeSeedCandidate.title || 'this track'}”
              </h2>
              <p className="home-shelf-subtitle">
                {recommendationCache.similarLoading
                  ? 'Finding similar tracks…'
                  : `Similar to ${activeSeedCandidate.artist || 'the selected track'}`}
              </p>
            </div>
            {manualSeedTrack ? (
              <button
                type="button"
                className="home-shelf-action"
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

      {/* RECOMMENDED ARTISTS */}
      {(recommendedArtistsError || (artistDiscovery.loading && !recommendedArtists.length) || recommendedArtists.length > 0) ? (
        <HomeShelf
          id="recommended-artists-title"
          title="Recommended artists"
          subtitle="Artists connected to your listening"
          actionLabel="Browse all"
          onAction={() => navigate('/artists')}
          listClassName={recommendedArtistsError ? 'home-shelf-single' : 'popular-artists-list'}
        >
          {recommendedArtistsError ? (
            <p className="recommendation-empty" role="status">{recommendedArtistsError}</p>
          ) : artistDiscovery.loading && !recommendedArtists.length ? (
            <ShelfSkeletonRow variant="circle" />
          ) : (
            recommendedArtists.map((artist) => (
              <button
                className="popular-artist-card recommendation-artist-card"
                type="button"
                key={artist.id}
                onClick={() => openArtist(artist)}
                aria-label={`Open artist ${artist.name}`}
              >
                <div className="popular-artist-image">
                  <ArtistAvatar
                    name={artist.name}
                    src={artist.coverUrl}
                    token={token}
                  />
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
            ))
          )}
        </HomeShelf>
      ) : null}

      {/* ARTISTS YOU FOLLOW */}
      {followedArtists.length > 0 ? (
        <HomeShelf
          id="followed-artists-title"
          title="Artists you follow"
          actionLabel="Show all"
          onAction={() => navigate('/artists')}
          listClassName="popular-artists-list"
        >
          {followedArtists.slice(0, 12).map((artist) => (
            <button
              type="button"
              key={artist.id || artist.normalizedName || artist.name}
              className="popular-artist-card"
              onClick={() => openArtist(artist)}
            >
              <div className="popular-artist-image">
                <ArtistAvatar
                  name={artist.name}
                  src={artist.coverUrl}
                  token={token}
                />
                <span className="popular-artist-play" aria-hidden="true">
                  <Icon name="play" />
                </span>
              </div>
              <div className="popular-artist-info">
                <strong title={artist.name}>{artist.name}</strong>
                <span className="recommendation-artist-meta">
                  {artist.trackCount || 0} {artist.trackCount === 1 ? 'track' : 'tracks'}
                </span>
              </div>
            </button>
          ))}
        </HomeShelf>
      ) : null}
    </div>
  );
}

export default Home;
