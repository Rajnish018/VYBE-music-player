import { useState } from 'react';
import Icon from '../../components/Icons';
import './Auth.css';

const VIBES = [
  {
    id: 'late',
    label: 'Late Night',
    kicker: 'Private music library',
    headline: 'Sound built for quiet hours.',
    caption: 'Pick up right where you left off across desktop and mobile, with your albums and playlists synced.',
    track: 'Warm Vinyl Sessions',
    detail: 'Resumable playback · Offline-friendly cache',
  },
  {
    id: 'focus',
    label: 'Deep Focus',
    kicker: 'Zero clutter listening',
    headline: 'Stay in the flow, track after track.',
    caption: 'Queue albums, follow artists you love, and tune audio quality to match your headphones and connection.',
    track: 'Clean Studio Stream',
    detail: 'Adaptive quality · Sleep timer built in',
  },
  {
    id: 'energy',
    label: 'On the Move',
    kicker: 'Web & mobile ready',
    headline: 'Your entire catalog in your pocket.',
    caption: 'Search songs, albums, and artists instantly and switch seamlessly between high-bitrate audio and YouTube links.',
    track: 'Full Catalog Access',
    detail: 'Instant search · Favorites & playlists',
  },
];

export default function AuthLayout({ children }) {
  const [vibeId, setVibeId] = useState('late');
  const [animating, setAnimating] = useState(true);
  const [heroError, setHeroError] = useState(false);

  const activeVibe = VIBES.find((vibe) => vibe.id === vibeId) || VIBES[0];

  return (
    <main className="auth-shell">
      <aside className="auth-showcase" data-vibe={activeVibe.id} aria-label="Aura music preview">
        {!heroError ? (
          <img
            src="/assets/auth-music-hero.jpg"
            alt="Headphones resting beside a vinyl turntable in warm studio lighting"
            className="auth-showcase-media"
            onError={() => setHeroError(true)}
          />
        ) : null}
        <div className="auth-showcase-scrim" aria-hidden="true" />

        <div className="auth-showcase-top">
          <div className="auth-showcase-brand">
            <span className="brand-mark">A</span>
            <span>Aura</span>
          </div>
        </div>

        <div className="auth-showcase-bottom">
          <p className="auth-showcase-kicker">{activeVibe.kicker}</p>
          <h2 className="auth-showcase-headline">{activeVibe.headline}</h2>
          <p className="auth-showcase-caption">{activeVibe.caption}</p>

          <div className="auth-player-strip">
            <div className="auth-eq-group">
              <div
                className={`auth-eq-bars ${animating ? '' : 'is-paused'}`}
                aria-hidden="true"
              >
                <span />
                <span />
                <span />
                <span />
                <span />
              </div>
              <div className="auth-eq-meta">
                <strong>{activeVibe.track}</strong>
                <span>{activeVibe.detail}</span>
              </div>
            </div>
            <button
              type="button"
              className="auth-eq-toggle"
              onClick={() => setAnimating((current) => !current)}
              aria-label={animating ? 'Pause equalizer animation' : 'Resume equalizer animation'}
            >
              <Icon name={animating ? 'pause' : 'play'} />
            </button>
          </div>

          <div className="auth-vibe-tabs" role="tablist" aria-label="Preview listening mood">
            {VIBES.map((vibe) => (
              <button
                key={vibe.id}
                type="button"
                role="tab"
                aria-selected={vibe.id === activeVibe.id}
                className={`auth-vibe-tab ${vibe.id === activeVibe.id ? 'is-active' : ''}`}
                onClick={() => setVibeId(vibe.id)}
              >
                {vibe.label}
              </button>
            ))}
          </div>

          <p className="auth-showcase-meta">
            Synced library · Smart playback resume · Adaptive dark &amp; light themes
          </p>
        </div>
      </aside>

      <section className="auth-panel">
        <div className="auth-card-modern">
          {children}
        </div>
      </section>
    </main>
  );
}
