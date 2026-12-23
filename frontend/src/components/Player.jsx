import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Icon from './Icons';
import CoverImage from './CoverImage';
import { useFeedback } from './FeedbackProvider';
import { playlistsApi } from '../api';
import { useAppStore } from '../store/appStore';
import { buildAlbumRoute, getAlbumArtistId } from '../utils/album';
import { formatTime } from '../utils/track';

import './Player.css';

function Player({
  activeTrack,
  activeIndex,
  queue = [],
  isPlaying,
  isLoading,
  playbackError,
  onDismissError,
  progressMax,
  progressValue,
  volume,

  onPlayTrackAt,
  onTogglePlayback,
  onSeek,
  onVolumeChange,

  onNextTrack,
  onPreviousTrack,
  onToggleShuffle,
  onCycleRepeat,

  shuffle = false,
  repeat = 'off',
  playbackQuality = 'auto',
  onPlaybackQualityChange,
  availableAudioQualities = [],
  isHlsAvailable = false,
  isLiveStream = false,
  isYoutubeEmbedActive = false,
  isYoutubeEmbedExpanded = false,
  onToggleYoutubeEmbed,
  onCloseYoutubeEmbed,
  qualityFallbackMessage = 'Standard stream',

  token,
  favoriteIds = new Set(),
  onToggleFavorite,
  onSaveYouTube,
  onRemoveFromQueue,
  onClearQueue,
}) {
  const navigate = useNavigate();
  const { showToast } = useFeedback();
  const playlists = useAppStore((state) => state.playlists);
  const playlistsLoading = useAppStore((state) => state.playlistsLoading);
  const playlistsError = useAppStore((state) => state.playlistsError);
  const loadPlaylists = useAppStore((state) => state.loadPlaylists);
  /* =========================================================
     PREVIOUS TRACK
     ========================================================= */

  const handlePrevious = () => {
    if (typeof onPreviousTrack === 'function') {
      onPreviousTrack();
      return;
    }

    if (typeof onPlayTrackAt === 'function') {
      onPlayTrackAt(activeIndex - 1);
    }
  };

  /* =========================================================
     NEXT TRACK
     ========================================================= */

  const handleNext = () => {
    if (typeof onNextTrack === 'function') {
      onNextTrack();
      return;
    }

    if (typeof onPlayTrackAt === 'function') {
      onPlayTrackAt(activeIndex + 1);
    }
  };

  /* =========================================================
     SHUFFLE
     ========================================================= */

  const handleShuffle = () => {
    if (typeof onToggleShuffle === 'function') {
      onToggleShuffle();
    }
  };

  /* =========================================================
     REPEAT
     ========================================================= */

  const handleRepeat = () => {
    if (typeof onCycleRepeat === 'function') {
      onCycleRepeat();
    }
  };

  /* =========================================================
     VOLUME
     ========================================================= */

  const [queueOpen, setQueueOpen] = useState(false);
  const [playlistMenuOpen, setPlaylistMenuOpen] = useState(false);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [addingPlaylistId, setAddingPlaylistId] = useState(null);
  const [youtubeTrackMap, setYoutubeTrackMap] = useState(() => new Map());
  const playlistAnchorRef = useRef(null);
  const playlistPopoverRef = useRef(null);
  const lastNonZeroVolumeRef = useRef(0.8);

  const isDbUuid = (value) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      String(value || ''),
    );
  const isYoutubeSearchTrack =
    activeTrack?.source === 'youtube' &&
    Boolean(activeTrack?.youtubeId) &&
    !isDbUuid(activeTrack?.id);
  const mappedYoutubeTrackId = isYoutubeSearchTrack
    ? youtubeTrackMap.get(activeTrack.id)
    : null;
  const effectiveTrackId = mappedYoutubeTrackId || activeTrack?.id || null;
  const isCurrentFavorite = Boolean(
    effectiveTrackId &&
      favoriteIds instanceof Set &&
      favoriteIds.has(effectiveTrackId),
  );
  const canNavigateAlbum = Boolean(
    activeTrack?.album &&
      activeTrack.album !== 'Single' &&
      activeTrack.album !== 'YouTube',
  );
  const canNavigateArtist = Boolean(
    activeTrack?.artist &&
      activeTrack.artist !== 'No track selected' &&
      activeTrack.artist !== 'Unknown Artist',
  );

  useEffect(() => {
    const numeric = Number(volume);
    if (Number.isFinite(numeric) && numeric > 0) {
      lastNonZeroVolumeRef.current = numeric;
    }
  }, [volume]);

  useEffect(() => {
    setPlaylistMenuOpen(false);
  }, [activeTrack?.id]);

  useEffect(() => {
    if (!queueOpen && !playlistMenuOpen && !isYoutubeEmbedExpanded) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        if (playlistMenuOpen) setPlaylistMenuOpen(false);
        if (queueOpen) setQueueOpen(false);
        if (isYoutubeEmbedExpanded) onCloseYoutubeEmbed?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [queueOpen, playlistMenuOpen, isYoutubeEmbedExpanded, onCloseYoutubeEmbed]);

  useEffect(() => {
    if (!playlistMenuOpen) return undefined;
    const handlePointerDown = (event) => {
      const target = event.target;
      if (
        playlistAnchorRef.current?.contains(target) ||
        playlistPopoverRef.current?.contains(target)
      ) {
        return;
      }
      setPlaylistMenuOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [playlistMenuOpen]);

  const resolveSavableTrackId = async (track) => {
    if (!track?.id) return null;
    if (track.source === 'youtube' && track.youtubeId && !isDbUuid(track.id)) {
      const cached = youtubeTrackMap.get(track.id);
      if (cached) return cached;
      if (typeof onSaveYouTube !== 'function') {
        throw new Error('Unable to save this YouTube track right now.');
      }
      const result = await onSaveYouTube(track.youtubeId, {
        title: track.title,
        artist: track.artist,
        duration: track.duration,
        thumbnailUrl: track.thumbnailUrl,
      });
      const savedId = result?.track?.id || null;
      if (savedId) {
        setYoutubeTrackMap((current) => {
          const next = new Map(current);
          next.set(track.id, savedId);
          return next;
        });
      }
      return savedId;
    }
    return track.id;
  };

  const handleToggleFavorite = async () => {
    if (!activeTrack?.id || favoriteBusy || typeof onToggleFavorite !== 'function') return;
    setFavoriteBusy(true);
    try {
      const targetId = await resolveSavableTrackId(activeTrack);
      if (!targetId) {
        throw new Error('Unable to update favorite for this track.');
      }
      await onToggleFavorite(targetId, activeTrack);
    } catch (error) {
      showToast(error?.message || 'Unable to update favorite.', 'error');
    } finally {
      setFavoriteBusy(false);
    }
  };

  const handleTogglePlaylistMenu = () => {
    if (!activeTrack?.id) return;
    const next = !playlistMenuOpen;
    setPlaylistMenuOpen(next);
    if (next) {
      setQueueOpen(false);
      if (isYoutubeEmbedExpanded) onCloseYoutubeEmbed?.();
      loadPlaylists?.();
    }
  };

  const handleAddToPlaylist = async (playlist) => {
    if (!playlist?.id || !activeTrack?.id || addingPlaylistId) return;
    setAddingPlaylistId(playlist.id);
    try {
      const targetId = await resolveSavableTrackId(activeTrack);
      if (!targetId) {
        throw new Error('Unable to prepare this track for your playlist.');
      }
      await playlistsApi.addTrack(playlist.id, targetId, token);
      loadPlaylists?.({ force: true });
      showToast(`Added to ${playlist.name}.`, 'success');
      setPlaylistMenuOpen(false);
    } catch (error) {
      showToast(error?.message || 'Unable to add track to playlist.', 'error');
    } finally {
      setAddingPlaylistId(null);
    }
  };

  const handleOpenAlbum = () => {
    if (!canNavigateAlbum) return;
    const explicitAlbumArtist = String(
      activeTrack.albumRecord?.albumArtist || activeTrack.albumArtist || '',
    ).trim();
    const resolvedAlbumId = activeTrack.albumId || activeTrack.albumRecord?.id || '';
    const artistId = explicitAlbumArtist
      ? (getAlbumArtistId(activeTrack) || activeTrack.artistId || (Array.isArray(activeTrack.artists) ? (activeTrack.artists[0]?.artistId || '') : ''))
      : '';
    navigate(
      buildAlbumRoute(
        activeTrack.album,
        artistId,
        resolvedAlbumId,
      ),
      {
        state: {
          albumId: resolvedAlbumId,
          albumArtist: explicitAlbumArtist,
          artistId,
          releaseYear: activeTrack.releaseYear || activeTrack.albumRecord?.releaseYear || null,
        },
      },
    );
  };

  const handleOpenArtist = () => {
    if (!canNavigateArtist) return;
    navigate(`/artists/${encodeURIComponent(activeTrack.artist)}`);
  };

  const handleVolumeChange = (event) => {
    const value = Number(event.target.value);

    if (!Number.isFinite(value)) {
      return;
    }

    if (typeof onVolumeChange === 'function') {
      onVolumeChange(value);
    }
  };

  const handleToggleMute = () => {
    if (typeof onVolumeChange !== 'function') return;
    if (safeVolume > 0) {
      lastNonZeroVolumeRef.current = safeVolume;
      onVolumeChange(0);
    } else {
      onVolumeChange(lastNonZeroVolumeRef.current || 0.8);
    }
  };

  /* =========================================================
     REPEAT LABEL
     ========================================================= */

  const repeatLabel =
    repeat === 'one'
      ? 'Repeat one'
      : repeat === 'all'
        ? 'Repeat all'
        : 'Repeat off';

  /* =========================================================
     SAFE VALUES
     ========================================================= */

  const safeVolume = Number.isFinite(Number(volume))
    ? Math.min(1, Math.max(0, Number(volume)))
    : 0;

  const safeProgress = Number.isFinite(Number(progressValue))
    ? Math.max(0, Number(progressValue))
    : 0;

  const safeMax = Number.isFinite(Number(progressMax))
    ? Math.max(0, Number(progressMax))
    : 0;

  /* =========================================================
     SLIDER VALUES
     ========================================================= */

  const volumePercent = `${safeVolume * 100}%`;

  const progressPercent =
    safeMax > 0
      ? `${Math.min(
        100,
        Math.max(
          0,
          (safeProgress / safeMax) * 100,
        ),
      )}%`
      : '0%';

  const safeProgressValue =
    safeMax > 0
      ? Math.min(safeProgress, safeMax)
      : 0;

  return (
    <footer
      className={`player ${isPlaying ? 'player-playing' : ''
        }`}
    >
      {/* =====================================================
          LEFT — NOW PLAYING
          ===================================================== */}

      <div className="now-playing">
        <div
          className={`player-cover ${isPlaying
              ? 'player-cover-playing'
              : ''
            }`}
        >
          <CoverImage
            src={activeTrack?.thumbnailUrl}
            token={token}
          />
        </div>

        <div className="track-info">
          {canNavigateAlbum ? (
            <button
              key={activeTrack?.id || 'empty'}
              type="button"
              className="track-title track-link-btn"
              title={`Open album: ${activeTrack.album}`}
              onClick={handleOpenAlbum}
            >
              {activeTrack?.title || 'Nothing playing'}
            </button>
          ) : (
            <strong
              key={activeTrack?.id || 'empty'}
              className="track-title"
              title={activeTrack?.title || 'Nothing playing'}
            >
              {activeTrack?.title || 'Nothing playing'}
            </strong>
          )}

          {canNavigateArtist ? (
            <button
              key={`${activeTrack?.id || 'empty'}-artist`}
              type="button"
              className="track-artist track-link-btn"
              title={`View artist: ${activeTrack.artist}`}
              onClick={handleOpenArtist}
            >
              {activeTrack.artist}
            </button>
          ) : (
            <span
              key={`${activeTrack?.id || 'empty'}-artist`}
              className="track-artist"
              title={activeTrack?.artist || 'No track selected'}
            >
              {activeTrack?.artist || 'No track selected'}
            </span>
          )}
        </div>

        {activeTrack?.id ? (
          <div className="now-playing-actions" ref={playlistAnchorRef}>
            <button
              type="button"
              className={`player-button player-fav-btn ${isCurrentFavorite ? 'active' : ''}`}
              aria-label={isCurrentFavorite ? 'Remove from favorites' : 'Add to favorites'}
              aria-pressed={isCurrentFavorite}
              title={isCurrentFavorite ? 'Remove from favorites' : 'Add to favorites'}
              disabled={favoriteBusy || typeof onToggleFavorite !== 'function'}
              onClick={handleToggleFavorite}
            >
              <Icon name={favoriteBusy ? 'loader' : 'heart'} />
            </button>

            <button
              type="button"
              className={`player-button player-playlist-btn ${playlistMenuOpen ? 'player-option-active' : ''}`}
              aria-label="Add to playlist"
              aria-expanded={playlistMenuOpen}
              aria-haspopup="menu"
              title="Add to playlist"
              onClick={handleTogglePlaylistMenu}
            >
              <Icon name="plus" />
            </button>
          </div>
        ) : null}
      </div>

      {/* =====================================================
          CENTER — PLAYER CONTROLS
          ===================================================== */}

      <div className="transport">

        {/* ===================================================
            TRANSPORT BUTTONS
            =================================================== */}

        <div className="transport-buttons">

          {/* SHUFFLE */}

          <button
            type="button"
            onClick={handleShuffle}
            aria-label={
              shuffle
                ? 'Disable shuffle'
                : 'Enable shuffle'
            }
            aria-pressed={shuffle}
            className={`player-button ${shuffle
                ? 'player-option-active'
                : ''
              }`}
            title={
              shuffle
                ? 'Shuffle on'
                : 'Shuffle off'
            }
          >
            <Icon name="shuffle" />
          </button>

          {/* PREVIOUS */}

          <button
            type="button"
            onClick={handlePrevious}
            aria-label="Previous track"
            className="player-button"
            title="Previous track"
          >
            <Icon name="previous" />
          </button>

          {/* =================================================
              PLAY / PAUSE

              IMPORTANT:
              Do NOT replace this icon with a loader while
              audio is loading.

              The audio can be loading while the user's
              intended state is still Play or Pause.
              ================================================= */}

          <button
            className={`primary-control ${isPlaying
                ? 'primary-control-playing'
                : ''
              }`}
            type="button"
            onClick={onTogglePlayback}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            title={isPlaying ? 'Pause' : 'Play'}
          >
            <Icon
              name={isPlaying ? 'pause' : 'play'}
            />
          </button>

          {/* NEXT */}

          <button
            type="button"
            onClick={handleNext}
            aria-label="Next track"
            className="player-button"
            title="Next track"
          >
            <Icon name="next" />
          </button>

          {/* REPEAT */}

          <button
            type="button"
            onClick={handleRepeat}
            aria-label={repeatLabel}
            aria-pressed={
              repeat !== 'off'
            }
            className={`player-button ${repeat !== 'off'
                ? 'player-option-active'
                : ''
              }`}
            title={repeatLabel}
          >
            <span className="repeat-control">
              <Icon name="repeat" />

              {repeat === 'one' ? (
                <span className="repeat-state-badge">
                  1
                </span>
              ) : repeat === 'all' ? (
                <span className="repeat-state-badge">
                  ∞
                </span>
              ) : null}
            </span>
          </button>
        </div>

        {/* ===================================================
            PROGRESS
            =================================================== */}

        <div
          className={`progress-row ${isLoading
              ? 'progress-row-loading'
              : ''
            }`}
        >
          <span className="progress-time">
            {isLiveStream ? 'LIVE' : formatTime(safeProgress)}
          </span>

          <div className="progress-track-wrapper">

            {/* =============================================
                LOADING LINE

                This appears on the progress bar instead
                of putting a loader inside the Play button.
                ============================================= */}

            {isLoading ? (
              <span
                className="player-loading-line"
                aria-hidden="true"
              />
            ) : null}

            <input
              className="progress-slider"
              aria-label={isLiveStream ? 'Live stream' : 'Seek'}
              type="range"
              min="0"
              max={isLiveStream ? 1 : safeMax}
              value={isLiveStream ? 1 : safeProgressValue}
              disabled={isLiveStream}
              onChange={(event) => {
                if (isLiveStream) return;
                onSeek?.(event.target.value);
              }}
              style={{
                '--slider-value': isLiveStream
                  ? '100%'
                  : progressPercent,
              }}
            />
          </div>

          <span className="progress-time">
            {isLiveStream ? '—' : formatTime(safeMax)}
          </span>
        </div>

        {/* ===================================================
            PLAYBACK ERROR
            =================================================== */}

        {playbackError ? (
          <div className="player-error-row" role="alert">
            <p className="player-error" title={playbackError}>
              {playbackError}
            </p>
            {typeof onDismissError === 'function' ? (
              <button
                type="button"
                className="player-error-dismiss"
                aria-label="Dismiss playback error"
                onClick={onDismissError}
              >
                ×
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* =====================================================
          RIGHT — VOLUME
          ===================================================== */}

      <div className="player-utility-controls">
        {isHlsAvailable ? (
          <label className="quality-control">
            <span className="quality-control-label">Audio quality</span>
            <select
              aria-label="Audio quality"
              className="quality-select"
              value={playbackQuality}
              onChange={(event) => {
                onPlaybackQualityChange?.(event.target.value);
              }}
            >
              <option value="auto">Auto</option>
              <option value="low" disabled={!availableAudioQualities.includes('low')}>
                Low{availableAudioQualities.includes('low') ? '' : ' (unavailable)'}
              </option>
              <option
                value="standard"
                disabled={!availableAudioQualities.includes('standard')}
              >
                Standard{availableAudioQualities.includes('standard') ? '' : ' (unavailable)'}
              </option>
              <option value="high" disabled={!availableAudioQualities.includes('high')}>
                High{availableAudioQualities.includes('high') ? '' : ' (unavailable)'}
              </option>
              <option
                value="very_high"
                disabled={!availableAudioQualities.includes('very_high')}
              >
                Very High{availableAudioQualities.includes('very_high') ? '' : ' (unavailable)'}
              </option>
            </select>
            <span className="quality-status" aria-live="polite">
              {qualityFallbackMessage}
            </span>
          </label>
        ) : isYoutubeEmbedActive && qualityFallbackMessage ? (
          <button
            type="button"
            className={`player-button player-yt-toggle ${isYoutubeEmbedExpanded ? 'player-option-active' : ''}`}
            aria-expanded={isYoutubeEmbedExpanded}
            aria-label={
              isYoutubeEmbedExpanded
                ? `Minimize ${qualityFallbackMessage}`
                : `Show ${qualityFallbackMessage}`
            }
            title={
              isYoutubeEmbedExpanded
                ? `Minimize ${qualityFallbackMessage}`
                : `${qualityFallbackMessage} — show video`
            }
            onClick={() => {
              if (!isYoutubeEmbedExpanded) {
                if (queueOpen) setQueueOpen(false);
                if (playlistMenuOpen) setPlaylistMenuOpen(false);
              }
              onToggleYoutubeEmbed?.();
            }}
          >
            <Icon name="youtube" />
          </button>
        ) : qualityFallbackMessage && qualityFallbackMessage !== 'Standard stream' ? (
          <span className="quality-status player-source-tag" aria-live="polite">
            {qualityFallbackMessage}
          </span>
        ) : null}

        <button
          type="button"
          className={`player-button player-queue-toggle ${queueOpen ? 'player-option-active' : ''}`}
          aria-label={queueOpen ? 'Close queue' : 'Open queue'}
          aria-expanded={queueOpen}
          title={queueOpen ? 'Close queue' : `Queue (${Array.isArray(queue) ? queue.length : 0})`}
          onClick={() => {
            const next = !queueOpen;
            setQueueOpen(next);
            if (next) {
              setPlaylistMenuOpen(false);
              if (isYoutubeEmbedExpanded) {
                onCloseYoutubeEmbed?.();
              }
            }
          }}
        >
          <Icon name="playlist" />
        </button>

        <div className="volume-control">
          <button
            type="button"
            className="volume-icon volume-toggle-btn"
            onClick={handleToggleMute}
            aria-label={safeVolume === 0 ? 'Unmute' : 'Mute'}
            title={safeVolume === 0 ? 'Unmute' : 'Mute'}
          >
            <Icon
              name={safeVolume === 0 ? 'mute' : 'volume'}
            />
          </button>

          <input
            className="volume-slider"
            aria-label="Volume"
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={safeVolume}
            onChange={handleVolumeChange}
            style={{
              '--slider-value': volumePercent,
            }}
          />

          <span className="volume-value">
            {Math.round(safeVolume * 100)}%
          </span>
        </div>
      </div>

      {playlistMenuOpen && activeTrack?.id ? (
        <aside
          ref={playlistPopoverRef}
          className="player-playlist-popover"
          aria-label="Add to playlist"
          role="menu"
        >
          <div className="player-playlist-header">
            <strong>Add to playlist</strong>
            <button
              type="button"
              className="player-queue-close"
              aria-label="Close playlist menu"
              onClick={() => setPlaylistMenuOpen(false)}
            >
              ×
            </button>
          </div>
          <div className="player-playlist-list">
            {playlistsLoading && (!Array.isArray(playlists) || playlists.length === 0) ? (
              <p className="player-playlist-status">Loading playlists...</p>
            ) : playlistsError && (!Array.isArray(playlists) || playlists.length === 0) ? (
              <p className="player-playlist-status">{playlistsError}</p>
            ) : Array.isArray(playlists) && playlists.length > 0 ? (
              playlists.map((playlist) => (
                <button
                  key={playlist.id}
                  type="button"
                  role="menuitem"
                  className="player-playlist-item"
                  disabled={Boolean(addingPlaylistId)}
                  onClick={() => handleAddToPlaylist(playlist)}
                >
                  <span className="player-playlist-item-name">{playlist.name}</span>
                  <small className="player-playlist-item-meta">
                    {addingPlaylistId === playlist.id
                      ? 'Adding...'
                      : `${playlist.trackCount ?? playlist.tracks?.length ?? 0} tracks`}
                  </small>
                </button>
              ))
            ) : (
              <button
                type="button"
                className="player-playlist-empty-btn"
                onClick={() => {
                  setPlaylistMenuOpen(false);
                  navigate('/playlists');
                }}
              >
                No playlists yet — open Playlists to create one
              </button>
            )}
          </div>
        </aside>
      ) : null}

      {queueOpen ? (
        <aside className="player-queue-drawer" aria-label="Up next queue">
          <div className="player-queue-header">
            <div>
              <strong>Queue</strong>
              <span>
                {Array.isArray(queue)
                  ? `${queue.length} ${queue.length === 1 ? 'track' : 'tracks'}`
                  : '0 tracks'}
              </span>
            </div>
            <div className="player-queue-header-actions">
              {Array.isArray(queue) && queue.length > 1 && typeof onClearQueue === 'function' ? (
                <button
                  type="button"
                  className="player-queue-clear"
                  onClick={() => onClearQueue()}
                  title="Clear upcoming tracks"
                >
                  Clear
                </button>
              ) : null}
              <button
                type="button"
                className="player-queue-close"
                aria-label="Close queue"
                onClick={() => setQueueOpen(false)}
              >
                ×
              </button>
            </div>
          </div>
          <div className="player-queue-list">
            {Array.isArray(queue) && queue.length > 0 ? (
              queue.map((track, index) => {
                const isCurrent = index === activeIndex || String(track?.id) === String(activeTrack?.id);
                return (
                  <div
                    key={`${track?.id || 'q'}-${index}`}
                    className={`player-queue-item ${isCurrent ? 'active' : ''}`}
                  >
                    <button
                      type="button"
                      className="player-queue-item-play"
                      onClick={() => {
                        onPlayTrackAt?.(index);
                      }}
                    >
                      <span className="player-queue-index">
                        {isCurrent && isPlaying ? '▶' : index + 1}
                      </span>
                      <span className="player-queue-copy">
                        <strong>{track?.title || 'Untitled track'}</strong>
                        <small>{track?.artist || 'Unknown artist'}</small>
                      </span>
                      <span className="player-queue-duration">
                        {track?.source === 'youtube' && !track?.duration
                          ? 'LIVE'
                          : formatTime(track?.duration)}
                      </span>
                    </button>
                    {typeof onRemoveFromQueue === 'function' ? (
                      <button
                        type="button"
                        className="player-queue-remove"
                        aria-label={`Remove ${track?.title || 'track'} from queue`}
                        title="Remove from queue"
                        onClick={(event) => {
                          event.stopPropagation();
                          onRemoveFromQueue(index);
                        }}
                      >
                        ×
                      </button>
                    ) : null}
                  </div>
                );
              })
            ) : (
              <p className="player-queue-empty">Your queue is empty.</p>
            )}
          </div>
        </aside>
      ) : null}
    </footer>
  );
}

export default Player;