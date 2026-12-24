import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Plus,
  Music2,
  ListMusic,
  Search,
  X,
  LoaderCircle,
} from 'lucide-react';

import { playlistsApi } from '../../api';
import CoverImage from '../../components/CoverImage';
import { useAppStore } from '../../store/appStore';
import './Playlists.css';

function getPlaylistId(playlist) {
  return playlist?.id ?? playlist?.playlistId;
}

function getPlaylistName(playlist) {
  return playlist?.name ?? playlist?.title ?? 'Untitled playlist';
}

function getPlaylistTracks(playlist) {
  const entries =
    playlist?.tracks ??
    playlist?.playlistTracks ??
    playlist?.songs ??
    playlist?.items ??
    [];

  if (!Array.isArray(entries)) return [];

  return entries
    .map((entry) => entry?.track ?? entry?.musicFile?.track ?? entry?.song ?? entry)
    .filter((track) => track && typeof track === 'object');
}

function getTrackThumbnailUrl(track) {
  if (!track || typeof track !== 'object') return '';

  const candidates = [
    track.thumbnailUrl,
    track.coverUrl,
    track.artworkUrl,
    track.imageUrl,
    track.cover,
    track.artwork,
    track.album?.thumbnailUrl,
    track.album?.coverUrl,
    track.album?.imageUrl,
    track.album?.artworkUrl,
    track.album?.cover,
    track.album?.artwork,
    track.metadata?.thumbnailUrl,
    track.metadata?.coverUrl,
  ];

  return candidates.find((value) => typeof value === 'string' && value.trim())?.trim() ?? '';
}

function unwrapPlaylist(data) {
  return data?.playlist ?? data?.data?.playlist ?? data?.data ?? data;
}

function PlaylistCover({ track, token, className = '' }) {
  const src = getTrackThumbnailUrl(track);

  return (
    <div className={`playlist-cover ${className}`.trim()}>
      {src ? (
        <CoverImage src={src} token={token} className="playlist-cover-image" />
      ) : (
        <Music2 size={25} />
      )}
    </div>
  );
}

function PlaylistCoverGrid({ playlist, token }) {
  const tracks = getPlaylistTracks(playlist)
    .filter((track) => Boolean(getTrackThumbnailUrl(track)))
    .slice(0, 4);

  if (!tracks.length) {
    return (
      <div className="playlist-cover-grid playlist-cover-grid-empty">
        <ListMusic size={38} />
      </div>
    );
  }

  if (tracks.length < 4) {
    return (
      <div className="playlist-cover-grid playlist-cover-grid-single">
        <PlaylistCover track={tracks[0]} token={token} className="playlist-cover-single" />
      </div>
    );
  }

  return (
    <div className="playlist-cover-grid">
      {tracks.map((track, index) => (
        <PlaylistCover
          key={`${track.id ?? track.title ?? 'cover'}-${index}`}
          track={track}
          token={token}
        />
      ))}
    </div>
  );
}

