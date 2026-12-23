import { useMemo, useRef, useState } from 'react';
import PageHeader from '../../components/PageHeader';
import './AdminDashboard.css';

const EDITABLE_FIELDS = [
  { key: 'title', label: 'Track title', required: true },
  { key: 'artist', label: 'Artist', required: true },
  { key: 'album', label: 'Album' },
  { key: 'genre', label: 'Genre' },
  { key: 'year', label: 'Release year', type: 'number' },
  { key: 'duration', label: 'Duration (M:SS)', required: true },
];

function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function statusLabel(item) {
  if (item.uploadStatus === 'UPLOADED') return 'Uploaded';
  if (item.uploadStatus === 'UPLOADING') return 'Uploading';
  if (item.uploadStatus === 'FAILED') return 'Failed';
  if (item.uploadStatus === 'DUPLICATE') return 'Duplicate';
  if (item.metadataStatus === 'DETECTING') return 'Detecting metadata';
  if (item.metadataStatus === 'NEEDS_REVIEW') return 'Needs review';
  return 'Ready to upload';
}

function statusClass(item) {
  if (item.uploadStatus === 'UPLOADED') return 'success';
  if (item.uploadStatus === 'UPLOADING') return 'active';
  if (['FAILED', 'DUPLICATE'].includes(item.uploadStatus)) return 'danger';
  if (item.metadataStatus === 'NEEDS_REVIEW') return 'warning';
  if (item.metadataStatus === 'DETECTING') return 'muted';
  return 'success';
}

function SongEditor({ item, onClose, onSave }) {
  const [metadata, setMetadata] = useState({ ...item.metadata });
  const coverInputRef = useRef(null);

  function update(event) {
    const { name, value } = event.target;
    setMetadata((current) => ({ ...current, [name]: value }));
  }

  function chooseCover(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      event.target.value = '';
      return;
    }

    const preview = URL.createObjectURL(file);
    setMetadata((current) => ({
      ...current,
      artworkFile: file,
      thumbnailUrl: preview,
      hasArtwork: true,
      artworkMimeType: file.type,
      artworkSize: file.size,
    }));
  }

  return (
    <div className="bulk-modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        className="bulk-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-editor-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="bulk-editor-heading">
          <div>
            <span className="bulk-eyebrow">SONG DETAILS</span>
            <h2 id="bulk-editor-title">Review metadata</h2>
            <p>{item.file.name}</p>
          </div>
          <button className="bulk-icon-button" type="button" onClick={onClose} aria-label="Close editor">×</button>
        </div>

        <div className="bulk-editor-grid">
          {EDITABLE_FIELDS.map((field) => (
            <label className="bulk-field" key={field.key}>
              <span>{field.label}{field.required ? ' *' : ''}</span>
              <input
                name={field.key}
                type={field.type || 'text'}
                value={metadata[field.key] ?? ''}
                onChange={update}
                required={field.required}
                min={field.type === 'number' ? 1900 : undefined}
                max={field.type === 'number' ? 2100 : undefined}
              />
            </label>
          ))}
        </div>

        <div className="bulk-cover-editor">
          <div className="bulk-cover-preview">
            {metadata.thumbnailUrl
              ? <img src={metadata.thumbnailUrl} alt="Selected song artwork" />
              : <span>♫</span>}
          </div>
          <div>
            <strong>{metadata.hasArtwork ? 'Artwork available' : 'No artwork selected'}</strong>
            <p>Artwork is optional. You can add a custom cover now or later.</p>
            <button type="button" className="bulk-button secondary" onClick={() => coverInputRef.current?.click()}>
              Choose cover
            </button>
            <input
              ref={coverInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              onChange={chooseCover}
            />
          </div>
        </div>

        <div className="bulk-editor-actions">
          <button type="button" className="bulk-button secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="bulk-button primary" onClick={() => onSave(metadata)}>Save details</button>
        </div>
      </section>
    </div>
  );
}

function UploadSongCard({ item, onEdit, onRemove, onUpload }) {
  const busy = item.uploadStatus === 'UPLOADING';
  const uploaded = item.uploadStatus === 'UPLOADED';
  const needsReview = item.metadataStatus === 'NEEDS_REVIEW';
  const canUpload = !busy && !uploaded && !needsReview;

  return (
    <article className="bulk-song-card">
      <div className="bulk-song-art">
        {item.metadata?.thumbnailUrl
          ? <img src={item.metadata.thumbnailUrl} alt="" />
          : <span>♫</span>}
      </div>

      <div className="bulk-song-main">
        <div className="bulk-song-title-row">
          <div className="bulk-song-copy">
            <h3>{item.metadata?.title || item.file.name}</h3>
            <p>{item.metadata?.artist || 'Artist not detected'}{item.metadata?.album ? ` · ${item.metadata.album}` : ''}</p>
          </div>
          <span className={`bulk-status ${statusClass(item)}`}>
            <i />
            {statusLabel(item)}
          </span>
        </div>

        <div className="bulk-song-meta">
          <span>{item.file.name}</span>
          <span>{formatBytes(item.file.size)}</span>
          {item.metadata?.duration && <span>{item.metadata.duration}</span>}
          {item.metadata?.genre && <span>{item.metadata.genre}</span>}
          {!item.metadata?.hasArtwork && <span className="bulk-missing">Artwork not found</span>}
        </div>

        {busy && (
          <div className="bulk-progress-track is-indeterminate" role="progressbar" aria-label="Uploading song">
            <span />
          </div>
        )}

        {item.errors?.length > 0 && !uploaded && (
          <p className={`bulk-error-text ${item.uploadStatus === 'FAILED' ? 'is-failure' : ''}`} role="alert">
            {item.errors[0]}
          </p>
        )}

        <div className="bulk-song-actions">
          <button type="button" className="bulk-button secondary small" onClick={onEdit} disabled={busy}>
            Edit details
          </button>
          <button
            type="button"
            className="bulk-button primary small"
            onClick={onUpload}
            disabled={!canUpload}
          >
            {uploaded ? 'Uploaded' : busy ? 'Uploading…' : item.uploadStatus === 'FAILED' ? 'Retry upload' : 'Upload song'}
          </button>
          {!busy && !uploaded && (
            <button type="button" className="bulk-text-button" onClick={onRemove}>Remove</button>
          )}
        </div>
      </div>
    </article>
  );
}

