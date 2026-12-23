import { useRef } from 'react';
import Icon from '../../components/Icons';

const QUALITY_OPTIONS = [
  { value: 'auto', label: 'Auto', hint: 'Adapts to your connection' },
  { value: 'low', label: 'Low', hint: 'Saves data on mobile' },
  { value: 'standard', label: 'Standard', hint: 'Balanced everyday audio' },
  { value: 'high', label: 'High', hint: 'Rich detail for headphones' },
  { value: 'very_high', label: 'Very High', hint: 'Best available bitrate' },
];

const SLEEP_PRESETS = [
  { value: '', label: 'Off' },
  { value: '15', label: '15 min' },
  { value: '30', label: '30 min' },
  { value: '45', label: '45 min' },
  { value: '60', label: '60 min' },
];

function PlaybackSettings({
  volume,
  onVolumeChange,
  playbackQuality = 'auto',
  onPlaybackQualityChange,
  autoResume = true,
  onAutoResumeChange,
  sleepTimerMinutes,
  sleepTimerRemainingMs,
  onSleepTimerChange,
}) {
  const previousVolumeRef = useRef(volume > 0 ? volume : 0.7);
  const remainingSeconds = Math.ceil((sleepTimerRemainingMs || 0) / 1000);
  const remainingTime = `${Math.floor(remainingSeconds / 60)}:${String(
    remainingSeconds % 60,
  ).padStart(2, '0')}`;

  function toggleMute() {
    if (volume > 0) {
      previousVolumeRef.current = volume;
      onVolumeChange?.(0);
    } else {
      onVolumeChange?.(previousVolumeRef.current || 0.7);
    }
  }

  return (
    <section className="settings-card">
      <div className="settings-card-heading">
        <h2>Playback</h2>
        <p>Control default volume, streaming quality, resume behavior, and sleep timer.</p>
      </div>

      <div className="settings-rows">
        <div className="settings-row">
          <div>
            <strong>Default volume</strong>
            <span>Set the starting level for both audio files and YouTube playback.</span>
          </div>

          <div className="settings-control">
            <button
              type="button"
              className="settings-icon-btn"
              onClick={toggleMute}
              aria-label={volume === 0 ? 'Unmute volume' : 'Mute volume'}
            >
              <Icon name={volume === 0 ? 'mute' : 'volume'} />
            </button>
            <input
              aria-label="Default volume"
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={volume}
              onChange={(event) =>
                onVolumeChange(Number(event.target.value))
              }
            />
            <span className="settings-pct">{Math.round(volume * 100)}%</span>
          </div>
        </div>

        <div className="settings-row is-stacked-control">
          <div>
            <strong>Audio quality</strong>
            <span>Preferred stream quality when adaptive renditions are available.</span>
          </div>

          <div className="settings-segment-grid" role="radiogroup" aria-label="Audio quality">
            {QUALITY_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={playbackQuality === option.value}
                className={`settings-segment-btn ${playbackQuality === option.value ? 'is-active' : ''}`}
                onClick={() => onPlaybackQualityChange?.(option.value)}
                title={option.hint}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-row">
          <div>
            <strong>Resume where you left off</strong>
            <span>Restore your last track and timestamp (including YouTube songs) after reloading.</span>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={Boolean(autoResume)}
            aria-label="Resume where you left off"
            className={`settings-switch ${autoResume ? 'is-on' : ''}`}
            onClick={() => onAutoResumeChange?.(!autoResume)}
          >
            <span className="settings-switch-thumb" />
          </button>
        </div>

        <div className="settings-row is-stacked-control">
          <div>
            <strong>Sleep timer</strong>
            <span>
              Automatically stop playback after the selected duration.
              {sleepTimerMinutes ? (
                <em className="settings-inline-status" role="status">
                  {' · '}Time remaining: {remainingTime}
                </em>
              ) : null}
            </span>
          </div>

          <div className="settings-segment-grid" role="radiogroup" aria-label="Sleep timer">
            {SLEEP_PRESETS.map((preset) => {
              const currentVal = sleepTimerMinutes ? String(sleepTimerMinutes) : '';
              const active = currentVal === preset.value;
              return (
                <button
                  key={preset.label}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`settings-segment-btn ${active ? 'is-active' : ''}`}
                  onClick={() => onSleepTimerChange?.(preset.value)}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

export default PlaybackSettings;
