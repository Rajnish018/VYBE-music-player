import {

  useCallback,

  useEffect,

  useMemo,

  useRef,

  useState,

} from 'react';

import { API_BASE_URL } from '../api';

import { normalizeTrack } from '../utils/track';
import { attachHlsSource, supportsHls } from '../utils/hlsPlayback';
import { useAppStore } from '../store/appStore';

import PlayerContext from './playerContext';






const PLAYER_TRACK_STORAGE_KEY =

  'music-player-track-id';



const PLAYER_PLAYBACK_STATE_STORAGE_KEY =

  'music-player-playback-state';

const PLAYER_QUALITY_STORAGE_KEY = 'music-player-quality';
const PLAYBACK_QUALITIES = new Set([
  'auto',
  'low',
  'standard',
  'high',
  'very_high',
]);

function readPlaybackQuality() {
  try {
    const stored = window.localStorage.getItem(PLAYER_QUALITY_STORAGE_KEY);
    return PLAYBACK_QUALITIES.has(stored) ? stored : 'auto';
  } catch {
    return 'auto';
  }
}



// Remove the previous per-song map. Normal song selection must always start

// the selected song from the beginning. Only the last active song survives a

// reload/crash.

const LEGACY_PLAYBACK_POSITIONS_STORAGE_KEY =

  'music-player-playback-positions';



const PLAYBACK_PERSIST_INTERVAL_MS = 1000;
const SLEEP_TIMER_PRESETS = [15, 30, 45, 60];
const playbackSessionId = () => {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
};



function clampVolume(value) {

  const number = Number(value);



  if (!Number.isFinite(number)) {

    return 0;

  }



  return Math.min(1, Math.max(0, number));

}



function safeNumber(value, fallback = 0) {

  const number = Number(value);

  return Number.isFinite(number) ? number : fallback;

}

function playbackTrackSnapshot(track) {
  if (!track) return null;

  // Playback URLs are transient credentials and must never be persisted.
  const snapshot = normalizeTrack(track);
  delete snapshot.audioUrl;
  delete snapshot.sourceUrl;
  return snapshot;
}



function canResolvePlayback(track) {

  if (!track) {

    return false;

  }



  // YouTube search results are dynamically playable.

  // They do not need playable=true because the backend

  // resolves the stream when the user presses Play.

  if (

    track.source === 'youtube' &&

    track.youtubeId

  ) {

    return true;

  }



  // Normal VYBE/library tracks keep their existing

  // playable flag behaviour.

  return track.playable !== false;

}



function readSavedTrackId() {

  try {

    const value = localStorage.getItem(

      PLAYER_TRACK_STORAGE_KEY,

    );



    return value ? String(value) : '';

  } catch {

    return '';

  }

}



function readSavedPlaybackState() {

  try {

    const raw = localStorage.getItem(

      PLAYER_PLAYBACK_STATE_STORAGE_KEY,

    );



    // The former implementation stored one resume position per song.

    // Remove that store so it cannot restore an old position after a normal

    // song change.

    localStorage.removeItem(

      LEGACY_PLAYBACK_POSITIONS_STORAGE_KEY,

    );



    if (!raw) {

      return null;

    }



    const parsed = JSON.parse(raw);

    const trackId =

      parsed?.trackId == null

        ? ''

        : String(parsed.trackId);

    const currentTime = Number(parsed?.currentTime);

    const duration = Number(parsed?.duration);



    if (

      !trackId ||

      !Number.isFinite(currentTime) ||

      currentTime < 0

    ) {

      return null;

    }



    return {

      trackId,

      currentTime,

      duration:

        Number.isFinite(duration) && duration > 0

          ? duration

          : 0,

      savedAt: Number(parsed?.savedAt) || 0,

    };

  } catch {

    return null;

  }

}