function AdminDashboard({
  queue = [],
  stats = {},
  uploadingAll = false,
  onSelectFiles,
  onUpdateMetadata,
  onRemove,
  onUploadSong,
  onUploadAll,
  onClearCompleted,
  tracks = [],
}) {
  const inputRef = useRef(null);
  const [editingId, setEditingId] = useState(null);
  const [dragging, setDragging] = useState(false);
  const editingItem = queue.find((item) => item.id === editingId);

  const eligibleCount = useMemo(
    () => queue.filter((item) => (
      item.metadataStatus === 'READY'
      && ['PENDING', 'FAILED'].includes(item.uploadStatus)
    )).length,
    [queue],
  );

  function selectFiles(fileList) {
    onSelectFiles?.(fileList);
    if (inputRef.current) inputRef.current.value = '';
  }

  return (
    <section className="admin-page bulk-admin-page">
      <PageHeader
        eyebrow="ADMINISTRATOR"
        title="Song upload"
        description="Add multiple tracks, review detected metadata, and manage each upload independently."
      />

      <section
        className={`bulk-dropzone ${dragging ? 'is-dragging' : ''}`}
        onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          selectFiles(event.dataTransfer.files);
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept="audio/*,.mp3,.wav,.flac,.m4a,.aac,.ogg,.opus"
          multiple
          hidden
          onChange={(event) => selectFiles(event.target.files)}
        />
        <div className="bulk-drop-icon">♫</div>
        <div className="bulk-drop-copy">
          <h2>Drop your music files here</h2>
          <p>Choose multiple audio files at once. Metadata and embedded artwork will be detected automatically.</p>
          <div className="bulk-supported">MP3 <b>·</b> WAV <b>·</b> FLAC <b>·</b> M4A <b>·</b> AAC <b>·</b> OGG</div>
        </div>
        <button type="button" className="bulk-button primary select-files-button" onClick={() => inputRef.current?.click()}>
          + Select songs
        </button>
      </section>

      <section className="bulk-stat-grid" aria-label="Upload statistics">
        <div className="bulk-stat"><span>In queue</span><strong>{stats.total || 0}</strong></div>
        <div className="bulk-stat"><span>Ready</span><strong>{stats.ready || 0}</strong></div>
        <div className="bulk-stat"><span>Needs review</span><strong>{stats.review || 0}</strong></div>
        <div className="bulk-stat"><span>Uploading</span><strong>{stats.uploading || 0}</strong></div>
        <div className="bulk-stat"><span>Uploaded</span><strong>{stats.uploaded || 0}</strong></div>
      </section>

      <section className="bulk-queue-section">
        <div className="bulk-section-heading">
          <div>
            <span className="bulk-eyebrow">YOUR UPLOADS</span>
            <h2>Song queue <span>{queue.length}</span></h2>
            <p>Review each song before sending it to your MEGA library.</p>
          </div>
          {(stats.uploaded || 0) > 0 && (
            <button type="button" className="bulk-text-button" onClick={onClearCompleted}>Clear uploaded</button>
          )}
        </div>

        {queue.length === 0 ? (
          <div className="bulk-empty-state">
            <div>♫</div>
            <h3>Your upload queue is empty</h3>
            <p>Select multiple songs to see detected metadata and upload status here.</p>
          </div>
        ) : (
          <div className="bulk-song-list">
            {queue.map((item) => (
              <UploadSongCard
                key={item.id}
                item={item}
                onEdit={() => setEditingId(item.id)}
                onRemove={() => onRemove?.(item.id)}
                onUpload={() => onUploadSong?.(item.id)}
              />
            ))}
          </div>
        )}
      </section>

      <footer className="bulk-upload-footer">
        <div className="bulk-footer-summary">
          <strong>{eligibleCount} song{eligibleCount === 1 ? '' : 's'} ready to upload</strong>
          <span>
            {(stats.uploaded || 0)} uploaded
            {' · '}
            {(stats.review || 0)} need review
            {' · '}
            {(stats.failed || 0)} failed
          </span>
        </div>
        <button
          type="button"
          className="bulk-button primary upload-all-button"
          disabled={eligibleCount === 0 || uploadingAll}
          onClick={onUploadAll}
        >
          {uploadingAll ? 'Uploading queue…' : `Upload all to MEGA · ${eligibleCount}`}
          <span aria-hidden="true">→</span>
        </button>
      </footer>

      <div className="bulk-library-count">{tracks.length} tracks currently available in your library.</div>

      {editingItem && (
        <SongEditor
          item={editingItem}
          onClose={() => setEditingId(null)}
          onSave={(metadata) => {
            onUpdateMetadata?.(editingItem.id, metadata);
            setEditingId(null);
          }}
        />
      )}
    </section>
  );
}

export default AdminDashboard;