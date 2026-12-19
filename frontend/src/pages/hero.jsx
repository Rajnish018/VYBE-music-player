import { useNavigate } from 'react-router-dom';
import Icon from '../components/Icons';
import CoverImage from '../components/CoverImage';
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

  const primaryLabel = hasActiveTrack
    ? isPlaying ? 'Pause playback' : 'Play current track'
    : hasFeaturedTrack ? 'Play featured track' : 'Explore music';

  const heroClassName = [
    'hero-panel',
    !hasActiveTrack ? 'hero-panel-discovery' : '',
  ].filter(Boolean).join(' ');

  const playButtonClassName = [
    'hero-play',
    hasActiveTrack && isPlaying ? 'hero-play-active' : '',
    hasActiveTrack && isLoading ? 'hero-play-loading' : '',
  ].filter(Boolean).join(' ');

  return (
    <section
      className={heroClassName}
      aria-label={hasActiveTrack ? 'Now playing' : 'Discover music'}
      style={{
        position: 'relative',
        isolation: 'isolate',
        display: 'flex',
        alignItems: 'center',
        minHeight: 'clamp(350px, 37vw, 450px)',
        padding: 'clamp(28px, 3.2vw, 44px)',
        paddingRight: 'clamp(86px, 9vw, 120px)',
        overflow: 'hidden',
        background: '#17130d',
      }}
    >
      {/* Blurred, enlarged artwork fills the wide banner behind the full cover. */}
      {artworkUrl && (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: '-28px',
            zIndex: 0,
            overflow: 'hidden',
            pointerEvents: 'none',
            filter: 'blur(26px) brightness(0.48)',
            transform: 'scale(1.08)',
          }}
        >
          <CoverImage
            className="hero-cover"
            src={artworkUrl}
            token={token}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              objectPosition: 'center',
            }}
          />
        </div>
      )}

      {/* Sharp cover uses contain, so the album image is never cropped. */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          pointerEvents: 'none',
        }}
      >
        {artworkUrl ? (
          <CoverImage
            className="hero-cover"
            src={artworkUrl}
            token={token}
            style={{
              display: 'block',
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              objectPosition: 'center',
              filter: 'brightness(0.88)',
            }}
          />
        ) : (
          <div
            style={{
              display: 'grid',
              placeItems: 'center',
              width: '100%',
              height: '100%',
              color: 'rgba(255,255,255,0.4)',
              fontSize: '3rem',
            }}
          >
            <Icon name="music" />
          </div>
        )}
      </div>

      {/* Dark text-side gradient keeps the title readable. */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 2,
          pointerEvents: 'none',
          background:
            'linear-gradient(90deg, rgba(7,7,7,0.94) 0%, rgba(7,7,7,0.82) 28%, rgba(7,7,7,0.48) 52%, rgba(7,7,7,0.10) 100%), linear-gradient(0deg, rgba(0,0,0,0.28), transparent 65%)',
        }}
      />

      <div
        className="hero-copy"
        style={{
          position: 'relative',
          zIndex: 3,
          width: 'min(58%, 650px)',
          maxWidth: '650px',
          minWidth: 0,
          padding: 0,
          textShadow: '0 2px 16px rgba(0,0,0,0.6)',
        }}
      >
        <p
          className={`eyebrow${hasActiveTrack ? ' hero-now-playing' : ''}`}
          style={{
            marginBottom: '12px',
            color: '#f2c66d',
            fontSize: 'clamp(0.62rem, 0.75vw, 0.76rem)',
            letterSpacing: '0.14em',
            fontWeight: 800,
            textTransform: 'uppercase',
          }}
        >
          <span
            className={`hero-status-dot${
              hasActiveTrack && isPlaying ? ' is-playing' : ''
            }`}
            aria-hidden="true"
          />
          {hasActiveTrack
            ? isLoading
              ? 'Loading your track'
              : isPlaying
                ? 'Now playing'
                : 'Ready when you are'
            : 'A little music inspiration'}
        </p>

        <h2
          style={{
            width: '100%',
            maxWidth: '100%',
            margin: '0 0 12px',
            color: '#fff',
            fontSize: 'clamp(1.55rem, 2.65vw, 3rem)',
            fontWeight: 800,
            lineHeight: 1.04,
            letterSpacing: '-0.04em',
            overflowWrap: 'break-word',
            wordBreak: 'normal',
            hyphens: 'auto',
            textWrap: 'pretty',
          }}
        >
          {displayTrack?.title || 'Find the soundtrack to your moment'}
        </h2>

        <p
          style={{
            maxWidth: '100%',
            margin: 0,
            color: 'rgba(255,255,255,0.84)',
            fontSize: 'clamp(0.8rem, 0.95vw, 1rem)',
            lineHeight: 1.45,
            whiteSpace: 'normal',
            overflowWrap: 'anywhere',
          }}
        >
          {displayTrack?.artist || 'Discover something you will love'}
          {displayTrack?.album ? ` · ${displayTrack.album}` : ''}
        </p>
      </div>

      <button
        type="button"
        className={playButtonClassName}
        onClick={handlePrimaryAction}
        disabled={Boolean(isLoading && hasActiveTrack)}
        aria-label={primaryLabel}
        aria-busy={Boolean(isLoading && hasActiveTrack)}
        style={{ zIndex: 4 }}
      >
        <Icon name={hasActiveTrack && isPlaying ? 'pause' : 'play'} />
      </button>
    </section>
  );
}

export default HeroSection;
