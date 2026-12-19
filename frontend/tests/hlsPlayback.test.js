import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hlsMock = vi.hoisted(() => ({
  supported: true,
  instances: [],
}));

vi.mock('hls.js', () => ({
  default: class MockHls {
    static Events = {
      ERROR: 'hlsError',
      LEVELS_UPDATED: 'levelsUpdated',
      FRAG_LOADED: 'fragmentLoaded',
      LEVEL_SWITCHED: 'levelSwitched',
    };

    static isSupported() {
      return hlsMock.supported;
    }

    constructor(options) {
      this.options = options;
      this.handlers = {};
      this.levels = [];
      this.autoLevelCapping = -1;
      this.currentLevel = 0;
      this.nextLevel = -1;
      this.loadSource = vi.fn();
      this.attachMedia = vi.fn();
      this.destroy = vi.fn();
      hlsMock.instances.push(this);
    }

    on(event, handler) {
      this.handlers[event] = handler;
    }
  },
}));

import { attachHlsSource, supportsHls } from '../src/utils/hlsPlayback';

describe('HLS playback adapter', () => {
  beforeEach(() => {
    hlsMock.supported = true;
    hlsMock.instances.length = 0;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('prefers native HLS when available', () => {
    const audio = {
      canPlayType: vi.fn(() => 'maybe'),
      load: vi.fn(),
      set src(value) {
        this.source = value;
      },
    };

    expect(supportsHls(audio)).toBe(true);
    attachHlsSource(audio, '/master.m3u8', vi.fn());

    expect(audio.source).toBe('/master.m3u8');
    expect(audio.load).toHaveBeenCalledOnce();
    expect(hlsMock.instances).toHaveLength(0);
  });

  it('uses hls.js, falls back on fatal errors, and destroys its instance', () => {
    const audio = { canPlayType: vi.fn(() => '') };
    const onFatalError = vi.fn();
    const cleanup = attachHlsSource(audio, '/master.m3u8', onFatalError);
    const instance = hlsMock.instances[0];

    expect(instance.options).toMatchObject({
      enableWorker: true,
      lowLatencyMode: false,
    });
    expect(instance.loadSource).toHaveBeenCalledWith('/master.m3u8');
    expect(instance.attachMedia).toHaveBeenCalledWith(audio);

    instance.handlers.hlsError('hlsError', { fatal: false });
    expect(onFatalError).not.toHaveBeenCalled();
    instance.handlers.hlsError('hlsError', { fatal: true });
    expect(onFatalError).toHaveBeenCalledOnce();

    cleanup();
    expect(instance.destroy).toHaveBeenCalledOnce();
  });

  it('reports unsupported playback when neither browser implementation is available', () => {
    hlsMock.supported = false;
    const audio = { canPlayType: vi.fn(() => '') };

    expect(supportsHls(audio)).toBe(false);
    expect(() => attachHlsSource(audio, '/master.m3u8', vi.fn()))
      .toThrow('does not support HLS');
  });

  it('caps automatic rendition selection and buffering when data saver is enabled', () => {
    vi.stubGlobal('navigator', {
      ...globalThis.navigator,
      connection: { saveData: true },
    });
    const audio = { canPlayType: vi.fn(() => '') };
    const cleanup = attachHlsSource(audio, '/master.m3u8', vi.fn());
    const instance = hlsMock.instances[0];

    expect(instance.options).toMatchObject({
      abrEwmaDefaultEstimate: 320_000,
      maxBufferLength: 12,
      fragLoadingMaxRetry: 2,
      manifestLoadingMaxRetry: 2,
    });

    instance.levels = [
      { bitrate: 128_000 },
      { bitrate: 64_000 },
      { bitrate: 320_000 },
    ];
    instance.handlers.levelsUpdated();
    expect(instance.autoLevelCapping).toBe(1);
    cleanup();
  });

  it('switches down quickly on low buffer and requires sustained headroom to switch up', () => {
    const audio = {
      canPlayType: vi.fn(() => ''),
      currentTime: 0,
      buffered: {
        length: 1,
        start: () => 0,
        end: () => 2,
      },
    };
    const cleanup = attachHlsSource(
      audio,
      '/api/tracks/id/hls/master.m3u8?ticket=x',
      vi.fn(),
    );
    const instance = hlsMock.instances[0];
    instance.levels = [
      { bitrate: 64_000 },
      { bitrate: 128_000 },
      { bitrate: 320_000 },
    ];
    instance.currentLevel = 2;

    instance.handlers.fragmentLoaded('fragmentLoaded', {
      stats: {
        total: 20_000,
        loading: { start: 0, end: 1000 },
      },
    });
    expect(instance.nextLevel).toBe(0);

    audio.buffered.end = () => 30;
    instance.currentLevel = 0;
    instance.nextLevel = -1;
    const highThroughputFragment = {
      stats: {
        total: 200_000,
        loading: { start: 0, end: 1000 },
      },
    };
    instance.handlers.fragmentLoaded('fragmentLoaded', highThroughputFragment);
    instance.handlers.fragmentLoaded('fragmentLoaded', highThroughputFragment);
    expect(instance.nextLevel).toBe(-1);
    instance.handlers.fragmentLoaded('fragmentLoaded', highThroughputFragment);
    expect(instance.nextLevel).toBe(1);
    cleanup();
  });

  it('samples segment download and quality-switch timing without track identifiers', () => {
    const audio = {
      canPlayType: vi.fn(() => ''),
      currentTime: 0,
      buffered: {
        length: 1,
        start: () => 0,
        end: () => 25,
      },
    };
    const onPlaybackMetric = vi.fn();
    const cleanup = attachHlsSource(
      audio,
      '/api/tracks/id/hls/master.m3u8?ticket=x',
      vi.fn(),
      onPlaybackMetric,
    );
    const instance = hlsMock.instances[0];
    instance.levels = [{ bitrate: 64_000 }, { bitrate: 128_000 }];

    instance.handlers.levelSwitched('levelSwitched', { level: 0 });
    instance.handlers.levelSwitched('levelSwitched', { level: 1 });
    for (let count = 0; count < 5; count += 1) {
      instance.handlers.fragmentLoaded('fragmentLoaded', {
        stats: {
          total: 40_000,
          loading: { start: 0, end: 1000 },
        },
      });
    }

    expect(onPlaybackMetric).toHaveBeenCalledWith(
      'QUALITY_SWITCH',
      expect.any(Number),
    );
    expect(onPlaybackMetric).toHaveBeenCalledWith('SEGMENT_DOWNLOAD', 1000);
    expect(onPlaybackMetric.mock.calls.every((call) => call.length === 2)).toBe(true);
    cleanup();
  });
});
