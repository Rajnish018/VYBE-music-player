import { useNavigate } from 'react-router-dom';
import Icon from '../components/Icons';
import CoverImage from '../components/CoverImage';
import { buildAlbumRoute, getAlbumArtistId, isGenericSingleAlbum } from '../utils/album';
import './Hero.css';

function HeroSection({
  activeTrack = null,
  featuredTrack = null,
  featuredTracks = [],
  isPlaying = false,
  isLoading = false,
  onTogglePlayback,
  onSelectTrack,
  token,
}) {
  const navigate = useNavigate();

  const hasActiveTrack = Boolean(activeTrack);
  const hasFeaturedTrack = Boolean(featuredTrack?.id);
  const displayTrack = activeTrack || featuredTrack;
  const artworkUrl = displayTrack?.thumbnailUrl;

  const hasRealAlbum = Boolean(
    displayTrack?.album && !isGenericSingleAlbum(displayTrack.album),
  );

  const artistRouteKey = (() => {
    if (!displayTrack?.artist) return '';
    const firstRel = Array.isArray(displayTrack.artists) ? displayTrack.artists[0]?.artist : null;
    return firstRel?.normalizedName || firstRel?.name || displayTrack.artist.split(',')[0].trim();
  })();

  const handlePrimaryAction = () => {
    if (hasActiveTrack) {
      onTogglePlayback?.();
      return;
    }

    if (hasFeaturedTrack && onSelectTrack) {
      onSelectTrack(featuredTrack.id, featuredTracks, true);
      return;
    }

    navigate('/discover');
  };

  const handleOpenAlbum = () => {
    if (!displayTrack || !hasRealAlbum) return;
    const explicitAlbumArtist = String(
      displayTrack.albumRecord?.albumArtist || displayTrack.albumArtist || '',
    ).trim();
    const resolvedAlbumId = displayTrack.albumId || displayTrack.albumRecord?.id || '';
    const artistId = explicitAlbumArtist
      ? (getAlbumArtistId(displayTrack) || displayTrack.artistId || (Array.isArray(displayTrack.artists) ? (displayTrack.artists[0]?.artistId || '') : ''))
      : '';
    navigate(buildAlbumRoute(displayTrack.album, artistId, resolvedAlbumId), {
      state: {
        albumId: resolvedAlbumId,
        albumArtist: explicitAlbumArtist,
        artistId,
        releaseYear: displayTrack.releaseYear || displayTrack.albumRecord?.releaseYear || null,
      },
    });
  };

  const primaryLabel = hasActiveTrack
    ? isPlaying ? 'Pause' : 'Resume'
    : hasFeaturedTrack ? 'Play' : 'Discover';

  const kickerText = hasActiveTrack
    ? isLoading
      ? 'Loading track'
      : isPlaying
        ? 'Now playing'
        : 'Paused'
    : hasFeaturedTrack
      ? 'Featured track'
      : 'Start listening';

  const heroClassName = [
    'home-hero',
    !hasActiveTrack ? 'home-hero-discovery' : '',
  ].filter(Boolean).join(' ');

  const playButtonClassName = [
    'home-hero-primary-btn',
    hasActiveTrack && isLoading ? 'is-loading' : '',
  ].filter(Boolean).join(' ');

  return (
    <section
      className={heroClassName}
      aria-label={hasActiveTrack ? 'Now playing' : 'Featured track'}
    >
      {artworkUrl ? (
        <div className="home-hero-backdrop" aria-hidden="true">
          <CoverImage src={artworkUrl} token={token} />
        </div>
      ) : null}

      <div className="home-hero-scrim" aria-hidden="true" />

      <div className="home-hero-content">
        <div className="home-hero-artwork">
          {artworkUrl ? (
            <CoverImage src={artworkUrl} token={token} />
          ) : (
            <div className="home-hero-artwork-fallback" aria-hidden="true">
              <Icon name="music" />
            </div>
          )}
        </div>

        <div className="home-hero-copy">
          <p className="home-hero-kicker">{kickerText}</p>

          <h2 className="home-hero-title">
            {displayTrack?.title || 'Find your next favorite song'}
          </h2>

          <p className="home-hero-meta">
            {displayTrack?.artist ? (
              artistRouteKey ? (
                <button
                  type="button"
                  className="home-hero-link"
                  onClick={() => navigate(`/artists/${encodeURIComponent(artistRouteKey)}`)}
                >
                  {displayTrack.artist}
                </button>
              ) : (
                <span>{displayTrack.artist}</span>
              )
            ) : (
              <span>Search, save, and build your personal collection</span>
            )}

            {hasRealAlbum ? (
              <>
                <span aria-hidden="true"> · </span>
                <button
                  type="button"
                  className="home-hero-link"
                  onClick={handleOpenAlbum}
                >
                  {displayTrack.album}
                </button>
              </>
            ) : displayTrack?.releaseYear ? (
              <>
                <span aria-hidden="true"> · </span>
                <span>{displayTrack.releaseYear}</span>
              </>
            ) : null}
          </p>

          <div className="home-hero-actions">
            <button
              type="button"
              className={playButtonClassName}
              onClick={handlePrimaryAction}
              disabled={Boolean(isLoading && hasActiveTrack)}
              aria-busy={Boolean(isLoading && hasActiveTrack)}
            >
              <Icon name={hasActiveTrack && isPlaying ? 'pause' : 'play'} />
              <span>{primaryLabel}</span>
            </button>

            {hasRealAlbum ? (
              <button
                type="button"
                className="home-hero-secondary-btn"
                onClick={handleOpenAlbum}
              >
                View album
              </button>
            ) : (
              <button
                type="button"
                className="home-hero-secondary-btn"
                onClick={() => navigate('/discover')}
              >
                Discover music
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export default HeroSection;
