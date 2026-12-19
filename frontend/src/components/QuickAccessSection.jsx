import { useNavigate } from 'react-router-dom';
import Icon from './Icons';

/**
 * Home quick-access section.
 * Reuses the existing .home-quick-* styles from Hero.css.
 */
const QUICK_LINKS = [
  {
    label: 'Liked songs',
    description: 'Your saved tracks',
    icon: 'heart',
    path: '/favorites',
  },
  {
    label: 'Playlists',
    description: 'Your personal collections',
    icon: 'playlist',
    path: '/playlists',
  },
  {
    label: 'Your library',
    description: 'Everything you saved',
    icon: 'library',
    path: '/library',
  },
  {
    label: 'Albums',
    description: 'Explore full albums',
    icon: 'album',
    path: '/albums',
  },
  {
    label: 'Artists',
    description: 'Find artists you love',
    icon: 'user',
    path: '/artists',
  },
  {
    label: 'Discover',
    description: 'Find your next favorite',
    icon: 'search',
    path: '/discover',
  },
];

function QuickAccessSection() {
  const navigate = useNavigate();

  return (
    <section
      className="home-quick-access"
      aria-labelledby="quick-access-title"
    >
      <div className="home-section-heading">
        <div>
          <p className="home-section-kicker">Your space</p>
          <h2 id="quick-access-title">Pick up where you belong</h2>
        </div>
      </div>

      <div className="home-quick-grid">
        {QUICK_LINKS.map((item) => (
          <button
            className="home-quick-card"
            type="button"
            key={item.path}
            onClick={() => navigate(item.path)}
            aria-label={`${item.label}: ${item.description}`}
          >
            <span className="home-quick-icon" aria-hidden="true">
              <Icon name={item.icon} />
            </span>

            <span className="home-quick-copy">
              <strong>{item.label}</strong>
              <small>{item.description}</small>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

export default QuickAccessSection;