function CreatePlaylistModal({ token, onClose, onCreated }) {
  const upsertPlaylist = useAppStore((state) => state.upsertPlaylist);
  const loadPlaylists = useAppStore((state) => state.loadPlaylists);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submittingRef = useRef(false);

  async function handleSubmit(event) {
    event.preventDefault();
    if (submittingRef.current) return;

    const cleanName = name.trim();
    if (!cleanName) {
      setError('Enter a playlist name.');
      return;
    }

    submittingRef.current = true;
    setSaving(true);
    setError('');

    try {
      const response = await playlistsApi.create(
        {
          name: cleanName,
          description: description.trim() || undefined,
        },
        token,
      );

      const created = unwrapPlaylist(response);
      if (getPlaylistId(created) != null) {
        upsertPlaylist(created);
      } else {
        await loadPlaylists({ force: true });
      }

      onCreated(created);
    } catch (err) {
      setError(err?.message || 'Unable to create playlist.');
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div
      className="playlist-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <section
        className="playlist-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-playlist-title"
      >
        <div className="playlist-modal-header">
          <div>
            <span className="playlists-eyebrow">MAKE IT YOURS</span>
            <h2 id="create-playlist-title">Create a playlist</h2>
          </div>
          <button
            type="button"
            className="playlist-icon-button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close dialog"
          >
            <X size={20} />
          </button>
        </div>

        {error ? <div className="playlist-notice playlist-notice-error" role="alert">{error}</div> : null}

        <form onSubmit={handleSubmit}>
          <label className="playlist-form-label">
            Playlist name
            <input
              autoFocus
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Late night vibes"
              required
            />
          </label>

          <label className="playlist-form-label">
            Description <span>Optional</span>
            <textarea
              maxLength={500}
              rows={3}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="What is this playlist about?"
            />
          </label>

          <div className="playlist-modal-actions">
            <button
              type="button"
              className="playlist-secondary-button"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="playlist-primary-button"
              disabled={saving || !name.trim()}
            >
              {saving ? <LoaderCircle className="playlist-spinner" size={18} /> : <Plus size={18} />}
              {saving ? 'Creating…' : 'Create playlist'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

export default function Playlists({ token }) {
  const navigate = useNavigate();
  const playlists = useAppStore((state) => state.playlists);
  const playlistsLoaded = useAppStore((state) => state.playlistsLoaded);
  const playlistsLoading = useAppStore((state) => state.playlistsLoading);
  const playlistsError = useAppStore((state) => state.playlistsError);
  const loadPlaylists = useAppStore((state) => state.loadPlaylists);

  const [query, setQuery] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [message, setMessage] = useState('');
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    if (!token) return undefined;
    let active = true;

    loadPlaylists().catch((err) => {
      if (active) setLocalError(err?.message || 'Unable to load playlists.');
    });

    return () => {
      active = false;
    };
  }, [token, loadPlaylists]);

  const safePlaylists = Array.isArray(playlists) ? playlists : [];
  const filteredPlaylists = useMemo(() => {
    const search = query.trim().toLowerCase();
    if (!search) return safePlaylists;

    return safePlaylists.filter((playlist) => {
      const trackText = getPlaylistTracks(playlist)
        .flatMap((track) => [track?.title, track?.artist, track?.album])
        .filter(Boolean)
        .join(' ');

      return [
        getPlaylistName(playlist),
        playlist?.description,
        trackText,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(search);
    });
  }, [safePlaylists, query]);

  const loading = (!playlistsLoaded && playlistsLoading) || (!playlistsLoaded && !localError && !playlistsError);

  function handleCreated(created) {
    setShowCreateForm(false);
    setQuery('');
    setMessage('Playlist created successfully.');
    setLocalError('');
    const id = getPlaylistId(created);
    if (id != null) {
      // Keep the user on the all-playlists page; clicking the card opens details.
      setTimeout(() => setMessage(''), 3500);
    }
  }

  return (
    <section className="playlists-page playlists-index-page">
      <header className="playlists-page-header">
        <div>
          <span className="playlists-eyebrow">YOUR MUSIC, YOUR WAY</span>
          <h1>Your Playlists</h1>
          <p>Build collections for every mood and moment.</p>
        </div>
        <button
          type="button"
          className="playlist-primary-button"
          onClick={() => {
            setLocalError('');
            setShowCreateForm(true);
          }}
        >
          <Plus size={19} />
          Create playlist
        </button>
      </header>

      {(localError || playlistsError) ? (
        <div className="playlist-notice playlist-notice-error" role="alert">
          {localError || playlistsError}
          <button type="button" onClick={() => setLocalError('')} aria-label="Dismiss error">
            <X size={16} />
          </button>
        </div>
      ) : null}

      {message ? (
        <div className="playlist-notice playlist-notice-success" role="status">
          {message}
          <button type="button" onClick={() => setMessage('')} aria-label="Dismiss message">
            <X size={16} />
          </button>
        </div>
      ) : null}

      <label className="playlist-search playlist-search-index">
        <Search size={18} />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search playlists by name or description…"
          aria-label="Search playlists"
        />
        {query ? (
          <button type="button" className="playlist-search-clear" onClick={() => setQuery('')} aria-label="Clear search">
            <X size={16} />
          </button>
        ) : null}
      </label>

      <div className="playlist-index-heading">
        <div>
          <h2>All playlists</h2>
          <p>{filteredPlaylists.length} {filteredPlaylists.length === 1 ? 'playlist' : 'playlists'}</p>
        </div>
      </div>

      {loading ? (
        <div className="playlist-loading">
          <LoaderCircle className="playlist-spinner" size={22} />
          Loading playlists…
        </div>
      ) : filteredPlaylists.length === 0 ? (
        <div className="playlist-index-empty">
          <div className="playlist-empty-icon"><ListMusic size={32} /></div>
          <h3>{query ? 'No matching playlists' : 'Your collection starts here'}</h3>
          <p>
            {query
              ? 'Try another search term.'
              : 'Create a playlist and bring your favorite songs together.'}
          </p>
          {!query ? (
            <button type="button" className="playlist-primary-button" onClick={() => setShowCreateForm(true)}>
              <Plus size={17} /> Create your first playlist
            </button>
          ) : null}
        </div>
      ) : (
        <div className="playlist-index-grid">
          {filteredPlaylists.map((playlist) => {
            const id = getPlaylistId(playlist);
            const songCount = Number.isFinite(Number(playlist?.trackCount))
              ? Number(playlist.trackCount)
              : getPlaylistTracks(playlist).length;

            return (
              <button
                type="button"
                className="playlist-index-card"
                key={id}
                onClick={() => navigate(`/playlists/${encodeURIComponent(String(id))}`)}
                disabled={id == null}
              >
                <div className="playlist-index-artwork">
                  <PlaylistCoverGrid playlist={playlist} token={token} />
                  <span className="playlist-index-open">Open playlist&nbsp; ›</span>
                </div>
                <div className="playlist-index-card-info">
                  <span className="playlist-index-card-title">{getPlaylistName(playlist)}</span>
                  <span className="playlist-card-meta">
                    {songCount} {songCount === 1 ? 'song' : 'songs'}
                  </span>
                  {playlist?.description ? (
                    <span className="playlist-index-description">{playlist.description}</span>
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {showCreateForm ? (
        <CreatePlaylistModal
          token={token}
          onClose={() => setShowCreateForm(false)}
          onCreated={handleCreated}
        />
      ) : null}
    </section>
  );
}