export function PlayerProvider({

  children,

  tracks,

  setTracks,

  activeIndex,

  setActiveIndex,

  token,



  // Volume is owned by useSettings in App.jsx.

  volume,

  setVolume,

}) {

  /*

   * ONE persistent audio element.

   *

   * All playback state and commands are centralized here.

   */

  const audioRef = useRef(null);



  /*

   * Persisted playback recovery. Position is written about once per second

   * during playback and immediately on pause/page hide/unload.

   */

  const savedPlaybackStateRef = useRef(

    readSavedPlaybackState(),

  );

  const activeTrackIdRef = useRef(

    readSavedTrackId(),

  );

  const initialRestoreDoneRef = useRef(false);

  const activeIndexRef = useRef(activeIndex);

  const lastPersistedAtRef = useRef(0);

  const latestTimeRef = useRef(0);

  const latestDurationRef = useRef(0);

  const latestPlayingRef = useRef(false);

  const restoredPositionTrackRef = useRef(null);
  const lastServerPersistedAtRef = useRef(0);
  const serverRestoreRequestRef = useRef(0);
  const [serverRestoreComplete, setServerRestoreComplete] = useState(!token);



  const [isPlaying, setIsPlayingState] = useState(false);

  const [isLoadingAudio, setIsLoadingAudio] = useState(false);

  const [currentTime, setCurrentTime] = useState(0);

  const [duration, setDuration] = useState(0);

  const [playbackError, setPlaybackError] = useState('');

  const playbackRequestIdRef = useRef(0);
  const playbackIntentRef = useRef(false);
  const startupAttemptRef = useRef(null);
  const firstAudioRecordedRef = useRef(false);
  const bufferingStartedAtRef = useRef(null);
  const seekStartedAtRef = useRef(null);
  const sendPlaybackMetricRef = useRef(null);

  const setIsPlaying = useCallback((nextValue) => {
    const value = typeof nextValue === 'function'
      ? nextValue(playbackIntentRef.current)
      : nextValue;

    playbackIntentRef.current = Boolean(value);
    setIsPlayingState(Boolean(value));
  }, []);

  const beginStartupAttempt = useCallback((trackId) => {
    if (!firstAudioRecordedRef.current && trackId) {
      startupAttemptRef.current = {
        trackId: String(trackId),
        startedAt: Date.now(),
      };
    }
  }, []);

  const pauseAudio = useCallback((audio = audioRef.current) => {
    playbackRequestIdRef.current += 1;
    audio?.pause();
  }, []);

  const requestAudioPlayback = useCallback((
    audio = audioRef.current,
    fallbackMessage = 'Playback could not start.',
  ) => {
    if (!audio) return;

    const requestId = ++playbackRequestIdRef.current;
    playbackIntentRef.current = true;
    const trackId = String(activeTrackIdRef.current || '');
    if (
      trackId &&
      !firstAudioRecordedRef.current &&
      startupAttemptRef.current?.trackId !== trackId
    ) {
      beginStartupAttempt(trackId);
    }

    const recordStartupFailure = () => {
      const attempt = startupAttemptRef.current;
      if (
        attempt?.trackId === trackId &&
        !firstAudioRecordedRef.current
      ) {
        sendPlaybackMetricRef.current?.(
          'STARTUP_FAILURE',
          Math.max(0, Date.now() - attempt.startedAt),
        );
        startupAttemptRef.current = null;
      }
    };

    let playPromise;
    try {
      playPromise = audio.play();
    } catch (error) {
      if (requestId === playbackRequestIdRef.current) {
        recordStartupFailure();
        setIsPlaying(false);
        setPlaybackError(error?.message || fallbackMessage);
      }
      return;
    }

    Promise.resolve(playPromise).catch((error) => {
      if (requestId !== playbackRequestIdRef.current) return;
      if (error?.name === 'AbortError' && !playbackIntentRef.current) return;

      recordStartupFailure();
      setIsPlaying(false);
      setPlaybackError(error?.message || fallbackMessage);
    });
  }, [beginStartupAttempt, setIsPlaying]);



  /*

   * Queue / playback modes.

   *

   * queue is kept as a separate state so the player has one authoritative

   * queue even when the library array changes.

   */

  const [queue, setQueue] = useState([]);

  const [shuffle, setShuffle] = useState(false);

  const [repeat, setRepeat] = useState('off'); // off | one | all



  /*

   * History is used for predictable Previous behavior while shuffling.

   */

  const historyRef = useRef([]);
  const feedbackRef = useRef({
    trackId: '',
    sessionId: '',
    lastProgressAt: 0,
    lastPosition: 0,
    completed: false,
    startedPlayingAt: 0,
    accumulatedListenedMs: 0,
  });
  const ensurePlaybackSession = useCallback((trackId) => {
    let session = feedbackRef.current;
    if (session.trackId !== trackId) {
      session = {
        trackId,
        sessionId: playbackSessionId(),
        lastProgressAt: 0,
        lastPosition: 0,
        completed: false,
        startedPlayingAt: 0,
        accumulatedListenedMs: 0,
      };
      feedbackRef.current = session;
    }
    return session;
  }, []);

  const sendPlaybackFeedback = useCallback((type, positionSeconds, durationSeconds) => {
    const trackId = String(activeTrackIdRef.current || '');
    const audioElement = audioRef.current;
    const currentAudioUrl =
      audioElement?.currentSrc || audioElement?.src || '';

    if (currentAudioUrl.includes('/api/share/youtube/audio')) return;
    if (!token || !trackId) return;

    const session = ensurePlaybackSession(trackId);
    const now = Date.now();
    const positionMs = Math.max(0, Math.floor(Number(positionSeconds || 0) * 1000));
    if (type === 'PROGRESS' && now - session.lastProgressAt < 30_000) return;

    let effectiveType = type;
    if (type === 'PLAY' && session.completed) {
      effectiveType = 'REPLAY';
      session.completed = false;
      session.lastProgressAt = 0;
      session.lastPosition = positionMs;
      session.accumulatedListenedMs = 0;
    }

    if (effectiveType === 'PLAY' || effectiveType === 'REPLAY') {
      session.startedPlayingAt = now;
    } else if (session.startedPlayingAt > 0) {
      session.accumulatedListenedMs += Math.min(60_000, Math.max(0, now - session.startedPlayingAt));
      session.startedPlayingAt = effectiveType === 'PROGRESS' ? now : 0;
    }

    const previousPosition = session.lastPosition;
    if (effectiveType === 'PROGRESS') {
      session.lastProgressAt = now;
      session.lastPosition = positionMs;
    }
    if (effectiveType === 'COMPLETE') {
      session.completed = true;
    }

    const progressDelta = Math.max(0, positionMs - previousPosition);
    const listenedDurationMs = effectiveType === 'COMPLETE'
      ? Math.max(positionMs, Math.floor(session.accumulatedListenedMs))
      : effectiveType === 'PROGRESS'
        ? Math.max(progressDelta, Math.floor(session.accumulatedListenedMs))
        : Math.floor(session.accumulatedListenedMs);
    const eventId = playbackSessionId();
    void fetch(`${API_BASE_URL}/api/artists/playback-events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Request-ID': eventId,
      },
      body: JSON.stringify({
        eventId,
        trackId,
        sessionId: session.sessionId,
        type: effectiveType,
        positionMs,
        listenedDurationMs,
        trackDurationMs: Number.isFinite(Number(durationSeconds))
          ? Math.floor(Number(durationSeconds) * 1000)
          : null,
      }),
    }).then((response) => {
      if (response.ok && ['PLAY', 'COMPLETE', 'SKIP', 'REPLAY'].includes(effectiveType)) {
        useAppStore.getState().invalidateRecommendations();
      } else if (!response.ok) {
        console.warn('[PLAYBACK] Feedback delivery failed.', {
          status: response.status,
          type: effectiveType,
        });
      }
    }).catch(() => {
      console.warn('[PLAYBACK] Feedback delivery failed.', { type: effectiveType });
    });
  }, [ensurePlaybackSession, token]);

  const maybeSendSkipFeedback = useCallback(() => {
    const activeId = String(activeTrackIdRef.current || '');
    const durationSeconds = latestDurationRef.current;
    const positionSeconds = latestTimeRef.current;
    if (!activeId || feedbackRef.current.completed) return;
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return;
    if (positionSeconds < 10 || positionSeconds / durationSeconds > 0.5) return;
    sendPlaybackFeedback('SKIP', positionSeconds, durationSeconds);
  }, [sendPlaybackFeedback]);

  const sendPlaybackMetric = useCallback((type, valueMs) => {
    const trackId = String(activeTrackIdRef.current || '');
    const audioElement = audioRef.current;
    const currentAudioUrl =
      audioElement?.currentSrc || audioElement?.src || '';

    if (
      !token ||
      !trackId ||
      currentAudioUrl.includes('/api/share/youtube/audio')
    ) {
      return;
    }

    const eventId = playbackSessionId();
    void fetch(`${API_BASE_URL}/api/artists/playback-metrics`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Request-ID': eventId,
      },
      body: JSON.stringify({
        eventId,
        trackId,
        type,
        valueMs: Math.min(3_600_000, Math.max(0, Math.floor(valueMs))),
      }),
    }).then((response) => {
      if (!response.ok) {
        console.warn('[PLAYBACK] Metric delivery failed.', {
          status: response.status,
          type,
        });
      }
    }).catch(() => {
      console.warn('[PLAYBACK] Metric delivery failed.', { type });
    });
  }, [token]);
  sendPlaybackMetricRef.current = sendPlaybackMetric;



  /*

   * Normalize tracks once for the player.

   */

  const normalizedTracks = useMemo(

    () =>

      Array.isArray(tracks)

        ? tracks.map(normalizeTrack)

        : [],

    [tracks],

  );



  const trackIdsKey = useMemo(

    () =>

      normalizedTracks

        .map((track) => String(track.id))

        .join('|'),

    [normalizedTracks],

  );



  /*

   * Keep the centralized queue synchronized with the current library.

   *

   * We intentionally use normalizedTracks as the fallback/source of truth

   * when the application changes its library.

   */

  useEffect(() => {

    setQueue((previousQueue) => {

      if (previousQueue.length === 0) {

        return normalizedTracks;

      }



      const validIds = new Set(

        normalizedTracks.map((track) => String(track.id)),

      );



      const stillValid = previousQueue.filter((track) =>

        validIds.has(String(track.id)),

      );



      const queuedIds = new Set(

        stillValid.map((track) => String(track.id)),

      );



      const newTracks = normalizedTracks.filter(

        (track) => !queuedIds.has(String(track.id)),

      );



      const nextQueue = [...stillValid, ...newTracks];



      if (

        nextQueue.length === previousQueue.length &&

        nextQueue.every(

          (track, index) =>

            String(track.id) === String(previousQueue[index]?.id),

        )

      ) {

        return previousQueue;

      }



      return nextQueue;

    });

  }, [normalizedTracks]);



  const currentQueue =

    queue.length > 0 ? queue : normalizedTracks;



  const queueIndex = currentQueue.findIndex(

    (track) =>

      String(track.id) ===

      String(normalizedTracks[activeIndex]?.id),

  );



  const currentIndex =

    queueIndex >= 0 ? queueIndex : activeIndex;



  activeIndexRef.current = activeIndex;



  const activeTrack =

    normalizedTracks[activeIndex] || null;

  useEffect(() => {
    startupAttemptRef.current = null;
    firstAudioRecordedRef.current = false;
    bufferingStartedAtRef.current = null;
    seekStartedAtRef.current = null;
    latestPlayingRef.current = false;

    const trackId = activeTrack?.id ? String(activeTrack.id) : '';
    if (trackId && playbackIntentRef.current) {
      beginStartupAttempt(trackId);
    }
  }, [activeTrack?.id, beginStartupAttempt]);


  const progressMax =

    duration ||

    activeTrack?.duration ||

    0;



  const progressValue = Math.min(

    currentTime,

    progressMax || currentTime,

  );



  /*

   * Stable stream URL.

   *

   * It changes only when the actual playback identity/source changes.

   */

  const [playbackGrant, setPlaybackGrant] = useState(null);
  const preloadedTicketRef = useRef(null);
  const preloadControllerRef = useRef(null);
  const [playbackQuality, setPlaybackQualityState] = useState(readPlaybackQuality);
  const [sleepTimerMinutes, setSleepTimerMinutes] = useState(null);
  const [sleepTimerEndsAt, setSleepTimerEndsAt] = useState(null);
  const [sleepTimerRemainingMs, setSleepTimerRemainingMs] = useState(0);
  const sleepTimerExpiryHandledRef = useRef(false);
  const setPlaybackQuality = useCallback((quality) => {
    if (!PLAYBACK_QUALITIES.has(quality)) {
      return;
    }
    setPlaybackQualityState(quality);
    try {
      window.localStorage.setItem(PLAYER_QUALITY_STORAGE_KEY, quality);
    } catch {
      // Quality selection remains active for the session if storage is unavailable.
    }
  }, []);

  // The audio source is assigned imperatively so a ticket refresh can preserve
  // the current playback position instead of letting React replace src first.
  const sourceUrlRef = useRef('');
  const sourceTrackIdRef = useRef(null);
  const hlsCleanupRef = useRef(null);
  const pendingSourceRestoreRef = useRef(null);
  const sourceSwitchRef = useRef(false);
  const [hlsFallbackTrackId, setHlsFallbackTrackId] = useState(null);
  const queueSignature = JSON.stringify(
    currentQueue.map((track) => String(track.id)),
  );

  const preloadNextPlaybackTicket = useCallback((audio) => {
    const connection = globalThis.navigator?.connection;
    const networkIsConstrained = Boolean(
      connection?.saveData ||
      connection?.type === 'cellular' ||
      connection?.effectiveType === '2g' ||
      connection?.effectiveType === 'slow-2g',
    );
    const cancelPendingPreload = () => {
      preloadControllerRef.current?.abort();
      preloadControllerRef.current = null;
      preloadedTicketRef.current = null;
    };

    if (
      !token ||
      !audio ||
      !playbackIntentRef.current ||
      networkIsConstrained ||
      shuffle ||
      repeat === 'one' ||
      currentQueue.length < 2
    ) {
      cancelPendingPreload();
      return;
    }

    const duration = Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : safeNumber(activeTrack?.duration);
    const remaining = duration - Math.max(0, safeNumber(audio.currentTime));
    if (remaining > 15 || remaining <= 0) return;

    let nextIndex = currentIndex;
    let nextTrack = null;
    for (let count = 0; count < currentQueue.length; count += 1) {
      nextIndex += 1;
      if (nextIndex >= currentQueue.length) {
        if (repeat !== 'all') break;
        nextIndex = 0;
      }

      const candidate = currentQueue[nextIndex];
      if (
        candidate?.playable !== false &&
        canResolvePlayback(candidate)
      ) {
        nextTrack = candidate;
        break;
      }
    }

    const nextTrackId = nextTrack?.id == null
      ? ''
      : String(nextTrack.id);
    const needsTicket = Boolean(
      nextTrackId &&
      nextTrackId !== String(activeTrack?.id || '') &&
      nextTrack?.playable !== false &&
      !nextTrack?.audioUrl &&
      !(nextTrack?.source === 'youtube' && nextTrack?.youtubeId),
    );
    if (!needsTicket) {
      cancelPendingPreload();
      return;
    }

    const cached = preloadedTicketRef.current;
    if (
      cached?.trackId === nextTrackId &&
      cached.queueSignature === queueSignature &&
      cached.expiresAt > Date.now() + 30_000
    ) {
      return;
    }
    if (
      preloadControllerRef.current &&
      cached?.trackId === nextTrackId &&
      cached.queueSignature === queueSignature
    ) {
      return;
    }

    cancelPendingPreload();
    const controller = new AbortController();
    const requestId = playbackSessionId();
    preloadControllerRef.current = controller;
    preloadedTicketRef.current = {
      trackId: nextTrackId,
      queueSignature,
      controller,
      expiresAt: 0,
    };

    fetch(
      `${API_BASE_URL}/api/tracks/${encodeURIComponent(nextTrackId)}/playback-ticket`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Request-ID': requestId,
        },
        signal: controller.signal,
      },
    )
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Playback authorization failed (HTTP ${response.status})`);
        }
        return response.json();
      })
      .then((data) => {
        if (
          controller.signal.aborted ||
          preloadControllerRef.current !== controller ||
          !data?.ticket
        ) {
          return;
        }

        const expiresIn = Number(data.expiresIn) || 600;
        preloadedTicketRef.current = {
          trackId: nextTrackId,
          queueSignature,
          grant: {
            trackId: nextTrackId,
            ticket: data.ticket,
            requestId: playbackSessionId(),
            hlsAvailable: data.hlsAvailable === true,
            hlsProfiles: Array.isArray(data.hlsProfiles)
              ? data.hlsProfiles
              : [],
          },
          expiresAt: Date.now() + expiresIn * 1000,
        };
        preloadControllerRef.current = null;
      })
      .catch((error) => {
        if (error?.name !== 'AbortError') {
          console.warn('[PLAYBACK] Next-track authorization preload failed.', {
            requestId,
          });
        }
        if (preloadControllerRef.current === controller) {
          preloadControllerRef.current = null;
          preloadedTicketRef.current = null;
        }
      });
  }, [
    activeTrack?.duration,
    activeTrack?.id,
    currentIndex,
    currentQueue,
    queueSignature,
    repeat,
    shuffle,
    token,
  ]);

  useEffect(() => {
    const preload = preloadedTicketRef.current;
    if (preload && preload.queueSignature !== queueSignature) {
      preloadControllerRef.current?.abort();
      preloadControllerRef.current = null;
      preloadedTicketRef.current = null;
    }
  }, [queueSignature]);

  // Audio elements cannot attach an Authorization header. Obtain a short-lived,
  // track-scoped ticket using the normal Bearer-authenticated API instead.
  useEffect(() => {
    const track = activeTrack;
    const trackId = track?.id ? String(track.id) : '';

    const needsTicket = Boolean(
      trackId &&
      token &&
      track?.playable !== false &&
      !track?.audioUrl &&
      !(track?.source === 'youtube' && track?.youtubeId),
    );

    // Do not clear an existing grant on every effect run. During a ticket
    // refresh, the current URL remains valid while the replacement is fetched.
    // streamUrl already rejects grants belonging to a different track.
    if (!needsTicket) {
      return undefined;
    }

    const controller = new AbortController();
    let refreshTimer;

    const requestTicket = async () => {
      const requestId = playbackSessionId();
      try {
        setIsLoadingAudio(true);
        const response = await fetch(
          `${API_BASE_URL}/api/tracks/${encodeURIComponent(trackId)}/playback-ticket`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'X-Request-ID': requestId,
            },
            signal: controller.signal,
          },
        );

        if (!response.ok) {
          throw new Error(`Playback authorization failed (HTTP ${response.status})`);
        }

        const data = await response.json();
        if (!data?.ticket) {
          throw new Error('Playback authorization response did not contain a ticket');
        }

        if (!controller.signal.aborted) {
          setPlaybackGrant({
            trackId,
            ticket: data.ticket,
            requestId: playbackSessionId(),
            hlsAvailable: data.hlsAvailable === true,
            hlsProfiles: Array.isArray(data.hlsProfiles)
              ? data.hlsProfiles
              : [],
          });
          setPlaybackError('');
          // Refresh shortly before the backend's ten-minute ticket expires.
          const expiresIn = Number(data.expiresIn) || 600;
          refreshTimer = window.setTimeout(
            requestTicket,
            Math.max(60, expiresIn - 60) * 1000,
          );
        }
      } catch (error) {
        if (error?.name === 'AbortError') return;
        console.error('[Player] Playback ticket request failed:', error);
        setPlaybackError(error?.message || 'Unable to authorize audio playback.');
        setIsPlaying(false);
        setIsLoadingAudio(false);
      }
    };

    const preloaded = preloadedTicketRef.current;
    if (
      preloaded?.trackId === trackId &&
      preloaded.grant &&
      preloaded.expiresAt > Date.now() + 30_000
    ) {
      setPlaybackGrant(preloaded.grant);
      setPlaybackError('');
      preloadedTicketRef.current = null;
      const refreshInMs = Math.max(
        1_000,
        preloaded.expiresAt - Date.now() - 60_000,
      );
      refreshTimer = window.setTimeout(requestTicket, refreshInMs);
    } else {
      requestTicket();
    }

    return () => {
      controller.abort();
      if (refreshTimer) window.clearTimeout(refreshTimer);
    };
  }, [
    activeTrack?.id,
    activeTrack?.playable,
    activeTrack?.audioUrl,
    activeTrack?.source,
    activeTrack?.youtubeId,
    setIsPlaying,
    token,
  ]);

  const streamUrl = useMemo(() => {
    if (!activeTrack) return '';

    // YouTube uses its own endpoint and does not use a MEGA playback ticket.
    if (activeTrack.source === 'youtube' && activeTrack.youtubeId) {
      const url = new URL(`${API_BASE_URL}/api/share/youtube/audio`);
      url.searchParams.set('id', activeTrack.youtubeId);
      return url.toString();
    }

    if (activeTrack.playable === false) return '';
    if (activeTrack.audioUrl) return activeTrack.audioUrl;

    const trackId = String(activeTrack.id || '');
    if (!trackId || playbackGrant?.trackId !== trackId || !playbackGrant.ticket) {
      return '';
    }

    const url = new URL(
      `${API_BASE_URL}/api/tracks/${encodeURIComponent(trackId)}/play`,
    );
    url.searchParams.set('ticket', playbackGrant.ticket);
    url.searchParams.set('rid', playbackGrant.requestId);
    return url.toString();
  }, [
    activeTrack?.id,
    activeTrack?.playable,
    activeTrack?.audioUrl,
    activeTrack?.source,
    activeTrack?.youtubeId,
    playbackGrant,
  ]);

  const hlsStreamUrl = useMemo(() => {
    const trackId = activeTrack?.id == null
      ? ''
      : String(activeTrack.id);
    if (
      !trackId ||
      activeTrack?.audioUrl ||
      activeTrack?.source === 'youtube' ||
      hlsFallbackTrackId === trackId ||
      playbackGrant?.trackId !== trackId ||
      playbackGrant?.hlsAvailable !== true ||
      !playbackGrant.ticket
    ) {
      return '';
    }

    const profiles = playbackGrant.hlsProfiles.map((profile) => String(profile).toLowerCase());
    const useManualProfile =
      playbackQuality !== 'auto' &&
      profiles.includes(playbackQuality);
    const playlistPath = useManualProfile
      ? `/hls/${playbackQuality}/index.m3u8`
      : '/hls/master.m3u8';
    const url = new URL(
      `${API_BASE_URL}/api/tracks/${encodeURIComponent(trackId)}${playlistPath}`,
    );
    url.searchParams.set('ticket', playbackGrant.ticket);
    url.searchParams.set('rid', playbackGrant.requestId);
    return url.toString();
  }, [
    activeTrack?.id,
    activeTrack?.audioUrl,
    activeTrack?.source,
    hlsFallbackTrackId,
    playbackQuality,
    playbackGrant,
  ]);
  const availableAudioQualities = useMemo(() => (
    Array.isArray(playbackGrant?.hlsProfiles)
      ? playbackGrant.hlsProfiles.map((profile) => String(profile).toLowerCase())
      : []
  ), [playbackGrant?.hlsProfiles]);
  const isHlsAvailable = Boolean(
    playbackGrant?.trackId === String(activeTrack?.id || '') &&
    playbackGrant?.hlsAvailable &&
    availableAudioQualities.length > 0 &&
    hlsFallbackTrackId !== String(activeTrack?.id || '')
  );
  const effectivePlaybackQuality =
    playbackQuality !== 'auto' &&
    availableAudioQualities.includes(playbackQuality)
      ? playbackQuality
      : 'auto';
  const qualityFallbackMessage =
    playbackGrant?.hlsAvailable &&
    hlsFallbackTrackId === String(activeTrack?.id || '')
      ? 'Adaptive playback unavailable; using standard stream'
      : isHlsAvailable && playbackQuality !== 'auto' && effectivePlaybackQuality === 'auto'
      ? `${playbackQuality.replace('_', ' ')} unavailable; using Auto`
      : isHlsAvailable
        ? (effectivePlaybackQuality === 'auto' ? 'Auto quality' : `${effectivePlaybackQuality.replace('_', ' ')} quality`)
        : 'Standard stream';
  const playbackUrl = hlsStreamUrl || streamUrl;

  /*
   * Keep one persistent audio element and synchronize its source ourselves.
   * When a ticket refresh changes the URL for the same track, preserve its
   * playback position and playing state.
   */
  useEffect(() => {
    const audio = audioRef.current;

    if (!audio) {
      return;
    }
    const cleanupHls = () => {
      hlsCleanupRef.current?.();
      hlsCleanupRef.current = null;
    };

    const trackId = activeTrack?.id == null
      ? null
      : String(activeTrack.id);

    // No active track: release the source.
    if (!trackId) {
      if (sourceUrlRef.current || audio.hasAttribute('src')) {
        sourceSwitchRef.current = true;
        cleanupHls();
        pauseAudio(audio);
        audio.removeAttribute('src');
        audio.load();
      }

      sourceUrlRef.current = '';
      sourceTrackIdRef.current = null;
      pendingSourceRestoreRef.current = null;
      sourceSwitchRef.current = false;
      setIsLoadingAudio(false);
      return cleanupHls;
    }

    // A ticket may still be loading for a newly selected protected track.
    // Remove the previous track's source, but keep the autoplay intent in
    // isPlaying so the new source can start when it becomes available.
    if (!streamUrl) {
      if (
        sourceUrlRef.current &&
        sourceTrackIdRef.current !== trackId
      ) {
        sourceSwitchRef.current = true;
        cleanupHls();
        pauseAudio(audio);
        audio.removeAttribute('src');
        audio.load();

        sourceUrlRef.current = '';
        sourceTrackIdRef.current = null;
        pendingSourceRestoreRef.current = null;
      }

      if (activeTrack.playable === false) {
        setIsLoadingAudio(false);
      } else {
        setIsLoadingAudio(true);
      }

      return cleanupHls;
    }

    const canUseHls = hlsStreamUrl && supportsHls(audio);
    const nextPlaybackUrl = canUseHls ? hlsStreamUrl : streamUrl;
    if (hlsStreamUrl && !canUseHls) {
      setHlsFallbackTrackId(trackId);
    }

    // Never reload an unchanged URL. This is important for uninterrupted
    // playback and for seeking, which should only change currentTime.
    if (
      sourceUrlRef.current === nextPlaybackUrl &&
      sourceTrackIdRef.current === trackId
    ) {
      return cleanupHls;
    }

    const sameTrack =
      sourceTrackIdRef.current === trackId &&
      Boolean(sourceUrlRef.current);

    const wasPlaying = !audio.paused && !audio.ended;
    const previousTime = Number.isFinite(audio.currentTime)
      ? Math.max(0, audio.currentTime)
      : 0;

    pendingSourceRestoreRef.current = sameTrack
      ? {
        trackId,
        currentTime: previousTime,
        wasPlaying,
      }
      : null;

    sourceSwitchRef.current = true;

    // Pause first, then replace the source. Pause events generated by this
    // switch are ignored until the new source's metadata is processed.
    cleanupHls();
    pauseAudio(audio);

    sourceTrackIdRef.current = trackId;
    sourceUrlRef.current = nextPlaybackUrl;

    setIsLoadingAudio(true);

    if (canUseHls) {
      try {
        hlsCleanupRef.current = attachHlsSource(
          audio,
          hlsStreamUrl,
          () => {
            if (sourceTrackIdRef.current === trackId) {
              cleanupHls();
              sourceUrlRef.current = '';
              setHlsFallbackTrackId(trackId);
              setPlaybackError('Adaptive playback failed; switching to standard streaming.');
            }
          },
          sendPlaybackMetric,
        );
      } catch {
        sourceUrlRef.current = '';
        setHlsFallbackTrackId(trackId);
        setPlaybackError('Adaptive playback is unavailable; switching to standard streaming.');
      }
    } else {
      audio.src = streamUrl;
      audio.load();
    }

    return cleanupHls;
  }, [
    streamUrl,
    hlsStreamUrl,
    activeTrack?.id,
    activeTrack?.playable,
    pauseAudio,
    sendPlaybackMetric,
  ]);

  /*

   * Keep audio volume synchronized with the centralized settings state.

   */

  useEffect(() => {

    const audio = audioRef.current;



    if (!audio) {

      return;

    }



    audio.volume = clampVolume(volume);

  }, [volume]);



  /*

   * Stop and fully release the audio element when the user logs out.

   *

   * PlayerProvider intentionally stays mounted across route changes, so

   * changing authentication state alone does not destroy the <audio> node.

   */

  useEffect(() => {

    if (token) {

      return;

    }



    const audio = audioRef.current;



    if (!audio) {

      return;

    }



    pauseAudio(audio);

    audio.currentTime = 0;

    audio.removeAttribute('src');

    audio.load();

    sourceUrlRef.current = '';
    sourceTrackIdRef.current = null;
    pendingSourceRestoreRef.current = null;
    sourceSwitchRef.current = false;
    setPlaybackGrant(null);



    setIsPlaying(false);

    setCurrentTime(0);

    setDuration(0);

    setIsLoadingAudio(false);

    setPlaybackError('');

    restoredPositionTrackRef.current = null;

  }, [token, pauseAudio, setIsPlaying]);



  /*

   * Restore the last active track once after the library is available.

   *

   * This effect deliberately does NOT depend on activeIndex. Updating

   * activeIndex is the effect's output, so subscribing to it would allow a

   * parent that recreates the setter/array to create an update loop.

   */

  useEffect(() => {

    if (

      initialRestoreDoneRef.current ||

      normalizedTracks.length === 0 ||

      !serverRestoreComplete

    ) {

      return;

    }



    const savedTrackId =

      activeTrackIdRef.current || readSavedTrackId();



    if (!savedTrackId) {

      initialRestoreDoneRef.current = true;

      return;

    }



    const savedIndex = normalizedTracks.findIndex(

      (track) =>

        String(track.id) === String(savedTrackId),

    );



    if (savedIndex === -1) {

      // Wait for the library to contain the saved track. trackIdsKey will

      // change when the data actually changes.

      return;

    }



    initialRestoreDoneRef.current = true;

    activeTrackIdRef.current = String(

      normalizedTracks[savedIndex].id,

    );



    if (savedIndex !== activeIndexRef.current) {

      activeIndexRef.current = savedIndex;

      setActiveIndex(savedIndex);

    }

  }, [trackIdsKey, normalizedTracks.length, serverRestoreComplete, setActiveIndex]);



  /*

   * Persist the selected track ID.

   */

  const persistTrackId = useCallback((trackId) => {

    if (!trackId) {

      return;

    }



    const normalizedId = String(trackId);

    activeTrackIdRef.current = normalizedId;



    try {

      localStorage.setItem(

        PLAYER_TRACK_STORAGE_KEY,

        normalizedId,

      );

    } catch {

      // Ignore localStorage errors.

    }

  }, []);



  /*

   * Persist ONLY the last active track.

   *

   * This means:

   *   - reload/crash -> the last active song resumes

   *   - changing/explicitly selecting a song -> that song starts at 0

   */

  const persistPlaybackPosition = useCallback(

    ({ force = false, trackId = null, time = null, duration = null } = {}) => {

      const targetTrackId = trackId

        ? String(trackId)

        : String(activeTrackIdRef.current || '');



      if (!targetTrackId) {

        return;

      }



      const now = Date.now();



      if (

        !force &&

        now - lastPersistedAtRef.current <

        PLAYBACK_PERSIST_INTERVAL_MS

      ) {

        return;

      }



      const audio = audioRef.current;



      const currentTime =

        time == null

          ? (audio && Number.isFinite(audio.currentTime)

            ? Math.max(0, audio.currentTime)

            : Math.max(0, latestTimeRef.current))

          : Math.max(0, safeNumber(time));



      const resolvedDuration =

        duration == null

          ? (audio &&

            Number.isFinite(audio.duration) &&

            audio.duration > 0

            ? audio.duration

            : Math.max(0, latestDurationRef.current))

          : Math.max(0, safeNumber(duration));



      const nextState = {

        trackId: targetTrackId,

        currentTime,

        duration: resolvedDuration,

        savedAt: now,

      };



      try {

        localStorage.setItem(

          PLAYER_PLAYBACK_STATE_STORAGE_KEY,

          JSON.stringify(nextState),

        );



        localStorage.removeItem(

          LEGACY_PLAYBACK_POSITIONS_STORAGE_KEY,

        );



        const previousState = savedPlaybackStateRef.current;

        savedPlaybackStateRef.current = nextState;



        if (

          !previousState ||

          String(previousState.trackId) !== targetTrackId ||

          currentTime === 0

        ) {

          restoredPositionTrackRef.current = null;

        }



        lastPersistedAtRef.current = now;

        latestTimeRef.current = currentTime;

        latestDurationRef.current = resolvedDuration;

      } catch {

        // Ignore localStorage quota/access errors.

      }

    },

    [],

  );



  /*

   * Remove the single persisted resume record.

   */

  const clearPlaybackPosition = useCallback(() => {

    savedPlaybackStateRef.current = null;



    try {

      localStorage.removeItem(

        PLAYER_PLAYBACK_STATE_STORAGE_KEY,

      );

      localStorage.removeItem(

        LEGACY_PLAYBACK_POSITIONS_STORAGE_KEY,

      );

    } catch {

      // Ignore localStorage errors.

    }

  }, []);



  /* The backend is the cross-device source of truth. A restore only selects
   * and seeks: it never starts audio without a fresh user gesture. */
  useEffect(() => {
    if (!token) {
      serverRestoreRequestRef.current += 1;
      setServerRestoreComplete(true);
      return undefined;
    }

    const requestId = ++serverRestoreRequestRef.current;
    const controller = new AbortController();
    setServerRestoreComplete(false);

    fetch(`${API_BASE_URL}/api/history/state`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('Unable to restore player state.');
        return response.json();
      })
      .then(({ state }) => {
        if (controller.signal.aborted || requestId !== serverRestoreRequestRef.current || !state?.trackId) return;

        const snapshot = state.trackSnapshot && typeof state.trackSnapshot === 'object'
          ? normalizeTrack(state.trackSnapshot)
          : null;
        const queueSnapshot = Array.isArray(state.queueSnapshot)
          ? state.queueSnapshot.map(normalizeTrack).filter((track) => track?.id)
          : [];
        const candidates = queueSnapshot.length ? queueSnapshot : normalizedTracks;
        const savedIndex = candidates.findIndex((track) => String(track.id) === String(state.trackId));
        const restoredTrack = savedIndex >= 0 ? candidates[savedIndex] : snapshot;

        if (!restoredTrack?.id) {
          setPlaybackError('Your previous track is no longer available.');
          return;
        }

        const nextQueue = candidates.some((track) => String(track.id) === String(restoredTrack.id))
          ? candidates
          : [restoredTrack, ...candidates];
        const nextIndex = nextQueue.findIndex((track) => String(track.id) === String(restoredTrack.id));

        savedPlaybackStateRef.current = {
          trackId: String(restoredTrack.id),
          currentTime: Math.max(0, safeNumber(state.position)),
          duration: Math.max(0, safeNumber(state.duration || restoredTrack.duration)),
          savedAt: Date.parse(state.updatedAt) || Date.now(),
        };
        activeTrackIdRef.current = String(restoredTrack.id);
        setQueue(nextQueue);
        setTracks(nextQueue);
        activeIndexRef.current = nextIndex;
        setActiveIndex(nextIndex);
        setShuffle(Boolean(state.shuffle));
        setRepeat(['off', 'all', 'one'].includes(state.repeatMode) ? state.repeatMode : 'off');
        setIsPlaying(false);
      })
      .catch((error) => {
        if (error?.name !== 'AbortError') console.warn('[Player] Server state restore failed:', error);
      })
      .finally(() => {
        if (!controller.signal.aborted && requestId === serverRestoreRequestRef.current) {
          setServerRestoreComplete(true);
        }
      });

    return () => controller.abort();
  }, [token]);

  /* Batch remote saves while playing and flush whenever playback is paused. */
  useEffect(() => {
    if (!token || !activeTrack?.id || !serverRestoreComplete) return;
    const now = Date.now();
    if (isPlaying && now - lastServerPersistedAtRef.current < 15000) return;
    lastServerPersistedAtRef.current = now;

    const position = Math.floor(Math.max(0, currentTime));
    const payload = {
      trackId: String(activeTrack.id),
      sourceType: activeTrack.source || 'library',
      sourceProvider: activeTrack.source === 'youtube' ? 'youtube' : 'mega',
      youtubeVideoId: activeTrack.youtubeId || null,
      trackSnapshot: playbackTrackSnapshot(activeTrack),
      queue: currentQueue.slice(0, 100).map(playbackTrackSnapshot),
      position,
      duration: Math.floor(Math.max(0, duration || activeTrack.duration || 0)),
      playbackRequested: Boolean(isPlaying),
      paused: !isPlaying,
      repeatMode: repeat,
      shuffle,
      updatedAt: now,
    };

    fetch(`${API_BASE_URL}/api/history/state`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => { });

    if (activeTrack.source !== 'youtube') {
      fetch(`${API_BASE_URL}/api/history`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ trackId: String(activeTrack.id), position }),
      }).catch(() => { });
    }
  }, [token, activeTrack, currentQueue, currentTime, duration, isPlaying, repeat, shuffle, serverRestoreComplete]);



  /*
   * Start playback only when the current source is ready. Waiting for
   * canplay avoids calling play() against a source that has just changed.
   */
  useEffect(() => {
    const audio = audioRef.current;

    if (!audio || !playbackUrl || !isPlaying) {
      return undefined;
    }

    let cancelled = false;

    const attemptPlayback = () => {
      if (cancelled || !audioRef.current) {
        return;
      }

      if (
        sourceTrackIdRef.current !== String(activeTrack?.id || '') ||
        !sourceUrlRef.current ||
        pendingSourceRestoreRef.current
      ) {
        return;
      }

      if (audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
        return;
      }

      if (!audio.paused) {
        return;
      }

      requestAudioPlayback(audio);
    };

    audio.addEventListener('canplay', attemptPlayback);
    audio.addEventListener('loadedmetadata', attemptPlayback);

    attemptPlayback();

    return () => {
      cancelled = true;
      audio.removeEventListener('canplay', attemptPlayback);
      audio.removeEventListener('loadedmetadata', attemptPlayback);
    };
  }, [
    playbackUrl,
    activeTrack?.id,
    isPlaying,
    requestAudioPlayback,
  ]);

  /*

   * Add a track transition to history.

   */

  const pushHistory = useCallback((trackId) => {

    if (!trackId) {

      return;

    }



    historyRef.current = [

      ...historyRef.current.filter(

        (id) => String(id) !== String(trackId),

      ),

      trackId,

    ].slice(-50);

  }, []);



  /*

   * Select a track by ID.

   */

  const selectTrack = useCallback(

    (

      trackId,

      queueTracks = tracks,

      shouldPlay = true,

    ) => {

      const nextQueue =

        Array.isArray(queueTracks) &&

          queueTracks.length

          ? queueTracks

          : tracks;



      const nextNormalizedTracks =

        nextQueue.map(normalizeTrack);



      const nextIndex =

        nextNormalizedTracks.findIndex(

          (track) =>

            String(track.id) === String(trackId),

        );



      if (nextIndex < 0) {

        return;

      }



      const nextTrack =

        nextNormalizedTracks[nextIndex];



      if (

        activeTrack?.id &&

        String(activeTrack.id) !== String(nextTrack.id)

      ) {

        maybeSendSkipFeedback();
        pushHistory(activeTrack.id);

      }



      // Explicit selection is always a restart, even if it is the same song.

      persistTrackId(nextTrack.id);

      persistPlaybackPosition({

        force: true,

        trackId: nextTrack.id,

        time: 0,

        duration: nextTrack.duration,

      });



      pendingSourceRestoreRef.current = null;
      const sameTrack = Boolean(
        activeTrack?.id &&
        String(activeTrack.id) === String(nextTrack.id),
      );

      const audio = audioRef.current;
      const sameSource = Boolean(
        sameTrack &&
        playbackUrl &&
        sourceUrlRef.current === playbackUrl,
      );

      if (audio) {

        if (!sameTrack || !shouldPlay) {
          pauseAudio(audio);
        }

        try {

          audio.currentTime = 0;

        } catch {

          // Ignore while the source is changing.

        }

      }



      latestTimeRef.current = 0;

      latestDurationRef.current =

        Math.max(0, safeNumber(nextTrack.duration));

      setCurrentTime(0);

      setDuration(nextTrack.duration || 0);



      setTracks(nextQueue);

      setQueue(nextNormalizedTracks);

      activeIndexRef.current = nextIndex;

      setActiveIndex(nextIndex);



      if (!canResolvePlayback(nextTrack)) {

        setIsPlaying(false);

        setPlaybackError(

          'This track is not available for playback.',

        );

        return;

      }



      setPlaybackError('');

      setIsPlaying(shouldPlay);
      if (shouldPlay && sameSource && audio?.paused) {
        requestAudioPlayback(audio);
      }

    },

    [

      tracks,

      setTracks,

      setQueue,

      setActiveIndex,

      persistPlaybackPosition,

      persistTrackId,

      activeTrack?.id,

      pushHistory,

      pauseAudio,
      requestAudioPlayback,
      maybeSendSkipFeedback,

      playbackUrl,

      setIsPlaying,

    ],

  );



  /*

   * Play a track by index.

   */

  const playTrackAt = useCallback(

    (nextIndex) => {

      if (normalizedTracks.length === 0) {

        return;

      }



      const wrappedIndex =

        (nextIndex + normalizedTracks.length) %

        normalizedTracks.length;



      const nextTrack =

        normalizedTracks[wrappedIndex];



      if (!canResolvePlayback(nextTrack)) {

        setActiveIndex(wrappedIndex);

        setIsPlaying(false);

        setPlaybackError(

          'This track is not available for playback.',

        );

        return;

      }



      if (

        activeTrack?.id &&

        String(activeTrack.id) !== String(nextTrack.id)

      ) {

        maybeSendSkipFeedback();
        pushHistory(activeTrack.id);

      }



      persistTrackId(nextTrack.id);

      persistPlaybackPosition({

        force: true,

        trackId: nextTrack.id,

        time: 0,

        duration: nextTrack.duration,

      });



      const audio = audioRef.current;

      if (audio) {

        pauseAudio(audio);

        try {

          audio.currentTime = 0;

        } catch {

          // Ignore while media is changing source.

        }

      }



      latestTimeRef.current = 0;

      latestDurationRef.current =

        Math.max(0, safeNumber(nextTrack.duration));

      setCurrentTime(0);

      setDuration(nextTrack.duration || 0);

      activeIndexRef.current = wrappedIndex;

      setActiveIndex(wrappedIndex);

      setPlaybackError('');

      setIsPlaying(true);

    },

    [

      normalizedTracks,

      setActiveIndex,

      persistTrackId,

      persistPlaybackPosition,

      activeTrack?.id,

      pushHistory,

      pauseAudio,
      maybeSendSkipFeedback,

      setIsPlaying,

    ],

  );



  /*

   * Return a valid playable index.

   */

  const findPlayableIndex = useCallback(

    (startIndex, direction) => {

      const length = normalizedTracks.length;



      if (!length) {

        return -1;

      }



      let index = startIndex;



      for (let step = 0; step < length; step += 1) {

        index =

          (index + direction + length) %

          length;



        if (canResolvePlayback(normalizedTracks[index])) {

          return index;

        }

      }



      return -1;

    },

    [normalizedTracks],

  );



  /*

   * Centralized Next.

   */

  const nextTrack = useCallback(() => {

    const playbackQueue =

      queue.length > 0 ? queue : normalizedTracks;



    if (playbackQueue.length === 0) {

      return;

    }



    let nextIndex = -1;



    if (shuffle && playbackQueue.length > 1) {

      const candidates = playbackQueue

        .map((_, index) => index)

        .filter((index) => index !== currentIndex);



      const playableCandidates =

        candidates.filter(

          (index) => canResolvePlayback(playbackQueue[index]),

        );



      const source =

        playableCandidates.length

          ? playableCandidates

          : candidates;



      nextIndex =

        source[

        Math.floor(Math.random() * source.length)

        ];

    } else {

      let index = currentIndex;



      for (

        let step = 0;

        step < playbackQueue.length;

        step += 1

      ) {

        index =

          (index + 1 + playbackQueue.length) %

          playbackQueue.length;



        if (canResolvePlayback(playbackQueue[index])) {

          nextIndex = index;

          break;

        }

      }

    }



    if (nextIndex < 0) {

      setIsPlaying(false);

      return;

    }



    const next = playbackQueue[nextIndex];



    if (activeTrack?.id) {

      maybeSendSkipFeedback();
      pushHistory(activeTrack.id);

    }



    persistTrackId(next.id);

    persistPlaybackPosition({

      force: true,

      trackId: next.id,

      time: 0,

      duration: next.duration,

    });



    const audio = audioRef.current;

    if (audio) {

      pauseAudio(audio);

      try {

        audio.currentTime = 0;

      } catch {

        // Ignore while media is changing source.

      }

    }



    latestTimeRef.current = 0;

    latestDurationRef.current =

      Math.max(0, safeNumber(next.duration));

    setCurrentTime(0);

    setDuration(next.duration || 0);

    activeIndexRef.current = nextIndex;

    setActiveIndex(nextIndex);

    setPlaybackError('');

    setIsPlaying(true);

  }, [

    normalizedTracks,

    queue,

    shuffle,

    currentIndex,

    activeTrack?.id,

    pushHistory,

    persistPlaybackPosition,

    persistTrackId,

    setActiveIndex,

    pauseAudio,
    maybeSendSkipFeedback,

    setIsPlaying,

  ]);



  /*

   * Centralized Previous.

   *

   * If the current song is more than 3 seconds in, Previous first

   * seeks to the beginning. Otherwise it changes the track.

   */

  const previousTrack = useCallback(() => {

    const audio = audioRef.current;



    if (audio && audio.currentTime > 3) {

      audio.currentTime = 0;

      setCurrentTime(0);

      latestTimeRef.current = 0;

      persistPlaybackPosition({

        force: true,

        time: 0,

      });

      return;

    }



    const playbackQueue =

      queue.length > 0 ? queue : normalizedTracks;



    let previousIndex = -1;



    if (shuffle && historyRef.current.length > 0) {

      const previousId =

        historyRef.current[

        historyRef.current.length - 1

        ];



      historyRef.current =

        historyRef.current.slice(0, -1);



      previousIndex =

        playbackQueue.findIndex(

          (track) =>

            String(track.id) ===

            String(previousId),

        );

    }



    if (previousIndex < 0) {

      let index = currentIndex;



      for (

        let step = 0;

        step < playbackQueue.length;

        step += 1

      ) {

        index =

          (index - 1 + playbackQueue.length) %

          playbackQueue.length;



        if (canResolvePlayback(playbackQueue[index])) {

          previousIndex = index;

          break;

        }

      }

    }



    if (previousIndex < 0) {

      return;

    }



    const previous =

      playbackQueue[previousIndex];



    persistTrackId(previous.id);

    persistPlaybackPosition({

      force: true,

      trackId: previous.id,

      time: 0,

      duration: previous.duration,

    });



    if (audio) {

      pauseAudio(audio);

      try {

        audio.currentTime = 0;

      } catch {

        // Ignore while media is changing source.

      }

    }



    latestTimeRef.current = 0;

    latestDurationRef.current =

      Math.max(0, safeNumber(previous.duration));

    setCurrentTime(0);

    setDuration(previous.duration || 0);

    activeIndexRef.current = previousIndex;

    setActiveIndex(previousIndex);

    setPlaybackError('');

    setIsPlaying(true);

  }, [

    normalizedTracks,

    queue,

    shuffle,

    currentIndex,

    findPlayableIndex,

    persistPlaybackPosition,

    persistTrackId,

    setActiveIndex,

    pauseAudio,
    maybeSendSkipFeedback,

    setIsPlaying,

  ]);



  /*

   * Explicitly stop and release the current audio source.

   *

   * This is different from only calling setIsPlaying(false):

   * React state changes do not pause the underlying HTMLAudioElement.

   */

  const stopPlayback = useCallback(() => {

    const audio = audioRef.current;



    if (audio) {

      pauseAudio(audio);

      try {
        audio.currentTime = 0;
      } catch {
        // Ignore if media metadata is not available yet.
      }

    }



    latestPlayingRef.current = false;

    latestTimeRef.current = 0;

    latestDurationRef.current = 0;



    clearPlaybackPosition();

    restoredPositionTrackRef.current = null;



    setIsPlaying(false);

    setCurrentTime(0);

    setDuration(0);

    setIsLoadingAudio(false);

    setPlaybackError('');

  }, [clearPlaybackPosition, pauseAudio, setIsPlaying]);

  const setSleepTimer = useCallback((minutes) => {
    const durationMinutes = Number(minutes);
    if (!SLEEP_TIMER_PRESETS.includes(durationMinutes)) {
      setPlaybackError('Sleep timer must be 15, 30, 45, or 60 minutes.');
      return;
    }

    const endsAt = Date.now() + durationMinutes * 60_000;
    sleepTimerExpiryHandledRef.current = false;
    setSleepTimerMinutes(durationMinutes);
    setSleepTimerEndsAt(endsAt);
    setSleepTimerRemainingMs(endsAt - Date.now());
  }, []);

  const clearSleepTimer = useCallback(() => {
    sleepTimerExpiryHandledRef.current = false;
    setSleepTimerMinutes(null);
    setSleepTimerEndsAt(null);
    setSleepTimerRemainingMs(0);
  }, []);

  useEffect(() => {
    if (!sleepTimerEndsAt) {
      return undefined;
    }

    const updateRemaining = () => {
      const remaining = Math.max(0, sleepTimerEndsAt - Date.now());
      setSleepTimerRemainingMs(remaining);
      if (remaining === 0) {
        if (sleepTimerExpiryHandledRef.current) {
          return;
        }
        sleepTimerExpiryHandledRef.current = true;
        setSleepTimerMinutes(null);
        setSleepTimerEndsAt(null);
        stopPlayback();
      }
    };

    updateRemaining();
    const interval = setInterval(updateRemaining, 1000);
    return () => clearInterval(interval);
  }, [sleepTimerEndsAt, stopPlayback]);



  /*

   * Play / pause.

   */

  const togglePlayback = useCallback(() => {

    const audio = audioRef.current;



    if (!audio) {
      return;
    }

    if (playbackIntentRef.current || !audio.paused) {
      persistPlaybackPosition({ force: true });
      setIsPlaying(false);
      pauseAudio(audio);
      return;
    }

    if (!streamUrl) {
      if (!canResolvePlayback(activeTrack)) {
        setPlaybackError('This track is not available for playback.');
        return;
      }

      const requiresTicket = Boolean(
        activeTrack &&
        !activeTrack.audioUrl &&
        !(activeTrack.source === 'youtube' && activeTrack.youtubeId)
      );

      if (requiresTicket && !token) {
        setPlaybackError('Please sign in to play this track.');
        return;
      }

      // The playback ticket may still be loading. Preserve the user's play
      // intent; the source-ready effect will start playback once it arrives.
      setPlaybackError('');
      setIsLoadingAudio(true);
      beginStartupAttempt(activeTrack.id);
      setIsPlaying(true);
      return;
    }



    setPlaybackError('');

    requestAudioPlayback(audio);

  }, [
    streamUrl,
    activeTrack,
    token,
    persistPlaybackPosition,
    pauseAudio,
    requestAudioPlayback,

    beginStartupAttempt,
    setIsPlaying,
  ]);



  /*

   * Seek.

   */

  const seekTo = useCallback(

    (value) => {

      const audio = audioRef.current;

      const nextTime = Number(value);



      if (!Number.isFinite(nextTime)) {

        return;

      }



      setCurrentTime(nextTime);
      feedbackRef.current.lastPosition = Math.max(0, Math.floor(nextTime * 1000));

      if (audio) {
        if (
          !audio.paused &&
          seekStartedAtRef.current === null
        ) {
          seekStartedAtRef.current = Date.now();
        }
        try {
          audio.currentTime = nextTime;
        } catch {
          // Ignore invalid seek.
          seekStartedAtRef.current = null;
        }
      }



      persistPlaybackPosition({

        force: true,

        time: nextTime,

      });

    },

    [persistPlaybackPosition],

  );



  /*

   * Volume.

   */

  const handleVolumeChange = useCallback(

    (eventOrValue) => {

      const rawValue =

        typeof eventOrValue === 'object'

          ? eventOrValue.target.value

          : eventOrValue;



      const nextVolume =

        clampVolume(rawValue);



      setVolume(nextVolume);

    },

    [setVolume],

  );



  /*

   * Shuffle toggle.

   */

  const toggleShuffle = useCallback(() => {

    setShuffle((previous) => !previous);

  }, []);



  /*

   * Repeat cycles:

   * off -> all -> one -> off

   */

  const cycleRepeat = useCallback(() => {

    setRepeat((previous) => {

      if (previous === 'off') {

        return 'all';

      }



      if (previous === 'all') {

        return 'one';

      }



      return 'off';

    });

  }, []);



  /*

   * Allow UI components to explicitly set a repeat mode.

   */

  const setRepeatMode = useCallback((mode) => {

    if (

      mode === 'off' ||

      mode === 'all' ||

      mode === 'one'

    ) {

      setRepeat(mode);

    }

  }, []);



  /*

   * Automatically move to the next track.

   */

  const handleEnded = useCallback(() => {

    sendPlaybackFeedback('COMPLETE', latestDurationRef.current, latestDurationRef.current);

    if (normalizedTracks.length === 0) {

      clearPlaybackPosition();

      setIsPlaying(false);

      return;

    }



    if (repeat === 'one') {

      const audio = audioRef.current;



      if (audio) {

        audio.currentTime = 0;

        latestTimeRef.current = 0;

        persistPlaybackPosition({

          force: true,

          time: 0,

        });



        requestAudioPlayback(audio, 'Playback could not restart.');

      }



      return;

    }



    // A fully finished song has no resume point.

    clearPlaybackPosition();

    latestTimeRef.current = 0;



    if (

      shuffle &&

      normalizedTracks.length > 1

    ) {

      nextTrack();

      return;

    }



    const nextIndex = currentIndex + 1;



    if (nextIndex >= normalizedTracks.length) {

      if (repeat !== 'all') {

        setCurrentTime(0);

        setIsPlaying(false);

        return;

      }



      const firstPlayable =

        normalizedTracks.findIndex(

          (track) => canResolvePlayback(track),

        );



      if (firstPlayable < 0) {

        setCurrentTime(0);

        setIsPlaying(false);

        return;

      }



      const next =

        normalizedTracks[firstPlayable];



      if (activeTrack?.id) {

        pushHistory(activeTrack.id);

      }



      persistTrackId(next.id);

      persistPlaybackPosition({

        force: true,

        trackId: next.id,

        time: 0,

        duration: next.duration,

      });

      setCurrentTime(0);

      setDuration(next.duration || 0);

      latestTimeRef.current = 0;

      latestDurationRef.current =

        Math.max(0, safeNumber(next.duration));

      activeIndexRef.current = firstPlayable;

      setActiveIndex(firstPlayable);

      setPlaybackError('');

      setIsPlaying(true);

      return;

    }



    const nextIndexPlayable =

      findPlayableIndex(currentIndex, 1);



    if (nextIndexPlayable < 0) {

      setCurrentTime(0);

      setIsPlaying(false);

      return;

    }



    const next =

      normalizedTracks[nextIndexPlayable];



    if (activeTrack?.id) {

      maybeSendSkipFeedback();
      pushHistory(activeTrack.id);

    }



    persistTrackId(next.id);

    persistPlaybackPosition({

      force: true,

      trackId: next.id,

      time: 0,

      duration: next.duration,

    });

    setCurrentTime(0);

    setDuration(next.duration || 0);

    latestTimeRef.current = 0;

    latestDurationRef.current =

      Math.max(0, safeNumber(next.duration));

    activeIndexRef.current = nextIndexPlayable;

    setActiveIndex(nextIndexPlayable);

    setPlaybackError('');

    setIsPlaying(true);

  }, [
    sendPlaybackFeedback,

    normalizedTracks,

    repeat,

    shuffle,

    nextTrack,

    currentIndex,

    findPlayableIndex,

    activeTrack?.id,

    pushHistory,

    persistPlaybackPosition,

    persistTrackId,

    clearPlaybackPosition,

    setActiveIndex,

    requestAudioPlayback,

    setIsPlaying,

  ]);



  /*

   * Persist the current track before the document is hidden/unloaded.

   */

  useEffect(() => {

    const persistBeforeExit = () => {

      persistPlaybackPosition({ force: true });

    };



    const handleVisibilityChange = () => {

      if (document.visibilityState === 'hidden') {

        persistPlaybackPosition({ force: true });

      }

    };



    window.addEventListener('pagehide', persistBeforeExit);

    window.addEventListener('beforeunload', persistBeforeExit);

    window.addEventListener('freeze', persistBeforeExit);

    document.addEventListener(

      'visibilitychange',

      handleVisibilityChange,

    );



    return () => {

      window.removeEventListener('pagehide', persistBeforeExit);

      window.removeEventListener('beforeunload', persistBeforeExit);

      window.removeEventListener('freeze', persistBeforeExit);

      document.removeEventListener(

        'visibilitychange',

        handleVisibilityChange,

      );

    };

  }, [persistPlaybackPosition]);



  /*

   * Audio event handlers for the ONE persistent audio element.

   */

  const audioProps = useMemo(

    () => ({

      ref: audioRef,

      preload: 'metadata',



      onCanPlay: () => {

        setIsLoadingAudio(false);

      },

      onWaiting: (event) => {
        if (!event.currentTarget.paused) {
          setIsLoadingAudio(true);
          if (
            firstAudioRecordedRef.current &&
            latestPlayingRef.current &&
            bufferingStartedAtRef.current === null
          ) {
            bufferingStartedAtRef.current = Date.now();
          }
        }
      },



      onLoadStart: () => {

        setIsLoadingAudio(true);

      },



      onLoadedMetadata: (event) => {

        const audio = event.currentTarget;

        const mediaDuration = audio.duration;

        const nextDuration =

          Number.isFinite(mediaDuration)

            ? mediaDuration

            : activeTrack?.duration || 0;



        setDuration(nextDuration);

        latestDurationRef.current = nextDuration;



        const trackId = activeTrack?.id;

        const pendingRestore = pendingSourceRestoreRef.current;

        if (
          pendingRestore &&
          trackId &&
          String(pendingRestore.trackId) === String(trackId)
        ) {
          const maxTime =
            Number.isFinite(nextDuration) && nextDuration > 0
              ? nextDuration
              : Number.MAX_SAFE_INTEGER;

          const restoredTime = Math.min(
            Math.max(0, safeNumber(pendingRestore.currentTime)),
            maxTime,
          );

          try {
            audio.currentTime = restoredTime;
          } catch {
            // Some browsers delay seeking until media is sufficiently ready.
          }

          setCurrentTime(restoredTime);
          latestTimeRef.current = restoredTime;
          restoredPositionTrackRef.current = String(trackId);
          pendingSourceRestoreRef.current = null;
          sourceSwitchRef.current = false;
          setIsLoadingAudio(false);

          if (pendingRestore.wasPlaying && playbackIntentRef.current) {
            requestAudioPlayback(audio, 'Playback could not resume.');
          }

          return;
        }

        sourceSwitchRef.current = false;

        const savedState = savedPlaybackStateRef.current;

        if (

          trackId &&

          savedState &&

          String(savedState.trackId) === String(trackId) &&

          restoredPositionTrackRef.current !== String(trackId)

        ) {

          const maxTime =

            Number.isFinite(nextDuration) && nextDuration > 0

              ? nextDuration

              : Number.MAX_SAFE_INTEGER;



          const restoredTime = Math.min(

            Math.max(0, safeNumber(savedState.currentTime)),

            maxTime,

          );



          try {

            audio.currentTime = restoredTime;

          } catch {

            // Some browsers delay seeking until media is sufficiently ready.

          }



          setCurrentTime(restoredTime);

          latestTimeRef.current = restoredTime;

          restoredPositionTrackRef.current = String(trackId);

        }



        setIsLoadingAudio(false);

      },



      onTimeUpdate: (event) => {

        const audio = event.currentTarget;

        const nextTime = Number.isFinite(audio.currentTime)

          ? Math.max(0, audio.currentTime)

          : 0;



        latestTimeRef.current = nextTime;



        if (

          Number.isFinite(audio.duration) &&

          audio.duration > 0

        ) {

          latestDurationRef.current = audio.duration;

        }



        setCurrentTime(nextTime);
        preloadNextPlaybackTicket(audio);
        sendPlaybackFeedback('PROGRESS', nextTime, audio.duration);
        persistPlaybackPosition();

      },



      onPlay: (event) => {
        if (!playbackIntentRef.current) {
          pauseAudio(event.currentTarget);
          return;
        }

        latestPlayingRef.current = true;
        sendPlaybackFeedback('PLAY', event.currentTarget.currentTime, event.currentTarget.duration);
        setIsPlaying(true);

        setIsLoadingAudio(false);

      },

      onPlaying: () => {
        if (!playbackIntentRef.current) {
          pauseAudio(audioRef.current);
          return;
        }

        latestPlayingRef.current = true;
        const trackId = String(activeTrackIdRef.current || '');
        const startupAttempt = startupAttemptRef.current;
        if (
          startupAttempt?.trackId === trackId &&
          !firstAudioRecordedRef.current
        ) {
          sendPlaybackMetric(
            'FIRST_AUDIO',
            Date.now() - startupAttempt.startedAt,
          );
          firstAudioRecordedRef.current = true;
          startupAttemptRef.current = null;
        }

        const bufferingStartedAt = bufferingStartedAtRef.current;
        if (bufferingStartedAt !== null) {
          sendPlaybackMetric(
            'REBUFFER',
            Math.max(1, Date.now() - bufferingStartedAt),
          );
          bufferingStartedAtRef.current = null;
        }
        setIsPlaying(true);
        setIsLoadingAudio(false);
      },

      onSeeked: () => {
        const seekStartedAt = seekStartedAtRef.current;
        if (seekStartedAt !== null) {
          sendPlaybackMetric('SEEK', Date.now() - seekStartedAt);
        }
        seekStartedAtRef.current = null;
      },



      onPause: (event) => {
        // Changing src intentionally pauses the old media request. Do not
        // interpret that internal pause as a user pressing Pause.
        if (sourceSwitchRef.current || playbackIntentRef.current) {
          return;
        }

        if (!event.currentTarget.paused) return;

        latestPlayingRef.current = false;
        sendPlaybackFeedback('PAUSE', event.currentTarget.currentTime, event.currentTarget.duration);
        setIsPlaying(false);
        persistPlaybackPosition({ force: true });
      },



      onEnded: handleEnded,



      onError: () => {
        if (
          hlsStreamUrl &&
          sourceUrlRef.current === hlsStreamUrl &&
          activeTrack?.id != null
        ) {
          hlsCleanupRef.current?.();
          hlsCleanupRef.current = null;
          sourceUrlRef.current = '';
          setHlsFallbackTrackId(String(activeTrack.id));
          setPlaybackError(
            'Adaptive playback failed; switching to standard streaming.',
          );
          setIsLoadingAudio(true);
          return;
        }

        sourceSwitchRef.current = false;
        pendingSourceRestoreRef.current = null;

        console.warn('[PLAYBACK] Stream request failed.', {
          requestId: playbackGrant?.requestId || '-',
        });

        const startupAttempt = startupAttemptRef.current;
        if (
          startupAttempt &&
          startupAttempt.trackId === String(activeTrackIdRef.current || '') &&
          !firstAudioRecordedRef.current
        ) {
          sendPlaybackMetric(
            'STARTUP_FAILURE',
            Date.now() - startupAttempt.startedAt,
          );
          startupAttemptRef.current = null;
        }

        setIsPlaying(false);

        setIsLoadingAudio(false);

        setPlaybackError(

          'This track could not be streamed. Check the file, token, or backend.',

        );

      },

    }),

    [

      activeTrack?.id,

      activeTrack?.duration,
      playbackGrant?.requestId,
      hlsStreamUrl,
      handleEnded,
      sendPlaybackFeedback,
      sendPlaybackMetric,
      preloadNextPlaybackTicket,

      persistPlaybackPosition,

      requestAudioPlayback,

      pauseAudio,

      setIsPlaying,

    ],

  );



  /*

   * Centralized player API.

   */

  const value = useMemo(

    () => ({

      /*

       * Audio

       */

      audioRef,

      audioProps,



      /*

       * Current track

       */

      activeTrack,

      currentTrack: activeTrack,

      activeIndex,

      currentIndex,



      /*

       * Playback

       */

      isPlaying,

      isLoadingAudio,

      currentTime,

      duration,



      /*

       * Volume

       */

      volume,

      setVolume,

      handleVolumeChange,



      /*

       * Queue

       */

      queue,

      setQueue,



      /*

       * Modes

       */

      shuffle,

      setShuffle,

      toggleShuffle,



      repeat,

      setRepeat,

      setRepeatMode,

      cycleRepeat,



      /*

       * Navigation

       */

      selectTrack,

      playTrackAt,

      nextTrack,

      previousTrack,



      /*

       * Controls

       */

      togglePlayback,
      seekTo,
      stopPlayback,
      sleepTimerMinutes,
      sleepTimerRemainingMs,
      setSleepTimer,
      clearSleepTimer,



      /*

       * Progress / errors

       */

      progressMax,

      progressValue,

      playbackError,

      setPlaybackError,

      playbackQuality,
      setPlaybackQuality,
      availableAudioQualities,
      isHlsAvailable,
      qualityFallbackMessage,

      setIsPlaying,

    }),

    [

      audioProps,

      activeTrack,

      activeIndex,

      currentIndex,

      isPlaying,

      isLoadingAudio,

      currentTime,

      duration,

      volume,

      setVolume,

      handleVolumeChange,

      queue,

      shuffle,

      toggleShuffle,

      repeat,

      setRepeatMode,

      cycleRepeat,

      selectTrack,

      playTrackAt,

      nextTrack,

      previousTrack,

      togglePlayback,
      seekTo,
      stopPlayback,
      sleepTimerMinutes,
      sleepTimerRemainingMs,
      setSleepTimer,
      clearSleepTimer,

      progressMax,

      progressValue,

      playbackError,
      playbackQuality,
      setPlaybackQuality,
      availableAudioQualities,
      isHlsAvailable,
      qualityFallbackMessage,

    ],

  );



  return (

    <PlayerContext.Provider value={value}>

      {/*

       * EXACTLY ONE audio element.

       *

       * No key.

       * No conditional rendering.

       * No audio element in Player.jsx.

       */}

      <audio {...audioProps} />



      {children}

    </PlayerContext.Provider>

  );

}

