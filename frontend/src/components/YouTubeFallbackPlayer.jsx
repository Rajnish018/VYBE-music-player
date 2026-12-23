import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import './YouTubeFallbackPlayer.css';

let ytApiPromise = null;

function readYouTubePlaybackSnapshot(player) {
  const rawTime = Number(player?.getCurrentTime?.()) || 0;
  const rawDuration = Number(player?.getDuration?.()) || 0;
  let videoData = null;
  try {
    videoData = player?.getVideoData?.() || null;
  } catch {
    videoData = null;
  }
  const isLive = Boolean(
    videoData?.isLive ||
    videoData?.isManifestless ||
    Number.isFinite(videoData?.progressBarEndPositionUtcTimeMillis),
  );

  return {
    time: Number.isFinite(rawTime) && rawTime >= 0 ? rawTime : 0,
    duration: Number.isFinite(rawDuration) && rawDuration >= 0 ? rawDuration : 0,
    isLive,
  };
}

function loadYouTubeIframeApi() {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('No browser window'));
  }

  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }

  if (ytApiPromise) {
    return ytApiPromise;
  }

  ytApiPromise = new Promise((resolve, reject) => {
    const previousReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previousReady === 'function') {
        try {
          previousReady();
        } catch {
          // Ignore errors from any prior listener.
        }
      }
      resolve(window.YT);
    };

    const existing = document.querySelector(
      'script[src="https://www.youtube.com/iframe_api"]',
    );
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        ytApiPromise = null;
        reject(new Error('Failed to load YouTube IFrame API'));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

export function preloadYouTubeIframeApi() {
  loadYouTubeIframeApi().catch(() => {
    // Ignore preload failures; setup() will retry on demand.
  });
}

