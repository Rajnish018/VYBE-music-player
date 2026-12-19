import { useState } from 'react';
import { Trash2, LoaderCircle, Radio } from 'lucide-react';
import Icon from './Icons';
import CoverImage from './CoverImage';
import { formatTime } from '../utils/track';

function TrackList({
  tracks = [],
  queueTracks,
  activeTrack,
  isPlaying,
  favoriteIds = new Set(),
  onSelectTrack,
  onToggleFavorite,
  onSaveToLibrary,
  onSaveYouTube,
  onRemoveTrack,
  onFindSimilar,
  removingTrackId = null,
  showDelete = false,
  token,
  emptyTitle = 'No tracks',
  emptyCopy = 'There are no tracks to display.',
  showSource = false,
  showReasons = false,
}) {
  const [savingTrackId, setSavingTrackId] = useState(null);
  const [savedTrackIds, setSavedTrackIds] = useState(() => new Set());
  const [youtubeFavoriteTrackIds, setYoutubeFavoriteTrackIds] = useState(() => new Map());

  const handleSelectTrack = (trackId) => {
    if (typeof onSelectTrack !== 'function') return;
    onSelectTrack(trackId, queueTracks || tracks);
  };

  const handleToggleFavorite = async (event, track) => {
    event.stopPropagation();
    if (typeof onToggleFavorite !== 'function' || !track?.id) return;

    // Search-only YouTube IDs are not database Track IDs. Save first so the
    // favorite points at the MEGA-backed library record shared by all clients.
    if (track.source === 'youtube' && track.youtubeId) {
      if (typeof onSaveYouTube !== 'function') return;
      const savedTrackId = youtubeFavoriteTrackIds.get(track.id);
      if (savedTrackId) {
        await onToggleFavorite(savedTrackId);
        setYoutubeFavoriteTrackIds((current) => {
          const next = new Map(current);
          next.delete(track.id);
          return next;
        });
        return;
      }
      setSavingTrackId(track.id);
      try {
        const result = await onSaveYouTube(track.youtubeId);
        if (result?.track?.id) {
          await onToggleFavorite(result.track.id);
          setYoutubeFavoriteTrackIds((current) => new Map(current).set(track.id, result.track.id));
          setSavedTrackIds((current) => new Set(current).add(track.id));
        }
      } catch (error) {
        console.error('[TrackList] YouTube favorite failed:', error);
      } finally {
        setSavingTrackId(null);
      }
      return;
    }

    onToggleFavorite(track.id);
  };

  const handleRemoveTrack = (event, track) => {
    event.stopPropagation();
    if (typeof onRemoveTrack !== 'function' || !track?.id) return;
    onRemoveTrack(track);
  };

  const handleSaveToLibrary = async (event, track) => {
    event.stopPropagation();
    const trackId = track?.id;
    const isYouTube = track?.source === 'youtube' && Boolean(track?.youtubeId);

    if (!trackId || savingTrackId === trackId || savedTrackIds.has(trackId)) return;
    if (isYouTube && typeof onSaveYouTube !== 'function') return;
    if (!isYouTube && typeof onSaveToLibrary !== 'function') return;

    setSavingTrackId(trackId);
    try {
      if (isYouTube) await onSaveYouTube(track.youtubeId);
      else await onSaveToLibrary(trackId);

      setSavedTrackIds((current) => {
        const next = new Set(current);
        next.add(trackId);
        return next;
      });
    } catch (error) {
      console.error('[TrackList] Save failed:', error);
    } finally {
      setSavingTrackId(null);
    }
  };

  return (
    <section className="track-list" aria-label="Track list">
      {tracks.map((track, index) => {
        const isActive = String(activeTrack?.id) === String(track?.id);
        const isCurrentlyPlaying = isActive && isPlaying;
        const canFavorite = track.playable !== false;
        const isYouTube = track.source === 'youtube' && Boolean(track.youtubeId);
        const canSave = track.playable !== false && (
          isYouTube
            ? typeof onSaveYouTube === 'function'
            : typeof onSaveToLibrary === 'function'
        );
        const isSaving = savingTrackId === track.id;
        const isSaved = savedTrackIds.has(track.id);
        const isFavorite = favoriteIds.has(track.id) || youtubeFavoriteTrackIds.has(track.id);
        const isRemoving = String(removingTrackId) === String(track.id);

        return (
          <article
            className={['track-row', isActive ? 'active' : '', isCurrentlyPlaying ? 'playing' : ''].filter(Boolean).join(' ')}
            key={`${track.id}-${index}`}
            role="button"
            tabIndex={0}
            onClick={() => handleSelectTrack(track.id)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                handleSelectTrack(track.id);
              }
            }}
          >
            <span className="track-index" aria-hidden="true">
              {isCurrentlyPlaying ? (
                <span className="playing-bars"><i /><i /><i /></span>
              ) : String(index + 1).padStart(2, '0')}
            </span>

            <div className="track-cover-wrap">
              <CoverImage className="track-cover" src={track.thumbnailUrl} token={token} />
              {isCurrentlyPlaying ? (
                <span className="track-cover-overlay" aria-hidden="true">
                  <span className="playing-dot" />
                </span>
              ) : null}
            </div>

            <span className="track-meta">
              <strong title={track.title}>{track.title}</strong>
              <small title={track.artist}>{track.artist}</small>
              {showSource && track.source ? (
                <span className="track-source-badge">
                  {track.source === 'youtube' ? 'YouTube' : track.source}
                </span>
              ) : null}
              {showReasons && track.reason ? (
                <span className="track-reason-badge" title={track.reason}>
                  {track.reason}
                </span>
              ) : null}
            </span>

            <span className="track-album" title={track.album || 'Single'}>
              {track.album || 'Single'}
            </span>

            <span className="track-duration">{formatTime(track.duration)}</span>

            <span className="track-actions" onClick={(event) => event.stopPropagation()}>
              {typeof onFindSimilar === 'function' && !isYouTube && track.playable !== false ? (
                <button
                  className="track-action similar"
                  type="button"
                  aria-label={`Find tracks similar to ${track.title || 'this track'}`}
                  title="More like this"
                  onClick={(event) => {
                    event.stopPropagation();
                    onFindSimilar(track);
                  }}
                >
                  <Radio size={16} />
                </button>
              ) : null}

              {canSave ? (
                <button
                  className={['track-action', 'save', isSaved ? 'active' : ''].filter(Boolean).join(' ')}
                  type="button"
                  disabled={isSaving || isSaved}
                  aria-label={isSaved ? 'Saved to library' : isYouTube ? 'Save to MEGA' : 'Save to library'}
                  title={isSaved ? 'Saved to library' : isYouTube ? 'Save to MEGA' : 'Save to library'}
                  onClick={(event) => handleSaveToLibrary(event, track)}
                >
                  <Icon name={isSaving ? 'loader' : 'download'} />
                </button>
              ) : null}

              {canFavorite ? (
                <button
                className={['track-action', 'favorite', isFavorite ? 'active' : ''].filter(Boolean).join(' ')}
                  type="button"
                disabled={isSaving}
                aria-label={isFavorite ? 'Remove from favorites' : isYouTube ? 'Save to MEGA and add to favorites' : 'Add to favorites'}
                title={isFavorite ? 'Remove from favorites' : isYouTube ? 'Save to MEGA and add to favorites' : 'Add to favorites'}
                onClick={(event) => handleToggleFavorite(event, track)}
                >
                  <Icon name="heart" />
                </button>
              ) : track.sourceUrl ? (
                <a
                  className="track-action external"
                  href={track.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Open source"
                  title="Open source"
                  onClick={(event) => event.stopPropagation()}
                >
                  <Icon name="external" />
                </a>
              ) : null}

              {showDelete && typeof onRemoveTrack === 'function' ? (
                <button
                  className="track-action delete"
                  type="button"
                  disabled={isRemoving}
                  aria-label={`Remove ${track.title || 'song'} from playlist`}
                  title="Remove from playlist"
                  onClick={(event) => handleRemoveTrack(event, track)}
                >
                  {isRemoving ? <LoaderCircle className="track-action-spinner" size={16} /> : <Trash2 size={16} />}
                </button>
              ) : null}
            </span>
          </article>
        );
      })}

      {tracks.length === 0 ? (
        <div className="empty-state"><h3>{emptyTitle}</h3><p>{emptyCopy}</p></div>
      ) : null}
    </section>
  );
}

export default TrackList;
