/**
 * Pure helpers for saving and restoring playback positions reliably across
 * reloads for both HTMLAudioElement and embedded YouTube tracks.
 */

const END_OF_TRACK_MARGIN_SECONDS = 3;
const MAX_DURATION_SECONDS = 24 * 60 * 60;

export function toSafeSeconds(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(num, MAX_DURATION_SECONDS);
}

/**
 * Clamps a resume position so live streams and finished tracks restart cleanly
 * while mid-track positions survive reloads.
 */
export function clampResumePosition({ position, duration = 0, isLive = false } = {}) {
  if (isLive) return 0;
  const safePos = toSafeSeconds(position);
  const safeDuration = toSafeSeconds(duration);
  if (safeDuration > 0 && safePos >= Math.max(0, safeDuration - END_OF_TRACK_MARGIN_SECONDS)) {
    return 0;
  }
  if (safeDuration > 0) {
    return Math.min(safePos, safeDuration);
  }
  return safePos;
}

/**
 * Chooses the fresher playback snapshot between localStorage and the backend
 * `/api/history/state` record. Local storage is updated every second (and on
 * pagehide), while the backend can lag behind a 15-second throttle window.
 */
export function resolveRestoredPlaybackState({ localState = null, serverState = null } = {}) {
  const validLocal =
    localState && localState.trackId
      ? {
          trackId: String(localState.trackId),
          currentTime: clampResumePosition({
            position: localState.currentTime,
            duration: localState.duration,
          }),
          duration: toSafeSeconds(localState.duration),
          savedAt: Number(localState.savedAt) || 0,
        }
      : null;

  const validServer =
    serverState && serverState.trackId
      ? {
          trackId: String(serverState.trackId),
          currentTime: clampResumePosition({
            position: serverState.position ?? serverState.currentTime,
            duration: serverState.duration,
          }),
          duration: toSafeSeconds(serverState.duration),
          savedAt: Number.isFinite(Number(serverState.updatedAt))
            ? Number(serverState.updatedAt)
            : Date.parse(serverState.updatedAt || '') || 0,
        }
      : null;

  if (validLocal && !validServer) {
    return { source: 'local', ...validLocal };
  }
  if (validServer && !validLocal) {
    return { source: 'server', ...validServer };
  }
  if (!validLocal && !validServer) {
    return null;
  }

  // Same track: prefer whichever snapshot has the newer timestamp. If timestamps
  // tie (or are missing), prefer the further-along valid position so a transient
  // 0 does not discard a real saved timestamp.
  if (validLocal.trackId === validServer.trackId) {
    if (validLocal.savedAt > validServer.savedAt) {
      return { source: 'local', ...validLocal };
    }
    if (validServer.savedAt > validLocal.savedAt) {
      if (validServer.currentTime === 0 && validLocal.currentTime > 1 && validServer.savedAt - validLocal.savedAt < 5000) {
        return { source: 'local', ...validLocal };
      }
      return { source: 'server', ...validServer };
    }
    return validLocal.currentTime >= validServer.currentTime
      ? { source: 'local', ...validLocal }
      : { source: 'server', ...validServer };
  }

  // Different tracks: respect whichever was saved more recently.
  return validLocal.savedAt > validServer.savedAt
    ? { source: 'local', ...validLocal }
    : { source: 'server', ...validServer };
}

/**
 * Prevents an initializing YouTube IFrame (which polls `0` while cueing or
 * seeking) from overwriting a restored resume point before playback reaches it.
 */
export function shouldIgnoreYouTubeTimeUpdate({
  reportedTime,
  pendingSeek,
  activeTrackId,
} = {}) {
  if (!pendingSeek || !activeTrackId) return false;
  if (String(pendingSeek.trackId) !== String(activeTrackId)) return false;
  if (pendingSeek.confirmed) return false;

  const target = toSafeSeconds(pendingSeek.time);
  if (target <= 1) return false;

  const reported = toSafeSeconds(reportedTime);
  // Ignore transient 0 / near-0 reports until the YouTube player catches up.
  return reported < Math.max(1, target - 2);
}