const YouTubeFallbackPlayer = forwardRef(function YouTubeFallbackPlayer(
  {
    active = true,
    videoId,
    startSeconds = 0,
    autoPlay = true,
    title = 'YouTube Player',
    volume = 0.8,
    expanded: controlledExpanded,
    onExpandedChange,
    onReady,
    onPlay,
    onPause,
    onBuffering,
    onEnded,
    onTimeUpdate,
    onError,
    onClose,
  },
  ref,
) {
  const containerRef = useRef(null);
  const playerRef = useRef(null);
  const loadedVideoIdRef = useRef('');
  const isMountedRef = useRef(true);
  const activeRef = useRef(Boolean(active && videoId));
  const titleRef = useRef(title);
  const startSecondsRef = useRef(Math.max(0, Math.floor(Number(startSeconds) || 0)));
  const autoPlayRef = useRef(Boolean(autoPlay));
  const pendingStartSeekRef = useRef(null);
  const [internalExpanded, setInternalExpanded] = useState(false);
  const isExpanded =
    typeof controlledExpanded === 'boolean' ? controlledExpanded : internalExpanded;
  const setExpanded = (nextValue) => {
    const resolved =
      typeof nextValue === 'function' ? nextValue(isExpanded) : Boolean(nextValue);
    if (typeof onExpandedChange === 'function') {
      onExpandedChange(resolved);
    } else {
      setInternalExpanded(resolved);
    }
  };
  const [hasInitialized, setHasInitialized] = useState(Boolean(videoId));
  const [embedError, setEmbedError] = useState(null);
  const callbacksRef = useRef({
    onReady,
    onPlay,
    onPause,
    onBuffering,
    onEnded,
    onTimeUpdate,
    onError,
  });
  const volumeRef = useRef(volume);

  useEffect(() => {
    startSecondsRef.current = Math.max(0, Math.floor(Number(startSeconds) || 0));
  }, [startSeconds]);

  useEffect(() => {
    autoPlayRef.current = Boolean(autoPlay);
  }, [autoPlay]);

  useEffect(() => {
    callbacksRef.current = {
      onReady,
      onPlay,
      onPause,
      onBuffering,
      onEnded,
      onTimeUpdate,
      onError,
    };
  }, [onReady, onPlay, onPause, onBuffering, onEnded, onTimeUpdate, onError]);

  useEffect(() => {
    volumeRef.current = volume;
    const player = playerRef.current;
    if (player && typeof player.setVolume === 'function') {
      try {
        player.setVolume(Math.round(Math.max(0, Math.min(1, Number(volume) || 0)) * 100));
      } catch {
        // Ignore if player is not ready yet.
      }
    }
  }, [volume]);

  useImperativeHandle(ref, () => ({
    play() {
      try {
        const player = playerRef.current;
        if (player && pendingStartSeekRef.current != null && pendingStartSeekRef.current > 0) {
          const target = pendingStartSeekRef.current;
          pendingStartSeekRef.current = null;
          player.seekTo?.(target, true);
        }
        player?.playVideo?.();
      } catch {
        // Ignore play errors before ready.
      }
    },
    pause() {
      try {
        playerRef.current?.pauseVideo?.();
      } catch {
        // Ignore pause errors before ready.
      }
    },
    seekTo(seconds) {
      const next = Number(seconds);
      if (!Number.isFinite(next) || next < 0) return;
      pendingStartSeekRef.current = null;
      try {
        playerRef.current?.seekTo?.(next, true);
      } catch {
        // Ignore seek errors before ready.
      }
    },
    setVolume(nextVolume) {
      const pct = Math.round(Math.max(0, Math.min(1, Number(nextVolume) || 0)) * 100);
      try {
        playerRef.current?.setVolume?.(pct);
      } catch {
        // Ignore volume errors before ready.
      }
    },
  }));

  useEffect(() => {
    activeRef.current = Boolean(active && videoId);
  }, [active, videoId]);

  useEffect(() => {
    titleRef.current = title;
    const iframe = playerRef.current?.getIframe?.();
    if (iframe) {
      iframe.title = title;
    }
  }, [title]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (videoId && !hasInitialized) {
      setHasInitialized(true);
    }
    setEmbedError(null);
  }, [videoId, hasInitialized]);

  useEffect(() => {
    if (!videoId || !active) {
      if (playerRef.current) {
        try {
          playerRef.current.pauseVideo?.();
        } catch {
          // Ignore pause errors when inactive.
        }
      }
      return undefined;
    }

    let cancelled = false;

    const setup = async () => {
      try {
        const YT = await loadYouTubeIframeApi();
        if (cancelled || !containerRef.current) return;

        const startAt = Math.max(0, Math.floor(Number(startSecondsRef.current) || 0));
        const shouldAutoPlay = Boolean(autoPlayRef.current);

        if (playerRef.current && typeof playerRef.current.loadVideoById === 'function') {
          const pct = Math.round(
            Math.max(0, Math.min(1, Number(volumeRef.current) || 0)) * 100,
          );
          try {
            playerRef.current.setVolume?.(pct);
          } catch {
            // Ignore volume sync errors.
          }
          if (loadedVideoIdRef.current !== videoId) {
            loadedVideoIdRef.current = videoId;
            pendingStartSeekRef.current = startAt > 0 ? startAt : null;
            if (shouldAutoPlay) {
              playerRef.current.loadVideoById({ videoId, startSeconds: startAt });
            } else if (typeof playerRef.current.cueVideoById === 'function') {
              playerRef.current.cueVideoById({ videoId, startSeconds: startAt });
            } else {
              playerRef.current.loadVideoById({ videoId, startSeconds: startAt });
              playerRef.current.pauseVideo?.();
            }
          } else if (shouldAutoPlay) {
            try {
              if (pendingStartSeekRef.current != null && pendingStartSeekRef.current > 0) {
                const target = pendingStartSeekRef.current;
                pendingStartSeekRef.current = null;
                playerRef.current.seekTo?.(target, true);
              }
              playerRef.current.playVideo?.();
            } catch {
              // Ignore play errors.
            }
          }
          return;
        }

        const iframe = document.createElement('iframe');
        const embedUrl = new URL(`https://www.youtube.com/embed/${encodeURIComponent(videoId)}`);
        embedUrl.searchParams.set('autoplay', shouldAutoPlay ? '1' : '0');
        if (startAt > 0) {
          embedUrl.searchParams.set('start', String(startAt));
        }
        embedUrl.searchParams.set('controls', '1');
        embedUrl.searchParams.set('playsinline', '1');
        embedUrl.searchParams.set('rel', '0');
        embedUrl.searchParams.set('modestbranding', '1');
        embedUrl.searchParams.set('enablejsapi', '1');
        embedUrl.searchParams.set('origin', window.location.origin);
        iframe.src = embedUrl.toString();
        iframe.width = '100%';
        iframe.height = '100%';
        iframe.title = titleRef.current || 'YouTube Player';
        iframe.setAttribute('frameborder', '0');
        iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
        iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture');
        iframe.setAttribute('allowfullscreen', '');
        containerRef.current.replaceChildren();
        containerRef.current.appendChild(iframe);
        loadedVideoIdRef.current = videoId;
        pendingStartSeekRef.current = startAt > 0 ? startAt : null;

        playerRef.current = new YT.Player(iframe, {
          events: {
            onReady: (event) => {
              if (!isMountedRef.current || !activeRef.current) return;
              try {
                event.target.getIframe?.()?.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
              } catch {
                // Ignore iframe attribute errors.
              }
              const pct = Math.round(
                Math.max(0, Math.min(1, Number(volumeRef.current) || 0)) * 100,
              );
              const targetStart = Math.max(0, Math.floor(Number(startSecondsRef.current) || 0));
              try {
                event.target.setVolume(pct);
                if (targetStart > 0 && pendingStartSeekRef.current != null) {
                  event.target.seekTo(targetStart, true);
                  if (autoPlayRef.current) {
                    pendingStartSeekRef.current = null;
                  }
                }
                if (autoPlayRef.current) {
                  event.target.playVideo();
                }
              } catch {
                // Ignore autoplay restrictions; user can click play inside embed.
              }
              const snapshot = readYouTubePlaybackSnapshot(event.target);
              callbacksRef.current.onReady?.(snapshot.duration, snapshot);
            },
            onStateChange: (event) => {
              if (!isMountedRef.current || !activeRef.current) return;
              const state = event.data;
              const playerState = window.YT?.PlayerState;
              if (!playerState) return;
              if (state === playerState.PLAYING) {
                setEmbedError(null);
                const snapshot = readYouTubePlaybackSnapshot(event.target);
                callbacksRef.current.onPlay?.(snapshot.time, snapshot.duration, snapshot);
              } else if (state === playerState.PAUSED) {
                const snapshot = readYouTubePlaybackSnapshot(event.target);
                callbacksRef.current.onPause?.(snapshot.time, snapshot.duration, snapshot);
              } else if (state === playerState.BUFFERING) {
                callbacksRef.current.onBuffering?.();
              } else if (state === playerState.ENDED) {
                callbacksRef.current.onEnded?.();
              }
            },
            onError: (event) => {
              if (!isMountedRef.current || !activeRef.current) return;
              const code = Number(event.data);
              const reasonByCode = {
                2: 'Invalid YouTube video ID.',
                5: 'Browser HTML5 playback failed.',
                100: 'Video removed or private.',
                101: 'Embed disabled by owner.',
                150: 'Verification or embed blocked by YouTube.',
                153: 'Referrer check failed (Error 153).',
              };
              setEmbedError({
                code,
                message: reasonByCode[code] || `Playback blocked${code ? ` (error ${code})` : ''}.`,
              });
              callbacksRef.current.onError?.(event.data);
            },
          },
        });
      } catch (err) {
        if (!cancelled) {
          callbacksRef.current.onError?.(err);
        }
      }
    };

    void setup();

    return () => {
      cancelled = true;
    };
  }, [videoId, active]);

  useEffect(() => {
    if (!videoId || !active) return undefined;

    const timer = window.setInterval(() => {
      const player = playerRef.current;
      if (!player || typeof player.getCurrentTime !== 'function') return;
      try {
        const snapshot = readYouTubePlaybackSnapshot(player);
        callbacksRef.current.onTimeUpdate?.(snapshot.time, snapshot.duration, snapshot);
      } catch {
        // Ignore transient player polling errors.
      }
    }, 500);

    return () => window.clearInterval(timer);
  }, [videoId, active]);

  useEffect(() => () => {
    if (playerRef.current) {
      try {
        playerRef.current.destroy?.();
      } catch {
        // Ignore cleanup errors.
      }
      playerRef.current = null;
      loadedVideoIdRef.current = '';
    }
  }, []);

  if (!hasInitialized && !videoId) {
    return null;
  }

  const isHidden = !active || !videoId;
  const isDocked = !isExpanded && !embedError;
  const isErrorOnly = !isExpanded && Boolean(embedError);

  return (
    <div
      className={`yt-fallback-player ${isDocked ? 'docked' : ''} ${isErrorOnly ? 'error-only' : ''} ${isHidden ? 'hidden' : ''}`}
      role="region"
      aria-label="YouTube video player"
      aria-hidden={isHidden || isDocked}
    >
      <div className="yt-fallback-header">
        <span className="yt-fallback-title" title={title}>
          YouTube · {title}
        </span>
        <div className="yt-fallback-actions">
          <button
            type="button"
            className="yt-fallback-btn"
            onClick={() => setExpanded((current) => !current)}
            aria-label={isExpanded ? 'Minimize YouTube video' : 'Show YouTube video'}
            title={isExpanded ? 'Minimize to player bar' : 'Show video'}
          >
            {isExpanded ? '–' : '+'}
          </button>
          <button
            type="button"
            className="yt-fallback-btn"
            onClick={() => {
              setExpanded(false);
              onClose?.();
            }}
            aria-label="Stop and close YouTube player"
            title="Close YouTube player"
          >
            ×
          </button>
        </div>
      </div>
      {embedError && (
        <div className="yt-fallback-error" role="alert">
          <p className="yt-fallback-error-text">{embedError.message}</p>
          <div className="yt-fallback-error-actions">
            {!isExpanded && (
              <button
                type="button"
                className="yt-fallback-action-btn"
                onClick={() => setExpanded(true)}
              >
                Show video
              </button>
            )}
            <a
              className="yt-fallback-action-link"
              href={`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open on YouTube
            </a>
          </div>
        </div>
      )}
      <div ref={containerRef} className="yt-fallback-frame" />
    </div>
  );
});

export default YouTubeFallbackPlayer;
