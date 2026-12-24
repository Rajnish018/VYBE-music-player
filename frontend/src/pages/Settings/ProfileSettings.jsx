import { useState } from 'react';
import { useFeedback } from '../../components/FeedbackProvider';

const CACHE_KEYS = [
  'music-player-playback-state',
  'music-player-track-id',
  'aura_yt_embed_ids',
  'aura_yt_embed_global',
];

const SHORTCUTS = [
  { keys: 'Space', label: 'Play or pause the active track' },
  { keys: '←', label: 'Seek backward 5 seconds' },
  { keys: '→', label: 'Seek forward 5 seconds' },
];

function getInitials(email = '') {
  const local = String(email || '').split('@')[0] || 'U';
  const parts = local.split(/[._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return local.slice(0, 2).toUpperCase();
}

function ProfileSettings({ user }) {
  const { showToast } = useFeedback();
  const [cacheCleared, setCacheCleared] = useState(false);

  const email = user?.email || '';
  const role = (user?.role || 'USER').toUpperCase();
  const roleStyles = {
    ADMIN: 'admin',
    USER: 'user',
    OWNER: 'owner',
  };
  const roleClass = roleStyles[role] || 'default';

  function handleClearCache() {
    try {
      CACHE_KEYS.forEach((key) => {
        window.localStorage.removeItem(key);
        window.sessionStorage.removeItem(key);
      });
      setCacheCleared(true);
      showToast('Local playback cache cleared.', { type: 'success' });
      window.setTimeout(() => setCacheCleared(false), 3000);
    } catch {
      showToast('Could not access local storage on this browser.', 'error');
    }
  }

  return (
    <>
      <section className="settings-card">
        <div className="settings-card-heading">
          <h2>Profile</h2>
          <p>Account details and local device storage.</p>
        </div>

        <div className="settings-rows">
          <div className="settings-profile-summary">
            <div className="settings-avatar" aria-hidden="true">
              {getInitials(email)}
            </div>
            <div className="settings-profile-copy">
              <strong>{email || 'Signed in listener'}</strong>
              <span>Role: {role}</span>
            </div>
            <span className={`role-badge ${roleClass}`}>{role}</span>
          </div>

          <div className="settings-row">
            <div>
              <strong>Clear local playback cache</strong>
              <span>Resets saved playback timestamps and cached YouTube fallback IDs on this device.</span>
            </div>

            <button
              type="button"
              className="settings-secondary-btn"
              onClick={handleClearCache}
            >
              {cacheCleared ? 'Cleared' : 'Clear cache'}
            </button>
          </div>
        </div>
      </section>

      <section className="settings-card">
        <div className="settings-card-heading">
          <h2>Keyboard shortcuts</h2>
          <p>Quick controls while listening on desktop.</p>
        </div>

        <div className="settings-shortcuts-list">
          {SHORTCUTS.map((shortcut) => (
            <div className="settings-shortcut-row" key={shortcut.keys}>
              <span>{shortcut.label}</span>
              <kbd>{shortcut.keys}</kbd>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

export default ProfileSettings;
