import { useState } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const hlsAdapter = vi.hoisted(() => ({
  supportsHls: vi.fn(() => true),
  attachHlsSource: vi.fn(),
}));

vi.mock('../src/utils/hlsPlayback', () => hlsAdapter);

import { PlayerProvider } from '../src/context/PlayerContext';
import { usePlayer } from '../src/context/usePlayer';

function PlayerProbe() {
  const player = usePlayer();

  return (
    <>
      <button onClick={player.togglePlayback}>Toggle playback</button>
      <button onClick={() => player.setSleepTimer(15)}>Start sleep timer</button>
      <button onClick={() => player.setSleepTimer(10)}>Set invalid sleep timer</button>
      <button onClick={player.clearSleepTimer}>Clear sleep timer</button>
      <button onClick={() => player.playTrackAt(1)}>Play second track</button>
      <button onClick={() => player.playTrackAt(2)}>Play third track</button>
      <button onClick={player.nextTrack}>Next track</button>
      <button onClick={() => player.seekTo(30)}>Seek</button>
      <button onClick={() => player.setPlaybackQuality('high')}>Choose high quality</button>
      <button onClick={() => player.setQueue(
        player.queue.filter((track) => track.id !== 'second'),
      )}>Remove next track from queue</button>
      <output data-testid="active-track">{player.activeTrack?.id || ''}</output>
      <output data-testid="playing">{String(player.isPlaying)}</output>
      <output data-testid="sleep-timer">{player.sleepTimerRemainingMs}</output>
      <output data-testid="playback-error">{player.playbackError}</output>
    </>
  );
}

