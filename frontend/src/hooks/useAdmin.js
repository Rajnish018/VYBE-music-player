import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useAppStore } from '../store/appStore';
import { useFeedback } from '../components/FeedbackProvider';

import {
  prepareBulkUploadItem,
  uploadBulkTrack,
} from '../handlers/bulkUploadHandlers';

// Generate a unique ID for each selected song.
function createId() {
  return (
    globalThis.crypto?.randomUUID?.() ||
    `upload-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
}

// Check whether a song has the required metadata.
function hasRequiredMetadata(metadata = {}) {
  const title = String(metadata.title || '').trim();
  const artist = String(metadata.artist || '').trim();
  const duration = String(metadata.duration || '').trim();

  const validTitle =
    title.length > 0 &&
    title.toLowerCase() !== 'untitled track';

  const validArtist =
    artist.length > 0 &&
    artist.toLowerCase() !== 'unknown artist';

  const parts = duration.split(':');

  const validDuration =
    parts.length === 2 &&
    parts.every((part) => /^\d+$/.test(part)) &&
    Number(parts[1]) < 60 &&
    Number(parts[0]) * 60 + Number(parts[1]) > 0;

  return validTitle && validArtist && validDuration;
}

export function useAdmin({
  token,
  refreshLibrary,
  logout,
}) {
  const { showToast } = useFeedback();
  const addTrack = useAppStore(
    (state) => state.addTrack
  );

  // ============================================================
  // BULK UPLOAD STATE
  // ============================================================

  const [queue, setQueue] = useState([]);

  const [uploadingAll, setUploadingAll] = useState(false);

  const [uploadNotice, setUploadNotice] = useState(null);

  const [bannerDismissed, setBannerDismissed] = useState(false);

  const noticeTimerRef = useRef(null);

  // Always hold the latest queue.
  const queueRef = useRef(queue);

  queueRef.current = queue;

  // Prevent duplicate requests for the same queue item.
  const activeUploadsRef = useRef(new Set());

  const showBannerNotice = useCallback((notice, autoClearMs = 0) => {
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }

    setBannerDismissed(false);
    setUploadNotice(notice);

    if (autoClearMs > 0) {
      noticeTimerRef.current = window.setTimeout(() => {
        setUploadNotice(null);
        noticeTimerRef.current = null;
      }, autoClearMs);
    }
  }, []);

  const dismissUploadBanner = useCallback(() => {
    setBannerDismissed(true);
    if (uploadNotice && uploadNotice.type !== 'loading') {
      setUploadNotice(null);
    }
  }, [uploadNotice]);

  useEffect(() => () => {
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
  }, []);

  // ============================================================
  // UPDATE QUEUE ITEM
  // ============================================================

  const patchItem = useCallback((id, changes) => {
    setQueue((current) =>
      current.map((item) =>
        item.id === id
          ? {
              ...item,
              ...changes,
            }
          : item
      )
    );
  }, []);

  // ============================================================
  // SELECT MULTIPLE SONGS
  // ============================================================

  const handleAdminFiles = useCallback((fileList) => {
    const files = Array.from(fileList || []);

    if (!files.length) {
      return;
    }

    console.log(
      '[BULK UPLOAD] Selected files:',
      files.map((file) => file.name)
    );

    const newItems = files.map((file) => ({
      id: createId(),

      file,

      metadata: {
        title: '',
        artist: '',
        album: '',
        genre: '',
        year: '',
        duration: '',

        thumbnailUrl: '',
        hasArtwork: false,

        artworkFile: null,
        artworkMimeType: '',
        artworkSize: 0,
        artworkType: '',
        artworkWidth: 0,
        artworkHeight: 0,
      },

      metadataStatus: 'DETECTING',

      uploadStatus: 'PENDING',

      progress: 0,

      errors: [],
    }));

    // Add all files immediately to the queue.
    setQueue((current) => [
      ...current,
      ...newItems,
    ]);

    // Detect metadata independently for every file.
    newItems.forEach(async (item) => {
      try {
        const result = await prepareBulkUploadItem(
          item.file
        );

        setQueue((current) =>
          current.map((queued) => {
            if (queued.id !== item.id) {
              return queued;
            }

            const metadata = {
              ...queued.metadata,
              ...result.metadata,
            };

            const ready = hasRequiredMetadata(metadata);

            return {
              ...queued,

              metadata,

              metadataStatus: ready
                ? 'READY'
                : 'NEEDS_REVIEW',

              errors: ready
                ? []
                : [
                    'Please review the title, artist and duration.',
                  ],
            };
          })
        );
      } catch (error) {
        console.error(
          '[BULK UPLOAD] Metadata detection failed:',
          item.file.name,
          error
        );

        patchItem(item.id, {
          metadataStatus: 'NEEDS_REVIEW',

          errors: [
            error?.message ||
              'Unable to detect song metadata.',
          ],
        });
      }
    });
  }, [patchItem]);

  // ============================================================
  // EDIT SONG METADATA
  // ============================================================

  const updateMetadata = useCallback((id, changes) => {
    setQueue((current) =>
      current.map((item) => {
        if (item.id !== id) {
          return item;
        }

        if (
          item.uploadStatus === 'UPLOADING' ||
          item.uploadStatus === 'UPLOADED'
        ) {
          return item;
        }

        const metadata = {
          ...item.metadata,
          ...changes,
        };

        const ready = hasRequiredMetadata(metadata);

        return {
          ...item,

          metadata,

          metadataStatus: ready
            ? 'READY'
            : 'NEEDS_REVIEW',

          uploadStatus:
            item.uploadStatus === 'NEEDS_REVIEW'
              ? 'PENDING'
              : item.uploadStatus,

          errors: ready
            ? []
            : [
                'Title, artist and a valid duration are required.',
              ],
        };
      })
    );
  }, []);

  // ============================================================
  // REMOVE SONG FROM QUEUE
  // ============================================================

  const removeQueueItem = useCallback((id) => {
    if (activeUploadsRef.current.has(id)) {
      return;
    }

    setQueue((current) =>
      current.filter((item) => item.id !== id)
    );
  }, []);

  // ============================================================
  // UPLOAD INDIVIDUAL SONG
  // ============================================================

  const uploadOne = useCallback(
    async (id) => {
      if (activeUploadsRef.current.has(id)) {
        return;
      }

      const item = queueRef.current.find(
        (entry) => entry.id === id
      );

      if (!item) {
        return;
      }

      if (
        item.uploadStatus === 'UPLOADING' ||
        item.uploadStatus === 'UPLOADED' ||
        item.uploadStatus === 'DUPLICATE'
      ) {
        return;
      }

      if (item.metadataStatus === 'DETECTING') {
        return;
      }

      if (!hasRequiredMetadata(item.metadata)) {
        patchItem(id, {
          metadataStatus: 'NEEDS_REVIEW',

          uploadStatus: 'NEEDS_REVIEW',

          errors: [
            'Please enter a valid title, artist and duration.',
          ],
        });

        return;
      }

      activeUploadsRef.current.add(id);

      const displayTitle =
        String(item.metadata?.title || item.file?.name || 'song').trim();

      setBannerDismissed(false);
      setUploadNotice({
        type: 'loading',
        title: `Uploading "${displayTitle}"…`,
        detail: 'Running in the background. You can keep browsing.',
      });

      patchItem(id, {
        uploadStatus: 'UPLOADING',
        progress: 0,
        errors: [],
      });

      showToast(`Uploading "${displayTitle}" in the background…`, {
        type: 'info',
        duration: 2800,
      });

      try {
        console.log(
          '[BULK UPLOAD] Uploading:',
          item.file.name
        );

        const result = await uploadBulkTrack({
          item,
          token,
        });

        if (result?.track) {
          addTrack?.(result.track);
        } else {
          await refreshLibrary?.();
        }

        useAppStore
          .getState()
          .invalidateCatalogData?.();

        patchItem(id, {
          uploadStatus: 'UPLOADED',

          progress: 100,

          errors: [],

          uploadedTrack: result?.track || null,
        });

        showToast(`"${displayTitle}" uploaded to your library.`, {
          type: 'success',
          duration: 3600,
        });

        const remainingActive = Math.max(0, activeUploadsRef.current.size - 1);
        if (remainingActive === 0) {
          showBannerNotice(
            {
              type: 'success',
              title: `"${displayTitle}" uploaded`,
              detail: 'The song is now available in your library.',
            },
            5000,
          );
        }

        console.log(
          '[BULK UPLOAD] Upload completed:',
          item.file.name
        );
      } catch (error) {
        console.error(
          '[BULK UPLOAD] Upload failed:',
          item.file.name,
          error
        );

        if (error?.status === 401) {
          patchItem(id, {
            uploadStatus: 'FAILED',

            errors: [
              'Your session has expired.',
            ],
          });

          showBannerNotice({
            type: 'error',
            title: `Upload failed: "${displayTitle}"`,
            detail: 'Your session has expired. Please sign in again.',
          });

          showToast(`Upload failed for "${displayTitle}": session expired.`, {
            type: 'error',
            duration: 6000,
          });

          logout?.();

          return;
        }

        if (
          error?.status === 409 &&
          error?.code === 'DUPLICATE_TRACK'
        ) {
          patchItem(id, {
            uploadStatus: 'DUPLICATE',

            errors: [
              'This song already exists in your library.',
            ],
          });

          showToast(`"${displayTitle}" already exists in your library.`, {
            type: 'warning',
            duration: 4500,
          });

          showBannerNotice({
            type: 'warning',
            title: `Skipped duplicate: "${displayTitle}"`,
            detail: 'This song already exists in your library.',
          }, 7000);

          return;
        }

        const failureMessage =
          error?.message || 'Upload failed. Please try again.';

        patchItem(id, {
          uploadStatus: 'FAILED',

          errors: [failureMessage],
        });

        showToast(`Failed to upload "${displayTitle}": ${failureMessage}`, {
          type: 'error',
          duration: 6500,
        });

        showBannerNotice({
          type: 'error',
          title: `Upload failed: "${displayTitle}"`,
          detail: failureMessage,
        });
      } finally {
        activeUploadsRef.current.delete(id);
      }
    },
    [
      token,
      addTrack,
      refreshLibrary,
      logout,
      patchItem,
      showToast,
      showBannerNotice,
    ]
  );

  // ============================================================
  // UPLOAD ALL SONGS
  // ============================================================

  const uploadAll = useCallback(async () => {
    if (uploadingAll) {
      return;
    }

    const pendingIds = queueRef.current
      .filter(
        (item) =>
          item.metadataStatus === 'READY' &&
          ['PENDING', 'FAILED'].includes(
            item.uploadStatus
          )
      )
      .map((item) => item.id);

    if (!pendingIds.length) {
      return;
    }

    setUploadingAll(true);

    try {
      let cursor = 0;

      // Maximum two concurrent uploads.
      const worker = async () => {
        while (cursor < pendingIds.length) {
          const id = pendingIds[cursor];

          cursor += 1;

          await uploadOne(id);
        }
      };

      await Promise.all([
        worker(),
        worker(),
      ]);
    } finally {
      setUploadingAll(false);
    }
  }, [uploadOne, uploadingAll]);

  // ============================================================
  // CLEAR UPLOADED SONGS
  // ============================================================

  const clearCompleted = useCallback(() => {
    setQueue((current) =>
      current.filter(
        (item) => item.uploadStatus !== 'UPLOADED'
      )
    );
  }, []);

  // ============================================================
  // UPLOAD STATISTICS
  // ============================================================

  const stats = useMemo(() => ({
    total: queue.length,

    detecting: queue.filter(
      (item) => item.metadataStatus === 'DETECTING'
    ).length,

    ready: queue.filter(
      (item) =>
        item.metadataStatus === 'READY' &&
        ['PENDING', 'FAILED'].includes(
          item.uploadStatus
        )
    ).length,

    review: queue.filter(
      (item) =>
        item.metadataStatus === 'NEEDS_REVIEW'
    ).length,

    uploading: queue.filter(
      (item) => item.uploadStatus === 'UPLOADING'
    ).length,

    uploaded: queue.filter(
      (item) => item.uploadStatus === 'UPLOADED'
    ).length,

    failed: queue.filter(
      (item) => item.uploadStatus === 'FAILED'
    ).length,

    duplicate: queue.filter(
      (item) => item.uploadStatus === 'DUPLICATE'
    ).length,
  }), [queue]);

  const uploadBanner = useMemo(() => {
    if (bannerDismissed) {
      return null;
    }

    if (stats.uploading > 0) {
      const activeNames = queue
        .filter((item) => item.uploadStatus === 'UPLOADING')
        .map((item) => item.metadata?.title || item.file?.name || 'song');
      return {
        type: 'loading',
        title:
          stats.uploading === 1
            ? `Uploading "${activeNames[0]}"…`
            : `Uploading ${stats.uploading} songs in the background…`,
        detail:
          stats.failed > 0
            ? `${stats.uploaded} uploaded · ${stats.failed} failed so far`
            : 'You can keep listening and browsing while uploads finish.',
      };
    }

    return uploadNotice;
  }, [bannerDismissed, stats.uploading, stats.uploaded, stats.failed, queue, uploadNotice]);

  // ============================================================
  // RETURN
  // ============================================================

  return {
    queue,
    stats,
    uploadingAll,
    uploadBanner,
    dismissUploadBanner,

    handleAdminFiles,

    updateMetadata,

    removeQueueItem,

    uploadOne,

    uploadAll,

    clearCompleted,
  };
}