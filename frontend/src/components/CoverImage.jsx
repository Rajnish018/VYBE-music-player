import { useEffect, useState } from 'react';
import { API_BASE_URL } from '../api';
import Icon from './Icons';

// Multiple Home shelves can render the same protected cover at once. Share
// only in-flight requests, scoped by access token, and release each image's
// object URL normally when its component unmounts.
const protectedCoverRequests = new Map();

function acquireProtectedCover(url, token) {
  const key = JSON.stringify([url, token]);
  let entry = protectedCoverRequests.get(key);
  if (!entry) {
    const controller = new AbortController();
    entry = { controller, consumers: 0, settled: false, promise: null };
    const currentEntry = entry;
    entry.promise = fetch(url, {
      method: 'GET',
      headers: { Accept: 'image/*', Authorization: `Bearer ${token}` },
      signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error('Cover unavailable');
      const blob = await response.blob();
      if (!blob.type.startsWith('image/')) throw new Error('Invalid cover');
      return blob;
    }).finally(() => {
      currentEntry.settled = true;
      if (protectedCoverRequests.get(key) === currentEntry) protectedCoverRequests.delete(key);
    });
    protectedCoverRequests.set(key, entry);
  }
  entry.consumers += 1;
  let released = false;
  return {
    promise: entry.promise,
    release() {
      if (released) return;
      released = true;
      entry.consumers -= 1;
      if (entry.consumers === 0 && !entry.settled) {
        if (protectedCoverRequests.get(key) === entry) protectedCoverRequests.delete(key);
        entry.controller.abort();
      }
    },
  };
}

function resolveCoverUrl(src) {
  if (!src || typeof src !== 'string') return '';

  try {
    if (/^https?:\/\//i.test(src)) {
      return new URL(src).toString();
    }

    return new URL(
      `/${src.replace(/^\/+/, '')}`,
      `${API_BASE_URL}/`,
    ).toString();
  } catch {
    return '';
  }
}

function getImageCandidates(resolvedUrl) {
  if (!resolvedUrl) return [];

  const candidates = [resolvedUrl];

  try {
    const url = new URL(resolvedUrl);

    if (url.hostname === 'i.ytimg.com') {
      const match = url.pathname.match(
        /^\/vi\/([^/]+)\/[^/]+$/,
      );

      if (match) {
        const videoId = match[1];

        candidates.push(
          `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
          `https://i.ytimg.com/vi/${videoId}/default.jpg`,
        );
      }
    }
  } catch {
    // Keep the original URL.
  }

  return [...new Set(candidates)];
}

function CoverImage({ src, token, className = '', fallback = null }) {
  const [imageUrl, setImageUrl] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = '';
    let releaseShared = null;

    setImageUrl('');
    setFailed(false);

    const resolvedUrl = resolveCoverUrl(src);

    if (!resolvedUrl) {
      setFailed(true);
      return () => controller.abort();
    }

    const url = new URL(resolvedUrl);
    const apiOrigin = new URL(API_BASE_URL).origin;

    const isProtectedCover =
      url.origin === apiOrigin &&
      url.pathname.includes('/api/tracks/') &&
      url.pathname.endsWith('/cover');

    const candidates = getImageCandidates(resolvedUrl);

    async function loadImage() {
      if (isProtectedCover && token) {
        const shared = acquireProtectedCover(resolvedUrl, token);
        releaseShared = shared.release;
        try {
          const blob = await shared.promise;
          if (controller.signal.aborted) return;
          objectUrl = URL.createObjectURL(blob);
          setImageUrl(objectUrl);
        } catch {
          if (!controller.signal.aborted) setFailed(true);
        }
        return;
      }
      const headers = new Headers({
        Accept: 'image/*',
      });

      if (isProtectedCover && token) {
        headers.set('Authorization', `Bearer ${token}`);
      }

      for (const candidate of candidates) {
        if (controller.signal.aborted) return;

        try {
          const response = await fetch(candidate, {
            method: 'GET',
            headers: isProtectedCover ? headers : undefined,
            signal: controller.signal,
          });

          if (!response.ok) {
            continue;
          }

          const blob = await response.blob();

          if (!blob.type.startsWith('image/')) {
            continue;
          }

          if (controller.signal.aborted) return;

          objectUrl = URL.createObjectURL(blob);
          setImageUrl(objectUrl);
          return;
        } catch {
          if (controller.signal.aborted) return;
        }
      }

      if (!controller.signal.aborted) {
        setFailed(true);
      }
    }

    loadImage();

    return () => {
      controller.abort();
      releaseShared?.();

      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [src, token]);

  if (failed || !imageUrl) {
    if (fallback) {
      return fallback;
    }
    return (
      <span
        className={`cover-fallback ${className}`.trim()}
        aria-hidden="true"
      >
        <Icon name="library" />
      </span>
    );
  }

  return (
    <img
      className={className}
      src={imageUrl}
      alt=""
    />
  );
}

export default CoverImage;
