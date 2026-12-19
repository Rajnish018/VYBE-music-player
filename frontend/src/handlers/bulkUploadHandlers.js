import { adminApi } from '../api';
import {
  clearUploadIdempotencyKey,
  getUploadIdempotencyKey,
} from '../api/adminApi';

import {
  emptyTrackMetadata,
  inferTrackMetadata,
  readEmbeddedMetadata,
  cleanTrackTitle,
  cleanArtist,
  cleanAlbum,
  cleanGenre,
  cleanYear,
} from '../utils/metadata';

// ============================================================
// DURATION HELPERS
// ============================================================

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '';
  }

  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const remaining = total % 60;

  return `${minutes}:${String(remaining).padStart(2, '0')}`;
}

function durationToSeconds(value) {
  const parts = String(value || '').trim().split(':');

  if (parts.length !== 2) {
    return 0;
  }

  const minutes = Number(parts[0]);
  const seconds = Number(parts[1]);

  if (
    !Number.isInteger(minutes) ||
    !Number.isInteger(seconds) ||
    minutes < 0 ||
    seconds < 0 ||
    seconds >= 60
  ) {
    return 0;
  }

  return minutes * 60 + seconds;
}

// ============================================================
// BROWSER DURATION FALLBACK
// ============================================================

function detectBrowserDuration(file) {
  return new Promise((resolve) => {
    const audio = new Audio();
    const objectUrl = URL.createObjectURL(file);

    let finished = false;
    let timeoutId;

    function finish(value) {
      if (finished) return;

      finished = true;

      clearTimeout(timeoutId);

      audio.onloadedmetadata = null;
      audio.onerror = null;

      audio.removeAttribute('src');
      audio.load();

      URL.revokeObjectURL(objectUrl);

      resolve(value);
    }

    audio.preload = 'metadata';

    audio.onloadedmetadata = () => {
      finish(formatDuration(audio.duration));
    };

    audio.onerror = () => {
      finish('');
    };

    timeoutId = setTimeout(() => {
      finish('');
    }, 15000);

    audio.src = objectUrl;
    audio.load();
  });
}

// ============================================================
// METADATA NORMALIZATION
// ============================================================

function normalizeMetadata(embedded = {}, fallback = {}) {
  // Always clean embedded and filename titles separately.
  const embeddedTitle = cleanTrackTitle(
    embedded.title || ''
  );

  const fallbackTitle = cleanTrackTitle(
    fallback.title || ''
  );

  // Embedded title takes priority.
  const title = embeddedTitle || fallbackTitle;

  // Artist must come from embedded tags or admin input.
  const artist = cleanArtist(
    embedded.artist || ''
  );

  // Never invent album information.
  const album = cleanAlbum(
    embedded.album || ''
  );

  const genre = cleanGenre(
    embedded.genre || ''
  );

  const year = cleanYear(
    embedded.year || ''
  );

  return {
    ...emptyTrackMetadata,
    ...embedded,

    title: title || '',

    artist,

    album,

    genre,

    year,

    duration: embedded.duration || '',

    thumbnailUrl: embedded.thumbnailUrl || '',

    hasArtwork: Boolean(embedded.hasArtwork),

    artworkMimeType: embedded.artworkMimeType || '',

    artworkSize: embedded.artworkSize || 0,

    artworkType: embedded.artworkType || '',

    artworkFile: embedded.artworkFile || null,

    artworkWidth: embedded.artworkWidth || 0,

    artworkHeight: embedded.artworkHeight || 0,
  };
}

// ============================================================
// SHARED METADATA PREPARATION
// ============================================================

export async function prepareBulkUploadItem(file) {
  if (!file) {
    throw new Error('No audio file selected.');
  }

  console.log('[METADATA] Reading:', file.name);

  // Step 1: Filename fallback.
  const fallback = inferTrackMetadata(file);

  // Step 2: Read embedded metadata.
  let embedded = {};

  try {
    embedded = await readEmbeddedMetadata(file);

    console.log('[METADATA] Embedded metadata:', {
      title: embedded.title,
      artist: embedded.artist,
      album: embedded.album,
      genre: embedded.genre,
      year: embedded.year,
      duration: embedded.duration,
    });
  } catch (error) {
    console.warn(
      '[METADATA] Embedded metadata unavailable:',
      file.name,
      error
    );
  }

  // Step 3: Normalize all metadata.
  const metadata = normalizeMetadata(
    embedded,
    fallback
  );

  // Step 4: Detect duration using browser if missing.
  if (!metadata.duration) {
    metadata.duration = await detectBrowserDuration(file);
  }

  // Step 5: Log final values.
  console.log('[METADATA] Final result:', {
    filename: file.name,

    title: metadata.title,
    artist: metadata.artist,
    album: metadata.album,
    genre: metadata.genre,
    year: metadata.year,
    duration: metadata.duration,

    artwork: metadata.hasArtwork,

    missingFields: [
      !metadata.title && 'title',
      !metadata.artist && 'artist',
      !metadata.album && 'album',
      !metadata.genre && 'genre',
      !metadata.year && 'year',
    ].filter(Boolean),
  });

  return {
    metadata,
  };
}