function TestPlayer({ token = '', protectedTracks = false }) {
  const [tracks, setTracks] = useState([
    {
      id: 'first',
      title: 'First',
      artist: 'Artist',
      duration: 180,
      ...(protectedTracks ? {} : { audioUrl: '/first.mp3' }),
    },
    {
      id: 'second',
      title: 'Second',
      artist: 'Artist',
      duration: 180,
      ...(protectedTracks ? {} : { audioUrl: '/second.mp3' }),
    },
    {
      id: 'third',
      title: 'Third',
      artist: 'Artist',
      duration: 180,
      ...(protectedTracks ? {} : { audioUrl: '/third.mp3' }),
    },
  ]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [volume, setVolume] = useState(1);

  return (
    <PlayerProvider
      tracks={tracks}
      setTracks={setTracks}
      activeIndex={activeIndex}
      setActiveIndex={setActiveIndex}
      token={token}
      volume={volume}
      setVolume={setVolume}
    >
      <PlayerProbe />
    </PlayerProvider>
  );
}

describe('PlayerContext playback', () => {
  let rejectPlay;

  beforeEach(() => {
    hlsAdapter.supportsHls.mockReturnValue(true);
    hlsAdapter.attachHlsSource.mockReset();
    hlsAdapter.attachHlsSource.mockReturnValue(vi.fn());
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(
      () => new Promise((resolve, reject) => {
        rejectPlay = reject;
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it('ignores a stale play rejection after the user pauses', async () => {
    const { container } = render(<TestPlayer />);
    const audio = container.querySelector('audio');

    fireEvent.click(screen.getByRole('button', { name: 'Toggle playback' }));
    fireEvent.play(audio);
    expect(screen.getByTestId('playing').textContent).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Toggle playback' }));
    expect(screen.getByTestId('playing').textContent).toBe('false');

    await act(async () => {
      rejectPlay(new DOMException('Playback was interrupted', 'AbortError'));
      await Promise.resolve();
    });

    expect(screen.getByTestId('playback-error').textContent).toBe('');
    expect(screen.getByTestId('playing').textContent).toBe('false');
  });

  it('stops playback when the session sleep timer expires', () => {
    vi.useFakeTimers();
    const { container } = render(<TestPlayer />);
    const audio = container.querySelector('audio');

    fireEvent.click(screen.getByRole('button', { name: 'Toggle playback' }));
    fireEvent.play(audio);
    fireEvent.click(screen.getByRole('button', { name: 'Start sleep timer' }));
    expect(screen.getByTestId('sleep-timer').textContent).toBe('900000');

    vi.setSystemTime(Date.now() + 15 * 60 * 1000);
    act(() => vi.advanceTimersByTime(1000));

    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
    expect(screen.getByTestId('playing').textContent).toBe('false');
    expect(screen.getByTestId('sleep-timer').textContent).toBe('0');
  });

  it('reports unsupported sleep timer durations', () => {
    render(<TestPlayer />);

    fireEvent.click(screen.getByRole('button', { name: 'Set invalid sleep timer' }));

    expect(screen.getByTestId('playback-error').textContent)
      .toBe('Sleep timer must be 15, 30, 45, or 60 minutes.');
  });

  it('keeps one audio element and the latest source after rapid track changes', () => {
    const { container } = render(<TestPlayer />);

    fireEvent.click(screen.getByRole('button', { name: 'Play second track' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play third track' }));

    expect(screen.getByTestId('active-track').textContent).toBe('third');
    expect(container.querySelectorAll('audio')).toHaveLength(1);
    expect(container.querySelector('audio').getAttribute('src')).toBe('/third.mp3');
  });

  it('uses the authorized HLS master URL on the existing audio element', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => ({
      ok: true,
      status: 200,
      json: async () => (
        String(url).includes('/playback-ticket')
          ? {
            ticket: 'ticket-token',
            expiresIn: 600,
            hlsAvailable: true,
            hlsProfiles: ['low', 'standard', 'high'],
          }
          : {}
      ),
    })));
    const { container } = render(
      <TestPlayer token="test-token" protectedTracks />,
    );

    await waitFor(() => {
      expect(hlsAdapter.attachHlsSource).toHaveBeenCalledOnce();
    });

    const [audio, hlsUrl] = hlsAdapter.attachHlsSource.mock.calls[0];
    expect(audio).toBe(container.querySelector('audio'));
    expect(hlsUrl).toContain('/api/tracks/first/hls/master.m3u8');
    expect(new URL(hlsUrl).searchParams.get('ticket')).toBe('ticket-token');
    expect(container.querySelectorAll('audio')).toHaveLength(1);
  });

  it('falls back to the protected standard stream after a fatal HLS error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ticket: 'ticket-token',
        expiresIn: 600,
        hlsAvailable: true,
        hlsProfiles: ['low'],
      }),
    })));
    const { container } = render(
      <TestPlayer token="test-token" protectedTracks />,
    );

    await waitFor(() => {
      expect(hlsAdapter.attachHlsSource).toHaveBeenCalledOnce();
    });

    const onFatalError = hlsAdapter.attachHlsSource.mock.calls[0][2];
    act(() => onFatalError());

    await waitFor(() => {
      expect(container.querySelector('audio').getAttribute('src'))
        .toContain('/api/tracks/first/play?ticket=ticket-token');
    });
    expect(container.querySelectorAll('audio')).toHaveLength(1);
    expect(screen.getByTestId('playback-error').textContent)
      .toContain('switching to standard streaming');
  });

  it('does not allow a stale ticket response to replace a newer track', async () => {
    let resolveFirstTicket;
    const fetchMock = vi.fn((url) => {
      if (String(url).includes('/tracks/first/playback-ticket')) {
        return new Promise((resolve) => {
          resolveFirstTicket = resolve;
        });
      }

      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          ticket: 'second-ticket',
          expiresIn: 600,
          hlsAvailable: true,
          hlsProfiles: ['low'],
        }),
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(
      <TestPlayer token="test-token" protectedTracks />,
    );

    await waitFor(() => expect(resolveFirstTicket).toBeTypeOf('function'));
    fireEvent.click(screen.getByRole('button', { name: 'Play second track' }));

    await waitFor(() => {
      expect(screen.getByTestId('active-track').textContent).toBe('second');
      expect(hlsAdapter.attachHlsSource).toHaveBeenCalledOnce();
    });
    expect(hlsAdapter.attachHlsSource.mock.calls[0][1])
      .toContain('/tracks/second/hls/master.m3u8?ticket=second-ticket');

    await act(async () => {
      resolveFirstTicket({
        ok: true,
        status: 200,
        json: async () => ({
          ticket: 'stale-first-ticket',
          expiresIn: 600,
          hlsAvailable: true,
          hlsProfiles: ['low'],
        }),
      });
      await Promise.resolve();
    });

    expect(hlsAdapter.attachHlsSource).toHaveBeenCalledOnce();
    expect(hlsAdapter.attachHlsSource.mock.calls[0][1])
      .not.toContain('stale-first-ticket');
    expect(container.querySelectorAll('audio')).toHaveLength(1);
  });

  it('switches to a forced rendition when the user selects a quality', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => ({
      ok: true,
      status: 200,
      json: async () => (
        String(url).includes('/playback-ticket')
          ? {
            ticket: 'ticket-token',
            expiresIn: 600,
            hlsAvailable: true,
            hlsProfiles: ['low', 'standard', 'high'],
          }
          : {}
      ),
    })));
    render(<TestPlayer token="test-token" protectedTracks />);

    await waitFor(() => {
      expect(hlsAdapter.attachHlsSource).toHaveBeenCalledOnce();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Choose high quality' }));

    await waitFor(() => {
      expect(hlsAdapter.attachHlsSource).toHaveBeenCalledTimes(2);
    });
    expect(hlsAdapter.attachHlsSource.mock.calls.at(-1)[1])
      .toContain('/hls/high/index.m3u8');
    expect(window.localStorage.getItem('music-player-quality')).toBe('high');
  });

  it('preloads only the next protected track grant near the end and reuses it on transition', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ticket: 'ticket-token',
        expiresIn: 600,
        hlsAvailable: true,
        hlsProfiles: ['low', 'standard'],
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(
      <TestPlayer token="test-token" protectedTracks />,
    );
    const audio = container.querySelector('audio');

    await waitFor(() => {
      expect(hlsAdapter.attachHlsSource).toHaveBeenCalledOnce();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Toggle playback' }));
    Object.defineProperty(audio, 'currentTime', {
      configurable: true,
      value: 170,
    });
    Object.defineProperty(audio, 'duration', {
      configurable: true,
      value: 180,
    });
    fireEvent.timeUpdate(audio);

    await waitFor(() => {
      const ticketCalls = fetchMock.mock.calls.filter(([url]) => (
        String(url).includes('/playback-ticket')
      ));
      expect(ticketCalls).toHaveLength(2);
      expect(String(ticketCalls[1][0]))
        .toContain('/tracks/second/playback-ticket');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Play second track' }));

    await waitFor(() => {
      expect(screen.getByTestId('active-track').textContent).toBe('second');
      expect(hlsAdapter.attachHlsSource).toHaveBeenCalledTimes(2);
    });
    expect(fetchMock.mock.calls.filter(([url]) => (
      String(url).includes('/playback-ticket')
    ))).toHaveLength(2);
  });

  it('aborts an in-flight next-track ticket request when the queue changes', async () => {
    let preloadSignal;
    const fetchMock = vi.fn((url, options) => {
      if (String(url).includes('/tracks/second/playback-ticket')) {
        preloadSignal = options.signal;
        return new Promise(() => {});
      }

      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          ticket: 'ticket-token',
          expiresIn: 600,
          hlsAvailable: true,
          hlsProfiles: ['low'],
        }),
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(
      <TestPlayer token="test-token" protectedTracks />,
    );
    const audio = container.querySelector('audio');

    await waitFor(() => {
      expect(hlsAdapter.attachHlsSource).toHaveBeenCalledOnce();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Toggle playback' }));
    Object.defineProperty(audio, 'currentTime', {
      configurable: true,
      value: 170,
    });
    Object.defineProperty(audio, 'duration', {
      configurable: true,
      value: 180,
    });
    fireEvent.timeUpdate(audio);

    await waitFor(() => expect(preloadSignal).toBeDefined());
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove next track from queue' }),
    );

    await waitFor(() => expect(preloadSignal.aborted).toBe(true));
  });

  it('does not preload a ticket on a data-saver connection', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ticket: 'ticket-token',
        expiresIn: 600,
        hlsAvailable: true,
        hlsProfiles: ['low'],
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('navigator', {
      ...globalThis.navigator,
      connection: { saveData: true },
    });
    const { container } = render(
      <TestPlayer token="test-token" protectedTracks />,
    );
    const audio = container.querySelector('audio');

    await waitFor(() => {
      expect(hlsAdapter.attachHlsSource).toHaveBeenCalledOnce();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Toggle playback' }));
    Object.defineProperty(audio, 'currentTime', {
      configurable: true,
      value: 170,
    });
    Object.defineProperty(audio, 'duration', {
      configurable: true,
      value: 180,
    });
    fireEvent.timeUpdate(audio);

    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchMock.mock.calls.filter(([url]) => (
      String(url).includes('/playback-ticket')
    ))).toHaveLength(1);
  });

  it('records time to first audio separately from recommendation feedback', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 202,
      json: async () => ({}),
    });
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(<TestPlayer token="test-token" />);
    const audio = container.querySelector('audio');

    fireEvent.click(screen.getByRole('button', { name: 'Play second track' }));
    fireEvent.playing(audio);

    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => (
        String(url).includes('/api/artists/playback-metrics')
      ))).toBe(true);
    });

    const [, request] = fetchMock.mock.calls.find(([url]) => (
      String(url).includes('/api/artists/playback-metrics')
    ));
    expect(JSON.parse(request.body)).toMatchObject({
      trackId: 'second',
      type: 'FIRST_AUDIO',
    });
    expect(request.headers['X-Request-ID']).toBeTruthy();

    Object.defineProperty(audio, 'paused', {
      configurable: true,
      value: false,
    });
    fireEvent.waiting(audio);
    fireEvent.playing(audio);
    fireEvent.click(screen.getByRole('button', { name: 'Seek' }));
    fireEvent.seeked(audio);

    await waitFor(() => {
      const metricTypes = fetchMock.mock.calls
        .filter(([url]) => String(url).includes('/api/artists/playback-metrics'))
        .map(([, options]) => JSON.parse(options.body).type);
      expect(metricTypes).toContain('REBUFFER');
      expect(metricTypes).toContain('SEEK');
    });
  });

  it('records a startup failure when audio reports an error', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 202,
      json: async () => ({}),
    });
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(<TestPlayer token="test-token" />);

    fireEvent.click(screen.getByRole('button', { name: 'Play second track' }));

    await waitFor(() => expect(rejectPlay).toBeTypeOf('function'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fireEvent.error(container.querySelector('audio'));

    await waitFor(() => {
      const failureMetric = fetchMock.mock.calls.find(([url, options]) => (
        String(url).includes('/api/artists/playback-metrics') &&
        JSON.parse(options.body).type === 'STARTUP_FAILURE'
      ));
      expect(failureMetric).toBeTruthy();
    });
  });

  it('emits SKIP on early track switch and REPLAY when restarting a completed track', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 202,
      json: async () => ({}),
    });
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(<TestPlayer token="test-token" />);
    const audio = container.querySelector('audio');

    fireEvent.click(screen.getByRole('button', { name: 'Play second track' }));
    Object.defineProperty(audio, 'duration', { configurable: true, value: 180 });
    Object.defineProperty(audio, 'currentTime', { configurable: true, value: 30 });
    fireEvent.loadedMetadata(audio);
    fireEvent.timeUpdate(audio);

    fireEvent.click(screen.getByRole('button', { name: 'Next track' }));

    await waitFor(() => {
      const eventTypes = fetchMock.mock.calls
        .filter(([url]) => String(url).includes('/api/artists/playback-events'))
        .map(([, options]) => JSON.parse(options.body).type);
      expect(eventTypes).toContain('SKIP');
    });

    Object.defineProperty(audio, 'duration', { configurable: true, value: 180 });
    Object.defineProperty(audio, 'currentTime', { configurable: true, value: 180 });
    fireEvent.timeUpdate(audio);
    fireEvent.ended(audio);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle playback' }));
    fireEvent.play(audio);

    await waitFor(() => {
      const eventTypes = fetchMock.mock.calls
        .filter(([url]) => String(url).includes('/api/artists/playback-events'))
        .map(([, options]) => JSON.parse(options.body).type);
      expect(eventTypes).toContain('COMPLETE');
      expect(eventTypes).toContain('REPLAY');
    });
  });
});
