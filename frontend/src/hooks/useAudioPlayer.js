import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { API_BASE_URL } from '../api/client';
import { normalizeTrack } from '../utils/track';

const DEFAULT_VOLUME = 1;
const VOLUME_STORAGE_KEY = 'music-player-volume';
const TOKEN_STORAGE_KEYS = ['token', 'accessToken'];

/**
 * Safely read the saved volume.
 */
function getInitialVolume(initialVolume) {
  if (typeof window === 'undefined') {
    return initialVolume;
  }

  try {
    const savedVolume = window.localStorage.getItem(
      VOLUME_STORAGE_KEY,
    );

    if (savedVolume !== null) {
      const parsed = Number(savedVolume);

      if (
        Number.isFinite(parsed) &&
        parsed >= 0 &&
        parsed <= 1
      ) {
        return parsed;
      }
    }
  } catch {
    // localStorage may be unavailable.
  }

  return initialVolume;
}

/**
 * Get the authentication token.
 */
function getAuthToken() {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    for (const key of TOKEN_STORAGE_KEYS) {
      const token = window.localStorage.getItem(key);

      if (token) {
        return token;
      }
    }
  } catch {
    // Ignore storage errors.
  }

  return null;
}

/**
 * Construct an API URL without duplicating slashes.
 */
function getApiUrl(path) {
  const base = String(API_BASE_URL || '').replace(/\/+$/, '');
  const normalizedPath = String(path).replace(/^\/+/, '');

  return `${base}/${normalizedPath}`;
}

/**
 * Read an API error response without assuming valid JSON.
 */
async function readErrorMessage(response) {
  try {
    const data = await response.json();

    return (
      data?.message ||
      data?.error ||
      `Request failed with status ${response.status}.`
    );
  } catch {
    return `Request failed with status ${response.status}.`;
  }
}

/**
 * Audio player hook.
 *
 * Important:
 * - The component using this hook must keep one persistent
 *   <audio> element mounted.
 * - The audio source is managed by the source synchronization
 *   effect below.
 * - Seeking must only update audio.currentTime.
 * - Playback-ticket URLs must not be regenerated during seeking.
 */
