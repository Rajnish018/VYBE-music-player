import { useNavigate } from 'react-router-dom';
import Icon from './Icons';

const QUICK_LINKS = [
  {
    key: 'favorites',
    label: 'Liked songs',
    icon: 'heart',
    path: '/favorites',
  },
  {
    key: 'playlists',
    label: 'Playlists',
    icon: 'playlist',
    path: '/playlists',
  },
  {
    key: 'library',
    label: 'Your library',
    icon: 'library',
    path: '/library',
  },
  {
    key: 'albums',
    label: 'Albums',
    icon: 'album',
    path: '/albums',
  },
  {
    key: 'artists',
    label: 'Artists',
    icon: 'user',
    path: '/artists',
  },
  {
    key: 'discover',
    label: 'Discover',
    icon: 'search',
    path: '/discover',
  },
];

function QuickAccessSection({ favoriteCount = 0, libraryCount = 0 }) {
  const navigate = useNavigate();

  const getMeta = (key) => {
    if (key === 'favorites' && favoriteCount > 0) {
      return `${favoriteCount} ${favoriteCount === 1 ? 'song' : 'songs'}`;
    }
    if (key === 'library' && libraryCount > 0) {
      return `${libraryCount} saved`;
    }
    return '';
  };

  return (
    <nav className="home-quick-strip" aria-label="Quick navigation">
      <div className="home-quick-grid">
        {QUICK_LINKS.map((item) => {
          const meta = getMeta(item.key);
          return (
            <button
              className="home-quick-card"
              type="button"
              key={item.path}
              onClick={() => navigate(item.path)}
            >
              <span className="home-quick-icon" aria-hidden="true">
                <Icon name={item.icon} />
              </span>

              <span className="home-quick-copy">
                <strong>{item.label}</strong>
                {meta ? <small>{meta}</small> : null}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

export default QuickAccessSection;
