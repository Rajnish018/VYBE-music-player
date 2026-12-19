function PlaybackSettings({
  volume,
  onVolumeChange,
  sleepTimerMinutes,
  sleepTimerRemainingMs,
  onSleepTimerChange,
}) {
  const remainingSeconds = Math.ceil(sleepTimerRemainingMs / 1000);
  const remainingTime = `${Math.floor(remainingSeconds / 60)}:${String(
    remainingSeconds % 60,
  ).padStart(2, '0')}`;

  return (
    <section className="settings-card">
      <div className="settings-card-heading">
        <h2>Playback</h2>
        <p>Configure your music playback.</p>
      </div>

      <div className="settings-row">
        <div>
          <strong>Default volume</strong>
          <span>Set the player volume.</span>
        </div>

        <div className="settings-range">
          <input
            aria-label="Default volume"
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={volume}
            onChange={(event) =>
              onVolumeChange(
                Number(event.target.value),
              )
            }
          />

          <span>
            {Math.round(volume * 100)}%
          </span>
        </div>
      </div>

      <div className="settings-row">
        <div>
          <strong>Sleep timer</strong>
          <span>
            Stop playback after the selected time. The timer is session-only;
            background scheduling may delay it.
          </span>
          {sleepTimerMinutes ? (
            <span role="status">Time remaining: {remainingTime}</span>
          ) : null}
        </div>

        <select
          aria-label="Sleep timer"
          value={sleepTimerMinutes || ''}
          onChange={(event) => onSleepTimerChange(event.target.value)}
        >
          <option value="">Off</option>
          {[15, 30, 45, 60].map((minutes) => (
            <option key={minutes} value={minutes}>
              {minutes} minutes
            </option>
          ))}
        </select>
      </div>
    </section>
  );
}

export default PlaybackSettings;