export function useAudioPlayer({
  tracks = [],
  currentTrack = null,
  onTrackChange,
  onTrackEnded,
  initialVolume = DEFAULT_VOLUME,
}) {
  // ============================================================
  // REFS
  // ============================================================

  const audioRef = useRef(null);

  const shouldPlayRef = useRef(false);

  const playRequestRef = useRef(0);

  const playPromiseRef = useRef(null);

  const seekRef = useRef(null);

  const sourceTrackIdRef = useRef(null);

  const sourceUrlRef = useRef('');

  const activeTrackIdRef = useRef(null);

  const autoplayAttemptRef = useRef('');

  const mountedRef = useRef(false);

  const onTrackEndedRef = useRef(onTrackEnded);

  const onTrackChangeRef = useRef(onTrackChange);

  // ============================================================
  // STATE
  // ============================================================

  const [isPlaying, setIsPlaying] = useState(false);

  const [loading, setLoading] = useState(false);

  const [currentTime, setCurrentTime] = useState(0);

  const [duration, setDuration] = useState(0);

  const [playbackError, setPlaybackError] = useState('');

  const [volume, setVolumeState] = useState(() =>
    getInitialVolume(initialVolume),
  );

  const [protectedStream, setProtectedStream] = useState({
    trackId: null,
    url: '',
  });

  // Keep callback refs current without making playback effects
  // depend on callback identities.
  useEffect(() => {
    onTrackEndedRef.current = onTrackEnded;
  }, [onTrackEnded]);

  useEffect(() => {
    onTrackChangeRef.current = onTrackChange;
  }, [onTrackChange]);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);

  // ============================================================
  // NORMALIZED TRACKS
  // ============================================================

  const normalizedTracks = useMemo(() => {
    if (!Array.isArray(tracks)) {
      return [];
    }

    return tracks
      .filter(Boolean)
      .map((track) => normalizeTrack(track));
  }, [tracks]);

  // ============================================================
  // ACTIVE TRACK
  // ============================================================

  const activeTrack = useMemo(() => {
    if (!currentTrack) {
      return null;
    }

    const normalizedCurrentTrack = normalizeTrack(currentTrack);

    const matchedTrack = normalizedTracks.find(
      (track) => track.id === normalizedCurrentTrack.id,
    );

    return matchedTrack || normalizedCurrentTrack;
  }, [currentTrack, normalizedTracks]);

  // ============================================================
  // PLAYBACK TICKET
  // ============================================================

  useEffect(() => {
    if (!activeTrack) {
      setProtectedStream({
        trackId: null,
        url: '',
      });

      return;
    }

    const trackId = activeTrack.id;

    if (!trackId) {
      setProtectedStream({
        trackId: null,
        url: '',
      });

      return;
    }

    // Explicit audio URLs do not require a MEGA playback ticket.
    if (activeTrack.audioUrl) {
      setProtectedStream({
        trackId: null,
        url: '',
      });

      return;
    }

    // YouTube playback uses its own backend endpoint.
    if (
      activeTrack.source === 'youtube' &&
      activeTrack.youtubeId
    ) {
      setProtectedStream({
        trackId: null,
        url: '',
      });

      return;
    }

    if (activeTrack.playable === false) {
      setProtectedStream({
        trackId: null,
        url: '',
      });

      setPlaybackError('This track is not available for playback.');

      return;
    }

    const token = getAuthToken();

    if (!token) {
      setProtectedStream({
        trackId,
        url: '',
      });

      setPlaybackError('Please sign in to play this track.');

      return;
    }

    const controller = new AbortController();

    let cancelled = false;

    // Do not leave the previous track's protected URL assigned
    // to the new track while authorization is in progress.
    setProtectedStream({
      trackId,
      url: '',
    });

    async function fetchPlaybackTicket() {
      try {
        const response = await fetch(
          getApiUrl(
            `/api/tracks/${encodeURIComponent(trackId)}/playback-ticket`,
          ),
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            signal: controller.signal,
          },
        );

        if (!response.ok) {
          throw new Error(await readErrorMessage(response));
        }

        const data = await response.json();

        if (!data?.ticket) {
          throw new Error(
            'The server did not return a playback ticket.',
          );
        }

        if (cancelled) {
          return;
        }

        const playbackUrl = new URL(
          getApiUrl(
            `/api/tracks/${encodeURIComponent(trackId)}/play`,
          ),
          window.location.origin,
        );

        playbackUrl.searchParams.set('ticket', data.ticket);

        setProtectedStream({
          trackId,
          url: playbackUrl.toString(),
        });

        setPlaybackError('');
      } catch (error) {
        if (
          cancelled ||
          error?.name === 'AbortError'
        ) {
          return;
        }

        console.error(
          '[useAudioPlayer] Playback authorization failed:',
          error,
        );

        setProtectedStream({
          trackId,
          url: '',
        });

        setPlaybackError(
          error?.message ||
            'Unable to authorize audio playback.',
        );

        setLoading(false);
      }
    }

    fetchPlaybackTicket();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    activeTrack?.id,
    activeTrack?.audioUrl,
    activeTrack?.playable,
    activeTrack?.source,
    activeTrack?.youtubeId,
  ]);

  // ============================================================
  // STREAM URL
  // ============================================================

  const streamUrl = useMemo(() => {
    if (!activeTrack || activeTrack.playable === false) {
      return '';
    }

    // 1. Explicit audio URL.
    if (activeTrack.audioUrl) {
      return activeTrack.audioUrl;
    }

    // 2. YouTube audio endpoint.
    if (
      activeTrack.source === 'youtube' &&
      activeTrack.youtubeId
    ) {
      const url = new URL(
        getApiUrl('/api/share/youtube/audio'),
        window.location.origin,
      );

      url.searchParams.set('id', activeTrack.youtubeId);

      return url.toString();
    }

    // 3. Protected MEGA audio endpoint.
    if (
      protectedStream.trackId === activeTrack.id &&
      protectedStream.url
    ) {
      return protectedStream.url;
    }

    return '';
  }, [
    activeTrack?.id,
    activeTrack?.audioUrl,
    activeTrack?.playable,
    activeTrack?.source,
    activeTrack?.youtubeId,
    protectedStream.trackId,
    protectedStream.url,
  ]);

  // ============================================================
  // PERSIST VOLUME
  // ============================================================

  useEffect(() => {
    try {
      window.localStorage.setItem(
        VOLUME_STORAGE_KEY,
        String(volume),
      );
    } catch {
      // Ignore localStorage errors.
    }
  }, [volume]);

  // ============================================================
  // APPLY VOLUME
  // ============================================================

  useEffect(() => {
    const audio = audioRef.current;

    if (!audio) {
      return;
    }

    audio.volume = volume;
  }, [volume]);

  // ============================================================
  // RESET STATE WHEN THE TRACK CHANGES
  // ============================================================

  useEffect(() => {
    const nextTrackId = activeTrack?.id ?? null;

    const previousTrackId = activeTrackIdRef.current;

    if (previousTrackId === nextTrackId) {
      return;
    }

    activeTrackIdRef.current = nextTrackId;

    seekRef.current = null;

    autoplayAttemptRef.current = '';

    setCurrentTime(0);

    setDuration(
      Number.isFinite(activeTrack?.duration) &&
        activeTrack.duration > 0
        ? activeTrack.duration
        : 0,
    );

    setPlaybackError('');

    setIsPlaying(false);

    setLoading(Boolean(nextTrackId));
  }, [
    activeTrack?.id,
    activeTrack?.duration,
  ]);

  // ============================================================
  // SAFE PLAY
  // ============================================================

  const safePlay = useCallback(async () => {
    const audio = audioRef.current;

    if (!audio || !audio.getAttribute('src')) {
      return false;
    }

    const requestId = ++playRequestRef.current;

    setPlaybackError('');
    setLoading(true);

    try {
      // Wait for an existing play operation instead of starting
      // overlapping play() requests.
      if (playPromiseRef.current) {
        try {
          await playPromiseRef.current;
        } catch {
          // The previous play attempt may have been rejected.
        }
      }

      if (
        requestId !== playRequestRef.current ||
        audio !== audioRef.current
      ) {
        return false;
      }

      if (!audio.paused) {
        setIsPlaying(true);
        setLoading(false);

        return true;
      }

      const promise = audio.play();

      playPromiseRef.current = promise;

      if (promise && typeof promise.then === 'function') {
        await promise;
      }

      if (
        requestId !== playRequestRef.current ||
        audio !== audioRef.current
      ) {
        return false;
      }

      setIsPlaying(true);
      setLoading(false);

      return true;
    } catch (error) {
      if (requestId !== playRequestRef.current) {
        return false;
      }

      if (error?.name === 'AbortError') {
        return false;
      }

      console.error(
        '[useAudioPlayer] play() failed:',
        error,
      );

      setIsPlaying(false);
      setLoading(false);

      setPlaybackError(
        error?.name === 'NotAllowedError'
          ? 'Playback was blocked by the browser. Press Play to start the track.'
          : error?.message || 'Unable to play this track.',
      );

      return false;
    } finally {
      if (requestId === playRequestRef.current) {
        playPromiseRef.current = null;
      }
    }
  }, []);

  // ============================================================
  // SAFE PAUSE
  // ============================================================

  const safePause = useCallback(() => {
    shouldPlayRef.current = false;

    // Invalidate any pending play operation.
    playRequestRef.current += 1;

    const audio = audioRef.current;

    if (audio) {
      try {
        audio.pause();
      } catch (error) {
        console.warn(
          '[useAudioPlayer] pause() failed:',
          error,
        );
      }
    }

    setIsPlaying(false);
    setLoading(false);
  }, []);

  // ============================================================
  // PLAY CURRENT TRACK
  // ============================================================

  const playCurrentTrack = useCallback(async () => {
    if (!activeTrack) {
      return false;
    }

    if (activeTrack.playable === false) {
      setPlaybackError('This track is not available for playback.');

      return false;
    }

    if (!streamUrl) {
      setPlaybackError(
        'The audio source is not ready. Please try again shortly.',
      );

      return false;
    }

    shouldPlayRef.current = true;

    return safePlay();
  }, [
    activeTrack?.id,
    activeTrack?.playable,
    streamUrl,
    safePlay,
  ]);

  // ============================================================
  // SELECT TRACK
  // ============================================================

  const selectTrack = useCallback(
    (track, options = {}) => {
      if (!track) {
        return;
      }

      const normalized = normalizeTrack(track);

      const autoPlay = options.autoPlay !== false;

      shouldPlayRef.current = autoPlay;

      playRequestRef.current += 1;

      seekRef.current = null;

      autoplayAttemptRef.current = '';

      setPlaybackError('');
      setCurrentTime(0);

      setDuration(
        Number.isFinite(normalized.duration) &&
          normalized.duration > 0
          ? normalized.duration
          : 0,
      );

      if (!autoPlay) {
        const audio = audioRef.current;

        if (audio) {
          audio.pause();
        }

        setIsPlaying(false);
        setLoading(false);
      }

      onTrackChangeRef.current?.(normalized);
    },
    [],
  );

  // ============================================================
  // PLAY TRACK AT INDEX
  // ============================================================

  const playTrackAt = useCallback(
    (index) => {
      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= normalizedTracks.length
      ) {
        return;
      }

      selectTrack(normalizedTracks[index], {
        autoPlay: true,
      });
    },
    [normalizedTracks, selectTrack],
  );

  // ============================================================
  // TOGGLE PLAYBACK
  // ============================================================

  const togglePlayback = useCallback(async () => {
    const audio = audioRef.current;

    if (!audio || !activeTrack) {
      return;
    }

    if (audio.paused) {
      shouldPlayRef.current = true;

      await playCurrentTrack();

      return;
    }

    safePause();
  }, [
    activeTrack?.id,
    playCurrentTrack,
    safePause,
  ]);

  // ============================================================
  // SEEK
  // ============================================================

  const seekTo = useCallback(
    (value) => {
      const audio = audioRef.current;

      if (!audio) {
        return;
      }

      const numericValue = Number(value);

      if (!Number.isFinite(numericValue)) {
        return;
      }

      let target = Math.max(0, numericValue);

      const actualDuration = audio.duration;

      const maxDuration =
        Number.isFinite(actualDuration) &&
        actualDuration > 0
          ? actualDuration
          : duration;

      if (
        Number.isFinite(maxDuration) &&
        maxDuration > 0
      ) {
        target = Math.min(target, maxDuration);
      }

      // Metadata is not available yet. Store the requested seek
      // and apply it when loadedmetadata fires.
      if (
        audio.readyState <
        HTMLMediaElement.HAVE_METADATA
      ) {
        seekRef.current = target;

        setCurrentTime(target);

        return;
      }

      try {
        audio.currentTime = target;

        seekRef.current = null;

        setCurrentTime(target);
      } catch (error) {
        seekRef.current = target;

        console.warn(
          '[useAudioPlayer] Seeking failed:',
          error,
        );
      }
    },
    [duration],
  );

  // ============================================================
  // SET VOLUME
  // ============================================================

  const setVolume = useCallback((value) => {
    const numericValue = Number(value);

    if (!Number.isFinite(numericValue)) {
      return;
    }

    const nextVolume = Math.max(
      0,
      Math.min(1, numericValue),
    );

    setVolumeState(nextVolume);

    const audio = audioRef.current;

    if (audio) {
      audio.volume = nextVolume;
    }
  }, []);

  // ============================================================
  // BUFFER CHECK
  // ============================================================

  const isTimeBuffered = useCallback((time) => {
    const audio = audioRef.current;

    if (!audio || !audio.buffered) {
      return false;
    }

    for (
      let index = 0;
      index < audio.buffered.length;
      index += 1
    ) {
      const start = audio.buffered.start(index);
      const end = audio.buffered.end(index);

      if (time >= start && time <= end) {
        return true;
      }
    }

    return false;
  }, []);

  // ============================================================
  // AUDIO EVENT HANDLERS
  // ============================================================

  const handleLoadStart = useCallback(() => {
    setLoading(true);
  }, []);

  const handleLoadedMetadata = useCallback(() => {
    const audio = audioRef.current;

    if (!audio) {
      return;
    }

    if (
      Number.isFinite(audio.duration) &&
      audio.duration > 0
    ) {
      setDuration(audio.duration);
    }

    // Apply a seek requested before metadata was available.
    if (seekRef.current !== null) {
      const target = seekRef.current;

      try {
        const maxDuration =
          Number.isFinite(audio.duration) &&
          audio.duration > 0
            ? audio.duration
            : target;

        const safeTarget = Math.min(
          Math.max(0, target),
          maxDuration,
        );

        audio.currentTime = safeTarget;

        setCurrentTime(safeTarget);

        seekRef.current = null;
      } catch (error) {
        console.warn(
          '[useAudioPlayer] Pending seek failed:',
          error,
        );
      }
    }
  }, []);

  const handleDurationChange = useCallback(() => {
    const audio = audioRef.current;

    if (
      audio &&
      Number.isFinite(audio.duration) &&
      audio.duration > 0
    ) {
      setDuration(audio.duration);
    }
  }, []);

  const handleCanPlay = useCallback(() => {
    setLoading(false);
  }, []);

  const handleCanPlayThrough = useCallback(() => {
    setLoading(false);
  }, []);

  const handleWaiting = useCallback(() => {
    const audio = audioRef.current;

    if (audio && !audio.paused) {
      setLoading(true);
    }
  }, []);

  const handleStalled = useCallback(() => {
    const audio = audioRef.current;

    if (audio && !audio.paused) {
      setLoading(true);
    }
  }, []);

  const handleProgress = useCallback(() => {
    // Buffer ranges can be inspected with isTimeBuffered().
  }, []);

  const handlePlaying = useCallback(() => {
    setLoading(false);
    setIsPlaying(true);
    setPlaybackError('');
  }, []);

  const handlePlay = useCallback(() => {
    setIsPlaying(true);
  }, []);

  const handlePause = useCallback(() => {
    const audio = audioRef.current;

    if (!audio || audio.ended) {
      return;
    }

    setIsPlaying(false);
  }, []);

  const handleTimeUpdate = useCallback(() => {
    const audio = audioRef.current;

    if (
      audio &&
      Number.isFinite(audio.currentTime)
    ) {
      setCurrentTime(audio.currentTime);
    }
  }, []);

  const handleSeeking = useCallback(() => {
    // Do not reset src or call load() while seeking.
  }, []);

  const handleSeeked = useCallback(() => {
    const audio = audioRef.current;

    if (audio && Number.isFinite(audio.currentTime)) {
      setCurrentTime(audio.currentTime);
    }
  }, []);

  const handleEnded = useCallback(() => {
    const audio = audioRef.current;

    if (audio) {
      if (
        Number.isFinite(audio.duration) &&
        audio.duration > 0
      ) {
        setCurrentTime(audio.duration);
      }

      audio.pause();
    }

    setIsPlaying(false);
    setLoading(false);

    shouldPlayRef.current = false;

    onTrackEndedRef.current?.(activeTrack);
  }, [activeTrack]);

  const handleError = useCallback(() => {
    const audio = audioRef.current;

    if (!audio) {
      return;
    }

    const mediaError = audio.error;

    // An aborted media request can be normal when changing
    // tracks or replacing a source. Do not display a fatal
    // error for this event alone.
    if (mediaError?.code === 1) {
      return;
    }

    let message = 'Unable to play this audio.';

    switch (mediaError?.code) {
      case 2:
        message =
          'A network error occurred while loading the audio.';
        break;

      case 3:
        message =
          'The audio format could not be decoded.';
        break;

      case 4:
        message =
          'This audio source is not supported.';
        break;

      default:
        message =
          'Unable to play this audio. Check the source and server response.';
    }

    console.error('[useAudioPlayer] Audio error:', {
      message,
      code: mediaError?.code ?? null,
      currentTime: audio.currentTime,
      readyState: audio.readyState,
      networkState: audio.networkState,
      source: audio.currentSrc,
      trackId: activeTrack?.id,
    });

    setLoading(false);
    setIsPlaying(false);
    setPlaybackError(message);
  }, [activeTrack?.id]);

  // ============================================================
  // SOURCE SYNCHRONIZATION
  // ============================================================

  useEffect(() => {
    const audio = audioRef.current;

    if (!audio) {
      return;
    }

    const trackId = activeTrack?.id ?? null;

    // No selected track: stop playback and clear the source.
    if (!trackId) {
      shouldPlayRef.current = false;

      playRequestRef.current += 1;

      if (audio.hasAttribute('src')) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }

      sourceTrackIdRef.current = null;
      sourceUrlRef.current = '';

      setIsPlaying(false);
      setLoading(false);

      return;
    }

    // A track is selected, but its playback ticket may still
    // be loading. Remove the previous track's source so that
    // the previous track cannot continue playing.
    if (!streamUrl) {
      const sourceBelongsToAnotherTrack =
        sourceTrackIdRef.current !== null &&
        sourceTrackIdRef.current !== trackId;

      if (sourceBelongsToAnotherTrack) {
        playRequestRef.current += 1;

        audio.pause();
        audio.removeAttribute('src');
        audio.load();

        sourceTrackIdRef.current = null;
        sourceUrlRef.current = '';
      }

      setIsPlaying(false);
      setLoading(true);

      return;
    }

    const existingSource = audio.getAttribute('src');

    // Preserve the current source when it has not changed.
    // This is essential for continuous playback and seeking.
    if (
      existingSource === streamUrl &&
      sourceUrlRef.current === streamUrl
    ) {
      sourceTrackIdRef.current = trackId;

      return;
    }

    // A genuinely new URL is being assigned.
    playRequestRef.current += 1;

    audio.pause();

    setIsPlaying(false);
    setLoading(true);
    setPlaybackError('');

    seekRef.current = null;

    sourceTrackIdRef.current = trackId;
    sourceUrlRef.current = streamUrl;

    audio.src = streamUrl;

    // load() is called only when assigning a genuinely new
    // source, never during progress updates or seeking.
    audio.load();
  }, [
    streamUrl,
    activeTrack?.id,
  ]);

  // ============================================================
  // AUTOPLAY
  // ============================================================

  useEffect(() => {
    const audio = audioRef.current;

    if (!audio || !streamUrl || !activeTrack?.id) {
      return;
    }

    if (!shouldPlayRef.current) {
      return;
    }

    const autoplayKey = `${activeTrack.id}:${streamUrl}`;

    // Avoid multiple autoplay attempts for the same source.
    if (autoplayAttemptRef.current === autoplayKey) {
      return;
    }

    let cancelled = false;
    let started = false;

    const cleanupEvents = () => {
      audio.removeEventListener('canplay', onReady);
      audio.removeEventListener('loadedmetadata', onReady);
      audio.removeEventListener('error', onError);
    };

    const onError = () => {
      cleanupEvents();
    };

    const onReady = async () => {
      if (cancelled || started) {
        return;
      }

      // If this effect belongs to an older source, do nothing.
      if (audio.getAttribute('src') !== streamUrl) {
        return;
      }

      if (!shouldPlayRef.current) {
        return;
      }

      started = true;

      cleanupEvents();

      autoplayAttemptRef.current = autoplayKey;

      const success = await safePlay();

      if (!success && !cancelled) {
        // safePlay() reports the actual error.
        // Do not retry automatically in a tight loop.
      }
    };

    audio.addEventListener('canplay', onReady);
    audio.addEventListener('loadedmetadata', onReady);
    audio.addEventListener('error', onError);

    // The browser might have loaded enough media before the
    // event listeners were attached.
    if (
      audio.readyState >=
      HTMLMediaElement.HAVE_CURRENT_DATA
    ) {
      onReady();
    }

    return () => {
      cancelled = true;
      cleanupEvents();
    };
  }, [
    streamUrl,
    activeTrack?.id,
    safePlay,
  ]);

  // ============================================================
  // RESET SEEK WHEN TRACK CHANGES
  // ============================================================

  useEffect(() => {
    seekRef.current = null;
  }, [activeTrack?.id]);

  // ============================================================
  // CLEANUP
  // ============================================================

  useEffect(() => {
    return () => {
      shouldPlayRef.current = false;

      playRequestRef.current += 1;

      const audio = audioRef.current;

      if (!audio) {
        return;
      }

      try {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      } catch {
        // Ignore cleanup errors.
      }

      sourceTrackIdRef.current = null;
      sourceUrlRef.current = '';
    };
  }, []);

  // ============================================================
  // AUDIO ELEMENT PROPS
  // ============================================================

  const audioProps = useMemo(
    () => ({
      ref: audioRef,
      preload: 'auto',
      controls: false,

      onLoadStart: handleLoadStart,
      onLoadedMetadata: handleLoadedMetadata,
      onDurationChange: handleDurationChange,

      onCanPlay: handleCanPlay,
      onCanPlayThrough: handleCanPlayThrough,

      onWaiting: handleWaiting,
      onStalled: handleStalled,
      onProgress: handleProgress,

      onPlaying: handlePlaying,
      onPlay: handlePlay,
      onPause: handlePause,

      onTimeUpdate: handleTimeUpdate,
      onSeeking: handleSeeking,
      onSeeked: handleSeeked,

      onEnded: handleEnded,
      onError: handleError,
    }),
    [
      handleLoadStart,
      handleLoadedMetadata,
      handleDurationChange,
      handleCanPlay,
      handleCanPlayThrough,
      handleWaiting,
      handleStalled,
      handleProgress,
      handlePlaying,
      handlePlay,
      handlePause,
      handleTimeUpdate,
      handleSeeking,
      handleSeeked,
      handleEnded,
      handleError,
    ],
  );

  // ============================================================
  // PROGRESS MAX
  // ============================================================

  const progressMax = useMemo(() => {
    if (
      Number.isFinite(duration) &&
      duration > 0
    ) {
      return duration;
    }

    if (
      Number.isFinite(activeTrack?.duration) &&
      activeTrack.duration > 0
    ) {
      return activeTrack.duration;
    }

    return 0;
  }, [
    duration,
    activeTrack?.duration,
  ]);

  // ============================================================
  // PROGRESS VALUE
  // ============================================================

  const progressValue = useMemo(() => {
    if (!Number.isFinite(currentTime)) {
      return 0;
    }

    if (
      Number.isFinite(progressMax) &&
      progressMax > 0
    ) {
      return Math.max(
        0,
        Math.min(currentTime, progressMax),
      );
    }

    return Math.max(0, currentTime);
  }, [
    currentTime,
    progressMax,
  ]);

  // ============================================================
  // RETURN API
  // ============================================================

  return {
    // Audio element.
    audioProps,

    // Track.
    activeTrack,

    // Playback state.
    isPlaying,
    loading,
    playbackError,

    // Time and progress.
    currentTime,
    duration,
    progressMax,
    progressValue,

    // Volume.
    volume,
    setVolume,

    // Source.
    streamUrl,

    // Actions.
    selectTrack,
    playTrackAt,
    playCurrentTrack,
    togglePlayback,
    seekTo,
    safePlay,
    safePause,

    // Utilities.
    isTimeBuffered,

    // Compatibility.
    setPlaybackError,
    setIsPlaying,
  };
}