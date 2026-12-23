const HLS_MIME_TYPE = 'application/vnd.apple.mpegurl';

export function supportsHls(audio) {
  if (audio?.canPlayType?.(HLS_MIME_TYPE)) {
    return true;
  }
  return Boolean(
    typeof window !== 'undefined' &&
      (window.MediaSource || window.ManagedMediaSource),
  );
}

export function attachHlsSource(
  audio,
  url,
  onFatalError,
  onPlaybackMetric = () => {},
) {
  if (audio.canPlayType(HLS_MIME_TYPE)) {
    audio.src = url;
    audio.load();
    return () => {};
  }

  let cancelled = false;
  let hls = null;

  import('hls.js')
    .then(({ default: Hls }) => {
      if (cancelled) return;
      if (!Hls.isSupported()) {
        onFatalError();
        return;
      }

      const saveData = globalThis.navigator?.connection?.saveData === true;
      const automaticSelection = /\/hls\/master\.m3u8(?:\?|$)/.test(url);
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        abrEwmaDefaultEstimate: saveData ? 320_000 : 500_000,
        abrBandWidthFactor: 0.8,
        abrBandWidthUpFactor: 0.6,
        backBufferLength: 30,
        maxBufferLength: saveData ? 12 : 20,
        maxBufferSize: saveData ? 16_000_000 : 30_000_000,
        fragLoadingMaxRetry: 2,
        fragLoadingRetryDelay: 1_000,
        fragLoadingMaxRetryTimeout: 8_000,
        manifestLoadingMaxRetry: 2,
      });

      if (saveData) {
        hls.on(Hls.Events.LEVELS_UPDATED, () => {
          if (!hls.levels.length) return;
          const lowestBitrateIndex = hls.levels.reduce(
            (lowestIndex, level, index, levels) => (
              level.bitrate < levels[lowestIndex].bitrate ? index : lowestIndex
            ),
            0,
          );
          hls.autoLevelCapping = lowestBitrateIndex;
        });
      }

      if (automaticSelection) {
        let consecutiveHeadroomSamples = 0;
        let fragmentSampleCount = 0;
        let lastLevel = -1;
        let lastQualitySwitchAt = Date.now();
        hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
          if (lastLevel >= 0 && lastLevel !== data.level) {
            onPlaybackMetric(
              'QUALITY_SWITCH',
              Math.max(1, Date.now() - lastQualitySwitchAt),
            );
            lastQualitySwitchAt = Date.now();
          }
          lastLevel = data.level;
        });
        hls.on(Hls.Events.FRAG_LOADED, (_event, data) => {
          const levels = hls.levels;
          if (!levels.length || !data?.stats) return;

          const elapsedMs = data.stats.loading?.end - data.stats.loading?.start;
          const measuredBytes = data.stats.total;
          if (
            !Number.isFinite(elapsedMs) ||
            elapsedMs <= 0 ||
            !Number.isFinite(measuredBytes) ||
            measuredBytes <= 0
          ) {
            return;
          }

          const throughputBps = (measuredBytes * 8 * 1000) / elapsedMs;
          fragmentSampleCount += 1;
          if (fragmentSampleCount % 5 === 0) {
            onPlaybackMetric(
              'SEGMENT_DOWNLOAD',
              Math.max(1, Math.round(elapsedMs)),
            );
          }
          let bufferedSeconds = 0;
          const currentTime = Number(audio.currentTime) || 0;
          for (let index = 0; index < audio.buffered.length; index += 1) {
            if (
              audio.buffered.start(index) <= currentTime &&
              audio.buffered.end(index) >= currentTime
            ) {
              bufferedSeconds = audio.buffered.end(index) - currentTime;
              break;
            }
          }

          const currentLevel = hls.currentLevel;
          if (currentLevel < 0 || currentLevel >= levels.length) return;
          const allowedMaxLevel = hls.autoLevelCapping >= 0
            ? Math.min(hls.autoLevelCapping, levels.length - 1)
            : levels.length - 1;

          if (bufferedSeconds < 5) {
            consecutiveHeadroomSamples = 0;
            const safeBitrate = throughputBps * 0.7;
            const safeLevel = levels.reduce(
              (bestIndex, level, index) => (
                level.bitrate <= safeBitrate &&
                level.bitrate > levels[bestIndex].bitrate
                  ? index
                  : bestIndex
              ),
              0,
            );
            if (
              safeLevel < currentLevel &&
              safeLevel <= allowedMaxLevel
            ) {
              hls.nextLevel = safeLevel;
            }
            return;
          }

          const nextLevel = Math.min(currentLevel + 1, allowedMaxLevel);
          if (
            bufferedSeconds >= 20 &&
            nextLevel > currentLevel &&
            throughputBps >= levels[nextLevel].bitrate * 1.8
          ) {
            consecutiveHeadroomSamples += 1;
            if (consecutiveHeadroomSamples >= 3) {
              hls.nextLevel = nextLevel;
              consecutiveHeadroomSamples = 0;
            }
          } else {
            consecutiveHeadroomSamples = 0;
          }
        });
      }

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) {
          onFatalError();
        }
      });
      hls.loadSource(url);
      hls.attachMedia(audio);
    })
    .catch(() => {
      if (!cancelled) {
        onFatalError();
      }
    });

  return () => {
    cancelled = true;
    if (hls) {
      hls.destroy();
      hls = null;
    }
  };
}
