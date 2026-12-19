import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Player from '../src/components/Player';

afterEach(cleanup);

describe('player audio quality selector', () => {
  it('only enables ready rendition profiles and reports automatic fallback', () => {
    const onPlaybackQualityChange = vi.fn();
    render(
      <Player
        activeTrack={{ id: 'track-1', title: 'Track', artist: 'Artist' }}
        progressMax={180}
        progressValue={0}
        availableAudioQualities={['low', 'standard']}
        playbackQuality="auto"
        isHlsAvailable
        qualityFallbackMessage="High unavailable; using Auto"
        onPlaybackQualityChange={onPlaybackQualityChange}
      />,
    );

    const selector = screen.getByRole('combobox', { name: 'Audio quality' });
    expect(screen.getByRole('option', { name: 'High (unavailable)' }).disabled)
      .toBe(true);
    expect(screen.getByText('High unavailable; using Auto')).toBeTruthy();

    fireEvent.change(selector, { target: { value: 'low' } });
    expect(onPlaybackQualityChange).toHaveBeenCalledWith('low');
  });

  it('disables quality selection when protected HLS is unavailable', () => {
    render(
      <Player
        activeTrack={{ id: 'track-1', title: 'Track', artist: 'Artist' }}
        progressMax={180}
        progressValue={0}
        playbackQuality="auto"
        isHlsAvailable={false}
      />,
    );

    expect(screen.getByRole('combobox', { name: 'Audio quality' }).disabled)
      .toBe(true);
  });
});