// ============================================================
// UPLOAD VALIDATION
// ============================================================

function validateUploadItem(item) {
  if (!item?.file) {
    throw new Error('Audio file is missing.');
  }

  const metadata = item.metadata || {};

  const duration = durationToSeconds(
    metadata.duration
  );

  if (!String(metadata.title || '').trim()) {
    throw new Error('Track title is required.');
  }

  if (!String(metadata.artist || '').trim()) {
    throw new Error('Artist is required.');
  }

  if (duration <= 0) {
    throw new Error('Valid track duration is required.');
  }

  return duration;
}

// ============================================================
// FORM DATA BUILDER
// ============================================================

function buildTrackFormData(item, duration) {
  const metadata = item.metadata || {};

  const formData = new FormData();

  const ignoredFields = new Set([
    'thumbnailUrl',
    'hasArtwork',
    'artworkMimeType',
    'artworkSize',
    'artworkType',
    'artworkFile',
    'artworkWidth',
    'artworkHeight',
  ]);

  Object.entries(metadata).forEach(([key, value]) => {
    if (
      ignoredFields.has(key) ||
      key === 'duration'
    ) {
      return;
    }

    if (
      value !== undefined &&
      value !== null &&
      String(value).trim() !== ''
    ) {
      formData.append(
        key,
        String(value).trim()
      );
    }
  });

  // Backend expects duration in seconds.
  formData.append(
    'duration',
    String(duration)
  );

  // Audio file.
  formData.append(
    'audio',
    item.file,
    item.file.name
  );

  // Custom artwork, if selected.
  if (
    metadata.artworkFile &&
    typeof File !== 'undefined' &&
    metadata.artworkFile instanceof File
  ) {
    formData.append(
      'cover',
      metadata.artworkFile,
      metadata.artworkFile.name
    );
  }

  return formData;
}

// ============================================================
// SHARED SINGLE TRACK UPLOAD
// ============================================================

export async function uploadBulkTrack({
  item,
  token,
}) {
  if (!token) {
    const error = new Error(
      'Authentication required.'
    );

    error.status = 401;

    throw error;
  }

  // Step 1: Validate.
  const duration = validateUploadItem(item);

  // Step 2: Build request.
  const formData = buildTrackFormData(
    item,
    duration
  );

  // Step 3: Log upload.
  console.log('[BULK UPLOAD] Sending:', {
    file: item.file.name,
    title: item.metadata.title,
    artist: item.metadata.artist,
    album: item.metadata.album,
    duration,
  });

  // Step 4: Use existing backend endpoint.
  const idempotencyKey =
    getUploadIdempotencyKey(formData);

  const result = await adminApi.uploadTrack(
    formData,
    token,
    undefined,
    idempotencyKey,
  );

  clearUploadIdempotencyKey(formData);
  return result;
}

// ============================================================
// UPLOAD MULTIPLE TRACKS
// ============================================================

export async function uploadBulkTracks({
  items,
  token,
  onProgress,
}) {
  if (!token) {
    const error = new Error(
      'Authentication required.'
    );

    error.status = 401;

    throw error;
  }

  const results = [];

  const queue = Array.isArray(items)
    ? items
    : [];

  for (let index = 0; index < queue.length; index += 1) {
    const item = queue[index];

    try {
      const result = await uploadBulkTrack({
        item,
        token,
      });

      results.push({
        id: item.id,
        status: 'SUCCESS',
        result,
      });

      onProgress?.({
        index,
        total: queue.length,
        item,
        status: 'SUCCESS',
      });
    } catch (error) {
      results.push({
        id: item.id,
        status: 'FAILED',
        error,
      });

      onProgress?.({
        index,
        total: queue.length,
        item,
        status: 'FAILED',
        error,
      });
    }
  }

  return results;
}